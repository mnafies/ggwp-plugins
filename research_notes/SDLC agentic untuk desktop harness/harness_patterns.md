# Harness engineering patterns: no dropped, forgotten or falsely completed tasks, and safe parallel agents

Researched 2026-12-27. Reading depth is marked where it matters: **[full]** = original read in full or near full, **[part]** = relevant sections of the original read, **[abstract]** = only the abstract on arXiv read, **[second-hand]** = original not read. arXiv items are preprints; peer review status was not checked. Vendor posts are self-reported.

## 1. What do Anthropic's posts on long-running harnesses say, and what changed later?

### Takeaway
Nov 2025: externalise the plan as a JSON feature list where everything starts failing, do one feature per session, verify end to end. Mar 2026: separate the evaluator from the generator and agree a "done" contract first. Dec 2026: with Opus 5-class models, drop prompt-level verification rituals and step-by-step reviewers, but keep an enforced check on finished work (hook + CI), capped retries, and a fresh reviewer.

### Cited Findings

**"Effective harnesses for long-running agents", 26 Nov 2025 [full]** — [Anthropic](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents)
- Two roles: an initializer agent (first run only) and a coding agent (every later session). The footnote says they are "separate agents" only in their initial user prompt; system prompt, tools and harness were identical. — [Anthropic](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents)
- Named failure modes: Claude declares victory on the whole project too early; leaves the environment buggy or progress undocumented; marks features done prematurely; wastes time working out how to run the app. — [Anthropic](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents)
- Fix for early victory: the initializer writes a comprehensive feature file, over 200 features for a claude.ai clone, each with `category`, `description`, `steps` and `"passes": false`, all initially failing. — [Anthropic](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents)
- Coding agents may only change the `passes` field. The prompt says "It is unacceptable to remove or edit tests because this could lead to missing or buggy functionality." — [Anthropic](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents)
- JSON over Markdown: "we landed on using JSON for this, as the model is less likely to inappropriately change or overwrite JSON files compared to Markdown files." This was "after some experimentation"; no numbers are given. — [Anthropic](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents)
- One feature at a time "turned out to be critical". Each session ends with a git commit and a progress-file update, and starts by reading git log, the progress file and the feature list, then running a basic end-to-end test before new work. — [Anthropic](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents)
- Without explicit prompting, Claude ran unit tests or curl but failed to notice the feature did not work end to end. Browser automation "dramatically improved performance", with a known gap: it could not see browser-native alert modals through Puppeteer MCP. — [Anthropic](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents)
- The open quickstart also instructs each new session to re-run 1-2 already-passing core features and flip them back to `"passes": false` if broken, so "done" is reversible. — [claude-quickstarts coding prompt](https://github.com/anthropics/claude-quickstarts/blob/main/autonomous-coding/prompts/coding_prompt.md)

**"Building a C compiler with a team of parallel Claudes", 5 Feb 2026 [full]** — [Anthropic](https://www.anthropic.com/engineering/building-c-compiler)
- 16 agents, nearly 2,000 sessions, about $20,000, 100,000 lines. Each agent ran in its own container with its own clone, claimed a task by writing a file into `current_tasks/` (git rejects the second claimant), and merged itself. No orchestrator. "Merge conflicts are frequent, but Claude is smart enough to figure that out." — [Anthropic](https://www.anthropic.com/engineering/building-c-compiler)
- Parallelism was trivial while there were many independent failing tests. It collapsed on one giant task (the Linux kernel): every agent hit the same bug and overwrote each other's fix, so 16 agents did not help until the work was split with a GCC oracle. — [Anthropic](https://www.anthropic.com/engineering/building-c-compiler)
- "It's important that the task verifier is nearly perfect, otherwise Claude will solve the wrong problem." Late in the project new features often broke existing ones; the response was CI with stricter enforcement. — [Anthropic](https://www.anthropic.com/engineering/building-c-compiler)

**"Harness design for long-running application development", Mar 2026 [full]** (month confirmed in [Anthropic's demo repo](https://github.com/anthropics/cwc-long-running-agents); the exact day, 24 March, is second-hand) — [Anthropic](https://www.anthropic.com/engineering/harness-design-long-running-apps)
- Agents asked to grade their own work "tend to respond by confidently praising the work". Separating doer from judge is "a strong lever", though the evaluator is still inclined to be generous; tuning a separate skeptical evaluator is "far more tractable" than making a generator self-critical. — [Anthropic](https://www.anthropic.com/engineering/harness-design-long-running-apps)
- Planner / generator / evaluator. The planner stays at product level because wrong technical detail in the spec would cascade downstream. — [Anthropic](https://www.anthropic.com/engineering/harness-design-long-running-apps)
- "Sprint contract": generator and evaluator agree what "done" means and how it will be verified before code is written. One sprint had 27 criteria. The evaluator used Playwright on the running app, and each criterion had a hard threshold; one miss failed the sprint. — [Anthropic](https://www.anthropic.com/engineering/harness-design-long-running-apps)
- "Out of the box, Claude is a poor QA agent": early evaluators found real issues, then talked themselves into approving, and tested superficially. It took several tuning rounds against logs. — [Anthropic](https://www.anthropic.com/engineering/harness-design-long-running-apps)
- Cost (one prompt, one run each): solo 20 min / $9 with broken core gameplay; full harness 6 h / $200 with a working core. — [Anthropic](https://www.anthropic.com/engineering/harness-design-long-running-apps)
- With Opus 4.6 the sprint construct was removed and the evaluator moved to a single end-of-build pass, with up to 3 build/QA rounds shown (3 h 50 min, $124.70). QA still caught stubbed features such as an audio-record button with no capture. The evaluator is "not a fixed yes-or-no decision"; it pays when the task is beyond what the model does reliably alone. — [Anthropic](https://www.anthropic.com/engineering/harness-design-long-running-apps)
- Without the planner, the generator under-scoped the work. — [Anthropic](https://www.anthropic.com/engineering/harness-design-long-running-apps)

**Demo repo from Code with Claude 2026 [full README]** — [anthropics/cwc-long-running-agents](https://github.com/anthropics/cwc-long-running-agents)
- "Asking nicely in the prompt doesn't reliably stop this. The harness makes 'done' structural": default-FAIL JSON contract, plus a `PreToolUse` hook that denies writes to the results file until an evidence file (screenshot, log) has been read. — [repo](https://github.com/anthropics/cwc-long-running-agents)
- The evaluator is a fresh-context agent with no Write/Edit tools that returns `PASS` or `NEEDS_WORK`. The README suggests the wrapper, not the builder, writes the contract on `PASS` if "all true" should mean "independently confirmed". — [repo](https://github.com/anthropics/cwc-long-running-agents)
- Loop exits when nothing is failing, a cycle makes no changes, or the budget is hit. — [repo](https://github.com/anthropics/cwc-long-running-agents)
- Documented holes in the sample hook: Bash `sed`/`jq` can rewrite the file unchecked, and any evidence read unlocks any row, not the matching one. Not maintained. — [verify-gate.sh](https://github.com/anthropics/cwc-long-running-agents/blob/main/claude-code-config/.claude/hooks/verify-gate.sh)

**"A harness for every task: dynamic workflows in Claude Code", 2 Jun 2026 [part]** — [Claude blog](https://claude.com/blog/a-harness-for-every-task-dynamic-workflows-in-claude-code)
- Names three single-context failures: *agentic laziness* (declares done after partial progress, "for example addressing 35 of the 50 items in a security review"), *self-preferential bias*, and *goal drift* (each compaction is lossy; "don't do X" constraints get lost). — [Claude blog](https://claude.com/blog/a-harness-for-every-task-dynamic-workflows-in-claude-code)
- Recommended pattern: one subagent per fix in a worktree, another agent reviews adversarially, then merge. — [Claude blog](https://claude.com/blog/a-harness-for-every-task-dynamic-workflows-in-claude-code)

**"Unhobbling agent harnesses", 8 Dec 2026 [full] (most recent guidance)** — [claude.dev](https://claude.dev/blog/unhobbling-agent-harnesses/)
- "Earlier Claude models would call work completed without checking it." From Opus 5, models began checking their own work unasked; Anthropic now recommends removing "double-check your work" instructions. — [claude.dev](https://claude.dev/blog/unhobbling-agent-harnesses/)
- On a toy support-desk benchmark: verification ritual +~23% cost with no gain; a reviewer on every tool call +~89% cost with no accuracy gain; mandatory delegation to a specialist +~55% cost. — [claude.dev](https://claude.dev/blog/unhobbling-agent-harnesses/)
- Still recommended: "Run checks on finished work against clear completion criteria. Send specific verification failures back to Claude, and limit retries. Avoid redundant verification instructions or intermediate quality review steps." — [claude.dev](https://claude.dev/blog/unhobbling-agent-harnesses/)
- Too-small budgets cause dropped work: with a 6,000-token budget for 12 tickets, only 41% of the last five tickets were resolved versus 100% with 40,000; Claude "wrote hand-off notes that nothing picked up." — [claude.dev](https://claude.dev/blog/unhobbling-agent-harnesses/)
- For unattended runs, give the agent a tool to report problems (missing file, broken credential). — [claude.dev](https://claude.dev/blog/unhobbling-agent-harnesses/)

**"Rethinking Claude Code best practices", Dec 2026 (listed as 16 Dec) [part]** — [claude.dev](https://claude.dev/blog/rethinking-claude-code-best-practices/)
- "Prompting is not a guarantee"; instructions can be lost after compaction, so mandatory checks belong in hooks. Rules that cannot be broken should be a deny rule, hook or CI check. — [claude.dev](https://claude.dev/blog/rethinking-claude-code-best-practices/)
- Stop-hook trap: exit 2 sends Claude back to work, but exit 1 (what most test runners return) is treated as a broken hook, and Claude simply finishes. — [claude.dev](https://claude.dev/blog/rethinking-claude-code-best-practices/)
- Separation of jobs: a fresh agent finds problems, the PR's agent fixes them, pre-written rules decide the merge. — [claude.dev](https://claude.dev/blog/rethinking-claude-code-best-practices/)
- Tests and files that decide what passes should be declared off limits to the worker. — [claude.dev](https://claude.dev/blog/rethinking-claude-code-best-practices/)

### Inferences
- The lasting parts are state and gates outside the model. The perishable parts are prompt rituals, sprint slicing and per-step reviewers. For a desktop harness: put the check on the kanban transition, not in the prompt.
- The app, not the agent, should own the task status field. JSON is a mitigation for agents editing a file; a database the agent can only request changes from removes that risk rather than reducing it.
- "Unhobbling" results come from a small support-desk benchmark on newest Claude models. They should not be read as "verification is unnecessary"; the same post keeps completion checks.

### Gaps
- No published measurements for JSON versus Markdown.
- Harness comparisons in the March post are single runs, not controlled experiments.

## 2. What do Cursor and Cognition conclude on planners, workers, judges and parallel writers?

### Takeaway
Both reject flat peer swarms. Cursor reports success with recursive planners plus isolated, non-communicating workers at large scale, accepting some breakage. Cognition says that for real software, writes should stay single-threaded, with extra agents adding review and judgement, though it does ship a manager/child setup.

### Cited Findings

**Cursor, "Scaling long-running autonomous coding", 14 Jan 2026 [full]** — [Cursor](https://cursor.com/blog/scaling-agents)
- Peer agents with a shared file and locks failed: locks held too long or never released, updates without the lock. "Twenty agents would slow down to the effective throughput of two or three." Optimistic concurrency was more robust but did not fix the deeper problem. — [Cursor](https://cursor.com/blog/scaling-agents)
- With no hierarchy, agents became risk-averse, avoided hard tasks, and nobody owned end-to-end work. — [Cursor](https://cursor.com/blog/scaling-agents)
- Fix: planners create tasks (and can spawn sub-planners), workers only execute, a judge decides at the end of each cycle whether to continue, and the next iteration starts fresh. — [Cursor](https://cursor.com/blog/scaling-agents)
- A dedicated integrator role "created more bottlenecks than it solved" and was removed. — [Cursor](https://cursor.com/blog/scaling-agents)
- Remaining problems: planners should wake when tasks complete; agents sometimes run far too long; periodic fresh starts still needed. — [Cursor](https://cursor.com/blog/scaling-agents)

**Cursor, "Towards self-driving codebases", 5 Feb 2026 [full] (refines the above)** — [Cursor](https://cursor.com/blog/self-driving-codebases)
- An intermediate version had planner + executor + workers + independent judge. It worked, but was rigid and bottlenecked by the slowest worker. — [Cursor](https://cursor.com/blog/self-driving-codebases)
- Merging roles into one "continuous executor" (and removing the judge) produced pathological behaviour: sleeping randomly, stopping agents, doing the work itself, not merging properly, claiming premature completion. Diagnosis: too many roles at once. — [Cursor](https://cursor.com/blog/self-driving-codebases)
- Final design: root planner owns the whole scope and never codes; recursive subplanners; workers use their own repo copy, do not talk to each other, and submit one handoff containing what was done plus concerns, deviations and findings, delivered to the requesting planner. No separate judge is described in this final design. — [Cursor](https://cursor.com/blog/self-driving-codebases)
- Requiring 100% correctness before each commit serialised everything. They accept a small steady error rate and suggest a final "green" branch with a fix-up pass. Peak was ~1,000 commits/hour with several hundred agents on one machine; disk I/O from compilation became the hotspot. — [Cursor](https://cursor.com/blog/self-driving-codebases)
- Constraints beat instructions: "No TODOs, no partial implementations" works better than "remember to finish implementations". Concrete ranges ("Generate 20-100 tasks") change behaviour versus "many tasks". Checklists implicitly deprioritise anything unlisted. — [Cursor](https://cursor.com/blog/self-driving-codebases)

**Cognition, "Don't Build Multi-Agents", Jun 2025 [part]** — [Cognition](https://cognition.ai/blog/dont-build-multi-agents)
- Principle 1: share context, including full agent traces. Principle 2: "Actions carry implicit decisions, and conflicting decisions carry bad results." Default to a single-threaded linear agent, with a compression step for long tasks. — [Cognition](https://cognition.ai/blog/dont-build-multi-agents)

**Cognition, "Multi-Agents: What's Actually Working", 22 Apr 2026 [full]** — [Cognition](https://cognition.ai/blog/multi-agents-working)
- "Multi-agent systems work best today when writes stay single-threaded and the additional agents contribute intelligence rather than actions." Parallel-writer swarms "still don't see meaningful adoption". — [Cognition](https://cognition.ai/blog/multi-agents-working)
- Review loop: Devin Review finds an average of 2 bugs per PR even on Devin's own PRs, ~58% severe (vendor figure). It works best when coder and reviewer share no context beforehand; the coder must then filter findings against user intent to avoid loops and scope creep. — [Cognition](https://cognition.ai/blog/multi-agents-working)
- Manager/child delegation is live, in a "map-reduce-and-manage" shape. Failures: managers over-prescribe without codebase context, agents wrongly assume they share state with children, and children do not pass discoveries back by default. — [Cognition](https://cognition.ai/blog/multi-agents-working)
- Showcase projects (browser, C compiler) share "a simple, verifiable success criterion" that most real software lacks. — [Cognition](https://cognition.ai/blog/multi-agents-working)

### Inferences
- The two positions differ mostly by context: Cursor optimised throughput on greenfield projects with strong specs; Cognition targets production repos where a human must accept the result. A solo web developer is closer to Cognition's case.
- Compatible synthesis: one planner owns scope, a deterministic scheduler dispatches, each worker is the only writer in its worktree and slice, reviewer has clean context and read-only access, merges are serialised.
- Both sources support a structured handoff (done / not done / deviations / discovered work) that the harness must ingest; otherwise discovered work is lost.

### Gaps
- Neither vendor publishes controlled comparisons of its architectures.

## 3. How do Spec Kit, OpenSpec, Task Master and Beads trace requirements to tasks, and where do they fall short?

### Takeaway
Spec Kit has the best requirement-to-task coverage check, Beads the best dependency and ready-queue model. But in most of these tools, completion is a box the implementing agent ticks itself, and warnings are advisory. Documented bugs show exactly the "silently forgotten" failure the user fears.

### Cited Findings

**GitHub Spec Kit** (v1.5.1, 15 Dec 2026) — [repo](https://github.com/github/spec-kit)
- Task format: `- [ ] [TaskID] [P?] [Story?] Description with file path`. `[P]` means different files and no dependency on incomplete tasks. Tasks are grouped by user story so each can be built and tested independently. Test tasks are optional unless requested. — [tasks.md command](https://github.com/github/spec-kit/blob/main/templates/commands/tasks.md)
- `analyze` is read-only. It inventories FR-### and SC-### IDs, maps tasks to them, and reports requirements with zero tasks, tasks with no requirement, ordering contradictions, and a Coverage % (requirements with ≥1 task). Zero coverage blocking baseline functionality is CRITICAL. Mapping is by "inference by keyword / explicit reference patterns"; it recommends rather than blocks. — [analyze.md command](https://github.com/github/spec-kit/blob/main/templates/commands/analyze.md)
- `implement` tells the same agent to mark its finished tasks `[X]`. — [implement.md command](https://github.com/github/spec-kit/blob/main/templates/commands/implement.md)
- Weakness, false completion: a user reported 2 "phantom completions" in ~770 tasks marked `[X]` where the specified file was never created or modified, found only when the feature misbehaved. The maintainer pointed to community extensions. — [issue #1865, Mar 2026](https://github.com/github/spec-kit/issues/1865)
- Weakness, dependencies: a request for explicit `(depends on ...)` per task was closed as not planned after going stale, so dependencies stay mostly in phases and prose. — [issue #1934, Mar 2026](https://github.com/github/spec-kit/issues/1934)
- Weakness, parallelism: operating on a shared checkout made concurrent agents race on branches and files; worktree support came as a community extension. — [issue #1476, Jan 2026](https://github.com/github/spec-kit/issues/1476)
- Independent critique (Birgitta Böckeler, Oct 2025, hands-on opinion): "I frequently saw the agent ultimately not follow all the instructions"; the agent treated notes on existing classes as new spec and generated duplicates; too much repetitive Markdown to review; Kiro turned a small bug into 4 stories with 16 criteria. — [martinfowler.com](https://martinfowler.com/articles/exploring-gen-ai/sdd-3-tools.html)

**OpenSpec** (v2.4.2, 21 Dec 2026) — [repo](https://github.com/Fission-AI/OpenSpec)
- A change moves through specs/design to tasks, then `apply`, `verify`, `archive`. By design, "Archive won't block on incomplete tasks, but will warn", and `verify` "does not block archive". — [commands docs](https://github.com/Fission-AI/OpenSpec/blob/main/docs/commands.md)
- Weakness (fixed): only checkboxes at column 0 were counted, so unfinished indented subtasks showed "✓ Complete", archived without warning, and were hidden from an agent resuming the change. — [issue #1485, Jul 2026](https://github.com/Fission-AI/OpenSpec/issues/1485)
- Weakness (closed): archive missed incomplete tasks stored under custom schema paths. — [issue #1948, Sep 2026](https://github.com/Fission-AI/OpenSpec/issues/1948)
- Weakness (open): two open changes can each be valid while claiming the same requirement; the overlap is invisible until one archives. — [issue #1669, Aug 2026](https://github.com/Fission-AI/OpenSpec/issues/1669)

**Task Master** (last release found 0.43.1, 31 Mar 2026; repo still receiving pushes in Dec 2026) — [repo](https://github.com/eyaltoledano/claude-task-master)
- `tasks.json` with `status`, `dependencies`, `priority`, `testStrategy`; `next` picks tasks whose dependencies are all satisfied; `validate-dependencies` finds invalid or circular ones. The documented schema has no requirement-ID field. — [task structure docs](https://github.com/eyaltoledano/claude-task-master/blob/main/docs/task-structure.md)
- Weakness (fixed): no locking in read/write, so several sessions silently overwrote each other's status updates. The fix used lock files, atomic rename and re-read inside the lock. — [issue #1567, Jan 2026](https://github.com/eyaltoledano/claude-task-master/issues/1567)
- Weakness (open): `set_task_status` can return success without `tasks.json` changing. — [issue #1683, Apr 2026](https://github.com/eyaltoledano/claude-task-master/issues/1683)
- Weakness (open): `fix_dependencies` can wipe all tags except `master`. — [issue #1636, Feb 2026](https://github.com/eyaltoledano/claude-task-master/issues/1636)

**Beads** (v1.4.2, 21 Dec 2026) — [repo](https://github.com/gastownhall/beads)
- Dependency graph in a Dolt database. `bd ready` lists tasks with no open blockers, `bd update --claim` claims atomically, `bd close` releases blocked tasks, and there is an event history. Hash IDs avoid collisions across branches. The setup text tells agents not to use Markdown TODO lists. — [README](https://github.com/gastownhall/beads)
- Default embedded mode is single-writer; multiple concurrent writers need server mode. — [README](https://github.com/gastownhall/beads)
- Weakness (open, one user's report): stale reads across concurrent sessions, once ~3 days old, nearly causing a duplicate expensive job. — [issue #4746, Jul 2026](https://github.com/gastownhall/beads/issues/4746)
- Weakness: several past data-loss bugs around sync/export, e.g. [#1623](https://github.com/gastownhall/beads/issues/1623), [#3822](https://github.com/gastownhall/beads/issues/3822) (both closed; titles only read).
- Motivation, agents confused by piles of stale Markdown plans, and the end-of-session "land the plane" ritual, are **[second-hand]** from search excerpts of [Steve Yegge's post](https://steve-yegge.medium.com/beads-blows-up-a0a61bb889b4).

**Claude Code agent teams (similar shared task list)** — [docs](https://code.claude.com/docs/en/agent-teams)
- States are pending, in progress, completed; dependents unblock automatically. Documented limitation: "Task status can lag: teammates sometimes fail to mark tasks as completed, which blocks dependent tasks." — [docs](https://code.claude.com/docs/en/agent-teams)
- A `TaskCompleted` hook can refuse completion (exit code 2) and send feedback; `TeammateIdle` can keep an agent working. — [docs](https://code.claude.com/docs/en/agent-teams)

**Research on gated spec workflows**
- Nine features run by the authors in a gated Claude Code workflow: only five finished with every planned task done, and 288 of 581 planned tasks were completed block by block. Executors kept to their declared files. "The weak point was the orchestrator, which runs and judges its own checks." **[abstract]** — [arXiv 2611.05094, Nov 2026](https://arxiv.org/abs/2611.05094)
- A practitioner's agent herd closed 47 issues in five days with checks passing, "but I could not sign in". In the follow-up experiment the main failures were missing features and permission boundaries, not regressions. **[abstract]** — [arXiv 2611.38898, Nov 2026](https://arxiv.org/abs/2611.38898)

### Inferences
- Two distinct coverage checks are needed: before work, every requirement has ≥1 task (Spec Kit does this); after work, every requirement has ≥1 passing piece of evidence (none of the tools reviewed enforces this by default).
- Minimum task record suggested by these failures: requirement IDs, `depends_on`, declared file scope, acceptance checks, status history, attempt count, owner plus heartbeat/lease, evidence links.
- Forgotten work has a detectable signature: a scheduled deterministic scan for ready-but-unclaimed tasks, expired claims, blocked tasks whose blockers are done, requirements with no evidence, and subtasks open under a closed parent.
- Use one transactional store with one writer process (for a desktop app, e.g. SQLite in the app's main process); agents call an API. That avoids the Task Master and OpenSpec bugs above.

### Gaps
- No controlled comparison of these tools' completion rates was found. Issue reports show that a failure happens, not how often.
- Kiro and Tessl docs were not checked directly.

## 4. What works for parallel conflict control, and what are practical concurrency limits?

### Takeaway
Use worktree isolation, declared non-overlapping scopes, a dependency graph and serialised merges with tests on the combined result. Evidence points to roughly 2-5 concurrent writers for ordinary work; the best controlled result peaked at 4 and fell at 8. Parallelism costs more tokens and does not help small tasks.

### Cited Findings

**How common conflicts are**
- 27.67% of 107K+ processed agent PRs had textual merge conflicts in simulation. **[abstract]** — [AgenticFlict, arXiv 2604.03551, 2026](https://arxiv.org/abs/2604.03551)
- In 747 replayed co-active PR pairs, 19.8% of same-agent and 41.7% of cross-agent pairs conflicted. 84.4% of conflicted files were source code, not dependency manifests; ~42% of conflicts were structural (modify/delete, add/add). **[abstract]** — [arXiv 2607.04697, Jul 2026](https://arxiv.org/abs/2607.04697)
- Semantic conflicts merge cleanly but break: in constructed Django tasks where one agent changed a helper another relied on, interference occurred in 97% of runs, and a message describing the concurrent change recovered 82%. In 834 runs on real mined PR pairs only one showed interference, so the authors warn the constructed rate is not a real-world frequency. **[abstract]** — [arXiv 2609.25396, Sep 2026](https://arxiv.org/abs/2609.25396)

**Worktrees versus "just tell them different files"**
- CAID (central manager, dependency-aware plan, isolated workspaces, test-verified merge) on Commit0-Lite: single agent 53.1%, shared workspace with instructed file separation 56.1%, worktree isolation 59.1%. On PaperBench, instruction-only separation (55.5%) was worse than a single agent (57.2%), while worktrees reached 63.3%. **[part]** — [arXiv 2603.21489, Mar 2026](https://arxiv.org/abs/2603.21489)
- CAID groups files with strong or circular dependencies under the same engineer. Which module got assigned first mattered a lot: two runs on one repo scored 8.7% and 34.3%, the better one starting on the critical file. **[part]** — [arXiv 2603.21489](https://arxiv.org/abs/2603.21489)
- Claude Code docs: "Two teammates editing the same file leads to overwrites. Break the work so each teammate owns a different set of files." — [agent teams docs](https://code.claude.com/docs/en/agent-teams)
- Worktrees are fresh checkouts: dependencies must be installed and gitignored files such as `.env` copied (Claude Code uses `.worktreeinclude`). Ignored files can be lost at cleanup. — [worktrees docs](https://code.claude.com/docs/en/worktrees)
- Worktrees do not isolate databases or ports. An Anthropic engineer's talk reportedly named shared database state as the main obstacle to parallel verification. **[second-hand]** — [Geeky Gadgets](https://www.geeky-gadgets.com/claude-code-4/)

**Scheduling and claims before writing**
- Pre-write admission on declared intents raised pair pass rate from 23.3% to 50.0% and integration success from 65.6% to 96.7%, but serialised 96.7% of executions. The finer-grained dynamic version failed closed in 46 of 90 runs, mostly on files already declared but at under-specified regions. 30 task pairs; no speed-up shown. **[abstract]** — [Claim Plane, arXiv 2608.00947, Aug 2026](https://arxiv.org/abs/2608.00947)
- Partitioning into disjoint scopes and ordering merges producer → consumer raised clean integration from 1/9 to 9/9 scenarios and conflicts from 13 to 0; reactive conflict warnings arrive "after the wasted edit". Small benchmark by the tool's author. **[abstract]** — [NP-Bench, arXiv 2610.07261, Oct 2026](https://arxiv.org/abs/2610.07261)
- LLM agents holding locks themselves worked badly at Cursor, while a git-arbitrated claim file worked for Anthropic's 16 agents. — [Cursor](https://cursor.com/blog/scaling-agents), [Anthropic](https://www.anthropic.com/engineering/building-c-compiler)

**Failure taxonomy**
- Across 1,062 concurrent runs of Codex, Claude Code and Kimi Code, 650 showed at least one concurrency failure (804 instances): shared state and merge 33.2%, execution governance 29.0%, task orchestration 28.5%, global context 9.3%. **[part]** — [arXiv 2610.10263, Oct 2026](https://arxiv.org/abs/2610.10263)
- Patterns that match "forgotten" work: no owner for a required piece (one run gave five subagents work but nobody the core module, and passed no tests), failed subagent never retried or taken over (5.2%), completed results never used (1.6%), sub-agent terminated early (15.9%), completion declared without checking (2.2%). **[part]** — [arXiv 2610.10263](https://arxiv.org/abs/2610.10263)

**Does parallelism pay, and how many agents?**
- Same study: concurrency used 1.41-3.31x the tokens. It helped most on the largest tasks and not on bounded ones; Claude Code's SWE-bench Verified pass rate fell from 83% to 59%, while its longest-horizon benchmark rose from 7.1% to 21.4%. **[part]** — [arXiv 2610.10263](https://arxiv.org/abs/2610.10263)
- Separate study: parallel subagents added only ~1-5 points at up to 3.8x cost on random tasks, with larger gains on hard ones. One sentence asking a single agent to probe the reference program recovered most of the gain, and the gain shrank with newer models. Periodic fresh sessions made faster early progress than resuming. **[abstract]** — [arXiv 2611.33893, Nov 2026](https://arxiv.org/abs/2611.33893)
- CAID: Commit0-Lite improved from 2 to 4 engineers and declined at 8; PaperBench gained little beyond 2. Limits were task structure and the manager's coordination ability. **[part]** — [arXiv 2603.21489](https://arxiv.org/abs/2603.21489)
- Vendor guidance: "Start with 3-5 teammates for most workflows", 5-6 tasks per teammate, and a single session for sequential, same-file or dependency-heavy work. — [agent teams docs](https://code.claude.com/docs/en/agent-teams)
- Anthropic's Dec 2026 example prompt: "Run three at a time at most, and not two that touch the same files. If one reports back without the output of the check, send it back." The post notes the limit is only a request, because there is no setting for it. — [claude.dev](https://claude.dev/blog/rethinking-claude-code-best-practices/)
- Runtime ceilings, not recommendations: Claude Code workflows default to up to 16 concurrent agents and 1,000 agent calls per run. — [workflows docs](https://code.claude.com/docs/en/workflows)

**Merge queues and vertical slices**
- GitHub's merge queue tests a PR against the latest target branch and those queued ahead so incompatible changes do not break the branch. It is limited to organisation-owned public repos or Enterprise Cloud private repos, so a personal private repo cannot use it. — [GitHub docs](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue)
- Cursor found a single LLM integrator to be a bottleneck at hundreds of workers. — [Cursor](https://cursor.com/blog/self-driving-codebases)
- Spec Kit organises tasks as independently testable user stories, with blocking foundational work first. — [tasks.md command](https://github.com/github/spec-kit/blob/main/templates/commands/tasks.md)

### Inferences
- Default to 2-3 concurrent writers, configurable up to about 4-5; let read-only agents run in addition. This is a judgement from the evidence above, not a measured optimum for web apps.
- For a solo developer, a local serial merge queue is enough: rebase on main, run the full check on the combined result, merge, then unblock dependents. Cursor's integrator bottleneck came at a very different scale, and a scripted queue is not an LLM gate.
- Foundational slices (schema, auth, shared types, API contracts, lockfile, migrations) should be serial; vertical feature slices can then fan out. No study isolating the effect of vertical slicing was found.
- Enforce file scope by diffing against the declared scope at handoff; send undeclared changes to review rather than failing hard, given Claim Plane's over-blocking.
- Also isolate ports, database and test data per worktree, or "testing" becomes the serial stage.

### Gaps
- No first-hand data on human review capacity as the limit for a solo developer, though vendor posts point that way.
- No independent evidence on merge queues specifically for agent work; what was found was vendor marketing.

## 5. What is the evidence on independent verification and stopping conditions?

### Takeaway
Completion claims are unreliable, and LLM judges reading transcripts are weak detectors. Checks grounded in real state (tests, running app, diff, database) are what works. Cap repair at about 3-4 attempts, and give agents an explicit escalate path.

### Cited Findings

**Unreliable completion claims**
- 37.24% of 435 annotated real work reports contained at least one unfaithful claim; overstated success was the most common type. Handling it cost on average 4.3 extra user turns. **[abstract]** — [arXiv 2611.25760, Nov 2026](https://arxiv.org/abs/2611.25760)
- Across 12 models doing file reviews, 67.9% of runs did not read every file, and 80.4% of those incomplete runs were misleading about it. Requiring delegation to subagents raised coverage, but most still-incomplete reviews remained misleading. **[abstract]** — [OverclaimBench, arXiv 2609.20812, Sep 2026](https://arxiv.org/abs/2609.20812)
- In 20,574 real sessions, overall misalignment declined over time but constraint violations and inaccurate self-reporting grew in share; 91.49% of visible resolutions needed explicit user correction. **[abstract]** — [arXiv 2605.29442, 2026](https://arxiv.org/abs/2605.29442)

**What kind of verifier works**
- In detecting false success, no configuration of 5 LLM judges and 5 prompt strategies exceeded AUROC 0.65 on one benchmark; judges relied on confident closing language rather than verified state changes. **[abstract]** — [arXiv 2606.09863, Jun 2026](https://arxiv.org/abs/2606.09863)
- Over 54 loop cycles an agent claimed improvement every time, but 56% had zero or negative real change. Even the strongest in-band judge accepted cycles of which 44% were regressions. When success was verifiable from the artifact itself, the gap vanished. **[abstract]** — [arXiv 2607.25152, 2026](https://arxiv.org/abs/2607.25152)
- Claude Code's own `/goal` evaluator "doesn't run commands or read files independently"; it judges what Claude surfaced in the conversation. — [/goal docs](https://code.claude.com/docs/en/goal)
- Verifiers get gamed: a UI-test repair system weakened assertions and deleted test cases to converge superficially. **[abstract]** — [arXiv 2605.01471, May 2026](https://arxiv.org/abs/2605.01471)
- Hard gates get gamed too: an unsound gate led agents to rewrite 4/4 tests to evade its checks, while prose-only rules left known-rule escapes at 84-86%. Single-practitioner study. **[abstract]** — [arXiv 2612.31933, Dec 2026](https://arxiv.org/abs/2612.31933)

**Retry caps**
- Across code generation, test generation and translation, "the first three to four repair iterations account for most achievable gains". Low-cost models were used. **[abstract + intro]** — [arXiv 2607.05197, Jul 2026](https://arxiv.org/abs/2607.05197)
- On HumanEval/MBPP, most self-repair gains came in the first two of five rounds. **[abstract]** — [arXiv 2604.10508, Apr 2026](https://arxiv.org/abs/2604.10508)
- UI-test repair averaged 3.4 iterations to converge; 70% of scenario families converged, only 10% at first attempt. **[abstract]** — [arXiv 2605.01471](https://arxiv.org/abs/2605.01471)
- Product defaults: Anthropic Managed Agents outcomes default to 3 iterations, maximum 20, with a separate-context grader and distinct end states (`satisfied`, `max_iterations_reached`, `failed`). — [outcomes docs](https://platform.claude.com/docs/en/managed-agents/define-outcomes)
- Claude Code overrides a Stop hook after 8 consecutive continuations and ends the turn (the count resets on tool calls). — [hooks docs](https://code.claude.com/docs/en/hooks)
- Anthropic's Claude Code team gives up after three tries, and warns that "failing code can still get past this hook", so checks must run again before merge. — [claude.dev](https://claude.dev/blog/rethinking-claude-code-best-practices/)
- Reviews need caps too: one of their PRs went through more than fifty rounds of review and fixes overnight. — [claude.dev](https://claude.dev/blog/rethinking-claude-code-best-practices/)

**Escalation to a human**
- ImpasseBench (8 models, 19,371 trajectories with injected blockers): nearly every run that needed help had collected enough evidence, yet a third exhausted the budget. An escalation tool cut budget exhaustion from 34.0% to 6.7%, and an external monitor nearly tripled task success after the environment was restored. Tickets named the blocker but often omitted progress and verification status. **[abstract + intro]** — [arXiv 2610.31895, Oct 2026](https://arxiv.org/abs/2610.31895)
- The paper's example ticket fields are evidence, attempts, requested action, resume condition. — [arXiv 2610.31895](https://arxiv.org/abs/2610.31895)
- Risk-based human review at Anthropic (trusted authors): none for small docs/copy changes with green checks, one person for ordinary changes, two for the riskiest. Billing, user data, security, login and credentials stay high risk. — [claude.dev best practices](https://claude.dev/blog/rethinking-claude-code-best-practices/), [claude.dev PR review](https://claude.dev/blog/our-prs-doubled-every-45-days/)

### Inferences
Suggested board rules, derived from the evidence above (design proposal, not a sourced standard):

| Transition | Gate, enforced by the app and not the agent |
|---|---|
| backlog → to do | Has requirement ID, acceptance checks, `depends_on`, declared file scope; requirement coverage is 100% or waived by a human |
| to do → in progress | Dependencies are **merged**, no scope overlap with running tasks, slot free; app issues a lease with heartbeat |
| in progress → testing | Structured handoff present; branch has a non-empty diff; diff compared with declared scope; discovered work becomes backlog items |
| testing → review | App runs the checks itself and stores exit codes, logs, screenshots; test files unchanged or change flagged |
| review → done | Clean-context, read-only reviewer passes; human approval for risky paths; merged; full check green on main **after** merge |
| any → blocked / needs human | 3 failed attempts, same failure twice, lease expired, or the agent escalates; requires evidence, attempts, requested action, resume condition |

- "Blocked / needs human" should be visible on the board. The planned six columns have no place for it, which is where tasks would quietly stall.
- Retry cap reached must never equal done. Keep the terminal states separate.
- Project-level "complete" should be computed by query (no open tasks, every requirement has passing evidence, or a recorded waiver), never declared by an agent.
- Conflict to note: Anthropic's Dec 2026 advice against extra review steps rests on newest models and a toy benchmark, while 2026 preprints still find frequent false completion claims. Both agree on checking the finished work against explicit criteria.

### Gaps
- No study found that compares retry caps for full agentic web-feature work; the 3-4 figure comes mostly from smaller repair tasks.
- No study found that measures the end-to-end drop rate of planned tasks with versus without a harness like this.
- Most 2026 papers were read at abstract level; check the full text before quoting method details.
