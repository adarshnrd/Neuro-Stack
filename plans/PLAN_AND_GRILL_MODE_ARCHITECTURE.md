# Plan Mode & Grill Mode Architecture — Specification & Implementation

## 1. Executive Summary

Autonomous coding agents frequently fail when they leap directly from an underspecified natural language prompt into code mutation. This manifests as:
1. Hallucinating missing requirements or making false assumptions.
2. Overengineering solutions with unnecessary abstractions (violating YAGNI).
3. Modifying unrelated files and introducing regressions.
4. Generating generic "AI-slop" designs that disregard existing codebase conventions.

**Project NeuroStack** addresses this by introducing a dual-phase pre-implementation protocol:
- **Grill Mode (`@GRILL`)**: An interactive, adversarial interview phase that interrogates requirements across product, engineering, and reliability dimensions before any design is frozen.
- **Plan Mode (`@PLAN`)**: A read-only, architecture-grounded planning phase that produces a minimal-code, YAGNI-compliant, verifiable blueprint without mutating any files.

---

## 2. Theoretical Foundation & Synthesis of Reference Repositories

The architecture synthesizes insights from 7 leading open-source agent patterns:

```mermaid
flowchart TD
    subgraph Inputs ["Inputs & Inspirations"]
        GStack["gstack (Garry Tan)<br>Specialized Multi-Role Reviews"]
        Karpathy["andrej-karpathy-skills<br>Zero Assumptions, Surgical Scope"]
        CBM["codebase-memory-mcp<br>Grounded AST Knowledge Graph"]
        Ponytail["ponytail (Dietrich Gebert)<br>Senior Dev YAGNI (Skip Overengineering)"]
        Taste["taste-skill (Leonxlnx)<br>Anti-Slop Design & Aesthetics"]
        Caveman["caveman (Julius Brussee)<br>Dense Fluff-Free Token Efficiency"]
        ClaudeMem["claude-mem (thedotmack)<br>Persistent Memory Across Sessions"]
    end

    subgraph GrillPhase ["1. Grill Mode (@GRILL)"]
        G1["Interrogate Assumptions (Karpathy)"]
        G2["Triad Review: CEO + Eng + Design (gstack)"]
        G3["Dense Directness (caveman)"]
    end

    subgraph PlanPhase ["2. Plan Mode (@PLAN)"]
        P1["Grounded Recon & Touchpoints (codebase-memory)"]
        P2["Deliberate Non-Goals & Skipped Code (ponytail)"]
        P3["Structural Elegance & Style (taste-skill)"]
        P4["Checkpointed Blueprint (claude-mem)"]
    end

    subgraph ExecPhase ["3. Implementation (@AGENT / Folder Agent)"]
        E1["Surgical Mutations Only"]
        E2["Deterministic Verification Gate"]
    end

    GStack & Karpathy & Caveman --> GrillPhase
    CBM & Ponytail & Taste & ClaudeMem --> PlanPhase
    GrillPhase --> PlanPhase --> ExecPhase
```

---

## 3. Workflow & Lifecycle

### Step 1: Grilling Phase (`@GRILL <requirement>`)
- **Trigger**: User types `@GRILL <feature>`, clicks the `🎯 Grill Mode` quick-action button in the UI, or requests an interview.
- **Execution**:
  1. The `GrillHandler` validates input and loads `context/commands/grill.md` and system rules via `ContextService`.
  2. Resolves the active model (or user's selected model from the session dropdown).
  3. Uses the `PLANNER` role (defaulting to reasoning models such as NVIDIA Nemotron Ultra or Gemini Pro) to analyze ambiguities.
  4. Returns 3 to 5 targeted questions with recommended options and tradeoff analysis:
     - **Scope / CEO Lens**: What is the core value? What is the MVP cutoff?
     - **Engineering Lens**: State invariants, existing database schema, performance constraints.
     - **Reliability / Edge Cases**: Concurrency, offline behavior, error handling.
- **Outcome**: The user answers or picks options, establishing a shared contract.

### Step 2: Planning Phase (`@PLAN <requirement + answers>`)
- **Trigger**: User types `@PLAN <requirement with answers>` or clicks `📋 Plan Mode`.
- **Execution**:
  1. The `PlanHandler` loads `context/commands/plan.md` and rules.
  2. Inspects existing codebase files and conventions.
  3. Formulates a complete technical blueprint with:
     - **Objective & Deliberate Non-Goals (YAGNI)**: What will NOT be built.
     - **Existing Touchpoints**: Verified file paths and interfaces to modify.
     - **Architectural Tradeoffs**: Rationale for the chosen pattern.
     - **Step-by-Step Implementation Sequence**: Exact order of surgical edits.
     - **Verification Plan**: Specific tests, build commands, and acceptance criteria.
- **Outcome**: Read-only structured blueprint is delivered to the user with zero workspace mutations.

### Step 3: Execution Phase (`@AGENT` or Folder Agent)
- Once the plan is approved, the user triggers execution either via:
  - `@AGENT <requirement>`: Stages changes into a reviewable changeset for human verification.
  - **Folder Agent**: Autonomous loop in a bound local directory with state checkpointing to `.neurostack/` and live SSE streaming.

---

## 4. Code Architecture & Component Mapping

| Component | File Path | Responsibility |
|---|---|---|
| Command Enum | `src/enums/commandEnum.ts` | Centralized `PLAN` and `GRILL` enum definitions |
| Command Constants | `src/constants/commandConstants.ts` | Usage guides and descriptions for autocomplete |
| Plan Handler | `src/commands/handlers/planHandler.ts` | Orchestrates context loading, model dispatch, and plan emission |
| Grill Handler | `src/commands/handlers/grillHandler.ts` | Orchestrates adversarial question formulation across roles |
| Command Templates | `context/commands/plan.md`, `context/commands/grill.md` | LLM behavioral contracts for planning and grilling |
| Invariant Rules | `context/rules/plan_and_grill_guidelines.md` | Active system rules for zero-assumptions, YAGNI, and anti-slop |
| Command Registry | `src/index.ts`, `src/commands/registry.ts` | Runtime registration and `@` dispatcher |
| UI Controls | `src/web/views/index.hbs`, `public/js/chat.js` | Model dropdown, drive selector pills, and quick action buttons |

---

## 5. Verification & Testing

1. **Parser Verification**:
   - `parseUserInput('@PLAN ...')` resolves to `CommandName.PLAN`.
   - `parseUserInput('@GRILL ...')` resolves to `CommandName.GRILL`.
   - Command names are case-insensitive (`@plan`, `@grill`).
2. **Execution Safety**:
   - Both `@PLAN` and `@GRILL` are strictly read-only. They never create, mutate, or delete workspace files.
3. **Resumability & Persistence**:
   - Generated plans can be passed into `@AGENT` or saved into `plans/` / `.neurostack/` for multi-session continuity.
