# ADR 0009: Harness and evals before training

**Status:** accepted · 2026-12-05 · M5–M6

## Context

"Harness or RL" is not a choice. RL needs a reward and a task distribution, or it optimises noise. CAD is unusual: results can be checked automatically against a specification.

## Decision

```mermaid
flowchart LR
  A["Eval suite<br/>(from M2)"] --> B[Harness iteration] --> C[SFT] --> D[Preference learning] --> E[RL with<br/>verifiable rewards]
```

Each step must show gains on **held-out** tasks before the next starts. Details: [agent-and-rl.md](../design/agent-and-rl.md).

## Consequences

The benchmark exists on the agent's first day, and the checkers double as student exercises and end-to-end tests.
