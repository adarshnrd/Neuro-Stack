# NeuroStack v2 — Review and Design Pack

Written 2026-11-17. No code was changed. These files tell you what to fix and what to build.
Read them in order.

| # | File | What it is | When you need it |
|---|------|------------|------------------|
| 1 | [01_CODEBASE_AUDIT.md](01_CODEBASE_AUDIT.md) | 20 real problems found in the code, ranked, each with a fix | First. Fix "Must fix" before adding features |
| 2 | [02_BRAIN_DESIGN.md](02_BRAIN_DESIGN.md) | One LangGraph "brain" that replaces the three agent loops | Before touching `src/graph/` or `src/llm/agentLoop.ts` |
| 3 | [03_MEMORY_DESIGN.md](03_MEMORY_DESIGN.md) | How the agent remembers things between rounds, runs and sessions | With the brain. The brain reads and writes memory |
| 4 | [04_PR_MODE_DESIGN.md](04_PR_MODE_DESIGN.md) | Review mode: see the diff, comment, ask for changes, agent revises | After the brain works end to end |
| 5 | [05_CODE_GENERATION_RULES.md](05_CODE_GENERATION_RULES.md) | The rules the agent must follow when it writes code | Copy into `context/` when the brain is ready |
| 6 | [06_PHASED_ROADMAP.md](06_PHASED_ROADMAP.md) | Build order in 6 phases, each with a "done" checklist | Your working plan. One phase = one PR |

## The short version

The app has good parts: role-based model routing with failover, a state store that
survives crashes, a staging area for edits, and 153 passing tests.

It has three big gaps compared to a tool like Claude Desktop:

1. **The agent cannot work well on real files.** It has no search tool and no edit tool.
   It must rewrite whole files, and files over about 8,000 characters come back with the
   middle cut out. So it can destroy code. (Audit findings 7 and 17.)
2. **"Done" is not checked.** A run that ran out of rounds, or whose tests fail, is still
   marked complete. (Audit findings 4 and 15.)
3. **Review is a dead end.** You can click "Request revision" and type feedback, but
   nothing reads it. (Audit finding 16.)

There are also safety holes that matter because this app runs shell commands on your
machine. (Audit findings 1, 2, 3.)

## How to use these files with a coding agent

For each phase in the roadmap:

1. Give the agent the phase section plus the design file it points to.
2. Tell it to change only the files that phase lists.
3. When it is done, run the phase "done" checklist yourself.
4. Ask for a review against [05_CODE_GENERATION_RULES.md](05_CODE_GENERATION_RULES.md)
   and `AGENTS.md`.

## What was studied

- All of `src/` (about 7,000 lines), tests, CI, Dockerfile, migrations, `context/` rules.
- Frontend: only searched for security patterns and API calls. Not read line by line.
- Gravitas: the local copy in `.agents/skills/gravitas/` and the GitHub README, SKILL.md,
  task-contract and recovery pages.
- Older plans in `plans/` and the two `NEURO_STACK_*.md` reports. Where this pack and an
  older plan disagree, this pack is newer.
