import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { status } from '../src/tasks.js';
import { DOC, R, T, count, ggwp, git, importFile, importRaw, ready, tmpProject, writeDoc } from './helpers.js';

const rows = (db, sql) => db.prepare(sql).all().map((r) => ({ ...r }));
const setStatus = (db, id, value) => db.prepare('UPDATE tasks SET status = ? WHERE id = ?').run(value, id);
const statusJson = (dir) => JSON.parse(ggwp(dir, 'status', '--json').stdout);

test('ready leaves a clean checkout', () => {
  assert.equal(git(ready().dir, 'status', '--porcelain', '-uall'), '');
});
test('import stores tasks, links and dependencies', () => {
  const { dir, db } = ready();
  const r = importFile(dir, {
    requirements: [R('R-01')], tasks: [T('a', ['R-01']), T('b', ['R-01'], ['a'])],
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, 'T-01\nT-02\n');
  assert.deepEqual(rows(db, 'SELECT task_id, depends_on FROM task_deps'), [{ task_id: 'T-02', depends_on: 'T-01' }]);
  assert.deepEqual(rows(db, 'SELECT status, paths FROM tasks WHERE id = \'T-01\''),
    [{ status: 'backlog', paths: '["src/a/**"]' }]);
  const { updated_at } = db.prepare('SELECT updated_at FROM tasks').get();
  assert.equal(new Date(updated_at).toISOString(), updated_at);

  // ids continue, and a dependency may name an existing task id
  const next = importFile(dir, { requirements: [R('R-02')], tasks: [T('c', ['R-02'], ['T-02'])] });
  assert.equal(next.code, 0, next.stderr);
  assert.equal(next.stdout, 'T-03\n');
});
test('import rejects a requirement with no task and writes nothing', () => {
  const { dir, db } = ready();
  const r = importFile(dir, { requirements: [R('R-01'), R('R-02')], tasks: [T('a', ['R-01'])] });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /R-02 has no task/);
  assert.equal(count(db, 'tasks'), 0);
  assert.equal(count(db, 'requirements'), 0);
});
test('import rejects cycle, unknown dependency, unknown requirement', () => {
  for (const [tasks, msg] of [
    [[T('a', ['R-01'], ['b']), T('b', ['R-01'], ['a'])], /cycle/],
    [[T('a', ['R-01'], ['zzz'])], /unknown dependency "zzz"/],
    [[T('a', ['R-99'])], /unknown requirement "R-99"/]]) {
    const { dir, db } = ready();
    const r = importFile(dir, { requirements: [R('R-01')], tasks });
    assert.equal(r.code, 1);
    assert.match(r.stderr, msg);
    assert.equal(count(db, 'tasks') + count(db, 'requirements'), 0);
  }
});
test('import rejects malformed plans and writes nothing', () => {
  const { dir, db } = ready();
  const good = { requirements: [R('R-01')], tasks: [T('a', ['R-01'])] };
  for (const [plan, msg] of [
    [{ ...good, tasks: undefined }, /tasks must be a list/],
    [{ ...good, requirements: [{ id: 'R-01' }] }, /requirement title/],
    [{ ...good, requirements: [R('R-01'), R('R-01')] }, /duplicate requirement "R-01"/],
    [{ ...good, tasks: [T('a', ['R-01']), T('a', ['R-01'])] }, /duplicate task key "a"/],
    [{ ...good, tasks: [T('T-01', ['R-01'])] }, /looks like a task id/],
    [{ ...good, tasks: [{ ...T('a', ['R-01']), acceptance: '' }] }, /a: acceptance/],
    [{ ...good, tasks: [{ ...T('a', ['R-01']), paths: 'src' }] }, /a: paths/],
    [{ ...good, tasks: [T('a', ['R-01']), T('b', [])] }, /b: names no requirement/],
  ]) {
    const r = importRaw(dir, plan);
    assert.equal(r.code, 1, String(msg));
    assert.match(r.stderr, msg);
  }
  const path = join(dir, '.ggwp/tmp/bad.json');
  writeFileSync(path, '{');
  const r = ggwp(dir, 'import', path);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /bad\.json/);
  assert.equal(count(db, 'tasks') + count(db, 'requirements'), 0);
});
test('import refuses an unapproved doc', () => {
  const { dir, db } = ready();
  const r = importFile(dir, { doc: 'docs/ggwp/other.md', requirements: [R('R-01')], tasks: [T('a', ['R-01'])] });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /not approved/);
  assert.equal(count(db, 'tasks'), 0);
});
test('import rejects a plan whose requirements differ from the doc', () => {
  const one = { requirements: [R('R-01')], tasks: [T('a', ['R-01'])] };
  const two = { requirements: [R('R-01'), R('R-02')], tasks: [T('a', ['R-01', 'R-02'])] };
  for (const [inDoc, plan, msg] of [
    [[R('R-01'), R('R-02')], one, /^R-02 is in the doc but not in the plan$/m],
    [[R('R-01')], two, /^R-02 is not in the doc$/m],
  ]) {
    const { dir, db } = ready();
    writeDoc(dir, DOC, inDoc);
    assert.equal(ggwp(dir, 'doc', 'approve', DOC).code, 0);
    const r = importRaw(dir, plan);
    assert.equal(r.code, 1, String(msg));
    assert.match(r.stderr, msg);
    assert.equal(count(db, 'tasks') + count(db, 'requirements'), 0);
  }
});
test('requirement lines in the doc may be list items', () => {
  const { dir } = ready();
  writeFileSync(join(dir, DOC), 'See R-01 and R-02: not a line of its own\n\n- R-01: one\n  * R-02 : two\n');
  assert.equal(ggwp(dir, 'doc', 'approve', DOC).code, 0);
  const r = importRaw(dir, { requirements: [R('R-01'), R('R-02')], tasks: [T('a', ['R-01', 'R-02'])] });
  assert.equal(r.code, 0, r.stderr);
});
test('a doc changed after approval must be approved again', () => {
  const { dir, db } = ready();
  const plan = { requirements: [R('R-01'), R('R-02')], tasks: [T('a', ['R-01', 'R-02'])] };
  writeDoc(dir, DOC, plan.requirements);
  const r = importRaw(dir, plan);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /^doc changed since approval; approve it again$/m);
  assert.equal(count(db, 'tasks') + count(db, 'requirements'), 0);

  assert.equal(ggwp(dir, 'doc', 'approve', DOC).code, 0);
  assert.equal(importRaw(dir, plan).code, 0);
  rmSync(join(dir, DOC));
  const gone = importRaw(dir, plan);
  assert.equal(gone.code, 1);
  assert.match(gone.stderr, /does not exist/);
});
test('a worker cannot approve a doc', () => {
  const { dir, db } = ready();
  const r = ggwp(dir, 'doc', 'approve', 'docs/ggwp/other.md', { env: { GGWP_WORKER: '1' } });
  assert.equal(r.code, 3);
  assert.match(r.stderr, /owner/);
  assert.equal(count(db, 'docs'), 1);
});
test('a requirement id cannot move to another doc', () => {
  const { dir, db } = ready();
  const plan = { requirements: [R('R-01')], tasks: [T('a', ['R-01'])] };
  assert.equal(importFile(dir, plan).code, 0);
  writeDoc(dir, 'docs/ggwp/other.md');
  assert.equal(ggwp(dir, 'doc', 'approve', 'docs/ggwp/other.md').code, 0);
  const r = importFile(dir, { doc: 'docs/ggwp/other.md', ...plan });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /R-01 already exists under/);
  assert.equal(count(db, 'tasks'), 1);
});
test('re-import marks changed requirements stale and flags their open tasks', () => {
  const { dir, db } = ready();
  assert.equal(importFile(dir, {
    requirements: [R('R-01'), R('R-02')],
    tasks: [T('a', ['R-01']), T('b', ['R-01']), T('c', ['R-02'])],
  }).code, 0);
  setStatus(db, 'T-02', 'done');
  // R-01 changes; both are still covered by existing tasks, so no new task is needed
  const r = importFile(dir, { requirements: [{ id: 'R-01', title: 'Changed' }, R('R-02')], tasks: [] });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(rows(db, 'SELECT id, title, stale FROM requirements ORDER BY id'), [
    { id: 'R-01', title: 'Changed', stale: 1 },
    { id: 'R-02', title: 'Requirement R-02', stale: 0 },
  ]);
  assert.deepEqual(rows(db, 'SELECT needs_you FROM tasks ORDER BY id').map((t) => t.needs_you),
    ['requirement changed', null, null]);
});
test('a requirement whose tasks are all dropped needs a new task', () => {
  const { dir, db } = ready();
  assert.equal(importFile(dir, { requirements: [R('R-01')], tasks: [T('a', ['R-01'])] }).code, 0);
  setStatus(db, 'T-01', 'dropped');
  const r = importFile(dir, { requirements: [R('R-01')], tasks: [] });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /R-01 has no task/);
});
test('status reports coverage and completeness', () => {
  const { dir, db } = ready();
  assert.equal(importFile(dir, {
    requirements: [R('R-01'), R('R-02')], tasks: [T('a', ['R-01']), T('b', ['R-02'])],
  }).code, 0);
  setStatus(db, 'T-01', 'done');
  let s = statusJson(dir);
  assert.deepEqual(s.coverage, { total: 2, with_task: 2, proven: 1 });
  assert.equal(s.complete, false);
  assert.deepEqual(Object.keys(s.columns),
    ['backlog', 'todo', 'in_progress', 'testing', 'review', 'done', 'blocked', 'dropped']);
  assert.deepEqual(s.columns.todo, []);
  assert.deepEqual(s.columns.done, [{ id: 'T-01', title: 'Task a', status: 'done', attempts: 0,
    needs_you: null, reason: null, note: null, requirements: ['R-01'] }]);

  // waived counts as proven
  db.prepare("UPDATE requirements SET waived_reason = 'later' WHERE id = 'R-02'").run();
  s = status(db);
  assert.deepEqual(s.coverage, { total: 2, with_task: 2, proven: 2 });
  assert.equal(s.complete, false); // its task is still open
  setStatus(db, 'T-02', 'done');
  assert.equal(status(db).complete, true);

  // only dropped tasks: neither covered nor proven
  db.exec('UPDATE requirements SET waived_reason = NULL');
  setStatus(db, 'T-02', 'dropped');
  assert.deepEqual(status(db).coverage, { total: 2, with_task: 1, proven: 1 });
});
test('status lists what needs the owner, in json and in text', () => {
  const { dir, db } = ready();
  assert.equal(importFile(dir, {
    requirements: [R('R-01')], tasks: [T('a', ['R-01']), T('b', ['R-01']), T('c', ['R-01'])],
  }).code, 0);
  db.exec("UPDATE tasks SET status = 'blocked', reason = 'gate failed' WHERE id = 'T-01'");
  db.exec("UPDATE tasks SET needs_you = 'risk approval' WHERE id = 'T-02'");
  assert.deepEqual(statusJson(dir).needs_you,
    [{ id: 'T-01', reason: 'gate failed' }, { id: 'T-02', reason: 'risk approval' }]);
  const r = ggwp(dir, 'status');
  assert.equal(r.code, 0);
  assert.match(r.stdout, /coverage: 1\/1 with task, 0\/1 proven/);
  assert.match(r.stdout, /backlog: 2/);
  assert.match(r.stdout, /blocked: 1/);
  assert.match(r.stdout, /T-01 gate failed\n.*T-02 risk approval/);
});
test('fix creates one requirement and one backlog task without a doc', () => {
  const { dir, db } = ready();
  const args = ['fix', '--title', 'Crash', '--description', 'It crashes', '--acceptance', 'No crash'];
  const r = ggwp(dir, ...args, '--paths', 'src/a.js,src/b/**');
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, 'T-01\n');
  assert.deepEqual(rows(db, 'SELECT id, doc, title FROM requirements'), [{ id: 'R-FIX-1', doc: null, title: 'Crash' }]);
  assert.deepEqual(rows(db, 'SELECT id, status, paths FROM tasks'),
    [{ id: 'T-01', status: 'backlog', paths: '["src/a.js","src/b/**"]' }]);
  assert.deepEqual(rows(db, 'SELECT * FROM task_requirements'), [{ task_id: 'T-01', requirement_id: 'R-FIX-1' }]);
  assert.equal(ggwp(dir, ...args).stdout, 'T-02\n');
  assert.equal(count(db, 'requirements'), 2);
});
test('wrong arguments are a usage error', () => {
  const { dir, db } = ready();
  for (const args of [['fix', '--title', 'x'], ['fix', '--nope'], ['import'], ['doc', 'approve'],
    ['status', 'extra'], ['init', 'extra']]) {
    const r = ggwp(dir, ...args);
    assert.equal(r.code, 2, args.join(' '));
    assert.match(r.stderr, /usage: ggwp/);
  }
  assert.equal(count(db, 'tasks'), 0);
});

