# 🤖 Project NeuroStack

> **Autonomous, multi-model AI development agent.** Describe what you want in plain English (or a
> `.md` spec) and NeuroStack plans, writes code, runs commands, tests, and iterates until it's done —
> and it **never stops when one model hits its limit**, handing off across providers and checkpointing
> to disk so work resumes exactly where it left off.

Built with Node.js + TypeScript, LangChain, LangGraph, and a role-based router over **Google Gemini,
Groq, NVIDIA NIM, and NVIDIA Nemotron Ultra**.

---

## ✨ Highlights

- **Folder Agent** — point it at a local folder; it works directly inside it like Claude Code: reads
  files, writes changes, runs terminal commands, and loops (plan → implement → verify → fix) until the
  task is complete. CLI **and** web UI.
- **Cross-model continuity** — when a model exhausts its quota/rate limit mid-task, NeuroStack hands off
  to the next provider in the chain and continues without losing work. When every provider is spent, it
  pauses gracefully and resumes later.
- **Durable filesystem state** — every run tracks progress in a `.neurostack/` state store (plan,
  progress log, rolling summary, decisions, open issues, snapshots). Kill it mid-run and `resume`
  picks up from disk. **No git involvement** — version control stays 100% manual.
- **Role-based multi-model routing** — each stage (plan, code, review, summarize, validate) runs on the
  best-suited model, with automatic fallback chains.
- **Two permission modes** — `auto` (runs freely, asks only before high-risk commands) and `manual`
  (asks before every command). Commands are cwd-locked to the selected folder.
- **Chat interface** — multi-turn conversation plus structured `@commands`, with staged human-review of
  AI-generated changes.
- **Requirement discovery and planning** — `@GRILL` exposes ambiguity and trade-offs; `@PLAN` creates a
  read-only, evidence-grounded implementation blueprint.
- **Bounded autonomous loop** — `@AGENT_LOOP` runs plan → approval → implement → verify → review → judge,
  streaming progress and rework decisions through Server-Sent Events.
- **Engineering safeguards** — command-scoped context, progressive line-range reads, allowed-write-scope
  fencing, failure ledgers, task acceptance criteria, and sandboxed staged verification.
- **Authenticated sessions** — Supabase-backed users, sessions, conversations, per-session folder binding, and
  preferred-model selection.

---

## 🛠 Tech Stack

| Component | Technology |
|-----------|-----------|
| Runtime | Node.js ≥ 20 + TypeScript (strict, ESM) |
| Orchestration | LangGraph (stateful agent loop) + LangChain (tools, model abstraction) |
| Models | **Gemini** (`gemini-2.5-flash`), **Groq** (`llama-3.3-70b`), **NVIDIA NIM** (Nemotron 30B nano + 550B Ultra) |
| Persistence (app) | Supabase / Postgres (users, sessions, conversations) |
| Persistence (runs) | Filesystem `.neurostack/` state store |
| Git / GitHub | simple-git · Octokit (explicit commands only; never LLM tools) |
| Web | Express + Handlebars + Server-Sent Events |
| Auth | Signed session tokens (HMAC) + bcrypt |
| Logging / Validation | Winston · Zod |
| Quality | Vitest · ESLint · TypeScript compiler · GitHub Actions CI |

---

## 🚀 Quick Start

### Prerequisites
- Node.js ≥ 20, Git
- A **Supabase** project (URL + secret key)
- At least one model key: **Google Gemini** (recommended primary), optionally **Groq** and **NVIDIA NIM**

### Install & configure
```bash
git clone <repo-url> && cd "Project NeuroStack"
npm install
cp .env.example .env      # fill in the values below
```

### Database
Run the SQL migrations in the Supabase SQL Editor, in order:
1. `src/database/migrations/001_initial_schema.sql`
2. `src/database/migrations/002_fix_rls_policies.sql`
3. `src/database/migrations/003_session_folder.sql` (per-session project folder)
4. `src/database/migrations/004_session_model.sql` (per-session model preference)

### Run
```bash
npm run dev               # web server at http://localhost:3000
```
- Chat UI: `http://localhost:3000/app`
- Folder Agent UI: `http://localhost:3000/folder`
- Or work on a folder straight from chat (admins): click **📁** next to the input and pick a folder under
  `FOLDER_AGENT_ROOT` — that folder is saved on the **session**, so each session can work on a different project,
  and several sessions can run at the same time (switch freely; a pulsing dot marks sessions still working, amber
  means one is waiting for your Allow/Deny). Prompts in a bound session run the agent in its folder, stream
  progress into the conversation, and are saved to its history. **⟳ Resume** continues an interrupted run;
  **✕** unbinds the folder and goes back to normal chat. Two sessions can't run in the *same* folder at once.

