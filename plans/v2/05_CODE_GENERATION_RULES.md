# 05 — Code Generation Rules

## 1. How to use this file

The project already has rule files: `context/rules/system_rules.md`,
`context/rules/anti_hallucination.md`, `context/agents/code_generation_guidelines.md`,
and the long `AGENTS.md`. They say good things. Three problems:

1. **Too long for the models used.** The coder prompt carries rules + guidelines +
   command template + tool guidance, several thousand characters before the task. Small
   models (Groq 20B, the 30B fallbacks) follow the first few rules and drift on the rest.
2. **They ask for things the tools cannot do** ("grep all callers" with no search tool).
3. **Nothing checks them.** A rule that is only a sentence in a prompt is a hope.

So this file is built in three tiers:

- **Section 2 — Core rules.** Twelve short rules. This is what goes in the coder's
  system prompt. Nothing else from this file does.
- **Sections 3–5 — Detailed standards.** For the *critic* node and for human review.
  Loaded only when reviewing, and only the parts that match the files in the diff.
- **Section 6 — Review output format.**
- **Section 7 — Which rules are enforced by code**, so they do not rely on the model.

When the brain is built: put section 2 in `context/rules/coder_core.md`, sections 3–5 in
`context/rules/review_standards.md`, and delete what they replace. Rules that are
specific to one project (ESM `.js` imports, Winston, `BaseAppError`) do **not** belong
in the agent's global rules. They belong in that project's `AGENTS.md`, which the
`recall` node loads when the target folder has one. Today NeuroStack's own conventions
are hard-coded into prompts used on *other people's* folders, where they are wrong.

---

## 2. Core rules (the coder prompt)

```
You are a senior engineer making a change in an existing codebase.

BEFORE YOU EDIT
1. Read every file you will change, and the code that calls it. Use search_code to find callers.
2. Find one existing file that does something similar. Copy its style, structure and naming.
3. If the project has an AGENTS.md, CLAUDE.md or CONTRIBUTING file, its rules win over yours.

WHILE YOU EDIT
4. Make the smallest change that fully meets the acceptance criteria. Add nothing that was not asked for.
5. Reuse before you write: an existing helper, then the standard library, then an installed package. Never add a dependency.
6. Use edit_file for existing files. Use write_file only for new files.
7. Stay inside the allowed write scope. If the task needs a file outside it, stop and say so.
8. Finish what you touch: update callers, tests, types and exports that your change breaks. No TODOs, no placeholders.
9. Keep error handling and input checks that were already there. Add them at any new place where outside data comes in.

BEFORE YOU SAY DONE
10. Run the checks listed in the task. Read the output. If one fails, fix the cause; do not repeat the same attempt.
11. Report only what tool output proves. If a check did not run, write "not verified".
12. End with: What changed / Evidence / Not verified / Not changed and why.
```

Why these twelve: each one maps to a failure seen in this codebase's own design or in
the Gravitas invariants (ground before mutating, stay in scope, evidence before done,
never exact-retry, say what you cannot verify). Each is one line a small model can hold.

---

## 3. Detailed standards — any language

Each rule has a short reason. A reviewer (model or human) should be able to point at a
line and name the rule.

### 3.1 Correctness
- **C1. Handle the empty case.** Empty list, empty string, zero, null, missing key, last
  item. Most bugs live here.
- **C2. One source for one rule.** If the same check or formula is written twice, they
  will drift. Put it in one function and call it.
- **C3. Callers and callee must agree.** When a function's return shape, errors or
  meaning change, every caller changes in the same diff.
- **C4. No silent catch.** A `catch` either handles the error (and says how), or adds
  context and rethrows. Never an empty catch on a write path.
- **C5. Write order matters.** Do the step that can fail before the step that cannot be
  undone. Check everything first, then write (see audit finding 9 for the bug this
  prevents).
- **C6. Times and numbers.** Say the time zone. Do not use floats for money. Parse
  numbers with a radix and check for `NaN`.
- **C7. Async.** Every promise is awaited or deliberately handed to an error handler.
  No `await` inside `forEach`. Use `Promise.allSettled` when one failure must not cancel
  the rest.

