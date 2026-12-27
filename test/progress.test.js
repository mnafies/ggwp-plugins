import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { overview } from '../src/progress.js';
import { endOrphans, startRun } from '../src/runs.js';
import { R, T, ggwp, importFile, ready, toInProgress } from './helpers.js';

const MINUTE = 60_000;
const START = Date.parse('2026-01-01T00:00:00Z');
const LIMITS = { parallel: 2 };

function project(tasks) {
  const p = ready();
  const r = importFile(p.dir, { requirements: [R('R-01')], tasks });
  assert.equal(r.code, 0, r.stderr);
  return p;
}
/** History as [kind, minute] pairs; the last status is the task's. */
function history(db, id, steps, { pid = null } = {}) {
  for (const [kind, minute] of steps) {
    db.prepare('INSERT INTO events(task_id, at, kind) VALUES(?, ?, ?)')
      .run(id, new Date(START + minute * MINUTE).toISOString(), kind);
  }
  const status = steps.findLast(([kind]) => kind !== 'waiting')[0];
  db.prepare('UPDATE tasks SET status = ?, pid = ? WHERE id = ?').run(status, pid, id);
}
const setScheduler = (db, pid) =>
  db.prepare("INSERT OR REPLACE INTO meta VALUES('scheduler_pid', ?)").run(String(pid));
const at = (minute) => START + minute * MINUTE;

const init = { type: 'system', subtype: 'init', model: 'claude-x' };
const says = (id, usage, ...content) => ({ type: 'assistant', message: { id, usage, content } });
const uses = (name, input) => ({ type: 'tool_use', name, input });
const row = (db) => ({ ...db.prepare('SELECT * FROM runs').get() });

test('a run records model, activity, tools, skills, MCP servers and tokens while it goes', () => {
  const { db } = project([T('a', ['R-01'])]);
  const run = startRun(db, 'T-01', 'developer');
  run.onEvent(init);
  run.onEvent(says('m1', { input_tokens: 2, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 7 },
    uses('Read', { file_path: '/my code/x/.ggwp/worktrees/T-01/src/a.js' })));
  assert.equal(row(db).activity, 'Read src/a.js');
  // The same message again, with its usage repeated: counted once.
  run.onEvent(says('m1', { input_tokens: 2, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 7 },
    uses('Skill', { skill: 'tdd' })));
  run.onEvent(says('m2', { input_tokens: 3, output_tokens: 10 },
    uses('mcp__github__get_issue', {}), uses('Bash', { command: 'cd "/my code/x" && npm test\necho two' })));
  let r = row(db);
  assert.deepEqual([r.model, r.activity, r.ended_at], ['claude-x', 'Bash npm test', null]);
  assert.deepEqual([r.tools, r.skills, r.mcp].map((x) => JSON.parse(x)), [{ Read: 1, Bash: 1 }, { tdd: 1 }, { github: 1 }]);
  assert.deepEqual([r.input_tokens, r.output_tokens, r.cache_read_tokens, r.cache_write_tokens], [5, 15, 100, 7]);

  run.onEvent(says('m3', {}, { type: 'text', text: 'Now the tests.\nMore.' }));
  run.onEvent({ type: 'user' });
  assert.equal(row(db).activity, 'thinking');
  assert.deepEqual(db.prepare('SELECT kind, text FROM actions ORDER BY id').all().map((a) => [a.kind, a.text]), [
    ['tool', 'Read src/a.js'], ['tool', 'Skill tdd'], ['tool', 'mcp__github__get_issue'], ['tool', 'Bash npm test'], ['says', 'Now the tests.'],
  ]);

  run.onEvent({ type: 'result', total_cost_usd: 0.5, num_turns: 4, usage: { input_tokens: 6, output_tokens: 99 } });
  run.end('report');
  r = row(db);
  assert.deepEqual([r.output_tokens, r.cost_usd, r.turns, r.outcome, r.activity], [99, 0.5, 4, 'report', null]);
  assert.ok(r.ended_at);
});

test('the quota the CLI reports is kept', () => {
  const { db } = project([T('a', ['R-01'])]);
  const windows = { seven_day: { utilization: 0.93, resetsAt: 1798390800 } };
  startRun(db, 'T-01', 'developer').onEvent({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: windows } });
  assert.deepEqual(overview(db, LIMITS).quota.windows, windows);
});

