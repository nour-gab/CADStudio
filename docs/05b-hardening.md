# Step 5½: Hardening the core

**Goal:** make Steps 2–5 fit the real project (students' drawings, survey coordinates, local saving, an agent, RL) before anything is built on top. Nine changes, each test-first and checked by sabotage, plus four problems the new tests found along the way.

```mermaid
flowchart LR
  T[Tutorial core<br/>Steps 2–5<br/>99 tests] --> H{{Step 5½<br/>hardening}} --> C[Core used from Step 6 on<br/>143 tests]
  H --- B["🐞 4 defects fixed"]
  H --- F["🧱 5 foundations added"]
  H --- D["🔍 4 discoveries"]
```

| # | Change | Kind | Commit |
|---|---|---|---|
| 1 | A crashing listener can't corrupt undo history | 🐞 defect | `fix: safe commits…` |
| 2 | Tolerances relative to scale | 🐞 defect | `fix: safe commits…` |
| 3 | No test defaults in production engines | 🐞 defect | `fix: safe commits…` |
| 4 | Every schema strict | 🐞 defect | `fix: safe commits…` |
| 5 | Layer operations | 🧱 foundation | `feat(ops): layer operations…` |
| 6 | Agent-readable errors | 🧱 foundation | `feat(ops): layer operations…` |
| 7 | Typed commands, tool schemas | 🧱 foundation | `feat(engine): typed commands…` |
| 8 | Log record v1, incremental hash | 🧱 foundation | `feat: log record v1…` |
| 9 | Restore an engine from its log | 🧱 foundation | `feat: log record v1…` |

## 1 · Safe commits

**Before:** a listener that threw stopped `execute` *after* the drawing changed but *before* the undo stack was updated. The next undo deleted the previous line instead.

```mermaid
sequenceDiagram
  participant E as Engine
  participant S as Sink (log)
  participant L as Listeners
  Note over E: 1. compute next state (pure, may throw)
  E->>S: 2. append record (may throw → nothing changed)
  Note over E: 3. install drawing + hash + history together
  E->>L: 4. notify each listener inside try/catch
  L-->>E: error → onListenerError (commit stays valid)
```

| Failure | Before | After |
|---|---|---|
| listener throws | change applied, **not undoable** | change applied, undoable, other listeners still run |
| sink throws | n/a | **nothing changes**: an unlogged change must not exist |

## 2 · Tolerances relative to scale

**Before:** "parallel" meant `|cross(r, s)| < 1e-9`, an *area*. Two crossing segments 0.00001 long have an area of 1e-10, so they were reported as parallel.

```mermaid
flowchart LR
  A["absolute: |r × s| < 1e-9"] -->|0.00001 mm detail| X["❌ 'parallel'"]
  R["relative: |r × s| ≤ 1e-10 · |r| · |s|<br/>(sine of the angle)"] -->|any size| OK["✅ same answer at every scale"]
```

New property: scaling a problem by k ∈ {10⁻⁶ … 10⁶} scales the answer by k (2,000 cases).

## 3 · No test defaults in production

**Before:** `new Engine()` used `id-1, id-2…` and a fixed 2026-01-01 clock. Two drawings both got id `id-2` and would overwrite each other once saved.

```mermaid
flowchart LR
  P[App, CLI, env server] -->|must pass| A["ids: uuidV7Ids()<br/>clock: systemClock"] --> E[new Engine]
  T[Tests] --> K["createTestEngine()<br/>@cadweb/engine/testkit"] --> E
  P -. "pnpm arch forbids" .-x K
```

## 4 · Strict schemas everywhere

`LayerSchema` and `DrawingSchema` became strict: `colour: "red"` on a layer is now an error, not silently dropped.

## 5 · Layer operations

Layers could only change *outside* the engine, which broke "every change is an operation".

```mermaid
stateDiagram-v2
  [*] --> Exists: layer.create<br/>(unique id, name unique ignoring case)
  Exists --> Exists: layer.patch<br/>(not id, strict fields, name still unique)
  Exists --> [*]: layer.delete
  note right of Exists
    delete is refused for layer 0 (INVALID)
    and while entities use it (IN_USE)
    inverse of delete = create at the SAME index
  end note
```

New commands: `layer.create`, `layer.update`, `layer.delete`, `layer.assign`.

## 6 · Errors the agent can read

```json
{ "code": "INVALID", "message": "Too small: expected number to be >0",
  "details": { "entityId": "c", "path": ["r"] } }
```

Codes: `NOT_FOUND` · `ALREADY_EXISTS` · `INVALID` · `IN_USE`. `JSON.stringify(err)` gives exactly this.

## 7 · Typed commands, the seed of the registry

```mermaid
flowchart LR
  spec["defineCommand({<br/>name: 'mirror',<br/>summary,<br/>args: Zod schema,<br/>build })"] --> f["mirrorEntities(args)<br/>validates first"]
  spec --> p["parseCommand(name, json)<br/>CLI · agent"]
  spec --> t["toolSchemas()<br/>JSON Schema per command"]
  spec --> l["logged args =<br/>cleaned args"]
```

13 commands. Bad arguments fail **before** anything runs, with the field path. Writing the schemas exposed a bug: `mirror` across two identical points silently reflected through a point. It's now rejected.

## 8 · Log record v1 and the incremental hash

```mermaid
classDiagram
  class TransactionRecord {
    logVersion = 1
    txId · seq
    drawingId · schemaVersion · sessionId
    command · args · actor · source · clientTs
    ops (op + inverse)
    hashBefore · hashAfter
    undoes? · redoes?
    episodeId? · taskId? · meta?
  }
```

The hash is now maintained per change instead of recomputed:

```mermaid
flowchart LR
  subgraph full["hashDrawing (from scratch)"]
    M1[metaHash<br/>layers, units] & S1["Σ entityHash<br/>mod 2⁶⁴"] --> H1[combine]
  end
  subgraph inc["Engine (per commit)"]
    S0[running Σ] -->|"− old hash of each touched entity<br/>+ new hash"| S2[new Σ] --> H2[combine]
  end
  H1 -. "property: always equal" .- H2
```

```mermaid
xychart-beta
  title "Hash cost per commit at 100,000 entities (ms)"
  x-axis ["full recompute", "incremental"]
  y-axis "ms" 0 --> 300
  bar [274, 0.01]
```

## 9 · Restore an engine from its log

Reopening a drawing or resuming an RL episode needs the undo history back, not just the drawing.

```mermaid
flowchart TD
  R[next record] --> S{seq expected?}
  S -->|no| X[throw]
  S --> D{same drawing?}
  D -->|no| X
  D --> HB{hashBefore = current hash?}
  HB -->|no| X
  HB --> U{undo/redo target on<br/>top of its stack?}
  U -->|no| X
  U --> A[apply ops]
  A --> HA{hashAfter matches?}
  HA -->|no| X
  HA --> I[install drawing, hash, history]
  I --> R
```

`Engine.restore(initial, records, opts)`. Property: after any session, a restored engine matches the live one through any further undo/redo sequence.

## What the new tests found

| Discovery | Found by | Fix |
|---|---|---|
| `mirror` with a zero-length line silently point-reflects | writing the argument schema | rejected with a field path |
| **−0**: `JSON.stringify(-0)` is `"0"` in JavaScript, `"-0.0"` in Python | property "logged args survive JSON" (twice: points, then angles) | every schema number goes through `NumSchema` (−0 → +0) |
| random sessions almost never deleted a layer from the **middle** of the order, so a lost-position bug was invisible to the properties | sabotage | weighted generators; Invariants 1–2 at 300 runs |
| a commit at 100k entities costs ~50 ms, and it's **not** the hash | timing probe | known limit, below |

```mermaid
xychart-beta
  title "Middle-of-order layer deletes per 300 random sessions"
  x-axis ["before weighting", "after weighting"]
  y-axis "deletes" 0 --> 12
  bar [3, 11]
```

## Known limit: the entity container is copied per commit

```mermaid
xychart-beta
  title "One commit at 100,000 entities (ms)"
  x-axis ["copy entities object", "Immer produce", "Map copy", "hash update"]
  y-axis "ms" 0 --> 60
  bar [53, 54, 44, 0.01]
```

Any immutable update copies the object that *holds* the changed entity: about 5 ms at 10k entities, about 50 ms at 100k. The fix (a bucketed or persistent-map entity store) changes the drawing's shape, so it's decided in M2 alongside the WebGL benchmark ([roadmap](design/roadmap.md#m2-drafting-mvp)).

## API changes for Steps 6 and later

The tutorial text from Step 6 on was written for the original API. When a step uses one of these, adapt it:

| The tutorial writes | Use instead |
|---|---|
| `new Engine({ ids: sequentialIds(), … })` in **tests** | `createTestEngine({ … })` from `@cadweb/engine/testkit` |
| `new Engine()` / `new Engine({ ids })` in **app code** (Step 12 `Editor`, Step 14 session) | `new Engine({ ids: uuidV7Ids(), clock: systemClock, … })` |
| Step 9: create `packages/engine/src/testkit/index.ts` | it exists: **add** `export * from "./random-session";`, keep `createTestEngine` |
| `record.args.undoes` | `record.undoes` |
| `createRectangle` with width or height 0 (Step 11 tool, two clicks on one line) | rejected as `INVALID`: the tool must ignore a zero-size drag |
| `createRectangle({ origin, width, height })` (Steps 13+) | `createRectangle({ a, b })`, opposite corners ([ADR 0012](adr/0012-commands-carry-picked-points.md), Step 11) |
| `moveEntities` / `copyEntities` `({ ids, delta })` | `({ ids, from, to })`; a plain displacement is `from: [0, 0], to: delta` (ADR 0012) |
| `createLine` with `a` equal to `b` | rejected as `INVALID` (ADR 0012) |
| Step 12 `ToolContext.hit` / `index.hit` | `ctx.pick` / `index.pick` (Steps 9 and 11) |
| `new Editor()` / `new Editor({ gridSize })` (Steps 13, 14) | `new Editor({ engine, … })`: the engine is required (Step 12) |
| `buildScene({ doc, index, selection, … })` every frame (Step 14) | one `SceneBuilder`, `builder.build(sceneInput(editor, camera))`; the input also carries `registry` (Step 13, [ADR 0014](adr/0014-scene-identity-and-screen-clipping.md)) |
| `renderSvg(scene)` every frame; `<polyline>` / `<polygon>` / `<circle>` in tests | one `SvgRenderer` and `renderer.last`; every entity is one `<path>` (Step 13) |
| `controller.scene()`, `editor.typed(...)` from React, count `"1 entities"` (Step 15) | `controller.frame().scene`, `controller.submit(text)`, `"1 entity"` (Step 14) |
| hash strings in expected output | same API, different values (new algorithm) |

## Checkpoint

- `pnpm check` green: **143 tests** (99 before).
- You can explain why the sink is written *before* the state changes, why tolerances must be relative, and why −0 is a cross-language problem.

```mermaid
xychart-beta
  title "Tests after each step"
  x-axis ["Step 2", "Step 3", "Step 4", "Step 5", "Step 5½"]
  y-axis "tests" 0 --> 150
  bar [27, 52, 77, 99, 143]
```

Next: [Step 6: CLI and architecture tests →](06-cli-and-architecture-tests.md)
