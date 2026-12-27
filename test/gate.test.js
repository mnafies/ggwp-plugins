import assert from 'node:assert/strict';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  attributionHits, changedFiles, globMatch, runChecks, touchesProtected, touchesRisk,
} from '../src/gate.js';
import { ggwp, git, ready, tmpProject, writeAgents } from './helpers.js';

const setCommands = (dir, commands) =>
  writeFileSync(join(dir, '.ggwp/project.json'), JSON.stringify(commands));

function commit(dir, file, ...messages) {
  writeFileSync(join(dir, file), `${file}\n`);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', ...(messages.length ? messages : [`add ${file}`]).flatMap((m) => ['-m', m]));
}

function branched() {
  const dir = tmpProject();
  git(dir, 'checkout', '-q', '-b', 'work');
  return dir;
}

test('gate never passes without a test command', async () => {
  const p = tmpProject({ tests: 'none' });
  const r = await runChecks(p, p, 'T-01');
  assert.equal(r.ok, false);
  assert.equal(r.failed, 'no test command');

  setCommands(p, { install: 'true', test: ' \n ' });
  assert.equal((await runChecks(p, p, 'T-01')).failed, 'no test command');

  rmSync(join(p, '.ggwp/project.json'));
  const missing = await runChecks(p, p, 'T-01');
  assert.equal(missing.ok, false);
  assert.equal(missing.failed, 'no test command');
});

test('gate fails on non-zero exit and keeps the log', async () => {
  const p = tmpProject({ tests: 'fail' });
  const r = await runChecks(p, p, 'T-01');
  assert.equal(r.ok, false);
  assert.equal(r.failed, 'test');
  assert.ok(existsSync(r.logPath));
});

test('gate runs the commands in order in cwd and stops at the first failure', async () => {
  const p = tmpProject();
  const cwd = tmpProject();
  setCommands(p, {
    install: 'echo install; pwd -P', build: 'echo build >&2', lint: 'echo lint; exit 7', test: 'echo tested',
  });
  const r = await runChecks(p, cwd, 'T-01');
  assert.equal(r.failed, 'lint');
  const log = readFileSync(r.logPath, 'utf8');
  assert.match(log, /install\n.*\n[\s\S]*build\n[\s\S]*lint\n/);
  assert.ok(log.includes(basename(cwd)));
  assert.doesNotMatch(log, /tested/);
});

test('gate passes when every command passes', async () => {
  const p = tmpProject();
  const r = await runChecks(p, p, 'T-01');
  assert.equal(r.ok, true);
  assert.equal(r.failed, null);
  assert.ok(existsSync(r.logPath));
});

test('log label cannot escape the log directory', async () => {
  const p = tmpProject();
  const r = await runChecks(p, p, '../../a b/c');
  assert.equal(dirname(r.logPath), join(p, '.ggwp/logs'));
  assert.match(basename(r.logPath), /^[\w.-]+\.log$/);
});

test('gate kills a command and its children after the timeout', async () => {
  const p = tmpProject();
  writeAgents(p, { limits: { timeout_minutes: 0.005 } });
  setCommands(p, { test: 'sleep 5' });
  const started = Date.now();
  const r = await runChecks(p, p, 'T-01');
  assert.ok(Date.now() - started < 3000);
  assert.deepEqual([r.ok, r.failed, r.infra], [false, 'timeout: test', false]);

  setCommands(p, { test: '(sleep 1; touch survived) & wait' });
  await runChecks(p, p, 'T-01');
  await sleep(1500);
  assert.ok(!existsSync(join(p, 'survived')));
});

test('gate reports a command that cannot be spawned as infrastructure failure', async () => {
  const p = tmpProject();
  const r = await runChecks(p, join(p, 'does-not-exist'), 'T-01');
  assert.deepEqual([r.ok, r.failed, r.infra], [false, 'infrastructure: test', true]);
});

test('gate does not block the event loop', async () => {
  const p = tmpProject();
  setCommands(p, { test: 'sleep 0.3' });
  const order = [];
  const checks = runChecks(p, p, 'T-01').then(() => order.push('checks'));
  setTimeout(() => order.push('timer'), 50);
  await checks;
  assert.deepEqual(order, ['timer', 'checks']);
});

