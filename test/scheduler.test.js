import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { AlreadyRunning, overlaps, runScheduler } from '../src/scheduler.js';
import { R, T, ggwp, git, importFile, ready, stubPlan, writeAgents } from './helpers.js';

const { PATH } = process.env;
afterEach(() => {
  process.env.PATH = PATH;
  delete process.env.GGWP_CLAUDE_BIN;
  delete process.env.GGWP_STUB_PLAN;
});

const report = (extra) => ({
  done: [], not_done: [], deviations: [], discovered: [], needs_help: null, test_files: [], ...extra,
});
/** Stub entry of a developer or test-writer that commits these files. */
const work = (files, { result, ...extra } = {}) => ({ files, commit: true, result: report(result), ...extra });
const idle = (result) => ({ result: report(result) });
const reviewed = (...findings) => ({ result: { findings } });
const CRASH = { is_error: true, raw: JSON.stringify({ type: 'result', is_error: true, result: 'usage limit reached' }) };

const play = (dir, plan) => Object.assign(process.env, stubPlan(dir, plan));

/** Project with imported tasks T-01, T-02, ... whose workers play the stub plan. */
function project(plan, { tasks = [T('a', ['R-01'])], tests, testCommand, commands = testCommand && { test: testCommand }, agents } = {}) {
  const p = ready({ tests });
  if (commands) {
    writeFileSync(join(p.dir, '.ggwp/project.json'), JSON.stringify({ base_branch: 'master', ...commands }));
  }
  if (agents) writeAgents(p.dir, agents);
  if (commands || agents) git(p.dir, 'commit', '-q', '-am', 'configure');
  const r = importFile(p.dir, { requirements: [R('R-01')], tasks });
  assert.equal(r.code, 0, r.stderr);
  play(p.dir, plan);
  return { ...p, base: head(p.dir) };
}

const head = (dir, ref = 'master') => git(dir, 'rev-parse', ref);
const task = (db, id = 'T-01') => ({ ...db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) });
const schedulerPid = (db) => db.prepare("SELECT value FROM meta WHERE key = 'scheduler_pid'").get()?.value;
const events = (db, kind, id = 'T-01') =>
  db.prepare('SELECT at, detail, log_path FROM events WHERE task_id = ? AND kind = ? ORDER BY id').all(id, kind);
const show = (dir, path) => git(dir, 'show', `master:${path}`);
const inBase = (dir) => git(dir, 'ls-tree', '-r', '--name-only', 'master').split('\n');
const calls = (dir, key) => readFileSync(join(dir, '.ggwp/tmp/stub-plan.json.calls'), 'utf8').trim().split('\n')
  .map((line) => JSON.parse(line)).filter((c) => c.key === key).map((c) => c.args);
const prompts = (dir, key) => calls(dir, key).map((args) => args[args.indexOf('-p') + 1]);

async function until(condition) {
  const deadline = Date.now() + 30_000;
  while (!condition()) {
    assert.ok(Date.now() < deadline, `never happened: ${condition}`);
    await sleep(20);
  }
}
const working = (db, id = 'T-01') => until(() => task(db, id).status === 'in_progress');

function commitInBase(dir, file, content) {
  writeFileSync(join(dir, file), content);
  git(dir, 'add', file);
  git(dir, 'commit', '-q', '-m', `owner ${file}`);
}

test('two independent tasks run at the same time in separate worktrees', async () => {
  const { dir, db } = project({
    'developer:T-01': [work({ 'src/a/a.js': 'a\n' }, { sleep_ms: 600 })],
    'developer:T-02': [work({ 'src/b/b.js': 'b\n' }, { sleep_ms: 600 })],
    'reviewer:T-01': [reviewed()],
    'reviewer:T-02': [reviewed()],
  }, { tasks: [T('a', ['R-01']), T('b', ['R-01'])] });

  const run = runScheduler(dir);
  await working(db, 'T-02');
  assert.deepEqual(readdirSync(join(dir, '.ggwp/worktrees')).sort(), ['T-01', 'T-02']);
  assert.equal(task(db).pid, process.pid);
  assert.deepEqual(await run, { stopped: 'idle' });

  const ids = ['T-01', 'T-02'];
  const lastStart = ids.map((id) => events(db, 'in_progress', id)[0].at).sort().at(-1);
  const firstEnd = ids.map((id) => events(db, 'testing', id)[0].at).sort()[0];
  assert.ok(lastStart < firstEnd, `${lastStart} < ${firstEnd}`);
  for (const id of ids) assert.deepEqual([task(db, id).status, task(db, id).pid], ['done', null]);
  assert.equal(show(dir, 'src/a/a.js'), 'a');
  assert.equal(show(dir, 'src/b/b.js'), 'b');
  assert.deepEqual(readdirSync(join(dir, '.ggwp/worktrees')), []);
  assert.equal(git(dir, 'status', '--porcelain'), '');
  assert.equal(schedulerPid(db), undefined);
});

