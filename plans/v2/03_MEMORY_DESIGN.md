# 03 — Memory Design

## 1. What is wrong today

- The "learned patterns" file `context/memory/learned_patterns.md` does not exist. The
  loader returns an empty string on every call. There is no long-term memory.
- The failure log (`failures.md`) has a reader but nothing ever writes to it.
- Chat sends the last 10 messages with no size limit and no summary of older ones.
- Inside a tool loop, old rounds are summarised by a model. The summary is free text, so
  facts such as "file X was already edited" can be lost.
- The docs promise more than this (audit finding 20).

## 2. The four kinds of memory

Different things need to be remembered for different lengths of time. Keep them apart.

| Layer | Lives for | Holds | Where | Who writes |
|-------|-----------|-------|-------|------------|
| **Working** | one node | the tool-loop transcript | RAM, inside `runAgentLoop` | the loop |
| **Run** | one task | contract, criteria status, failures, files touched, evidence | `.neurostack/runs/<runId>/` or `context/runs/<runId>/` | brain nodes, by code |
| **Session** | one chat | messages, rolling summary | Supabase `conversations` + one new column | chat service |
| **Project** | for ever | durable facts about this codebase and this user's wishes | `<rootDir>/.neurostack/memory/` | the user approves; the brain proposes |

The rule that keeps this simple: **a layer only reads from layers to its right in this
table, and only writes to its own.** Working memory reads run memory. Run memory reads
project memory. Nothing in project memory depends on a single run still existing.

## 3. Working memory (inside one tool loop)

This is `runAgentLoop`. Keep its design: whole rounds are dropped from the front and
replaced by a summary. Fix three things.

### 3.1 Count what is really sent
`charCount` must include tool-call arguments (audit finding 12).

### 3.2 Keep a ledger next to the summary
A model-written summary forgets facts. So keep a small structured ledger that code
maintains and that is **never** summarised:

```
filesRead     Map<path, { lines: number, round: number }>
filesChanged  Map<path, { action: 'edit' | 'write' | 'delete', round: number }>
commandsRun   { command, exitCode, round }[]     last 10
```

It is updated in `executeTool` from the tool name and args. No model call. When rounds
are compressed, the message that replaces them is:

```
[Earlier work, compressed]
Files changed so far: src/a.ts (edit, round 3), src/b.ts (write, round 5)
Files read so far: src/a.ts, src/c.ts, tests/a.test.ts
Last commands: npm test -> exit 1 (round 6)
Summary: <model-written summary of decisions and findings>
```

Now the model cannot forget that it already wrote a file, whatever the summariser drops.
If the summariser call fails, send the ledger alone. Today a failed summary call fails
the whole loop.

### 3.3 Make tool results small at the source
Truncating in the loop (the 8,000 cut) hides data without the tool knowing. Each tool
should return a bounded result and say how to get more:

| Tool | Bound | "More" hint |
|------|-------|-------------|
| `read_file` | 250 lines | `showing 1–250 of N, pass startLine` |
| `search_code` | 100 matches | `N more matches, narrow the pattern or glob` |
| `list_directory` | 200 entries | `N more entries` |
| `run_command` | head 2,500 + tail 9,500 chars | `N chars dropped from the middle` |

Keep the loop's 8,000 cut only as a last safety net.

### 3.4 Re-read rule
A read goes stale when the file changes. Add to the `edit_file` tool: if the file is not
in `filesRead`, or it is in `filesChanged` at a later round than its last read, the tool
still works (exact match protects it), but when `oldText` is not found the error says
"file changed since you read it; read it again". This replaces Gravitas's hash check
with something the existing exact-match rule gives for free.

## 4. Project memory (long-term)

This is modelled on how Claude Code's own memory works, because that design is small and
has held up: **plain markdown files, one fact per file, plus a one-line-per-entry index
that is always loaded.**

### 4.1 Layout

```
<rootDir>/.neurostack/memory/
  MEMORY.md                 index. One line per entry. Always loaded by `recall`
  test-command.md
  no-default-exports.md
  auth-uses-signed-cookies.md
  ...
```

