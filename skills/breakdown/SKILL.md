---
description: Split an approved design doc into ggwp tasks with dependencies and import them. Use after /ggwp:idea, or after revising an approved doc.
allowed-tools:
  - Bash(ggwp status)
  - Bash(ggwp status *)
disable-model-invocation: true
---

Turn one approved design doc into tasks. Do not write code.

1. Pick the doc: the one the owner names, else ask which file in `docs/ggwp/`. Run `ggwp status --json` to see existing tasks. Read the doc and the code it touches.
2. Cut the tasks:
   - One task is one worker session and one reviewable diff. Split anything bigger.
   - Vertical slices: each task delivers working, tested behavior. Do not split by layer (schema, then API, then UI).
   - `description` and `acceptance` must stand alone: the worker sees only the task, not this conversation. Acceptance states observable results.
   - Every requirement needs at least one task.
3. Set `paths` to globs for what the task will touch. Tasks whose paths overlap never run in parallel. Overlap is judged on the text before the first `*` or `?`, so start with a directory (`src/cart/**`); `**/x` or an empty list overlaps everything.
4. Set `depends_on` to keys in this file, keys imported earlier from the same doc, or existing task ids such as `T-01`. If a skeleton task from `/ggwp:initiate` is not `done`, every task must depend on its id.
5. Set `acceptance_tests: true` for risky behavior (money, auth, data loss or migration, security): tests are then written first and the developer may not change them.
6. Write `.ggwp/tmp/<slug>.json` (ignored by git). All fields are shown. `key` is unique in the file and must not look like `T-01`.

```json
{
  "doc": "docs/ggwp/2026-01-15-adder.md",
  "requirements": [
    { "id": "R-01", "title": "Add two numbers given as arguments and print the sum" },
    { "id": "R-02", "title": "Reject a non-numeric argument with a message and exit code 2" }
  ],
  "tasks": [
    { "key": "add", "title": "add command prints the sum", "description": "Add bin/add.js taking two number arguments.",
      "acceptance": "`node bin/add.js 2 3` prints 5 and exits 0; a test covers it.",
      "requirements": ["R-01"], "depends_on": [], "paths": ["bin/**", "test/**"], "acceptance_tests": false },
    { "key": "validate", "title": "reject non-numeric input", "description": "Validate both arguments in bin/add.js.",
      "acceptance": "`node bin/add.js a 3` prints an error to stderr and exits 2.",
      "requirements": ["R-02"], "depends_on": ["add"], "paths": ["bin/**", "test/**"], "acceptance_tests": false }
  ]
}
```

7. Copy each requirement `id` and title exactly from the doc. Show the owner the task list and adjust it if they ask.
8. Run `ggwp import .ggwp/tmp/<slug>.json`. It prints the new task ids. It writes nothing on exit 1; fix what the message names and retry:
   - "is not approved": get the owner's explicit yes, then `ggwp doc approve <path>`. Never approve on your own.
   - "doc changed since approval; approve it again": show the owner what changed in the doc and get an explicit yes, then `ggwp doc approve <path>`.
   - "line N: ..." or "lists no requirements": the doc breaks the `R-01: title` format. Fix that line with the owner and ask them to approve the doc again.
   - "R is in the doc but not in the plan" or "R is not in the doc": the file must list exactly the doc's `R-01: title` lines. Correct the file. If the doc is wrong, change it with the owner and ask them to approve it again.
   - "requirement R has no task": add a task. After a drop, give the replacement a new `key`.
   - "already exists under": the id belongs to another doc; renumber in this doc, then ask the owner to approve it again.
   - "unknown dependency", "depends on dropped task", "dependency cycle", "unknown requirement", or a field message: correct the file.
9. Re-running is safe: tasks whose `key` was imported from this doc are skipped, not updated. A changed requirement title is flagged and its open tasks wait; tell the owner to settle it with `/ggwp:decide`.
10. Run `ggwp status`, report the tasks and coverage, and tell the owner the next command is `/ggwp:run`.
