import { schedulerPid, status } from './tasks.js';

// How far a task is, by status. A share of the work, not of the time.
const SHARE = { backlog: 0, todo: 0, in_progress: 0.3, testing: 0.7, review: 0.85, done: 1, blocked: 0 };
const WORKING = ['in_progress', 'testing', 'review'];

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/** Time spent working on a task, without the time it waited for the owner or a free slot. */
function activeTime(events, until) {
  let total = 0;
  let since = null;
  for (const { kind, at } of events) {
    const time = Date.parse(at);
    if (since !== null) total += time - since;
    if (kind in SHARE || kind === 'dropped' || kind === 'waiting') since = WORKING.includes(kind) ? time : null;
    else if (since !== null) since = time;
  }
  return total + (since !== null && until !== null ? Math.max(0, until - since) : 0);
}

/** The time left: the work spread over the slots, but never less than the longest chain of dependencies. */
function timeLeft(tasks, deps, spent, limit) {
  const finished = tasks.filter((t) => t.status === 'done').map((t) => spent.get(t.id));
  const open = tasks.filter((t) => t.status !== 'done');
  if (!finished.length || !open.length) return { eta_ms: open.length ? null : 0, eta_basis: finished.length };
  const usual = median(finished);
  const left = new Map(open.map((t) => [t.id, Math.max(usual - spent.get(t.id), usual / 10)]));
  const chains = new Map();
  const chain = (id) => {
    if (!left.has(id)) return 0;
    if (!chains.has(id)) {
      const before = deps.filter((d) => d.task_id === id).map((d) => chain(d.depends_on));
      chains.set(id, left.get(id) + Math.max(0, ...before));
    }
    return chains.get(id);
  };
  const work = [...left.values()].reduce((a, b) => a + b, 0);
  return { eta_ms: Math.round(Math.max(work / limit, ...open.map((t) => chain(t.id)))), eta_basis: finished.length };
}

const merge = (runs, field) => {
  const all = {};
  for (const run of runs) for (const [name, n] of Object.entries(run[field])) all[name] = (all[name] ?? 0) + n;
  return all;
};

function usage(runs) {
  const sum = (field) => runs.reduce((total, run) => total + (run[field] ?? 0), 0);
  return {
    runs: runs.length,
    input_tokens: sum('input_tokens'),
    output_tokens: sum('output_tokens'),
    cache_read_tokens: sum('cache_read_tokens'),
    cache_write_tokens: sum('cache_write_tokens'),
    cost_usd: sum('cost_usd'),
    tools: merge(runs, 'tools'),
    skills: merge(runs, 'skills'),
    mcp: merge(runs, 'mcp'),
  };
}

/** The unfinished task that holds back the most others. */
function bottleneck(tasks, deps) {
  const status = new Map(tasks.map((t) => [t.id, t.status]));
  const held = {};
  for (const { task_id, depends_on } of deps) {
    if (status.get(task_id) === 'backlog' && status.has(depends_on) && status.get(depends_on) !== 'done') {
      held[depends_on] = (held[depends_on] ?? 0) + 1;
    }
  }
  const [id, count] = Object.entries(held).sort((a, b) => b[1] - a[1])[0] ?? [];
  return id ? { id, tasks: count } : null;
}

/** Everything a monitor shows: `status` plus progress, time left, live workers and usage. */
export function overview(db, { parallel }, now = Date.now()) {
  const current = status(db);
  const live = schedulerPid(db) !== null;
  const rows = db.prepare('SELECT id, triage, pid FROM tasks').all();
  const owned = new Map(rows.map((r) => [r.id, live && r.pid !== null]));
  const triage = new Set(rows.filter((r) => r.triage).map((r) => r.id));
  // Discovered work counts once the owner keeps it.
  const tasks = Object.values(current.columns).flat().filter((t) => t.status !== 'dropped' && !triage.has(t.id));

  const events = Map.groupBy(db.prepare('SELECT task_id, kind, at FROM events ORDER BY id').all(), (e) => e.task_id);
  const spent = new Map(tasks.map((t) => [t.id, activeTime(events.get(t.id) ?? [], owned.get(t.id) ? now : null)]));
  const deps = db.prepare('SELECT task_id, depends_on FROM task_deps').all();

  const runs = db.prepare('SELECT * FROM runs ORDER BY id').all().map((r) => ({
    ...r, tools: JSON.parse(r.tools), skills: JSON.parse(r.skills), mcp: JSON.parse(r.mcp),
  }));
  const actions = db.prepare(`SELECT a.at, a.kind, a.text FROM actions a JOIN runs r ON r.id = a.run_id
    WHERE r.task_id = ? ORDER BY a.id DESC LIMIT 6`);
  const working = tasks.filter((t) => owned.get(t.id)).map((t) => {
    const mine = runs.filter((r) => r.task_id === t.id);
    const run = mine.findLast((r) => r.ended_at === null);
    const stage = (events.get(t.id) ?? []).findLast((e) => e.kind === t.status);
    return {
      id: t.id,
      title: t.title,
      status: t.status,
      attempts: t.attempts,
      // Without a worker the program itself is at work: checks or the merge.
      role: run?.role ?? null,
      model: run?.model ?? null,
      activity: run?.activity ?? null,
      since: run?.started_at ?? stage?.at ?? null,
      spent_ms: spent.get(t.id),
      actions: actions.all(t.id).map((a) => ({ ...a })),
      usage: usage(mine),
    };
  });

  const done = tasks.filter((t) => t.status === 'done').length;
  const share = tasks.reduce((total, t) => total + SHARE[t.status], 0);
  const percent = tasks.length ? (share / tasks.length) * 100 : 0;
  const quota = db.prepare("SELECT value FROM meta WHERE key = 'quota'").get()?.value;
  return {
    ...current,
    scheduler_running: live,
    workers: { running: working.length, limit: parallel },
    dropped: current.columns.dropped.length,
    progress: {
      // In a big plan the first steps are fractions of a percent, and must not look like standstill.
      percent: percent < 10 ? Math.floor(percent * 10) / 10 : Math.floor(percent),
      done,
      total: tasks.length,
      ...timeLeft(tasks, deps, spent, parallel),
    },
    working,
    waiting_on: bottleneck(tasks, deps),
    recent: db.prepare(`SELECT task_id, at, kind, CASE kind WHEN 'report' THEN NULL ELSE detail END AS detail
      FROM events WHERE task_id IS NOT NULL ORDER BY id DESC LIMIT 8`).all().map((e) => ({ ...e })),
    usage: usage(runs),
    quota: quota ? JSON.parse(quota) : null,
  };
}
