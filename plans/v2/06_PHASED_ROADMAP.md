# 06 — Phased Roadmap

Six phases. Each is one pull request (phase 3 may be two). Each ends in something you
can run and check. Do them in order: later phases stand on earlier ones.

For every phase:

- **Done when** is the checklist to tick before merging.
- Every phase also ends with `npm run typecheck`, `npm run lint`, `npm test` all green,
  and no new `any`, per `AGENTS.md`.
- New enums go in `src/enums/`, new types in `src/types/`, new errors extend
  `BaseAppError`.

Size guide: **S** = under a day, **M** = one to three days, **L** = about a week, for one
person using a coding agent.

---

## Phase 0 — Make it safe and correct  (S–M)

**Why first:** these are bugs in what exists. Building on them wastes the later work.
**Design:** [01_CODEBASE_AUDIT.md](01_CODEBASE_AUDIT.md) findings 1–11, 14.

| Step | Files | Finding |
|------|-------|---------|
| 0.1 Admin gate on loop, review, `@AGENT` | `loopRoutes.ts`, `reviewRoutes.ts`, `agentHandler.ts` | 1 |
| 0.2 Scrubbed env for child processes (one helper in `utils/`) | `shellTools.ts`, `verificationService.ts` | 2 |
| 0.3 Command policy: Windows, git, `/dev/null` | `commandPolicy.ts` | 3 |
| 0.4 Round cap and stall are not "complete" | `folderAgentService.ts` | 4 |
| 0.5 Checks run on Windows; junction; spawn error is not a fail | `verificationService.ts` | 5 |
| 0.6 Head + rolling tail for command output | `shellTools.ts` | 6 |
| 0.7 Explicit change status; no delete-by-empty | `changeSetService.ts`, `fileTools.ts` | 8 |
| 0.8 Conflict check before accept | `changeSetService.ts` | 9 |
| 0.9 Snapshot only the first version | `stateStore.ts` | 10 |
| 0.10 `/api/health` route | `apiRoutes.ts` | 11 |
| 0.11 Remove the model-switch-on-failover block | `chatService.ts` | 14 |
| 0.12 Untrack runtime files | `git rm --cached -r context/changesets context/sessions` | 20 |

Finding 7 (big files) is fixed in phase 1 by the new tools.

**Done when:**
- [ ] A non-admin gets 403 from `POST /api/loop` and `POST /api/review/x/accept` (tests).
- [ ] A test runs `run_command` with a fake secret in `process.env` and the child cannot
      see it.
- [ ] `classifyCommand` tests: `Remove-Item -Recurse -Force x`, `rd /s /q x`,
      `git push` are HIGH; `npm test 2>/dev/null` is NORMAL.
- [ ] A loop result with `hitRoundCap: true` saves `PAUSED` and can be resumed (test).
- [ ] On Windows, `runChecks` with `typecheck` on a small fixture returns PASS.
- [ ] A command printing 50,000 characters returns text that includes its last line.
- [ ] Staging empty content for an existing file, then accept: the file exists and is
      empty.
- [ ] Accept with a file changed on disk throws and writes nothing.
- [ ] Two writes to one file leave the true original in the snapshot.
- [ ] `GET /api/health` returns 200 without a login.

---

## Phase 1 — Give the agent real tools  (M)

**Why:** the single biggest lift in code quality. The model can find things and make
small exact edits instead of rewriting files.
**Design:** audit findings 7, 12, 13, 17; [03_MEMORY_DESIGN.md](03_MEMORY_DESIGN.md)
section 3.

| Step | What |
|------|------|
| 1.1 | `edit_file` tool: exact, unique match of `oldText`; clear errors for "not found" and "found N times"; works in staged and direct mode |
| 1.2 | `search_code` tool: regex + optional glob, `path:line: text`, max 100, skips ignored folders (reuse the list in `projectIndexer.ts`; export it) |
| 1.3 | `find_files` tool: glob → paths, max 200 |
| 1.4 | `read_file` pages itself at 250 lines with a "more" hint; adds line numbers |
| 1.5 | `list_directory` shows staged new files when a changeset is active |
| 1.6 | Ledger in `runAgentLoop` (files read, files changed, commands run); used in the compression message; loop survives a failed summary call |
| 1.7 | `charCount` includes tool-call arguments |
| 1.8 | Agent loop uses `resolveRoleChain(CODER, preferredModel)`; non-chat models leave `/api/models` |
| 1.9 | `AbortSignal` through `runAgentLoop`, model calls and `runShell` |
| 1.10 | `write_file` refuses to overwrite a large existing file that was not fully read this run |
| 1.11 | Tool guidance text rewritten to list the tools that really exist |

Use Node built-ins for search and glob (`fs.readdir` recursive plus `RegExp`; `fs.glob`
needs Node 22, so on Node 20 write the short walk). Do not add a dependency.
`// shortcut: plain file walk, switch to ripgrep if a project passes ~20k files.`