test('a monitoring failure never reaches the worker', () => {
  const { db } = project([T('a', ['R-01'])]);
  db.exec('DROP TABLE runs');
  const run = startRun(db, 'T-01', 'developer');
  for (const event of [init, { type: 'assistant' }, { type: 'assistant', message: { content: [null] } }, { type: 'result' }]) {
    run.onEvent(event);
  }
  run.end('report');
});

test('progress counts tasks by status, without dropped and unsorted discovered ones', () => {
  const { db } = project(['a', 'b', 'c', 'd', 'e'].map((k) => T(k, ['R-01'])));
  history(db, 'T-01', [['done', 1]]);
  history(db, 'T-02', [['testing', 1]]);
  history(db, 'T-04', [['dropped', 1]]);
  db.prepare("UPDATE tasks SET triage = 1 WHERE id = 'T-05'").run();
  const { percent, done, total } = overview(db, LIMITS).progress;
  assert.deepEqual([percent, done, total], [56, 1, 3]); // (1 + 0.7 + 0) / 3
});

test('time left comes from finished tasks, and leaves out time spent waiting for the owner', () => {
  const { db } = project([T('a', ['R-01']), T('b', ['R-01']), T('c', ['R-01']), T('d', ['R-01'])]);
  assert.deepEqual([overview(db, LIMITS).progress.eta_ms, overview(db, LIMITS).progress.eta_basis], [null, 0]);
  // 10 minutes of work around an hour of waiting.
  history(db, 'T-01', [['in_progress', 0], ['testing', 6], ['review', 8], ['waiting', 10], ['done', 70]]);
  const { eta_ms, eta_basis } = overview(db, LIMITS, at(70)).progress;
  assert.deepEqual([eta_ms, eta_basis], [15 * MINUTE, 1]); // three tasks of 10 minutes on two slots
});

test('a small step in a big plan is visible, and so is what holds the rest back', () => {
  const { db } = project([T('a', ['R-01']), ...[...Array(9).keys()].map((n) => T(`b${n}`, ['R-01'], ['a']))]);
  history(db, 'T-01', [['in_progress', 0]]);
  const { progress, waiting_on, recent } = overview(db, LIMITS);
  assert.equal(progress.percent, 3);
  assert.deepEqual(waiting_on, { id: 'T-01', tasks: 9 });
  assert.deepEqual(recent.map((e) => [e.task_id, e.kind]), [['T-01', 'in_progress']]);
  history(db, 'T-01', [['done', 1]]);
  assert.equal(overview(db, LIMITS).waiting_on, null);
});

test('time left is never less than the longest chain of dependencies', () => {
  const { db } = project([T('a', ['R-01']), T('b', ['R-01']), T('c', ['R-01'], ['b']), T('d', ['R-01'], ['c'])]);
  history(db, 'T-01', [['in_progress', 0], ['done', 10]]);
  assert.equal(overview(db, LIMITS, at(10)).progress.eta_ms, 30 * MINUTE);
});

test('a live task shows its worker; after a crash nothing does', () => {
  const { db } = project([T('a', ['R-01'])]);
  setScheduler(db, process.pid);
  history(db, 'T-01', [['in_progress', 0]], { pid: process.pid });
  startRun(db, 'T-01', 'developer').onEvent(init);
  let o = overview(db, LIMITS, at(4));
  assert.deepEqual([o.scheduler_running, o.workers], [true, { running: 1, limit: 2 }]);
  const [{ id, role, model, spent_ms }] = o.working;
  assert.deepEqual([id, role, model, spent_ms], ['T-01', 'developer', 'claude-x', 4 * MINUTE]);

  setScheduler(db, spawnSync('true').pid);
  o = overview(db, LIMITS, at(400));
  assert.deepEqual([o.scheduler_running, o.working], [false, []]);
  endOrphans(db);
  assert.equal(row(db).outcome, 'died');
});

test('status prints progress, also before agents.json exists', () => {
  const { dir } = project([T('a', ['R-01'])]);
  assert.match(ggwp(dir, 'status').stdout, /^progress: 0% \(0\/1 tasks done\)$/m);
  assert.ok(JSON.parse(ggwp(dir, 'status', '--json').stdout).progress);
});
