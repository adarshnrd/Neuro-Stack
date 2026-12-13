# Reference Repositories Deep Dive — Agent Architectures & Philosophy

This document provides a comprehensive technical breakdown of the 7 foundational open-source repositories referenced in the design and implementation of **Plan Mode** (`@PLAN`) and **Grill Mode** (`@GRILL`) in **Project NeuroStack**.

---

## 1. `garrytan/gstack` — Virtual Multi-Disciplinary Roles & Adversarial Reviews
- **Repository**: [https://github.com/garrytan/gstack](https://github.com/garrytan/gstack)
- **Author**: Garry Tan (President & CEO, Y Combinator)
- **Primary Domain**: Agentic workflow specialization, automated software lifecycle roles, headless browser QA.

### Core Architecture & Insights
`gstack` transforms a single conversational AI coding assistant into a complete virtual engineering team by segmenting agent behavior into distinct, opinionated roles:
1. **Virtual Specialist Personas**:
   - **CEO Role**: Evaluates user value, core problem definition, product positioning, and separates MVP from bloated scopes.
   - **Engineering Manager / Staff Eng**: Scrutinizes architecture, scalability, state invariants, failure modes, data consistency, and breaking changes.
   - **Design Director**: Enforces UI consistency, layout hierarchy, interaction ergonomics, and transitions.
   - **QA / Release Engineer**: Orchestrates pre-gate verification, headless browser testing (Chromium state persistence across sessions), and regression testing.
2. **Adversarial Pre-Implementation Review Commands**:
   - `/plan-ceo-review`: Stresses the business and customer rationale before a line of code is planned.
   - `/plan-eng-review`: Stresses data models, migration safety, API contracts, and concurrency risks.
   - `/plan-design-review`: Stresses component modularity and UX states (empty, loading, error, edge).
3. **Synthesis in NeuroStack**:
   - **Grill Mode (`@GRILL`)** directly adopts this multi-lens interrogation: when a user initiates `@GRILL <feature>`, NeuroStack activates the Triad Lenses (CEO/Product, Engineering, Reliability) to challenge assumptions before planning.

---

## 2. `DeusData/codebase-memory-mcp` — High-Performance Codebase Knowledge Graph
- **Repository**: [https://github.com/DeusData/codebase-memory-mcp](https://github.com/DeusData/codebase-memory-mcp)
- **Primary Domain**: Persistent repo knowledge graphing, Tree-sitter AST dependency resolution, MCP intelligence server.

### Core Architecture & Insights
`codebase-memory-mcp` solves the token exhaustion and hallucination problems inherent in naive "dump-the-whole-folder-into-context" approaches:
1. **Persistent Local SQLite Graph**:
   - Indexes AST nodes, function calls, imports, exports, and class hierarchies in a local embedded graph database.
   - Supports multi-language parsing (Tree-sitter over 160+ languages).
2. **Holistic Infrastructure Tracing**:
   - Does not stop at `.ts` or `.py` files: traces configuration and infrastructure relationships across Docker, Kubernetes, Helm, Terraform, CI/CD pipelines, and Architecture Decision Records (ADRs).
3. **Up to 99% Token Reduction**:
   - Instead of forcing the LLM to read 50 files blindly to understand dependencies, the agent issues sub-millisecond graph queries to receive exact dependency subgraphs.
4. **Synthesis in NeuroStack**:
   - **Plan Mode (`@PLAN`)** grounds its reconnaissance in verified workspace file paths, exports, and callers. Rather than hallucinating imports or file locations, NeuroStack inspects the project index (`projectIndexer.ts`) and maps dependencies before emitting a blueprint.

---

## 3. `multica-ai/andrej-karpathy-skills` — Disciplined Engineering Invariants
- **Repository**: [https://github.com/multica-ai/andrej-karpathy-skills](https://github.com/multica-ai/andrej-karpathy-skills)
- **Primary Domain**: Agent discipline, hallucination suppression, surgical editing, explicit success metrics.

### Core Architecture & Insights
Inspired by Andrej Karpathy's reflections on LLM coding pitfalls, this configuration enforces strict behavioural constraints:
1. **The Four Karpathy Laws**:
   - **Law 1: Don't assume. Don't hide confusion**: If a prompt or requirement is ambiguous, STOP. State assumptions explicitly and ask clarifying questions instead of guessing silently.
   - **Law 2: Minimum code that solves the problem**: Avoid speculative abstractions, unnecessary generic wrappers, or premature optimization.
   - **Law 3: Touch only what you must**: Surgical changes. Scope writes strictly to the files requiring modification; clean up only what was altered.
   - **Law 4: Define verifiable success criteria**: Every task must define an explicit definition of done, paired with an execution loop that loops until verified.
2. **Synthesis in NeuroStack**:
   - NeuroStack's **Grill Mode (`@GRILL`)** enforces Law 1 by halting execution on ambiguity and surfacing high-leverage multiple-choice clarifying questions.
   - NeuroStack's **Plan Mode (`@PLAN`)** enforces Laws 2, 3, and 4 by requiring an ordered file modification list, minimal-code rationale, and explicit verification commands.

---

## 4. `JuliusBrussee/caveman` — Ultra-Dense, Zero-Fluff Communication
- **Repository**: [https://github.com/JuliusBrussee/caveman](https://github.com/JuliusBrussee/caveman)
- **Primary Domain**: Token efficiency, conversational compression, elimination of LLM filler.

### Core Architecture & Insights
`caveman` addresses LLM verbosity ("Sure, I would be happy to help you with that! As an AI..."):
1. **Elimination of Filler & Hedging**:
   - Strips out preamble, conversational pleasantries, repetitive summaries of what the user just said, and apologetic disclaimers.
2. **Byte-for-Byte Technical Fidelity**:
   - Compresses conversational prose into dense shorthand while keeping technical tokens (code blocks, terminal commands, file paths, diffs, error messages) 100% exact.
3. **Drastic Output Token Savings**:
   - Reduces output token consumption by 40–70%, significantly speeding up response latency and preserving context budget for multi-turn tasks.
4. **Synthesis in NeuroStack**:
   - Both **`@PLAN`** and **`@GRILL`** prompts use dense, structured Markdown formats. Responses lead immediately with the core technical content, avoiding conversational fluff and maximizing token utility.

---

## 5. `thedotmack/claude-mem` — Persistent Cross-Session Memory & Observation Checkpoints
- **Repository**: [https://github.com/thedotmack/claude-mem](https://github.com/thedotmack/claude-mem)
- **Primary Domain**: Persistent cross-session agent memory, automatic observation capture, local SQLite indexing.

### Core Architecture & Insights
`claude-mem` ensures that agent learnings, failure modes, and architectural decisions do not evaporate when a chat session terminates:
1. **Automatic Observation Logging**:
   - Observes tool results (e.g. failing commands, missing libraries, specific test runners) and summarizes them into persistent local state.
2. **Session Continuity & Context Injection**:
   - On new sessions in the same directory, automatically loads past architectural decisions, known quirks, and progress notes.
3. **Local-First Architecture**:
   - Operates locally on disk, maintaining structured `.md` and SQLite records without leaking repository code to external third-party memory clouds.
4. **Synthesis in NeuroStack**:
   - Works hand-in-hand with NeuroStack's filesystem `.neurostack/` state store (`stateStore.ts`) and `context/memory/learned_patterns.md`. Plans generated via `@PLAN` can be checkpointed and resumed by the folder agent across model handoffs.

---

## 6. `Leonxlnx/taste-skill` — Anti-Slop Frontend Layouts & Design Integrity
- **Repository**: [https://github.com/Leonxlnx/taste-skill](https://github.com/Leonxlnx/taste-skill)
- **Primary Domain**: Design aesthetics, layout variance, eliminating generic AI templates ("AI slop").

### Core Architecture & Insights
When left unconstrained, AI models generate stereotypical, generic web designs (centered headline, purple gradient, 3 icon cards with drop shadows):
1. **Art Direction & Section Variance**:
   - Forces the model to infer real visual density, typographic hierarchy, asymmetric balance, and deliberate whitespace.
2. **Strict House Rules & Design Tokens**:
   - Restricts palette sprawl, enforces modular token usage (CSS variables for background, border, text, radius), and mandates purposeful interaction states.
3. **Visual Inspection & Iteration**:
   - Encourages screenshot and DOM-inspection feedback loops to detect broken wrapping, awkward padding, and unstyled fallback states.
4. **Synthesis in NeuroStack**:
   - Integrated into NeuroStack's **Grill Mode** (design lens) and **Plan Mode**: plans affecting UI/views (`.hbs`, `.css`, frontend JS) must specify typographic hierarchy, color token compliance, and responsive states rather than slapping generic boilerplate onto the codebase.

---

## 7. `dietrichgebert/ponytail` — "The Laziest Senior Dev in the Room" (YAGNI First)
- **Repository**: [https://github.com/dietrichgebert/ponytail](https://github.com/dietrichgebert/ponytail)
- **Primary Domain**: Extreme anti-overengineering, YAGNI (You Aren't Gonna Need It), radical code minimization.

### Core Architecture & Insights
The central maxim of `ponytail` is: **"The best code is the code you never wrote."**
1. **Lazy Senior Developer Mindset**:
   - Rejects gratuitous abstractions, unnecessary microservices, premature design patterns, and bloated dependency trees.
   - Asks: *"Can this be solved by changing 3 lines in an existing utility rather than creating a new framework?"*
2. **Mandatory "What Was Skipped" Footers**:
   - Requires every agent plan to explicitly state what was deliberately omitted, deferred, or left out, along with the reasoning why simpler was better.
3. **Verification Over Elaboration**:
   - Shifts agent effort away from writing speculative code toward verifying that the minimal solution genuinely satisfies the requirement.
4. **Synthesis in NeuroStack**:
   - **Plan Mode (`@PLAN`)** features a dedicated **Deliberate Non-Goals (YAGNI)** section. The agent must state what it is NOT doing and why, safeguarding the repository against bloat and maintenance overhead.

---

## 8. Summary Comparison Matrix

| Repository | Primary Strength | Key Anti-Pattern Prevented | Integration in NeuroStack |
|---|---|---|---|
| `gstack` | Specialized multi-role reviews | Monolithic unvetted developer bias | `@GRILL` multi-lens interview (CEO/Eng/Design) |
| `codebase-memory-mcp` | AST knowledge graph & indexing | Context bloat & file hallucination | Grounded file & dependency recon before planning |
| `andrej-karpathy-skills` | Zero-assumption & surgical scope | Silent guessing & scope creep | Stopping on ambiguity; strict surgical scope |
| `caveman` | Token compression & fluff removal | Chatty, apologetic LLM verbosity | Dense technical Markdown formatting |
| `claude-mem` | Continuous observation persistence | Knowledge loss between sessions | Checkpointed plans in `.neurostack/` & memory |
| `taste-skill` | Design taste & anti-slop guidelines | Generic purple-gradient template layouts | UI aesthetic standards in design review |
| `ponytail` | Senior dev YAGNI & code minimization | Overengineered abstractions | Mandatory "What Was Skipped" section in `@PLAN` |
