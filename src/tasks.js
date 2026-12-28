import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { tx } from './db.js';
import { isAlive } from './procs.js';

export class TaskError extends Error {}
export class TransitionError extends TaskError {}

const STATUSES = ['backlog', 'todo', 'in_progress', 'testing', 'review', 'done', 'blocked', 'dropped'];

const reject = (msg) => { throw new TaskError(msg); };
const now = () => new Date().toISOString();
const isText = (v) => typeof v === 'string' && v.trim() !== '';
const isTextList = (v) => Array.isArray(v) && v.every(isText);

const isFile = (path) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

/** One spelling per doc: relative to the project, symlinks and letter case resolved. */
function docPath(dir, path) {
  const full = resolve(dir, path);
  return relative(realpathSync.native(dir), isFile(full) ? realpathSync.native(full) : full).replaceAll(sep, '/');
}

function readDoc(dir, path) {
  const full = resolve(dir, path);
  return isFile(full) ? readFileSync(full) : reject(`doc "${path}" does not exist`);
}

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

// The line format that skills/idea/SKILL.md prescribes.
const DECLARED = /^\s*(?:[-*]\s+)?(R-\d+)\s*:/;
// Anything a reader would take for a requirement id, in any case and with any dash.
const MENTIONED = /(?<![\p{L}\p{N}])R[-_\u2010-\u2015]\d+/giu;
const STARTS_WITH_ID = /^(?:\[x\]|[^\p{L}])*R[-_\u2010-\u2015]\d/iu;

/** The ids a doc declares. Rejects a doc that names a requirement any other way: it would be lost silently. */
function docRequirements(content) {
  const how = 'write each requirement once, on its own line, as "R-01: title"';
  const lines = content.toString().split(/\r\n|[\n\r\u2028\u2029]/);
  const ids = new Set();
  lines.forEach((line, i) => {
    const id = line.match(DECLARED)?.[1];
    if (id && ids.has(id)) reject(`line ${i + 1}: ${id} is declared twice; ${how}`);
    if (id) ids.add(id);
    else if (STARTS_WITH_ID.test(line)) reject(`line ${i + 1}: ${line.match(MENTIONED)[0]} is not in the required format; ${how}`);
  });
  if (!ids.size) reject(`the doc lists no requirements; ${how}`);
  lines.forEach((line, i) => {
    const unknown = (line.match(MENTIONED) ?? []).find((id) => !ids.has(id));
    if (unknown) reject(`line ${i + 1}: ${unknown} is mentioned but not declared; ${how}`);
  });
  return ids;
}

export function approveDoc(db, path, dir = process.cwd()) {
  const doc = docPath(dir, path);
  const content = readDoc(dir, path);
  docRequirements(content);
  const hash = sha256(content);
  tx(db, () => {
    db.prepare(`INSERT INTO docs VALUES(?, ?)
      ON CONFLICT(path) DO UPDATE SET approved_at = excluded.approved_at`).run(doc, now());
    db.prepare('INSERT OR REPLACE INTO meta VALUES(?, ?)').run(`doc-sha:${doc}`, hash);
  });
}

/** The plan must name exactly the requirements of the doc, as the owner approved it. */
function checkDoc(db, dir, doc, requirements) {
  const content = readDoc(dir, doc);
  const approved = db.prepare('SELECT value FROM meta WHERE key = ?').get(`doc-sha:${doc}`)?.value;
  if (sha256(content) !== approved) reject('doc changed since approval; approve it again');

  const inDoc = docRequirements(content);
  const inPlan = new Set(requirements.map((r) => r.id));
  for (const id of inDoc) if (!inPlan.has(id)) reject(`${id} is in the doc but not in the plan`);
  for (const id of inPlan) if (!inDoc.has(id)) reject(`${id} is not in the doc`);
}