Or drive the folder agent from the CLI (no server needed):
```bash
npm run folder /path/to/project "Add an Express /health endpoint with a test, then run the tests and fix until they pass"
```

---

## ⚙️ Configuration

```env
# ── Server ──
PORT=3000
HOST=localhost                        # 0.0.0.0 in Docker / on a server
NODE_ENV=development                  # production: JSON logs, Secure cookies, SESSION_SECRET required
TRUST_PROXY=                          # true / hop count, when behind a reverse proxy

# ── Models ──
LLM_MODEL=gemini-2.5-flash
GOOGLE_API_KEY=                       # Gemini (primary coder/chat)
GROQ_API_KEY=                         # Groq — fast fallback + summarize/validate roles
GROQ_MODEL=llama-3.3-70b-versatile
NVIDIA_API_KEY=                       # NVIDIA nano — reasoning + last-resort coder
NVIDIA_MODEL=nvidia/nemotron-3-nano-omni-30b-a3b-reasoning
NVIDIA_ULTRA_API_KEY=                 # NVIDIA Ultra 550B — planning + review
NVIDIA_ULTRA_MODEL=nvidia/nemotron-3-ultra-550b-a55b

# ── Supabase (required) ──
SUPA_BASE_PROJECT_URL=
SUPA_BASE_DB_API_KEY=

# ── Auth ──
SESSION_SECRET=                       # ≥32 chars, required in production; generate with:
                                      #   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
ALLOW_REGISTRATION=                   # open sign-up (default: on in dev, off in production; first user always allowed)

# ── Folder Agent ──
FOLDER_AGENT_ROOT=                    # base dir the web folder-picker may browse (default: home dir)

# ── GitHub (optional; manual PR flows) ──
GITHUB_TOKEN=
GITHUB_OWNER=
GITHUB_REPO=
```
Only one LLM provider plus Supabase are strictly required; Groq and NVIDIA are optional but unlock the
fallback chains and reduce free-tier pausing. `GROQ_API_KEY` also enables voice transcription through
Groq Whisper.

See `.env.example` for the full list (`LLM_TIMEOUT_MS`, `LOG_LEVEL`, `LOG_DIR`, GitHub App auth, …).

### Production
```bash
npm run build && NODE_ENV=production npm start
# or
docker build -t neurostack . && docker run --env-file .env -p 3000:3000 neurostack
```
- Set `SESSION_SECRET`, `FOLDER_AGENT_ROOT`, and (behind a proxy) `TRUST_PROXY`.
- Sign-up is closed in production unless `ALLOW_REGISTRATION=true`; the first account becomes admin.
- The folder agent runs shell commands on the host, so it is admin-only, cwd-locked, and confined to
  `FOLDER_AGENT_ROOT` when configured.
- Rate limiting and pending approvals are in-memory: run a single instance.

---

## 🧠 Multi-Model Routing

Every stage of work runs on the model best suited to it, and each role has an ordered **fallback
chain** — if a provider errors or is exhausted, the next one takes over automatically.

| Role | Chain (first available wins) | Why |
|------|------------------------------|-----|
| **Planner** | Ultra 550B → nano → Gemini → Groq | Deep reasoning once per task; quality compounds |
| **Coder** | Gemini → Groq → NVIDIA nano | Proven tool-calling; three-deep so it rarely pauses |
| **Reviewer** | Ultra 550B → nano → Gemini → Groq | Fresh-context, different family than the coder (counters self-review bias) |
| **Summarizer** | Groq → Gemini | Fast + cheap; runs every iteration |
| **Validator** | Groq → Gemini | Strict JSON verdicts, near-free |
| **Chat** | Gemini → Groq → NVIDIA nano | Availability |

Errors are classified as **retryable** (back off, same provider), **exhausted** (fail over to the next
model), or **fatal** (surface). `npm run smoke:providers` exercises every role live.

---

## 📂 The Folder Agent

The headline capability: autonomous development inside a real project folder.

