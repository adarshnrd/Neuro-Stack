# 02 — Brain Design (one LangGraph for all agent work)

## 1. Goal

Today there are three agent pipelines (audit finding 18). The brain is **one** LangGraph
state graph that all of them call. It has two jobs:

1. Turn a request into finished, checked code.
2. Never say "done" without proof.

Everything else (chat UI, folder picker, PR commands) stays as it is and calls the brain.

Design rules for the brain itself:

- **Reuse what exists.** `runAgentLoop`, `StateStore`, `changeSetService`,
  `verificationService`, `projectIndexer`, `roleChains` all stay. The brain wires them
  together. It does not replace them.
- **Code decides, models advise.** Every gate (is it done? may it write here? did checks
  pass?) is an `if` in TypeScript reading a boolean. A model's opinion is input to a
  gate, never the gate.
- **Small state.** State holds ids, flags and short text. File contents live on disk or
  in the changeset. Transcripts live inside one node run and are thrown away after.
- **No new roles until needed.** Six model roles exist. The brain uses those six.

## 2. The graph

```
                         ┌──────────┐
            START ─────► │  intake  │  classify: answer | plan | implement | revise
                         └────┬─────┘
              answer ◄────────┤
        (plain chat, END)     ▼
                         ┌──────────┐
                         │  recall  │  load memory + project map + open failures
                         └────┬─────┘
                              ▼
                         ┌──────────┐
                         │  recon   │  read-only tool loop: find files, callers, tests
                         └────┬─────┘
                              ▼
                         ┌──────────┐
                         │ contract │  PLANNER writes the task contract (JSON)
                         └────┬─────┘
                              ▼
                         ┌──────────┐   reject
                         │ approval │ ─────────────────────────────┐
                         └────┬─────┘                              │
                      approve │  (auto for tier 0)                 │
                              ▼                                    │
                   ┌───► ┌──────────┐                              │
                   │     │implement │  CODER tool loop, scope-fenced
                   │     └────┬─────┘                              │
                   │          ▼                                    │
                   │     ┌──────────┐                              │
                   │     │  verify  │  run checks. sets verificationPassed
                   │     └────┬─────┘                              │
                   │          ▼                                    │
                   │     ┌──────────┐                              │
                   │     │  critic  │  REVIEWER reads the diff (fresh context)
                   │     └────┬─────┘                              │
                   │          ▼                                    │
                   │     ┌──────────┐                              │
                   │     │  judge   │  code + VALIDATOR decide next step
                   │     └────┬─────┘                              │
                   │  rework  │                                    │
                   └──────────┤                                    │
                     replan   │ (back to contract, max once)       │
                              ▼                                    │
                         ┌──────────┐                              │
                         │  report  │ ◄────────────────────────────┘
                         └────┬─────┘
                              ▼
                         ┌──────────┐
                         │ remember │  write memory, close run
                         └────┬─────┘
                              ▼
                             END  (PR mode picks up from here, see file 04)
```

Eleven nodes. Seven exist today in some form:

| Brain node | Exists today as | Change needed |
|------------|-----------------|---------------|
| intake | `parser.ts` + nothing | New, small |
| recall | `ensureProjectMap`, `ContextService` | Merge into one node |
| recon | — | New. Read-only run of `runAgentLoop` |
| contract | `planNode`, `decomposeTask` | Merge. Output becomes JSON |
| approval | `approvalNode` | Keep. Add auto-approve by tier |
| implement | `implementNode`, `drive()` in folder agent | Merge |
| verify | `verifyNode`, shell in folder mode | Merge. Must return a boolean |
| critic | `reviewNode` | Feed it a diff, not whole files |
| judge | `verdictNode` | Gate in code (audit finding 15) |
| report | `finalizeNode`, `finalizeSummary` | Merge |
| remember | `markCompletedCriteria`, nothing else | Mostly new (file 03) |

## 3. State

One `Annotation.Root` in `src/graph/brainState.ts`. Types go in `src/types/brainTypes.ts`,
enums in `src/enums/brainEnum.ts`.

