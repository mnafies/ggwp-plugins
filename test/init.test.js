import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ConfigError, loadAgents, loadProject } from '../src/config.js';
import { openDb, tx } from '../src/db.js';
import { ggwp, git, tmpProject, writeAgents } from './helpers.js';

test('init creates state and ignores it', () => {
  const dir = tmpProject({ tests: 'pass' });
  assert.equal(ggwp(dir, 'init').code, 0);
  assert.ok(existsSync(join(dir, '.ggwp/state.db')));
  assert.match(readFileSync(join(dir, '.ggwp/.gitignore'), 'utf8'), /state\.db\*[\s\S]*logs\/[\s\S]*worktrees\/[\s\S]*tmp\//);
});
test('init is idempotent and leaves only .gitignore to commit', () => {
  const dir = tmpProject({ tests: 'pass' });
  assert.equal(ggwp(dir, 'init').code, 0);
  assert.equal(ggwp(dir, 'init').code, 0);
  assert.equal(git(dir, 'status', '--porcelain', '-uall'), '?? .ggwp/.gitignore');
});
test('config rejects a non-claude agent', () => {
  const dir = tmpProject({ tests: 'pass' });
  writeAgents(dir, { reviewer: { agent: 'codex', model: 'x' } });
  const r = ggwp(dir, 'config', 'check');
  assert.equal(r.code, 1);
  assert.match(r.stderr, /reviewer.*only "claude"/);
});
test('config check passes on defaults', () => {
  assert.equal(ggwp(tmpProject({ tests: 'pass' }), 'config', 'check').code, 0);
});
test('config check works before project.json exists', () => {
  const dir = tmpProject();
  rmSync(join(dir, '.ggwp/project.json'));
  assert.equal(ggwp(dir, 'config', 'check').code, 0);
  assert.throws(() => loadProject(dir), ConfigError);
});
test('loaders fill defaults and reject bad files', () => {
  const dir = tmpProject();
  writeAgents(dir, { limits: { retries: 1 } });
  assert.deepEqual(loadAgents(dir).limits, { parallel: 3, retries: 1, timeout_minutes: 30 });
  writeFileSync(join(dir, '.ggwp/project.json'), '{}');
  assert.deepEqual(loadProject(dir), { base_branch: '', install: '', build: '', lint: '', test: '' });
  writeAgents(dir, { limits: { parallel: 0 } });
  assert.throws(() => loadAgents(dir), /limits\.parallel/);
  writeFileSync(join(dir, '.ggwp/agents.json'), '{');
  const r = ggwp(dir, 'config', 'check');
  assert.equal(r.code, 1);
  assert.match(r.stderr, /agents\.json/);
});
test('unknown command is a usage error', () => {
  assert.equal(ggwp(tmpProject(), 'nope').code, 2);
});
test('inherited object keys are not commands', () => {
  const dir = tmpProject();
  for (const name of ['toString', '__proto__', 'constructor']) {
    const r = ggwp(dir, name);
    assert.equal(r.code, 2, name);
    assert.match(r.stderr, /^usage: ggwp/);
  }
});
test('limits must be an object when defined', () => {
  const dir = tmpProject();
  for (const limits of [5, 'x', [], null]) {
    writeAgents(dir, { limits });
    assert.throws(() => loadAgents(dir), (e) => e instanceof ConfigError && /limits must be an object/.test(e.message));
  }
});
test('openDb ignores the state files even without init', () => {
  const dir = tmpProject();
  openDb(dir).close();
  assert.equal(git(dir, 'status', '--porcelain', '-uall'), '?? .ggwp/.gitignore');
});
test('tx commits, and rolls back on throw', () => {
  const db = openDb(tmpProject());
  const put = (k) => db.prepare('INSERT INTO meta VALUES(?, ?)').run(k, 'v');
  tx(db, () => put('kept'));
  assert.throws(() => tx(db, () => { put('lost'); throw new Error('boom'); }), /boom/);
  assert.deepEqual(db.prepare('SELECT key FROM meta').all().map((r) => r.key), ['kept']);
  db.close();
});
