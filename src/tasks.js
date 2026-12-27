import { tx } from './db.js';

export class TaskError extends Error {}

const STATUSES = ['backlog', 'todo', 'in_progress', 'testing', 'review', 'done', 'blocked', 'dropped'];

const fail = (msg) => { throw new TaskError(msg); };
const now = () => new Date().toISOString();
const isText = (v) => typeof v === 'string' && v.trim() !== '';
const isTextList = (v) => Array.isArray(v) && v.every(isText);

export function approveDoc(db, path) {
  db.prepare(`INSERT INTO docs VALUES(?, ?)
    ON CONFLICT(path) DO UPDATE SET approved_at = excluded.approved_at`).run(path, now());
}

/** The plan file is written by a model, so every field is checked before use. */
function parsePlan(plan) {
  if (!isText(plan?.doc)) fail('doc is required');
  for (const list of ['requirements', 'tasks']) {
    if (!Array.isArray(plan[list])) fail(`${list} must be a list`);
  }

  const ids = new Set();
  for (const r of plan.requirements) {
    if (!isText(r?.id)) fail('requirement id is required');
    if (!isText(r.title)) fail(`${r.id}: requirement title is required`);
    if (ids.has(r.id)) fail(`duplicate requirement "${r.id}"`);
    ids.add(r.id);
  }

  const keys = new Set();
  const tasks = plan.tasks.map((raw) => {
    if (!isText(raw?.key)) fail('task key is required');
    const { key } = raw;
    if (/^T-\d+$/.test(key)) fail(`task key "${key}" looks like a task id`);
    if (keys.has(key)) fail(`duplicate task key "${key}"`);
    keys.add(key);
    const task = { depends_on: [], paths: [], acceptance_tests: false, ...raw };
    for (const field of ['title', 'description', 'acceptance']) {
      if (!isText(task[field])) fail(`${key}: ${field} is required`);
    }
    for (const field of ['requirements', 'depends_on', 'paths']) {
      if (!isTextList(task[field])) fail(`${key}: ${field} must be a list of strings`);
    }
    if (!task.requirements.length) fail(`${key}: names no requirement`);
    if (typeof task.acceptance_tests !== 'boolean') fail(`${key}: acceptance_tests must be true or false`);
    return task;
  });

  return { doc: plan.doc, requirements: plan.requirements, tasks };
}

