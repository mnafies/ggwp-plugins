import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { afterEach, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { killAll, killGroup } from '../src/procs.js';
import { startWorker, workerArgs } from '../src/worker.js';
import { git, stubPlan, tmpProject, writeAgents } from './helpers.js';

const task = { id: 'T-01' };
const REPORT = {
  done: ['x'], not_done: [], deviations: [], discovered: [{ title: 't', description: 'd' }],
  needs_help: null, test_files: [],
};
const FINDINGS = [{ severity: 'note', file: 'a.js', summary: 's' }];

const value = (args, flag) => args[args.indexOf(flag) + 1];
const argsFor = (role, project = { test: 'npm test' }) =>
  workerArgs(role, { model: 'opus', prompt: 'p', systemPrompt: 's', project });

afterEach(() => {
  delete process.env.GGWP_CLAUDE_BIN;
  delete process.env.GGWP_STUB_PLAN;
});

const start = (dir, role = 'developer', cwd = dir) =>
  startWorker(role, { task, cwd, projectDir: dir, prompt: 'p' });

/** Project whose next workers play the given stub entries. */
function stubbed(entries, role = 'developer') {
  const dir = tmpProject();
  Object.assign(process.env, stubPlan(dir, { [`${role}:${task.id}`]: entries }));
  return dir;
}

/** A custom worker binary, for what the stub cannot observe. */
function fakeBin(dir, source) {
  mkdirSync(join(dir, '.ggwp/tmp'), { recursive: true });
  const path = join(dir, '.ggwp/tmp/fake-claude.js');
  writeFileSync(path, source);
  chmodSync(path, 0o755);
  process.env.GGWP_CLAUDE_BIN = path;
}

test('developer args are clean-run and deny push', () => {
  const a = argsFor('developer');
  assert.deepEqual(a.slice(0, 2), ['-p', 'p']);
  assert.deepEqual(a.filter((x) => x.startsWith('-')), [
    '-p', '--model', '--output-format', '--verbose', '--json-schema', '--setting-sources', '--strict-mcp-config',
    '--permission-mode', '--permission-prompts', '--append-system-prompt', '--tools', '--allowedTools',
    '--disallowedTools',
  ]);
  assert.equal(value(a, '--setting-sources'), 'project');
  assert.equal(value(a, '--permission-mode'), 'acceptEdits');
  assert.equal(value(a, '--permission-prompts'), 'none');
  assert.equal(value(a, '--model'), 'opus');
  assert.equal(value(a, '--append-system-prompt'), 's');
  assert.match(value(a, '--allowedTools'), /Bash\(npm test\)/);
});

test('every role is denied push and the cluster CLI', () => {
  for (const role of ['developer', 'test-writer', 'reviewer']) {
    assert.match(value(argsFor(role), '--disallowedTools'), /Bash\(git push\*\).*Bash\(kubectl\*\)/, role);
  }
});

test('allowed tools cover each non-empty project command, for developer and test-writer only', () => {
  const project = { base_branch: 'main', install: 'npm ci', build: '', lint: '  ', test: 'npm test' };
  const base = 'Read Glob Grep Edit Write Bash(git add *) Bash(git commit *) Bash(git status*) '
    + 'Bash(git diff*) Bash(git log*) Bash(ggwp check)';
  for (const role of ['developer', 'test-writer']) {
    assert.equal(value(argsFor(role, project), '--allowedTools'),
      `${base} Bash(npm ci *) Bash(npm ci) Bash(npm test *) Bash(npm test)`);
  }
});

test('reviewer can only read', () => {
  const a = argsFor('reviewer');
  assert.equal(value(a, '--tools'), 'Read,Glob,Grep');
  assert.equal(value(a, '--permission-mode'), 'manual');
  assert.equal(value(a, '--permission-prompts'), 'none');
  assert.equal(value(a, '--allowedTools'), 'Read Glob Grep');
  assert.doesNotMatch(value(a, '--allowedTools'), /ggwp check/);
  for (const tool of ['Edit', 'Write', 'NotebookEdit', 'Bash']) {
    assert.ok(value(a, '--disallowedTools').split(' ').includes(tool), tool);
  }
});

test('developer and test-writer get six tools and accept edits', () => {
  for (const role of ['developer', 'test-writer']) {
    const a = argsFor(role);
    assert.equal(value(a, '--tools'), 'Read,Glob,Grep,Edit,Write,Bash');
    assert.equal(a[a.indexOf('--tools') + 2], '--allowedTools');
    assert.equal(value(a, '--permission-mode'), 'acceptEdits');
  }
});

test('addDirs gives one --add-dir pair each, after --strict-mcp-config', () => {
  const a = workerArgs('reviewer', {
    model: 'opus', prompt: 'p', systemPrompt: 's', project: {}, addDirs: ['/a b', '/c'],
  });
  const i = a.indexOf('--strict-mcp-config');
  assert.deepEqual(a.slice(i + 1, i + 6), ['--add-dir', '/a b', '--add-dir', '/c', '--permission-mode']);
  assert.ok(!argsFor('reviewer').includes('--add-dir'));
});

test('each role asks for its own schema', () => {
  const schema = (role) => JSON.parse(value(argsFor(role), '--json-schema'));
  assert.deepEqual(schema('developer').required,
    ['done', 'not_done', 'deviations', 'discovered', 'needs_help', 'test_files']);
  assert.deepEqual(schema('test-writer'), schema('developer'));
  assert.deepEqual(schema('reviewer').required, ['findings']);
});

test('the worker gets its model, role prompt, directory and env', async () => {
  const dir = tmpProject();
  const cwd = tmpProject();
  fakeBin(dir, `#!/usr/bin/env node
const { GGWP_WORKER, GGWP_ROLE, GGWP_TASK, GGWP_PROJECT_DIR, PATH } = process.env;
require('node:fs').writeFileSync('seen.json', JSON.stringify(
  { args: process.argv.slice(2), env: [GGWP_WORKER, GGWP_ROLE, GGWP_TASK], projectDir: GGWP_PROJECT_DIR, path: PATH, pid: process.pid }));
console.log(JSON.stringify({ type: 'result', is_error: false, structured_output: ${JSON.stringify(REPORT)} }));
`);
  const { pid, done } = start(dir, 'test-writer', cwd);
  assert.equal((await done).kind, 'report');
  const seen = JSON.parse(readFileSync(join(cwd, 'seen.json'), 'utf8'));
  assert.equal(seen.pid, pid);
  assert.deepEqual(seen.env, ['1', 'test-writer', 'T-01']);
  assert.equal(seen.projectDir, dir);
  assert.equal(seen.path.split(delimiter)[0], fileURLToPath(new URL('../bin', import.meta.url)));
  assert.equal(value(seen.args, '--model'), 'sonnet');
  const prompt = value(seen.args, '--append-system-prompt');
  assert.match(prompt, /test_files/);
  assert.doesNotMatch(prompt, /^---|^model:/m);
});

test('stubbed worker returns its report', async () => {
  const dir = stubbed([{ files: { 'src/a.js': 'a\n' }, commit: true, message: 'add a', result: REPORT }]);
  const { pid, done } = start(dir);
  assert.ok(pid > 0);
  const result = await done;
  assert.deepEqual(result, { kind: 'report', report: REPORT });
  assert.equal(result.report.done[0], 'x');
  assert.equal(git(dir, 'log', '-1', '--format=%s'), 'add a');
});

test('startWorker passes addDirs to the worker', async () => {
  const dir = tmpProject();
  fakeBin(dir, `#!/usr/bin/env node
require('node:fs').writeFileSync('seen.json', JSON.stringify(process.argv.slice(2)));
console.log(JSON.stringify({ type: 'result', is_error: false, structured_output: { findings: [] } }));
`);
  await startWorker('reviewer', { task, cwd: dir, projectDir: dir, prompt: 'p', addDirs: ['/d'] }).done;
  assert.equal(value(JSON.parse(readFileSync(join(dir, 'seen.json'), 'utf8')), '--add-dir'), '/d');
});

test('a background child left by the worker is killed, not waited for', async (t) => {
  const dir = stubbed([{ spawn_background_ms: 30_000, result: REPORT }]);
  writeAgents(dir, { limits: { timeout_minutes: 0.25 } });
  const started = Date.now();
  const result = await start(dir).done;
  const child = Number(readFileSync(join(dir, 'background.pid'), 'utf8'));
  t.after(() => alive(child) && process.kill(child, 'SIGKILL'));
  assert.deepEqual(result, { kind: 'report', report: REPORT });
  assert.ok(Date.now() - started < 10_000);
  await until(() => !alive(child), 2000);
});

test('stubbed reviewer returns its findings', async () => {
  const dir = stubbed([{ result: { findings: FINDINGS } }], 'reviewer');
  assert.deepEqual(await start(dir, 'reviewer').done, { kind: 'review', findings: FINDINGS });
});

test('is_error, bad json and non-zero exit all become kind error', async () => {
  const dir = stubbed([
    { raw: JSON.stringify({ type: 'result', is_error: true, result: `usage limit reached ${'z'.repeat(500)}` }) },
    { raw: 'not json' },
    { result: REPORT, exit: 7 },
    { is_error: true, result: REPORT },
  ]);
  const expected = [/usage limit reached/, /not json/, /exit 7/, /claude error/];
  for (const pattern of expected) {
    const r = await start(dir).done;
    assert.equal(r.kind, 'error');
    assert.match(r.message, pattern);
    assert.ok(r.message.length < 260);
  }
  const spent = await start(dir).done;
  assert.match(spent.message, /exit 1: stub: no entry left/);
});

test('a structured object of the wrong shape is an error', async () => {
  const reports = [
    undefined,
    { ...REPORT, done: undefined },
    { ...REPORT, done: 'x' },
    { ...REPORT, test_files: [1] },
    { ...REPORT, needs_help: 1 },
    { ...REPORT, discovered: [{ title: 't' }] },
  ];
  const dir = stubbed(reports.map((result) => ({ result })));
  for (const _ of reports) {
    const r = await start(dir).done;
    assert.equal(r.kind, 'error');
    assert.match(r.message, /unexpected structured output/);
  }
  const bad = stubbed([{ result: { findings: [{ ...FINDINGS[0], severity: 'minor' }] } }], 'reviewer');
  assert.equal((await start(bad, 'reviewer').done).kind, 'error');
});

test('a worker that cannot start resolves as error', async () => {
  const dir = tmpProject();
  process.env.GGWP_CLAUDE_BIN = join(dir, 'no-such-binary');
  assert.match((await start(dir).done).message, /ENOENT/);
  writeFileSync(join(dir, '.ggwp/agents.json'), '{');
  assert.match((await start(dir).done).message, /agents\.json/);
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

test('timeout kills the worker', async () => {
  const dir = stubbed([{ sleep_ms: 5000, result: REPORT }]);
  writeAgents(dir, { limits: { timeout_minutes: 0.01 } });
  const started = Date.now();
  const { pid, done } = start(dir);
  assert.deepEqual(await done, { kind: 'error', message: 'timeout' });
  assert.ok(Date.now() - started < 4000);
  assert.ok(!alive(pid));
});

const PARENT_OF_SLEEP = `#!/usr/bin/env node
const child = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)']);
require('node:fs').writeFileSync('child.pid', child.pid + '\\n');
`;

test('killing a group that only holds an unreaped process does not throw', () => {
  const child = spawn('true', [], { detached: true });
  const end = Date.now() + 500;
  while (Date.now() < end); // blocks the event loop, so the exited child stays unreaped
  killGroup(child.pid);
});

test('timeout and killAll end the worker with its children', async (t) => {
  for (const stop of ['timeout', 'killAll']) {
    const dir = tmpProject();
    if (stop === 'timeout') writeAgents(dir, { limits: { timeout_minutes: 0.1 } });
    fakeBin(dir, PARENT_OF_SLEEP);
    const { done } = start(dir);
    const pidFile = join(dir, 'child.pid');
    await until(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8').endsWith('\n'));
    const child = Number(readFileSync(pidFile, 'utf8'));
    t.after(() => alive(child) && process.kill(child, 'SIGKILL'));
    if (stop === 'killAll') killAll();
    const r = await done;
    assert.equal(r.kind, 'error');
    assert.match(r.message, stop === 'timeout' ? /^timeout$/ : process.platform === 'win32' ? /exit 1/ : /SIGKILL/);
    await until(() => !alive(child), 2000);
  }
});
