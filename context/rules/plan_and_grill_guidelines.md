# Plan & Grill Guidelines — Engineering Invariants

## 1. Zero-Assumption Principle (Karpathy Guidelines)
- Never hallucinate unstated user requirements or default to the most complex interpretation.
- When an input has multiple interpretations, invoke Grill Mode (`@GRILL`) to surface the tradeoff.

## 2. Minimal Code & YAGNI (Ponytail Philosophy)
- The best code is the code you never wrote.
- Solve the user's problem with the absolute minimum number of new lines and dependencies.
- Every plan MUST list what was deliberately omitted or deferred.

## 3. Structural Grounding (Codebase Memory)
- Do not plan changes to files without verifying their existing structure and callers.
- Respect project directory hierarchy, ESM import rules (`.js` extension), and strict typing.

## 4. Anti-Slop Design Taste (Taste Skill)
- Avoid generic, templated UI or boilerplate architecture.
- Preserve consistent error hierarchies (`BaseAppError`), Winston structured logs (`source: 'module#method'`), and clean TypeScript contracts in `src/types/`.

## 5. Verifiable Completion (Gravitas Verification Hierarchy)
- Every plan must include executable proof criteria:
  1. Unit / integration tests
  2. TypeScript compile (`npm run build`)
  3. Edge case runtime checks
