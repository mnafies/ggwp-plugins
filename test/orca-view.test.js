import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pickWorkspace, readView } from '../orca/view.js';
import { block } from '../src/tasks.js';
import { R, T, importFile, ready } from './helpers.js';

const workspace = (id, path, extra) => ({ id, path, name: id, project: 'p', projectId: 'P', branch: 'b', hostId: 'local', ...extra });

test('the focused checkout wins, else the sibling with the newest state', () => {
  const empty = workspace('empty', mkdtempSync(join(tmpdir(), 'ggwp ')));
  const [old, recent] = ['old', 'recent'].map((id) => workspace(id, ready().dir));
  for (const file of ['state.db', 'state.db-wal']) {
    try {
      utimesSync(join(old.path, '.ggwp', file), 1, 1);
    } catch { /* no WAL left */ }
  }
  const other = workspace('other', recent.path, { projectId: 'Q' });
  const pick = (id, list = [empty, old, recent, other]) => pickWorkspace(list, id)?.id;
  assert.deepEqual(['old', 'empty', 'gone'].map((id) => pick(id)), ['old', 'recent', undefined]);
  assert.equal(pick('empty', [empty, other]), undefined);
  // A path on another machine means nothing here.
  assert.equal(pick('recent', [{ ...recent, hostId: 'ssh:x' }]), undefined);
  rmSync(empty.path, { recursive: true });
});

test('the view carries progress and what blocks a task', () => {
  const { dir, db } = ready();
  assert.equal(importFile(dir, { requirements: [R('R-01')], tasks: [T('a', ['R-01']), T('b', ['R-01'])] }).code, 0);
  block(db, 'T-02', 'no disk space');
  const v = readView(workspace('w', dir));
  assert.deepEqual([v.kind, v.project, v.progress.total], ['ok', 'p', 2]);
  assert.deepEqual(v.needs_you, [{ id: 'T-02', reason: 'no disk space' }]);
  assert.deepEqual(v.columns.blocked, { count: 1, tasks: [{ id: 'T-02', title: 'Task b', attempts: 0, note: 'no disk space' }] });
});

test('no project and a broken project are shown, not thrown', () => {
  assert.deepEqual(readView(null), { kind: 'none' });
  const { dir } = ready();
  writeFileSync(join(dir, '.ggwp/agents.json'), '{');
  const v = readView(workspace('w', dir));
  assert.equal(v.kind, 'error');
  assert.match(v.message, /agents\.json/);
});
