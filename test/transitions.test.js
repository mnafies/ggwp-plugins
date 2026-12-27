import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { TransitionError, addDiscovered, block, fail, move, promote, requeue, status } from '../src/tasks.js';
import { R, T, ggwp, importFile, ready, toInProgress } from './helpers.js';

/** Project with T-01, T-02, ... imported under R-01. */
function setup(tasks = [T('a', ['R-01'])], requirements = [R('R-01')]) {
  const project = ready();
  const r = importFile(project.dir, { requirements, tasks });
  assert.equal(r.code, 0, r.stderr);
  return project;
}
const UNCOVERED = { id: 'R-01', reason: 'no open task: add a task or waive' };
const task = (db, id = 'T-01') => ({ ...db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) });
const events = (db, id = 'T-01') => db.prepare('SELECT kind, detail, log_path FROM events WHERE task_id = ? ORDER BY id')
  .all(id).map((e) => ({ ...e }));
const ok = (dir, ...args) => {
  const r = ggwp(dir, ...args);
  assert.equal(r.code, 0, r.stderr);
};

test('illegal move is refused', () => {
  const { db } = setup();
  assert.throws(() => move(db, 'T-01', 'done'), TransitionError);
  assert.throws(() => move(db, 'T-01', 'nonsense'), TransitionError);
  assert.equal(task(db).status, 'backlog');
  assert.deepEqual(events(db), []);
  assert.throws(() => move(db, 'T-99', 'todo'), /no task "T-99"/);
});

test('legal moves follow the pipeline and record events', () => {
  const { db } = setup();
  for (const to of ['todo', 'in_progress', 'testing', 'in_progress', 'testing', 'review', 'in_progress',
    'testing', 'review', 'todo', 'in_progress', 'testing', 'review']) move(db, 'T-01', to);
  move(db, 'T-01', 'done', { detail: 'merged', logPath: 'logs/x.log' });
  assert.equal(events(db).length, 14);
  assert.deepEqual(events(db).at(-1), { kind: 'done', detail: 'merged', log_path: 'logs/x.log' });
  for (const to of ['todo', 'blocked', 'dropped']) assert.throws(() => move(db, 'T-01', to), TransitionError);
});

test('dropped is terminal', () => {
  const { db } = setup();
  move(db, 'T-01', 'dropped');
  for (const to of ['todo', 'blocked', 'dropped']) assert.throws(() => move(db, 'T-01', to), TransitionError);
});

test('third failure blocks the task', () => {
  const { db } = setup();
  toInProgress(db, 'T-01');
  assert.equal(fail(db, 'T-01', 'tests'), 'in_progress');
  move(db, 'T-01', 'testing');
  assert.equal(fail(db, 'T-01', 'tests'), 'in_progress');
  assert.equal(fail(db, 'T-01', 'lint', 'logs/3.log'), 'blocked');
  assert.equal(task(db).status, 'blocked');
  assert.equal(task(db).attempts, 3);
  assert.equal(task(db).reason, 'lint');
  assert.deepEqual(events(db).at(-1), { kind: 'blocked', detail: 'lint', log_path: 'logs/3.log' });
  assert.throws(() => fail(db, 'T-01', 'tests'), TransitionError);
});

test('retry limit is a parameter, and a task not being worked on cannot fail', () => {
  const { db } = setup();
  assert.throws(() => fail(db, 'T-01', 'tests'), TransitionError);
  assert.equal(task(db).attempts, 0);
  toInProgress(db, 'T-01');
  assert.equal(fail(db, 'T-01', 'tests', undefined, 1), 'blocked');
});

test('requeue returns to in_progress without an attempt; block stores the reason', () => {
  const { db } = setup();
  toInProgress(db, 'T-01');
  move(db, 'T-01', 'testing');
  move(db, 'T-01', 'review');
  requeue(db, 'T-01', 'merge conflict');
  assert.deepEqual([task(db).status, task(db).attempts, task(db).note], ['in_progress', 0, 'merge conflict']);
  block(db, 'T-01', 'needs help');
  assert.deepEqual([task(db).status, task(db).reason], ['blocked', 'needs help']);
  assert.throws(() => requeue(db, 'T-01', 'x'), TransitionError);
});

test('promote moves only tasks whose dependencies are done', () => {
  const { db } = setup([T('a', ['R-01']), T('b', ['R-01'], ['a'])]);
  assert.deepEqual(promote(db), ['T-01']);
  assert.equal(task(db, 'T-02').status, 'backlog');
  for (const to of ['in_progress', 'testing', 'review', 'done']) move(db, 'T-01', to);
  assert.deepEqual(promote(db), ['T-02']);
  assert.deepEqual(events(db, 'T-02').map((e) => e.kind), ['todo']);
});

