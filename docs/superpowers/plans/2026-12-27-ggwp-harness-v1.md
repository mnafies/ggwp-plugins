# ggwp Harness v1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Claude Code plugin whose `ggwp` program turns an approved design doc into tracked tasks, runs Claude workers in parallel git worktrees, and only marks a task Done after the program itself has run the project's checks.

**Architecture:** The repo root is the plugin. `bin/ggwp` (Node, zero dependencies) is the only writer of task state, stored in SQLite at `<project>/.ggwp/state.db`. Skills are thin entry points that call `ggwp`; a scheduler inside `ggwp run` spawns headless `claude -p` workers, runs gates, and fast-forwards the owner's base branch.

**Tech Stack:** Node >= 26 (`node:sqlite`, `node:test`, `node:http`, `node:child_process`), git >= 2.47, Claude Code >= 2.1.

**Spec:** `docs/superpowers/specs/2026-12-27-ggwp-harness-design.md` (Indonesian). Diagrams: `docs/proses-bisnis-harness.md`.

## Global Constraints

- Zero npm dependencies. No build step. ES modules (`"type": "module"`).
- Work on branch `feat/ggwp-v1`, never on `master`. Never `git push`.
- Commit messages and code in English, with no AI attribution of any kind.
- Never build a shell string from a path: project paths contain spaces. Use `spawn(cmd, argsArray)`. Only the commands in `project.json` go through `sh -c`, with `cwd` set.
- v1 accepts `agent: "claude"` only; any other value is a config error.
- Workers never run with the owner's user settings, plugins or hooks.
- Statuses, exactly: `backlog`, `todo`, `in_progress`, `testing`, `review`, `done`, `blocked`, `dropped`.
- Defaults: `parallel: 3`, `retries: 3`, `timeout_minutes: 30`, board port `4477`, bind `127.0.0.1`.
- Owner-only actions (doc approve, risk approve, waive, drop, redirect, keep) fail with exit 3 when `GGWP_WORKER=1`.
- Worker binary is `process.env.GGWP_CLAUDE_BIN || 'claude'` so tests can substitute a stub.
- Tracked in a project: `.ggwp/agents.json`, `.ggwp/project.json`, `.ggwp/.gitignore`. Ignored: `state.db*`, `logs/`, `worktrees/`, `tmp/`.

## Review Focus

1. Owner switches branch or leaves uncommitted changes mid-run: the merge is deferred and listed under "needs you"; the task is not failed and no other branch is moved. (Task 5, Task 7)
2. Worker returns `is_error`, invalid JSON, or hits a usage limit: not counted as an attempt; the task returns to `todo`, the scheduler stops, and the reason is listed under "needs you". (Task 6, Task 7)
3. A second `ggwp run` while one is alive: refuses with exit 4 and names the running pid. (Task 7)
4. Import file with a dependency cycle, an unknown `depends_on` key, or an unknown requirement id: rejected as a whole, nothing written. (Task 2)
5. `project.json` with an empty or missing `test` command: every gate fails with "no test command"; a gate never passes on nothing. (Task 4)

## File Structure

| File | Responsibility |
|---|---|
| `.claude-plugin/plugin.json` | Manifest: `{"name":"ggwp","version":"0.1.0","description":...}` |
| `package.json` | `"type":"module"`, `"scripts":{"test":"node --test test/"}` |
| `bin/ggwp` | `#!/usr/bin/env node`, imports `../src/cli.js` |
| `src/cli.js` | Argument dispatch, exit codes, `--json` output |
| `src/db.js` | Open/create database, schema, `tx(db, fn)` |
| `src/config.js` | Load and validate `agents.json`, `project.json` |
| `src/tasks.js` | Import, coverage, transitions, owner actions, status |
| `src/gate.js` | Run project commands, logs, diff checks |
| `src/git.js` | Worktrees, commits, merge-in, clean check, fast-forward |
| `src/worker.js` | Build `claude` args, spawn, parse result |
| `src/scheduler.js` | The loop behind `ggwp run` |
| `src/board.js` | Local read-only web page |
| `skills/<name>/SKILL.md` | 8 skills: setup, initiate, idea, breakdown, run, status, decide, fix |
| `agents/{developer,test-writer,reviewer}.md` | Role prompts |
| `test/helpers.js`, `test/stub-claude.js`, `test/*.test.js` | Test support and tests |

