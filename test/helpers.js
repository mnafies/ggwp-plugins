import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../src/db.js';
import { move } from '../src/tasks.js';

export const BIN = fileURLToPath(new URL('../bin/ggwp', import.meta.url));
const STUB = fileURLToPath(new URL('./stub-claude.js', import.meta.url));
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

export const DOC = 'docs/ggwp/plan.md';

const dirs = [];
const dbs = [];
process.on('exit', () => {
  // Windows does not delete a file that is still open.
  for (const db of dbs) if (db.isOpen) db.close();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

const writeJson = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n');

export function git(dir, ...args) {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
}

function tmpDir() {
  const dir = mkdtempSync(join(tmpdir(), 'ggwp test '));
  dirs.push(dir);
  return dir;
}

const templates = new Map();

/** A fresh copy of what `build` makes. Starting git and node is slow on Windows, so that happens once per test file. */
function copyOf(key, build) {
  if (!templates.has(key)) templates.set(key, build());
  const dir = tmpDir();
  cpSync(templates.get(key), dir, { recursive: true, preserveTimestamps: true });
  return dir;
}

export const tmpProject = ({ tests = 'pass' } = {}) => copyOf(`project ${tests}`, () => buildProject(tests));

function buildProject(tests) {
  const dir = tmpDir();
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

/** Writes a fresh stub-claude plan; returns the env vars that make workers play it. */
export function stubPlan(dir, plan) {
  const path = join(dir, '.ggwp/tmp/stub-plan.json');
  mkdirSync(dirname(path), { recursive: true });
  writeJson(path, plan);
  for (const kept of ['used', 'calls']) rmSync(`${path}.${kept}`, { force: true });
  return { GGWP_CLAUDE_BIN: STUB, GGWP_STUB_PLAN: path };
}

export function ggwp(dir, ...args) {
  const last = args.at(-1);
  const { env } = typeof last === 'object' ? args.pop() : {};
  const r = spawnSync(process.execPath, [BIN, ...args], { // Windows cannot start a script by its shebang line
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, GGWP_WORKER: '', ...env },
  });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

function must(r) {
  if (r.code !== 0) throw new Error(`ggwp exited ${r.code}: ${r.stderr}`);
}

const docText = (requirements) =>
  `# plan\n\n## Requirements\n\n${requirements.map((r) => `${r?.id}: ${r?.title}\n`).join('')}`;

export function writeDoc(dir, path, requirements = [R('R-01')]) {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), docText(requirements));
}

/** Initialised project with an approved doc and a clean checkout. */
export function ready({ tests = 'pass' } = {}) {
  const dir = copyOf(`ready ${tests}`, () => buildReady(tests));
  const db = openDb(dir);
  dbs.push(db);
  return { dir, db, doc: DOC };
}

function buildReady(tests) {
  const dir = tmpProject({ tests });
  must(ggwp(dir, 'init'));
  writeDoc(dir, DOC);
  must(ggwp(dir, 'doc', 'approve', DOC));
  git(dir, 'add', '.ggwp', DOC);
  git(dir, 'commit', '-q', '-m', 'ggwp init');
  return dir;
}

/** Imports the plan as it is, whatever the doc says. */
export function importRaw(dir, plan) {
  mkdirSync(join(dir, '.ggwp/tmp'), { recursive: true });
  const path = join(dir, '.ggwp/tmp/plan.json');
  writeJson(path, { doc: DOC, ...plan });
  return ggwp(dir, 'import', path);
}

/** Imports the plan after the owner revised and approved an existing doc to list the same requirements. */
export function importFile(dir, plan) {
  const { doc = DOC, requirements } = plan;
  if (existsSync(join(dir, doc)) && readFileSync(join(dir, doc), 'utf8') !== docText(requirements)) {
    writeDoc(dir, doc, requirements);
    must(ggwp(dir, 'doc', 'approve', doc));
  }
  return importRaw(dir, plan);
}

export const R = (id) => ({ id, title: `Requirement ${id}` });

export const T = (key, requirements, depends_on = []) => ({
  key, title: `Task ${key}`, description: `Do ${key}`, acceptance: `${key} works`,
  requirements, depends_on, paths: [`src/${key}/**`], acceptance_tests: false,
});

export function toInProgress(db, id) {
  move(db, id, 'todo');
  move(db, id, 'in_progress');
}

export const count = (db, table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