test('failing checks never reach done and block after three attempts', async () => {
  const { dir, db, base } = project({
    'developer:T-01': [1, 2, 3].map((n) => work({ 'src/a/a.js': `${n}\n` })),
  }, { testCommand: 'echo broken-by-$(cat src/a/a.js); false' });
  assert.deepEqual(await runScheduler(dir), { stopped: 'idle' });
  const t = task(db);
  assert.deepEqual([t.status, t.attempts, t.reason, t.pid], ['blocked', 3, 'checks failed: test', null]);
  assert.deepEqual(events(db, 'done'), []);
  assert.deepEqual(events(db, 'review'), []);
  assert.equal(head(dir), base);
  const [first, second] = prompts(dir, 'developer:T-01');
  for (const text of ['T-01', 'Task a', 'Do a', 'a works']) assert.ok(first.includes(text), text);
  assert.doesNotMatch(first, /broken-by/);
  assert.match(second, /broken-by-1/);
});

test('report without a commit does not reach testing', async () => {
  const { dir, db, base } = project({ 'developer:T-01': [idle(), idle(), idle()] });
  await runScheduler(dir);
  assert.deepEqual(events(db, 'testing'), []);
  assert.deepEqual([task(db).status, task(db).attempts, task(db).reason], ['blocked', 3, 'no commit']);
  assert.equal(head(dir), base);
});

test("the test-writer's commit does not count as the developer's", async () => {
  const { dir, db } = project({
    'test-writer:T-01': [work({ 't/a.test.js': 'x\n' }, { result: { test_files: ['t/a.test.js'] } })],
    'developer:T-01': [idle(), idle(), idle()],
  }, { tasks: [{ ...T('a', ['R-01']), acceptance_tests: true }] });
  await runScheduler(dir);
  assert.deepEqual(events(db, 'testing'), []);
  assert.deepEqual([task(db).status, task(db).reason], ['blocked', 'no commit']);
});

test('a test-writer that commits nothing fails the task and is asked again', async () => {
  const { dir, db } = project({
    'test-writer:T-01': [idle(), work({ 't/a.test.js': 'x\n' }, { result: { test_files: ['./t/a.test.js'] } })],
    'developer:T-01': [work({ 'src/a/a.js': 'a\n' })],
    'reviewer:T-01': [reviewed()],
  }, { tasks: [{ ...T('a', ['R-01']), acceptance_tests: true }] });
  await runScheduler(dir);
  const t = task(db);
  assert.deepEqual([t.status, t.attempts, t.protected_files], ['done', 1, '["t/a.test.js"]']);
});

test('uncommitted work does not help a task through the gate', async () => {
  // The stub does not commit files whose name starts with two dots.
  const { dir, db } = project({
    'developer:T-01': [work({ 'src/a/a.js': 'a\n', '..needed': 'x' }), work({ 'src/a/needed': 'x' })],
    'reviewer:T-01': [reviewed()],
  }, { testCommand: 'test -f ..needed || test -f src/a/needed' });
  await runScheduler(dir);
  assert.deepEqual([task(db).status, task(db).attempts], ['done', 1]);
});

test('killed worker ends blocked on the next run', async () => {
  const letters = ['a', 'b', 'c', 'd', 'e'];
  const { dir, db } = project({}, { tasks: letters.map((k) => T(k, ['R-01'])) });
  const dead = spawnSync('true').pid;
  const put = db.prepare('UPDATE tasks SET status = ?, pid = ?, needs_you = ? WHERE id = ?');
  put.run('in_progress', dead, null, 'T-01');
  put.run('testing', null, null, 'T-02');
  put.run('review', dead, null, 'T-03');
  put.run('review', null, 'risk approval', 'T-04');
  put.run('in_progress', process.ppid, null, 'T-05');
  assert.deepEqual(await runScheduler(dir), { stopped: 'idle' });
  for (const id of ['T-01', 'T-02', 'T-03']) {
    assert.deepEqual([task(db, id).status, task(db, id).reason, task(db, id).pid],
      ['blocked', 'agent process died', null], id);
  }
  assert.deepEqual([task(db, 'T-04').status, task(db, 'T-04').needs_you], ['review', 'risk approval']);
  assert.equal(task(db, 'T-05').status, 'in_progress');
});