Exit codes: 0 ok, 1 validation or gate failure, 2 usage error, 3 owner-only action from a worker, 4 scheduler already running.

---

### Task 1: Plugin skeleton, state store, config

**Files:**
- Create: `.claude-plugin/plugin.json`, `package.json`, `bin/ggwp`, `src/cli.js`, `src/db.js`, `src/config.js`, `test/helpers.js`, `test/init.test.js`, `.gitignore`

**Interfaces:**
- Produces: `openDb(projectDir) -> DatabaseSync` (creates `.ggwp/` and schema, WAL mode, `busy_timeout=5000`); `tx(db, fn)`; `loadAgents(projectDir) -> {developer,'test-writer',reviewer,analyst,limits,risk_paths}`; `loadProject(projectDir) -> {base_branch,install,build,lint,test}`; `class ConfigError extends Error`.
- Produces (tests): `tmpProject({tests:'pass'|'fail'|'none'}) -> dir` makes a git repo in a temp dir **whose name contains a space**, with default `.ggwp/agents.json`, a `.ggwp/project.json` whose `test` is `"true"`, `"false"`, or `""`, and everything committed so the checkout is clean; `ggwp(dir, ...args, {env}?) -> {code, stdout, stderr}` runs `bin/ggwp` with `cwd: dir`.

Schema:

```sql
CREATE TABLE requirements(id TEXT PRIMARY KEY, doc TEXT, title TEXT NOT NULL,
  waived_reason TEXT, stale INTEGER NOT NULL DEFAULT 0);
CREATE TABLE tasks(id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL,
  acceptance TEXT NOT NULL, paths TEXT NOT NULL, acceptance_tests INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, note TEXT,
  needs_you TEXT, risk_approved INTEGER NOT NULL DEFAULT 0, triage INTEGER NOT NULL DEFAULT 0,
  pid INTEGER, protected_files TEXT, reason TEXT, updated_at TEXT NOT NULL);
CREATE TABLE task_requirements(task_id TEXT, requirement_id TEXT, PRIMARY KEY(task_id, requirement_id));
CREATE TABLE task_deps(task_id TEXT, depends_on TEXT, PRIMARY KEY(task_id, depends_on));
CREATE TABLE events(id INTEGER PRIMARY KEY, task_id TEXT, at TEXT NOT NULL,
  kind TEXT NOT NULL, detail TEXT, log_path TEXT);
CREATE TABLE docs(path TEXT PRIMARY KEY, approved_at TEXT);
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
```

`needs_you` holds a short reason while a task waits on the owner without being blocked (`risk approval`, `merge deferred: dirty`, `merge deferred: wrong-branch`, `dependency dropped`, `requirement changed`, `triage`, or a worker error message); null otherwise.

- [ ] **Step 1: Write failing tests** in `test/init.test.js`

```js
test('init creates state and ignores it', () => {
  const dir = tmpProject({ tests: 'pass' });
  assert.equal(ggwp(dir, 'init').code, 0);
  assert.ok(existsSync(join(dir, '.ggwp/state.db')));
  assert.match(readFileSync(join(dir, '.ggwp/.gitignore'), 'utf8'), /state\.db\*[\s\S]*logs\/[\s\S]*worktrees\/[\s\S]*tmp\//);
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
```

- [ ] **Step 2: Run** `node --test test/init.test.js`. Expected: FAIL, `bin/ggwp` missing.
- [ ] **Step 3: Implement** the files above. `ggwp init` is idempotent. `chmod +x bin/ggwp`.
- [ ] **Step 4: Run** `node --test test/init.test.js`. Expected: 3 pass.
- [ ] **Step 5: Commit** `git add -A && git commit -m "add ggwp skeleton, state store and config"`

### Task 2: Import, coverage, fix, status

**Files:**
- Create: `src/tasks.js`, `test/import.test.js`
- Modify: `src/cli.js`

**Interfaces:**
- Consumes: `openDb`, `tx`.
- Produces: `approveDoc(db, path)`; `importPlan(db, plan) -> {tasks: string[]}`; `addFix(db, {title, description, acceptance, paths}) -> taskId`; `status(db) -> {columns: {[status]: Task[]}, coverage: {total, with_task, proven}, needs_you: {id, reason}[], complete: boolean}`.
- CLI: `ggwp doc approve <path>`, `ggwp import <file.json>`, `ggwp fix --title --description --acceptance --paths a,b`, `ggwp status [--json]`.

