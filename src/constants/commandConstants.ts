/**
 * Markdown usage guide returned when @AGENT is invoked without a requirement.
 */
export const AGENT_USAGE_GUIDE: string = [
  '## ⚡ @AGENT — Usage',
  '',
  'Provide a requirement description after `@AGENT`:',
  '',
  '```',
  '@AGENT Create a user authentication system with JWT tokens',
  '```',
  '',
  '**Workflow:**',
  '1. Analyze requirement & effort tier (Tier 0 / 1 / 2)',
  '2. Grounding & caller reconnaissance (read before write)',
  '3. Scope-fenced task contract formulation',
  '4. Surgical implementation (smallest complete change)',
  '5. Evidence verification & completion summary',
].join('\n');

/**
 * Description for the @AGENT command.
 */
export const AGENT_COMMAND_DESCRIPTION: string = 'Analyze requirement, formulate a scoped contract, and generate surgical production code.';

/**
 * Description and usage guide for the @PLAN command.
 */
export const PLAN_COMMAND_DESCRIPTION: string = 'Formulate an evidence-grounded, YAGNI-compliant technical plan before mutating any code.';

export const PLAN_USAGE_GUIDE: string = [
  '## 📋 @PLAN — Plan Mode',
  '',
  'Formulates a structured, architecture-grounded implementation blueprint before writing any code.',
  '',
  '```',
  '@PLAN Add rate-limiting middleware to auth endpoints with Redis support',
  '```',
  '',
  '**Principles Applied:**',
  '- **Codebase Grounding** (Gravitas): Maps existing symbols, callers, and dependencies first.',
  '- **Anti-Overengineering** (Ponytail): YAGNI-first. Documents what was deliberately skipped.',
  '- **Scope Fencing**: Explicit allowed write scope whitelist to prevent runaway mutations.',
  '- **Concise Specification** (Caveman): Dense execution order and verifiable acceptance criteria.',
].join('\n');

/**
 * Description and usage guide for the @GRILL command.
 */
export const GRILL_COMMAND_DESCRIPTION: string = 'Interview the user with sharp, adversarial clarifying questions to surface tradeoffs and invariants.';

export const GRILL_USAGE_GUIDE: string = [
  '## 🎯 @GRILL — Grill Mode',
  '',
  'Interviews you with high-leverage clarifying questions to nail down edge cases, constraints, and non-goals before designing.',
  '',
  '```',
  '@GRILL We want to support multi-tenant team accounts with role-based permissions',
  '```',
  '',
  '**Principles Applied:**',
  '- **Virtual Specialized Roles**: CEO, Eng, and Design review lenses.',
  '- **Zero Hidden Confusion**: Don\'t assume, don\'t guess silently — surface tradeoffs upfront.',
  '- **Scope Boundary Enforcement**: Separates MUST-HAVE from NICE-TO-HAVE and NON-GOALS before coding.',
].join('\n');

/**
 * System-prompt section describing the workspace tools available to the
 * @AGENT tool loop and the rules for using them.
 */
export const AGENT_TOOL_GUIDANCE: string = [
  '## Workspace Tool Execution Invariants',
  'Tools available: `read_file`, `edit_file`, `write_file`, `delete_file`, `list_directory`, `search_code`, `find_files`, and `run_command` (folder mode).',
  '- Ground before mutating: Read files and use search_code to grep callers BEFORE editing.',
  '- edit_file: Preferred tool for updating existing files. Replaces an exact, unique occurrence of oldText with newText.',
  '- write_file: Use ONLY for creating new files or when a file has been fully read in this run. Staged into active changeset for review.',
  '- read_file: Reads targeted lines with line numbers and progressive paging (max 250 lines per call).',
  '- search_code: Search regex patterns across project files (capped at 100 matches). Skips ignored folders automatically.',
  '- find_files: Match files by glob pattern (capped at 200 paths).',
  '- Stay in scope: Modify only files within the declared task scope.',
  '- Never repeat failures: If a tool errors, diagnose root cause and change approach.',
  '- Output: Terse summary with what changed, evidence, why, and shortcut debt.',
].join('\n');

// ─── PR lifecycle command descriptions ────────────────────────────────────────
export const CREATE_PR_COMMAND_DESCRIPTION: string = 'Commit the current workspace changes to a new branch and open a GitHub pull request.';
export const PR_REVIEW_COMMAND_DESCRIPTION: string = 'Fetch a pull request diff and return an AI code review. Usage: @PR_REVIEW #42';
export const PR_APPROVE_COMMAND_DESCRIPTION: string = 'Approve a pull request on GitHub. Usage: @PR_APPROVE #42';
export const MERGE_PR_COMMAND_DESCRIPTION: string = 'Merge a pull request. Usage: @MERGE_PR #42 [--method squash|rebase|merge]';