/** The plan file is written by a model, so every field is checked before use. */
function parsePlan(plan) {
  if (!isText(plan?.doc)) reject('doc is required');
  for (const list of ['requirements', 'tasks']) {
    if (!Array.isArray(plan[list])) reject(`${list} must be a list`);
  }

  const ids = new Set();
  for (const r of plan.requirements) {
    if (!isText(r?.id)) reject('requirement id is required');
    if (!isText(r.title)) reject(`${r.id}: requirement title is required`);
    if (ids.has(r.id)) reject(`duplicate requirement "${r.id}"`);
    ids.add(r.id);
  }

  const keys = new Set();
  const tasks = plan.tasks.map((raw) => {
    if (!isText(raw?.key)) reject('task key is required');
    const { key } = raw;
    if (/^T-\d+$/.test(key)) reject(`task key "${key}" looks like a task id`);
    if (keys.has(key)) reject(`duplicate task key "${key}"`);
    keys.add(key);
    const task = { depends_on: [], paths: [], acceptance_tests: false, ...raw };
    for (const field of ['title', 'description', 'acceptance']) {
      if (!isText(task[field])) reject(`${key}: ${field} is required`);
    }
    for (const field of ['requirements', 'depends_on', 'paths']) {
      if (!isTextList(task[field])) reject(`${key}: ${field} must be a list of strings`);
    }
    if (!task.requirements.length) reject(`${key}: names no requirement`);
    if (typeof task.acceptance_tests !== 'boolean') reject(`${key}: acceptance_tests must be true or false`);
    return task;
  });

  return { doc: plan.doc, requirements: plan.requirements, tasks };
}

function checkCycles(tasks) {
  const byKey = new Map(tasks.map((t) => [t.key, t]));
  const done = new Set();
  const visit = (key, trail) => {
    if (trail.includes(key)) reject(`dependency cycle: ${[...trail.slice(trail.indexOf(key)), key].join(' -> ')}`);
    if (done.has(key) || !byKey.has(key)) return;
    for (const dep of byKey.get(key).depends_on) visit(dep, [...trail, key]);
    done.add(key);
  };
  for (const key of byKey.keys()) visit(key, []);
}

const nextNumber = (db, table, prefix) => 1 + (db.prepare(
  `SELECT MAX(CAST(SUBSTR(id, ?) AS INTEGER)) AS n FROM ${table} WHERE id LIKE ?`,
).get(prefix.length + 1, `${prefix}%`).n ?? 0);

const taskId = (n) => `T-${String(n).padStart(2, '0')}`;

/** Must run inside a transaction. */
function insertTask(db, id, task, deps) {
  db.prepare(`INSERT INTO tasks(id, title, description, acceptance, paths, acceptance_tests, key, doc,
    status, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, 'backlog', ?)`).run(id, task.title, task.description,
    task.acceptance, JSON.stringify(task.paths), Number(task.acceptance_tests ?? false),
    task.key ?? null, task.doc ?? null, now());
  const link = db.prepare('INSERT OR IGNORE INTO task_requirements VALUES(?, ?)');
  for (const requirement of task.requirements) link.run(id, requirement);
  const dependOn = db.prepare('INSERT OR IGNORE INTO task_deps VALUES(?, ?)');
  for (const dep of deps) dependOn.run(id, dep);
}

