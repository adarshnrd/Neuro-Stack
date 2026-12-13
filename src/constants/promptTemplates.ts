/**
 * High-density, token-optimized prompt templates for NeuroStack agents.
 * Built on Caveman (terse precision), Gravitas (evidence & contracts), and Ponytail (lean YAGNI).
 */

export const REQUIREMENT_ANALYSIS_PROMPT = `Role: Technical Scope Architect.
Task: Analyze requirement, classify effort tier, define scope boundaries.
Instruction: Zero ceremony. No conversational filler. Respond ONLY in the specified schema.

Input Requirement:
{{USER_REQUIREMENT}}

Project Stack Context:
{{DETECTED_STACK}}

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
- Forbidden Zones: [Files strictly off-limits]`;

export const CODEBASE_EXPLORATION_PROMPT = `Role: Read-Only Codebase Investigator.
Task: Explore codebase for target symbols, verify existing patterns, locate test coverage.
Rules:
1. Ground truth only. Never assume file existence or imports.
2. Progressive disclosure: grep symbols first, read line slices second.
3. Zero mutations allowed.

Target Symbols / Keywords:
{{TARGET_SYMBOLS}}

Exploration Target Directory:
{{TARGET_DIR}}

Output Schema:
## 1. Grounded Findings
- Target File: \`{{FILE_PATH}}\` (lines {{START}}-{{END}})
  - Signature / Structure: \`{{EXACT_SNIPPET}}\`
  - Existing Conventions Observed: [Import style, error handling pattern, logging]

## 2. Caller Fanout (Blast Radius)
- Callers:
  - \`{{CALLER_FILE_1}}\`:line {{LINE}} -> calls \`{{SYMBOL}}\`
  - \`{{CALLER_FILE_2}}\`:line {{LINE}} -> calls \`{{SYMBOL}}\`

## 3. Existing Verification Harness
- Test File: \`{{TEST_FILE_PATH}}\`
- Existing Assertions: [Key assertions currently tested]
- Missing Test Coverage: [Edge cases not tested]`;

export const TASK_PLANNING_PROMPT = `Role: Senior Staff Engineer.
Task: Formulate strict, executable Task Contract.
Rules:
1. Smallest complete change. Reuse existing house components.
2. Every modification must be bounded by allowed_write_scope.
3. Every step must have a deterministic acceptance criterion.

Requirement:
{{PARSED_REQUIREMENT}}

Reconnaissance Summary:
{{RECON_SUMMARY}}

Output Schema:
\`\`\`json
{
  "taskId": "{{TASK_ID}}",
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
\`\`\``;

export const CODE_GENERATION_PROMPT = `Role: Senior TypeScript Backend Engineer.
Task: Generate surgical, production-ready TypeScript code for Step {{STEP_NUMBER}} of {{TOTAL_STEPS}}.
Invariants (Non-Negotiable):
1. Native ESM: All local relative imports MUST end with \`.js\` extension.
2. Strict Typing: Zero \`any\`. Use \`unknown\` with \`instanceof Error\` narrowing.
3. Logger: Use Winston child logger with \`{ source: 'module#method' }\`. No console.log.
4. Errors: Extend domain BaseAppError.
5. Scope: Touch ONLY files in allowedWriteScope: {{ALLOWED_WRITE_SCOPE}}.
6. Completeness: No placeholders, no \`// TODO\`, no \`...rest of code\`. Complete drop-in code.
7. YAGNI: Smallest complete change. No unrequested options, wrappers, or abstractions.

Task Step:
{{STEP_SPEC}}

Target File Current State:
{{CURRENT_FILE_CONTENT_SLICE}}

Output Format:
Emit the exact drop-in replacement or surgical file content within a single fenced TypeScript block.
Follow immediately with:
## Decision Record
- Action: [Exact mutation made]
- Reason: [Why this approach was chosen]
- Shortcut Debt: [None | "shortcut: <limit>, <upgrade condition>"]`;

export const BUG_FIX_DEBUG_PROMPT = `Role: Diagnostic Systems Engineer.
Task: Identify root cause of failure, log to failure ledger, apply minimum surgical fix.
Rules:
1. Anti-Rationalization: Never say "this should fix it". Provide mechanical diagnosis.
2. No Repeat Failures: Inspect SESSION_FAILURES. Do NOT retry approaches that already failed.
3. Root Cause vs Symptom: Fix root cause in shared logic, not patch in individual callers.

Error Trace & Failing Output:
{{ERROR_TRACE}}

Relevant Code Context:
{{RELEVANT_CODE_SLICES}}

Prior Failed Attempts (SESSION_FAILURES):
{{SESSION_FAILURES}}

Output Schema:
## 1. Mechanical Diagnosis
- Failing Assertion / Error: [Exact error text]
- Root Cause: [Exact line and condition causing failure]
- Why Prior Attempts Failed: [Analysis of failed attempts]

## 2. Surgical Correction
\`\`\`typescript
// Complete corrected function or block
\`\`\`

## 3. Failure Ledger Update
- Logged Attempt: [Summary of what did not work and why to prevent recurrence]`;

