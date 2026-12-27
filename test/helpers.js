import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/ggwp', import.meta.url));
const TEST_COMMANDS = { pass: 'true', fail: 'false', none: '' };
const worker = { agent: 'claude', model: 'opus' };
const AGENTS = {
  analyst: worker,
  developer: worker,
  reviewer: worker,
  'test-writer': { agent: 'claude', model: 'sonnet' },
  limits: { parallel: 3, retries: 3, timeout_minutes: 30 },
  risk_paths: [],
};

const writeJson = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n');

export function git(dir, ...args) {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
}

export function tmpProject({ tests = 'pass' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ggwp test '));
  process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
  git(dir, 'init', '-q', '-b', 'master');
  git(dir, 'config', 'user.name', 'ggwp test');
  git(dir, 'config', 'user.email', 'test@example.invalid');
  // Keep the owner's global signing and hooks out of test repos.
  git(dir, 'config', 'commit.gpgsign', 'false');
  git(dir, 'config', 'core.hooksPath', '.git/hooks');
  mkdirSync(join(dir, '.ggwp'));
  writeJson(join(dir, '.ggwp/agents.json'), AGENTS);
  writeJson(join(dir, '.ggwp/project.json'), {
    base_branch: 'master', install: '', build: '', lint: '', test: TEST_COMMANDS[tests],
  });
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  return dir;
}

export function writeAgents(dir, partial) {
  const path = join(dir, '.ggwp/agents.json');
  writeJson(path, { ...JSON.parse(readFileSync(path, 'utf8')), ...partial });
}

export function ggwp(dir, ...args) {
  const last = args.at(-1);
  const { env } = typeof last === 'object' ? args.pop() : {};
  const r = spawnSync(BIN, args, {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, GGWP_WORKER: '', ...env },
  });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}
