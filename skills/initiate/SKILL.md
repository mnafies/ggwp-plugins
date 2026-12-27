---
description: Record how this project is installed, built, linted and tested, and prove a green starting point. Use once per project after /ggwp:setup and before /ggwp:idea.
allowed-tools:
  - Bash(ggwp config check)
disable-model-invocation: true
---

Initiate the project. Run every command from the project root. If `.ggwp/agents.json` is missing, tell the owner to run `/ggwp:setup` first and stop.

1. Run `git rev-parse --verify HEAD`. If it fails, the repository has no commit: show `git status --short`, ask the owner what belongs in the first commit, and commit it.
2. Read the repository (README, manifests, CI files, test folders) and decide which case this is:
   - A: existing code with tests.
   - B: existing code without tests.
   - C: new or empty repository.

   In case B or C, whether or not a commit already exists, make sure a root `.gitignore` covers dependencies and build output (for example `node_modules/`). Create or extend it once the stack is agreed in step 4, and commit it with the config in step 7. Without it the first install leaves untracked files and `ggwp run` refuses to start.
3. Run `git branch --show-current`. That branch is `base_branch`. If the output is empty, ask the owner to check out a branch and stop.
4. Draft the commands. In case B or C, first agree with the owner on the stack and the exact test command that will exist once the skeleton is built: the checks read this file from the owner's checkout, so a worker cannot fill it in later, and an empty `test` fails every task.
5. Show the owner this file with real values and ask them to confirm or correct it. Use `""` for a step that does not exist. Then write `.ggwp/project.json`:

```json
{ "base_branch": "main", "install": "npm install", "build": "", "lint": "", "test": "npm test" }
```

   Each command runs through `sh -c` at the root of a fresh worktree, in the order install, build, lint, test. It must not need interactive input or untracked local files, and must not change tracked files: a formatter that rewrites code or an install that rewrites the lockfile fails the task (use the formatter's check-only mode, and `npm ci` once a lockfile is committed).
6. Run `ggwp config check`. On exit 1, fix what the message names and repeat.
7. Commit it: `git add .ggwp/project.json && git commit -m "add ggwp project config" -- .ggwp/project.json`. In case B or C add `.gitignore` to both the `git add` and the commit paths.
8. Case A only: run `ggwp baseline`. It can take as long as the test suite, so allow a long timeout.
   - Exit 0 prints nothing: the starting point is green.
   - Exit 1: show the failing step and the end of the log it names. Stop and let the owner choose: fix the failure first with `/ggwp:fix` (the checks stay red for every task until then), or change the command in `.ggwp/project.json`, commit it, and run `ggwp baseline` again.
9. Run `git status --porcelain`. Install or build may have created files. `ggwp run` refuses any uncommitted or untracked file, so ask the owner whether to commit each one or add it to `.gitignore`, then commit.
10. Case B or C: do not run the baseline. After the owner agrees, create the first task:

```bash
ggwp fix --title "project skeleton + basic tests for the main flow" \
  --description "<stack, layout, and the exact commands from project.json that must work>" \
  --acceptance "<these commands exit 0 and a test covers the main flow>"
```

   Leave out `--paths` here: the skeleton touches the whole project, and a task without paths runs alone. Use the `install`, `test` and other values you agreed. The command prints the task id, for example `T-01`. Tell the owner that every later task must depend on it: `/ggwp:breakdown` puts that id in each task's `depends_on`.
11. Tell the owner what is next: in case A, `/ggwp:idea`. In case B or C, `/ggwp:run` to build the skeleton first (or `/ggwp:idea` now, with tasks that depend on the skeleton).
