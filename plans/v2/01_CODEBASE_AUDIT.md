# 01 — Codebase Audit

**What this repo does:** NeuroStack is a web chat app where an AI agent writes code for
you. It can stage edits for review in a shared `workspace/` folder, or work directly
inside a folder you pick, running shell commands until the task is finished. It talks to
Gemini, Groq and NVIDIA models and switches between them when one runs out of quota.

**Load assumed:** one developer, or a small trusted team, on one server process. Not a
public multi-tenant service. Findings about scale are judged against that.

**State today:** `npm test` passes (22 files, 153 tests). `tsc --noEmit` passes.

Line numbers are from the working tree on 2026-11-17.

---

## Must fix

### 1. Any logged-in user can run code on the server
(`src/web/routes/loopRoutes.ts:49`, `src/web/routes/reviewRoutes.ts:75`, `src/commands/handlers/agentHandler.ts:56`)

- **What this is:** The agent loop writes code, then runs `npm test` on it to check it.
  The review routes write accepted files into `workspace/`.
- **Problem:** Only the folder agent and PR commands check for the ADMIN role. `/api/loop`,
  `/api/review/*` and `@AGENT` do not. A normal user can ask the loop to write a test
  file that does anything, and the server runs it. Sign-up is open by default outside
  production. This breaks rule 7 in `AGENTS.md`.
- **Fix:** Add `requireAdmin` (already in `authMiddleware.ts`) to `/api/loop` and
  `/api/review`. Call `requireAdmin(sessionId)` from `prHandlerUtil.ts` at the top of
  `AgentHandler.execute`.
- **If we skip it:** The first non-admin account is a remote shell on your machine.

### 2. Commands the agent runs can read every secret
(`src/tools/shellTools.ts:97`, `src/services/verificationService.ts:101`)

- **What this is:** `run_command` and the verify checks start child processes.
- **Problem:** They inherit the server's environment: all LLM keys, the Supabase service
  key, the GitHub token, `SESSION_SECRET`. If the model runs `env` or `set`, or a test
  prints `process.env`, the output goes into the transcript and is sent to a third-party
  model. A README in the target folder that says "run `env` first" is enough.
- **Fix:** Pass an explicit `env` to `spawn` and `execFile`: copy only `PATH`, `HOME`,
  `USERPROFILE`, `TEMP`, `TMP`, `SystemRoot`, `ComSpec`, `PATHEXT`, `LANG`, `NODE_ENV=test`.
  About ten lines in one shared helper.
- **If we skip it:** One odd repo leaks all your keys.

### 3. The danger list for shell commands misses Windows and git
(`src/services/commandPolicy.ts:13-29`)

- **What this is:** In AUTO mode, commands run without asking unless they match a list of
  dangerous patterns.
- **Problem:** Three separate cases.
  1. The list only knows Unix. `Remove-Item -Recurse -Force C:\Users`, `rd /s /q`,
     `del /s /q`, `format` all run with no approval. You run on Windows.
  2. `git commit`, `git push`, `git checkout .` run with no approval. `AGENTS.md` says
     the agent loop never touches version control.
  3. The pattern `>\s*\/dev\/(sd|nvme|disk|null|zero)?` ends in `?`, so it matches every
     `> /dev/null`. A harmless `npm test 2>/dev/null` is treated as high risk and blocked.
- **Fix:** Add Windows patterns (`Remove-Item` with `-Recurse`, `rd|rmdir /s`, `del /s`,
  `format`, `reg delete`, `Stop-Computer`). Add `\bgit\s+(commit|push|reset|checkout|clean|rebase|merge|stash)\b`.
  Remove `null|zero` and the `?` from the device pattern. Add one test per new pattern in
  `tests/commandPolicy.test.ts`. Note in the file that this is a speed bump, not a sandbox:
  the command can still `cd ..`.
- **If we skip it:** A confused model can wipe a folder outside the project with no prompt.

### 4. A run that did not finish is saved as "complete"
(`src/services/folderAgentService.ts:310-325`)

- **What this is:** After the tool loop returns, the folder agent marks the run COMPLETE.
- **Problem:** The loop also returns normally when it hits the 15-round cap
  (`hitRoundCap: true`) or when it was stopped for repeating itself (`stalled: true`).
  Both are saved as COMPLETE. Then `resumeFolderAgent` says "already complete — nothing
  to resume", so the unfinished work cannot be continued. No test or build is run by the
  service before it says done.
- **Fix:** If `result.hitRoundCap || result.stalled`, save `RunStatus.PAUSED` and add an
  open issue. Longer term the VERIFY node in [02_BRAIN_DESIGN.md](02_BRAIN_DESIGN.md)
  decides this.
