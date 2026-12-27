import { resolve } from 'node:path';
import { loadAgents, loadProject } from './config.js';
import { openDb, tx } from './db.js';
import { checkoutState } from './git.js';
import { runTask } from './pipeline.js';
import { TaskError, block, promote, update } from './tasks.js';

export class AlreadyRunning extends Error {}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM'; // it exists but belongs to someone else
  }
}

/** One scheduler per project: the check and the claim are one transaction. */
function claim(db) {
  tx(db, () => {
    const pid = Number(db.prepare("SELECT value FROM meta WHERE key = 'scheduler_pid'").get()?.value);
    if (pid && isAlive(pid)) throw new AlreadyRunning(`scheduler already running (pid ${pid})`);
    db.prepare("INSERT OR REPLACE INTO meta VALUES('scheduler_pid', ?)").run(String(process.pid));
  });
}

const release = (db) => db.prepare("DELETE FROM meta WHERE key = 'scheduler_pid'").run();

function checkCheckout(projectDir, base) {
  const state = checkoutState(projectDir, base);
  if (state === 'dirty') throw new TaskError('uncommitted changes in the checkout: commit or stash them first');
  if (state !== 'clean') throw new TaskError(`the checkout is not on the base branch "${base}"`);
}

const BY_ID = 'ORDER BY CAST(SUBSTR(id, 3) AS INTEGER)';

/** Blocks tasks whose scheduler died; returns the waiting tasks that can now go on. */
function recover(db) {
  for (const { id, pid } of db.prepare(`SELECT id, pid FROM tasks WHERE status IN ('in_progress', 'testing')
    OR (status = 'review' AND needs_you IS NULL) ${BY_ID}`).all()) {
    // This scheduler owns nothing yet, so its own pid is a reused one.
    if (pid !== null && pid !== process.pid && isAlive(pid)) continue;
    block(db, id, 'agent process died');
    update(db, id, { pid: null });
  }
  return db.prepare(`SELECT id, paths FROM tasks WHERE status = 'review' AND needs_you IS NOT NULL
    AND (risk_approved = 1 OR needs_you LIKE 'merge deferred%') ${BY_ID}`).all();
}

const fixedPart = (glob) => glob.split(/[*?]/, 1)[0];

/** Two lists of globs that may touch the same file. No paths means anything may be touched. */
export function overlaps(a, b) {
  if (!a.length || !b.length) return true;
  return a.map(fixedPart).some((x) => b.map(fixedPart).some((y) => x.startsWith(y) || y.startsWith(x)));
}

/**
 * Runs tasks until nothing is running and nothing can start ('idle'), or a worker error stops it ('paused').
 * With `once` it starts what can start now and waits for that only.
 */
export async function runScheduler(dir, { once = false } = {}) {
  const projectDir = resolve(dir);
  const base = loadProject(projectDir).base_branch.trim();
  if (!base) throw new TaskError('.ggwp/project.json: base_branch is required');
  const { limits, risk_paths } = loadAgents(projectDir);

  const db = openDb(projectDir);
  try {
    claim(db);
    try {
      checkCheckout(projectDir, base);
      return await loop({ db, projectDir, base, limits, risk_paths, merges: Promise.resolve() }, once);
    } finally {
      release(db);
    }
  } finally {
    db.close();
  }
}

async function loop(ctx, once) {
  const { db, limits } = ctx;
  const running = new Map();
  const waiting = recover(db);
  let reason;

  const start = ({ id, paths }, resume) => {
    const settled = runTask(ctx, id, { resume })
      .then((pauseReason) => { reason ??= pauseReason; })
      .finally(() => running.delete(id));
    running.set(id, { paths: JSON.parse(paths), settled });
  };

  const fill = () => {
    promote(db);
    while (waiting.length && running.size < limits.parallel) start(waiting.shift(), true);
    for (const task of db.prepare(`SELECT id, paths FROM tasks
      WHERE status = 'todo' AND needs_you IS NULL ${BY_ID}`).all()) {
      if (running.size >= limits.parallel) break;
      const paths = JSON.parse(task.paths);
      if (![...running.values()].some((r) => overlaps(r.paths, paths))) start(task, false);
    }
  };

  const pending = () => [...running.values()].map((r) => r.settled);
  try {
    fill();
    while (running.size) {
      await (once ? Promise.all(pending()) : Promise.race(pending()));
      if (!once && !reason) fill();
    }
  } finally {
    // After an unexpected error the others still finish: they use the database and own child processes.
    await Promise.allSettled(pending());
  }
  return reason ? { stopped: 'paused', reason } : { stopped: 'idle' };
}