test('re-importing a doc does not duplicate tasks', () => {
  const { dir, db } = ready();
  const plan = { requirements: [R('R-01')], tasks: [T('a', ['R-01']), T('b', ['R-01'], ['a'])] };
  assert.equal(importFile(dir, plan).code, 0);
  const again = importFile(dir, { doc: `./${DOC}`, ...plan });
  assert.equal(again.code, 0, again.stderr);
  assert.equal(again.stdout.trim(), '');
  assert.equal(count(db, 'tasks'), 2);

  // only the new task is added; its dependency on an existing key resolves to that task
  const more = importFile(dir, { ...plan, tasks: [...plan.tasks, T('c', ['R-01'], ['b'])] });
  assert.equal(more.stdout, 'T-03\n', more.stderr);
  assert.deepEqual(rows(db, "SELECT depends_on FROM task_deps WHERE task_id = 'T-03'"), [{ depends_on: 'T-02' }]);
  assert.deepEqual(rows(db, "SELECT key, doc FROM tasks WHERE id = 'T-03'"), [{ key: 'c', doc: DOC }]);
});
test('a skipped task does not count as covering a requirement', () => {
  const { dir, db } = ready();
  const plan = { requirements: [R('R-01')], tasks: [T('a', ['R-01'])] };
  assert.equal(importFile(dir, plan).code, 0);
  const added = importFile(dir, { requirements: [R('R-01'), R('R-02')], tasks: [T('a', ['R-01', 'R-02'])] });
  assert.match(added.stderr, /R-02 has no task/);
  setStatus(db, 'T-01', 'dropped');
  assert.match(importFile(dir, plan).stderr, /R-01 has no task/);
});
test('import rejects a dependency on a dropped task', () => {
  const { dir, db } = ready();
  assert.equal(importFile(dir, { requirements: [R('R-01')], tasks: [T('a', ['R-01'])] }).code, 0);
  setStatus(db, 'T-01', 'dropped');
  for (const dep of ['a', 'T-01']) {
    const r = importFile(dir, { requirements: [R('R-01')], tasks: [T('b', ['R-01'], [dep])] });
    assert.equal(r.code, 1);
    assert.match(r.stderr, /depends on dropped task "T-01"/);
  }
  assert.equal(count(db, 'tasks'), 1);
});
test('a waived requirement needs no task on re-import', () => {
  const { dir } = ready();
  assert.equal(importFile(dir, { requirements: [R('R-01')], tasks: [T('a', ['R-01'])] }).code, 0);
  assert.equal(ggwp(dir, 'decide', 'T-01', 'drop', '--reason', 'x').code, 0);
  assert.equal(ggwp(dir, 'waive', 'R-01', '--reason', 'x').code, 0);
  const r = importFile(dir, { requirements: [R('R-01')], tasks: [] });
  assert.equal(r.code, 0, r.stderr);
});
test('a changed requirement does not overwrite an existing needs_you', () => {
  const { dir, db } = ready();
  const tasks = [T('a', ['R-01'])];
  assert.equal(importFile(dir, { requirements: [R('R-01')], tasks }).code, 0);
  db.exec("UPDATE tasks SET needs_you = 'risk approval'");
  assert.equal(importFile(dir, { requirements: [{ id: 'R-01', title: 'Changed' }], tasks }).code, 0);
  assert.equal(db.prepare('SELECT needs_you FROM tasks').get().needs_you, 'risk approval');
});
test('doc approve normalizes the path and requires the file', () => {
  const { dir, db } = ready();
  for (const path of [`./${DOC}`, join(dir, DOC)]) assert.equal(ggwp(dir, 'doc', 'approve', path).code, 0);
  assert.deepEqual(rows(db, 'SELECT path FROM docs'), [{ path: DOC }]);
  for (const path of ['docs/ggwp/missing.md', 'docs/ggwp']) {
    const r = ggwp(dir, 'doc', 'approve', path);
    assert.equal(r.code, 1, path);
    assert.match(r.stderr, /does not exist/);
  }
  assert.equal(count(db, 'docs'), 1);
});
test('commands other than init and config check refuse an uninitialised directory', () => {
  const dir = tmpProject();
  for (const args of [['status'], ['import', 'x.json'], ['doc', 'approve', '.ggwp/agents.json'],
    ['fix', '--title', 'x', '--description', 'x', '--acceptance', 'x'],
    ['decide', 'T-01', 'keep'], ['waive', 'R-01', '--reason', 'x']]) {
    const r = ggwp(dir, ...args);
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.stderr, /run "ggwp init" first/);
  }
  assert.equal(git(dir, 'status', '--porcelain', '-uall'), '');
});