test('worker cannot run owner actions', () => {
  const { dir, db } = setup();
  for (const args of [['decide', 'T-01', 'drop', '--reason', 'x'], ['decide', 'T-01', 'approve-risk'],
    ['decide', 'T-01', 'redirect', '--note', 'x'], ['decide', 'T-01', 'keep'], ['decide', 'R-01', 'keep'],
    ['waive', 'R-01', '--reason', 'x'], ['doc', 'approve', 'd.md']]) {
    assert.equal(ggwp(dir, ...args, { env: { GGWP_WORKER: '1' } }).code, 3, args.join(' '));
  }
  assert.equal(task(db).status, 'backlog');
  assert.equal(task(db).risk_approved, 0);
});

test('drop requires a reason', () => {
  const { dir, db } = setup();
  assert.equal(ggwp(dir, 'decide', 'T-01', 'drop').code, 2);
  assert.equal(ggwp(dir, 'decide', 'T-01', 'drop', '--reason', ' ').code, 2);
  assert.equal(ggwp(dir, 'decide', 'T-01', 'redirect').code, 2);
  assert.equal(ggwp(dir, 'waive', 'R-01').code, 2);
  assert.equal(task(db).status, 'backlog');
});

test('drop stores the reason and clears what was waiting', () => {
  const { dir, db } = setup();
  db.exec("UPDATE tasks SET needs_you = 'triage', triage = 1");
  ok(dir, 'decide', 'T-01', 'drop', '--reason', 'not needed');
  const t = task(db);
  assert.deepEqual([t.status, t.reason, t.needs_you, t.triage], ['dropped', 'not needed', null, 0]);
  assert.deepEqual(status(db).needs_you, [UNCOVERED]);
});

test('redirect sends a blocked task back to todo with a note', () => {
  const { dir, db } = setup();
  assert.equal(ggwp(dir, 'decide', 'T-01', 'redirect', '--note', 'x').code, 1);
  toInProgress(db, 'T-01');
  assert.equal(ggwp(dir, 'decide', 'T-01', 'redirect', '--note', 'x').code, 1);
  fail(db, 'T-01', 'tests', undefined, 1);
  ok(dir, 'decide', 'T-01', 'redirect', '--note', 'try the other API');
  const t = task(db);
  assert.deepEqual([t.status, t.attempts, t.note, t.reason], ['todo', 0, 'try the other API', null]);
});

test('approve-risk records approval and leaves the task waiting for the scheduler', () => {
  const { dir, db } = setup();
  db.exec("UPDATE tasks SET status = 'review', needs_you = 'risk approval'");
  ok(dir, 'decide', 'T-01', 'approve-risk');
  assert.deepEqual([task(db).risk_approved, task(db).needs_you], [1, 'risk approval']);
  assert.equal(events(db).at(-1).kind, 'approve-risk');
});

test('keep clears needs_you and triage', () => {
  const { dir, db } = setup();
  db.exec("UPDATE tasks SET needs_you = 'triage', triage = 1");
  ok(dir, 'decide', 'T-01', 'keep');
  assert.deepEqual([task(db).needs_you, task(db).triage, task(db).status], [null, 0, 'backlog']);
});

test('a changed requirement is not proven until the owner keeps it', () => {
  const { dir, db } = setup();
  for (const to of ['todo', 'in_progress', 'testing', 'review', 'done']) move(db, 'T-01', to);
  assert.equal(status(db).complete, true);
  assert.equal(importFile(dir, { requirements: [{ id: 'R-01', title: 'Changed' }], tasks: [] }).code, 0);
  let s = status(db);
  assert.deepEqual([s.coverage.proven, s.complete], [0, false]);
  assert.deepEqual(s.needs_you, [{ id: 'R-01', reason: 'requirement changed' }]);
  ok(dir, 'decide', 'R-01', 'keep');
  s = status(db);
  assert.deepEqual([s.coverage.proven, s.complete, s.needs_you], [1, true, []]);
});

test('waive proves a requirement, including a changed one', () => {
  const { dir, db } = setup();
  db.exec('UPDATE requirements SET stale = 1');
  ok(dir, 'waive', 'R-01', '--reason', 'later');
  let s = status(db);
  assert.deepEqual([s.coverage.proven, s.complete, s.needs_you], [1, false, []]);
  ok(dir, 'decide', 'T-01', 'drop', '--reason', 'x');
  s = status(db);
  assert.deepEqual([s.coverage.proven, s.complete, s.needs_you], [1, true, []]);
  assert.equal(db.prepare('SELECT waived_reason FROM requirements').get().waived_reason, 'later');
});

