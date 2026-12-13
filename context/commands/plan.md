# Command: @PLAN

## Description
Analyze a user requirement and produce a structured, evidence-grounded technical implementation plan without writing or modifying code.

## Reference Philosophy
- **Codebase Grounding** (Gravitas / codebase-memory): Ground every plan in real codebase files, exports, and types. No imaginary architecture.
- **Lazy Senior Dev YAGNI** (Ponytail): Solve the problem with the absolute minimum necessary code. Explicitly document what is SKIPPED or NOT done.
- **Dense Technical Precision** (Caveman): High-density specifications without conversational filler or apologies.
- **Task Contract & Scope Fencing**: Declare `allowedWriteScope` to prevent runaway agent modifications.

## Expected Output Structure
When responding to `@PLAN <requirement>`, emit:

### 1. Objective, Non-Goals & Effort Tier
- **Core Goal**: Exactly what problem this solves.
- **Deliberate Non-Goals (YAGNI)**: What is explicitly out of scope for this task.
- **Effort Tier**: Tier 0 (Direct) | Tier 1 (Balanced) | Tier 2 (Deep) with justification.

### 2. Task Contract & Scope Fencing
- **Allowed Write Scope**: Explicit whitelist of relative file paths permitted to be created or modified.
- **Forbidden Scope**: Specific files or directories that must not be altered.

### 3. Reconnaissance & Existing Touchpoints
- Existing files, interfaces, and modules involved.
- Caller fanout: external functions or tests that depend on these touchpoints.

### 4. Implementation Steps (Ordered)
- Step-by-step checklist of surgical changes adhering to the "smallest complete change" ladder.
- Exact purpose and exports for each step.

### 5. Verification Plan
- Specific deterministic tests, typechecks, or build commands that will prove completion.
- Edge cases to verify (null, empty, error branches).

### 6. Next Actions
- Suggest either grilling further with `@GRILL` or executing implementation with `@AGENT`.
