---
description: Show ggwp progress - what needs the owner, task columns and requirement coverage. Use when the owner asks where the work stands.
allowed-tools:
  - Bash(ggwp status)
  - Bash(ggwp status *)
  - Bash(ggwp board)
  - Bash(ggwp board *)
---

Report the state of the project. This is read-only: change nothing and decide nothing.

1. From the project root, run `ggwp status --json`. On exit 1 ("no ggwp project here"), say so, suggest `/ggwp:setup`, and stop. Do not run `ggwp init` here.
2. The JSON has `columns` (tasks per status, each with `id`, `title`, `attempts`, `needs_you`, `reason`, `note`, `requirements`), `coverage` (`total`, `with_task`, `proven`), `needs_you` (`id`, `reason`) and `complete`.
3. Lead with "needs you": each item's id, title and reason, in plain words:
   - `risk approval`: the change touches a risk path and waits for approval.
   - `merge deferred: ...`: the checkout was dirty, on another branch, or could not fast-forward (git's reason follows); clean it and run again.
   - `triage`: a worker found extra work; keep or drop it.
   - `requirement changed`: the doc was revised; review this item.
   - `dependency dropped`: a task it waits for was dropped.
   - `no open task: add a task or waive` (`R-id`): every task of this requirement was dropped, so nothing will deliver it.
   - `scheduler stopped: run ggwp run`: the task was being worked on, but no scheduler is alive.
   - a blocked task: its reason.
   - anything else: a worker or tool error that paused the scheduler.
4. Then give the count per column, naming the tasks that are not `done` or `dropped`.
5. Give coverage as "with a task" and "proven" out of the total. A requirement whose tasks are all `dropped` is uncovered, and is listed under "needs you" unless it is waived.
6. Say whether the project is complete (`complete: true` means every requirement is proven or waived and every task is `done` or `dropped`).
7. If a task is listed as `scheduler stopped`, suggest `/ggwp:run`. It blocks such a task with "agent process died", and `/ggwp:decide` (redirect) then sends it back to work. Tasks in progress without that reason have a live scheduler.
8. Mention the board: `ggwp board` in a background command serves a read-only page at `http://127.0.0.1:4477`. Start it only if the owner asks.
9. End with the next command:
   - something needs a decision: `/ggwp:decide`
   - tasks are ready and nothing runs: `/ggwp:run`
   - no tasks yet: `/ggwp:idea`, then `/ggwp:breakdown`
   - a small change: `/ggwp:fix`