**Done when:**
- [ ] Test: read a 2,000-line file, `edit_file` one line in the middle, the other 1,999
      lines are byte-identical.
- [ ] Test: `edit_file` with text that appears twice fails and says "found 2 times".
- [ ] Test: `search_code` finds a symbol in a fixture tree and skips `node_modules`.
- [ ] Test: after compression the transcript still names every changed file.
- [ ] Test: a transcript with large `write_file` arguments triggers compression.
- [ ] Test: aborting mid-loop stops within one round and kills a running `sleep`.
- [ ] By hand: pick `openai/gpt-oss-120b` in the UI, start a folder run, the log shows
      that model was tried first.
- [ ] `npm run eval` (the existing eval tasks) completes at least as many tasks as
      before this phase. Record the before and after numbers in the PR.

---

## Phase 2 — The brain  (L)

**Why:** one pipeline with real gates instead of three with gaps.
**Design:** [02_BRAIN_DESIGN.md](02_BRAIN_DESIGN.md), all sections.

Build in this order so there is something running after each step:

| Step | What |
|------|------|
| 2.1 | `brainEnum.ts`, `brainTypes.ts`, `brainState.ts`. Zod schema for `TaskContract` |
| 2.2 | Port existing nodes one for one: `contract` (from `planNode` + `decomposeTask`), `approval`, `implement`, `verify`, `critic`, `judge`, `report`. One file each under `graph/nodes/`. Graph compiles and passes the old `verdict` tests |
| 2.3 | `judge` in code with `verificationPassed`; "no checks ran" is not a pass; criterion ids |
| 2.4 | `verify`: placeholder grep and new-dependency check; direct-mode commands |
| 2.5 | `recon` node (read-only loop) and `intake` rules; tiers |
| 2.6 | Scope fence on: contract → workspace session / changeset `allowedWriteScope` |
| 2.7 | `critic` reads a unified diff |
| 2.8 | File checkpointer; resume after restart; cancel route |
| 2.9 | One event shape over SSE; `tool_call` / `tool_result` events |
| 2.10 | Switch callers: `AgentHandler`, `/api/loop`, `folderAgentService` call the brain. Delete the old loop files and `promptTemplates.ts` |
| 2.11 | `@AGENT` from chat returns at once with a run id and streams over SSE |

Steps 2.1–2.4 are one PR. Steps 2.5–2.11 are a second.

**Done when:**
- [ ] The eight tests in brain design section 11 pass.
- [ ] `src/graph/loopWorkflow.ts`, `loopState.ts`, `nodes/loopNodes.ts` are gone, and
      `folderAgentService.ts` is under 150 lines.
- [ ] By hand, staged mode: "add a `slugify` test for empty input" ends `COMPLETE` with
      an Evidence section that shows the test command and exit 0.
- [ ] By hand, direct mode on a scratch folder: a task whose tests cannot pass ends
      `MAX_ITERATIONS` or `STALLED`, never `COMPLETE`, and can be resumed.
- [ ] By hand: kill the server while a plan waits for approval, restart, approve, the
      run continues.
- [ ] By hand: the stop button ends a run within a few seconds.
- [ ] Eval pass count is at least the phase 1 number.

---

## Phase 3 — Memory  (M)

**Design:** [03_MEMORY_DESIGN.md](03_MEMORY_DESIGN.md) sections 4–7.

| Step | What |
|------|------|
| 3.1 | Per-run folders `runs/<runId>/` in `StateStore`; `latest` pointer; old layout still readable for resume |
| 3.2 | `evidence.jsonl` written by `verify`; `report` reads only from it |
| 3.3 | `failures.jsonl` written by `implement` and `judge`; fingerprint repeat = stalled |
| 3.4 | Project memory: `memory/` layout, entry format, `recall` selection with caps |
| 3.5 | `remember` node: auto-save proven commands; propose lessons in the report |
| 3.6 | UI: Save / Skip on proposed memory entries; a simple list page to view and delete entries |
| 3.7 | `recall` loads the target project's `AGENTS.md` / `CLAUDE.md` when present; NeuroStack-specific rules leave the global prompt |
| 3.8 | Session summary column (migration 005) and chat context = summary + last 6 |
| 3.9 | Chat sees the project map and memory index when the session has a folder |

**Done when:**
- [ ] The six tests in memory design section 9 pass.
- [ ] By hand: run a task twice in one folder; the second run's contract lists the test
      command without recon having to find it.
- [ ] By hand: save a `feedback` entry ("no default exports"); a later task that adds a
      file follows it.
- [ ] By hand: a 40-message chat still answers a question about message 3.
- [ ] Running the agent on a plain JavaScript CommonJS folder does not produce `.js`
      import extensions or Winston loggers.