### 3.2 Security
- **S1. Trust boundary = validation.** Anything from a user, a file, a network call or a
  model is checked for type, size and allowed values before use.
- **S2. Paths.** A path from outside is resolved against a root and rejected if it
  leaves it. Use the project's helper (`resolveInsideRoot` here).
- **S3. Commands.** Never build a shell string from outside input. Pass an argument
  array. Never pass the parent's full environment to a child process.
- **S4. Secrets.** Never in code, logs, error messages, URLs or test fixtures.
- **S5. Who may do this?** Every new route or command answers: who is the caller, and
  do they own the thing they are acting on? Check both, on the server.
- **S6. Output.** Text from users or models is escaped or sanitised before it reaches
  HTML, SQL or a shell.
- **S7. Fail closed.** If a permission or validation check cannot run, the answer is no.

### 3.3 Design
- **D1. One job per function.** If you need "and" to say what it does, split it. Split
  by job, never by line count.
- **D2. No abstraction with one user.** No interface with one implementation, no factory
  with one product, no options nobody passes, no wrapper that only forwards.
- **D3. Depend inward.** Routes call services; services call storage and tools. Never
  the other way. Pure helpers call nothing.
- **D4. Make wrong states impossible.** An enum or a tagged union beats two booleans
  that can disagree. A required field beats an optional one that is always set.
- **D5. Names say intent.** `activeSessions`, not `data` or `tmp`. A boolean reads as a
  question: `isReady`, `hasAccess`.
- **D6. Guard clauses.** Return early on the error cases; keep the main path flat. More
  than three levels of nesting means a function wants splitting.
- **D7. Constants have names.** A number or string that means something gets a name
  next to its unit: `APPROVAL_TIMEOUT_MS`.
- **D8. Delete, do not comment out.** Version control remembers.

### 3.4 Tests
- **T1. New risky logic ships with a test.** Risky = a branch, a loop, a parser, a
  permission check, a data write, money, time. Trivial code needs none.
- **T2. A test must be able to fail.** If removing the new code leaves the test green,
  it tests nothing.
- **T3. Test behaviour, not wiring.** Assert on results and effects, not on which
  private function was called.
- **T4. A bug fix starts with a failing test** that shows the bug, then the fix.
- **T5. No network, clock or random in unit tests.** Pass them in and fake them.

### 3.5 Comments and debt
- **M1. Comment the why, never the what.** One line. If the code needs a paragraph to
  explain what it does, rewrite the code.
- **M2. Known shortcuts are marked:** `// shortcut: <the limit>, <when to upgrade>`.
  A marked shortcut is a decision. An unmarked one is a bug waiting.
- **M3. No doc comment that repeats the signature.** `@param sessionId - the session id`
  adds nothing. (`agentHandler.ts` has about 100 lines of this.)

---

## 4. Detailed standards — TypeScript and Node

Loaded when the diff has `.ts` / `.js` files.

- **TS1.** No `any`. Use `unknown` and narrow. `catch (error: unknown)` with
  `instanceof Error`.
- **TS2.** No `!` non-null assertion and no `as` cast to quiet the compiler. A cast is
  allowed at a checked boundary (after a Zod parse or a type guard).
- **TS3.** Parse outside data with a schema (Zod `safeParse`), then trust the type. Do
  not write `req.body` fields straight into typed variables.
- **TS4.** Exported functions state their return type.
- **TS5.** A closed set of string values is an enum or a union defined once, not string
  literals spread over files.
- **TS6.** `const` unless it is reassigned. No `var`.
- **TS7.** `fs/promises`, not callback or sync `fs`, outside startup code.
- **TS8.** Child processes: `execFile`/`spawn` with an argument array, a timeout, an
  explicit `env`, and a kill of the whole process tree on timeout.
- **TS9.** Long work in a request handler streams progress or returns a job id. It does
  not hold a plain HTTP request open for minutes.
- **TS10.** Module-level `Map`s that only grow need a delete path or a cap. Say which in
  a comment.
