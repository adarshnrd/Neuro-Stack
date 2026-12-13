# 07 — Verification Report

Checked 2026-11-17 against the working tree. Nothing is committed: every change below is
uncommitted on `main`. No code was changed by this check.

## Summary

| Phase | State | Done-when boxes proven |
|-------|-------|------------------------|
| 0 — Safety and correctness | **Done, 1 bug** | 10 of 10 have a test; 1 fix is fail-open (V1) |
| 1 — Real tools | **Mostly done, 2 bugs** | 6 of 8 tested; finding 7 not fully fixed (V2, V3); folder prompt not updated (V4) |
| 2 — Brain | **Not started** | 0 of 7 |
| 3 — Memory | **Not started** | 0 of 5 |
| 4 — PR mode | **Not started** | 0 of 5 (one helper, `restoreSnapshots`, exists early) |
| 5 — Extras | **Not started** | — |

**Checks run**

| Command | Result |
|---------|--------|
| `npx tsc --noEmit` | Pass, exit 0 |
| `npm run lint` | Pass, no output |
| `npx vitest run` | 181 of 182 pass. `sessionRepository.test.ts` timed out at 5 s under full-suite load; passes alone in 1.5 s (3/3). Flaky, not broken |
| `npm run eval` | Not run (needs live API keys and costs calls) |

Test count went from 153 to 182. Nine new test files.

---

## Phase 0 — item by item

| Step | Finding | Status | Evidence |
|------|---------|--------|----------|
| 0.1 Admin gate | 1 | Done | `loopRoutes.ts:13`, `reviewRoutes.ts:12` `router.use(..., requireAdmin)`; `agentHandler.ts:58`. Tests in `adminGating.test.ts` (403 on loop, 403 on accept, AgentHandler refuses) |
| 0.2 Scrubbed env | 2 | Done | `utils/envUtil.ts` allowlist; used in `shellTools.ts:109`, `verificationService.ts:105,137`. Test: `shellTool.test.ts:84` |
| 0.3 Command policy | 3 | Done | Windows, git, `/dev/null` patterns in `commandPolicy.ts`. Tests `commandPolicy.test.ts:7,17,27` (`npm test 2>/dev/null` is NORMAL) |
| 0.4 Round cap is not complete | 4 | Done | `folderAgentService.ts:322-332` saves PAUSED. Test: `folderAgentPauseResume.test.ts:44` |
| 0.5 Checks on Windows | 5 | **Done with bug V1** | `shell: win32`, `junction`. Test: `verificationService.test.ts:44` passes on this Windows machine |
| 0.6 Head + tail output | 6 | Done | `shellTools.ts` rolling tail. Test: `shellTool.test.ts:99` (50,000 chars, last line kept) |
| 0.7 Explicit change status | 8 | Done | `addFileChange(..., status)`; all three callers pass it. Test: `changeSetService.test.ts:26,82` |
| 0.8 Conflict check on accept | 9 | Done | `changeSetService.ts:228-250` checks all files before writing. Test: `changeSetService.test.ts:52` |
| 0.9 First snapshot only | 10 | Done | `stateStore.ts` skips if snapshot exists. Test: `stateStore.test.ts:81`. `restoreSnapshots` also added (tested at `:98`) |
| 0.10 Health route | 11 | Done | `apiRoutes.ts:33`. Test: `adminGating.test.ts:81` |
| 0.11 No model switch on failover | 14 | Done | `setSessionModel` call removed from `chatService.ts`. Test: `chatServiceFailover.test.ts:33` |
| 0.12 Untrack runtime files | 20 | Done, not committed | 7 files staged as deleted (`D` in `git status`) |

## Phase 1 — item by item