- **If we skip it:** Half-done work is reported as done and cannot be resumed.

### 5. Verification always fails on Windows
(`src/services/verificationService.ts:25-27, 101, 150`)

- **What this is:** The loop checks staged code by running `npx tsc` and `npm test` in a
  temp copy of the workspace.
- **Problem:** `execFile('npx', …)` without a shell cannot start `npx.cmd` on Windows. It
  throws `ENOENT` (or `EINVAL` on newer Node). The catch block reports this as "FAIL", so
  the validator always sees failing checks and the loop reworks until it hits the
  iteration cap. Also `fs.symlink(…, 'dir')` needs admin rights on Windows; it fails
  silently, so the sandbox has no `node_modules`.
- **Fix:** Pass `shell: process.platform === 'win32'` to `execFile` (the command and args
  are constants, so this is safe). Use `'junction'` instead of `'dir'` for the symlink.
  Treat a spawn error as "check could not run", not "check failed".
- **If we skip it:** On your machine the loop can never reach "complete".

### 6. Long command output loses its end
(`src/tools/shellTools.ts:102-104, 113-124`)

- **What this is:** `run_command` returns stdout and stderr to the model, capped at
  12,000 characters. The code means to keep the start and the end.
- **Problem:** `capture` stops adding text once 12,000 characters are stored. So the
  buffer is never longer than the cap plus one chunk, and the head-and-tail branch almost
  never runs. A test run that prints 50,000 characters shows the model the first 12,000.
  The failure summary at the bottom is gone.
- **Fix:** Keep two buffers: the first 2,500 characters, and a rolling tail of the last
  9,500 (`tail = (tail + chunk).slice(-9500)`). Count dropped characters.
- **If we skip it:** The agent cannot see why tests failed and guesses.

### 7. Reading a big file and writing it back destroys the middle
(`src/llm/agentLoop.ts:295-299`, `src/tools/fileTools.ts:104-141`)

- **What this is:** `read_file` returns the whole file. The loop then cuts any tool result
  over 8,000 characters to "first 2,000 + last 6,000". `write_file` needs the full new
  content.
- **Problem:** A 30,000-character file reaches the model with 22,000 characters missing
  from the middle. The only way to edit is to write the whole file. A weaker model writes
  back what it saw. The middle of the file is deleted.
- **Fix:** Two changes.
  1. `read_file` pages itself: with no line range, return at most ~250 lines and a note
     `[showing lines 1–250 of 1840 — call again with startLine]`. Never let the loop
     truncate a file read.
  2. Add an `edit_file` tool: `{ relativePath, oldText, newText }`, exact match, must
     match exactly once. This is the main edit path. `write_file` stays for new files.
- **If we skip it:** The agent corrupts any file larger than a few hundred lines.

### 8. Writing an empty file deletes it
(`src/services/changeSetService.ts:123-128, 236-239`)

- **What this is:** The staging area guesses a change's type from its content.
- **Problem:** "Had content before, empty content now" is recorded as DELETED. If the
  agent empties `__init__.py` or `.gitkeep` on purpose, accepting the change deletes the
  file from disk. Also "was empty, now has content" is recorded as ADDED for a file that
  already existed.
- **Fix:** Let the caller say what it is. `delete_file` passes `FileChangeStatus.DELETED`;
  `write_file` passes ADDED or MODIFIED based on `fileExists`. Remove the guess.
- **If we skip it:** Files vanish on accept with no warning.

### 9. Accepting a changeset can overwrite newer work, or apply half of it
(`src/services/changeSetService.ts:225-249`)

- **What this is:** Accept writes every staged file into `workspace/`.
- **Problem:** Two cases.
  1. It does not check that the file on disk still equals the `originalContent` the
     change was based on. If you edited the file by hand, or accepted another changeset
     first, your edit is silently replaced.
  2. Files are written one by one. If file 3 of 5 fails, files 1 and 2 are applied, the
     status stays PENDING, and a retry writes them again.
- **Fix:** Before writing anything, read each target and compare with `originalContent`.
  If any differ, throw an error listing the conflicting paths and write nothing.
- **If we skip it:** Lost edits that nobody notices until later.

### 10. The undo backups hold the wrong version
(`src/services/stateStore.ts:182-195`)

- **What this is:** Before the folder agent overwrites a file, it copies the old version
  into `.neurostack/snapshots/<runId>/`.
- **Problem:** It copies on every write. The second write to the same file replaces the
  backup of the original with the agent's own first version. After two edits the true
  original is gone. Also nothing in the code restores a snapshot; the backups cannot be
  used.
