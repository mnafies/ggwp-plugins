# ggwp

ggwp is a Claude Code plugin that turns an approved design doc into tracked tasks and runs Claude workers on them in parallel git worktrees.
A program, not a model, owns task status: a task is done only after ggwp itself has run the project's checks, a read-only reviewer has found nothing critical, and the change is merged.
Anything stuck, found along the way or risky is listed under "needs you" until the owner decides.

## Requirements

- Node >= 26
- git
- Claude Code, logged in
- On Windows: Git for Windows, with `ggwp` run from Git Bash, and `claude` installed as `claude.exe` (not the npm `claude.cmd`)

No npm dependencies and no build step.

## Load it

```bash
cd /path/to/your/project
claude --plugin-dir /path/to/this/repo
```

To install it for every project instead:

```bash
claude plugin install ggwp --marketplace mnafies/ggwp-plugins
```

Inside a session: `/plugin install ggwp --marketplace mnafies/ggwp-plugins`. Update with
`claude plugin update ggwp@ggwp-plugins`, remove with `claude plugin uninstall ggwp@ggwp-plugins`.

## Commands

`/ggwp:setup` → `/ggwp:initiate` → `/ggwp:idea` → `/ggwp:breakdown` → `/ggwp:run`

| Command | What it does |
|---|---|
| `/ggwp:setup` | Models per role, limits, risk paths |
| `/ggwp:initiate` | Install, build, lint and test commands; green starting point |
| `/ggwp:idea` | Questions, then a design doc with requirement ids that you approve |
| `/ggwp:breakdown` | Tasks with dependencies, imported and validated |
| `/ggwp:run` | Starts the scheduler in the background |
| `/ggwp:status` | Needs you, columns, coverage (any time) |
| `/ggwp:decide` | Redirect, drop, waive, keep, approve a risk (any time) |
| `/ggwp:fix` | One small task without a design doc |

`ggwp board` serves a read-only page on `http://127.0.0.1:4477`.

### Panel in Orca

This repository is also an [Orca](https://github.com/stablyai/orca) plugin. In Orca: Settings → Plugins → Add plugin,
then this folder or its Git URL, and approve it. The `ggwp` tab in the right sidebar follows the focused workspace and
shows progress, time left, what needs you, each worker's current action, the board, tokens, cost at API prices, tools,
skills, MCP servers and the subscription quota. The status bar shows the percentage, and a notification tells you when
something new needs you.

- Each running task shows whether its worker process is alive, the commands it runs now (read from the process table), the
  step and last line of a running check, and the worker's last actions.
- Progress weighs each task by its stage: in progress 30%, checks 70%, review 85%, done 100%.
- Time left is the usual working time of finished tasks, spread over the parallel slots and never shorter than the
  longest dependency chain. It leaves out time spent waiting for you, and appears after the first task is done.
- Usage covers workers started by ggwp 0.2.0 or later, not your own Claude sessions. Output tokens and cost are added when a
  worker ends.
- The panel runs its own code with your user rights (it reads the state database), which is why Orca asks for approval.

## Where state lives

Everything is in the project's `.ggwp/` directory.

| Path | Content | Committed |
|---|---|---|
| `agents.json` | model per role, limits, risk paths | yes |
| `project.json` | base branch and check commands | yes |
| `.gitignore` | ignores the rows below | yes |
| `state.db*` | requirements, tasks, history | no |
| `logs/` | check logs and review diffs; may contain code | no |
| `worktrees/` | one worktree per open task, on branch `ggwp/<task id>` | no |
| `tmp/` | import files | no |

Design docs are committed under `docs/ggwp/`.

## Safety rules

- ggwp itself never pushes. Workers are told not to, and a direct `git push` tool call is denied; see the residual risks below.
- A change reaches your base branch by fast-forward only, and only when your checkout is clean and on that branch. Otherwise the merge is deferred, not failed.
- The merged commit is the one whose checks passed.
- Workers run without your personal Claude settings, plugins, hooks or MCP servers. The project's own `.claude` settings still apply.
- The reviewer is read-only: it has no edit tools and no shell.
- Inside a worker, and in the check commands, `ggwp` refuses everything except `ggwp check`. Approvals, drops and waivers are meant to come from your session. This is a guard against mistakes, not a security boundary: it is an environment variable.
- Changes to `risk_paths`, to `.ggwp/` and to any `.claude/` directory wait for your approval.
- Approving a design doc approves its exact text. An edited doc must be approved again before it can be imported.

### Residual risks: workers are not sandboxed

1. Code a worker writes is executed by `ggwp check` and by the gate with your full rights. Through it a push, the cluster CLI, network access and writes outside the worktree are possible. Deny rules only stop direct tool calls.
2. `git diff --output=<path>` and `git log --output=<path>` match the allow patterns and can write files. `git commit --no-verify` skips your commit hooks.
3. The developer's permission mode auto-approves `rm`, `mv` and `sed` inside its worktree.
4. The project's own `.claude/settings.json` applies to workers.
5. Workers inherit the parent environment, including any tokens in it.
6. Deny rules are prefix patterns: another spelling of the same command can pass.
7. Workers and the reviewer can read files outside the worktree.
8. If the scheduler is killed with SIGKILL, its workers keep running. On Windows they end with it.

## While it runs

Do not edit the checkout or switch branches: its files move forward each time a task is done.
A task's worktree is reset to what is committed before checks and merges, so do not keep your own edits there.
`ggwp run` refuses to start with uncommitted or untracked files, or on the wrong branch.

## Limits

- Claude is the only supported agent.
- No push, pull request or deploy.
- Not an OS sandbox: see the residual risks above.
- Worktrees do not isolate databases, ports or credentials.
- Task `paths` only steer parallel scheduling; changes outside them are not rejected.
- The review verdict is a model's judgment. The hard gates are the checks and your approval.
- Parallel workers share one quota.
- One scheduler per project.

## Verified surfaces

Verified on 2026-12-27 with Claude Code 2.1.355 on macOS: a full run from the terminal CLI with real workers (4 tasks to done, nothing pushed, no attribution); plugin validation; the board in a browser.

On Windows 11 only the test suite was run (2026-12-28, Node 26.15.1, stubbed workers).

NOT verified: real workers on Windows, live processes in the Orca panel on Windows (they are read with `ps`), the Claude desktop app's Code tab, a plugin loaded inside Orca, more than one real worker running at the same time (covered by stubbed tests only), and the interactive skills `setup`, `initiate`, `idea`, `breakdown`, `decide`, `fix` inside a live session.

## Development

```bash
npm test
```
