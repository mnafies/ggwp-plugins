---
description: Queue one small change as a single ggwp task without a design doc, then run it. Use for bug fixes and other small, clear changes.
allowed-tools:
  - Bash(ggwp status)
  - Bash(ggwp status *)
disable-model-invocation: true
---

Create one task. It still goes through the checks and the review. Do not make the change yourself.

1. Run `ggwp status` from the project root. On exit 1 ("no ggwp project here"), tell the owner to run `/ggwp:setup` and `/ggwp:initiate` and stop. Also stop if `.ggwp/project.json` is missing.
2. If the change is too big for one worker session and one reviewable diff, or its behavior is unclear, recommend `/ggwp:idea` instead.
3. Read the code involved, then ask only what you still need, one question at a time.
4. Draft and show the owner:
   - title: one short line.
   - description: the problem, how to reproduce it, and constraints. The worker sees only this task.
   - acceptance: observable results, including the test that proves it.
   - paths: globs the change will touch, such as `src/cart/**`. Give them when the change is local. Leave out `--paths` when it can touch the whole project, as the skeleton from `/ggwp:initiate` does: a task without paths runs alone.
5. After the owner agrees, run:

```bash
ggwp fix --title "<title>" --description "<description>" --acceptance "<acceptance>" --paths "src/cart/**,test/**"
```

   Quote the text safely for the shell. It prints the new task id and creates a requirement `R-FIX-n`.
   - exit 1: read the message, for example a missing project, and correct it.
   - exit 2: `--title`, `--description` or `--acceptance` is missing or empty.
   - exit 3: this session is a worker and may not add tasks; stop.
6. Do not run the command again after a success: it creates a second task.
7. A fix takes no `depends_on`. If a skeleton task is not `done` yet, run that first, or the fix may start before the project can pass its checks. A fix that repairs a red baseline must make all checks pass by itself.
8. Run `git status --porcelain`. `ggwp run` refuses uncommitted or untracked files; ask the owner what to do with any.
9. Ask whether to start now. If yes, start `ggwp run` as a background command with the longest timeout the tool allows. Exit 4 means a scheduler is already running: the new task is picked up after one of its tasks settles, or by the next run.
10. Tell the owner the task id, how to watch (`/ggwp:status`, or `ggwp board` in the background), not to edit this checkout while it runs, and to use `/ggwp:decide` if it gets blocked.