test('run refuses a dirty checkout, the wrong branch and a missing base branch', () => {
  const { dir, db } = project({});
  writeFileSync(join(dir, 'x.txt'), 'x');
  const dirty = ggwp(dir, 'run');
  assert.equal(dirty.code, 1);
  assert.match(dirty.stderr, /uncommitted changes/);
  rmSync(join(dir, 'x.txt'));

  git(dir, 'checkout', '-q', '-b', 'other');
  const elsewhere = ggwp(dir, 'run');
  assert.equal(elsewhere.code, 1);
  assert.match(elsewhere.stderr, /not on the base branch "master"/);

  writeFileSync(join(dir, '.ggwp/project.json'), JSON.stringify({ test: 'true' }));
  const missing = ggwp(dir, 'run');
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /base_branch/);

  assert.equal(task(db).status, 'backlog');
  assert.equal(schedulerPid(db), undefined);
});

test('second scheduler is refused, even when the checkout is dirty', async () => {
  const { dir, db } = project({});
  db.prepare("INSERT INTO meta VALUES('scheduler_pid', ?)").run(String(process.pid));
  writeFileSync(join(dir, 'x.txt'), 'x');
  const r = ggwp(dir, 'run');
  assert.equal(r.code, 4);
  assert.match(r.stderr, new RegExp(`\\b${process.pid}\\b`));
  await assert.rejects(runScheduler(dir), AlreadyRunning);
  assert.equal(schedulerPid(db), String(process.pid));
});

test('a dead scheduler does not keep the next one out', async () => {
  const { dir, db } = project({ 'developer:T-01': [idle({ needs_help: 'which one?' })] });
  db.prepare("INSERT INTO meta VALUES('scheduler_pid', ?)").run(String(spawnSync('true').pid));
  assert.deepEqual(await runScheduler(dir), { stopped: 'idle' });
  assert.deepEqual([task(db).status, task(db).reason, task(db).attempts], ['blocked', 'which one?', 0]);
});

test('checkout dirtied mid-run defers the merge, and the next run completes it', async () => {
  const p = project({ 'developer:T-01': [], 'reviewer:T-01': [reviewed()] });
  const { dir, db, base } = p;
  const stray = join(dir, 'stray.txt');
  play(dir, {
    'developer:T-01': [work({ 'src/a/a.js': 'a\n', [stray]: 'owner\n' })],
    'reviewer:T-01': [reviewed()],
  });
  assert.deepEqual(await runScheduler(dir), { stopped: 'idle' });
  const t = task(db);
  assert.deepEqual([t.status, t.needs_you, t.attempts, t.pid], ['review', 'merge deferred: dirty', 0, null]);
  assert.equal(head(dir), base);
  assert.equal(readFileSync(stray, 'utf8'), 'owner\n');

  rmSync(stray);
  const r = ggwp(dir, 'run');
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^idle\nprogress: 100% \(1\/1 tasks done\)\nusage: 2 worker runs, .*\ncoverage: 1\/1 with task, 1\/1 proven \(complete\)\n[\s\S]*done: 1\n[\s\S]*needs you: nothing/);
  assert.deepEqual([task(db).status, task(db).needs_you], ['done', null]);
  assert.equal(show(dir, 'src/a/a.js'), 'a');
  // Nothing moved, so the first pass still stands; no worker ran again either.
  assert.equal(events(db, 'checks-passed').length, 1);
  assert.equal(calls(dir, 'developer:T-01').length, 1);
});

test('owner switching branch defers the merge and moves no branch', async () => {
  const { dir, db, base } = project({
    'developer:T-01': [work({ 'src/a/a.js': 'a\n' }, { sleep_ms: 500 })],
    'reviewer:T-01': [reviewed()],
  });
  const run = runScheduler(dir);
  await working(db);
  git(dir, 'checkout', '-q', '-b', 'other');
  await run;
  const t = task(db);
  assert.deepEqual([t.status, t.needs_you, t.attempts], ['review', 'merge deferred: wrong-branch', 0]);
  assert.deepEqual([head(dir), head(dir, 'other')], [base, base]);
});

test('a refused fast-forward defers the merge', async () => {
  const { dir, db, base } = project({
    'developer:T-01': [work({ 'src/a/a.js': 'a\n' })],
    'reviewer:T-01': [reviewed()],
  });
  writeFileSync(join(dir, '.git/index.lock'), '');
  await runScheduler(dir);
  assert.equal(task(db).status, 'review');
  assert.match(task(db).needs_you, /^merge deferred: fast-forward failed: .*index\.lock.*$/);
  assert.equal(head(dir), base);
});

