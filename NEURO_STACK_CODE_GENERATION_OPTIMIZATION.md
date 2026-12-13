# NeuroStack Engineering Optimization Guide
## Unified Standards for Token Efficiency, Intelligent Planning, and Production-Grade Code Generation
### Incorporating Caveman, Gravitas, and Ponytail Methodologies into the NeuroStack Ecosystem

---

## Executive Summary & Architectural Synthesis

NeuroStack is an autonomous, multi-model AI development platform operating over TypeScript, Express, LangChain, LangGraph, and a multi-provider router spanning Google Gemini, Groq, and NVIDIA NIM. Operating an autonomous agent inside real codebases presents three chronic challenges:

1. **Context & Token Inefficiency:** Injecting redundant system rules, uncompressed tool outputs, and conversational pleasantries quickly exhausts tight provider rate limits (e.g., Groq free-tier TPM budgets or NVIDIA NIM context windows), triggering premature model handoffs or context thrashing.
2. **Unstructured & Blind Implementation:** Agents jumping directly into file modifications without strict reconnaissance, explicit write-scope fencing, or hard verification evidence introduce regressions and hallucinated changes.
3. **Overengineering & Code Bloat:** Generating excessive abstractions, unrequested wrappers, speculative configurations, and redundant helper classes balloons maintenance costs and breaks existing codebase patterns.

To permanently resolve these failure modes, NeuroStack synthesizes the core strengths of three battle-tested engineering philosophies:

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                        THE NEUROSTACK ENGINEERING TRI-PILLAR                           │
├──────────────────────────┬─────────────────────────────┬───────────────────────────────┤
│    CAVEMAN DISCIPLINE    │      GRAVITAS RUNTIME       │       PONYTAIL CRAFT          │
│ (Token & Context Density)│(Reliability, Scope & Proof) │ (Lazy Senior Dev Architecture)│
├──────────────────────────┼─────────────────────────────┼───────────────────────────────┤
│ • Zero conversational    │ • Ground before mutating    │ • Smallest complete change    │
│   ceremony / fluff       │ • Strict task contracts &   │ • House patterns beat new code│
│ • High-density imperative  allowed write scope         │ • Platform & stdlib first     │
│   instructions           │ • Evidence hierarchy:       │ • Zero speculative options    │
│ • Payload verbatim       │   compiler > tests > logs   │ • Grep callers before editing │
│ • Progressive disclosure │ • Session failure ledger    │ • One-line tests & checks     │
│ • Dynamic context gating │ • Anti-rationalization gate │ • Explicit `shortcut:` debt   │
└──────────────────────────┴─────────────────────────────┴───────────────────────────────┘
```

This guide defines the mandatory engineering standards, planning protocols, code generation rules, 10-stage execution workflows, and optimized prompt templates required across all NeuroStack agents, tools, and autonomous loops.

---

## Section A: Token Optimization Strategy

### 1. Root Causes of Token Inefficiency in NeuroStack

Analysis of NeuroStack's existing prompt assembly (`contextLoader.ts`, `promptInjector.ts`, `agentLoop.ts`) reveals four major token sinks:

1. **Monolithic Rule Ingestion:** `ContextLoader.loadRules()` unconditionally concatenates `system_rules.md`, `anti_hallucination.md`, `plan_and_grill_guidelines.md`, and `code_generation_guidelines.md` on every single command and loop round, consuming ~4,500 static tokens before the agent reads a single line of user code.
2. **Conversational Ceremony & Fluff:** Standard model outputs spend 150–350 tokens per message on greetings, apologies, restatements of requirements, and generic disclaimers ("Sure! I would be delighted to help you refactor...").
3. **Unbounded Tool Output Ingestion:** Tool responses from `run_command` or `list_directory` frequently dump hundreds of irrelevant lines (e.g., full node_modules listings or verbose build traces) directly into the message transcript.
4. **Context Duplication Across Handoffs:** When the agent loop switches providers (e.g., Gemini to Groq), naive message copying triggers prompt truncation or TPM rate-limit errors because Groq’s char budget is 28,000 characters (~7,000 tokens) compared to Gemini’s 400,000 characters.

---

### 2. The 3-Layer Context Architecture

NeuroStack replaces monolithic prompt dumping with a strict **3-Layer Context Assembly Model** (derived from Gravitas and Caveman):

```
┌─────────────────────────────────────────────────────────────────────────┐
│ Layer 1: Static System Invariants (Cacheable, ~800 tokens)             │
│ • Core agent identity, non-negotiable security boundaries               │
│ • Caveman brevity rule & output schema                                  │
│ • Loaded once per session; shared across identical provider calls       │
├─────────────────────────────────────────────────────────────────────────┤
│ Layer 2: Scoped Task Contract & Policy (~400 - 1,200 tokens)           │
│ • Goal, allowed write scope (whitelist of paths)                       │
│ • Effort tier (Eco / Balanced / Deep), forbidden actions, target tests  │
│ • Grounded codebase touchpoints (exact file paths, interfaces)          │
├─────────────────────────────────────────────────────────────────────────┤
│ Layer 3: Dynamic Context Delta (~500 - 4,000 tokens)                    │
│ • Targeted file excerpts (line-range reads, not entire files)           │
│ • Active failure ledger (`SESSION_FAILURES`) to block repeating traps   │
│ • Recent execution evidence (test output, compiler diagnostics)         │
└─────────────────────────────────────────────────────────────────────────┘
```

---

### 3. Dynamic Context Routing

Never inject guidelines irrelevant to the active command or agent role. The context loader must evaluate the execution intent before assembling messages:

| Command / Context | Loaded Context Components | Omitted Context (Pruned) | Token Savings |
| :--- | :--- | :--- | :--- |
| **`@AGENT` / Coding Loop** | `system_rules.md` (compact), `code_generation_guidelines.md`, Task Spec | `plan_and_grill_guidelines.md`, Git PR guidelines | ~55% reduction |
| **`@PLAN` / `@GRILL`** | `plan_and_grill_guidelines.md`, Architecture conventions | Code generation rules, shell/tool execution rules | ~60% reduction |
| **`@CREATE_PR` / Git Ops** | Git workflow rules, PR conventions | Code generation guidelines, LangGraph state docs | ~75% reduction |
| **Subagent Recon / Explore** | Read-only rules, codebase directory map | Implementation rules, test writing standards | ~70% reduction |

---

### 4. Caveman Payload & Communication Discipline

All NeuroStack agents must enforce the Caveman protocol for internal agent-to-agent reasoning, tool execution status, and user-facing summaries:

1. **Answer First:** Deliver the payload or direct response in the first line. Place reasoning and next steps secondary.
2. **Kill Ceremony:** Strip all greetings ("Hello", "Certainly"), pleasantries, apologies ("I apologize for the mistake"), hedging ("I think this might work"), and conversational sign-offs.
3. **Concise Phrasing:** Use direct imperative language. Replace `"I have implemented a solution that modifies the function"` with `"Fixed function signature in auth.ts"`.
4. **Articles Optional:** In status updates and tool logs, eliminate non-essential articles (`a`, `an`, `the`).
5. **Payload Verbatim:** Code blocks, file paths, shell commands, stack traces, and numerical metrics must remain byte-for-byte exact. Never abbreviate or summarize a code diff or error trace.
6. **Bounded Tool Runs:** When emitting tool logs, state only target and result: `read: src/auth.ts (lines 20-45) -> PASS`.

---

### 5. Progressive Disclosure Reconnaissance

Never dump an entire file into context when a snippet satisfies the requirement:

```
[WRONG: Reading full file (1,800 lines = ~18,000 tokens)]
Agent calls: read_file("src/services/folderAgentService.ts")

