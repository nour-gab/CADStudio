# ADR 0019: Entities live in a bucketed persistent store

**Status:** accepted · 2026-12-13 · built in [Step 19](../19-document-model-v2.md)

## Context

A drawing is immutable: every commit makes a new one, which is what undo, the verifiable log ([ADR 0010](0010-verifiable-log.md)) and cheap change detection in the renderer rely on. Until Step 19 the entities were a plain `id → entity` object copied by Immer on every op, so **a commit cost grew with the drawing**, not with the change. Measured on this machine before the change (50-op commits):

| Entities in the drawing | 0 | 1,000 | 5,000 | 10,000 | 12,000 |
|---|---|---|---|---|---|
| ms per 50-op commit | 5.9 | 16.2 | 60 | 135 | 171 |

That is ≈2.7 ms per op at 10k, linear: ≈27 ms per op at 100k, and a 1,000-op `ARRAY` at 100k would take ≈27 s. Grips (Step 23) commit on every drag step.

## Decision

```mermaid
flowchart LR
  subgraph store["EntityStore (immutable)"]
    B0["bucket 0<br/>Map id→entity"]
    B1["bucket 1"]
    BN["… bucket 255"]
  end
  ID["id"] -->|"FNV-1a mod 256"| B1
  W["with(e) / without(id)"] -->|"copy ONE bucket<br/>+ the 256-slot array"| store2["new EntityStore<br/>shares 255 buckets"]
  store -->|"ids(): sorted once per version,<br/>only when someone iterates"| ORDER["draw order (ADR 0011)"]
  store -->|toJSON| REC["plain record in the file"]
```

1. **`EntityStore`** in `doc-model`: 256 buckets chosen by an FNV-1a hash of the id, each an immutable `Map`. `with`/`without` copy one bucket (≈400 entries at 100k) and the 256-slot array; everything else is shared. `get`/`has` are O(1).
2. **Iteration is in draw order** (ids sorted, [ADR 0011](0011-draw-order.md)), computed lazily once per store version and cached. Nothing on the per-commit path iterates: the spatial index and the hash are incremental.
3. **The store is invisible to the file and the hash.** `toJSON` gives the plain sorted record, so `JSON.stringify(drawing)` is the file form; `DrawingJsonSchema` describes that form and `DrawingSchema` parses it into a `Drawing` whose `entities` is a store. The canonical hash sums entity hashes, which does not depend on any container order.
4. Small tables (layers, linetypes, variables) stay plain objects changed with Immer: they are small, and plain data is easier to read in tests.

Options considered:

| Option | Single commit at 100k | Reads | Cost |
|---|---|---|---|
| copy the object (before) | ≈27 ms (extrapolated) | direct | none |
| **bucketed (chosen)** | **0.056 ms** median, 0.12 ms p95 | one extra hash | ~100 lines, no dependency |
| HAMT (persistent hash trie) | ≈0.01 ms | log₃₂ lookups | a dependency or ~300 lines |

The bucketed store is 480× faster than the copy and 5× slower than a HAMT would be, far inside the 5 ms budget; a HAMT can replace it behind the same API if a profile ever asks.

## Consequences

- Measured at 100k entities: single-entity commit 0.056 ms median (budget 5 ms, kept by `packages/engine/src/commit-budget.test.ts`); a 1,000-entity commit 54 ms; `get` 0.15 µs; building the store 47 ms; the first draw-order iteration after a change 23 ms (sorting 100k ids), cached after that.
- Code reads entities with `doc.entities.get(id)`, `ids()`, `values()` or `for … of`, never `doc.entities[id]`; the type checker enforces it.
- Whole-drawing iteration (layer delete's in-use check, `ALL`, a typed pick) pays the 23 ms sort once per version at 100k. If a hot path ever needs it every commit, keep the sorted ids incrementally (insert into the cached array) instead of re-sorting.
- Vitest's `toEqual` compares stores by iteration, so drawings still compare by value in tests.

## Amendment (Step 27): transient batches

A commit of many entities (an `ARRAY` of 100 × 100) still copied a bucket per op: 10k creates at 100k entities took 360 ms, and so did `COPY` Array. `applyOps` now runs a batch on a **transient** store: each bucket is copied the first time the batch touches it, then changed in place; `persistent()` freezes it at the end. The source store never changes, and a throw part way drops only the transient.

| Commit at 100k entities | Before | Transient |
|---|---|---|
| 1 entity | 0.056 ms | unchanged (one op: no transient) |
| 10k creates (`ARRAY` 100 × 100) | ≈360 ms | ≈22 ms in `applyOps`, under the 150 ms budget for the whole commit |