```bash
npm run folder <folder> "<prompt>"          # start a run (auto mode)
npm run folder <folder> "<prompt>" --manual # ask before every command
npm run folder resume <folder>              # continue an interrupted/paused run
npm run folder status <folder>              # show progress + rolling summary
```
Or use the web UI at `/folder`: browse to a folder, describe the work, watch progress stream live, and
approve high-risk commands inline.

**How it works**
1. The folder is opened as a direct-apply workspace (validated: it must exist, be writable, and not be
   a sensitive root). Writes are transactional (temp + atomic rename).
2. It is indexed (stack, test-runner detection, and file tree) so every model starts situationally aware.
3. The PLANNER decomposes the task into tracked acceptance criteria in `plan.json`.
4. The CODER loop runs: read → write → `run_command` (install/build/test) → read output → fix → repeat.
5. Progress, decisions, open issues, snapshots, and a failure ledger are persisted in `.neurostack/`.
6. On provider exhaustion it hands off to the next configured model; when all are spent it **pauses resumably**.
7. A per-folder lock prevents two active runs from mutating the same project concurrently.

**Permission modes** — `auto` runs ordinary commands freely and only pauses for approval on genuinely
dangerous ones (`rm -rf`, `git push --force`, `dd`, `sudo`, piping remote scripts to a shell, …);
`manual` pauses before every command. Everything is cwd-locked to the folder.

**`.neurostack/` state store** (recovery mechanism — no git):
```
.neurostack/
├── spec.md              # the task
├── plan.json            # subtasks + statuses
├── progress-log.jsonl   # append-only event log
├── context-summary.md   # compact, model-portable "state of the world"
├── decisions.md         # decisions made (incl. model handoffs)
├── open-issues.md       # blockers / things to watch
├── failures.md          # failed approaches supplied to future runs
├── project-map.json     # cached project index
├── snapshots/           # pre-write file backups (filesystem-level undo)
└── state.json           # run status (running/paused/complete/failed)
```

---

## 💬 Chat Commands

Type in the chat UI at `/app`. Non-command messages are normal multi-turn conversation.