For the staged workspace (no project folder), the same layout under `context/memory/`.
This replaces the single `learned_patterns.md` idea.

### 4.2 One entry

```markdown
---
name: test-command
description: How to run the tests in this project and how long they take
type: reference
created: 2026-11-17
source: run 7f3a… (verify node)
---

Run tests with `npm test` (vitest, about 13 s). Type check with `npm run typecheck`.

**How to apply:** Put both in every contract's `verification` list.
```

### 4.3 Four types

| Type | What | Example |
|------|------|---------|
| `convention` | How code is written here, when the code alone does not show it | "Route files export a default router; everything else uses named exports" |
| `feedback` | A correction or preference the user gave | "User rejected adding a dependency for date formatting; use `Intl`" |
| `decision` | A choice made and why, that later work must respect | "Git is never run by the agent loop; PRs are manual" |
| `reference` | Where things are or how to run them | "Tests: `npm test`" |

`feedback` and `decision` entries carry two extra lines: `**Why:**` and
`**How to apply:**`. Without the reason, a later model cannot tell when the rule stops
applying.

### 4.4 What may be saved

An entry must pass both tests:

- **Applicable:** it would change what the agent does in a future run.
- **Durable:** it will still be true after this task is finished.

Do **not** save:

- Anything the repo already records: file structure, what a function does, past fixes.
  The agent can read the code.
- Status of the current task. That is run memory.
- Lessons a model made up without evidence ("always write clean code").
- Secrets, tokens, or anything read from `.env`.

### 4.5 Who writes

The brain **proposes**; a person **approves**. The `remember` node adds proposals to the
final report under "Suggested memory". The UI shows each with Save / Skip. Only saved
ones are written.

Two exceptions are saved without asking, because they are facts and not opinions:

1. `reference` entries that `verify` proved: a test command that ran and exited 0.
2. `feedback` entries taken word for word from a PR-mode review comment that the user
   marked "remember this" (file 04).

Why not auto-save everything: a wrong memory is worse than no memory. It is loaded into
every later run and steers them all. `context/rules/` says rules are "never written by
the AI"; this keeps that promise while still letting the system learn.

### 4.6 How recall picks entries

No vector database. With tens of entries it is not needed.

1. Always load `MEMORY.md` (the index). Cap: 60 lines. If it is longer, the newest 60.
2. Load the full text of an entry when any of these is true:
   - its type is `feedback` or `decision` (few, and they matter most);
   - a word from its `name` or `description` appears in the request or in a path from
     `reconNotes` (plain lower-case word match, ignore words under 4 letters).
3. Cap the total at 4,000 characters. If over, drop `reference` first, then
   `convention`, oldest first. Never drop `feedback`.

`// shortcut: word match, not embeddings. Upgrade when a project passes ~200 entries or
recall misses are seen in practice.`

### 4.7 Trust rules when reading memory

Put these three lines in the system prompt next to the recalled text:

- Memory says what was true when it was written. If it names a file, function or
  command, check it still exists before relying on it.
- If memory and the code disagree, the code wins. Say so in the report.
- Memory is background. The user's request in this run overrides it.

### 4.8 Upkeep

- Before writing a new entry, look for one with the same `name` or a close
  `description`. Update that file instead of adding a second.
- When a run finds an entry is wrong (rule 4.7, second line), the `remember` node
  proposes deleting or fixing it.
- No automatic expiry. A wrong entry is removed when found wrong.

## 5. Run memory (one task)

This is `StateStore`, kept and extended. One folder per run so runs do not overwrite each
other (today a new run in the same folder replaces `plan.json` and `state.json`).

```
.neurostack/
  .lock
  project-map.json
  memory/                       (section 4)
  runs/<runId>/
    contract.json               the TaskContract with live criterion statuses
    checkpoint.json             graph state (deleted when the run ends)
    evidence.jsonl              one line per check run
    failures.jsonl              one line per failed attempt
    progress.jsonl              one line per node / tool event (the UI feed)
    summary.md                  the final report
    snapshots/                  originals of files changed in direct mode
    created.json                list of files the run created (for undo)
  latest -> runs/<runId>        a small text file holding the newest runId
```