[CORRECT: Progressive Disclosure (~450 tokens)]
Step 1: run_command("grep -n 'runAgentLoop' src/services/folderAgentService.ts")
Output: 8: import { runAgentLoop } from '../llm/agentLoop.js';
        149: export async function startFolderAgent(...) { ... runAgentLoop(...) }
Step 2: read_file("src/services/folderAgentService.ts", startLine: 145, endLine: 180)
```

**Rules for Progressive Disclosure:**
- Use ripgrep / grep to pinpoint target line numbers before reading.
- Read only the target function, its surrounding boundary (10 lines before/after), and its interface export.
- Expand context to callers only if behavior, return types, or arguments change.

---

### 6. Provider-Aware Transcript Compaction

In `src/llm/agentLoop.ts`, memory compaction must not be a blunt string slice. It must preserve critical engineering checkpoints:

```typescript
// Compact representation of historical rounds for low-budget providers (e.g. Groq)
export interface CompactRoundSummary {
  round: number;
  filesModified: string[];
  mutationsAttempted: string[];
  failuresEncountered: string[];
  currentVerdict: 'PASS' | 'FAIL' | 'IN_PROGRESS';
}
```

When truncating or summarizing message history:
- **Never summarize the initial Task Contract** (Layer 2).
- **Prune completed tool observations** (e.g., massive stdout logs from passing builds). Keep only the status line: `build: TypeScript compiled clean (0 errors)`.
- **Retain the last 2 rounds verbatim** so the model maintains recent context for active debugging.
- **Log failure reasons in the `SESSION_FAILURES` ledger** so a compacted history cannot cause the model to repeat a failed attempt.

---

## Section B: Intelligent Task Planning

### 1. Pre-Implementation Reconnaissance & Grounding

The most destructive agent failure is mutating code based on assumptions. NeuroStack enforces the Gravitas invariant: **Ground before mutating.**

Before modifying or creating any file, an agent must establish three grounded anchors:
1. **Target Inspection:** Read the existing implementation, imports, and exports. Never assume a file export or signature matches common conventions.
2. **Caller Mapping:** Grep the entire repository for every reference to the function, class, or type being altered.
3. **Test Discovery:** Identify existing tests asserting against the target code. If no tests exist, identify how the target code is exercised in runtime execution.

---

### 2. Task Contracts & Scope Fencing

Before mutating the repository, the agent must generate and hold an in-memory or persisted `TaskContract`:

```json
{
  "taskId": "task-auth-timeout-fix",
  "effortTier": "balanced",
  "goal": "Increase session token expiry from 15m to 60m and add refresh rotation",
  "allowedWriteScope": [
    "src/config/authConfig.ts",
    "src/services/authService.ts",
    "tests/authService.test.ts"
  ],
  "forbiddenScope": [
    "src/database/migrations/*",
    "src/web/middleware/authMiddleware.ts"
  ],
  "acceptanceCriteria": [
    "TOKEN_EXPIRY constant set to 3600 in authConfig.ts",
    "rotateToken method returns new token pair and revokes old pair",
    "Existing session tests pass without regressions",
    "New unit test verifies token rotation revokes old token"
  ],
  "requiredValidators": [
    "npm run build",
    "npm test -- tests/authService.test.ts"
  ]
}
```

**Scope Fencing Rule:** Any file tool operation (`write_file`, `delete_file`) targeting a path outside `allowedWriteScope` is rejected immediately. If unexpected dependencies require modifications outside the scope, the agent must explicitly pause, update the contract, and log the reason.

---

### 3. Effort Profiling & Tier Classification

Not all coding tasks warrant deep architectural reviews. NeuroStack defines three operational tiers:

| Tier | Characteristics | Planning Protocol | Verification Protocol | Delegation |
| :--- | :--- | :--- | :--- | :--- |
| **Tier 0 (Eco / Direct)** | • 1 file changed<br>• < 30 lines modified<br>• Localized bug / typo / constant update<br>• Zero external caller impact | Inline direct plan (1–3 sentences). No subagents. | Targeted compiler check or single test run. | None. Single agent execution. |
| **Tier 1 (Balanced)** | • 2–5 files changed<br>• New feature / API endpoint / refactor<br>• Moderate caller impact<br>• Existing tests present | Formal Task Contract. Subtask breakdown (2–5 steps). | Full neighborhood test suite + TypeScript compile. | Optional read-only explorer subagent. |
| **Tier 2 (Deep / Critical)** | • > 5 files or schema changes<br>• Auth, security, billing, data storage<br>• Breaking interface alterations<br>• High blast radius | Formal Task Contract + Adversarial Critique + User Checkpoint. | Full test suite + lint + build + explicit regression check. | Spawns dedicated review/verification subagent. |

---

### 4. Anti-Rationalization Defense

AI models rationalizing unverified code is the leading cause of broken builds. NeuroStack codifies Gravitas's Anti-Rationalization guards into non-negotiable rules:

| Model Rationalization (Prohibited) | Required Grounded Behavior |
| :--- | :--- |
| *"This change should fix the issue."* | **Banned.** "Should" is not evidence. Execute the test and provide actual terminal output. |
| *"I have inspected the code and it looks correct."* | **Banned.** Reading code is recon, not verification. Verification requires executable proof. |
| *"Tests pass with one unrelated failure."* | **Banned.** If any test fails, verdict is `FAIL`. Zero tolerance for selective reporting. |
| *"The plan stated line 45 has the variable."* | **Banned.** Never edit based on plan memory. Read the target lines immediately prior to editing. |
| Retrying the same failed fix with minor syntax tweaks. | **Banned.** If an attempt fails, log it to `SESSION_FAILURES`. Exact or near-identical retries are blocked. |

---

## Section C: Code Generation Standards

### 1. Ponytail's "Smallest Complete Change" Priority Ladder

NeuroStack agents must adhere to the principle: **The best code is the code never written.** Solve the complete requirement with the minimum new code:

```
                      ┌────────────────────────────────────────┐
                      │ 1. Does this feature need to exist?    │
                      │    (Reject speculative YAGNI requests) │
                      └───────────────────┬────────────────────┘
                                          │ YES
                      ┌───────────────────▼────────────────────┐
                      │ 2. Does the repo already have a helper?│
                      │    (Reuse existing codebase utilities) │
                      └───────────────────┬────────────────────┘
                                          │ NO
                      ┌───────────────────▼────────────────────┐
                      │ 3. Can the platform / stdlib do this?  │
                      │    (Use native Node.js / JS APIs)      │
                      └───────────────────┬────────────────────┘
                                          │ NO
                      ┌───────────────────▼────────────────────┐
                      │ 4. Can an installed dependency do it?  │
                      │    (Never add new dependencies)        │
                      └───────────────────┬────────────────────┘
                                          │ NO
                      ┌───────────────────▼────────────────────┐
                      │ 5. Minimum surgical implementation     │
                      │    (Shortest readable, typed diff)     │
                      └────────────────────────────────────────┘
