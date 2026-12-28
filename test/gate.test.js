import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  attributionHits, changedFiles, globMatch, runChecks, touchesProtected, touchesRisk,
} from '../src/gate.js';
import { killAll } from '../src/procs.js';
import { BIN, R, T, ggwp, git, importFile, ready, tmpProject, writeAgents } from './helpers.js';

// In Git Bash $$ and $! are not Windows process ids.
const writePid = (variable) =>
  `${process.platform === 'win32' ? `cat /proc/${variable}/winpid` : `echo ${variable}`} > child.pid`;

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

async function until(condition, ms = 10_000) {
  const end = Date.now() + ms;
  while (!condition()) {
    assert.ok(Date.now() < end, 'condition not met in time');
    await sleep(20);
  }
}

function alive(pid) {
  try {
    return process.kill(pid, 0);
  } catch (err) {
    if (err.code !== 'ESRCH') throw err;
    return false;
  }
}

test('an interrupted gate kills its commands and still dies by the signal', async (t) => {
  const p = tmpProject();
  setCommands(p, { test: `sh -c '${writePid('$$')}; sleep 30'` });
  const script = join(p, 'run-checks.mjs');
  writeFileSync(script, `import { runChecks } from '${new URL('../src/gate.js', import.meta.url)}';
await runChecks(process.argv[2], process.argv[2], 'T-01');
`);
  const runner = spawn(process.execPath, [script, p], { stdio: 'inherit' });
  const exited = new Promise((resolve) => runner.on('exit', (code, signal) => resolve(signal)));
  let pid;
  t.after(() => {
    runner.kill('SIGKILL');
    if (pid && alive(pid)) process.kill(pid, 'SIGKILL');
  });
  const pidFile = join(p, 'child.pid');
  await until(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8').endsWith('\n'));
  pid = Number(readFileSync(pidFile, 'utf8'));

  runner.kill('SIGTERM');
  assert.equal(await exited, 'SIGTERM');
  await until(() => !alive(pid), 2000);
});

test('a background process left by a check is killed when its shell exits', async (t) => {
  const p = tmpProject();
  setCommands(p, { test: `sleep 30 & ${writePid('$!')}` });
  assert.equal((await runChecks(p, p, 'T-01')).ok, true);
  const pid = Number(readFileSync(join(p, 'child.pid'), 'utf8'));
  t.after(() => alive(pid) && process.kill(pid, 'SIGKILL'));
  await until(() => !alive(pid), 2000);
});

test('test code run by the gate cannot take owner decisions', async () => {
  const { dir, db } = ready();
  assert.equal(importFile(dir, { requirements: [R('R-01')], tasks: [T('a', ['R-01'])] }).code, 0);
  setCommands(dir, { test: `'${BIN}' waive R-01 --reason x` });
  assert.equal((await runChecks(dir, dir, 'T-01')).failed, 'test');
  assert.equal(db.prepare('SELECT waived_reason FROM requirements').get().waived_reason, null);
});

test('killAll ends a running check', async () => {
  const p = tmpProject();
  setCommands(p, { test: 'touch started; sleep 30' });
  const checks = runChecks(p, p, 'T-01');
  await until(() => existsSync(join(p, 'started')));
  const killed = Date.now();
  killAll();
  const r = await checks;
  assert.ok(Date.now() - killed < 2000);
  assert.deepEqual([r.ok, r.failed, r.infra], [false, 'test', false]);
});

test('gate reports a synchronous spawn error as infrastructure failure', async () => {
  const p = tmpProject();
  // An argument this long makes spawn itself throw E2BIG.
  setCommands(p, { test: `true ${'x'.repeat(2 ** 21)}` });
  const r = await runChecks(p, p, 'T-01');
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
  commit(dir, 'e.txt', 'add e', 'types generated with protoc');
  commit(dir, 'f.txt', 'add f', 'Generated with [Claude Code](https://example.invalid)');
  commit(dir, 'g.txt', 'add g', 'generated with claude');
  assert.deepEqual(attributionHits(dir, 'master').sort(), ['add b', 'add d 🤖', 'add f', 'add g']);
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

test('check runs the commands of GGWP_PROJECT_DIR in the current directory, without a database', () => {
  const p = tmpProject();
  setCommands(p, { install: '', build: '', lint: '', test: 'test -f marker.txt' });
  const cwd = join(p, 'sub');
  mkdirSync(cwd);
  const env = { GGWP_WORKER: '1', GGWP_PROJECT_DIR: p };

  const failed = ggwp(cwd, 'check', { env });
  assert.equal(failed.code, 1);
  assert.equal(failed.stdout, '');
  assert.match(failed.stderr, /^checks failed: test\n== test: test -f marker\.txt\n== test failed: exit 1\n/);

  writeFileSync(join(cwd, 'marker.txt'), '');
  const passed = ggwp(cwd, 'check', { env });
  assert.deepEqual([passed.code, passed.stdout, passed.stderr], [0, 'checks passed\n', '']);
  assert.ok(!existsSync(join(cwd, '.ggwp')));
  assert.ok(!existsSync(join(p, '.ggwp/state.db')));
});

test('check prints only the last 40 lines of the log', () => {
  const p = tmpProject();
  setCommands(p, { install: '', build: '', lint: '', test: 'seq 100; false' });
  const lines = ggwp(p, 'check', { env: { GGWP_PROJECT_DIR: '' } }).stderr.trimEnd().split('\n');
  assert.equal(lines.length, 41);
  assert.equal(lines[1], '62');
  assert.equal(lines.at(-1), '== test failed: exit 1');
});

test('check needs a project.json', () => {
  const p = tmpProject();
  rmSync(join(p, '.ggwp/project.json'));
  const r = ggwp(p, 'check', { env: { GGWP_PROJECT_DIR: p } });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /project\.json/);
});

test('a worker may only run check', () => {
  const { dir, db } = ready();
  db.close();
  const env = { GGWP_WORKER: '1', GGWP_PROJECT_DIR: dir };
  for (const args of [['status'], ['import', 'x'], ['fix', '--title', 't'], ['init'], ['config', 'check'], ['baseline']]) {
    const r = ggwp(dir, ...args, { env });
    assert.equal(r.code, 3, args.join(' '));
    assert.match(r.stderr, /workers may only run "ggwp check"/);
  }
  assert.equal(ggwp(dir, 'check', { env }).code, 0);
});

test('risk paths match whatever the letter case, as the macOS file system does', () => {
  const files = ['.GGWP/project.json', 'src/.Claude/x.md', 'src/Auth/login.js', 'src/cart.js'];
  assert.deepEqual(touchesRisk(files, ['.ggwp/**', '**/.claude/**', '**/AUTH/**']), files.slice(0, 3));
});