test('developer changing protected tests is refused', async () => {
  const { dir, db } = project({
    'test-writer:T-01': [work({ 't/a.test.js': 'strict\n' }, { result: { test_files: ['t/a.test.js'] } })],
    'developer:T-01': [work({ 'src/a/a.js': 'a\n', 't/a.test.js': 'weak\n' }), work({ 't/a.test.js': 'strict\n' })],
    'reviewer:T-01': [reviewed()],
  }, { tasks: [{ ...T('a', ['R-01']), acceptance_tests: true }] });
  await runScheduler(dir);
  assert.deepEqual([task(db).status, task(db).attempts], ['done', 1]);
  assert.match(events(db, 'in_progress')[1].detail, /^changed protected tests: t\/a\.test\.js/);
  assert.equal(show(dir, 't/a.test.js'), 'strict');
  assert.match(prompts(dir, 'developer:T-01')[0], /not modify[\s\S]*t\/a\.test\.js/);
  assert.equal(calls(dir, 'test-writer:T-01').length, 1);
});

test('files the test-writer committed are protected even when its report omits them', async () => {
  const { dir, db, base } = project({
    'test-writer:T-01': [work({ 't/a.test.js': 'strict\n' })],
    'developer:T-01': [work({ 'src/a/a.js': 'a\n', 't/a.test.js': 'weak\n' })],
    'reviewer:T-01': [reviewed()],
  }, { tasks: [{ ...T('a', ['R-01']), acceptance_tests: true }], agents: { limits: { retries: 1 } } });
  await runScheduler(dir);
  assert.deepEqual([task(db).status, task(db).reason], ['blocked', 'changed protected tests: t/a.test.js']);
  assert.equal(task(db).protected_files, '["t/a.test.js"]');
  assert.equal(head(dir), base);
});

test('checks that change tracked files fail the task', async () => {
  const { dir, db, base } = project({
    'developer:T-01': [work({ 'src/a/a.js': 'a\n' })],
    'reviewer:T-01': [reviewed()],
  }, { agents: { limits: { retries: 1 } }, commands: { lint: 'echo formatted > src/a/a.js; touch untracked', test: 'true' } });
  await runScheduler(dir);
  assert.deepEqual([task(db).status, task(db).reason], ['blocked', 'checks changed tracked files: src/a/a.js']);
  assert.deepEqual(events(db, 'checks-passed'), []);
  assert.equal(head(dir), base);
});

for (const [decision, firstRun] of [
  [['keep'], CRASH],
  [['redirect', '--note', 'go on'], idle({ needs_help: 'which API?' })],
]) {
  test(`a weakened protected test is still caught after ${decision[0]}`, async () => {
    const { dir, db, base } = project({
      // The second entry must never be played: its commit would hide the developer's change.
      'test-writer:T-01': [
        work({ 't/a.test.js': 'strict\n' }, { result: { test_files: ['t/a.test.js'] } }),
        work({ 't/b.test.js': 'more\n' }, { result: { test_files: ['t/b.test.js'] } }),
      ],
      'developer:T-01': [{ ...work({ 'src/a/a.js': 'a\n', 't/a.test.js': 'weak\n' }), ...firstRun }, idle()],
      'reviewer:T-01': [reviewed()],
    }, { tasks: [{ ...T('a', ['R-01']), acceptance_tests: true }], agents: { limits: { retries: 1 } } });
    await runScheduler(dir);
    assert.equal(task(db).attempts, 0);
    assert.equal(ggwp(dir, 'decide', 'T-01', ...decision).code, 0);
    await runScheduler(dir);
    assert.equal(calls(dir, 'test-writer:T-01').length, 1);
    assert.equal(calls(dir, 'developer:T-01').length, 2);
    assert.deepEqual([task(db).status, task(db).reason], ['blocked', 'changed protected tests: t/a.test.js']);
    assert.equal(head(dir), base);
  });
}

const REWRITTEN = 'history with the acceptance tests was rewritten';
for (const [name, files, reason] of [
  ['deleted', { 't/a.test.js': null }, `t/a.test.js, ${REWRITTEN}`],
  ['left alone', {}, REWRITTEN],
]) {
  test(`amending the protected tests commit is refused, test ${name}`, async () => {
    const { dir, db, base } = project({
      'test-writer:T-01': [work({ 't/a.test.js': 'strict\n' }, { result: { test_files: ['t/a.test.js'] } })],
      'developer:T-01': [work({ 'src/a/a.js': 'a\n', ...files }, { amend: true })],
      'reviewer:T-01': [reviewed()],
    }, { tasks: [{ ...T('a', ['R-01']), acceptance_tests: true }], agents: { limits: { retries: 1 } } });
    await runScheduler(dir);
    assert.deepEqual(
      [task(db).status, task(db).attempts, task(db).reason],
      ['blocked', 1, `changed protected tests: ${reason}`],
    );
    assert.equal(head(dir), base);
  });
}