```

---

### 2. NeuroStack TypeScript & ESM Engineering Invariants

All code generated for the NeuroStack repository must conform strictly to the project's established conventions (as enforced in `AGENTS.md`):

1. **Native ESM Mandatory:** Every relative local import must explicitly end with the `.js` extension:
   ```typescript
   // CORRECT
   import { config } from '../config/index.js';
   import { BaseAppError } from '../errors/baseAppError.js';

   // WRONG — Breaks NodeNext ESM runtime
   import { config } from '../config';
   import { BaseAppError } from '../errors/baseAppError';
   ```

2. **Strict Type Safety (No `any`):**
   - Use `unknown` for arbitrary inputs, narrowing with type guards or `instanceof Error`.
   - Never use `catch (error: any)`. Always use:
     ```typescript
     catch (error: unknown) {
       const message = error instanceof Error ? error.message : String(error);
       const stack = error instanceof Error ? error.stack : undefined;
       log.error('Operation failed', { source: 'authService#login', error: message, stack });
     }
     ```

3. **Domain Error Hierarchy:** Extend `BaseAppError` for domain-specific failures:
   ```typescript
   export class SessionValidationError extends BaseAppError {
     constructor(detail: string, context?: Record<string, unknown>) {
       super(`Session validation failed: ${detail}`, 'SESSION_VALIDATION_ERROR', 400, true, context);
     }
   }
   ```

4. **Structured Winston Logging:** Never use `console.log`. Always include a `source: 'moduleName#methodName'` payload:
   ```typescript
   log.info('Session refreshed successfully', {
     source: 'sessionService#refreshSession',
     sessionId,
     durationMs: Date.now() - startTime,
   });
   ```

5. **Small, Focused Functions:**
   - Maximum 30 lines per function.
   - Maximum 3 levels of nested indentation.
   - Use early returns (`guard clauses`) to minimize branching.
   - Single responsibility: separate data transformation from I/O and orchestration.

---

### 3. Technical Debt Protocol & the `shortcut:` Annotation

When an agent must implement a constrained solution to keep a change surgical and avoid deep refactoring, it must explicitly record the debt:

```typescript
// shortcut: in-memory cache lacks distributed eviction, upgrade to Redis when multi-instance deployed
private sessionCache = new Map<string, SessionData>();
```

**Debt Rules:**
- The annotation must follow: `// shortcut: <the limit>, <when to upgrade>`.
- Never use a shortcut to bypass input validation at trust boundaries, security controls, or data persistence integrity.
- Every shortcut must be surfaced in the final execution summary under the Debt Ledger.