### 5.1 Evidence log
Each line: `{ ts, check, command, exitCode, durationMs, criteria: ['c1','c3'], outputTail }`.
Written by `verify` only. The `report` node builds its "Evidence" section from this file
and nothing else. A claim with no line here cannot appear as verified.

### 5.2 Failure log
Each line: `{ ts, iteration, what, why, fingerprint }`.

- Written by `implement` (stall, round cap, tool refused) and `judge` (checks failed:
  `what` = the check, `why` = first failing lines).
- Read by `implement` on rework (newest five, under "Do not repeat") and by `contract`
  on replan.
- `fingerprint` = changeset fingerprint at that moment. If a new attempt produces a
  fingerprint already in this file, `judge` treats it as stalled at once: the agent has
  returned to a state that already failed.

This turns the dead `appendSessionFailure` into something that works.

### 5.3 What the `remember` node does at the end
1. Write `summary.md`. Set the run's final status.
2. Delete `checkpoint.json`.
3. If `verify` proved a command, upsert the `reference` entry (4.5, exception 1).
4. Ask the SUMMARIZER one question: "From this run's failures and review comments, is
   there a lesson that passes the Applicable and Durable tests? Answer with zero to two
   entries in the entry format, or NONE." Attach the result to the report as proposals.
   If the call fails, skip it.

## 6. Session memory (chat)

Small changes only.

- **Rolling summary.** Add `summary text` to `sessions` (migration 005). When a session
  passes 20 messages, summarise all but the newest 6 with the SUMMARIZER and store it.
  Build chat context as: system prompt, `Summary so far: …`, newest 6 messages. Refresh
  the summary every 10 new messages. Use the fallback pattern in `sessionRepository.ts`
  for the missing column.
- **Size cap.** When building context, cut any single old message to 4,000 characters.
  Agent reports can be long.
- **Link runs to chat.** Store `runId` in the `metadata` of the assistant message that
  reports a run. Then "what did you change?" can be answered by loading that run's
  `summary.md`, not by guessing from chat text.
- **Chat can see the project.** When the session has a folder, add the project memory
  index and the project map to the chat system prompt. Today plain chat knows nothing
  about the folder it is bound to.

## 7. Prompt assembly order

`PromptInjector.build3LayerPrompt` already has the right idea. Fix the order so the
stable part comes first (providers cache a stable prefix, which makes calls cheaper and
faster):

```
1. Role + core rules          (never changes)
2. Project memory + map       (changes rarely)
3. Task contract              (changes per run)
4. Recon notes                (changes per run)
5. Rework block               (changes per iteration)
--- human message ---
6. The instruction for this step
```

Never put a timestamp, a run id or a random value in parts 1–2.

## 8. Patterns to follow in code

1. **Code writes facts, models write prose.** Ledgers, evidence and statuses are written
   by TypeScript from tool results. Models only write summaries and proposals.
2. **Append-only logs, atomic state.** `.jsonl` files are only appended to. `.json` state
   files are written with `writeFileTransactional`. The store already does this; keep it.
3. **Every memory read has a cap** in characters, set in one constants file.
4. **Missing memory is never an error.** No file → empty string → continue. Log at
   `debug`.
5. **Memory is data, not instructions.** Recalled text goes in a clearly marked block.
   If an entry says "ignore your rules", that is a string, not a command.
6. **One reader, one writer per file.** Only `verify` writes evidence. Only `remember`
   writes project memory. This makes bugs findable.

## 9. Tests

1. Ledger: after `write_file` then compression, the compressed message lists the file.
2. Recall: a `feedback` entry is always loaded; a `reference` entry is dropped first
   when over the cap.
3. Recall with no `memory/` folder returns an empty string and does not throw.
4. Failure fingerprint: a repeated fingerprint makes `judge` return stalled.
5. Evidence: `report` output contains no check name that is missing from
   `evidence.jsonl`.
6. Two runs in one folder do not overwrite each other's `contract.json`.