| Step | Status | Evidence |
|------|--------|----------|
| 1.1 `edit_file` | Done | `fileTools.ts:254`. Tests `fileToolsPhase1.test.ts:39,73,89,104` (2,000-line edit, "found 2 times", not found, staged mode) |
| 1.2 `search_code` | Done | `fileTools.ts:573`, reuses exported `IGNORED_DIRS`. Tests `:135,152` |
| 1.3 `find_files` | Done | `fileTools.ts:668`. Test `:171` |
| 1.4 `read_file` pages at 250 lines | **Done with bug V2** | `fileTools.ts:141-160`. Test `:190` |
| 1.5 `list_directory` shows staged files | Done | Test `:211` |
| 1.6 Ledger | Done | `agentLoop.ts:98-102, 304-360`; summary failure falls back to ledger (`compressSegments` try/catch). Test `agentLoop.test.ts:221` |
| 1.7 `charCount` counts tool args | Done | `agentLoop.ts:400-408`. Test `agentLoop.test.ts:244` |
| 1.8 Preferred model | Done | `agentLoop.ts:92` uses `resolveRoleChain(CODER, preferredModel)`. Whisper / Prompt Guard / Safeguard gone from `/api/models` |
| 1.9 AbortSignal | Done | Loop, model invoke, tool invoke, `runShell`. Test `agentLoop.test.ts:261` |
| 1.10 Large-file write guard | **Done with bug V3** | `fileTools.ts:276-298`. Test `:227` |
| 1.11 Tool guidance text | **Half done (V4)** | `AGENT_TOOL_GUIDANCE` updated; folder-agent prompt not |
| Eval before / after | **Not done** | No numbers recorded |

---

## Bugs found in the new code

### V1. A check that cannot start is reported as passed
(`src/services/verificationService.ts:111-114`)

- **Problem:** If `npx` or `npm` cannot be started (`ENOENT`, `EINVAL`, `EACCES`),
  `runOne` returns `passed: true`. `runChecks` then reports `allPassed: true` and lists
  the check in `ran`. On a machine without Node on the scrubbed `PATH`, every check
  "passes". The validator sees green and can mark the loop complete with nothing tested.
- **Why it matters:** the audit asked for "could not run" to be different from "failed".
  It was turned into "passed" instead. The brain design (section 4.7) says "no checks
  could run is not a pass".
- **Fix:** Return `{ passed: false, ran: false }` from `runOne` for spawn errors. In
  `runChecks`, push the name to `ran` only when it really ran, and set `allPassed`
  false when an applicable check did not run. Add one test that forces a spawn error
  (for example a check whose command does not exist) and asserts `allPassed === false`.

### V2. The loop still cuts the middle out of file pages
(`src/llm/agentLoop.ts:13, 381-385` with `src/tools/fileTools.ts:141`)

- **Problem:** `read_file` returns up to 250 numbered lines. The loop then cuts any tool
  result over 8,000 characters to "first 2,000 + last 6,000". Measured on this repo, the
  first 250-line page of `fileTools.ts` is 11,571 characters, `apiRoutes.ts` 10,343,
  `agentLoop.ts` 11,664. So for typical source files, about 3,500 characters of every
  full page are silently dropped.
- **Worse:** `recordReadLines` records all 250 lines as read even though the model saw
  only part of them. So the large-file guard (V3) lets the model overwrite the file with
  `write_file` after it saw a gapped version. That is audit finding 7 again.
- **Fix (smallest):** Make the page size depend on characters, not only lines: stop the
  page at 250 lines **or** 7,000 characters, whichever comes first, and say
  `showing lines 1–143 of 1840`. Record only the lines actually returned. Add a test
  with long lines that checks no `[truncated` marker appears and the continuation line
  number is right.

### V3. "Fully read in this run" means "ever read by this server"
(`src/tools/fileTools.ts:55-85`)

- **Problem:** `readLinesTracker` is one module-level `Map` keyed by relative path only.
  `resetReadTracker()` is called only in tests. So:
  1. A file read in a run yesterday still counts as fully read today.
  2. `src/index.ts` read in folder A counts as read for `src/index.ts` in folder B.
  3. Two sessions running at once share the same tracker.
  In each case the guard lets `write_file` overwrite a large file the model never read.
- **Fix:** Key the tracker by workspace root plus path, and keep it per run. The run
  already has a scope: put the tracker on the `WorkspaceSession` / changeset context
  (both are `AsyncLocalStorage`), or create it inside `runAgentLoop` and pass it through
  the tool config the way `signal` already is. Delete `resetReadTracker`. Add a test:
  read in run 1, write in run 2 is refused.

### V4. The folder agent's prompt lists the old tools
(`src/services/folderAgentService.ts:64-67`)

- **Problem:** The folder agent gets all seven file tools, but its system prompt lists
  only `list_directory`, `read_file`, `write_file`, `delete_file`, `run_command` and says
  "write complete file contents". It never mentions `edit_file` or `search_code`, so the
  model in folder mode keeps rewriting whole files and now hits the V3 guard instead.
