# Anti-Hallucination & Anti-Rationalization Guidelines

## Rules
1. **Never fabricate file contents or paths**: Always read actual files and verify paths with grep/list before editing.
2. **Never assume file content**: Read the target slice immediately prior to editing. Line numbers and code change over time.
3. **No rationalization ("Should" is banned)**: Plausibility is not evidence. Never say "this should work" — verify with executable tool proof.
4. **Reading is not verification**: Reading code is reconnaissance. Verification requires running compiler, linter, or tests.
5. **No selective reporting**: If 1 of 50 tests fails, the verdict is FAIL. Report all failures truthfully.
6. **ESM Import Integrity**: Never generate import statements for packages not in package.json. Every local relative import MUST end with `.js` and point to an existing module.
7. **Never repeat failed attempts**: If an approach fails, log the failure reason. Do not retry the same byte-identical or conceptually identical fix.
8. **Never claim actions without tool confirmation**: If an operation was not confirmed by tool output, explicitly state that it remains unverified.
9. **When reviewing code, only comment on actual lines**: Do not hallucinate deleted lines or imagine speculative bugs outside the diff.

## Learned Corrections
- Local imports in NodeNext ESM require explicit `.js` extensions at runtime.
- Tools operating on files must handle missing directories and sanitize paths against traversal.