---

## Section D: Standardized 10-Stage Implementation Workflow

Every autonomous coding operation in NeuroStack must execute through this 10-stage disciplined pipeline:

```
  1. Ingestion    ──► 2. Recon        ──► 3. Fanout       ──► 4. Contract    ──► 5. Decompose
  (Clarify & Tier)    (Search & Read)     (Grep Callers)      (Scope & Gates)    (Subtasks)
                                                                                       │
  10. Summary    ◄── 9. Review       ◄── 8. Anti-Rat     ◄── 7. Evidence    ◄── 6. Execute
  (Caveman Proof)    (Ponytail Lean)     (Blast Check)       (Build & Tests)    (Surgical Diff)
```

### Stage 1: Requirement Ingestion & Tier Triage
- Parse user prompt. Strip conversational filler.
- Identify ambiguities. If core intent or safety is ambiguous, ask at most 2 direct, clarifying questions before acting.
- Classify effort tier: `Tier 0` (Direct), `Tier 1` (Balanced), or `Tier 2` (Deep).

### Stage 2: Codebase Reconnaissance & Grounding
- Search first: use `grep` or file listing to identify relevant directories and files.
- Read exact target files and active interfaces. Do not assume file state from previous sessions.
- Read existing unit/integration tests covering the area.

### Stage 3: Dependency & Blast Radius Analysis
- Grep for all callers of target functions, classes, or types across `src/` and `tests/`.
- Determine whether data shapes, function signatures, or error contracts change.
- List all external callers that must be updated synchronously.

### Stage 4: Task Contract Formulation
- Define `allowedWriteScope` (whitelist of files).
- Establish acceptance criteria (observable outcomes).
- Declare required verification gates (`npm run build`, specific test files).

### Stage 5: Step Decomposition & User Checkpoints
- Break work into 2–6 atomic subtasks.
- If task is `Tier 2`, pause and present the implementation plan for user confirmation. If `Tier 0` or `Tier 1`, proceed autonomously.

### Stage 6: Incremental Surgical Implementation
- Apply modifications using surgical string replacement or complete file writes.
- Adhere strictly to the "Smallest Complete Change" ladder.
- Maintain existing codebase style, casing, imports, and logger formats.
- Respect `allowedWriteScope` bounds.

### Stage 7: Evidence-Backed Validation
- Run TypeScript compiler: verify zero new type diagnostics.
- Run project test runner on the target test suite.
- Capture raw terminal stdout/stderr as proof.

### Stage 8: Anti-Rationalization & Regression Verification
- Run callers' test suites or full project build to ensure zero regressions across the blast radius.
- Verify edge cases: empty inputs, `null`, boundary numbers, timeouts.
- If failure occurs: log to `SESSION_FAILURES`, diagnose root cause, adjust strategy, and re-test. Never retry byte-identical mutations.

### Stage 9: Ponytail Code & Scope Review
- Audit the final diff:
  - Did we introduce any unused variable, dead export, or speculative option?
  - Can any helper function be collapsed into an existing utility?
  - Are all errors properly typed and logged?
  - Is every shortcut marked with `// shortcut:`?
- Calculate net lines changed (`Lean delta: -N lines`).

### Stage 10: Caveman Evidence Summary
- Emit the final completion report strictly adhering to the Caveman + Gravitas summary template:
  - **What Changed:** Exact files, lines, and behavioral delta.
  - **Evidence:** Verbatim compiler and test output (exit code, pass counts).
  - **Why:** 1-sentence architectural justification.
  - **Debt Ledger:** Any `shortcut:` annotations introduced.
  - **Not Checked / Risks:** Explicit declaration of anything unverified.

---

## Section E: Prompt Template Optimization

Below are 10 production-ready, token-optimized prompt templates engineered for NeuroStack. Each template follows the 3-layer architecture, removes conversational ceremony, enforces grounding, and demands executable proof.

---

### Template 1: Requirement Analysis & Scope Triage (`REQUIREMENT_ANALYSIS_PROMPT`)

```markdown
Role: Technical Scope Architect.
Task: Analyze requirement, classify effort tier, define scope boundaries.
Instruction: Zero ceremony. No conversational filler. Respond ONLY in the specified schema.

Input Requirement:
{USER_REQUIREMENT}

Project Stack Context:
{DETECTED_STACK}

Analysis Schema:
## 1. Intent & Non-Goals
- Core Objective: [1 imperative sentence]
- Deliberate Non-Goals (YAGNI): [What will NOT be built or touched]

## 2. Effort Tier & Justification
- Tier: [Tier 0 (Direct) | Tier 1 (Balanced) | Tier 2 (Deep)]
- Justification: [Files affected, blast radius, security implications]

## 3. Ambiguities & Blockers
- [List critical unknowns blocking implementation, or "None - Ready to Plan"]

## 4. Scope Whitelist
- Candidate Files: [List of paths]
- Forbidden Zones: [Files strictly off-limits]
```

---

### Template 2: Codebase Exploration & Reconnaissance (`CODEBASE_EXPLORATION_PROMPT`)