Import file:

```json
{ "doc": "docs/ggwp/2026-12-27-cart.md",
  "requirements": [{ "id": "R-01", "title": "Add to cart" }],
  "tasks": [{ "key": "cart-api", "title": "...", "description": "...", "acceptance": "...",
              "requirements": ["R-01"], "depends_on": [], "paths": ["src/cart/**"],
              "acceptance_tests": false }] }
```

Rules: the doc must be approved first. Task ids are `T-01`, `T-02`, ... assigned in file order, continuing from the highest existing id. `depends_on` may name a key in the same file or an existing task id. All-or-nothing in one transaction. Rejected when: a requirement has no task; a task names an unknown requirement or dependency; dependencies form a cycle; a requirement id already exists under a different doc. Re-importing the same doc: a requirement whose title changed gets `stale=1` and its open tasks get `needs_you='requirement changed'`. `addFix` creates requirement `R-FIX-<n>` with `doc=null` and one task.

Coverage: `with_task` counts requirements with at least one non-dropped task. A requirement is `proven` when it is waived, or it has at least one non-dropped task and all of those are `done`. `complete` is true when every requirement is proven.

- [ ] **Step 1: Write failing tests**

```js
test('import rejects a requirement with no task and writes nothing', () => {
  const { dir, db } = ready();                       // init + approved doc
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
    const r = importFile(ready().dir, { requirements: [R('R-01')], tasks });
    assert.equal(r.code, 1); assert.match(r.stderr, msg);
  }
});
test('import refuses an unapproved doc', () => { /* code 1, /not approved/ */ });
test('status reports coverage and completeness', () => {
  // 2 requirements, 2 tasks; mark T-01 done directly in db
  // => coverage {total:2, with_task:2, proven:1}, complete:false
});
test('fix creates one requirement and one backlog task without a doc', () => { /* R-FIX-1, T-01 */ });
```

- [ ] **Step 2: Run** `node --test test/import.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** `src/tasks.js` and the CLI commands.
- [ ] **Step 4: Run** the same command. Expected: all pass.
- [ ] **Step 5: Commit** `git commit -am "add plan import with coverage check, fix path and status"`

### Task 3: Transitions and owner actions

**Files:**
- Modify: `src/tasks.js`, `src/cli.js`
- Create: `test/transitions.test.js`

**Interfaces:**
- Produces: `move(db, taskId, to, {detail, logPath}?)` throws `TransitionError` on an illegal move and always inserts an `events` row; `promote(db) -> string[]` moves `backlog -> todo` where every dependency is `done`, and sets `needs_you='dependency dropped'` where a dependency is `dropped`; `fail(db, taskId, detail, logPath) -> 'in_progress'|'blocked'` increments `attempts` and blocks at `limits.retries`; `block(db, taskId, reason)`; `requeue(db, taskId, note)` (back to `in_progress` without an attempt).
- CLI: `ggwp decide <task> redirect --note <text>` (blocked -> `todo`, `attempts=0`), `ggwp decide <task> drop --reason <text>`, `ggwp decide <task> approve-risk`, `ggwp decide <task> keep` (clears `needs_you` and `triage`), `ggwp waive <R-id> --reason <text>`.

Legal moves: `backlog->todo`, `todo->in_progress`, `in_progress->testing`, `testing->review`, `review->done`, `testing|review->in_progress`, `in_progress|testing|review->todo`, any non-terminal `->blocked`, `blocked->todo`, any non-`done` `->dropped`. `done` and `dropped` are terminal. No CLI command moves a task to `done`.

- [ ] **Step 1: Write failing tests**

```js
test('illegal move is refused', () => assert.throws(() => move(db, 'T-01', 'done'), TransitionError));
test('third failure blocks the task', () => {
  toInProgress(db, 'T-01');
  assert.equal(fail(db, 'T-01', 'tests'), 'in_progress');
  assert.equal(fail(db, 'T-01', 'tests'), 'in_progress');
  assert.equal(fail(db, 'T-01', 'tests'), 'blocked');
});
test('worker cannot run owner actions', () => {
  for (const args of [['decide', 'T-01', 'drop', '--reason', 'x'], ['decide', 'T-01', 'approve-risk'],
                      ['waive', 'R-01', '--reason', 'x'], ['doc', 'approve', 'd.md']])
    assert.equal(ggwp(dir, ...args, { env: { GGWP_WORKER: '1' } }).code, 3);
});
test('drop requires a reason', () => assert.equal(ggwp(dir, 'decide', 'T-01', 'drop').code, 2));
test('dependent of a dropped task surfaces in needs_you', () => { /* reason 'dependency dropped' */ });
test('all tasks dropped leaves the requirement uncovered', () => { /* with_task 0, complete false */ });
test('no cli path reaches done', () => { /* `ggwp decide T-01 done` => code 2 */ });
```

- [ ] **Step 2: Run** `node --test test/transitions.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: all pass.
- [ ] **Step 5: Commit** `git commit -am "add task transitions and owner-only actions"`