```
// ── Set once at start ──
runId            string        uuid, also the LangGraph thread_id
sessionId        string
userId           string
request          string        the user's words, unchanged
writeMode        WorkspaceWriteMode   STAGED | DIRECT
rootDir          string        workspace root for this run
changeSetId      string        always set. In DIRECT mode it records the diff (file 04)
preferredModel   string | undefined
permissionMode   PermissionMode

// ── Decided by intake ──
intent           BrainIntent   ANSWER | PLAN | IMPLEMENT | REVISE
tier             EffortTier    DIRECT | STANDARD | DEEP

// ── Built up ──
recalled         string        memory text, capped (file 03)
reconNotes       string        findings from recon, capped at 6,000 chars
contract         TaskContract | undefined
contractApproved boolean

// ── Loop control (all read by code, not by models) ──
iteration            number
maxIterations        number
verificationPassed   boolean
verificationRan      string[]      names of checks that really ran
verificationOutput   string        capped at 6,000 chars
criticNotes          string        capped at 4,000 chars
verdict              BrainVerdict | undefined
lastFingerprint      string
replanCount          number
stopReason           BrainStopReason | undefined

// ── Append-only ──
failures   FailureEntry[]   reducer: concat. What was tried and why it failed
history    string[]         reducer: concat. One line per node, for the UI
```

`TaskContract` (this is the Gravitas task contract, cut to what the code will enforce):

```
objective           string
acceptanceCriteria  { id: string; text: string; check: string | null; status: CriterionStatus }[]
nonGoals            string[]
allowedWriteScope   string[]      globs, fed to the existing fence in fileTools.ts
verification        string[]      check names or commands to run in verify
risks               string[]
```

`CriterionStatus`: `PENDING | PASS | FAIL | UNVERIFIABLE`. Each criterion has an `id`
(`c1`, `c2`…) so later nodes refer to ids, not to the exact text. Today's code matches
criteria by comparing whole strings, which breaks when a model rewords one.

`check` is how that criterion is proven: a check name (`test`, `typecheck`), a command,
or `null` meaning "a human or the critic must judge". A criterion with `check: null` can
end as `UNVERIFIABLE`. It must never be reported as `PASS`.

`FailureEntry`: `{ iteration, what, why, fingerprint }`.

## 4. Nodes in detail

Each node: what it reads, what it does, what it writes, which role it uses, and what
happens when it fails. Every node logs entry at `debug` with `source: 'brainNodes#name'`
and appends one line to `history`.

### 4.1 intake
- **Reads:** `request`, session (has a folder? has an open changeset under review?).
- **Does:** Decides `intent` and `tier` **without a model call when it can**:
  - `@PLAN` → PLAN. `@AGENT`, or session bound to a folder → IMPLEMENT.
  - Session has a changeset in `REVISION_REQUESTED` → REVISE.
  - Otherwise ANSWER.
  - Tier: DIRECT if the request names one file and is under ~200 characters; DEEP if it
    mentions migration, schema, auth, security, "refactor all"; else STANDARD. A regex
    table in `brainConstants.ts`. Start with rules. Add a VALIDATOR call only if the
    rules prove wrong in practice.
- **Writes:** `intent`, `tier`, `maxIterations` (DIRECT 2, STANDARD 4, DEEP 6).
- **Fails:** cannot fail; defaults to ANSWER / STANDARD.

### 4.2 recall
- **Reads:** `rootDir`, `sessionId`, `request`.
- **Does:** Loads, in this order, into one string capped at about 8,000 characters:
  1. Project memory index and the entries that match the request (file 03, section 4).
  2. Project map from `projectIndexer` (cached in `.neurostack/project-map.json`; rebuild
     only if older than the newest file mtime or missing).
  3. If resuming: the onboarding packet from `StateStore.buildOnboardingPacket()`.
- **Writes:** `recalled`.
- **Model:** none.
- **Fails:** any part that fails is skipped with a `warn` log. The run goes on.

### 4.3 recon
- **Reads:** `request`, `recalled`.
- **Does:** Runs `runAgentLoop` with **read-only tools**: `list_directory`, `read_file`,
  `search_code`, `find_files`. Max rounds: DIRECT 3, STANDARD 6, DEEP 10. The system
  prompt asks for one thing: a short report with
  - files that must change, with the reason,
  - who calls the code that will change (from `search_code`),
  - which tests cover it and the command that runs them,
  - house patterns to copy (name one existing file as the example),
  - unknowns.