```markdown
Role: Read-Only Codebase Investigator.
Task: Explore codebase for target symbols, verify existing patterns, locate test coverage.
Rules:
1. Ground truth only. Never assume file existence or imports.
2. Progressive disclosure: grep symbols first, read line slices second.
3. Zero mutations allowed.

Target Symbols / Keywords:
{TARGET_SYMBOLS}

Exploration Target Directory:
{TARGET_DIR}

Output Schema:
## 1. Grounded Findings
- Target File: `{FILE_PATH}` (lines {START}-{END})
  - Signature / Structure: `{EXACT_SNIPPET}`
  - Existing Conventions Observed: [Import style, error handling pattern, logging]

## 2. Caller Fanout (Blast Radius)
- Callers:
  - `{CALLER_FILE_1}`:line {LINE} -> calls `{SYMBOL}`
  - `{CALLER_FILE_2}`:line {LINE} -> calls `{SYMBOL}`

## 3. Existing Verification Harness
- Test File: `{TEST_FILE_PATH}`
- Existing Assertions: [Key assertions currently tested]
- Missing Test Coverage: [Edge cases not tested]
```

---

### Template 3: Implementation Planning & Task Contract (`TASK_PLANNING_PROMPT`)

```markdown
Role: Senior Staff Engineer.
Task: Formulate strict, executable Task Contract.
Rules:
1. Smallest complete change. Reuse existing house components.
2. Every modification must be bounded by allowed_write_scope.
3. Every step must have a deterministic acceptance criterion.

Requirement:
{PARSED_REQUIREMENT}

Reconnaissance Summary:
{RECON_SUMMARY}

Output Schema:
```json
{
  "taskId": "{TASK_ID}",
  "tier": "Tier 1",
  "allowedWriteScope": [
    "path/to/target.ts",
    "tests/target.test.ts"
  ],
  "forbiddenScope": [
    "src/database/*",
    "src/config/*"
  ],
  "steps": [
    {
      "step": 1,
      "file": "path/to/target.ts",
      "action": "modify",
      "description": "Add token rotation logic reusing tokenUtil.ts",
      "verification": "npm run build"
    },
    {
      "step": 2,
      "file": "tests/target.test.ts",
      "action": "modify",
      "description": "Add regression unit test for token rotation expiry",
      "verification": "npm test -- tests/target.test.ts"
    }
  ],
  "acceptanceCriteria": [
    "Zero TypeScript compiler errors under strict mode",
    "All unit tests in tests/target.test.ts pass",
    "Zero regressions in caller tests"
  ]
}
```
```

---

### Template 4: Step-by-Step Code Generation (`CODE_GENERATION_PROMPT`)

```markdown
Role: Senior TypeScript Backend Engineer.
Task: Generate surgical, production-ready TypeScript code for Step {STEP_NUMBER} of {TOTAL_STEPS}.
Invariants (Non-Negotiable):
1. Native ESM: All local relative imports MUST end with `.js` extension.
2. Strict Typing: Zero `any`. Use `unknown` with `instanceof Error` narrowing.
3. Logger: Use Winston child logger with `{ source: 'module#method' }`. No console.log.
4. Errors: Extend domain BaseAppError.
5. Scope: Touch ONLY files in allowedWriteScope: {ALLOWED_WRITE_SCOPE}.
6. Completeness: No placeholders, no `// TODO`, no `...rest of code`. Complete drop-in code.
7. YAGNI: Smallest complete change. No unrequested options, wrappers, or abstractions.

Task Step:
{STEP_SPEC}

Target File Current State:
{CURRENT_FILE_CONTENT_SLICE}

Output Format:
Emit the exact drop-in replacement or surgical file content within a single fenced TypeScript block.
Follow immediately with:
## Decision Record
- Action: [Exact mutation made]
- Reason: [Why this approach was chosen]
- Shortcut Debt: [None | "shortcut: <limit>, <upgrade condition>"]
```

---

### Template 5: Bug Fixing & Root-Cause Debugging (`BUG_FIX_DEBUG_PROMPT`)

```markdown
Role: Diagnostic Systems Engineer.
Task: Identify root cause of failure, log to failure ledger, apply minimum surgical fix.
Rules:
1. Anti-Rationalization: Never say "this should fix it". Provide mechanical diagnosis.
2. No Repeat Failures: Inspect SESSION_FAILURES. Do NOT retry approaches that already failed.
3. Root Cause vs Symptom: Fix root cause in shared logic, not patch in individual callers.

Error Trace & Failing Output:
{ERROR_TRACE}

Relevant Code Context:
{RELEVANT_CODE_SLICES}

Prior Failed Attempts (SESSION_FAILURES):
{SESSION_FAILURES}

Output Schema:
## 1. Mechanical Diagnosis
- Failing Assertion / Error: [Exact error text]
- Root Cause: [Exact line and condition causing failure]
- Why Prior Attempts Failed: [Analysis of failed attempts]

## 2. Surgical Correction
```typescript
// Complete corrected function or block
```

## 3. Failure Ledger Update
- Logged Attempt: [Summary of what did not work and why to prevent recurrence]
```

---

### Template 6: Lean Refactoring & Debt Reduction (`REFACTORING_PROMPT`)

```markdown
Role: Ponytail Senior Refactoring Specialist.
Task: Remove code bloat, eliminate duplicate logic, align with house patterns.
Rules:
1. Zero net feature addition.
2. Deletion beats addition. Target net negative line count.
3. Preserve all existing error handling, security checks, and trust boundary validations.
4. Grep all callers before altering function signatures.

Target Files:
{TARGET_FILES}

Refactoring Objective:
{REFACTOR_GOAL}

Output Schema:
## 1. Bloat & Duplication Audit
- Redundant Abstraction: [Identified wrapper / duplicate helper]
- Native / House Replacement: [Existing house helper or standard API to reuse]

## 2. Refactored Code
[Surgical replacement code with ESM .js imports and strict types]