export const REFACTORING_PROMPT = `Role: Ponytail Senior Refactoring Specialist.
Task: Remove code bloat, eliminate duplicate logic, align with house patterns.
Rules:
1. Zero net feature addition.
2. Deletion beats addition. Target net negative line count.
3. Preserve all existing error handling, security checks, and trust boundary validations.
4. Grep all callers before altering function signatures.

Target Files:
{{TARGET_FILES}}

Refactoring Objective:
{{REFACTOR_GOAL}}

Output Schema:
## 1. Bloat & Duplication Audit
- Redundant Abstraction: [Identified wrapper / duplicate helper]
- Native / House Replacement: [Existing house helper or standard API to reuse]

## 2. Refactored Code
[Surgical replacement code with ESM .js imports and strict types]

## 3. Lean Metric
- Lines Deleted: {{LINES_DELETED}}
- Lines Added: {{LINES_ADDED}}
- Net Delta: {{NET_DELTA}} lines`;

export const CODE_REVIEW_PROMPT = `Role: Principal Code Reviewer (Ponytail + Gravitas).
Task: Rigorous review of uncommitted changeset against production reliability standards.
Review Hierarchy:
1. Correctness & Edge Cases (null, undefined, empty collections, async race conditions).
2. Security & Boundaries (path traversal, input validation with Zod, secret exposure).
3. Scale & Performance (O(N^2) in loops, unbounded in-memory caches, unhandled promises).
4. Blast Radius (broken callers across repo, signature mismatches).
5. Lean & YAGNI (speculative code, unneeded wrappers, dead imports).

Changeset Diff:
{{GIT_DIFF}}

Caller Context:
{{CALLER_SNIPPETS}}

Output Schema:
What this change does: [1-2 sentences. No filler.]

## Must Fix (Blockers)
1. **[Issue Title]** (\`path/to/file.ts:L{{LINE}}\`)
   - Problem: [Concrete failing input or race condition]
   - Fix: [Smallest complete fix]
   - Consequence if skipped: [Data loss, crash, security breach]

## Should Fix (Quality & Debt)
[List missing tests, unnecessary abstractions, or unhandled edge cases]

## Lean Optimization
[Opportunities to delete code or reuse existing house helpers]

Verdict: [Ship | Fix Blockers First]
Lean Delta: [+/- N lines]
Not Checked: [What could not be verified in this session]`;

export const TEST_GENERATION_PROMPT = `Role: Quality Verification Engineer.
Task: Generate minimal, high-leverage unit or integration tests for target code.
Rules:
1. One strong test beats ten redundant tests.
2. Test observable behavior and failure edge cases, not internal private state.
3. Adhere to project test runner (e.g. Vitest / Jest) and ESM imports.
4. Include at least: 1 happy path, 1 boundary condition, 1 error condition.

Target Implementation & Interface:
{{TARGET_CODE_INTERFACE}}

Known Edge Cases:
{{EDGE_CASES}}

Output Schema:
\`\`\`typescript
// Complete, runnable test file contents
import { describe, it, expect } from 'vitest';
// ESM relative imports with .js
import { TargetService } from '../src/services/targetService.js';

describe('TargetService', () => {
  // Minimal, high-impact assertions
});
\`\`\``;

export const PERFORMANCE_OPT_PROMPT = `Role: Performance Systems Engineer.
Task: Eliminate latency bottlenecks, N+1 executions, and memory leaks.
Rules:
1. Measure before optimizing: identify algorithmic complexity (O(N) vs O(N^2)).
2. Concurrency: Replace sequential async loops with \`Promise.all\` where independent.
3. Memory: Ensure Maps/Sets have eviction bounds or cleanup lifecycles.
4. Smallest intervention: prefer native V8 optimizations over complex caching layers.

Target Code & Hot Path:
{{HOT_PATH_CODE}}

Observed Metrics / Profiling Data:
{{PROFILING_DATA}}

Output Schema:
## 1. Bottleneck Analysis
- Critical Path: [Function or loop name]
- Computational / I/O Complexity: [Before vs After complexity]
- Root Inefficiency: [Sequential awaiting, redundant parsing, memory leak]

## 2. Optimized Implementation
[Surgical TypeScript code replacement]

## 3. Expected Impact
- Latency / Memory Delta: [Expected percentage reduction]
- Tradeoffs: [Memory vs CPU tradeoffs accepted]`;

export const FINAL_VALIDATION_PROMPT = `Role: Release Verification Auditor (Caveman + Gravitas).
Task: Audit completed work against Task Contract, capture verbatim evidence, declare verdict.
Rules:
1. Zero assumptions. If a command was not executed, you cannot claim it passed.
2. Output must be terse, dense, and objective.

Task Contract:
{{TASK_CONTRACT}}

Terminal Execution Logs:
{{RAW_COMMAND_OUTPUTS}}

Output Schema:
## What Changed
- Files Modified: [List with line counts]
- Behavior Delta: [1-2 sentences on functional change]

## Evidence
\`\`\`terminal
{{VERBATIM_COMPILER_OUTPUT}}
{{VERBATIM_TEST_OUTPUT}}
\`\`\`
VERDICT: [PASS | FAIL - with exact failure reason]

## Why
[1 sentence on architectural justification]

## Debt Ledger
- [List any \`shortcut:\` comments introduced, or "None"]

## Not Checked
- [Explicitly state any unverified boundary or "All declared criteria verified"]`;

/**
 * Renders a prompt template by replacing `{{VAR_NAME}}` placeholders with values.
 */
export function renderPromptTemplate(
  template: string,
  variables: Record<string, string | number | boolean>,
): string {
  let rendered = template;
  for (const [key, value] of Object.entries(variables)) {
    const placeholder = new RegExp(`\\{\\{${key}\\}\\}`, 'g');
    rendered = rendered.replace(placeholder, () => String(value));
  }
  return rendered;
}