### Task 4: Gate

**Files:**
- Create: `src/gate.js`, `test/gate.test.js`
- Modify: `src/cli.js`

**Interfaces:**
- Consumes: `loadProject`, `loadAgents`.
- Produces: `runChecks(projectDir, cwd, label) -> {ok, failed: string|null, logPath}` reads commands from `projectDir`, runs `install` (if set), `build` (if set), `lint` (if set), `test` (required) in order with `sh -c` in `cwd`, stops at the first non-zero exit, and writes combined output to `<projectDir>/.ggwp/logs/<label>-<timestamp>.log`; `changedFiles(cwd, base) -> string[]`; `touchesProtected(files, protectedFiles) -> string[]`; `touchesRisk(files, riskGlobs) -> string[]`; `attributionHits(cwd, base) -> string[]`; `globMatch(glob, path) -> boolean` supporting `*`, `**`, `?`.
- CLI: `ggwp baseline` runs `runChecks` in the project dir, records an event, exits 1 on failure.

`attributionHits` returns commit subjects in `base..HEAD` whose message matches `/co-authored-by:.*(claude|anthropic)|generated with|🤖/i`.

- [ ] **Step 1: Write failing tests**

```js
test('gate never passes without a test command', () => {
  const p = tmpProject({ tests: 'none' });
  const r = runChecks(p, p, 'T-01');
  assert.equal(r.ok, false); assert.equal(r.failed, 'no test command');
});
test('gate fails on non-zero exit and keeps the log', () => {
  const p = tmpProject({ tests: 'fail' });
  const r = runChecks(p, p, 'T-01');
  assert.equal(r.ok, false); assert.equal(r.failed, 'test'); assert.ok(existsSync(r.logPath));
});
test('globMatch', () => {
  assert.ok(globMatch('**/auth/**', 'src/auth/login.ts'));
  assert.ok(globMatch('src/*.js', 'src/a.js'));
  assert.ok(!globMatch('src/*.js', 'src/x/a.js'));
});
test('attribution in a commit message is detected', () => { /* commit with Co-Authored-By: Claude => 1 hit */ });
test('baseline exits 1 when tests fail', () => assert.equal(ggwp(tmpProject({ tests: 'fail' }), 'baseline').code, 1));
```

- [ ] **Step 2: Run** `node --test test/gate.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: all pass.
- [ ] **Step 5: Commit** `git commit -am "add gate checks and baseline command"`

### Task 5: Git operations

**Files:**
- Create: `src/git.js`, `test/git.test.js`

**Interfaces:**
- Produces: `createWorktree(projectDir, taskId, base) -> {dir, branch}` at `.ggwp/worktrees/<taskId>`, branch `ggwp/<taskId>`, reusing both if they exist; `removeWorktree(projectDir, taskId)` (also deletes the branch); `hasNewCommits(cwd, base) -> boolean`; `mergeBaseIn(cwd, base) -> 'ok'|'conflict'` (aborts the merge on conflict); `checkoutState(projectDir, base) -> 'clean'|'dirty'|'wrong-branch'`; `fastForward(projectDir, branch) -> boolean` using `git merge --ff-only`.

- [ ] **Step 1: Write failing tests**

```js
test('worktree is created on its own branch and reused', () => { /* dir exists, branch ggwp/T-01, second call same dir */ });
test('mergeBaseIn reports conflict and leaves no merge in progress', () => {
  // same line changed on base and on task branch => 'conflict'; no MERGE_HEAD in the worktree
});
test('checkoutState', () => {
  assert.equal(checkoutState(p, 'master'), 'clean');
  writeFileSync(join(p, 'x.txt'), 'x');  assert.equal(checkoutState(p, 'master'), 'dirty');
  git(p, 'stash', '-u'); git(p, 'checkout', '-b', 'other');
  assert.equal(checkoutState(p, 'master'), 'wrong-branch');
});
test('ignored ggwp files do not make the checkout dirty', () => { /* state.db, logs/x.log, worktrees/ present => 'clean' */ });
test('fastForward moves base only when it can', () => { /* true after mergeBaseIn; false on diverged history */ });
```

- [ ] **Step 2: Run** `node --test test/git.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** with `spawnSync('git', [...], {cwd})`.
- [ ] **Step 4: Run.** Expected: all pass.
- [ ] **Step 5: Commit** `git commit -am "add worktree and fast-forward git operations"`