test('ai attribution in a commit is refused', async () => {
  const { dir, db, base } = project({
    'developer:T-01': [work({ 'src/a/a.js': 'a\n' }, { message: 'x\n\nCo-Authored-By: Claude <x@example.invalid>' })],
  }, { agents: { limits: { retries: 1 } } });
  await runScheduler(dir);
  assert.equal(task(db).status, 'blocked');
  assert.match(task(db).reason, /^ai attribution in commit/);
  assert.equal(head(dir), base);
});

test('a worker that leaves the task branch blocks the task', async () => {
  const { dir, db, base } = project({});
  play(dir, { 'developer:T-01': [{
    files: { [join(dir, '.git/worktrees/T-01/HEAD')]: 'ref: refs/heads/side\n' }, result: report(),
  }] });
  await runScheduler(dir);
  assert.deepEqual([task(db).status, task(db).reason], ['blocked', 'worker left the task branch']);
  assert.equal(head(dir), base);
});

test('worker error pauses the scheduler without counting an attempt', async () => {
  const { dir, db } = project({
    'developer:T-01': [CRASH],
    'developer:T-02': [work({ 'src/b/b.js': 'b\n' }, { sleep_ms: 500 })],
    'reviewer:T-02': [reviewed()],
  }, { tasks: ['a', 'b', 'c'].map((k) => T(k, ['R-01'])), agents: { limits: { parallel: 2 } } });
  const { stopped, reason } = await runScheduler(dir);
  assert.equal(stopped, 'paused');
  assert.match(reason, /usage limit reached/);
  const t = task(db);
  assert.deepEqual([t.status, t.attempts, t.pid], ['todo', 0, null]);
  assert.match(t.needs_you, /usage limit reached/);
  assert.equal(task(db, 'T-02').status, 'done'); // already running: allowed to finish
  assert.equal(task(db, 'T-03').status, 'todo'); // not started any more

  play(dir, { 'developer:T-03': [{ raw: 'not json' }] });
  const r = ggwp(dir, 'run');
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^paused: unreadable output: not json\nprogress: 33% .*\n(.*\n)*coverage:/);
  assert.equal(calls(dir, 'developer:T-01').length, 0); // waits for the owner
});

for (const role of ['test-writer', 'developer', 'reviewer']) {
  test(`a ${role} timeout blocks its task and the scheduler goes on`, async () => {
    const plan = {
      'test-writer:T-01': [work({ 't/a.test.js': 'x\n' })],
      'developer:T-01': [work({ 'src/a/a.js': 'a\n' })],
      'reviewer:T-01': [reviewed()],
      'test-writer:T-02': [idle({ needs_help: 'which one?' })],
    };
    plan[`${role}:T-01`][0].sleep_ms = 60_000;
    const { dir, db, base } = project(plan, {
      tasks: ['a', 'b'].map((k) => ({ ...T(k, ['R-01']), acceptance_tests: true })),
      agents: { limits: { parallel: 1, timeout_minutes: 0.2 } },
    });
    assert.deepEqual(await runScheduler(dir), { stopped: 'idle' });
    const t = task(db);
    assert.deepEqual([t.status, t.reason, t.needs_you, t.attempts, t.pid], ['blocked', 'worker timed out', null, 0, null]);
    assert.deepEqual([task(db, 'T-02').status, task(db, 'T-02').reason], ['blocked', 'which one?']);
    assert.equal(head(dir), base);
    assert.equal(ggwp(dir, 'decide', 'T-01', 'redirect', '--note', 'smaller steps').code, 0);
  });
}

test('checks that cannot start pause the scheduler without counting an attempt', async () => {
  const { dir, db } = project({ 'developer:T-01': [work({ 'src/a/a.js': 'a\n' })] });
  const bin = mkdtempSync(join(tmpdir(), 'ggwp-no-sh-'));
  try {
    if (process.platform === 'win32') {
      // Links need extra rights there; this folder of Git for Windows has git but no sh.
      process.env.PATH = PATH.split(delimiter).find((p) => /[\\/]git[\\/]cmd[\\/]?$/i.test(p));
    } else {
      symlinkSync(process.execPath, join(bin, 'node'));
      symlinkSync(spawnSync('which', ['git'], { encoding: 'utf8' }).stdout.trim(), join(bin, 'git'));
      process.env.PATH = bin;
    }
    assert.deepEqual(await runScheduler(dir), { stopped: 'paused', reason: 'infrastructure: test' });
  } finally {
    process.env.PATH = PATH;
    rmSync(bin, { recursive: true });
  }
  assert.deepEqual([task(db).status, task(db).attempts, task(db).needs_you], ['todo', 0, 'infrastructure: test']);

  // The developer's earlier commit still counts: there may be nothing left to do.
  play(dir, { 'developer:T-01': [idle()], 'reviewer:T-01': [reviewed()] });
  assert.equal(ggwp(dir, 'decide', 'T-01', 'keep').code, 0);
  await runScheduler(dir);
  assert.deepEqual([task(db).status, task(db).attempts], ['done', 0]);
});