test('changedFiles lists what the branch changed since it left base', () => {
  const dir = branched();
  assert.deepEqual(changedFiles(dir, 'master'), []);
  commit(dir, 'a b.txt');
  commit(dir, 'é.txt');
  git(dir, 'checkout', '-q', 'master');
  commit(dir, 'only-on-master.txt');
  git(dir, 'checkout', '-q', 'work');
  assert.deepEqual(changedFiles(dir, 'master').sort(), ['a b.txt', 'é.txt']);
});

test('changedFiles reports both sides of a rename', () => {
  const dir = tmpProject();
  commit(dir, 'kept.test.js');
  git(dir, 'checkout', '-q', '-b', 'work');
  renameSync(join(dir, 'kept.test.js'), join(dir, 'gone.js'));
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'rename');
  assert.deepEqual(changedFiles(dir, 'master').sort(), ['gone.js', 'kept.test.js']);
});

test('diff checks refuse an empty or unknown base', () => {
  const dir = branched();
  commit(dir, 'a.txt');
  for (const base of ['', 'no-such-branch']) {
    assert.throws(() => changedFiles(dir, base));
    assert.throws(() => attributionHits(dir, base));
  }
});

test('protected files match exactly, risk paths by glob', () => {
  const files = ['test/a.test.js', 'src/auth/login.ts', 'src/a.js'];
  assert.deepEqual(touchesProtected(files, ['test/a.test.js', 'src', 'a.js']), ['test/a.test.js']);
  assert.deepEqual(touchesRisk(files, ['**/auth/**', 'migrations/**']), ['src/auth/login.ts']);
  assert.deepEqual(touchesRisk(files, []), []);
});

test('globMatch', () => {
  assert.ok(globMatch('**/auth/**', 'src/auth/login.ts'));
  assert.ok(globMatch('src/*.js', 'src/a.js'));
  assert.ok(!globMatch('src/*.js', 'src/x/a.js'));
});

test('globMatch: ** spans segments including none', () => {
  assert.ok(globMatch('**/auth/**', 'auth/x.ts'));
  assert.ok(globMatch('**/auth/**', 'a/b/auth/c/d.ts'));
  assert.ok(!globMatch('**/auth/**', 'src/oauth/x.ts'));
  assert.ok(!globMatch('**/auth/**', 'src/authz/x.ts'));
  assert.ok(globMatch('src/**/*.js', 'src/a.js'));
  assert.ok(globMatch('src/**/*.js', 'src/x/y/a.js'));
  assert.ok(globMatch('**', 'a/b'));
});

test('globMatch: ? is one non-slash character, the rest is literal', () => {
  assert.ok(globMatch('a?.js', 'ab.js'));
  assert.ok(!globMatch('a?.js', 'a.js'));
  assert.ok(!globMatch('a?b', 'a/b'));
  assert.ok(!globMatch('a.js', 'abjs'));
  assert.ok(globMatch('app/(x)/[id]+{1}^$|.ts', 'app/(x)/[id]+{1}^$|.ts'));
  assert.ok(!globMatch('src/a', 'src/a.js'));
});

test('attribution in a commit message is detected', () => {
  const dir = branched();
  commit(dir, 'a.txt');
  commit(dir, 'b.txt', 'add b', 'Co-Authored-By: Claude <noreply@anthropic.com>');
  commit(dir, 'c.txt', 'add c', 'Co-Authored-By: A Person <person@example.invalid>');
  assert.deepEqual(attributionHits(dir, 'master'), ['add b']);
  commit(dir, 'd.txt', 'add d 🤖');
  commit(dir, 'e.txt', 'add e', 'Generated with a tool');
  assert.deepEqual(attributionHits(dir, 'master').sort(), ['add b', 'add d 🤖', 'add e']);
});

test('baseline exits 1 when tests fail', () => {
  const { dir } = ready({ tests: 'fail' });
  const r = ggwp(dir, 'baseline');
  assert.equal(r.code, 1);
  assert.match(r.stderr, /baseline failed: test\b/);
});

test('baseline records an event on a passing project', () => {
  const { dir, db } = ready();
  assert.equal(ggwp(dir, 'baseline').code, 0);
  const events = db.prepare("SELECT task_id, detail, log_path FROM events WHERE kind = 'baseline'").all();
  assert.equal(events.length, 1);
  assert.equal(events[0].task_id, null);
  assert.equal(events[0].detail, null);
  assert.ok(existsSync(events[0].log_path));
  db.close();
});
