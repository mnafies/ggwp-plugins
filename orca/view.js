// What the panel gets: `overview` for the project of the focused workspace, cut to what it draws.
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { loadAgents } from '../src/config.js';
import { openDb } from '../src/db.js';
import { overview } from '../src/progress.js';

const stateOf = (path) => join(path, '.ggwp/state.db');
const changed = (path) => Math.max(...[stateOf(path), `${stateOf(path)}-wal`]
  .map((file) => statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0));

/** ggwp runs in one checkout of a project: the focused one if it has state, else the sibling used last. */
export function pickWorkspace(workspaces, focusedId) {
  const focused = workspaces.find((w) => w.id === focusedId);
  if (!focused) return null;
  const local = (w) => w.hostId === null || w.hostId === 'local';
  const hasState = (w) => local(w) && existsSync(stateOf(w.path));
  if (hasState(focused)) return focused;
  if (!focused.projectId) return null;
  return workspaces.filter((w) => w.projectId === focused.projectId && hasState(w))
    .sort((a, b) => changed(b.path) - changed(a.path))[0] ?? null;
}

const short = ({ id, title, status, attempts, needs_you, reason }) => ({
  id, title: title.slice(0, 200), attempts,
  note: (needs_you ?? (status === 'blocked' ? reason : null))?.slice(0, 300) ?? null,
});

/** Never throws: a broken project is something to show, too. */
export function readView(workspace) {
  if (!workspace) return { kind: 'none' };
  const { path, name, project, branch } = workspace;
  const head = { project: project ?? name, branch };
  try {
    const db = openDb(path);
    try {
      const { columns, needs_you, dropped, ...rest } = overview(db, loadAgents(path).limits);
      return {
        kind: 'ok', ...head, ...rest, dropped,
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