test('a reviewer error returns the task without an attempt', async () => {
  const { dir, db, base } = project({ 'developer:T-01': [work({ 'src/a/a.js': 'a\n' })], 'reviewer:T-01': [CRASH] });
  assert.equal((await runScheduler(dir)).stopped, 'paused');
  assert.deepEqual([task(db).status, task(db).attempts, task(db).risk_approved], ['todo', 0, 0]);
  assert.match(task(db).needs_you, /usage limit reached/);
  assert.equal(head(dir), base);
});

test('risk path waits for approval, then merges', async () => {
  const { dir, db, base } = project({
    'developer:T-01': [work({ 'src/auth/a.js': 'a\n' })],
    'reviewer:T-01': [reviewed()],
  }, { agents: { risk_paths: ['src/auth/**'] } });
  await runScheduler(dir);
  assert.deepEqual([task(db).status, task(db).needs_you, task(db).pid], ['review', 'risk approval', null]);
  assert.equal(head(dir), base);

  await runScheduler(dir); // still not approved
  assert.deepEqual([task(db).status, task(db).needs_you], ['review', 'risk approval']);

  assert.equal(ggwp(dir, 'decide', 'T-01', 'approve-risk').code, 0);
  assert.deepEqual(await runScheduler(dir), { stopped: 'idle' });
  assert.equal(task(db).status, 'done');
  assert.equal(show(dir, 'src/auth/a.js'), 'a');
});

for (const file of ['.ggwp/project.json', '.ggwp/.gitignore', '.claude/settings.json', 'src/.claude/x.md',
  '.Claude/settings.json', 'src/.CLAUDE/x.md']) {
  test(`a change to ${file} waits for approval without being configured`, async () => {
    const { dir, db, base } = project({
      'developer:T-01': [work({ [file]: '{"base_branch":"master","test":"true"}\n' })],
      'reviewer:T-01': [reviewed()],
    });
    await runScheduler(dir);
    assert.deepEqual([task(db).status, task(db).needs_you], ['review', 'risk approval']);
    assert.equal(head(dir), base);
  });
}

test('merge conflict requeues without an attempt', async () => {
  const { dir, db } = project({
    'developer:T-01': [work({ 'shared.txt': 'worker\n' }, { sleep_ms: 500 }), work({ 'shared.txt': 'both\n' })],
    'reviewer:T-01': [reviewed(), reviewed()],
  });
  const run = runScheduler(dir);
  await working(db);
  commitInBase(dir, 'shared.txt', 'owner\n');
  await run;
  const t = task(db);
  assert.deepEqual([t.status, t.attempts], ['done', 0]);
  assert.match(t.note, /^merge conflict with master/);
  assert.match(prompts(dir, 'developer:T-01')[1], /merge conflict with master/);
  assert.equal(show(dir, 'shared.txt'), 'both');
});

test('checks run again on the merged tree before it reaches base', async () => {
  const { dir, db } = project({
    'developer:T-01': [work({ 'src/a/a.js': 'a\n' }, { sleep_ms: 500 }), work({ 'src/a/fixed': 'x' })],
    'reviewer:T-01': [reviewed(), reviewed()],
  }, { testCommand: 'test ! -f owner.txt || test -f src/a/fixed' });
  const run = runScheduler(dir);
  await working(db);
  commitInBase(dir, 'owner.txt', 'x');
  await run;
  assert.deepEqual([task(db).status, task(db).attempts], ['done', 1]);
  assert.equal(events(db, 'in_progress')[1].detail, 'checks failed: test');
  assert.equal(events(db, 'checks-passed').at(-1).detail, head(dir));
  assert.ok(inBase(dir).includes('owner.txt'));
});

