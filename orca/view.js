// What the panel gets: `overview` for the project of the focused workspace, cut to what it draws.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { loadAgents } from '../src/config.js';
import { openDb } from '../src/db.js';
import { overview } from '../src/progress.js';
import { schedulerPid } from '../src/tasks.js';
import { readTable, workerProcesses } from './processes.js';

const stateOf = (path) => join(path, '.ggwp/state.db');
const changed = (path) => Math.max(...[stateOf(path), `${stateOf(path)}-wal`]
  .map((file) => statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0));

function isRunning({ path }) {
  try {
    const db = openDb(path);
    try {
      return schedulerPid(db) !== null;
    } finally {
      db.close();
    }
  } catch {
    return false;
  }
}

/**
 * ggwp runs in one checkout of a project: the focused one if it has state, else the sibling used last.
 * A project without ggwp has nothing to show, so then whatever runs elsewhere is shown.
 */
export function pickWorkspace(workspaces, focusedId) {
  const local = (w) => w.hostId === null || w.hostId === 'local';
  const hasState = (w) => local(w) && existsSync(stateOf(w.path));
  const newest = (list) => list.sort((a, b) => changed(b.path) - changed(a.path))[0];
  const focused = workspaces.find((w) => w.id === focusedId);
  if (focused && hasState(focused)) return focused;
  const candidates = workspaces.filter(hasState);
  return newest(candidates.filter((w) => focused?.projectId && w.projectId === focused.projectId))
    ?? newest(candidates.filter(isRunning)) ?? null;
}

const short = ({ id, title, status, attempts, needs_you, reason }) => ({
  id, title: title.slice(0, 200), attempts,
  note: (needs_you ?? (status === 'blocked' ? reason : null))?.slice(0, 300) ?? null,
});

/** The check the task is in, from its log: a quiet `npm test` of ten minutes must not look like nothing. */
export function currentCheck(path, { id, since }) {
  const logs = join(path, '.ggwp/logs');
  const name = existsSync(logs) && readdirSync(logs)
    .filter((f) => f.endsWith('.log') && (f.startsWith(`${id}-2`) || f.startsWith(`check-${id}-2`)))
    .sort((a, b) => stamp(a).localeCompare(stamp(b))).at(-1);
  if (!name) return null;
  const started = Date.parse(stamp(name).replace(/T(\d+)-(\d+)-/, 'T$1:$2:'));
  if (since && started < Date.parse(since)) return null; // of an earlier attempt
  const lines = readFileSync(join(logs, name), 'utf8').replace(/\x1b\[[\d;]*[A-Za-z]/g, '').split(/[\r\n]+/).filter((l) => l.trim());
  const step = lines.findLast((l) => /^== (install|build|lint|test): /.test(l))?.match(/^== (\w+)/)[1] ?? null;
  const last = lines.at(-1) ?? '';
  if (/^== (passed|\w+ failed)/.test(last)) return null;
  return {
    step, started,
    // Tools end lines with long absolute paths that say nothing here.
    line: last.replace(/ \(\/[^)]*\)$/, '').trim().slice(0, 160),
    written: Math.round(statSync(join(logs, name)).mtimeMs),
  };
}
const stamp = (file) => file.slice(file.search(/\d{4}-\d\d-\d\dT/), -'.log'.length);

/** Never throws: a broken project is something to show, too. */
export function readView(workspace) {
  if (!workspace) return { kind: 'none' };
  const { path, name, project, branch } = workspace;
  const head = { project: project ?? name, branch };
  try {
    const db = openDb(path);
    try {
      const table = schedulerPid(db) === null ? null : readTable();
      const processes = table && workerProcesses(table, schedulerPid(db));
      const { columns, needs_you, dropped, working, recent, ...rest } = overview(db, loadAgents(path).limits);
      return {
        kind: 'ok', ...head, ...rest, dropped,
        working: working.map((w) => ({
          ...w,
          check: w.role === 'reviewer' ? null : currentCheck(path, w),
          // null: not known. Otherwise the worker's process, or false when there is none.
          process: processes && (processes[w.id] ?? false),
        })),
        recent: recent.map((e) => ({ ...e, detail: e.detail?.slice(0, 200) ?? null })),
        needs_you: needs_you.slice(0, 50).map((n) => ({ id: n.id, reason: String(n.reason ?? '').slice(0, 300) })),
        columns: Object.fromEntries(Object.entries(columns)
          .map(([status, tasks]) => [status, { count: tasks.length, tasks: tasks.slice(-100).map(short) }])),
      };
    } finally {
      db.close();
    }
  } catch (err) {
    return { kind: 'error', ...head, message: err.message };
  }
}