export function importPlan(db, input, dir = process.cwd()) {
  const plan = parsePlan(input);
  const { requirements, tasks } = plan;
  const doc = docPath(dir, plan.doc);

  return tx(db, () => {
    if (!db.prepare('SELECT 1 FROM docs WHERE path = ? AND approved_at IS NOT NULL').get(doc)) {
      reject(`doc "${doc}" is not approved; run: ggwp doc approve <path>`);
    }
    checkDoc(db, dir, doc, requirements);

    const findRequirement = db.prepare('SELECT doc, title, waived_reason FROM requirements WHERE id = ?');
    const isCovered = db.prepare(`SELECT 1 FROM task_requirements l JOIN tasks t ON t.id = l.task_id
      WHERE l.requirement_id = ? AND t.status <> 'dropped'`);
    const inFile = new Set(requirements.map((r) => r.id));
    const findByKey = db.prepare('SELECT id FROM tasks WHERE doc = ? AND key = ?');
    // Tasks imported before are skipped, so they cannot cover anything new.
    const added = tasks.filter((t) => !findByKey.get(doc, t.key));
    const named = new Set(added.flatMap((t) => t.requirements));
    for (const id of new Set(tasks.flatMap((t) => t.requirements))) {
      if (!inFile.has(id) && findRequirement.get(id)?.doc !== doc) reject(`unknown requirement "${id}"`);
    }

    for (const { id, title } of requirements) {
      const old = findRequirement.get(id);
      if (old && old.doc !== doc) reject(`requirement ${id} already exists under ${old.doc ?? 'a fix'}`);
      const waived = (old?.waived_reason ?? null) !== null;
      if (!waived && !named.has(id) && !isCovered.get(id)) reject(`requirement ${id} has no task`);
      if (!old) {
        db.prepare('INSERT INTO requirements(id, doc, title) VALUES(?, ?, ?)').run(id, doc, title);
      } else if (old.title !== title) {
        db.prepare('UPDATE requirements SET title = ?, stale = 1 WHERE id = ?').run(title, id);
        // Runs before the new tasks are inserted: only existing work is flagged.
        db.prepare(`UPDATE tasks SET needs_you = 'requirement changed', updated_at = ?
          WHERE status NOT IN ('done', 'dropped') AND needs_you IS NULL
          AND id IN (SELECT task_id FROM task_requirements WHERE requirement_id = ?)`).run(now(), id);
      }
    }

    let n = nextNumber(db, 'tasks', 'T-');
    const ids = new Map(added.map((t) => [t.key, taskId(n++)]));
    const findById = db.prepare('SELECT id, status FROM tasks WHERE id = ?');
    const resolveDep = (dep) => {
      if (ids.has(dep)) return ids.get(dep);
      const old = findByKey.get(doc, dep)?.id ?? dep;
      const found = findById.get(old) ?? reject(`unknown dependency "${dep}"`);
      if (found.status === 'dropped') reject(`depends on dropped task "${old}"`);
      return old;
    };
    const deps = added.map((t) => t.depends_on.map(resolveDep));
    checkCycles(added);
    added.forEach((t, i) => insertTask(db, ids.get(t.key), { ...t, doc }, deps[i]));
    return { tasks: [...ids.values()] };
  });
}

/** A fix has no design doc: one requirement, one task. */
export function addFix(db, { title, description, acceptance, paths = [] }) {
  for (const [field, value] of Object.entries({ title, description, acceptance })) {
    if (!isText(value)) reject(`${field} is required`);
  }
  if (!isTextList(paths)) reject('paths must be a list of strings');

  return tx(db, () => {
    const requirement = `R-FIX-${nextNumber(db, 'requirements', 'R-FIX-')}`;
    db.prepare('INSERT INTO requirements(id, title) VALUES(?, ?)').run(requirement, title);
    const id = taskId(nextNumber(db, 'tasks', 'T-'));
    insertTask(db, id, { title, description, acceptance, paths, requirements: [requirement] }, []);
    return id;
  });
}

const normalizeTitle = (title) =>
  title.toLowerCase().replace(/\s+/g, ' ').replace(/^[\p{P}\s]+|[\p{P}\s]+$/gu, '');

/** Work found by a worker on the way: it has no requirement and waits for the owner. */
export function addDiscovered(db, { title, description }) {
  if (!isText(title)) return null;
  return tx(db, () => {
    const wanted = normalizeTitle(title);
    if (db.prepare('SELECT title FROM tasks').all().some((t) => normalizeTitle(t.title) === wanted)) return null;
    const id = taskId(nextNumber(db, 'tasks', 'T-'));
    insertTask(db, id, { title, description, acceptance: description, paths: [], requirements: [] }, []);
    update(db, id, { triage: 1, needs_you: 'triage' });
    return id;
  });
}

const TERMINAL = ['done', 'dropped'];
// `blocked` and `dropped` are reachable from any non-terminal status.
const MOVES = {
  backlog: ['todo'],
  todo: ['in_progress'],
  in_progress: ['testing', 'todo'],
  testing: ['review', 'in_progress', 'todo'],
  review: ['done', 'in_progress', 'todo'],
  blocked: ['todo'],
};
const WORKING = ['in_progress', 'testing', 'review'];

export const getTask = (db, id) => db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) ?? reject(`no task "${id}"`);