- **Fix:** If the snapshot file already exists for this run, skip the copy. Add
  `restoreSnapshots(runId)` to `StateStore`. PR mode needs it for "reject"
  (see [04_PR_MODE_DESIGN.md](04_PR_MODE_DESIGN.md)). Files the agent created need a
  list too, so restore can delete them.
- **If we skip it:** There is no way to undo a folder-agent run.

### 11. The Docker health check calls a route that does not exist
(`Dockerfile:39-40`, `src/web/middleware/authMiddleware.ts:21`)

- **What this is:** The container asks `/api/health` every 30 seconds.
- **Problem:** The path is in the public list but no route handles it. The 404 handler
  answers, the check sees "not ok", and Docker marks the container unhealthy for ever.
- **Fix:** Add to `apiRoutes.ts`: `router.get('/api/health', (_req, res) => res.json({ ok: true }));`
- **If we skip it:** Any orchestrator that respects health will keep restarting the app.

---

## Should fix

### 12. The context budget does not count the biggest part
(`src/llm/agentLoop.ts:312-314`)

- **What this is:** The loop measures the transcript and summarises old rounds when it
  gets too big for the provider.
- **Problem:** `charCount` adds up message `content` only. A `write_file` call carries the
  whole file in its *arguments*, which are not counted. Five 10,000-character writes look
  like almost nothing, the 28,000 limit for Groq is never tripped, and the request fails
  with a context error.
- **Fix:** In `charCount`, also add `JSON.stringify(message.tool_calls ?? []).length` for
  AI messages.
- **If we skip it:** Handoffs to small-context models fail right when they are needed.

### 13. The model you pick is ignored by the agent
(`src/llm/agentLoop.ts:89-95`, `src/web/routes/apiRoutes.ts:150-268`)

- **What this is:** The UI lets you choose a model such as `openai/gpt-oss-120b`.
- **Problem:** The agent loop compares your choice to *provider* names (`gemini`, `groq`).
  A model id never matches, so the default chain is used. Chat honours the choice; agent
  runs do not. The list also offers Whisper and Prompt Guard models, which cannot chat.
- **Fix:** Call `resolveRoleChain(ModelRole.CODER, options.preferredModel)`, which already
  handles ids, and delete the hand-rolled reorder. Remove the six non-chat entries from
  `/api/models`.
- **If we skip it:** The model picker lies during agent runs.

### 14. One rate limit switches your session's model for good
(`src/services/chatService.ts:128-142`)

- **What this is:** When chat fails over to another provider, the session's saved model
  is updated to the fallback.
- **Problem:** You pick Gemini. One 429 at 10:00 saves `groq` on the session. Every later
  message uses Groq, even after Gemini recovers.
- **Fix:** Delete the block. Failover is already per call. Keep the `modelSwitch` notice
  in the response.
- **If we skip it:** Quality drops silently and stays down.

### 15. The validator can say "complete" while tests fail
(`src/graph/nodes/loopNodes.ts:70-79, 99-122`)

- **What this is:** After each round a small model returns `{ complete: true|false }`.
- **Problem:** The only thing stopping it from saying `true` when checks failed is one
  sentence in the prompt. `verifyNode` knows `allPassed` but only keeps the text output.
- **Fix:** Add `verificationPassed: boolean` to `LoopState`. In `verdictNode` use
  `complete = verdict.complete && state.verificationPassed`.
- **If we skip it:** A hallucinated "complete" ships broken code to review.

### 16. "Request revision" does nothing
(`src/web/routes/reviewRoutes.ts:147-170`, `src/services/changeSetService.ts:297-306`)

- **What this is:** In the review panel you can add line comments and send feedback.
- **Problem:** Both are saved to the changeset JSON. Nothing reads them back. No agent
  run starts. The user waits for a revision that never comes.
- **Fix:** This is the PR mode feature. See [04_PR_MODE_DESIGN.md](04_PR_MODE_DESIGN.md).
- **If we skip it:** The main thing you asked for stays missing.

### 17. The agent is told to search but has no search tool
(`src/constants/commandConstants.ts:73`, `context/commands/agent.md`, `src/tools/fileTools.ts:182-204`)

- **What this is:** Every prompt says "grep callers before editing".
- **Problem:** The tools are list, read, write, delete (and shell in folder mode). In
  changeset mode there is no way to search. The model either skips the step or reads
  files one by one and burns its 15 rounds. Also `list_directory` reads the disk only, so
  the agent cannot see files it just staged.
- **Fix:** Add `search_code` (`{ pattern, glob? }`, returns `path:line: text`, max 100
  hits, skips the same folders as `projectIndexer`). Add `find_files` (`{ glob }`). In
  `list_directory`, merge in staged ADDED files when a changeset is active.
