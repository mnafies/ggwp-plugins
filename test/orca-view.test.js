import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { currentCheck, pickWorkspace, readView } from '../orca/view.js';
import { elapsed, parseTable, workerProcesses } from '../orca/processes.js';
import { openDb } from '../src/db.js';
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
  // Something that runs elsewhere is shown when the open project has no ggwp.
  const { path } = other;
  const db = openDb(path);
  db.prepare("INSERT OR REPLACE INTO meta VALUES('scheduler_pid', ?)").run(String(process.pid));
  assert.deepEqual([pick('empty', [empty, other]), pick('gone', [other]), pick('old')], ['other', 'other', 'old']);
  db.prepare('DELETE FROM meta').run();
  db.close();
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

test('a running check shows its step and last line; an ended or earlier one does not', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ggwp '));
  mkdirSync(join(dir, '.ggwp/logs'), { recursive: true });
  const log = (name, text) => writeFileSync(join(dir, '.ggwp/logs', name), text);
  const task = { id: 'T-01', since: '2026-01-01T10:00:00.000Z' };
  assert.equal(currentCheck(dir, task), null);
  log('T-01-2026-01-01T09-00-00.000Z.log', '== test: old\nold\n');
  log('T-010-2026-01-01T11-00-00.000Z.log', '== test: other task\n');
  assert.equal(currentCheck(dir, task), null);
  log('check-T-01-2026-01-01T10-05-00.000Z.log', '== lint: l\nfine\n== test: t\n\x1b[32m  Running a.rs (/very/long path/a)\x1b[0m\n\n');
  const { step, started, line } = currentCheck(dir, task);
  assert.deepEqual([step, started, line], ['test', Date.parse('2026-01-01T10:05:00Z'), 'Running a.rs']);
  for (const end of ['== passed', '== test failed: exit 1']) {
    log('T-01-2026-01-01T10-06-00.000Z.log', `== test: t\nx\n${end}\n`);
    assert.equal(currentCheck(dir, task), null);
  }
  rmSync(dir, { recursive: true });
});

test('the process table shows which workers live and what they run', () => {
  assert.deepEqual(['00:05', '01:02:03', '2-00:00:01', 'x'].map(elapsed), [5000, 3_723_000, 172_801_000, 0]);
  const table = parseTable(`
    10     1    20:00 node /a b/bin/ggwp run
    11    10    19:00 claude -p # T-01: format backend --model opus
    12    11    18:00 /opt/homebrew/bin/bash -c source '/x/snap.sh'
    13    12    18:00 node /Users/me/plugins/0.1.0/bin/ggwp check
    14    12    18:00 tail -80
    15    13    17:00 sh -c cd backend && cargo test
    16    15    17:00 /Users/me/.rustup/bin/cargo test --locked
    17    16    00:03 /Users/me/target/out/webhook-95b40be40d63a5a4
    18    10    00:01 claude -p # T-02: other
    19     1    00:01 claude -p # T-03: someone else's
  `);
  const found = workerProcesses(table, 10, 2_000_000);
  assert.deepEqual(Object.keys(found), ['T-01', 'T-02']);
  assert.equal(found['T-01'].since, 2_000_000 - 19 * 60_000);
  assert.deepEqual(found['T-01'].commands.map((c) => c.command), ['ggwp check', 'cargo test --locked', 'webhook']);
  assert.deepEqual(found['T-02'].commands, []);
});