---

## Phase 4 — PR mode  (M–L)

**Design:** [04_PR_MODE_DESIGN.md](04_PR_MODE_DESIGN.md).

| Step | What |
|------|------|
| 4.1 | Changeset fields (`runId`, `writeMode`, `rootDir`, `round`, `rounds`); new status enum with old-value mapping; status rules in `changeSetService` |
| 4.2 | Direct mode records into a changeset; "changed outside tools" list from `git status` |
| 4.3 | `restoreSnapshots` + `created.json`; direct-mode reject |
| 4.4 | `reviewService.ts`; new comment model and routes (Zod-validated) |
| 4.5 | Revise run: `intent: REVISE`, comment block in the prompt, per-comment result mapping checked in code |
| 4.6 | Accept: conflict 409 + "Rebase"; partial accept and per-file revert |
| 4.7 | UI: round switcher, comment states, summary bar, live progress, "Request changes" count |
| 4.8 | "Remember this" on a comment → `feedback` memory |

**Done when:**
- [ ] The nine tests in PR mode design section 12 pass.
- [ ] By hand, staged: run a task, add two line comments, Request changes; round 2 shows
      only the revision's diff, both comments are "addressed" with replies, tests still
      pass, Accept writes the files.
- [ ] By hand, direct: run a task in a scratch folder, Reject; the folder is byte-for-byte
      as before (compare with `git status` or a copy).
- [ ] By hand: a comment that asks for a change outside the scope is reported as not
      done, with the reason.
- [ ] `changeSetService.ts` holds storage and status rules only; review logic is in
      `reviewService.ts`.

---

## Phase 5 — Feel like a desktop assistant  (M, optional parts)

Only after phases 0–4. Each item stands alone; pick by what you miss most.

| Item | What | Size |
|------|------|------|
| 5.1 Token streaming | `model.stream` for chat and the final report; `text_delta` events | M |
| 5.2 Activity timeline | Collapsible list of tool calls per run, from the event stream | S |
| 5.3 Rate-limit backoff | Honour `retry-after`; wait up to 30 s before failing over | S |
| 5.4 Plain-chat tools | Read-only tools (`read_file`, `search_code`) in normal chat when a folder is bound, so questions about the code are answered from the code | M |
| 5.5 Run history page | List runs per folder with status, report, and "resume" | S |
| 5.6 Vendor the CDN scripts and add a CSP | Removes the CDN dependency and closes the header gap | S |
| 5.7 GitHub round trip | `@CREATE_PR` from the session folder; import PR review comments | M |
| 5.8 Container for shell commands | Run `run_command` and checks in a throwaway container with the folder mounted. The only real fix for audit finding 3 | L |
| 5.9 Parallel sub-tasks | Only if a real task needs it. One capable loop is the default (Gravitas agrees) | L |

**Do not build** unless a need appears: vector search for memory, more model roles, a
plugin system, multi-agent debate, a second UI framework.

---

## How to review each phase when it is done

Ask the reviewer (a person, or `/ponytail:ponytail-review`, or the app's own critic) to
check in this order:

1. **The "Done when" list.** Every box, with the command output or a screenshot.
2. **The audit findings the phase claims to fix.** Re-read each finding's "Problem" and
   try that exact case.
3. **[05_CODE_GENERATION_RULES.md](05_CODE_GENERATION_RULES.md) sections 3–5** against
   the diff.
4. **`AGENTS.md` checklist** (the 18 points at its end).
5. **Lean:** did the phase delete what it replaced? No old path left "just in case".
6. **Docs:** `README.md` and `AGENTS.md` describe what now exists. Remove claims about
   things that were deleted.

## Numbers to track across phases

Keep a small table in the PR description. These show whether the agent is getting better.

| Number | Where it comes from |
|--------|---------------------|
| Eval tasks passed / total | `npm run eval` |
| Runs that end `COMPLETE` vs other stop reasons | run records |
| Average iterations per `COMPLETE` run | run records |
| Review rounds before accept | changesets |
| Runs where "Not verified" is non-empty | reports |
| Tool rounds per run | progress log |

If a phase makes a number worse, find out why before going on.

## Risks

| Risk | What to do |
|------|------------|
| Small models fail at `edit_file` exact matching | The error returns the nearest matching lines; after two misses on one file the prompt allows a full `write_file` if the file was fully read |
| Recon uses too many rounds | Hard cap per tier; the cap is a constant, tune it with the eval numbers |
| Planner returns bad contract JSON | One retry, then a code-built fallback (brain design 4.4) |
| The brain PR is large | Split at step 2.4 / 2.5 as shown |
| Free-tier rate limits make evals noisy | Run evals three times, report the middle result |
| Old `.neurostack/` folders from before phase 3 | Reader accepts the old layout for resume; new runs use the new one |