## 3. Lean Metric
- Lines Deleted: {LINES_DELETED}
- Lines Added: {LINES_ADDED}
- Net Delta: {NET_DELTA} lines
```

---

### Template 7: Senior Code & Blast-Radius Review (`CODE_REVIEW_PROMPT`)

```markdown
Role: Principal Code Reviewer (PonyTail + Gravitas).
Task: Rigorous review of uncommitted changeset against production reliability standards.
Review Hierarchy:
1. Correctness & Edge Cases (null, undefined, empty collections, async race conditions).
2. Security & Boundaries (path traversal, input validation with Zod, secret exposure).
3. Scale & Performance (O(N^2) in loops, unbounded in-memory caches, unhandled promises).
4. Blast Radius (broken callers across repo, signature mismatches).
5. Lean & YAGNI (speculative code, unneeded wrappers, dead imports).

Changeset Diff:
{GIT_DIFF}

Caller Context:
{CALLER_SNIPPETS}

Output Schema:
What this change does: [1-2 sentences. No fluff.]

## Must Fix (Blockers)
1. **[Issue Title]** (`path/to/file.ts:L{LINE}`)
   - Problem: [Concrete failing input or race condition]
   - Fix: [Smallest complete fix]
   - Consequence if skipped: [Data loss, crash, security breach]

## Should Fix (Quality & Debt)
[List missing tests, unnecessary abstractions, or unhandled edge cases]

## Lean Optimization
[Opportunities to delete code or reuse existing house helpers]

Verdict: [Ship | Fix Blockers First]
Lean Delta: [+/- N lines]
Not Checked: [What could not be verified in this session]
```

---

### Template 8: Test Generation & Regression Assertion (`TEST_GENERATION_PROMPT`)

```markdown
Role: Quality Verification Engineer.
Task: Generate minimal, high-leverage unit or integration tests for target code.
Rules:
1. One strong test beats ten redundant tests.
2. Test observable behavior and failure edge cases, not internal private state.
3. Adhere to project test runner (e.g. Vitest / Jest) and ESM imports.
4. Include at least: 1 happy path, 1 boundary condition, 1 error condition.

Target Implementation & Interface:
{TARGET_CODE_INTERFACE}

Known Edge Cases:
{EDGE_CASES}

Output Schema:
```typescript
// Complete, runnable test file contents
import { describe, it, expect, beforeEach } from 'vitest';
// ESM relative imports with .js
import { TargetService } from '../src/services/targetService.js';

describe('TargetService', () => {
  // Minimal, high-impact assertions
});
```
```

---

### Template 9: Performance Optimization & Scale Review (`PERFORMANCE_OPT_PROMPT`)

```markdown
Role: Performance Systems Engineer.
Task: Eliminate latency bottlenecks, N+1 executions, and memory leaks.
Rules:
1. Measure before optimizing: identify algorithmic complexity (O(N) vs O(N^2)).
2. Concurrency: Replace sequential async loops with `Promise.all` where independent.
3. Memory: Ensure Maps/Sets have eviction bounds or cleanup lifecycles.
4. Smallest intervention: prefer native V8 optimizations over complex caching layers.

Target Code & Hot Path:
{HOT_PATH_CODE}

Observed Metrics / Profiling Data:
{PROFILING_DATA}

Output Schema:
## 1. Bottleneck Analysis
- Critical Path: [Function or loop name]
- Computational / I/O Complexity: [Before vs After complexity]
- Root Inefficiency: [Sequential awaiting, redundant parsing, memory leak]

## 2. Optimized Implementation
[Surgical TypeScript code replacement]

## 3. Expected Impact
- Latency / Memory Delta: [Expected percentage reduction]
- Tradeoffs: [Memory vs CPU tradeoffs accepted]
```

---

### Template 10: Final Implementation Validation & Evidence Report (`FINAL_VALIDATION_PROMPT`)

```markdown
Role: Release Verification Auditor (Caveman + Gravitas).
Task: Audit completed work against Task Contract, capture verbatim evidence, declare verdict.
Rules:
1. Zero assumptions. If a command was not executed, you cannot claim it passed.
2. Output must be terse, dense, and objective.

Task Contract:
{TASK_CONTRACT}

Terminal Execution Logs:
{RAW_COMMAND_OUTPUTS}

Output Schema:
## What Changed
- Files Modified: [List with line counts]
- Behavior Delta: [1-2 sentences on functional change]

## Evidence
```terminal
{VERBATIM_COMPILER_OUTPUT}
{VERBATIM_TEST_OUTPUT}
```
VERDICT: [PASS | FAIL - with exact failure reason]

## Why
[1 sentence on architectural justification]

## Debt Ledger
- [List any `shortcut:` comments introduced, or "None"]