### Task 6: Worker launcher

**Files:**
- Create: `src/worker.js`, `test/stub-claude.js`, `test/worker.test.js`, `agents/developer.md`, `agents/test-writer.md`, `agents/reviewer.md`

**Interfaces:**
- Produces: `workerArgs(role, {model, prompt, systemPrompt, project}) -> string[]`; `startWorker(role, {task, cwd, projectDir, prompt}) -> {pid, done: Promise<WorkerResult>}`; `WorkerResult = {kind:'report', report} | {kind:'review', findings} | {kind:'error', message}`.
- Report: `{done: string[], not_done: string[], deviations: string[], discovered: {title, description}[], needs_help: string|null, test_files: string[]}`. Review: `{findings: {severity: 'critical'|'note', file: string, summary: string}[]}`.

Args, in this order:

```
-p <prompt> --model <model> --output-format json --json-schema <schema>
--setting-sources project --strict-mcp-config
--permission-mode acceptEdits --permission-prompts none
--append-system-prompt <body of agents/<role>.md>
--allowedTools <list> --disallowedTools <list>
```

Allowed for developer and test-writer: `Read Glob Grep Edit Write Bash(git add *) Bash(git commit *) Bash(git status*) Bash(git diff*) Bash(git log*)` plus one `Bash(<command> *)` and one `Bash(<command>)` entry for each non-empty `install`, `build`, `lint`, `test`. Reviewer: `Read Glob Grep Bash(git diff*) Bash(git log*)` only. Disallowed for every role: `Bash(git push*) Bash(kubectl*) WebFetch WebSearch`. Child env adds `GGWP_WORKER=1`, `GGWP_ROLE`, `GGWP_TASK`. Kill the child after `limits.timeout_minutes` and resolve `{kind:'error', message:'timeout'}`. Any of non-zero exit, unparseable stdout, or `is_error: true` resolves `{kind:'error'}`.

Agent files have frontmatter `name`, `description`, `model` and a body covering: work only inside the current directory; developer commits its work and writes tests for the feature; test-writer writes black-box tests from the acceptance text, commits, and lists them in `test_files`; reviewer never edits and marks as `critical` only defects that break acceptance, security or data.

`test/stub-claude.js` is an executable Node script that reads `GGWP_STUB_PLAN` (path to a JSON file), takes the next entry for `GGWP_ROLE` + `GGWP_TASK`, optionally writes `files` (relative to cwd, or absolute) and commits (`commit: true`, with optional `message`), sleeps `sleep_ms`, then prints `{is_error, structured_output: result}` and exits with `exit`. A missing entry exits 1.

- [ ] **Step 1: Verify the real CLI contract** (one real call, uses subscription quota). In an empty temp git repo run:

```bash
claude -p 'Create hello.txt containing hi, then reply.' --model sonnet --output-format json \
  --json-schema '{"type":"object","properties":{"ok":{"type":"boolean"}},"required":["ok"]}' \
  --setting-sources project --strict-mcp-config --permission-mode acceptEdits --permission-prompts none \
  --allowedTools "Write Read"
```

