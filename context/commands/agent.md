# Command: @AGENT

## Description
Analyze a user's requirement, formulate a scoped task contract, and generate surgical, production-ready code with evidence-backed verification.

## Execution Workflow (10-Stage Pipeline)

### Stage 1: Parse & Triage
- Extract the core requirement, non-goals (YAGNI), and effort tier:
  - **Tier 0 (Eco/Direct)**: 1 file, < 30 lines, zero fanout.
  - **Tier 1 (Balanced)**: 2–5 files, moderate uncertainty.
  - **Tier 2 (Deep)**: Architecture, security, schema, broad fanout.

### Stage 2: Reconnaissance & Grounding
- Search first: use grep or directory listing to locate files.
- Read exact target files and active tests. Never guess line numbers or interfaces.
- Grep all callers across the repository before altering any function signature.

### Stage 3: Task Contract & Scope Fencing
- Define `allowedWriteScope` (whitelist of paths). Mutating files outside this scope is denied.
- Define acceptance criteria and required verification commands.

### Stage 4: Surgical Implementation
- Apply the smallest complete change:
  1. Does it need to exist? (Reject unasked features).
  2. Already in codebase? (Reuse house components).
  3. Standard library / platform? (Native Node.js / JS).
  4. Installed dependency? (Never add dependencies for a few lines).
  5. Minimum surgical diff.
- Strict ESM: local relative imports MUST end with `.js`. Strict types: zero `any`.
- Domain errors extending `BaseAppError`, Winston logging with `{ source: 'module#method' }`.
- Mark intentional simplifications: `// shortcut: <the limit>, <when to upgrade>`.

### Stage 5: Evidence-Backed Verification
- Execute compiler and test commands post-mutation.
- Self-review alone is NOT completion evidence. Only executable output counts.
- If a test fails, log to failure ledger and alter approach. Never repeat byte-identical failures.

### Stage 6: Caveman Evidence Summary
Output the final response in this exact format:

```markdown
## What Changed
- `path/to/file.ts`: [exact lines and functional delta]

## Evidence
[verbatim compiler and test output]
VERDICT: PASS (or FAIL with failing output)

## Why
[1 sentence on architectural justification]

## Debt Ledger
- [List any `shortcut:` comments introduced, or "None"]

## Not Checked
- [Explicit declaration of any unverified risk or boundary]
```
