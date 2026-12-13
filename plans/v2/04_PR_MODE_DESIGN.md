# 04 — PR Mode Design (review, comment, revise)

## 1. What you asked for

After the agent writes code, the developer wants to:

1. See exactly what changed, as a diff.
2. Comment on lines or on the whole change.
3. Say "fix these" and have the agent revise.
4. Repeat until happy, then accept. Or throw it all away.

This is a **local review loop**. It does not need GitHub. Opening a real GitHub pull
request stays a separate manual step (`@CREATE_PR`) that comes after accept.

## 2. What exists today and what is missing

| Piece | State today |
|-------|-------------|
| Changeset with per-file original and proposed content | Works (staged mode only) |
| Side-by-side diff panel (`review.js`) | Works |
| Line comments saved | Saved, never read by anything |
| "Request revision" with feedback | Saved, nothing happens (audit finding 16) |
| Accept | Works, with bugs (audit findings 8, 9) |
| Reject | Marks status only |
| Folder agent (direct mode) | No changeset. Files are already changed. No diff, no undo |
| Revision history | None. A re-staged file replaces the old proposal |

So the screen is mostly there. The loop behind it is not.

## 3. Design in one paragraph

Every brain run, in both write modes, produces a **changeset**. When the run ends, the
changeset is `IN_REVIEW`. The user comments and clicks **Request changes**; that starts
a new brain run with `intent: REVISE`, which reads the comments, edits the same
changeset, re-verifies, and returns it to `IN_REVIEW` as round 2. **Accept** applies it
(staged mode) or just closes it (direct mode, files are already on disk). **Reject**
drops it (staged) or restores the snapshots (direct).

## 4. One changeset model for both modes

Today only staged mode records changes. Make direct mode record them too, so the review
screen works the same for both.

- **Staged mode:** unchanged. Tools stage into the changeset; disk is untouched.
- **Direct mode:** the file tools still write to disk, and **also** call
  `changeSetService.addFileChange(changeSetId, path, original, proposed, status)`.
  `original` is the content from the first snapshot of that file in this run (so the diff
  is always "before the run" against "now", however many edits happened).
- Shell commands in direct mode can change files the tools never see (`npm install`,
  code generators). After `verify`, if the folder is a git repo, run `git status --porcelain`
  (read-only) and list any changed paths not in the changeset under "Changed outside the
  agent's tools" in the report. Do not try to diff or undo them. Say plainly that undo
  does not cover them.

`ChangeSet` gains:

```
runId        string
writeMode    WorkspaceWriteMode
rootDir      string                 where accept writes (staged) or where files already are
round        number                 starts at 1, +1 per revision
rounds       ReviewRound[]          history, one entry per finished round
contractId   string                 link to runs/<runId>/contract.json
```

`ReviewRound`: `{ round, finishedAt, stopReason, fingerprint, summary, verificationPassed }`.

`ReviewComment` gains `filePath` (not only `fileIndex`, which shifts when files are added),
`side: 'old' | 'new'`, `round`, `status: 'open' | 'addressed' | 'wont_fix'`,
`reply?: string`, and `remember?: boolean`.

## 5. Status flow

```
            brain run ends
DRAFT ─────────────────────────► IN_REVIEW ──── accept ───► ACCEPTED
(run in progress)                 │   ▲
                                  │   │ revise run ends
                  request changes │   │
                                  ▼   │
                                 REVISING
                                  
IN_REVIEW ──── reject ───► REJECTED
```

Replace the current enum values (`PENDING`, `REVISION_REQUESTED`) with these five. Keep
reading old files: map `PENDING` → `IN_REVIEW` when loading.

Rules, all enforced in `changeSetService`:

- Comments may be added only in `IN_REVIEW`.
- Accept and reject only from `IN_REVIEW`.
- Request changes only from `IN_REVIEW` and only if there is at least one open comment
  or non-empty feedback.
- Tools may write to a changeset only in `DRAFT` or `REVISING`.
- One revise run per changeset at a time.

## 6. The revise run

`POST /api/review/:changeSetId/revise` body `{ feedback?: string }`, admin + owner only.
It answers with an SSE stream, the same as other runs.

It starts the brain with `intent: REVISE`. The graph path is shorter:

```
intake → recall → (recon skipped) → contract* → implement → verify → critic → judge → report → remember
```

`contract*` does not call the planner. It loads the original contract and appends one
criterion per open comment:

```
{ id: 'r2-1', text: 'Review comment on src/a.ts:42 — "use the existing validateInput helper"',
  check: null, status: 'PENDING' }
```

The original criteria stay, so the revision cannot break what already passed: `verify`
runs all the original checks again.

The `implement` prompt for a revise run gets one extra block, placed before the contract:

```
## Review comments to address (round 2)

1. [r2-1] src/a.ts line 42 (new side):
   > const parsed = JSON.parse(body);
   Reviewer: "use the existing validateInput helper"

2. [r2-2] General feedback:
   Reviewer: "too many small helper functions, inline them"

For each comment: make the change, or if you believe it is wrong, do not change the code
and explain why in your final message under "Not changed".
Change nothing that no comment asks for.
```

Each comment includes the 3 lines of code around it, taken from the diff, so the model
does not have to find the place by line number alone.

After `judge`, the `report` node asks the coder's final message for a per-comment result
and the code maps it:

- comment id mentioned under "addressed" **and** the file it points to changed in this
  round → `addressed`, with the model's one-line reply.
- comment id under "Not changed" → stays `open`, reply filled with the reason. The user
  decides: mark `wont_fix` or push again.
