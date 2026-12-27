---
description: Set up ggwp in the current project - check tools, create .ggwp, choose models and limits. Use once per project, or again to change the settings.
allowed-tools:
  - Bash(ggwp init)
  - Bash(ggwp config check)
disable-model-invocation: true
---

Set up ggwp in this project. Run every command from the project root. Never edit `.ggwp/state.db`.

1. Run `git --version` and `claude --version`. If either fails, tell the owner what to install and stop.
2. Run `git rev-parse --show-toplevel`. If this is not a git repository, ask the owner whether to run `git init` here. Stop if they say no. If the top level is a different directory, ask them to start the session there.
3. Run `ggwp init`. It creates `.ggwp/state.db` and `.ggwp/.gitignore` and is safe to repeat. If `ggwp` is not found, the plugin is not enabled; say so and stop.
4. If `.ggwp/agents.json` exists, read it and show the current values as the defaults.
5. Ask the owner, one question at a time:
   - the model for each role: `analyst`, `developer`, `test-writer`, `reviewer` (defaults `opus`, `opus`, `sonnet`, `opus`). `analyst` is only recorded; planning uses the model of this session.
   - `parallel` (default 3): how many tasks run at once. All of them share one quota.
   - `retries` (default 3): failed attempts before a task is blocked.
   - `timeout_minutes` (default 30): limit for one worker, and for one check command.
   - risk globs (default none): changes to matching files wait for the owner's approval before merge, for example `**/auth/**` or `**/migrations/**`.
6. Write `.ggwp/agents.json` in this shape. `agent` must be `"claude"`, `parallel` and `retries` positive integers, `risk_paths` a list of strings:

```json
{
  "analyst": { "agent": "claude", "model": "opus" },
  "developer": { "agent": "claude", "model": "opus" },
  "test-writer": { "agent": "claude", "model": "sonnet" },
  "reviewer": { "agent": "claude", "model": "opus" },
  "limits": { "parallel": 3, "retries": 3, "timeout_minutes": 30 },
  "risk_paths": ["**/auth/**", "**/migrations/**"]
}
```

7. Run `ggwp config check`. It prints nothing on success. On exit 1, fix what the message names (also in `.ggwp/project.json` if it names that file) and run it again until it exits 0.
8. Commit only these two files:

```bash
git add .ggwp/agents.json .ggwp/.gitignore
git commit -m "add ggwp agent config" -- .ggwp/agents.json .ggwp/.gitignore
```

   "nothing to commit" means they are already committed. If `git add` says the path is ignored, show the owner the ignoring rule (`git check-ignore -v .ggwp/agents.json`) and ask them to change it. If a commit hook rejects the commit, show its output and fix the cause; do not skip the hook.
9. Tell the owner: settings are saved, next run `/ggwp:initiate`. If the project is already initiated (`.ggwp/project.json` exists), say that `/ggwp:run` or `/ggwp:status` is next instead.