function checkCycles(tasks) {
  const byKey = new Map(tasks.map((t) => [t.key, t]));
  const done = new Set();
  const visit = (key, trail) => {
    if (trail.includes(key)) fail(`dependency cycle: ${[...trail.slice(trail.indexOf(key)), key].join(' -> ')}`);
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
  db.prepare(`INSERT INTO tasks(id, title, description, acceptance, paths, acceptance_tests, status, updated_at)
    VALUES(?, ?, ?, ?, ?, ?, 'backlog', ?)`).run(id, task.title, task.description, task.acceptance,
    JSON.stringify(task.paths), Number(task.acceptance_tests ?? false), now());
  const link = db.prepare('INSERT OR IGNORE INTO task_requirements VALUES(?, ?)');
  for (const requirement of task.requirements) link.run(id, requirement);
  const dependOn = db.prepare('INSERT OR IGNORE INTO task_deps VALUES(?, ?)');
  for (const dep of deps) dependOn.run(id, dep);
}

export function importPlan(db, input) {
  const { doc, requirements, tasks } = parsePlan(input);

  return tx(db, () => {
    if (!db.prepare('SELECT 1 FROM docs WHERE path = ? AND approved_at IS NOT NULL').get(doc)) {
      fail(`doc "${doc}" is not approved; run: ggwp doc approve <path>`);
    }

    const findRequirement = db.prepare('SELECT doc, title FROM requirements WHERE id = ?');
    const isCovered = db.prepare(`SELECT 1 FROM task_requirements l JOIN tasks t ON t.id = l.task_id
      WHERE l.requirement_id = ? AND t.status <> 'dropped'`);
    const inFile = new Set(requirements.map((r) => r.id));
    const named = new Set(tasks.flatMap((t) => t.requirements));
    for (const id of named) {
      if (!inFile.has(id) && findRequirement.get(id)?.doc !== doc) fail(`unknown requirement "${id}"`);
    }

    for (const { id, title } of requirements) {
      const old = findRequirement.get(id);
      if (old && old.doc !== doc) fail(`requirement ${id} already exists under ${old.doc ?? 'a fix'}`);
      if (!named.has(id) && !isCovered.get(id)) fail(`requirement ${id} has no task`);
      if (!old) {
        db.prepare('INSERT INTO requirements(id, doc, title) VALUES(?, ?, ?)').run(id, doc, title);
      } else if (old.title !== title) {
        db.prepare('UPDATE requirements SET title = ?, stale = 1 WHERE id = ?').run(title, id);
        // Runs before the new tasks are inserted: only existing work is flagged.
        db.prepare(`UPDATE tasks SET needs_you = 'requirement changed', updated_at = ?
          WHERE status NOT IN ('done', 'dropped')
          AND id IN (SELECT task_id FROM task_requirements WHERE requirement_id = ?)`).run(now(), id);
      }
    }

    let n = nextNumber(db, 'tasks', 'T-');
    const ids = new Map(tasks.map((t) => [t.key, taskId(n++)]));
    const exists = db.prepare('SELECT 1 FROM tasks WHERE id = ?');
    const deps = tasks.map((t) => t.depends_on.map((dep) => (
      ids.get(dep) ?? (exists.get(dep) ? dep : fail(`unknown dependency "${dep}"`))
    )));
    checkCycles(tasks);
    tasks.forEach((t, i) => insertTask(db, ids.get(t.key), t, deps[i]));
    return { tasks: [...ids.values()] };
  });
}

/** A fix has no design doc: one requirement, one task. */
export function addFix(db, { title, description, acceptance, paths = [] }) {
  for (const [field, value] of Object.entries({ title, description, acceptance })) {
    if (!isText(value)) fail(`${field} is required`);
  }
  if (!isTextList(paths)) fail('paths must be a list of strings');

  return tx(db, () => {
    const requirement = `R-FIX-${nextNumber(db, 'requirements', 'R-FIX-')}`;
    db.prepare('INSERT INTO requirements(id, title) VALUES(?, ?)').run(requirement, title);
    const id = taskId(nextNumber(db, 'tasks', 'T-'));
    insertTask(db, id, { title, description, acceptance, paths, requirements: [requirement] }, []);
    return id;
  });
}

export function status(db) {
  const links = db.prepare('SELECT task_id, requirement_id FROM task_requirements ORDER BY requirement_id').all();
  const tasks = db.prepare(`SELECT id, title, status, attempts, needs_you, reason, note FROM tasks
    ORDER BY CAST(SUBSTR(id, 3) AS INTEGER)`).all().map((t) => ({
    ...t,
    requirements: links.filter((l) => l.task_id === t.id).map((l) => l.requirement_id),
  }));

  const requirements = db.prepare('SELECT id, waived_reason FROM requirements').all();
  let with_task = 0;
  let proven = 0;
  for (const r of requirements) {
    const live = tasks.filter((t) => t.status !== 'dropped' && t.requirements.includes(r.id));
    if (live.length) with_task++;
    if (r.waived_reason !== null || (live.length && live.every((t) => t.status === 'done'))) proven++;
  }

  return {
    columns: Object.fromEntries(STATUSES.map((s) => [s, tasks.filter((t) => t.status === s)])),
    coverage: { total: requirements.length, with_task, proven },
    needs_you: tasks.filter((t) => t.needs_you !== null || t.status === 'blocked').map((t) => ({
      id: t.id,
      reason: t.status === 'blocked' ? t.reason ?? t.needs_you : t.needs_you,
    })),
    complete: proven === requirements.length,
  };
}
