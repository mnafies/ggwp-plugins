---
description: Start the ggwp scheduler, which runs ready tasks with workers and merges those that pass. Use after /ggwp:breakdown or /ggwp:fix, or to resume after decisions.
allowed-tools:
  - Bash(ggwp status)
  - Bash(ggwp status *)
  - Bash(ggwp config check)
  - Bash(ggwp board)
  - Bash(ggwp board *)
disable-model-invocation: true
---

Start the scheduler. Run from the project root.

1. Run `ggwp status`. On exit 1 ("no ggwp project here"), tell the owner to run `/ggwp:setup` and `/ggwp:initiate` and stop.
2. Run `git status --porcelain` and `git branch --show-current`. The checkout must have nothing uncommitted or untracked and be on `base_branch` from `.ggwp/project.json`. If not, show the owner what differs and ask what to do. Never stash, discard, commit or switch branches without their answer.
3. Warn the owner: workers use their Claude quota, and every finished task fast-forwards this checkout. They must not edit files or switch branches here while it runs.
4. Start `ggwp run` as a background command (Bash with `run_in_background`), with the longest timeout the tool allows. It runs in the foreground of that shell until nothing can start or it pauses. Do not wait on it in a loop and do not start a second one.

   ```bash
   ggwp run
   ```

5. The background command can be killed when the tool's timeout ends or this session closes. Then `ggwp status` lists the unfinished tasks under "needs you" as `scheduler stopped: run ggwp run`, and the board shows 0 workers running. A killed scheduler leaves its running tasks `blocked` with "agent process died" on the next run. If the queue may outlast that, tell the owner to run `${CLAUDE_PLUGIN_ROOT}/bin/ggwp run` in their own terminal from the project root instead.
6. A successful start prints nothing; output only comes when the run ends. Follow it with `ggwp status` or `ggwp board`. If the command ends right away, it failed:
   - exit 4 "scheduler already running (pid N)": leave it alone; use `ggwp status` to follow it.
   - exit 1 "uncommitted changes" or "not on the base branch": go back to step 2.
   - exit 1 naming `.ggwp/agents.json` or `.ggwp/project.json`: fix that file, run `ggwp config check`, commit it, and start again.
   - exit 3: this session is a worker and may not run the scheduler; stop.
7. Start `ggwp board` as a second background command and give the owner the URL it prints (default `http://127.0.0.1:4477`). If the port is in use, a board for this project may already be open there; otherwise use `ggwp board --port <n>`.
8. Tell the owner to watch with `/ggwp:status` or the board.
9. When the run ends, report its output:
   - `idle`: nothing more can start. Run `ggwp status` and report coverage and "needs you".
   - `paused: <reason>`: a worker or tool error, for example a usage limit. It counts as no attempt. The task is back in `todo` and listed under "needs you"; after the cause is fixed the owner clears it through `/ggwp:decide` (keep), then `/ggwp:run`.
10. Tell the owner the next step: `/ggwp:decide` if anything needs them, `/ggwp:run` again after deciding, or `/ggwp:idea` when the project is complete.