test('unknown ids exit 1', () => {
  const { dir } = setup();
  for (const args of [['decide', 'T-99', 'keep'], ['decide', 'R-99', 'keep'], ['decide', 'T-99', 'approve-risk'],
    ['decide', 'R-01', 'drop', '--reason', 'x'], ['waive', 'R-99', '--reason', 'x']]) {
    const r = ggwp(dir, ...args);
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.stderr, /[TR]-\d\d/);
  }
});

test('dependent of a dropped task surfaces in needs_you', () => {
  const { dir, db } = setup([T('a', ['R-01']), T('b', ['R-01'], ['a']), T('c', ['R-01'], ['a'])]);
  db.exec("UPDATE tasks SET needs_you = 'requirement changed' WHERE id = 'T-03'");
  ok(dir, 'decide', 'T-01', 'drop', '--reason', 'x');
  assert.deepEqual(promote(db), []);
  assert.equal(task(db, 'T-02').status, 'backlog');
  assert.deepEqual(status(db).needs_you,
    [{ id: 'T-02', reason: 'dependency dropped' }, { id: 'T-03', reason: 'requirement changed' }]);
});

test('all tasks dropped leaves the requirement uncovered', () => {
  const { dir, db } = setup();
  ok(dir, 'decide', 'T-01', 'drop', '--reason', 'x');
  const s = status(db);
  assert.deepEqual(s.coverage, { total: 1, with_task: 0, proven: 0 });
  assert.equal(s.complete, false);
  assert.deepEqual(s.needs_you, [UNCOVERED]);
  ok(dir, 'waive', 'R-01', '--reason', 'x');
  assert.deepEqual([status(db).needs_you, status(db).complete], [[], true]);
});

test('open work without a requirement keeps the project incomplete', () => {
  const { dir, db } = setup();
  for (const to of ['todo', 'in_progress', 'testing', 'review', 'done']) move(db, 'T-01', to);
  addDiscovered(db, { title: 'Slow query', description: 'Add an index' });
  let s = status(db);
  assert.deepEqual([s.coverage.proven, s.complete], [1, false]);
  ok(dir, 'decide', 'T-02', 'keep');
  assert.equal(status(db).complete, false);
  ok(dir, 'decide', 'T-02', 'drop', '--reason', 'x');
  assert.equal(status(db).complete, true);
});

test('work that no scheduler owns needs the owner', () => {
  const { db } = setup(['a', 'b', 'c', 'd', 'e'].map((k) => T(k, ['R-01'])));
  const put = db.prepare('UPDATE tasks SET status = ?, needs_you = ? WHERE id = ?');
  put.run('in_progress', null, 'T-01');
  put.run('testing', null, 'T-02');
  put.run('review', null, 'T-03');
  put.run('review', 'risk approval', 'T-04');
  const waiting = { id: 'T-04', reason: 'risk approval' };
  const stopped = ['T-01', 'T-02', 'T-03'].map((id) => ({ id, reason: 'scheduler stopped: run ggwp run' }));
  assert.deepEqual(status(db).needs_you, [...stopped, waiting]);

  const setPid = db.prepare("INSERT OR REPLACE INTO meta VALUES('scheduler_pid', ?)");
  setPid.run(String(spawnSync('true').pid));
  assert.deepEqual(status(db).needs_you, [...stopped, waiting]);
  setPid.run(String(process.pid));
  assert.deepEqual(status(db).needs_you, [waiting]);
});

test('a project without requirements is not complete', () => {
  assert.equal(status(ready().db).complete, false);
});

test('no cli path reaches done', () => {
  const { dir, db } = setup();
  db.exec("UPDATE tasks SET status = 'review'");
  assert.equal(ggwp(dir, 'decide', 'T-01', 'done').code, 2);
  assert.equal(ggwp(dir, 'decide', 'T-01', 'toString').code, 2);
  assert.equal(ggwp(dir, 'move', 'T-01', 'done').code, 2);
  assert.equal(task(db).status, 'review');
});

test('rework invalidates an earlier risk approval', () => {
  const { dir, db } = setup();
  toInProgress(db, 'T-01');
  const approve = () => db.exec('UPDATE tasks SET risk_approved = 1');
  approve();
  fail(db, 'T-01', 'tests');
  assert.equal(task(db).risk_approved, 0, 'fail');
  approve();
  requeue(db, 'T-01', 'merge conflict');
  assert.equal(task(db).risk_approved, 0, 'requeue');
  block(db, 'T-01', 'needs help');
  approve();
  ok(dir, 'decide', 'T-01', 'redirect', '--note', 'x');
  assert.equal(task(db).risk_approved, 0, 'redirect');
});