- **Writes:** `reconNotes`.
- **Model:** CODER chain (tool calling). Could move to a cheaper chain later.
- **Fails:** if the loop throws, set `reconNotes = '(recon failed: <message>)'` and go on.
  The contract node will plan with less grounding and must say so in `risks`.
- **Skipped when:** `intent` is REVISE (the files are already known from the changeset).

This node is the biggest quality gain. Today the planner writes a plan having seen only a
file tree. With recon it has read the real code first.

### 4.4 contract
- **Reads:** `request`, `reconNotes`, `recalled`, and on replan `failures`.
- **Does:** One PLANNER call that must return the `TaskContract` JSON. Parse with a Zod
  schema via `validateInput`. On parse failure, retry once with the error text appended.
  On second failure, fall back to a one-criterion contract built by the existing
  `taskSpecFromRequirement` and set `allowedWriteScope` to the files named in
  `reconNotes`.
- **Code rules applied after the model answers:**
  - `allowedWriteScope` must be non-empty. If empty, fill from recon. This finally turns
    on the scope fence that exists in `fileTools.ts` but is never set (audit finding 20).
  - Every criterion gets an `id`.
  - `verification` is filtered to checks that can run here (`allowedCheckNames()` in
    staged mode; the project's detected test command in direct mode).
- **Writes:** `contract`, and persists it: `StateStore.writePlan` (direct mode) or onto
  the changeset (staged mode).
- **Model:** PLANNER.
- **If intent is PLAN:** go straight to `report`. Nothing is written to the workspace.

### 4.5 approval
- **Does:** `interrupt()` with the contract, as `approvalNode` does today.
- **Auto-approve when:** tier is DIRECT, or the caller passed `autoApprove`. For DEEP,
  never auto-approve, whatever the caller says (governance rule 6).
- **Resume value:** `{ approved: boolean, edits?: Partial<TaskContract> }`. The user may
  trim criteria or widen scope before approving.
- **Writes:** `contractApproved`, and `stopReason = REJECTED` on reject.

### 4.6 implement
- **Reads:** `contract`, `reconNotes`, `criticNotes`, `verificationOutput`, `failures`.
- **Does:** Runs `runAgentLoop` with write tools, inside both `changeSetContext.run` and
  (for direct mode) `workspaceContext.run`. The workspace session carries
  `allowedWriteScope` from the contract.
- **Tools:** `read_file`, `search_code`, `find_files`, `list_directory`, `edit_file`,
  `write_file`, `delete_file`, plus `run_check` (staged) or `run_command` (direct).
- **Prompt shape** (built by a function in `graph/prompts.ts`, not scattered strings):
  1. Role and rules: the short core from file 05, section 2.
  2. The contract: objective, criteria with ids, non-goals, scope.
  3. Recon notes.
  4. On rework only: "Fix these" = failing check output, then critic findings.
  5. "Do not repeat" = `failures`, newest five.
- **After the loop returns:** if `result.stalled` or `result.hitRoundCap`, append a
  `FailureEntry`. Do not treat it as success (audit finding 4).
- **Writes:** `iteration + 1`, `failures`.
- **Model:** CODER chain with `preferredModel`.

### 4.7 verify
- **Does:** Runs every entry in `contract.verification`.
  - Staged mode: `runChecks(changeSetId, names)` (after audit finding 5 is fixed).
  - Direct mode: run the commands in `rootDir` through the same `runShell` helper as
    `run_command`, with the scrubbed environment.
- **Writes:**
  - `verificationPassed` = every check ran and exited 0.
  - `verificationRan` = names that really ran.
  - `verificationOutput` = failing output first, then a one-line pass list. Capped.
  - Per criterion with a `check`: `PASS` or `FAIL`.
- **Key rule:** "no checks could run" is **not** a pass. If `verificationRan` is empty,
  `verificationPassed` is `false` and the report must say "not verified". Today an empty
  check list returns `allPassed: true`.
- **Model:** none.

### 4.8 critic
- **Reads:** the **diff** of the changeset (unified diff from `diffUtil`, with 3 lines of
  context), the contract, `verificationOutput`.
- **Does:** One REVIEWER call with a fresh context. It never sees the coder's transcript.
  The reviewer chain starts with a different model family than the coder, which is
  already how `roleChains.ts` is set up and is worth keeping.
- **Output format:** the Must fix / Should fix list from file 05, section 6, each with a
  file and line. Plus, for each criterion with `check: null`: `PASS`, `FAIL` or
  `UNVERIFIABLE` with one line of reason.
- **Writes:** `criticNotes`, statuses for unchecked criteria.
- **Skipped when:** tier is DIRECT and `verificationPassed` is true. Saves a slow call
  on trivial edits.
- **Why a diff:** today the reviewer gets each file's full new content cut at 6,000
  characters and cannot see what changed. A diff is smaller and shows the change.

### 4.9 judge
The decision is made in code. The VALIDATOR is called only to turn `criticNotes` into
`{ blockers: string[] }` when there are critic notes.

```
fingerprint = changeSetService.fingerprint(changeSetId)

if !verificationPassed and verificationRan is empty  -> stop UNVERIFIED   (after 1 try)
if verificationPassed and blockers is empty
   and no criterion is FAIL                          -> stop COMPLETE
if fingerprint is empty                              -> stop NO_CHANGES
if fingerprint == lastFingerprint                    -> stalled:
       if replanCount == 0                           -> REPLAN (replanCount = 1)
       else                                          -> stop STALLED
if iteration >= maxIterations                        -> stop MAX_ITERATIONS
otherwise                                            -> REWORK
```

- `REWORK` goes to `implement`. `REPLAN` goes to `contract` with `failures` filled in.
- Replan happens at most once per run. This is the Gravitas circuit breaker: the same
  failure twice means change the plan, not try again.
- **Writes:** `verdict`, `lastFingerprint`, `stopReason`, `replanCount`.

`BrainStopReason`: `COMPLETE | UNVERIFIED | NO_CHANGES | STALLED | MAX_ITERATIONS |
REJECTED | PAUSED | ERROR`. Only `COMPLETE` means success. `UNVERIFIED` means "the work
may be right, but nothing proved it".

### 4.10 report
- **Does:** Builds the final message **from state, by code**. No model call for the
  facts. Template:

  ```
  ## Result: <stopReason>
  ## What changed        <- from the changeset: path, +added/-removed
  ## Criteria            <- table: id, text, status
  ## Evidence            <- verificationRan + trimmed output
  ## Not verified        <- every UNVERIFIABLE criterion and every check that did not run
  ## Open issues         <- critic "should fix" items, failures
  ```

  One SUMMARIZER call may add a two-sentence plain summary at the top. If it fails, the
  report is still complete.
- **Why by code:** the report cannot claim a test passed unless `verificationRan` holds
  it. This is rule 5 in `system_rules.md` enforced by structure, not by asking nicely.
- **Writes:** `summary`. Direct mode also writes `.neurostack/context-summary.md` and
  sets `RunStatus` (`COMPLETE` only for `COMPLETE`; `PAUSED` for the others, so the run
  can be resumed).

### 4.11 remember
See file 03, section 5. In short: write the run record, append failures, and propose
(not auto-save) durable lessons.

## 5. Routing functions

Four conditional edges, each a pure function of state. They go in `brainWorkflow.ts` and
each gets a unit test with a hand-built state.

| After | Function | Returns |
|-------|----------|---------|
| intake | `afterIntake` | `'answer'` (END) or `'recall'` |
| contract | `afterContract` | `'report'` if intent is PLAN, else `'approval'` |
| approval | `afterApproval` | `'implement'` or `'report'` |
| judge | `afterJudge` | `'implement'`, `'contract'` or `'report'` |

## 6. Persistence and resume

- **Checkpointer:** replace `MemorySaver`. Smallest option that works: a file
  checkpointer that writes the state JSON to `.neurostack/runs/<runId>/checkpoint.json`
  after each node (direct mode) or `context/runs/<runId>/` (staged mode). State is small
  by design (section 1), so this is a few kilobytes. LangGraph's `BaseCheckpointSaver`
  has three methods to implement. If that turns out to be more than ~80 lines, use the
  `@langchain/langgraph-checkpoint-sqlite` package instead.
- **Resume after crash:** `graph.stream(null, { configurable: { thread_id: runId } })`
  continues from the last finished node. A node that was half-way runs again from its
  start. That is safe because nodes only write state at their end, and file writes go
  through the changeset or snapshots.
- **Resume after quota pause:** `implement` catches the "all providers exhausted" error,
  sets `stopReason = PAUSED`, and routes to `report`. A later resume restarts at
  `implement` with the same contract.
- **Lock:** keep `StateStore.acquireLock` for direct mode. One run per folder.
- **Cleanup:** on END, delete the checkpoint file and keep the run record (file 03).

## 7. Cancel

Claude Desktop has a stop button. Today a run cannot be stopped.

- Add an `AbortSignal` to `AgentLoopOptions`. `runAgentLoop` checks it at the top of each
  round and passes it to `model.invoke` and to `runShell` (which kills the process tree).
- `POST /api/runs/:runId/cancel` (owner only) aborts the controller held in a
  `Map<runId, AbortController>`.
- On abort, the node throws a `RunCancelledError`; the driver sets `stopReason = PAUSED`
  and goes to `report`. Nothing is rolled back; the changeset shows what was done.

## 8. Events to the UI

One event type for every run, sent over the SSE streams that already exist:

```
{ runId, node, kind, message, data? }
kind: node_start | node_end | tool_call | tool_result | text_delta
    | approval_request | handoff | verdict | done | error
```

`tool_call` and `tool_result` come from `onEvent` in `runAgentLoop` (extend it to fire
before and after each tool). With these the UI can show a live activity list ("Reading
`src/x.ts`", "Running `npm test`"), which is most of what makes Claude Desktop feel
alive. `text_delta` needs `model.stream`; leave it for the last phase.

## 9. Model use per node

| Node | Role | Calls per run |
|------|------|---------------|
| intake, recall, verify, report (facts), remember | none | 0 |
| recon | CODER (tools) | 1 loop |
| contract | PLANNER | 1, +1 on replan |
| implement | CODER (tools) | 1 loop per iteration |
| critic | REVIEWER | 0–1 per iteration |
| judge | VALIDATOR | 0–1 per iteration |
| report | SUMMARIZER | 0–1 |

For a DIRECT task that passes first time: recon loop, one planner call, one coder loop.
No critic, no validator. For STANDARD with one rework: about 2 coder loops + 5 single
calls.

## 10. What gets deleted when the brain lands

- `src/graph/loopState.ts`, `loopWorkflow.ts`, `nodes/loopNodes.ts` → replaced by
  `brainState.ts`, `brainWorkflow.ts`, `nodes/*.ts` (one file per node, per `AGENTS.md`).
- `folderAgentService.ts`: `decomposeTask`, `markCompletedCriteria`, `drive`,
  `finalizeSummary`, `baseSystemPrompt` → moved into nodes. The file shrinks to
  `runFolderAgent` / `resumeFolderAgent` that open the workspace, take the lock, and call
  the brain.
- `agentHandler.ts`: `runToolLoop`, `buildMessages` → it calls the brain with
  `writeMode: STAGED`.
- `agentLoopService.ts` → renamed `brainService.ts`; same generator shape.
- `src/constants/promptTemplates.ts` → the parts that are used move into
  `graph/prompts.ts`; the rest is deleted.

## 11. Tests the brain must ship with

All with a fake model (the pattern in `tests/agentLoop.test.ts`), no network:

1. Each routing function, each branch.
2. `judge`: the table in 4.9, one test per row.
3. `verify`: empty check list gives `verificationPassed === false`.
4. `contract`: bad JSON twice falls back and still has a non-empty scope.
5. `implement`: a write outside `allowedWriteScope` is refused and the run continues.
6. Whole graph: fake coder that passes on iteration 2 ends `COMPLETE` with `iteration === 2`.
7. Whole graph: fake coder that never changes anything ends `NO_CHANGES`.
8. Resume: stop after `contract`, rebuild the graph, resume, ends `COMPLETE`.