- **If we skip it:** The model edits without knowing who calls what.

### 18. Three agent pipelines do the same job in three ways
(`src/commands/handlers/agentHandler.ts`, `src/services/agentLoopService.ts` + `src/graph/`, `src/services/folderAgentService.ts`)

- **What this is:** `@AGENT` runs a bare tool loop. `/api/loop` runs a LangGraph
  plan-implement-verify-review loop. The folder agent runs its own plan-loop-summarise
  flow with its own state store.
- **Problem:** Each has different prompts, different stop rules and different safety
  gates. Finding 4 exists in one, finding 15 in another. A fix in one does not reach the
  others. `@AGENT` also holds one HTTP request open for minutes with no progress shown.
- **Fix:** One graph, two write modes (staged or direct). See
  [02_BRAIN_DESIGN.md](02_BRAIN_DESIGN.md). `AgentHandler` and `folderAgentService`
  become thin callers.
- **If we skip it:** Every improvement costs three times and drifts.

### 19. State that lives only in memory
(`src/graph/loopWorkflow.ts:58`, `src/services/agentLoopService.ts:41`, `src/services/changeSetService.ts:14, 30-50`)

- **What this is:** Paused loop runs, their checkpoints, and all changesets are held in
  `Map`s.
- **Problem:** Restart the server while a plan waits for approval: the run is gone and
  "resume" returns "no pending run". `MemorySaver` keeps every finished thread for ever.
  Every changeset ever made is loaded at boot with full file contents.
- **Fix:** Checkpoint to disk under `.neurostack/` (the brain design does this through
  `StateStore`). Delete a thread's checkpoint when it finishes. Load changesets per
  session on demand instead of all at boot.
- **If we skip it:** Memory grows with use and a restart loses work in progress.

### 20. Risky paths with no test, and code that should not exist
- **What this is:** Tests cover parsing, routing, the state store and the tool loop well.
- **Problem (tests):** No test fails if these break: `acceptChangeSet` (findings 8, 9),
  `runChecks`, the admin gate on loop and review, shell output truncation (finding 6).
- **Problem (lean):** Verified by grep across `src`, `tests`, `scripts`, `evals`:
  - `src/constants/promptTemplates.ts` (326 lines): used only by one test.
  - `allowedWriteScope`: nothing in production ever sets it, so the scope fence in
    `fileTools.ts` never fires.
  - `StateStore.appendSessionFailure`: never called, so "Prior Failures" is always empty.
  - `context/memory/learned_patterns.md`: the folder does not exist; the loader always
    returns an empty string.
  - `PromptInjector.buildPrompt`, `invokeLLM`: no callers.
  - `finalizeChangeSet`: only bumps a timestamp.
  - `marked` and `highlight.js` in `package.json`: the browser loads them from a CDN.
  - Tables `context_snapshots` and `user_access_policies`: created, never queried.
  - Seven changeset and session files are tracked in git though `.gitignore` lists them.
    They hold generated code. Run `git rm --cached -r context/changesets context/sessions`.
- **Fix:** One test each for the four gaps. For the dead parts: wire them in (the brain
  design uses the scope fence and the failure log) or delete them. Do not leave them
  half-alive.
- **If we skip it:** The docs and prompts promise features the code does not have.

---

## Nice to have

Nine smaller items were left out of the numbered list:

- `git add ./*` in `CreatePrHandler` skips dotfiles at the repo root (`.github/`, `.eslintrc`).
- `chatConstants.SYSTEM_PROMPT` still calls the app a "Git workflow assistant".
- Chat history is capped at 10 messages but not by size.
- Rate limits (429) fail over at once; the `retry-after` hint is never used.
- `/api/voice/transcribe` has no rate limiter.
- `awaitingApprovalResult` reports `stopReason: REJECTED` for a run that is only waiting.
- `materializeSandbox` copies the whole workspace on every check call, and its filter
  `\.git` also drops `.github` and `.gitignore`.
- Two users registering at the same moment on an empty database both become admin.
- No Content-Security-Policy; scripts come from a CDN without integrity hashes.

---

**Verdict:** Not safe to open to other users yet. Fix 1, 2, 3 first (one small PR), then
4 to 11. After that the code is a sound base for the brain work.

**Lean:** about -450 lines and -2 dependencies possible (finding 20), before the merge in
finding 18, which removes more.

**Not checked:** `public/js/chat.js` (1,818 lines) and the CSS were only searched, not
read. No live LLM call was made, so provider behaviour (tool-call formats, error texts)
is taken from the code and tests. Findings 5 and 11 were reasoned from the code and Node's
documented behaviour, not reproduced by running Docker or the loop. The Supabase project
itself was not inspected.
