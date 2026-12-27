# How an agentic-AI SDLC differs from the traditional human SDLC

Research date: 27 December 2026. Unless marked "secondary" or "abstract only", the original document was opened (full text or the relevant sections).

Evidence grades used below:
- **A** = controlled experiment or benchmark comparison, or primary product code/docs describing the product's own behaviour
- **B** = large observational or survey study (association, not cause)
- **C** = vendor telemetry, vendor engineering experience, small case study
- **D** = method proposal or opinion, no outcome data

## Phase by phase: what changes, what stays, and why

### Takeaway
The phases survive; what changes is their size, who does the work, and where the human stands. Agents make drafting and coding cheap, so effort moves to stating intent, cutting work into independently verifiable units, and verifying results. The step most often left open is finishing: review, integration and closure.

### Cited Findings

| Phase | Traditional | What changes with agents | What stays | Evidence |
|---|---|---|---|---|
| Requirements | Analyst writes specs, stakeholders review | AI asks the questions and drafts; human answers and approves ([AWS paper](https://prod.d13rzhkk8cj2z0.amplifyapp.com/aidlc.pdf), [arXiv 2604.26275 Table 1](https://arxiv.org/abs/2604.26275)) | User stories and acceptance criteria. AWS keeps stories explicitly as "well-defined contracts" between human and AI ([AWS paper, principle 6](https://prod.d13rzhkk8cj2z0.amplifyapp.com/aidlc.pdf)) | D for the method; B/C for benefit: practitioners report more reliable agents but higher planning and review cost ([arXiv 2608.25202, abstract](https://arxiv.org/abs/2608.25202)) |
| Design | Architect produces diagrams and ADRs | Agents propose and critique, human selects ([arXiv 2604.26275 Table 1](https://arxiv.org/abs/2604.26275)); design becomes persisted context the agent reads later ([AWS paper](https://prod.d13rzhkk8cj2z0.amplifyapp.com/aidlc.pdf)) | ADRs, NFRs, explicit boundaries and contracts ([AI-DLC v2.12.0 stages](https://github.com/awslabs/aidlc-workflows/blob/v2.12.0/docs/guide/04-phases-and-stages.md)) | D. Rationale supported by C: parallel agents make conflicting implicit choices ([Cognition, 22 Apr 2026](https://cognition.ai/blog/multi-agents-working)) |
| Breakdown | Epics, stories, story points, 2-week sprints | Units plus a dependency DAG; agent-sized tasks of minutes to hours ([arXiv 2604.26275 §4](https://arxiv.org/abs/2604.26275), [units-generation](https://github.com/awslabs/aidlc-workflows/blob/v2.12.0/core/aidlc-common/stages/inception/units-generation.md)) | Small batches, INVEST-style independence, WIP limits ([DORA small batches](https://dora.dev/capabilities/working-in-small-batches/), [DORA WIP limits](https://dora.dev/capabilities/wip-limits/)) | B for small batches with AI ([DORA 2025 pp. 58-59](https://services.google.com/fh/files/misc/2025_state_of_ai_assisted_software_development.pdf)); D for the DAG format |
| Build | Engineers write code | Agents execute an approved plan in isolated worktrees ([swarm protocol](https://github.com/awslabs/aidlc-workflows/blob/v2.12.0/core/aidlc-common/protocols/stage-protocol-swarm.md)) | Frequent commits and easy rollback, which matter more ([DORA 2025 pp. 56-57](https://services.google.com/fh/files/misc/2025_state_of_ai_assisted_software_development.pdf)) | A: parallel subagents add about 1-5 points of hidden tests passed at up to 3.8x cost ([arXiv 2611.33893](https://arxiv.org/abs/2611.33893)) |
| Test | QA writes and runs tests | Agents generate and run tests; bounded repair loops send failures back to coding ([loop-back protocol, max 3 per intent](https://github.com/awslabs/aidlc-workflows/blob/v2.12.0/core/aidlc-common/protocols/stage-protocol-loopback.md)) | Executable pass/fail evidence. Agents may not lower thresholds to pass ([code-generation rules](https://github.com/awslabs/aidlc-workflows/blob/v2.12.0/core/aidlc-common/stages/construction/code-generation.md)) | C: agents marking features done too early is a documented failure ([Anthropic](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents)) |
| Review | Peer PR review | Separate-context AI reviewer first, then human by risk; review capacity becomes the limit ([arXiv 2604.26275 §7.5](https://arxiv.org/abs/2604.26275)) | Independent review and human accountability | B: PRs reviewed only by bots merged 45.20% vs 68.37% for human-only ([arXiv 2604.03196, abstract](https://arxiv.org/abs/2604.03196)); C: review time rises steeply ([Faros](https://pages.faros.ai/hubfs/AI_Engineering_Report_2026_The_Acceleration_Whiplash_Faros.pdf)) |
| Release | Manual or pipeline promotion | Agents package and run gates; human approves production ([arXiv 2604.26275 Table 1](https://arxiv.org/abs/2604.26275)) | CI/CD, staged rollout, rollback, human approval | B: AI adoption is still associated with more delivery instability ([DORA 2025 p. 41](https://services.google.com/fh/files/misc/2025_state_of_ai_assisted_software_development.pdf)) |
| Maintenance | On-call, tickets, hotfixes | Agents triage and propose patches; specs and memory files must be kept in step with code | Regression tests, incident response, refactoring | B/C: spec decay is reported by practitioners, and checks can show that code and spec disagree but not which is wrong ([arXiv 2608.25202](https://arxiv.org/pdf/2608.25202)) |

**Evidence directly on tasks left pending or forgotten**
- Faros (vendor telemetry, 22,000 developers, 4,000 teams): moving from low to high AI adoption coincided with **26% more in-progress tasks with no PR or activity for 7+ days**, 13.8% more work restarts, and 81.8% more time in wait states. Its own summary: "easy to begin and hard to finish". Grade C. — [Faros 2026, pp. 8-9, 16-18](https://pages.faros.ai/hubfs/AI_Engineering_Report_2026_The_Acceleration_Whiplash_Faros.pdf)
- Among 600 unmerged agent PRs coded by hand, **reviewer abandonment was the largest pattern: 228 PRs (38%)**, closed with no meaningful human interaction. Grade B. — [arXiv 2601.15195 (MSR 2026)](https://arxiv.org/pdf/2601.15195)
- In a gated spec-driven Claude Code workflow, 581 tasks were planned across nine features and 288 were checked as done; five features finished, two were interrupted, two were still running. The weak point was "the orchestrator, which runs and judges its own checks". Interrupted work did resume from checkboxes and logs. Grade C: the authors studied their own workflow, with no control group. The 288/581 ratio is not an abandonment rate, because two features were still in execution. — [arXiv 2611.05094 (3 Nov 2026)](https://arxiv.org/pdf/2611.05094)
- Anthropic saw later agent sessions "look around, see that progress had been made, and declare the job done". Its fix: a structured JSON feature list, one feature per session, a progress file, and marking an item passing only after testing. Grade C. — [Anthropic, long-running agents](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents)
- AI-DLC v2 handles this with a deterministic engine, not the model's memory. State lives on disk with six values: not started, in progress, awaiting approval, revising, completed, skipped. `--status` says who is blocking. Grade A for "the product documents this"; no outcome data. — [State and audit guide](https://github.com/awslabs/aidlc-workflows/blob/v2.12.0/docs/guide/10-state-and-audit.md)
- On Claude Code, its Stop hook checks for the next step when a turn ends. It blocks stopping on ordinary pending work and allows stopping when finished or waiting for a human. — [Hooks reference](https://github.com/awslabs/aidlc-workflows/blob/v2.12.0/docs/reference/06-hooks-and-tools.md)
- Phase-boundary gates check automatically for missing links and orphaned artifacts. — [Phases and stages](https://github.com/awslabs/aidlc-workflows/blob/v2.12.0/docs/guide/04-phases-and-stages.md)

### Inferences
- The user's pain fits the evidence: agent workflows lower the cost of starting, not of closing. A kanban board that only displays state will probably not fix it. The harness needs something that acts on open tasks: a scheduler outside the model, a named blocker per card, and an age alarm.
- "Pending" should be split into at least: blocked by dependency, ready but not dispatched, waiting for the human, agent stalled, and deliberately dropped. AI-DLC's six states cover part of this; "ready", "stalled" and "dropped with a reason" are additions proposed here, not taken from a source.
- "Done" should be set by a check the working agent does not control (test exit code, merged commit), since self-marking is a documented failure.
- The human gate is itself a queue. For a solo developer, the WIP limit should be set by how many results one person can review, not by how many agents can run.

### Gaps
- No controlled study was found that measures task abandonment in an agentic kanban, or tests which mechanism (hook, scheduler, WIP limit) reduces it.
- Release and maintenance have the thinnest evidence. Most agentic studies stop at the PR.
- Most data comes from companies or open-source projects. Nothing found measures solo developers specifically.

## What do AWS AI-DLC, arXiv 2604.26275 and other proposals define as phases, artifacts, human gates and unit of work?

### Takeaway
All of them keep a phased lifecycle with human approval points and shrink the unit of work to hours or days. They are mostly proposals without outcome data. The current AI-DLC (v2.12.0) differs a lot from the 2025 paper: more stages, optional ceremony, serial by default.

### Cited Findings

| | AWS AI-DLC paper (2025) | awslabs/aidlc-workflows v2.12.0 (9 Dec 2026) | arXiv 2604.26275 (29 Apr 2026) | SASE, arXiv 2509.06216 (Sep 2025) |
|---|---|---|---|---|
| Phases | 3: Inception, Construction, Operations | 5 phases, 33 stages: Initialization, Ideation, Inception, Construction, Operation | 6, same names as the classic SDLC | No phase model in the abstract; splits "SE for Humans" and "SE for Agents" |
| Unit of work | Intent → Unit (like an epic) → Bolt (hours or days) | Intent → Unit of Work in a DAG; Bolt = delivery slice of one or more Units | Tasks an agent finishes in minutes to hours | Not stated in the abstract |
| Artifacts | PRFAQ, stories, NFRs, risks, domain design, logical design, ADRs, deployment units | Same family plus dependency DAG, traceability JSON, test results, state file, audit trail | Intent spec, plan, generated test suites | Merge-Readiness Packs, Consultation Request Packs |
| Human gates | Validation at every step ("loss function") | Approval gate per stage run or per Unit, plus plan approval | Intent, review, production approval | Agents can call the human when unsure |
| Source type | D, method paper | A for what the tool does; no outcome data | D, single-author preprint "under review", synthesis only | D, vision paper (abstract only read) |

Sources: [AWS paper](https://prod.d13rzhkk8cj2z0.amplifyapp.com/aidlc.pdf); [repo README at v2.12.0](https://github.com/awslabs/aidlc-workflows/blob/v2.12.0/README.md); [arXiv 2604.26275](https://arxiv.org/abs/2604.26275); [arXiv 2509.06216](https://arxiv.org/abs/2509.06216).

**AWS AI-DLC paper** (Raja SP; undated, PDF metadata 23-24 July 2025; [blog post 31 July 2025](https://aws.amazon.com/blogs/devops/ai-driven-development-life-cycle/))
- Supports the user's belief directly: first principle is "Reimagine rather than retrofit"; it wants "automobiles and not the faster horse chariots". — [AWS paper](https://prod.d13rzhkk8cj2z0.amplifyapp.com/aidlc.pdf)
- It also says AI-DLC "does not deviate much from the existing Agile methods", and that current AI is not yet reliable at turning high-level intent into code without oversight. — [AWS paper, §II.4 and §VI](https://prod.d13rzhkk8cj2z0.amplifyapp.com/aidlc.pdf)
- Scope warning: it targets complex systems, "typically involving multiple teams" in large or regulated organisations. Its rituals (Mob Elaboration, Mob Construction) assume several people in one room. — [AWS paper, §II.5 and §III.2](https://prod.d13rzhkk8cj2z0.amplifyapp.com/aidlc.pdf)

**awslabs/aidlc-workflows, current version**
- Latest stable is v2.12.0, published 9 Dec 2026; daily v2.12.1 previews ran through 27 Dec 2026. MIT-0 licence, about 7,500 GitHub stars. — [Releases](https://github.com/awslabs/aidlc-workflows/releases)
- Ships 14 agents (11 domain, 2 reviewers, 1 composer) and 11 workflow profiles, on Claude Code, Kiro, Codex CLI, Cursor, opencode and Copilot. — [README](https://github.com/awslabs/aidlc-workflows/blob/v2.12.0/README.md)
- Process scales to the task. Stages after setup: Feature 30, MVP 20, Classic 15, Express 7, Bugfix 6, Proof of concept 5. — [Workflow profiles](https://github.com/awslabs/aidlc-workflows/blob/v2.12.0/docs/guide/workflow-profiles.md)
- **Serial is the default** for new solo work: one Unit goes through design and code, is checkpointed, then the next starts. Parallel batches must be chosen explicitly, and only dependency-ready Units run together. — [Phases and stages](https://github.com/awslabs/aidlc-workflows/blob/v2.12.0/docs/guide/04-phases-and-stages.md)
- With the walking-skeleton option on, the first Unit must be a thin end-to-end slice, verified by a real check and approved by the human before later Units start. — [Same guide](https://github.com/awslabs/aidlc-workflows/blob/v2.12.0/docs/guide/04-phases-and-stages.md)
- It keeps roles broad on purpose: many narrow specialists "recreates waterfall handoff chains", and "every agent boundary is a potential information loss point". — [Agents guide](https://github.com/awslabs/aidlc-workflows/blob/v2.12.0/docs/guide/06-agents.md)
- The engine does **not** read the human-facing `bolt-plan.md` for ordering. Runtime order comes from the dependency file. — [Delivery planning stage](https://github.com/awslabs/aidlc-workflows/blob/v2.12.0/core/aidlc-common/stages/inception/delivery-planning.md)
- Choosing "Continue automatically" waives routine checkpoints but keeps plan approval (unless switched off), skeleton approval and every failure. — [Phases and stages](https://github.com/awslabs/aidlc-workflows/blob/v2.12.0/docs/guide/04-phases-and-stages.md)

**arXiv 2604.26275** (Happy Bhati, Northeastern University, v1)
- Names three structural differences: the unit of work shrinks, the developer moves from producing to orchestrating and reviewing, and metrics such as accept rate and escalation quality are added to cycle time and defect rate. — [arXiv 2604.26275 §4](https://arxiv.org/abs/2604.26275)
- Calls governance and safety the least mature layer, and human review the rate-limiting resource. — [arXiv 2604.26275 §3, §7.5](https://arxiv.org/abs/2604.26275)
- Quality note: it reports no new data. The phase table builds on industry frameworks (Codebridge, EPAM, a Microsoft blog), so it should not be cited as proof that an agentic SDLC works better.

### Inferences
- The most transferable parts of AI-DLC for a solo harness are the mechanics (state file, dependency DAG, plan approval, profiles by task size), not the mob rituals.
- One source of truth matters: AI-DLC's split between a readable plan and the machine-read DAG suggests the kanban should be a view of the DAG, not a second list that can drift.

### Gaps
- No independent outcome evaluation of AI-DLC was found. AWS's speed claims are vendor claims.
- The full "AI-DLC Workflows 2.0 Specification" PDF in the repo was not opened; the shipped guides and stage files were used.
- GitHub Spec Kit and Kiro were covered only through critiques, not their own docs.

## What does DORA 2025 say about throughput, instability, small batches and review as a bottleneck, and how does that differ from vendor telemetry?

### Takeaway
DORA 2025 associates AI adoption with higher throughput and higher instability, and finds small batches improve AI's effect on product performance. It does **not** measure review as a bottleneck; that evidence comes from vendor telemetry (Faros), which is steeper and disagrees with DORA on whether strong foundations protect teams.

### Cited Findings

**DORA 2025 (primary; v2025.2, survey of nearly 5,000 people plus 100+ hours of qualitative data). Grade B**
- Higher AI adoption goes with higher throughput and higher instability. Throughput reversed from 2024, when each 25% rise in adoption was linked to an estimated 1.5% drop in throughput and 7.2% rise in instability. — [DORA 2025 pp. 4, 35, 38](https://services.google.com/fh/files/misc/2025_state_of_ai_assisted_software_development.pdf)
- It tested the "ship fast, fix fast" argument and found no evidence that AI weakens the harm of instability, which still hurts product performance and burnout. — [DORA 2025 p. 41](https://services.google.com/fh/files/misc/2025_state_of_ai_assisted_software_development.pdf)
- Working in small batches amplifies AI's effect on product performance and turns its effect on friction beneficial, while slightly reducing the gain in individual effectiveness. — [DORA 2025 pp. 58-59](https://services.google.com/fh/files/misc/2025_state_of_ai_assisted_software_development.pdf)
- Frequent commits amplify AI's benefit to individual effectiveness; frequent use of rollback amplifies its benefit to team performance. — [DORA 2025 pp. 56-57](https://services.google.com/fh/files/misc/2025_state_of_ai_assisted_software_development.pdf)
- On review, DORA only offers a **hypothesis** that instability is partly due to larger batches being harder to review (p. 57), and uses review as an example of a bottleneck that more code would worsen (p. 76). — [DORA 2025](https://services.google.com/fh/files/misc/2025_state_of_ai_assisted_software_development.pdf)
- Friction does not vanish but "shifts from manual grind to deciding and verifying". — [DORA 2025 p. 40](https://services.google.com/fh/files/misc/2025_state_of_ai_assisted_software_development.pdf)
- DORA states these are comparisons from observational survey data, not proven causal effects. — [DORA 2025 pp. 48, 123](https://services.google.com/fh/files/misc/2025_state_of_ai_assisted_software_development.pdf)

**DORA after the 2025 report**
- 10 March 2026 article based on 1,110 open-ended comments from Google engineers: time saved in creation is often re-spent on auditing. It recommends AI feedback to the author before review, review agents, small batches, and asking whether asynchronous human review is still the best gate. — [DORA, Balancing AI tensions](https://dora.dev/insights/balancing-ai-tensions/)
- The dora.dev capability page calls small batches "a critical countermeasure" to AI-related instability. This is advice; the 2025 report's measured moderation effects are on product performance, friction and individual effectiveness, not on instability. — [DORA small batches](https://dora.dev/capabilities/working-in-small-batches/)
- The 2026 DORA publication is a return-on-investment framework, last updated 22 April 2026, not a new survey. — [DORA ROI report](https://dora.dev/ai/roi/report/)
- DORA reportedly paused its annual survey, so there is no 2026 State of AI-assisted Software Development report (secondary, from a vendor; DORA's own post was not seen). — [Waydev, 4 Sep 2026](https://waydev.co/dora-pauses-the-annual-survey/)

**Faros AI 2026 (vendor telemetry, March 2026 analysis). Grade C**
- Low- to high-adoption periods, same companies: median time in PR review +441.5%, median time to first review +156.6%, PRs merged with no review +31.3%, average PR size +51.3%, bugs per developer +54%, incidents per PR +242.7%, task throughput per developer +33.7%. — [Faros 2026](https://pages.faros.ai/hubfs/AI_Engineering_Report_2026_The_Acceleration_Whiplash_Faros.pdf)
- Faros explicitly contradicts DORA: teams with strong pre-AI practices showed the same deterioration. — [Faros 2026 pp. 5-6](https://pages.faros.ai/hubfs/AI_Engineering_Report_2026_The_Acceleration_Whiplash_Faros.pdf)
- Limits stated by Faros: correlation; its 2025 and 2026 datasets are not a panel; deployment and lead-time figures come from about 10% of the data; code-churn cause is ambiguous. Under 1% of PRs were opened by autonomous agents, so this is mostly **AI-assisted human work, not agentic delivery**. — [Faros 2026 pp. 3-6, 12, 19](https://pages.faros.ai/hubfs/AI_Engineering_Report_2026_The_Acceleration_Whiplash_Faros.pdf)
- Faros sells the kind of platform it recommends, a commercial interest to disclose when quoting it.

### Inferences
- Safe wording: "DORA links AI adoption to more throughput and more instability; vendor telemetry suggests review is where work piles up." Do not write "DORA found review is the bottleneck".
- Both sources mostly describe AI-assisted people. Fully dispatched parallel agents could be better or worse, and the size of that difference is unknown.

### Gaps
- DORA 2025 shows standardised effects in charts only; exact numeric effect sizes were not extracted.
- A Faros Q3 2026 update surfaced only through a third party and was not used.

## Which human ceremonies or roles become unnecessary, and which controls matter more?

### Takeaway
Ceremonies that exist to synchronise people or forecast human effort lose their purpose. Controls that define, verify, isolate and close work matter more. The evidence does not support copying a full human org chart as one agent per job title.

### Cited Findings

**Loses value (mostly grade D: argued, not measured)**
- AWS says cycles of hours or days make many rituals "less relevant", naming daily standups and retrospectives, and questions story points and velocity. — [AWS paper, §II.1](https://prod.d13rzhkk8cj2z0.amplifyapp.com/aidlc.pdf)
- Sprints are replaced by Bolts, and specialist silos (front end, back end, DevOps, security) converge; Product Owner and developer remain. — [AWS paper, §II.7-8](https://prod.d13rzhkk8cj2z0.amplifyapp.com/aidlc.pdf)
- The ideas are kept in changed form: v2 still sizes Units S/M/L/XL, may use WSJF scoring, and replaces the retrospective with asking whether a correction should become a standing rule. — [units-generation](https://github.com/awslabs/aidlc-workflows/blob/v2.12.0/core/aidlc-common/stages/inception/units-generation.md), [delivery-planning](https://github.com/awslabs/aidlc-workflows/blob/v2.12.0/core/aidlc-common/stages/inception/delivery-planning.md), [glossary](https://github.com/awslabs/aidlc-workflows/blob/v2.12.0/docs/guide/glossary.md)

**Role-specific agents: mixed evidence, important for this design**
- Against: Anthropic (23 Jan 2026) advises splitting by context, not by type of work. In one experiment with planner, implementer, tester and reviewer agents, they "spent more tokens on coordination than on actual work". Multi-agent setups typically use 3-10x more tokens. The agent that builds a feature should also write its tests. Grade C. — [Anthropic, multi-agent systems](https://claude.com/blog/building-multi-agent-systems-when-and-how-to-use-them)
- Against: parallel subagents raised hidden tests passed by only about 1-5 percentage points at up to 3.8x the cost. Gains were larger on hard tasks, and much of that gain could be recovered by telling a single agent to check its work first. These were delegated subagents, not job-title roles. Grade A. — [arXiv 2611.33893 (25 Nov 2026)](https://arxiv.org/abs/2611.33893)
- For: on 12 Java repositories, a role-based pipeline with a reflection loop produced better structure than a single LLM on medium and complex projects. It over-engineered simple ones, and many generated classes did not compile. The baseline was a standalone LLM, **not a modern single coding agent**. Grade A for the comparison, weak for this decision. — [arXiv 2607.04212 (5 Jul 2026)](https://arxiv.org/pdf/2607.04212)
- For a separate reviewer: Cognition reports its review agent finds an average of 2 bugs per PR, about 58% severe, and works best when it does **not** share the coder's context. Grade C, vendor. — [Cognition](https://cognition.ai/blog/multi-agents-working)
- On parallel writing: Cognition says setups work when "writes stay single-threaded", and that parallel-writer swarms still see little adoption. It does run a manager that splits work among child agents. Grade C. — [Cognition](https://cognition.ai/blog/multi-agents-working)

**Matters more**
- **Small batches, frequent commits, rollback.** Grade B. — [DORA 2025 pp. 56-59](https://services.google.com/fh/files/misc/2025_state_of_ai_assisted_software_development.pdf)
- **WIP limits and visible ageing.** DORA's guidance is to cap each column and mark every day a card is worked on so stuck work is visible. General capability guidance, not AI-specific. — [DORA WIP limits](https://dora.dev/capabilities/wip-limits/)
- **Checks enforced by tooling, not by prompt.** The gated-workflow study found the orchestrator recorded undeclared changes in 11 of 247 checks but stopped work in only four, and concluded that checks and stops should run in the tooling. Grade C. — [arXiv 2611.05094](https://arxiv.org/pdf/2611.05094)
- **Concrete verification criteria.** Anthropic names "early victory", where a verifier runs one or two tests and declares success, as the main failure of verification agents. Grade C. — [Anthropic, multi-agent systems](https://claude.com/blog/building-multi-agent-systems-when-and-how-to-use-them)
- **Human review by risk.** Bot-only review is associated with a lower merge rate and higher abandonment; the authors say bots should augment humans. Grade B. — [arXiv 2604.03196, abstract](https://arxiv.org/abs/2604.03196)
- **Persisted context and traceability** linking intent, story, design and code. Grade D. — [AWS paper, §III.3](https://prod.d13rzhkk8cj2z0.amplifyapp.com/aidlc.pdf)

### Inferences

| Human practice | Suggested treatment for a solo harness |
|---|---|
| Daily standup | Replace with an automatic list: waiting for me, stalled, ready to dispatch |
| Sprint | Replace with continuous pull under a WIP limit |
| Story points, velocity | Replace with "fits one agent session and one reviewable diff" |
| Retrospective | Replace with turning repeated corrections into rules or checks |
| Definition of Done | Keep and make executable |
| Backlog grooming | Keep, more important: agents create tasks faster than one person closes them |
| PM / architect / FE / BE / QA as separate agents | Start with analyst, builder (code plus its tests), independent reviewer. Add specialists only where context really differs |

- "Role" is more useful as a set of permissions, context and checks than as a persona.

### Gaps
- No study was found that removes standups, sprints or estimation in an agentic team and measures the result.
- No clean head-to-head was found of front-end/back-end/QA role agents against one modern coding agent on the same product work.

## What are the documented counterarguments, i.e. where does the classic SDLC still hold?

### Takeaway
The best-supported counterargument is that agents increase the need for old engineering discipline. The second is that heavy spec-first agent workflows can recreate waterfall-style overhead. So "do not copy the human SDLC" holds for ceremonies and staffing, not for engineering controls.

### Cited Findings
- **Fundamentals still decide outcomes.** DORA describes AI as an amplifier and says technical practices are perhaps "more vital than ever". It also leaves open that today's practices "no longer suffice" and must evolve. Grade B. — [DORA 2025 pp. 3, 41](https://services.google.com/fh/files/misc/2025_state_of_ai_assisted_software_development.pdf)
- **Good foundations may not be enough.** Faros found no protective effect from engineering maturity. Grade C; conflicts with DORA. — [Faros 2026](https://pages.faros.ai/hubfs/AI_Engineering_Report_2026_The_Acceleration_Whiplash_Faros.pdf)
- **Spec overhead.** Birgitta Böckeler (Thoughtworks, 15 Oct 2025) saw Kiro turn a small bug into 4 user stories and 16 acceptance criteria. She wrote "I'd rather review code than all these markdown files", saw agents ignore instructions despite the templates, and compared spec-as-source to model-driven development, which never took off for business applications. Grade D: one expert's trial of late-2025 tools. — [martinfowler.com](https://martinfowler.com/articles/exploring-gen-ai/sdd-3-tools.html)
- **Practitioners use specs selectively.** Interviews with 21 practitioners, Reddit threads and 266 repositories: most skip spec-driven development for small tasks, bugs and one-off scripts, and more implementation detail makes a spec go stale sooner. Grade B/C. — [arXiv 2608.25202 v5 (16 Nov 2026)](https://arxiv.org/pdf/2608.25202)
- **Passing checks is not a working product.** One author reports 47 issues completed in five days with checks passing, yet could not sign in. Anecdote that motivates the paper's experiment. — [arXiv 2611.38898, abstract](https://arxiv.org/abs/2611.38898)
- **Smaller, mergeable changes still win.** Unmerged agent PRs tended to be larger, touch more files and fail CI. Grade B. — [arXiv 2601.15195](https://arxiv.org/abs/2601.15195)
- **Rejected does not mean the agent failed.** Only 35.7% of rejected agent PRs showed clear agent failure; 31.2% came from workflow constraints and 33.1% had no visible reason. Grade B. — [arXiv 2605.22534, abstract](https://arxiv.org/abs/2605.22534)
- **Speed gains are uncertain.** METR's early-2025 trial found tasks took 19% longer with AI (CI +2% to +39%). Its later data gave -18% (CI -38% to +9%) for returning developers and -4% (CI -15% to +9%) for new ones. METR calls the new data unreliable because of selection effects and thinks developers are likely faster now. Grade A for the first trial, weak for the second. Do not cite the 19% slowdown as current. — [METR, 24 Feb 2026](https://metr.org/blog/2026-02-24-uplift-update/)
- **The new methods admit the limit.** AWS itself keeps human validation at each critical step. — [AWS paper](https://prod.d13rzhkk8cj2z0.amplifyapp.com/aidlc.pdf)

### Inferences
- The user's belief is half right. Drop what exists because humans are slow, need syncing, or specialise. Keep what exists because software is complex and errors are costly: clear requirements, small changes, independent verification, version control, rollback, accountability.
- A single fixed pipeline would be a mistake. AI-DLC's profiles and the critics agree that a small bug should not go through full analysis and design.
- An early walking skeleton guards against "all cards done, product does not work".
- Suggested minimum lifecycle: discuss → short intent and design doc (approve) → DAG of small tasks with executable done-checks (approve) → pull under a WIP limit → build and test in an isolated worktree → independent review → human decision by risk → merge and integrated check → close or explicitly drop. This is a synthesis, not a validated method.

### Gaps
- Several papers used here are 2026 preprints, some without peer review. arXiv 2601.15195, 2605.22534 and 2604.03196 were accepted at MSR 2026.
- Open-source PR findings may not carry over to a solo developer who reviews their own agents' work.
- Long-term maintainability of agent-written code remains open; arXiv 2604.26275 lists it as an unsolved research problem.