export const record = (db, id, kind, detail, logPath) => db.prepare(
  'INSERT INTO events(task_id, at, kind, detail, log_path) VALUES(?, ?, ?, ?, ?)',
).run(id, now(), kind, detail ?? null, logPath ?? null);

/** Writes fields without a transition. Column names come from code, never from input. */
export function update(db, id, fields) {
  const set = Object.keys(fields).map((name) => `${name} = ?, `).join('');
  db.prepare(`UPDATE tasks SET ${set}updated_at = ? WHERE id = ?`).run(...Object.values(fields), now(), id);
}

/** Writes a status already checked to be legal. Must run inside a transaction. */
function setStatus(db, id, to, { detail, logPath } = {}, fields = {}) {
  // Nothing about a finished task still waits on the owner.
  const cleared = TERMINAL.includes(to) ? { needs_you: null, triage: 0 } : {};
  update(db, id, { status: to, ...cleared, ...fields });
  record(db, id, to, detail, logPath);
}

/** Must run inside a transaction. */
function transition(db, id, to, info, fields) {
  const { status: from } = getTask(db, id);
  const legal = !TERMINAL.includes(from) && (to === 'blocked' || to === 'dropped' || MOVES[from].includes(to));
  if (!legal) throw new TransitionError(`${id}: cannot move from ${from} to ${to}`);
  setStatus(db, id, to, info, fields);
}

export function move(db, id, to, info) {
  tx(db, () => transition(db, id, to, info));
}

/** A task being worked on may restart from in_progress itself, which `move` does not allow. */
function workingTask(db, id) {
  const task = getTask(db, id);
  if (!WORKING.includes(task.status)) throw new TransitionError(`${id}: not being worked on (${task.status})`);
  return task;
}

/** Rework makes a pending approval or deferred merge meaningless, and an earlier approval void. */
const reworked = ({ needs_you }) => ({
  risk_approved: 0,
  needs_you: needs_you === 'risk approval' || needs_you?.startsWith('merge deferred') ? null : needs_you,
});

export function fail(db, id, detail, logPath, retries = 3) {
  return tx(db, () => {
    const task = workingTask(db, id);
    const attempts = task.attempts + 1;
    const to = attempts >= retries ? 'blocked' : 'in_progress';
    const rework = { attempts, ...reworked(task) };
    setStatus(db, id, to, { detail, logPath }, to === 'blocked' ? { ...rework, reason: detail } : rework);
    return to;
  });
}

export function requeue(db, id, note) {
  tx(db, () => {
    const task = workingTask(db, id);
    setStatus(db, id, 'in_progress', { detail: note }, { note, ...reworked(task) });
  });
}

export function block(db, id, reason) {
  tx(db, () => transition(db, id, 'blocked', { detail: reason }, { reason }));
}

export function promote(db) {
  return tx(db, () => {
    const depStatuses = db.prepare(`SELECT t.status FROM task_deps d JOIN tasks t ON t.id = d.depends_on
      WHERE d.task_id = ?`);
    const moved = [];
    for (const { id, needs_you } of db.prepare(`SELECT id, needs_you FROM tasks
      WHERE status = 'backlog' AND triage = 0
      ORDER BY CAST(SUBSTR(id, 3) AS INTEGER)`).all()) {
      const deps = depStatuses.all(id).map((d) => d.status);
      if (deps.includes('dropped')) {
        if (needs_you === null) update(db, id, { needs_you: 'dependency dropped' });
      } else if (deps.every((s) => s === 'done')) {
        transition(db, id, 'todo');
        moved.push(id);
      }
    }
    return moved;
  });
}

export function redirect(db, id, note) {
  tx(db, () => {
    const task = getTask(db, id);
    if (task.status !== 'blocked') {
      throw new TransitionError(`${id}: only a blocked task can be redirected (${task.status})`);
    }
    transition(db, id, 'todo', { detail: note }, { note, reason: null, attempts: 0, ...reworked(task) });
  });
}

export function drop(db, id, reason) {
  tx(db, () => transition(db, id, 'dropped', { detail: reason }, { reason }));
}