test('approve-risk is refused when no risk approval is pending', () => {
  const { dir, db } = setup();
  for (const pending of [null, 'requirement changed', 'merge deferred: dirty checkout']) {
    db.prepare("UPDATE tasks SET status = 'review', needs_you = ?").run(pending);
    const r = ggwp(dir, 'decide', 'T-01', 'approve-risk');
    assert.equal(r.code, 1, String(pending));
    assert.match(r.stderr, /no risk approval is pending/);
    assert.deepEqual([task(db).risk_approved, task(db).needs_you], [0, pending]);
  }
});

test('keep on a dropped dependency removes it, so the task can be promoted', () => {
  const { dir, db } = setup([T('a', ['R-01']), T('b', ['R-01']), T('c', ['R-01'], ['a', 'b'])]);
  ok(dir, 'decide', 'T-01', 'drop', '--reason', 'x');
  promote(db);
  assert.equal(task(db, 'T-03').needs_you, 'dependency dropped');
  ok(dir, 'decide', 'T-03', 'keep');
  assert.deepEqual(db.prepare('SELECT depends_on FROM task_deps').all().map((d) => d.depends_on), ['T-02']);
  assert.deepEqual(promote(db), []);
  assert.equal(task(db, 'T-03').needs_you, null);
  for (const to of ['in_progress', 'testing', 'review', 'done']) move(db, 'T-02', to);
  assert.deepEqual(promote(db), ['T-03']);
  assert.equal(task(db, 'T-03').needs_you, null);
});

test('keep is refused on scheduler waiting states', () => {
  const { dir, db } = setup();
  for (const [pending, action] of [['risk approval', /approve-risk/],
    ['merge deferred: dirty checkout', /clean checkout/]]) {
    db.prepare("UPDATE tasks SET status = 'review', needs_you = ?, triage = 1").run(pending);
    const r = ggwp(dir, 'decide', 'T-01', 'keep');
    assert.equal(r.code, 1, pending);
    assert.match(r.stderr, action);
    assert.deepEqual([task(db).needs_you, task(db).triage], [pending, 1]);
    assert.deepEqual(events(db), []);
  }
});

test('rework clears a scheduler wait state and nothing else', () => {
  const { dir, db } = setup();
  toInProgress(db, 'T-01');
  const rework = {
    fail: () => fail(db, 'T-01', 'tests', undefined, 99),
    requeue: () => requeue(db, 'T-01', 'merge conflict'),
    redirect: () => {
      block(db, 'T-01', 'needs help');
      ok(dir, 'decide', 'T-01', 'redirect', '--note', 'x');
      move(db, 'T-01', 'in_progress');
    },
  };
  for (const [name, act] of Object.entries(rework)) {
    for (const [before, after] of [['risk approval', null], ['merge deferred: dirty', null],
      ['requirement changed', 'requirement changed'], [null, null]]) {
      db.prepare('UPDATE tasks SET needs_you = ?').run(before);
      act();
      assert.equal(task(db).needs_you, after, `${name}: ${before}`);
    }
  }
});

test('discovered work that is already a task is skipped, however it is spelled', () => {
  const { db } = setup();
  for (const title of ['Task a', '  task   A. ', '"TASK a"!']) {
    assert.equal(addDiscovered(db, { title, description: 'd' }), null, title);
  }
  assert.equal(addDiscovered(db, { title: 'Task a b', description: 'd' }), 'T-02');
});

test('discovered work waits in backlog until the owner keeps it', () => {
  const { dir, db } = setup();
  assert.equal(addDiscovered(db, { title: 'Slow query', description: 'Add an index' }), 'T-02');
  assert.equal(addDiscovered(db, { title: 'Slow query', description: 'again' }), null);
  assert.equal(addDiscovered(db, { title: ' ', description: 'no title' }), null);
  const t = task(db, 'T-02');
  assert.deepEqual([t.status, t.triage, t.needs_you, t.description], ['backlog', 1, 'triage', 'Add an index']);
  assert.deepEqual(status(db).columns.backlog.find((x) => x.id === 'T-02').requirements, []);
  assert.deepEqual(promote(db), ['T-01']);
  ok(dir, 'decide', 'T-02', 'keep');
  assert.deepEqual(promote(db), ['T-02']);
});
