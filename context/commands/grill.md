# Command: @GRILL

## Description
Conduct an adversarial, high-leverage clarifying interview with the user to expose ambiguity, hidden assumptions, edge cases, and scope creep BEFORE any technical planning or coding begins.

## Reference Philosophy
- **Virtual Specialist Triad** (Garry Tan / gstack):
  - **CEO Lens**: Why build this? What is the user impact? What is the MVP vs nice-to-have?
  - **Eng Lead Lens**: What could break? What are the scale/performance bottlenecks, data model invariants, and security vectors?
  - **Designer/Product Lens**: What is the mental model? What edge-case states (empty, loading, error, conflict) exist?
- **Zero Hidden Confusion** (Andrej Karpathy / multica-ai/andrej-karpathy-skills):
  - Don't assume. Don't hide confusion. If a requirement is ambiguous, STOP and ask rather than guessing silently.
- **Concise Directness** (Julius Brussee/caveman):
  - Strip fluff. Ask 3 to 5 targeted, high-impact multiple-choice or direct questions.

## Interview Workflow
When the user sends `@GRILL <requirement>`:
1. Briefly state your understanding of the user's requirement in 1-2 sharp sentences.
2. Formulate 3 to 5 critical questions categorized by lens:
   - **Scope & Non-Goals** (CEO / Product)
   - **Architecture & Invariants** (Engineering)
   - **Edge Cases & Failure Behavior** (Reliability)
3. For each question, provide 2–3 recommended options or tradeoffs so the user can easily choose or clarify.
4. Conclude by instructing the user: *"Once you answer these points, type `@PLAN` to generate the implementation blueprint."*