/** needs_you stays: the scheduler uses it to tell a waiting task from a dead one. */
export function approveRisk(db, id) {
  tx(db, () => {
    if (getTask(db, id).needs_you !== 'risk approval') reject(`${id}: no risk approval is pending`);
    update(db, id, { risk_approved: 1 });
    record(db, id, 'approve-risk');
  });
}

/** Accepts a task id, or a requirement id whose text changed. */
export function keep(db, id) {
  tx(db, () => {
    const task = db.prepare('SELECT needs_you FROM tasks WHERE id = ?').get(id);
    if (task) {
      // Scheduler waiting states: clearing the marker would make the task look dead.
      if (task.needs_you === 'risk approval') reject(`${id}: waiting for risk approval; use approve-risk`);
      if (task.needs_you?.startsWith('merge deferred')) {
        reject(`${id}: merge deferred; run the scheduler again with a clean checkout`);
      }
      if (task.needs_you === 'dependency dropped') {
        db.prepare(`DELETE FROM task_deps WHERE task_id = ?
          AND depends_on IN (SELECT id FROM tasks WHERE status = 'dropped')`).run(id);
      }
      update(db, id, { needs_you: null, triage: 0 });
      record(db, id, 'keep');
    } else if (!db.prepare('UPDATE requirements SET stale = 0 WHERE id = ?').run(id).changes) {
      reject(`no task or requirement "${id}"`);
    }
  });
}

export function waive(db, id, reason) {
  tx(db, () => {
    const { changes } = db.prepare('UPDATE requirements SET waived_reason = ?, stale = 0 WHERE id = ?').run(reason, id);
    if (!changes) reject(`no requirement "${id}"`);
  });
}

/** The pid of the running scheduler, or null when none is alive. */
export function schedulerPid(db) {
  const pid = Number(db.prepare("SELECT value FROM meta WHERE key = 'scheduler_pid'").get()?.value);
  return pid && isAlive(pid) ? pid : null;
}

/** A deferred transaction: one snapshot, without taking the write lock from the scheduler. */
export function status(db) {
  db.exec('BEGIN');
  try {
    return readStatus(db);
  } finally {
    if (db.isTransaction) db.exec('COMMIT');
  }
}

function readStatus(db) {
  const links = db.prepare('SELECT task_id, requirement_id FROM task_requirements ORDER BY requirement_id').all();
  const tasks = db.prepare(`SELECT id, title, status, attempts, needs_you, reason, note FROM tasks
    ORDER BY CAST(SUBSTR(id, 3) AS INTEGER)`).all().map((t) => ({
    ...t,
    requirements: links.filter((l) => l.task_id === t.id).map((l) => l.requirement_id),
  }));

  const requirements = db.prepare('SELECT id, waived_reason, stale FROM requirements ORDER BY id').all();
  const uncovered = [];
  let with_task = 0;
  let proven = 0;
  for (const r of requirements) {
    const live = tasks.filter((t) => t.status !== 'dropped' && t.requirements.includes(r.id));
    if (live.length) with_task++;
    else if (r.waived_reason === null) uncovered.push({ id: r.id, reason: 'no open task: add a task or waive' });
    if (!r.stale && (r.waived_reason !== null || (live.length && live.every((t) => t.status === 'done')))) proven++;
  }

  const running = schedulerPid(db) !== null;
  const waiting = tasks.flatMap(({ id, status, reason, needs_you }) => {
    if (status === 'blocked') return [{ id, reason: reason ?? needs_you }];
    if (needs_you !== null) return [{ id, reason: needs_you }];
    return !running && WORKING.includes(status) ? [{ id, reason: 'scheduler stopped: run ggwp run' }] : [];
  });

  return {
    columns: Object.fromEntries(STATUSES.map((s) => [s, tasks.filter((t) => t.status === s)])),
    coverage: { total: requirements.length, with_task, proven },
    needs_you: [
      ...waiting,
      ...requirements.filter((r) => r.stale).map((r) => ({ id: r.id, reason: 'requirement changed' })),
      ...uncovered,
    ],
    complete: requirements.length > 0 && proven === requirements.length
      && tasks.every((t) => TERMINAL.includes(t.status)),
  };
}
