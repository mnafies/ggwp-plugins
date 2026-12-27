# Tool landscape: desktop/local apps that orchestrate several coding agents

Snapshot: 2026-12-27. Repo facts (license, stars, dates) come from the GitHub API that day. Nothing was installed or run: a "yes" means documented or present in source, not tested.

Legend: **Yes** = documented. **Partial** = documented with a limit. **ND** = not documented in the sources I read (README plus the docs named here); this is NOT proof it is unsupported. **No** = a source says so, or the source contradicts it.

## 1. Feature matrix: what does each tool cover?

### Takeaway
Kangentic and Kandev are the closest open-source matches. Kangentic is the only one found that documents brief -> linked tasks -> automatic run on a board with a different agent per column. No reviewed tool documents an app-level check that every spec requirement maps to a task and to test evidence.

### Cited Findings

**Matrix A: project facts**

| Tool | License | Activity (latest release; stars) | Form | Tech |
|---|---|---|---|---|
| Kandev | AGPL-3.0 | v0.110.0, 2026-12-22; 1.3k | Desktop app, or local web server | Go binary with embedded web UI; Tauri shell |
| Agetor | MIT | v1.3.1, 2026-12-23; 150 | Desktop, plus CLI | Electrobun / Bun |
| KanBots | MIT | v1.2.0, 2026-05-25, no push since; 631 | Desktop | Electron, SQLite |
| Vibe Kanban | Apache-2.0 | v0.1.48, 2026-12-05 (security fixes); 29k | Local web app via npx; Tauri app in repo | Rust backend |
| Orca | MIT | v1.4.324, 2026-12-27; 216k | Desktop, mobile, remote server | Electron, TypeScript |
| Kangentic | AGPL-3.0, plus CLA and commercial option | v0.75.0, 2026-12-24; 170 | Desktop | Electron, React, SQLite |
| dev-3.0 | Apache-2.0 | v1.69.1, 2026-12-26; 348 | Desktop; headless browser UI | Electrobun / Bun, React, tmux |
| Aperant (ex Auto-Claude) | AGPL-3.0 | 2.8.0-beta.6, 2026-03-23; maintenance mode; 14.6k | Desktop | Electron |
| Conductor | Proprietary per third parties | Not measured | macOS desktop | ND |

**Matrix B: workflow features**

| Tool | Columns | Agent per role/step | Dependencies | Spec -> tasks | Spec-vs-task coverage | Test gate | Review gate | OpenRouter | Extensibility |
|---|---|---|---|---|---|---|---|---|---|
| Kandev | Custom workflow steps | Yes, per step | Yes, graph + auto-start | Partial: plan per task, agent-made subtasks; coordinator proposals experimental | ND | Partial: QA step is prompt-driven; PR template checks required CI | Yes, human step | Indirect, via agent CLI | Plugins (Go backend + UI), MCP, YAML workflows |
| Agetor | Fixed: Backlog, Ready, Running, Blocked, Review, Done | Yes, per pipeline step | Inside a pipeline; between cards ND | ND as a feature | ND | ND (an agent step can run tests) | Yes, Human Step accept/return | Indirect, via OpenCode | CLI, JSON import/export; plugin system ND |
| KanBots | Five fixed + Inbox | Per dispatch; persona roster in autopilot | ND | Partial: `/spec`, `/split`, agents split during autopilot | ND | Yes: `qa` autopilot runs checks and loops fixes | Manual promote | ND (CCR can route models) | MCP server |
| Vibe Kanban | Kanban issues (local state disputed, see section 2) | Per workspace | ND | ND | ND | ND | Manual diff review | Indirect; its CCR docs mention it | MCP; fork |
| Orca | Workspace board with todo / in-progress / in-review / completed or custom status | Yes, per worker in CLI orchestration | Yes, task DAG (`--deps`) | Partial: a coordinator agent splits work | ND | ND as a gate; worker `succeeded` does not mean tests passed | Decision gates; diff notes | Indirect, via OpenCode/Pi | Plugins with panels, editors, workers, hooks, MCP |
| Kangentic | Custom | Yes, per column (agent, model, effort, permission) | Yes, linked tasks across projects | **Yes**, Workflows page | ND | Partial: scripts + AI-judged conditions | Yes, column Waits, plan approval | Indirect, via OpenCode/Aider/Qwen | MCP, scripts, webhooks, `kangentic.json`; UI plugins ND |
| dev-3.0 | Custom, agent on a column | Yes, per column or pane | Partial: badge + warning; never auto-starts | ND | ND | ND (shows CI state) | AI Review column, bug hunters, diff review | Yes, built-in provider connect | `dev3` CLI; plugin system ND |
| Aperant | Backlog, Queue, In progress, AI review, Human review, Done | Pipeline roles; per-role vendor not verified | Yes, between phases of one spec | **Yes**, inside one task | Partial: spec critic checks spec vs requirements, not tasks | Partial: QA agent checks acceptance criteria | Yes, AI then human | Yes, provider registry | ND |
| Conductor | ND | Per workspace | ND | ND | ND | ND | Review and merge | ND | ND |

