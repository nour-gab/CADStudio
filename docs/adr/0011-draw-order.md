# ADR 0011: Draw order is id order

**Status:** accepted · 2026-12-09 · implemented in [Step 9](../09-spatial-index-and-selection.md#how-this-step-was-built-in-the-repo)

## Context

Overlapping entities need a stacking order for painting and for picking: later ones on top, and an undone delete back at its old depth. The tutorial kept a counter inside the spatial index. A probe showed that this breaks as soon as a drawing is reloaded:

```mermaid
sequenceDiagram
  participant U as User
  participant D as Drawing (entities object)
  participant I as Index z-counter (tutorial)
  U->>D: create A, create B
  Note over I: A=0, B=1 → A below B ✅
  U->>D: delete A, undo
  Note over D: key order is now B, A
  Note over I: A keeps z=0 → A below B ✅
  U->>D: save, reopen (rebuild index)
  Note over I: z from key order → B=0, A=1 → A ABOVE B ❌
```

The live session, the reopened file, the renderer and the agent's observation would disagree, and RL replays would not be reproducible.

## Decision

The draw order is the order the ids sort in. As in DXF, where the default order is handle order:

```mermaid
flowchart LR
  G["IdGenerator contract:<br/>each id sorts after the previous"] --> U["UUIDv7 (production)<br/>monotonic in a process"]
  G --> S["sequentialIds (tests)<br/>id-00000001, zero-padded"]
  U & S --> O["compareDrawOrder(a, b)<br/>@cadweb/doc-model"]
  O --> R[renderer] & P[pick / box select] & A[agent observation] & X[DXF export]
```

- Nothing is stored and nothing is hashed separately: the ids are already in the drawing and in its hash.
- Undoing a delete restores the same id, so the entity returns at the same depth.
- Every query of the spatial index returns ids in draw order, never in R-tree order.
- Comparison is by UTF-16 code unit. Ids are ASCII, so Python's `<` gives the same order.

## Consequences

| | |
|---|---|
| ✅ | Live, reloaded, replayed and restored drawings stack identically (property-tested) |
| ✅ | Zero storage and zero hashing cost |
| ⚠️ | The contract lives in the `IdGenerator`: a new generator must keep ids sorted (`adapters.test.ts` checks both) |
| ⚠️ | Ids from two devices with skewed clocks interleave by timestamp. That matters only once collaboration exists, and the server will assign order then. |
| ⏳ M3 | Explicit "bring to front / send to back" (hatches under lines) becomes an override table on top of this default, like DXF's `SORTENTSTABLE` |