Expected: exit 0, `hello.txt` exists (proves the owner's user-level hooks did not run), and the JSON has `is_error: false` plus the structured object. Record the exact key holding the structured object in a comment at the top of `src/worker.js`, and make the stub print the same shape. If the file was not created or user hooks fired, stop and report: the clean-run flags need another choice before continuing.

- [ ] **Step 2: Write failing tests**

```js
test('developer args are clean-run and deny push', () => {
  const a = workerArgs('developer', { model: 'opus', prompt: 'p', systemPrompt: 's', project: { test: 'npm test' } });
  assert.deepEqual(a.slice(0, 2), ['-p', 'p']);
  assert.equal(a[a.indexOf('--setting-sources') + 1], 'project');
  assert.equal(a[a.indexOf('--permission-prompts') + 1], 'none');
  assert.match(a[a.indexOf('--allowedTools') + 1], /Bash\(npm test\)/);
  assert.match(a[a.indexOf('--disallowedTools') + 1], /Bash\(git push\*\).*Bash\(kubectl\*\)/);
});
test('reviewer has no edit tools', () => assert.doesNotMatch(allowed('reviewer'), /Edit|Write/));
test('stubbed worker returns its report', async () => { /* kind 'report', report.done[0] === 'x' */ });
test('is_error, bad json and non-zero exit all become kind error', async () => { /* three stub entries */ });
test('timeout kills the worker', async () => { /* timeout 0.01 min, sleep_ms 5000 => error 'timeout' */ });
```

- [ ] **Step 3: Run** `node --test test/worker.test.js`. Expected: FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run.** Expected: all pass.
- [ ] **Step 6: Commit** `git commit -am "add headless worker launcher and role prompts"`

### Task 7: Scheduler

**Files:**
- Create: `src/scheduler.js`, `test/scheduler.test.js`
- Modify: `src/cli.js`

**Interfaces:**
- Consumes: everything from Tasks 2-6.
- Produces: `runScheduler(projectDir, {once?: boolean}) -> Promise<{stopped: 'idle'|'paused', reason?: string}>`. CLI: `ggwp run`.

Startup: refuse with exit 1 and "uncommitted changes" unless `checkoutState` is `clean`; refuse with exit 4 if `meta.scheduler_pid` is alive; store own pid; clear it on exit. Then recover: a task in `in_progress` or `testing`, or in `review` with `needs_you` null, whose `pid` is not alive is blocked with reason `agent process died`. A task in `review` with `needs_you` set is waiting, not dead: it resumes at step 8 when `risk_approved=1` or its reason starts with `merge deferred`, clearing `needs_you`.

Each task runs this pipeline; up to `limits.parallel` pipelines run concurrently, and step 9 is serialized through one promise queue.

1. `promote`. Pick `todo` tasks in id order with `needs_you` null whose `paths` overlap no running task. Two path lists overlap when any pair of globs, each cut at its first wildcard, has one as a prefix of the other. Empty `paths` overlaps everything.
2. `createWorktree`, `move -> in_progress`, store `pid`.
3. If `acceptance_tests` and `attempts === 0`: run `test-writer`; store its `test_files` in `protected_files`.
4. Run `developer`. The prompt contains title, description, acceptance, `note`, and the tail of the last failure log.
5. Result handling (same rule for any role): `error` -> `move -> todo`, set `needs_you` to the message, and stop the scheduler as `paused` once running pipelines settle. `needs_help` -> `block`. No new commits -> `fail('no commit')`. Each `discovered` item becomes a `backlog` task with `triage=1`, `needs_you='triage'`, no requirement.
6. `move -> testing`. `runChecks` in the worktree. Fail -> `fail`. `attributionHits` non-empty -> `fail('ai attribution in commit')`. `touchesProtected` non-empty -> `fail('changed protected tests')`.
7. `move -> review`. Run `reviewer` on `git diff <base>...HEAD`. Any `critical` -> `fail` with the findings as detail. Notes are stored as an event.
8. If `touchesRisk` is non-empty and `risk_approved` is 0: set `needs_you='risk approval'`, clear `pid`, stop this pipeline.
9. Merge queue: `mergeBaseIn` -> `conflict` means `requeue` with note "merge conflict with <base>". Then `runChecks` again -> fail means `fail`. Then `checkoutState`: not `clean` means `needs_you='merge deferred: <state>'`, clear `pid`, pipeline stops, task stays in `review`. Then `fastForward`; on success `move -> done`, `removeWorktree`.

A failed or requeued task re-enters at step 4 in the same worktree. The loop ends `idle` when nothing is running and nothing can start.

- [ ] **Step 1: Write failing tests** (all use the stub; these are the spec's section 12 proofs)

```js
test('two independent tasks run at the same time in separate worktrees', async () => {
  // stub sleeps 300ms per developer; assert the two in_progress..testing intervals overlap
  // and both tasks end 'done' with base containing both commits
});
test('failing checks never reach done and block after three attempts', async () => {
  // project tests: 'fail' => T-01 status 'blocked', attempts 3, no 'done' event
});
test('report without a commit does not reach testing', async () => { /* no 'testing' event for T-01 */ });
test('killed worker ends blocked on the next run', async () => {
  // set status in_progress with a dead pid, runScheduler => blocked, reason 'agent process died'
});
test('run refuses a dirty checkout', () => assert.equal(ggwp(dirty, 'run').code, 1));
test('checkout dirtied mid-run defers the merge without failing the task', async () => {
  // stub developer for T-01 also writes an untracked file into the project dir (absolute path)
  // => T-01 stays 'review', needs_you 'merge deferred: dirty', attempts 0, base unchanged
});
test('owner switching branch defers the merge', async () => { /* needs_you 'merge deferred: wrong-branch' */ });
test('deferred merge completes on the next run once the checkout is clean', async () => { /* done */ });
test('developer changing protected tests is refused', async () => {
  // acceptance_tests task; test-writer returns test_files ['t/a.test.js']; developer edits it => attempts 1
});
test('worker error pauses the scheduler without counting an attempt', async () => {
  // stub is_error => result {stopped:'paused'}, T-01 'todo', attempts 0, needs_you set
});
test('second scheduler is refused', () => { /* meta.scheduler_pid = process.pid => code 4 */ });
test('risk path waits for approval, then merges', async () => {
  // risk_paths ['src/auth/**'] => needs_you 'risk approval'; decide approve-risk; run => done
});
test('merge conflict requeues without an attempt', async () => { /* attempts 0, note mentions conflict */ });
test('critical review finding sends the task back', async () => { /* attempts 1 after first review */ });
test('discovered work lands in backlog flagged for triage', async () => { /* triage 1, needs_you 'triage' */ });
test('no push happens', async () => { /* bare remote added as origin; its refs are unchanged after a full run */ });
```

- [ ] **Step 2: Run** `node --test test/scheduler.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `node --test test/`. Expected: every test in the suite passes.
- [ ] **Step 5: Commit** `git commit -am "add scheduler with gates and serialized fast-forward merge"`

### Task 8: Board

**Files:**
- Create: `src/board.js`, `test/board.test.js`
- Modify: `src/cli.js`

**Interfaces:**
- Consumes: `status(db)`.
- Produces: `startBoard(projectDir, port = 4477) -> http.Server` bound to `127.0.0.1`. `GET /api/status` returns `status(db)` as JSON; `GET /` returns one self-contained HTML page (inline CSS and JS, no external requests) that polls `/api/status` every 3 seconds. Every other method or path returns 404. CLI: `ggwp board [--port N]` prints the URL.

Layout follows the approved mockup: a header line `Requirements with a task: X/Y · Proven: X/Y · Workers running: N/limit`, columns in the order Backlog, To Do, In Progress, Testing, Review, Blocked, Done, cards showing `T-id · R-ids`, title and a status line, and a "Needs you" list. Dropped tasks appear as a count only. Insert all text with `textContent`, never `innerHTML`.

- [ ] **Step 1: Write failing tests**

```js
test('status api returns coverage', async () => {
  const r = await (await fetch(`http://127.0.0.1:${port}/api/status`)).json();
  assert.equal(r.coverage.total, 2);
});
test('server binds to loopback only', () => assert.equal(server.address().address, '127.0.0.1'));
test('page is self-contained', async () => {
  const html = await (await fetch(`http://127.0.0.1:${port}/`)).text();
  assert.doesNotMatch(html, /https?:\/\/(?!127\.0\.0\.1)/); assert.doesNotMatch(html, /innerHTML/);
});
test('writes are refused', async () => assert.equal((await fetch(url, { method: 'POST' })).status, 404));
```

- [ ] **Step 2: Run** `node --test test/board.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: all pass. Then start `ggwp board` in a sample project, open the URL in a browser, and confirm the columns and "Needs you" list render with at least one task in three different columns.
- [ ] **Step 5: Commit** `git commit -am "add read-only local board"`

### Task 9: Skills, plugin validation, end-to-end proof

**Files:**
- Create: `skills/{setup,initiate,idea,breakdown,run,status,decide,fix}/SKILL.md`, `README.md`

**Interfaces:**
- Consumes: every CLI command above.

Each `SKILL.md` has `description` frontmatter and a body in English. The seven skills other than `status` set `disable-model-invocation: true` so only the owner starts them. Required content:

| Skill | Must do |
|---|---|
| `setup` | Check `git` and `claude` exist; `ggwp init`; ask model per role, `parallel`, `retries`, risk globs; write `.ggwp/agents.json`; `ggwp config check`; commit `.ggwp/agents.json` and `.ggwp/.gitignore`. |
| `initiate` | Empty repo: make the initial commit. Read the repo, write `.ggwp/project.json` with `base_branch` = current branch, ask the owner to confirm it, then commit it. Existing project with tests: `ggwp baseline`; on failure stop and offer `/ggwp:fix` or editing the test command. No tests, or new project: `ggwp fix` a first task "project skeleton + basic tests for the main flow" and tell the owner later imports must depend on it. |
| `idea` | Ask one question at a time until clear; write `docs/ggwp/<date>-<slug>.md` with a numbered `R-NN` requirement list (ids unique in the project); ask the owner to approve; only after an explicit yes run `ggwp doc approve` and commit the doc. |
| `breakdown` | Write the import JSON to `.ggwp/tmp/` for an approved doc: tasks that fit one worker session, vertical slices, `paths`, `depends_on`, `acceptance_tests: true` where behaviour is risky; run `ggwp import`; on rejection fix the file and retry; show the result. |
| `run` | Run `ggwp run` in the background, give the board command, tell the owner not to edit the checkout meanwhile. |
| `status` | `ggwp status`; lead with "needs you". |
| `decide` | Show the item and its last log; ask the owner which action; only then call `ggwp decide` or `ggwp waive`. Never choose for the owner. |
| `fix` | Collect title, acceptance and paths; `ggwp fix`; then `ggwp run`. |

- [ ] **Step 1: Write the eight skills and `README.md`** (install with `claude --plugin-dir <repo>`, command order, where state lives).
- [ ] **Step 2: Validate.** Run `claude plugin validate .`. Expected: no errors.
- [ ] **Step 3: Real end-to-end run** (uses subscription quota). Create a new empty repo in a temp dir, start `claude --plugin-dir <this repo>` there, and run `/ggwp:setup`, `/ggwp:initiate`, `/ggwp:idea` for "a CLI that adds two numbers, with tests", `/ggwp:breakdown`, `/ggwp:run`. Expected: the skeleton task reaches `done` first; every other task ends `done` or `blocked` with a reason; `ggwp status --json` reports `complete: true` or lists what needs the owner; `git log` on the base branch shows worker commits with no attribution lines; `git remote -v` is empty.
- [ ] **Step 4: Check the other surfaces.** Open the same temp repo in the Claude desktop app's Code tab and in an Orca terminal with the plugin loaded; in each, `/ggwp:status` must return the same state. Record the result in `README.md`, including any surface where it did not load.
- [ ] **Step 5: Security scans.** Run `gitleaks git -v`, `osv-scanner scan -r .`, and `opengrep scan --config <opengrep-rules>/javascript .`. Expected: no findings; fix or report any.
- [ ] **Step 6: Commit** `git add -A && git commit -m "add ggwp skills and usage notes"`

---

## Spec coverage

| Spec section | Task |
|---|---|
| Core rule, anti-goals | 3 (no path to done, owner-only), 7 |
| G1 commands | 9 |
| G2 coverage, changes after breakdown | 2, 3 |
| G3 parallel worktrees | 5, 7 |
| G4 exit-code gate | 4, 7 |
| G5 blocked and dropped | 3, 7 |
| G6 new and existing projects | 4 (baseline), 9 (initiate) |
| G7 CLI, desktop, Orca | 9 step 4 |
| G8 board | 8 |
| Clean-run workers, security rules | 6, 7 |
| Direct merge to base branch | 5, 7 |
| Section 12 proofs 1-10 | 2 (1), 7 (2-5, 7-10), 9 (6) |

Not built, per the spec's non-goals: other agents, push or PR, Orca panel, board actions, per-task model choice.