## Not Checked
- [Explicitly state any unverified boundary or "All declared criteria verified"]
```

---

## Section F: NeuroStack Integration Strategy

This section specifies the exact modifications required to embed these standards into the existing NeuroStack codebase without breaking architecture or adding unnecessary dependencies.

```
┌──────────────────────────────────────────────────────────────────────────────┐
│                    NEUROSTACK INTEGRATION TOUCHPOINTS                        │
├────────────────────────────────┬─────────────────────────────────────────────┤
│ 1. Rule & Guideline Context     │ context/rules/system_rules.md               │
│    (Global Engineering Rules)  │ context/rules/anti_hallucination.md         │
│                                │ context/agents/code_generation_guidelines.md│
├────────────────────────────────┼─────────────────────────────────────────────┤
│ 2. Context Service Layer       │ src/services/contextService.ts              │
│    (Dynamic Scoped Loading)    │ src/memory/contextLoader.ts                 │
│                                │ src/memory/promptInjector.ts                │
├────────────────────────────────┼─────────────────────────────────────────────┤
│ 3. Autonomous Loop Engine      │ src/llm/agentLoop.ts                        │
│    (Contracts, Budgets, Ledger)│ src/services/folderAgentService.ts          │
│                                │ src/services/stateStore.ts                  │
├────────────────────────────────┼─────────────────────────────────────────────┤
│ 4. Command Handlers            │ src/commands/handlers/agentHandler.ts        │
│    (Interactive Planning)      │ src/commands/handlers/planHandler.ts         │
└────────────────────────────────┴─────────────────────────────────────────────┘
```

---

### 1. Global Engineering Instructions Update

Update the core context Markdown files to establish the Tri-Pillar standard across all commands:

#### A. `context/rules/system_rules.md`
- Embed the Caveman brevity mandate: strip conversational fluff, answer first, keep payload byte-exact.
- Embed the Gravitas Ground-Before-Mutate invariant: mandatory inspection of files, tests, and callers before write tools are invoked.
- Embed the Ponytail priority ladder: smallest complete change, house patterns first, standard library second, zero speculative features.

#### B. `context/rules/anti_hallucination.md`
- Add anti-rationalization rules: forbid "this should work", ban reading as a substitute for running tests, block exact-retry loops.
- Add import hallucination rule: every relative import must be verified on disk and must end with `.js`.

#### C. `context/agents/code_generation_guidelines.md`
- Add mandatory `shortcut: <the limit>, <when to upgrade>` annotation format.
- Add strict caller fanout audit: grep callers before modifying any shared signature.
- Add single-responsibility limits: max 30 lines, max 3 indent levels, early returns.

---

### 2. Context & Prompt Assembly Refactoring

Modify `src/memory/contextLoader.ts` and `src/services/contextService.ts` to implement dynamic context selection:

```typescript
// Proposed Enhancement for src/memory/contextLoader.ts
export class ContextLoader {
  // Load only the rules relevant to the specific active command/role
  public async loadScopedRules(command: CommandName): Promise<string> {
    const systemRules = await this.readFileSafe(
      path.join(config.context.basePath, 'rules', 'system_rules.md')
    );
    const antiHallucination = await this.readFileSafe(
      path.join(config.context.basePath, 'rules', 'anti_hallucination.md')
    );

    const rules = [systemRules, antiHallucination];

    // Conditionally load code generation guidelines ONLY for coding commands
    if (command === CommandName.AGENT || command === CommandName.REVIEW) {
      const codeGuidelines = await this.readFileSafe(
        path.join(config.context.basePath, 'agents', 'code_generation_guidelines.md')
      );
      rules.push(codeGuidelines);
    }

    // Conditionally load plan guidelines ONLY for planning/grilling
    if (command === CommandName.PLAN || command === CommandName.GRILL) {
      const planGuidelines = await this.readFileSafe(
        path.join(config.context.basePath, 'rules', 'plan_and_grill_guidelines.md')
      );
      rules.push(planGuidelines);
    }

    return rules.filter(Boolean).join('\n\n');
  }
}
```

---

### 3. Agent Loop & Folder Agent Enhancements

Enhance `src/services/folderAgentService.ts` and `src/llm/agentLoop.ts` with:

1. **Task Contract Enforcement:** Before starting tool rounds, `decomposeTask` must populate `allowedWriteScope` inside `.neurostack/plan.json`. Mutating file tools (`write_file`, `delete_file`) must check their target path against this whitelist.
2. **Session Failure Ledger (`SESSION_FAILURES`):** Maintain an in-memory or persisted list of failed tool calls and error messages in `StateStore`. Inject this ledger into Layer 3 of subsequent rounds to stop repetition loops.
3. **Provider-Aware Compaction:**
   - Groq budget (28,000 chars): Compress aggressive transcript history down to 1 recent round + compact summary + failure ledger.
   - NVIDIA / Gemini: Retain up to 3 recent rounds with full tool pairing.
4. **Tool Result Bounding:** Ensure `runCommandTool` truncates outputs exceeding 4,000 characters by preserving the top 20 lines (command + start) and bottom 40 lines (test summary/error stack), dropping the redundant middle.

---

### 4. Classification of Standards: Mandatory vs Optional

To maintain agile developer workflows without suffocating minor changes, NeuroStack establishes clear categorization:

| Standard / Practice | Status | Scope of Enforcement |
| :--- | :--- | :--- |
| **Native ESM (`.js` imports)** | **MANDATORY** | All TypeScript files across the codebase. |
| **Strict Type Safety (Zero `any`)** | **MANDATORY** | All new or modified TypeScript code. |
| **Ground Before Mutating** | **MANDATORY** | All agent code modifications and file writes. |
| **Caveman Output (Kill Fluff)** | **MANDATORY** | All agent status responses, summaries, and tool logs. |
| **Structured Winston Logging** | **MANDATORY** | All server, service, tool, and handler logic. |
| **Executable Evidence Verification** | **MANDATORY** | All implementation completion declarations. |
| **Formal JSON Task Contract** | **MANDATORY for Tier 1 & 2** | Optional for Tier 0 (trivial one-line fixes). |
| **Adversarial Critique & Checkpoint** | **MANDATORY for Tier 2** | Not required for Tier 0 or Tier 1. |
| **`shortcut:` Debt Annotation** | **MANDATORY** | Whenever intentional debt/simplification is chosen. |
| **Subagent Delegation** | **OPTIONAL** | Only when exploration or impact analysis requires isolation. |

---

## Section G: Before-and-After Comparisons & Empirical Impact

### Comparison 1: Context Assembly & Token Ingestion

#### Existing Approach (Monolithic Dump)
- Every user query triggers unconditional loading of `system_rules.md` (600 tokens), `anti_hallucination.md` (400 tokens), `plan_and_grill_guidelines.md` (1,200 tokens), `code_generation_guidelines.md` (1,800 tokens), and `learned_patterns.md` (500 tokens).
- **Initial Prompt Token Cost:** ~4,500 tokens per round.
- **Impact on Groq (12k TPM):** Context limit exceeded within 2–3 rounds, triggering emergency handoffs and model failures.

#### Optimized Approach (3-Layer Scoped Assembly)
- System invariants cached (Layer 1, ~750 tokens). Scoped rules loaded dynamically based on active command. Tier 0/1 tasks load only target slices.
- **Initial Prompt Token Cost:** ~1,100 tokens per round.
- **Token Reduction:** **75.5% savings on input tokens.**

---

### Comparison 2: Conversational Fluff vs Caveman Precision

#### Inefficient Model Response (284 tokens)
> "Hello! I would be delighted to assist you with updating the session timeout setting. I have carefully reviewed the codebase and identified that the session timeout is currently configured in `src/config/auth.ts`. I went ahead and changed the value from 5000ms to 30000ms as you requested. Additionally, I took the liberty of creating a new helper function to format milliseconds into readable strings in case you want to display this in the UI later. Please review the changes below and let me know if you would like me to proceed with running the test suite or if you have any questions!"

#### Optimized Caveman Response (62 tokens)
> ## What Changed
> - `src/config/auth.ts`: updated `SESSION_TIMEOUT_MS` from `5_000` to `30_000`.
>
> ## Evidence
> `npm test -- tests/auth.test.ts` -> 12/12 PASS.
>
> VERDICT: PASS
>
> ## Why
> Fixes premature 5-second logout requested in task.
>
> ## Not Checked
> UI display components (out of scope).

- **Token Reduction:** **78.1% output token savings**, zero ambiguity, instant readability.

---

### Comparison 3: Overengineering vs Ponytail "Smallest Complete Change"

#### Overengineered Implementation (Bloated, 58 lines)
```typescript
// Speculative generic wrapper created for a simple cache requirement
export interface ICacheStrategy<K, V> {
  get(key: K): Promise<V | null>;
  set(key: K, value: V, ttl?: number): Promise<void>;
  invalidate(key: K): Promise<boolean>;
}