**Kandev**
- Workflow steps can mix agents, e.g. Claude to plan, Copilot to implement, Codex to review — [README](https://github.com/kdlbs/kandev/blob/main/README.md)
- A dependent task starts automatically when all predecessors complete; a failed predecessor keeps it blocked; cycles are rejected; a graph view exists — [Tasks and Workflows](https://github.com/kdlbs/kandev/blob/main/docs/public/tasks-and-workflows.md). **Conflict:** the feature inventory still lists blocker editing on regular Kanban as "In progress" — [Feature status](https://github.com/kdlbs/kandev/blob/main/docs/public/feature-status.md)
- Built-in "Feature Dev" template: Todo -> Spec -> Work -> Review -> QA -> PR -> CI Fixup -> Done. Steps advance on an agent signal; the last move needs Kandev to verify a ready PR and passing required checks on the current head — [Workflow tips](https://github.com/kdlbs/kandev/blob/main/docs/public/workflow-tips.md)
- One structured plan per regular task. Multiple named documents, coordinator and Office teams are "In progress"; coordinator and Office are disabled in the production profile — [Feature status](https://github.com/kdlbs/kandev/blob/main/docs/public/feature-status.md)
- Its own open issues describe the evidence gap: an Office task "can reach Done with failing CI, because completion rests on agent decisions alone" — [#5472](https://github.com/kdlbs/kandev/issues/5472); broader "definition of done" gates — [#5351](https://github.com/kdlbs/kandev/issues/5351)
- Plugins ship a supervised Go backend over gRPC and an optional UI bundle (nav items, routes, slots). Page is marked experimental; plugin code runs with backend privileges — [Plugins](https://github.com/kdlbs/kandev/blob/main/docs/public/plugins.md)

**Agetor**
- Fixed six-state flow, one worktree per task, reusable Agents (harness, model, effort, skills), no account, no telemetry — [README](https://github.com/alamops/agetor/blob/main/README.md)
- Pipelines: steps bound to Agents, JSON handoff, branch, fan-out, loop, Human Step with Accept/Return. Parallel steps share **one** worktree and can edit the same files — [README, Pipelines](https://github.com/alamops/agetor/blob/main/README.md#pipelines)

**KanBots**
- Five columns plus Inbox, 11 agent CLIs, `/spec` `/review` `/split`; `qa` autopilot runs typecheck/tests/lint/build/e2e and dispatches fixes; a pre-push hook blocks agent pushes — [README](https://github.com/leodavinci1/kanbots/blob/main/README.md)
- Fix runs repeat until checks pass or the budget ends — [Agents doc](https://github.com/leodavinci1/kanbots/blob/main/docs/agents.md)
- Electron with no HTTP server for the renderer — [Architecture](https://github.com/leodavinci1/kanbots/blob/main/docs/architecture.md)

**Kangentic**
- Per-column agent, model, effort and permission mode; column automations (message, script, webhook, notify, move); "Give the workflow agent a brief, review the linked tasks it plans, and press Start"; free, no paid tier — [README](https://github.com/Kangentic/kangentic/blob/main/README.md)
- The planner prompt asks for each task's title, What/Why/Scope/**Done when** and route. It contains no instruction to map tasks to requirement IDs or report uncovered requirements — [prompt source](https://github.com/Kangentic/kangentic/blob/main/src/shared/workflows/workflow-agent-prompt.ts)
- The planning prompt is user-replaceable (`workflows.agentPrompt`); the planner gets read-only plus planning MCP tools — [Workflow agent](https://github.com/Kangentic/kangentic/blob/main/docs/architecture/workflows/workflow-agent.md)
- An Automation agent (an LLM) judges whether a step is done — [Workflow engine](https://github.com/Kangentic/kangentic/blob/main/docs/architecture/workflows/workflow-engine.md). A failing **exit** automation never aborts a move, so an exit script cannot serve as a hard gate — [Triggers](https://github.com/Kangentic/kangentic/blob/main/docs/architecture/automations/triggers.md)
- Release builds send usage events and error reports by default; environment variables turn them off, there is no in-app switch — [README](https://github.com/Kangentic/kangentic/blob/main/README.md)

**dev-3.0**
- Custom columns, agent attached to a column, variants, read-only bug hunters, CI state on card; "not an IDE" — [README](https://github.com/h0x91b/dev-3.0/blob/main/README.md)
- Dependencies are informational: starting a blocked task warns but is allowed, and "a dependency never starts anything" — [change log](https://github.com/h0x91b/dev-3.0/blob/main/change-logs/2026/11/15/feature-task-dependencies.md)
- OpenRouter is an option in its connect-provider dialog — [source](https://github.com/h0x91b/dev-3.0/blob/main/src/mainview/components/ConnectProviderModal.tsx)

**Aperant**
- 2.x is in maintenance mode, pull requests are paused, 3.0 is being rebuilt in a separate repo with no date. README requires Claude Pro/Max — [README](https://github.com/AndyMik90/Aperant/blob/main/README.md)
- Best prior art for the spec half: planner emits phases with `depends_on` and `verification` — [planner](https://github.com/AndyMik90/Aperant/blob/main/apps/desktop/prompts/planner.md); critic asks "All requirements covered?" of the spec — [spec critic](https://github.com/AndyMik90/Aperant/blob/main/apps/desktop/prompts/spec_critic.md); QA reads acceptance criteria from the spec — [QA reviewer](https://github.com/AndyMik90/Aperant/blob/main/apps/desktop/prompts/qa_reviewer.md)
- OpenRouter is in the provider registry — [source](https://github.com/AndyMik90/Aperant/blob/main/apps/desktop/src/shared/constants/providers.ts)

**Conductor**
- macOS; parallel Claude Code, Codex and Cursor agents in isolated workspaces — [site](https://www.conductor.build/). FAQ: currently free, plans to charge for collaboration — [FAQ](https://www.conductor.build/docs/faq)
- Third-party pages call it proprietary and list paid tiers (reported Pro price conflicts: $50 vs $19/month) — [Agentbox](https://agentbox.ac/conductor-alternative), [aicoolies](https://aicoolies.com/tools/conductor-build). These were read as search excerpts only; the official pricing page was not checked.

**Also seen, outside the matrix**
- Claude Squad: AGPL-3.0 terminal UI, not a desktop app or kanban; tmux + worktrees, per-session profiles — [README](https://github.com/smtg-ai/claude-squad/blob/main/README.md)
- Nimbalyst: MIT, Electron, v0.88.0 on 2026-12-27; visual docs/diagrams, session kanban, task trackers, extension SDK — [README](https://github.com/nimbalyst/nimbalyst/blob/main/README.md). Its planning extension has an orchestrate skill with "independent review and one gate per batch" — [Feature inventory](https://github.com/nimbalyst/nimbalyst/blob/main/docs/FEATURE_INVENTORY.md). Strong on the idea/design-doc half; not examined in depth.

**OpenRouter**
- OpenCode supports it natively through `OPENROUTER_API_KEY` or a connected account — [OpenCode providers](https://opencode.ai/docs/providers/). Any app here that runs OpenCode can therefore reach OpenRouter models indirectly.
- Kangentic's OpenCode adapter doc handles `openrouter/a/b` model IDs — [doc](https://github.com/Kangentic/kangentic/blob/main/docs/integrations/agents/opencode.md)

### Inferences
- For a full flow with minimal new code, Kangentic (brief -> tasks -> board) and Kandev (gates, dependencies, plugins) are the first two to trial.
- AGPL matters if the user forks Kandev or Kangentic and distributes the result or offers it over a network; purely personal use is much less affected. Agetor, dev-3.0 and Orca have permissive licenses. Not legal advice.
- OpenRouter is not a real differentiator: OpenCode solves it almost everywhere, at pay-per-use cost.

### Gaps
- ND cells were judged from READMEs, selected docs, file names and limited code/issue search, not a full source audit.
- Aperant's ability to assign a different vendor to each role was not verified.
- Quality and stability of any tool: untested.

## 2. What is the status of Vibe Kanban?

### Takeaway
The company closed in April 2026; the project survives as community-maintained open source with recent security releases. It is a weak base for a new build.

### Cited Findings
- Bloop announced its shutdown on 2026-04-10. Hosted issues, comments, projects and organisations were to be removed after 30 days; local workspaces continue; the project becomes "open source and community maintained" — [announcement](https://www.vibekanban.com/blog/shutdown)
- The README still says "Vibe Kanban is sunsetting" — [README](https://github.com/BloopAI/vibe-kanban/blob/main/README.md)
- No release between 2026-04-24 and 2026-11-15, then v0.1.46-v0.1.48; v0.1.48 fixes three critical, one high and one medium security issue — [releases](https://github.com/BloopAI/vibe-kanban/releases)
- **Disputed:** competitors' pages say the interactive board was dropped from the local build and needs self-hosting — [Weft](https://letsweft.com/vibe-kanban-alternative), [Zuse](https://www.zuse.sh/blog/vibe-kanban-alternative). The README still advertises kanban issues. Not resolved.

### Inferences
- Pre-0.1.48 forks may lack these security fixes. A local web server that can run agents is itself an attack surface, relevant to any build that chooses that design.

### Gaps
- Whether the kanban board works in the current local build.

## 3. What do Orca's plugins and orchestration officially support? Could a kanban/planning panel be built on them?

### Takeaway
stablyai/orca is the right project. Yes, a planning/kanban panel looks feasible with documented APIs, with three real limits: panels live in the sidebar, there is no plugin API for orchestration (only the CLI), and orchestration is still labelled Experimental.

### Cited Findings

**Orchestration**
- Model: Run, Task (spec, dependencies, status pending/ready/dispatched/completed/failed/blocked), Dispatch, messages, decision gates. Enabled under Settings -> Experimental; the Orchestration **panel** is "temporarily unavailable" — [Orchestration docs](https://github.com/stablyai/orca/blob/main/docs/site/content/docs/cli/orchestration.mdx)
- `worker-start` takes `--agent`, and `--model`/`--effort` for supported agents, so each task can use a different vendor (same source)
- A Run "never schedules or places workers"; the old automatic `orchestration run` is retired and does nothing. The coordinator must start tasks shown by `task-list --ready` — [docs](https://github.com/stablyai/orca/blob/main/docs/site/content/docs/cli/orchestration.mdx), [coordinator loop](https://github.com/stablyai/orca/blob/main/src/cli/skills/guides/orchestration/references/coordinator-loop.md)
- `worker_done --outcome succeeded` means the work finished, "even when results are bad (e.g. tests found bugs)" (Orchestration docs). So it is not a test gate.

**Existing boards**
- A Workspace Board exists, and an Agent Dashboard kanban (Needs You / Working / Done) is no longer offered to new users — [Settings docs](https://github.com/stablyai/orca/blob/main/docs/site/content/docs/settings.mdx)
- Workspace status accepts `todo`, `in-progress`, `in-review`, `completed` or a custom id — [orca-cli guide](https://github.com/stablyai/orca/blob/main/src/cli/skills/guides/orca-cli.md)

**Plugins**
- Panels are "sidebar panels", drawn as HTML or as Orca-rendered TSX components. Custom editors open chosen file types in the editor tab — [Manifest](https://github.com/stablyai/orca/blob/main/docs/reference/plugin-manifest.md)
- A PR to open panels as a central tab is still open, not merged — [#57712](https://github.com/stablyai/orca/pull/57712)
- Host API 1.10 covers: private storage, secrets, `agents.list`, `workspace.list/create`, `agent.launch` with a prompt, `terminal.create/read/sendText`, automations, notifications, agent status events. No method for orchestration Runs, Tasks or gates is listed — [Host API](https://github.com/stablyai/orca/blob/main/docs/reference/plugin-host-api.md)
- A `trusted-worker` plugin runs as a Node process under the user's account, not a sandbox, and has the `orca` CLI on its PATH; panels talk to it with `plugin.request` — [Authoring](https://github.com/stablyai/orca/blob/main/docs/reference/plugin-authoring.md)
- Hooks include `workspace.create.before`, `agent.launch.before`, `agent.prompt.before`, `agent.tool.before/after`; a hook can fail closed (`onError: deny`). Plugins can contribute MCP servers to launched agents — [Manifest](https://github.com/stablyai/orca/blob/main/docs/reference/plugin-manifest.md)
- `taskSources`, `sidebarCards`, `skills`, `agentHarnesses`, `connections` are reserved and must stay empty for now (same source)
- Panel frames have no network access — [Isolated frames](https://github.com/stablyai/orca/blob/main/docs/reference/plugin-isolated-frames.md)
- Known rough edges: oversized `panels.post` payloads are silently dropped — [#48408](https://github.com/stablyai/orca/issues/48408); suspended-panel recovery — [#48409](https://github.com/stablyai/orca/issues/48409)

### Inferences
- Feasible design (not prototyped): plan stored as files in the repo; a **custom editor** for a plan/board file type gives a wide central kanban today, avoiding the narrow sidebar; a trusted worker reads the plan, calls the `orca orchestration` CLI and runs tests; a contributed MCP server lets agents update criteria.
- The plugin would need its own scheduler loop, because Orca no longer provides one.
- Orca's daily release pace and Experimental label are a compatibility risk; keep plan data outside plugin storage.

### Gaps
- Whether a plugin worker calling `orca orchestration` can act as coordinator and receive wake-ups: ND. This is the first thing to prototype.
- Plugin storage size limits: not found in the parts read.
- No third-party Orca kanban/planning plugin turned up in a brief GitHub search; not exhaustive.

## 4. Which gaps remain, especially spec-to-done traceability?

### Takeaway
The unfilled gap is one persistent chain: requirement -> task -> agent/commit -> test evidence -> review -> done, with "Done" refused when a link is missing. Parts exist separately: spec tools check coverage, boards run agents.

### Cited Findings
- Spec Kit (MIT) already does requirement-vs-task coverage: its analyze command reports requirements with zero tasks, tasks with no requirement, and a coverage %. It is a read-only agent prompt that runs before implementation, not an enforced gate — [analyze.md](https://github.com/github/spec-kit/blob/main/templates/commands/analyze.md)
- OpenSpec (MIT) keeps proposal, specs, design and tasks per change, with an optional verify command — [README](https://github.com/Fission-AI/OpenSpec/blob/main/README.md)
- The closest assembled flow found is a template joining OpenSpec + Kangentic + OpenCode roles: it lints `tasks.md`, creates one linked card per task and routes Executing -> Verify -> Ready to Merge. Created 2026-12-22, MIT, 0 stars; needs workarounds and a manual drag to Done — [kangentic-ai-factory](https://github.com/Depechie/kangentic-ai-factory)

| Gap | Best partial answer found |
|---|---|
| Requirement-to-task coverage enforced in the app | Spec Kit analyze (prompt, report only) |
| Link from each requirement to test evidence at an exact commit | Kandev #5472 (open request, CI-based) |
| Done decided by evidence rather than an agent's claim | Kandev CI Fixup step; KanBots `qa` loop |
| Spec change marks affected tasks stale | None documented |
| Idea chat -> design doc -> breakdown -> board in one app | Kangentic from the brief onward; Nimbalyst for documents |
| Final audit of the finished result against the original spec | Aperant QA, within one task only |

### Inferences
- The new value is small and specific: a traceability layer (IDs, coverage check, evidence gate). Worktrees, terminals, agent adapters and boards are already well covered and expensive to rebuild.
- Recommended order: (1) trial Kangentic with Spec Kit or OpenSpec to test the workflow; (2) if Orca must remain the home, prototype an Orca plugin for the traceability layer; (3) fork only if a needed gate cannot be added from outside; (4) build from scratch last.
- What would change this: if the Orca prototype cannot coordinate workers from a plugin, a Kandev plugin or Kangentic + MCP/scripts becomes the better base.

### Gaps
- "None documented" reflects the tools and docs reviewed here, not the entire market. Paradev, Emdash and Cline Kanban were seen in search but not evaluated.

## 5. What tech do these desktop apps use?

### Takeaway
Electron is most common (Orca, Kangentic, KanBots, Aperant, Nimbalyst). Electrobun (Agetor, dev-3.0) and Tauri around a local server (Kandev, Vibe Kanban) are the alternatives.

### Cited Findings
- Electron: [Orca package.json](https://github.com/stablyai/orca/blob/main/package.json) and [Kangentic package.json](https://github.com/Kangentic/kangentic/blob/main/package.json) (both 45.8.2); [KanBots](https://github.com/leodavinci1/kanbots/blob/main/docs/architecture.md); [Aperant](https://github.com/AndyMik90/Aperant/blob/main/README.md); [Nimbalyst](https://github.com/nimbalyst/nimbalyst/blob/main/README.md)
- Electrobun (native webview, no Chromium) + Bun: [dev-3.0](https://github.com/h0x91b/dev-3.0/blob/main/README.md); [Agetor config](https://github.com/alamops/agetor/blob/main/electrobun.config.ts)
- Tauri shell showing the normal web UI from a Go runtime: [Kandev desktop](https://github.com/kdlbs/kandev/blob/main/docs/public/desktop-app.md)
- Rust backend + web app, with a Tauri config in the repo: [Vibe Kanban](https://github.com/BloopAI/vibe-kanban/blob/main/crates/tauri-app/tauri.conf.json)
- Common pattern: git worktree per task, the vendor's own CLI with the user's login, SQLite or local files. Kandev uses ACP for most structured integrations — [README](https://github.com/kdlbs/kandev/blob/main/README.md)

### Inferences
- For a solo web developer, an Orca plugin (TypeScript/HTML) is the least new infrastructure. If a standalone app is ever needed, Electron has the most reusable prior art here.

### Gaps
- Conductor's stack: ND. No performance or memory comparison was found or run.