test('tasks that reach the merge together are merged one at a time', async () => {
  const keys = ['a', 'b', 'c'];
  const ids = ['T-01', 'T-02', 'T-03'];
  const { dir, db } = project(Object.fromEntries(keys.flatMap((k, i) => [
    [`developer:${ids[i]}`, [work({ [`src/${k}/${k}.js`]: `${k}\n` }, { sleep_ms: 800 })]],
    [`reviewer:${ids[i]}`, [reviewed()]],
  ])), {
    tasks: keys.map((k) => T(k, ['R-01'])),
    // owner.txt only exists once base is merged in, so only merge-step checks leave marks.
    // Each holds on until all three tasks are in review: the others arrive while it runs.
    testCommand: `test ! -f owner.txt && exit 0
      mark() { echo "$1 $(basename "$PWD")" >> ../../tmp/merge-checks; }
      mark start
      for i in $(seq 200); do
        test "$(grep -c '^{"key":"reviewer' ../../tmp/stub-plan.json.calls)" = 3 && break
        sleep 0.05
      done
      sleep 1
      mark end`,
  });
  const run = runScheduler(dir);
  await until(() => ids.every((id) => task(db, id).status === 'in_progress'));
  commitInBase(dir, 'owner.txt', 'x'); // every task is now behind base
  assert.deepEqual(await run, { stopped: 'idle' });

  const marks = readFileSync(join(dir, '.ggwp/tmp/merge-checks'), 'utf8').trim().split('\n');
  const order = marks.filter((m) => m.startsWith('start ')).map((m) => m.slice(6));
  assert.deepEqual([...order].sort(), ids);
  assert.deepEqual(marks, order.flatMap((id) => [`start ${id}`, `end ${id}`])); // no interval inside another
  for (const id of ids) assert.deepEqual([task(db, id).status, task(db, id).attempts], ['done', 0], id);
  for (const k of keys) assert.equal(show(dir, `src/${k}/${k}.js`), k);
});

test('critical review finding sends the task back', async () => {
  const { dir, db } = project({
    'developer:T-01': [work({ 'src/a/a.js': 'bad\n' }), work({ 'src/a/a.js': 'good\n' })],
    'reviewer:T-01': [
      reviewed({ severity: 'critical', file: 'src/a/a.js', summary: 'loses data' }),
      reviewed({ severity: 'note', file: 'src/a/a.js', summary: 'odd name' }),
    ],
  });
  await runScheduler(dir);
  assert.deepEqual([task(db).status, task(db).attempts], ['done', 1]);
  assert.match(prompts(dir, 'developer:T-01')[1], /src\/a\/a\.js: loses data/);
  assert.match(events(db, 'review-notes')[0].detail, /odd name/);

  const logs = join(dir, '.ggwp/logs');
  const args = calls(dir, 'reviewer:T-01')[1];
  const diff = join(logs, 'T-01-review-2.diff');
  assert.equal(args[args.indexOf('--add-dir') + 1], logs);
  for (const text of [diff, 'Task a', 'a works']) assert.ok(prompts(dir, 'reviewer:T-01')[1].includes(text), text);
  assert.match(readFileSync(diff, 'utf8'), /^\+good$/m);
  assert.match(readFileSync(join(logs, 'T-01-review-1.diff'), 'utf8'), /^\+bad$/m);
});

test('discovered work lands in backlog flagged for triage', async () => {
  const discovered = [{ title: 'Slow query', description: 'Add an index' }];
  const { dir, db } = project({
    'developer:T-01': [work({ 'src/a/a.js': 'a\n' }, { result: { discovered } })],
    'developer:T-02': [work({ 'src/b/b.js': 'b\n' }, { result: { discovered } })],
    'reviewer:T-01': [reviewed()],
    'reviewer:T-02': [reviewed()],
  }, { tasks: [T('a', ['R-01']), T('b', ['R-01'])] });
  assert.deepEqual(await runScheduler(dir), { stopped: 'idle' });
  const found = db.prepare("SELECT * FROM tasks WHERE title = 'Slow query'").all();
  assert.equal(found.length, 1);
  assert.deepEqual([found[0].status, found[0].triage, found[0].needs_you], ['backlog', 1, 'triage']);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM task_requirements WHERE task_id = ?').get(found[0].id).n, 0);
});

test('the developer is told which open tasks are already planned', async () => {
  const { dir, db } = project({
    'developer:T-01': [idle({ needs_help: 'x' })],
  }, { tasks: [T('a', ['R-01']), T('b', ['R-01'], ['a']), T('c', ['R-01'], ['a'])] });
  assert.equal(ggwp(dir, 'decide', 'T-03', 'drop', '--reason', 'x').code, 0);
  await runScheduler(dir);
  assert.equal(task(db).status, 'blocked');
  const planned = prompts(dir, 'developer:T-01')[0].split('## Already planned (do not report these as discovered)\n')[1];
  assert.equal(planned, '- Task b');
});