const approveText = (dir, text) => {
  writeFileSync(join(dir, DOC), text);
  return ggwp(dir, 'doc', 'approve', DOC);
};

for (const line of ['**R-02**: b', '`R-02`: b', 'R-02 - b', '### R-02: b', '1. R-02: b', '| R-02 | b |', '- [x] R-02: b',
  '_R-02_: b', 'r-02: b', 'R\u201302: b', 'R-02a: b', 'Requirement R-02: b', 'R-1: a, R-02: b']) {
  test(`a doc that names a requirement as "${line}" is not approved`, () => {
    const { dir } = ready();
    const r = approveText(dir, `# Plan\n\nR-01: a\n${line}\n`);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /^line 4: .*"R-01: title"/m);
  });
}

test('a doc without requirements is not approved', () => {
  const { dir } = ready();
  const r = approveText(dir, '# Plan\n\nNothing yet.\n');
  assert.equal(r.code, 1);
  assert.match(r.stderr, /lists no requirements/);
});

test('a doc that reuses a requirement id is not approved', () => {
  const { dir } = ready();
  for (const line of ['R-01: b', '**R-01**: b', '| R-01 | b |']) {
    const r = approveText(dir, `R-01: a\n${line}\n`);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /^line 2: .*R-01/m);
  }
});

test('a rejected doc keeps the earlier approval unusable for the new text', () => {
  const { dir } = ready();
  approveText(dir, 'R-01: a\n**R-02**: b\n');
  const r = importRaw(dir, { requirements: [R('R-01')], tasks: [T('a', ['R-01'])] });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /changed since approval/);
});

test('prose may mention declared requirements, and other words that look alike', () => {
  const { dir } = ready();
  const r = approveText(dir, 'Builds on R-01 and (R-02); see PR-12, R-FIX-3 and the R2 bucket.\r\n\r\n- R-01: a\r\n* R-02 : b\r\n');
  assert.equal(r.code, 0, r.stderr);
  assert.equal(importRaw(dir, { requirements: [R('R-01'), R('R-02')], tasks: [T('a', ['R-01', 'R-02'])] }).code, 0);
});
