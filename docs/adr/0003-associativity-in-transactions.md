# ADR 0003: Dependent objects update in the same transaction

**Status:** accepted · 2026-12-05 · M3

## Context

Dimensions follow the geometry they measure; hatches follow their boundary. If those updates happen outside the user's transaction, undo leaves stale dimensions and replay diverges.

## Decision

```mermaid
sequenceDiagram
  participant U as User
  participant E as Engine
  participant I as Dependency index
  participant L as Log
  U->>E: move line L1
  E->>E: ops: patch L1
  E->>I: who depends on L1?
  I-->>E: dimension D7
  E->>E: derived op: patch D7 (recomputed)
  E->>L: one transaction [patch L1, patch D7*]
  Note over L: * marked derived.<br/>Undo inverts both.<br/>Replay applies, never recomputes.
```

- Associative entities store **references** (entity id + which point or segment) and a **cached** copy of their geometry.
- If a referenced entity is deleted, the dependent is deleted or disassociated (keeps its cache). Either is an op.

## Consequences

- Replay stays a pure fold over the log.
- New property test: after any session, every cache equals a fresh recomputation.