test('a task the owner drops mid-run stays dropped and is not merged', async () => {
  const { dir, db, base } = project({ 'developer:T-01': [work({ 'src/a/a.js': 'a\n' }, { sleep_ms: 500 })] });
  const run = runScheduler(dir);
  await working(db);
  assert.equal(ggwp(dir, 'decide', 'T-01', 'drop', '--reason', 'not needed').code, 0);
  assert.deepEqual(await run, { stopped: 'idle' });
  assert.deepEqual([task(db).status, task(db).reason], ['dropped', 'not needed']);
  assert.equal(head(dir), base);
});

test('a redirected task runs again with the note, on top of its earlier commits', async () => {
  const { dir, db } = project({
    'developer:T-01': [work({ 'src/a/a.js': 'a\n' }, { result: { needs_help: 'which API?' } }), idle()],
    'reviewer:T-01': [reviewed()],
  });
  await runScheduler(dir);
  assert.equal(task(db).status, 'blocked');
  assert.equal(ggwp(dir, 'decide', 'T-01', 'redirect', '--note', 'the second one').code, 0);
  await runScheduler(dir);
  assert.equal(task(db).status, 'done');
  assert.match(prompts(dir, 'developer:T-01')[1], /the second one/);
});

test('once starts what can start now: no overlap, no more than the limit, no unblocked work', async () => {
  const shared = { paths: ['src/a/x.js'] };
  const { dir, db } = project({
    'developer:T-01': [work({ 'src/a/a.js': 'a\n' })],
    'reviewer:T-01': [reviewed()],
    'developer:T-03': [work({ 'src/c/c.js': 'c\n' })],
    'reviewer:T-03': [reviewed()],
  }, {
    tasks: [T('a', ['R-01']), { ...T('b', ['R-01']), ...shared }, T('c', ['R-01']), T('d', ['R-01']),
      T('e', ['R-01'], ['a'])],
    agents: { limits: { parallel: 2 } },
  });
  assert.deepEqual(await runScheduler(dir, { once: true }), { stopped: 'idle' });
  assert.deepEqual(['T-01', 'T-02', 'T-03', 'T-04', 'T-05'].map((id) => task(db, id).status),
    ['done', 'todo', 'done', 'todo', 'backlog']);
});

test('path lists overlap by the part before the first wildcard', () => {
  for (const [a, b, expected] of [
    [['src/a/**'], ['src/b/**'], false],
    [['src/a/**'], ['src/a/x.js'], true],
    [['src/a/x.js'], ['src/a/**'], true],
    [['src/a/**', 'docs/x.md'], ['docs/*'], true],
    [['**/x.js'], ['src/a.js'], true],
    [['src/a?.js'], ['src/b.js'], false],
    [[], ['src/a.js'], true],
    [['src/a.js'], [], true],
  ]) assert.equal(overlaps(a, b), expected, `${a} vs ${b}`);
});

test('no push happens', async () => {
  const { dir, db } = project({ 'developer:T-01': [work({ 'src/a/a.js': 'a\n' })], 'reviewer:T-01': [reviewed()] });
  const remote = mkdtempSync(join(tmpdir(), 'ggwp remote '));
  try {
    git(remote, 'init', '-q', '--bare');
    git(dir, 'remote', 'add', 'origin', remote);
    git(dir, 'push', '-q', '-u', 'origin', 'master');
    const refs = git(remote, 'for-each-ref');
    await runScheduler(dir);
    assert.equal(task(db).status, 'done');
    assert.notEqual(head(dir), head(dir, 'origin/master'));
    assert.equal(git(remote, 'for-each-ref'), refs);
  } finally {
    rmSync(remote, { recursive: true });
  }
});

test('every worker run is recorded with its stream, and the last run is closed', async () => {
  const usage = { input_tokens: 1, output_tokens: 7 };
  const events = [
    { type: 'system', subtype: 'init', model: 'stub-model' },
    { type: 'assistant', message: { id: 'm', usage, content: [{ type: 'tool_use', name: 'Edit', input: { file_path: 'a.txt' } }] } },
  ];
  const { dir, db } = project({
    'developer:T-01': [work({ 'a.txt': 'a' }, { events, sleep_ms: 1500, totals: { total_cost_usd: 0.25, num_turns: 3 } })],
    'reviewer:T-01': [reviewed()],
  });
  const run = runScheduler(dir);
  const runs = () => db.prepare('SELECT * FROM runs ORDER BY id').all().map((r) => ({ ...r }));
  await until(() => runs()[0]?.activity === 'Edit a.txt'); // seen while the worker still runs
  assert.equal(runs()[0].ended_at, null);
  await run;
  assert.deepEqual(runs().map((r) => [r.role, r.model, r.outcome, r.cost_usd, r.output_tokens]),
    [['developer', 'stub-model', 'report', 0.25, 7], ['reviewer', null, 'review', null, 0]]);
  assert.ok(runs().every((r) => r.ended_at));
});