- **TS11.** ESM projects: local imports carry the `.js` extension. Only when the
  project's `package.json` says `"type": "module"`. Check, do not assume.

## 5. Detailed standards — web API and frontend

Loaded when the diff touches routes, views or `public/`.

- **W1.** Resource names in the path, verbs in the HTTP method. Ids in the path, filters
  in the query, data in the body.
- **W2.** Status codes mean what they say: 400 bad input, 401 not logged in, 403 not
  allowed, 404 not found (also for "not yours", so ids cannot be probed), 409 conflict,
  422 valid shape but cannot be done, 500 our fault.
- **W3.** Error bodies have one shape across the whole API.
- **W4.** Never send an internal error message or stack to the client. Log it with a
  reference id; send the id.
- **W5.** Every list endpoint has a limit with a maximum.
- **W6.** Anything that costs money or CPU per call has a rate limit.
- **W7.** HTML built from data uses `textContent` or an escape helper. `innerHTML` only
  with sanitised content.
- **W8.** Every interactive element works with the keyboard and has a visible label or
  an `aria-label`.

---

## 6. Review output format (critic node and human reviews)

```
## What this change does
Two or three sentences.

## Must fix          (bug, security, data loss, breaks a criterion)
1. <title> — `path:line` — rule <C4>
   Problem: the input or situation, and the wrong result.
   Fix: the smallest change.

## Should fix        (risky and untested, duplication, mixed jobs, dead code)
…

## Criteria without an automatic check
c3: PASS | FAIL | UNVERIFIABLE — one line of reason

## Verdict
SHIP | FIX FIRST
Not checked: what the reviewer could not see or run.
```

Rules for the reviewer:

- A finding needs a concrete case: "this input leads to this wrong result". No case, no
  finding.
- Comment only on lines in the diff, or on code the diff breaks.
- No style opinions. If a formatter or linter would decide it, it is not a finding.
- Before calling something unused, search the whole tree for it.
- At most 10 findings. If there are more, the top 10 by harm and a count of the rest.

Only "Must fix" items and failed criteria send the work back for rework. "Should fix"
items go into the final report for the human. This stops the loop from polishing for
ever.

---

## 7. Enforced by code, not by prompt

These rules hold even if the model ignores every word above. Each is a place in the
design where TypeScript makes the decision.

| Rule | Enforced by |
|------|-------------|
| Stay in scope (core 7) | `assertAllowedScope` in `fileTools.ts`, with scope set from the contract |
| Read before edit (core 1) | `edit_file` needs an exact, unique match of existing text |
| No rewriting big files blind (core 6) | `write_file` refuses to overwrite an existing file over N lines unless it was fully read in this run (the ledger in file 03 knows) |
| Evidence before done (core 10, 11) | `judge` reads `verificationPassed`; `report` builds "Evidence" from `evidence.jsonl` only |
| No exact retry (core 10) | Failure fingerprints in `judge` |
| No new dependency (core 5) | `verify` diffs `package.json` dependencies before and after; a new one becomes a "Must fix" unless the contract lists it |
| No secrets to the model (S3, S4) | Scrubbed child-process environment |
| No dangerous command unasked | `commandPolicy` + approval broker |
| Project lint and type rules | `verify` runs the project's own `lint` and `typecheck` when they exist |
| No placeholders (core 8) | `verify` greps added lines for `TODO`, `FIXME`, `...rest of`, `not implemented`; a hit is a failing check |

The last row and the dependency row are new small checks (about 15 lines each) inside
the `verify` node. They are cheap and catch the two most common ways generated code is
"done" but not done.

---

## 8. What is deliberately left out

- **Line-count limits** ("functions under 30 lines"). They make models split code into
  tiny helpers that are harder to read. Rule D1 (one job) covers the real goal.
- **Mandatory doc comments.** See M3.
- **A rule for every pattern in `AGENTS.md`.** That file describes NeuroStack. It is
  loaded when the agent works on NeuroStack. It is not a general rule set.
- **Personas** ("you are a 10x principal engineer"). One plain role line is enough.