| Command | What it does |
|---------|--------------|
| `@GRILL <requirement>` | Read-only adversarial interview that surfaces ambiguity, trade-offs, edge cases, and non-goals |
| `@PLAN <requirement>` | Read-only, evidence-grounded implementation blueprint with scope and verification criteria |
| `@AGENT <requirement>` | Tool-using code generation; changes are **staged for review** in a visual diff before you accept |
| `@AGENT_LOOP <requirement>` | Autonomous plan → implement → verify → review → judge loop (LangGraph), streamed live |
| `@CREATE_PR <description>` | Commit the workspace changes to a new branch and open a GitHub pull request |
| `@PR_REVIEW #42` | Fetch the PR diff and return an AI code review |
| `@PR_APPROVE #42` | Submit an approving review on GitHub |
| `@MERGE_PR #42 [--method squash]` | Merge a PR (verifies it's open, mergeable, not already merged) |

`@GRILL` and `@PLAN` never mutate files. `@AGENT` and `@AGENT_LOOP` execute code-related workflows, require
the admin role, and stage proposed changes until the review/approval flow accepts them. The PR commands need
`GITHUB_OWNER`/`GITHUB_REPO` and a token/App configured; they return a clear message if not, and also require
the admin role. Each session can select a preferred model and, for administrators, bind one local project folder.
Use the sidebar's **New chat** button to start a fresh session.

---

## 🔁 Autonomous loop and staged verification

The LangGraph loop is available from the chat shortcut @AGENT_LOOP and the POST /api/loop endpoint. Its bounded
workflow is:

    planning → approval → implement → verify → review → judge
                  └─ reject ───────────────────────────→ finalize
                                  └─ unmet criteria ────→ implement again

Each run can start from a free-text requirement or a validated context/tasks/<slug>.md task specification. It
creates a changeset, streams plan/iteration/verification/verdict events over SSE, and persists satisfied acceptance
criteria for task files. When approval is required, the LangGraph checkpointer keeps the run resumable through its
thread ID.

Staged verification materializes proposed files into a temporary sandbox and runs only allowlisted checks:

- syntax checks for changed JavaScript files;
- typecheck, test, and lint when the target project supports them.

Mutating tools honor an optional allowedWriteScope of exact paths, directory prefixes, or wildcard patterns.
Out-of-scope writes and deletes are rejected before they reach the workspace.

---

## 🏗 Architecture

```
Web (Express + Handlebars + SSE)  ─┬─  Chat UI (/app)        ── @commands + conversation
                                   └─  Folder Agent UI (/folder) ── browse · run · approve
                     │
        Command registry / routes / auth middleware
                     │
   ┌─────────────────┼───────────────────────────────┐
   │                 │                                │
 Agent loop      Folder agent                    LLM layer
 (LangGraph)     (ReAct + state store)           modelRouter → role chains → failover
   │                 │                                │
    └── Services: changeset review · verification (sandboxed) · context · workspace · git/github
    └── Tools: file (staged or direct) · run_command (cwd-locked) · run_check
   └── Persistence: Supabase (users/sessions/conversations) · .neurostack/ (runs)
```

Git and GitHub integrations remain service/command boundaries; they are deliberately not exposed as autonomous
LLM tools.

---

## 📁 Project Structure

```
src/
  commands/       # @command parser, registry, and handlers (AGENT, PLAN, GRILL, PR lifecycle)
  constants/      # command guidance and optimized prompt templates
  config/         # Zod-validated environment configuration
  database/       # Supabase client, repositories, and SQL migrations
  enums/          # domain enums for commands, models, reviews, and workspaces
  errors/         # domain error hierarchy
  llm/            # provider factories, model router, role chains, agent loop, retry/timeout/failover
  graph/          # LangGraph loop state, nodes, workflow, and prompts
  services/       # folder agent, state, workspace, verification, changesets, indexing, auth, GitHub…
  tools/          # file, shell (run_command), and verification (run_check) tools
  web/            # Express routes, middleware, and Handlebars views
  memory/         # markdown context loading and prompt injection
  types/          # reusable TypeScript interfaces and result types
  utils/          # file, token, diff, validation, cookie, and environment helpers
  logger/         # Winston structured logging
context/          # rules, command contracts, agent guidance, memory, and optional task specs
public/           # browser JavaScript and CSS
scripts/          # smokeProviders, agentFolder (CLI)
evals/            # benchmark tasks + harness (npm run eval)
tests/            # vitest suite
plans/            # architecture, audit, and research documentation
```

---

## 🔐 Security

Signed HMAC session tokens with expiry; bcrypt password hashing; sign-up closed by default in production;
per-user ownership checks on sessions, conversations, changesets, and loop resumes; admin-only folder-agent,
review, loop, and PR operations; the folder agent confined to `FOLDER_AGENT_ROOT` when configured; rate limiting
on auth and chat endpoints; security headers; path-traversal guards on all file operations; sandboxed verification
(checks run on a temp copy, never the real workspace before approval); DOMPurify sanitization of rendered model
output; scoped, cwd-locked shell execution with a catastrophic-command denylist. Supabase RLS is locked down in
migration `002`.

---

## 📜 Scripts

| Script | Description |
|--------|-------------|
| `npm run dev` | Dev server with hot reload |
| `npm run build` / `start` | Clean, compile (incl. views) / run compiled server |
| `npm run folder …` | Folder agent CLI (start / resume / status) |
| `npm test` | Vitest suite |
| `npm run test:watch` | Vitest watch mode |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm run eval` | Run the agent-loop benchmark harness |
| `npm run smoke:providers` | Live-test every model role across providers |

CI (GitHub Actions, `.github/workflows/ci.yml`) runs typecheck + lint + tests on push/PR.

---

## 🗺 Roadmap

**Done:** multi-model routing + failover · `@GRILL` requirement interviews · read-only `@PLAN` blueprints ·
staged-review `@AGENT` · autonomous `@AGENT_LOOP` · folder agent (CLI + web) · permission modes · durable
`.neurostack/` state + resume · cross-model handoff · project indexing · task decomposition · acceptance criteria ·
failure ledger · progressive reads · allowed-write-scope fencing · sandboxed verification · per-session folders and
model selection · full explicit PR lifecycle (`@CREATE_PR` · `@PR_REVIEW` · `@PR_APPROVE` · `@MERGE_PR`) ·
security hardening · tests + CI.

**Next:** true FS sandboxing (container) for shell isolation · full dependency-graph task scheduler ·
richer web status dashboard.

See [`plans/`](plans/) for detailed design docs and decision history.

---

## 📄 License

MIT — see [LICENSE](./LICENSE).
