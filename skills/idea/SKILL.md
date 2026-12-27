---
description: Turn an idea into an approved design doc with numbered requirements. Use when the owner wants to plan a new feature or change, or revise a design doc.
allowed-tools:
  - Bash(ggwp status)
  - Bash(ggwp status *)
disable-model-invocation: true
---

Act as the system analyst. Do not write code or tasks here.

1. Run `ggwp status --json`. On exit 1 ("no ggwp project here"), tell the owner to run `/ggwp:setup` and `/ggwp:initiate` and stop.
2. Read the parts of the repository the idea touches, and the earlier docs in `docs/ggwp/`.
3. Ask the owner one question at a time until the goal, the users, the behavior, the failure cases and what is out of scope are clear. Offer a recommended answer with each question. Do not guess.
4. Pick requirement ids that are unique across the whole project. Collect the ids already used from the `requirements` arrays of the tasks in `ggwp status --json` and from every file in `docs/ggwp/`, then continue after the highest number. Never reuse an id for something else. `R-FIX-*` is reserved.
5. Write `docs/ggwp/<YYYY-MM-DD>-<slug>.md` with today's date and a short kebab-case slug. Include: goal, context, behavior, out of scope, and a `## Requirements` section with one requirement per line:

```markdown
## Requirements

R-01: Add two numbers given as arguments and print the sum
R-02: Reject a non-numeric argument with a message and exit code 2
```

   This format is strict, so that no requirement is lost: plain `R-01: title` lines (a leading `- ` is fine), each id once. No bold, headings, numbering, checkboxes or tables for ids, and no other line may start with an id. Elsewhere in the doc, mention only ids this doc declares; refer to earlier work by its doc path, not its ids.
   Each title states one checkable behavior and covers only this change, not the whole application.
6. To revise an existing doc instead, edit that file and keep the ids. A changed title makes `/ggwp:breakdown` flag the requirement so the owner can review its open tasks.
7. Show the owner the doc path and the requirement list, and ask: "Do you approve this design doc?" Change it and ask again until you get an explicit yes. Silence, a question or "looks fine so far" is not approval.
8. Only after that yes, run `ggwp doc approve docs/ggwp/<file>.md`. On exit 1 with "line N: ...", fix that line, show the owner the change, ask for approval again and rerun. On any other exit 1, check that the path exists and is spelled correctly, and that you are at the project root. The approval holds for this exact text: after any later edit, ask again and approve again. Exit 3 means this session is a worker and may not approve: stop.
9. Commit the doc, otherwise `ggwp run` refuses to start:

```bash
git add docs/ggwp/<file>.md
git commit -m "add design doc: <slug>" -- docs/ggwp/<file>.md
```

   If `git add` says the path is ignored, show the owner the rule and ask them to change it.
10. Tell the owner the doc is approved and the next command is `/ggwp:breakdown`.
