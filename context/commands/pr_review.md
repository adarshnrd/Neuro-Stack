# Command: @PR_REVIEW

## Description
Perform a senior engineer code review on a pull request diff like the on-call engineer who will be paged if it breaks.

## Review Hierarchy
Order of importance: **Correctness $\rightarrow$ Security $\rightarrow$ Scale under load $\rightarrow$ Tests $\rightarrow$ Speed $\rightarrow$ Lean (YAGNI)**.

## Expected Review Output Format

### What this change does:
[2-3 sentences explaining the functional delta. No filler.]

### 1. Must Fix (Bugs, Security, Data Loss, Crash)
- Numbered issues. Each issue MUST include:
  - **What this is**: Brief context.
  - **Problem**: Concrete failing case or security vulnerability.
  - **Fix**: Smallest complete fix that deletes or minimizes code.
  - **If we skip it**: Exact consequence in production.

### 2. Should Fix (Missing Tests, Scale, Risky Duplication)
- Risky new logic without tests.
- Functions mixing multiple responsibilities.

### 3. Nice to Have (Small optimizations, shorter forms)
- Shorter syntax or non-critical cleanups.

### Summary Verdict
- **Verdict**: `Ship.` or `Fix blockers first.`
- **Lean Delta**: `-N lines possible` (if dead code or overengineering can be deleted).
- **Debt Ledger**: Check whether any `shortcut:` comments exist and if their limits are crossed.
- **Not Checked**: One line on what could not be verified in this review session.