- comment id not mentioned → stays `open`.

The "file changed in this round" test is done in code by comparing the file's proposed
content before and after the round. A model cannot mark a comment addressed without
touching the file.

Then `round += 1`, a `ReviewRound` is appended, status returns to `IN_REVIEW`.

**Round limit:** 5 revise rounds per changeset. After that the button says "Start a new
task". `// shortcut: fixed limit of 5, make it a config value if users hit it.`

## 7. Accept and reject

### Staged mode
- **Accept:** as today, plus the conflict check from audit finding 9 and the explicit
  status from finding 8. On conflict, return `409` with the list of files and offer
  "Rebase": a revise run whose only comment is "the file on disk changed; re-apply your
  change on top of the current content".
- **Reject:** set `REJECTED`. Nothing was written, nothing to undo.
- **Partial accept:** allow accepting a subset of files (`{ files: string[] }`). The
  rest stay in the changeset, which remains `IN_REVIEW`. Simple and often wanted.

### Direct mode
- **Accept:** set `ACCEPTED`, delete the run's snapshots. Files are already in place.
- **Reject:** restore every snapshot, delete every file listed in `created.json`, set
  `REJECTED`. Needs audit finding 10 fixed first. Before restoring, check each file on
  disk still equals the changeset's `proposedContent`; if the user edited it by hand
  since, list those files and ask before overwriting.
- **Partial reject (per file "Revert this file"):** restore one snapshot and remove the
  file from the changeset.

## 8. API

All under `requireAdmin` (audit finding 1) and the existing owner check.

| Method and path | Body | Does |
|-----------------|------|------|
| `GET /api/review/:id` | — | The changeset with files, comments, rounds |
| `GET /api/review/:id/diff?round=N` | — | Diff for that round only (what the revision changed) |
| `POST /api/review/:id/comments` | `{ filePath, side, lineNumber, content, remember? }` | Add a comment. Zod-validated; `content` max 2,000 chars |
| `PATCH /api/review/:id/comments/:commentId` | `{ status?, content? }` | Resolve, reopen, edit |
| `DELETE /api/review/:id/comments/:commentId` | — | Remove |
| `POST /api/review/:id/revise` | `{ feedback? }` | Start a revise run (SSE) |
| `POST /api/review/:id/accept` | `{ files? }` | Accept all or some |
| `POST /api/review/:id/reject` | `{ files? }` | Reject all or some |

The existing `/comment` and `/revise` routes are replaced, not kept alongside.

Route handlers stay thin: validate with Zod, check ownership, call one service method.
Put the new logic in a `reviewService.ts` that uses `changeSetService` and the brain
service. Do not grow `changeSetService` past storage and status rules.

## 9. Screen

Keep the current panel. Add, in this order of value:

1. **Round switcher** at the top: `Round 1 · Round 2 · All changes`. "Round 2" shows only
   what the revision changed, so the reviewer does not re-read everything.
2. **Comment state** on each thread: open / addressed (with the agent's reply) / won't
   fix. Addressed threads collapse.
3. **Summary bar:** files changed, +/− lines, checks passed or failed, criteria table
   from the report. A red bar when `verificationPassed` is false. The Accept button then
   reads "Accept anyway" and asks to confirm.
4. **"Request changes" button** shows the count of open comments and is disabled at zero
   with empty feedback.
5. **Live progress** during a revise run in the same panel (the event stream from the
   brain design, section 8).
6. **"Remember this" checkbox** on a comment: saves it as a `feedback` memory entry
   after the round (file 03, section 4.5).
7. **Unified diff toggle** for narrow windows. Keep side-by-side as default.

Not now: multi-reviewer threads, suggestions you can apply with one click, image diffs.

## 10. Optional later: GitHub round trip

Only after the local loop is solid.

- `@CREATE_PR` after accept already works for the shared workspace. Make it use the
  session's folder when one is bound, and stage with `git add -A` so root dotfiles are
  included.
- "Import review": fetch a GitHub PR's review comments (`pulls.listReviewComments`),
  turn them into `ReviewComment`s on a changeset built from the PR diff, and run the
  same revise loop. Pushing the result stays a manual command. The agent loop still
  never runs git by itself.

## 11. Safety points

- Review comments are user text that ends up in a prompt. Wrap them in the marked block
  shown in section 6 and keep the line "Change nothing that no comment asks for". The
  scope fence still applies: a comment cannot widen `allowedWriteScope`. If a comment
  asks for a file outside the scope, the tool refuses and the report tells the user to
  start a new task or widen the scope on approval.
- A revise run goes through `verify` like any run. A revision that breaks tests comes
  back `IN_REVIEW` with a red bar, not silently.
- Changeset files hold source code. They are already gitignored; also remove the seven
  tracked ones (audit finding 20).

## 12. Tests

1. Status machine: every illegal move throws (comment on `ACCEPTED`, accept on
   `REVISING`, and so on).
2. Revise run with a fake coder that edits the commented file → comment `addressed`,
   `round === 2`, status `IN_REVIEW`.
3. Fake coder that claims "addressed" but changes nothing → comment stays `open`.
4. Fake coder that writes outside the scope during revise → refused.
5. Direct-mode reject restores originals and deletes created files.
6. Direct-mode reject with a hand-edited file → reports the conflict, restores nothing.
7. Staged accept with a file changed on disk → `409`, nothing written.
8. Partial accept leaves the other files `IN_REVIEW`.
9. Routes return `403` for a non-admin and `404` for another user's changeset.