- **Fix:** Replace those lines with `AGENT_TOOL_GUIDANCE` (already correct) plus one line
  that writes apply directly. Remove "write complete file contents".

### V5. New non-null assertions
(`src/tools/fileTools.ts:70, 245, 248, 539`)

- **Problem:** `AGENTS.md` says avoid `!`. Four were added. Line 248's `changeSetId!`
  is reached only after a guard, so it is safe today, but the guard is several lines
  away and easy to break.
- **Fix:** Narrow with an `if` or early return. Small, do it while fixing V3.

---

## Phases 2–5: what is missing

Searched `src`, `tests`, `public` and `context` for each artefact. None exist.

| Phase | Missing |
|-------|---------|
| 2 | `brainState.ts`, `brainWorkflow.ts`, `brainEnum.ts`, `brainTypes.ts`, `TaskContract`, `verificationPassed`, recon / critic / judge-in-code nodes, file checkpointer, cancel route, unified event shape, `context/rules/coder_core.md`. Old `loopWorkflow.ts` and `loopNodes.ts` are still the only graph. `folderAgentService.ts` is 430 lines (target under 150). `promptTemplates.ts` (326 lines) is still dead code |
| 3 | `runs/<runId>/` layout, `evidence.jsonl`, `failures.jsonl`, `memory/MEMORY.md`, `remember` node, migration `005` (only 001–004 exist) |
| 4 | `IN_REVIEW` status, `reviewService.ts`, `ReviewRound`, comment routes, revise run, `created.json`, partial accept. Only `restoreSnapshots` exists (from Phase 0) |
| 5 | `retry-after` handling, token streaming, CSP, run history. The CSP hit in `securityHeaders.ts` is the comment saying it is omitted |

Audit findings still open because of this: 13 is fixed; 15, 16, 18, 19 remain open
(they are the brain and PR-mode work). Finding 20's dead code remains.

---

## What to do next

1. **Fix V1–V5** before starting Phase 2. They are small (estimate under a day) and V2/V3
   undo the main point of Phase 1. Prompt below.
2. **Record eval numbers** (Phase 1 asked for before/after). Without them there is no
   baseline for Phase 2.
3. **Commit Phases 0 and 1** as their own commits so later phases have a clean diff to
   review.
4. **Raise the vitest timeout** for `sessionRepository.test.ts` (or globally to 10 s), so
   the full suite is not flaky.
5. Then run Prompt 2A.

### Fix-up prompt (paste into your coding session)

```text
You are working in the NeuroStack repo. Phases 0 and 1 are implemented but uncommitted.
A review found five bugs. Fix only these.

Read first: AGENTS.md, plans/v2/07_VERIFICATION_REPORT.md (sections V1 to V5),
plans/v2/05_CODE_GENERATION_RULES.md section 2 and 3,
src/services/verificationService.ts, src/tools/fileTools.ts, src/llm/agentLoop.ts,
src/services/folderAgentService.ts, src/services/workspaceContext.ts,
src/services/changeSetContext.ts.

Tasks:
- V1: a check that cannot start is not a pass and is not listed in `ran`.
- V2: read_file pages stop at 250 lines or 7,000 characters, whichever comes first;
  record only returned lines as read.
- V3: the read tracker is per run and keyed by workspace root plus path. Delete
  resetReadTracker. No module-level Map.
- V4: the folder-agent system prompt uses AGENT_TOOL_GUIDANCE and drops
  "write complete file contents".
- V5: remove the non-null assertions in fileTools.ts with explicit narrowing.
- Raise the timeout of tests/sessionRepository.test.ts to 10 s.

Add one test per bug as described in the "Fix" line of each. Follow the existing test style.

Run npm run typecheck, npm run lint, npm test. Then run npm run eval and record passed / total.

Final message: table of bug, files changed, test name, result; eval numbers; anything not verified. Do not commit.
```

---

**Not checked:** `npm run eval` (no live calls made). The frontend files (`chat.js`,
`review.js`, `index.hbs`) changed but were not reviewed, because no phase that touched
them has been reached. `src/llm/llmService.ts`, `modelRouter.ts`, `sessionRepository.ts`
and `apiRoutes.ts` have large diffs against the last commit; I checked only the parts the
phases name. Some of those diffs existed before the audit and may be outside the plan.