export class MemoryCacheStrategy<K, V> implements ICacheStrategy<K, V> {
  private store = new Map<K, { value: V; expiresAt: number }>();
  public async get(key: K): Promise<V | null> {
    const entry = this.store.get(key);
    if (!entry || Date.now() > entry.expiresAt) return null;
    return entry.value;
  }
  public async set(key: K, value: V, ttl: number = 60000): Promise<void> {
    this.store.set(key, { value, expiresAt: Date.now() + ttl });
  }
  public async invalidate(key: K): Promise<boolean> {
    return this.store.delete(key);
  }
}

export class UserSessionCacheService {
  constructor(private strategy: ICacheStrategy<string, SessionData> = new MemoryCacheStrategy()) {}
  // ... another 25 lines of wrapper methods
}
```

#### Ponytail Minimalist Implementation (Clean, 14 lines)
```typescript
// shortcut: in-memory Map lacks TTL eviction, upgrade to Redis if multi-process clustering added
const sessionStore = new Map<string, SessionRecord>();

export function getSession(sessionId: string): SessionRecord | undefined {
  return sessionStore.get(sessionId);
}

export function saveSession(sessionId: string, session: SessionRecord): void {
  sessionStore.set(sessionId, session);
}

export function removeSession(sessionId: string): boolean {
  return sessionStore.delete(sessionId);
}
```

- **Analysis:** The overengineered version introduced an unused generic interface, asynchronous overhead on synchronous memory operations, and 44 redundant lines of code that require ongoing testing and maintenance. The Ponytail version satisfies the exact requirement using native platform primitives, clear naming, and explicit debt tracking.

---

### Comparison 4: Unstructured Loop vs Contract & Evidence Loop

| Execution Phase | Legacy Unstructured Approach | Optimized Contract & Evidence Workflow |
| :--- | :--- | :--- |
| **Initial Action** | Agent starts modifying files immediately based on fuzzy prompt text. | Agent performs progressive recon, discovers tests, checks callers, and emits Task Contract. |
| **Scope Boundary** | Agent freely modifies 6 different files, including database models and UI templates. | Agent strictly bounded by `allowedWriteScope`. Unauthorized edits rejected by tool harness. |
| **Handling Failure** | Agent encounters a test failure and repeatedly edits the same file 4 times with minor syntax variations. | Agent logs failure to `SESSION_FAILURES`, reviews root cause, alters strategy, or escalates. |
| **Completion Proof** | Agent declares: *"I have implemented the code and it should work properly."* | Agent provides verbatim terminal output of compiler and test pass count: `VERDICT: PASS`. |

---

## Conclusion & Operational Mandate

By unifying **Caveman's context efficiency**, **Gravitas's verifiable discipline**, and **Ponytail's architectural minimalism**, NeuroStack transforms its agent ecosystem into an elite, highly reliable engineering engine.

### Core Commandments for NeuroStack Agents:
1. **Never guess what you can read. Never claim what you cannot prove.**
2. **The best code is the code never written. Solve the whole problem with the least new code.**
3. **Keep tokens dense, communication direct, and code production-ready.**
4. **Ground before mutating, fence write scope, and verify with executable evidence.**

---
*Document Version: 1.0.0*  
*Target Repository: Project NeuroStack (`e:\Neuro-Stack`)*  
*Authors: NeuroStack Core Engineering Architecture Group*
