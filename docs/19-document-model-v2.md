# Step 19: Document model v2 and the entity store

**Phase A · size L · depends on 18 · applies [ADR 0002](adr/0002-dxf-shaped-document-model.md), new ADR for the entity store**

> **In this repo: start state.** Step 18 ticked. **What exists:** `DrawingSchema` v1 in `packages/doc-model/src/schema.ts` (line, circle, polyline with `closed`; layers `{id, name, color: string, visible, locked}`; `units` mm/cm/m/in; `SCHEMA_VERSION = 1`); `EntityKind` in `registry.ts` (`bounds`, `distance`, `intersectsBox`, `mapPoints` for **rigid** maps only, `snapPoints`, `primitives`, `*Near` fast paths); `canonical.ts` hashes; the engine already has `layer.create/update/delete/assign`; Step 5½ measured the per-commit copy. From Step 17: `Vars` in `packages/commands/src/vars.ts` keeps **drawing-scope** variables (`SNAPMODE`, `SNAPUNIT`, `GRIDUNIT`, `LUPREC`) in memory (a `shortcut:` comment marks it); task 6's `var.set` op moves them into the drawing, so they become undoable and travel with the file, without changing the `vars.get/set` API. From Step 18: `Primitive` has `arc` and `ellipse` kinds, `fromBulge`/`bulgeOf` convert polyline bulges, and `curve.ts` gives `bboxOf`, `pointAt`, `closestPoint` for the new entity kinds' registry entries (the renderer already draws arcs and ellipses). The engine's cost per commit grows with the drawing (0.46 ms per line at 1k lines, 0.95 ms at 4k, headless): the store must fix that too.
>
> **Touches:** `doc-model` (schema v2, migration, ACI table, registry v2, new entity kinds), `ops` (table and variable ops), `engine` (entity store, extended layer commands), `renderer/src/scene.ts` (ByLayer resolution), a new ADR for the store.
>
> **Hands off:** schema v2, the **registry v2 contract** (below) that Steps 22–27 fill in, O(changed) commits.
>
> **Checkpoint:** `pnpm check`; the commit benchmark meets its budget; every v1 test fixture replays.

## Why

Today a drawing has lines, circles and polylines; layers have a name, colour string, visible and locked; units are four values. The replica needs DXF's model: tables (layers, linetypes, later text and dimension styles), colour as ACI index or true colour with ByLayer/ByBlock, lineweights, linetype scale, the M2 entities, and drawing-scope system variables. Changing the schema is cheap now and expensive after DXF and persistence ship. And a commit costs ≈50 ms at 100k entities because the entities object is copied: grips and `ARRAY` will hit that every frame.

## Scope

| In | Out |
|---|---|
| `schemaVersion` 2 with a migration from 1 (old logs replay to the same geometry) | blocks, spaces, layouts (Part 4) |
| entity base: `layer`, `color` (`ByLayer`, `ByBlock`, ACI 1–255, true colour), `linetype` (`ByLayer`, name), `ltscale`, `lineweight` (`ByLayer`, enum in 1/100 mm) | text, dimensions, hatch (Part 4) |
| entities: line, circle, arc, ellipse, lwpolyline with bulges and width, point, xline, ray, spline | |
| tables: layers (name, color, linetype, lineweight, on, frozen, locked, plot), linetypes (pattern from `.lin`) | |
| drawing variables record (`vars`), from ADR 0017 | |
| entity store with O(changed) commits | |
| registry entries for each new entity: primitives, snap points, grips (used by 23), bbox | |

## Design

```mermaid
classDiagram
  direction LR
  class Drawing {
    id
    schemaVersion 2
    vars
    tables
    entities
  }
  class Tables {
    layers
    linetypes
  }
  class Layer {
    name
    color
    linetype
    lineweight
    on
    frozen
    locked
    plot
  }
  class EntityBase {
    id
    type
    layer
    color
    linetype
    ltscale
    lineweight
  }
  Drawing *-- Tables
  Tables *-- Layer
  Drawing o-- EntityBase
  EntityBase <|-- Line
  EntityBase <|-- Circle
  EntityBase <|-- Arc
  EntityBase <|-- Ellipse
  EntityBase <|-- LwPolyline
  EntityBase <|-- Point
  EntityBase <|-- XLine
  EntityBase <|-- Ray
  EntityBase <|-- Spline
```

**Registry v2 contract.** Five later steps add per-type behaviour. Declaring the whole contract here (with stubs) keeps the registry one coherent interface instead of growing by accident:

| Method | Replaces or adds | Filled in by |
|---|---|---|
| `transform(e, m)` with an affine matrix | replaces rigid-only `mapPoints` (circles scale their radius; non-uniform scale turns a circle into an ellipse, as the reference does) | 19 |
| `grips(e)`, `moveGrip(e, i, to)` | new | 23 |
| `stretch(e, window, delta)` | new: which vertices move under `STRETCH` | 27 |
| `explode(e)` | new: the entities an entity breaks into | 27 |
| `properties(e)`, `setProperty(e, key, value)` | new: palette fields with types and units | 22 |
| `snapPoints(e)` with more kinds; `snapCandidates` for deferred snaps | extends | 24 |
| `primitives(e)` with arcs, ellipses, splines | extends | 19 |

DXF mapping stays **out** of the registry, in `@cadweb/dxf` keyed by type, so `doc-model` never knows a file format; a test there fails when a registered type has no mapper (Step 30).

**Colour** is `{ kind: "bylayer" } | { kind: "byblock" } | { kind: "aci", index } | { kind: "rgb", r, g, b }`. The ACI palette (256 entries) is a fixed table; colour 7 shows white on dark and black on light, as users expect.

**Entity store options**, decided by measurement in this step and recorded as an ADR:

| Option | Commit of 1 change at 100k | Read cost | Complexity |
|---|---|---|---|
| copy the object (today) | ≈50 ms | direct | none |
| bucketed: 256 buckets by id hash, copy one bucket | ≈0.2 ms (expected) | one extra lookup | low |
| persistent hash map (HAMT) | ≈0.01 ms | log32 lookups | a dependency or 300 lines |

The canonical hash ([ADR 0010](adr/0010-verifiable-log.md)) must not depend on the choice: it hashes sorted ids, whatever the container.

## Work breakdown

| # | Task | Size |
|---|---|---|
| 1 | Benchmark the three stores on the 100k fixture: single commit, 10k-entity commit, iteration, memory | S |
| 2 | Entity store ADR and implementation behind the existing `Drawing` API | M |
| 3 | Schema v2 (Zod, `z.strictObject`, `NumSchema`), ACI table, lineweight enum | M |
| 4 | Migration v1 → v2 as a pure function; replay of v1 logs through it | S |
| 5 | Registry v2 contract (table above) with stubs; entries for the new entities (primitives, snaps, bbox, `transform`) | M |
| 6 | Ops for tables and vars with inverses (`layer.create/update/delete`, `linetype.load`, `var.set`) | M |
| 7 | Renderer resolves ByLayer colour/linetype/lineweight in `SceneBuilder` | S |

## Tests

| Kind | What |
|---|---|
| property | every v1 log replays through the migration to a v2 drawing whose geometry equals the v1 geometry |
| property | every new op's inverse restores the hash; random op sequences replay to the same hash |
| property | the store choice is invisible: random commits produce the same canonical hash as the copying store |
| unit | ACI 7 contrast rule; lineweight enum round trip; ByLayer resolution |
| benchmark | single-entity commit at 100k ≤ 5 ms |

**Break it on purpose:** hash the container's iteration order · forget to migrate a v1 polyline's `closed` · resolve ByLayer at commit time instead of draw time (a later layer colour change would not show).

## Exit criteria

- [x] v2 schema with ~~all~~ the M2 entities the kernel draws today (line, circle, arc, ellipse, polyline with bulges); point, xline, ray, spline and polyline widths moved to Step 25 (see below); v1 logs replay.
- [x] Entity store ADR accepted ([ADR 0019](adr/0019-entity-store.md)); commit budget met (0.056 ms at 100k, budget 5 ms).
- [x] Layer, linetype and variable ops are undoable and logged.


## How this step was built in the repo

```mermaid
flowchart TB
  subgraph dm["packages/doc-model/src"]
    COLOR["color.ts<br/>Color, ACI table, lineweights"]
    SCHEMA["schema.ts<br/>v2 file form (DrawingJsonSchema)"]
    STORE["store.ts<br/>EntityStore (ADR 0019)"]
    DRAW["drawing.ts<br/>Drawing, DrawingSchema, newLayer"]
    MIG["migrate.ts<br/>v1 → v2 drawings and ops"]
    KINDS["entities/<br/>line · circle · arc · ellipse · polyline"]
  end
  COLOR --> SCHEMA --> DRAW
  STORE --> DRAW --> MIG
  OPS["ops apply.ts<br/>store for entities;<br/>linetype.load/unload, var.set"] --> DRAW
  VARS["commands Vars.attach(engine)<br/>drawing-scope → doc.vars"] -->|"var.set command"| ENG["engine"]
  SCENE["renderer scene.ts<br/>ByLayer resolved at draw time"] --> COLOR
```

**What changed from the plan, and why**

| Plan | Built | Why |
|---|---|---|
| benchmark three stores, then choose | measured the copying store (2.7 ms per op at 10k, linear), built the bucketed one, measured it (0.056 ms at 100k) | the bucketed store meets the budget 90× over; a HAMT would add a dependency or 300 lines for a gain nobody can feel ([ADR 0019](adr/0019-entity-store.md)) |
| colour `bylayer` as a kind | ByLayer is an **absent** `color` (also `linetype`, `lineweight`) | one way to say one thing, so equal drawings hash equal; a palette "ByLayer" choice patches the field to `null` |
| field names `layer`, `on` | kept `layerId`, `visible` | renaming would touch every test and the agent's tools for no behaviour; the DXF exporter (Step 30) maps names |
| point, xline, ray, spline, polyline widths | not built (Step 25) | each needs a kernel kind (infinite lines, splines) or the renderer (widths) first; arcs and ellipses already had both from Step 18 |
| registry v2 with stubs for grips, stretch, explode, properties | only `transform` (replaces `mapPoints`) | a stub that throws is a promise without a test; each later step adds its method with its tests |
| `transform` with any affine map | conformal maps only (move, rotate, mirror, uniform scale); a non-uniform scale of a round shape throws | no command scales non-uniformly yet (`shortcut:` until block inserts with unequal X/Y scale) |
| ACI table copied from the reference | computed from its pattern (24 hues × 5 levels × full/pale, fixed 1–9, greys 250–255) | no table to copy without the reference's files; a `shortcut:` marks it for exact DXF colour round trips |
| — | layer commands take an ACI number or `#rrggbb` (and their parsed form, so logged args parse back) | typing `1` for red is the reference's way; the agent keeps hex |
| — | `fromBulge` treats \|bulge\| < 1e-6 as straight | the registry property test found a denormal bulge giving an infinite radius (NaN); between 1e-8 and 1e-6 the far centre loses more precision than the bow is worth |

**Variables in the drawing.** `Vars.attach(engine)` (called by the runtime) makes drawing-scope variables read `doc.vars` and write through a `var.set` command, so `GRIDMODE`, `SNAPUNIT` and the rest undo with `U`, are logged, and will be saved with the file. Setting the same value commits nothing. Values the host sets before attaching (an editor's `gridSize`) stay as the fallback, so creating an editor commits nothing.

**Measurements** (Node, 100k lines): single-entity commit 0.056 ms median, 0.12 ms p95 (before: ≈27 ms, extrapolated from 2.7 ms at 10k); 1,000-entity commit 54 ms; `get` 0.15 µs; store from 100k entities 47 ms; first draw-order iteration after a change 23 ms, then cached.

**Tests:** the store answers exactly like a plain record after any sequence of puts and deletes (size, draw order, `get`, JSON, and the same entity sum); old versions never change; registry properties now cover arcs, ellipses and bulged polylines (on-curve distance, box tests both ways, tight bounds, snap points on the curve, near queries); `transform` (rotated and mirrored arcs land on the mapped ends, mirrored half ellipse, bulges negate, scale scales radii, non-uniform scale throws); migration keeps geometry for random v1 drawings; a random v1 log replays after migration and its inverses restore the hash; random op sessions (with `var.set`, `linetype.load/unload`, layer linetypes, coloured entities) undo to the same hash; ACI samples and lineweights; ByLayer, ACI 7 and ByBlock in the scene; `GRIDMODE 0` then `U`; the commit budget.

| Sabotage | Caught by |
|---|---|
| the entity hash depends on iteration order | store invisibility property, engine hash invariant, CLI replay |
| the migration forgets a v1 polyline's `closed` | migration geometry property |
| ByLayer resolved at commit time (layer colour baked into the entity) | "a layer colour change is seen", op inverse properties, runtime tests |

**API notes for later steps**

- Read entities with `doc.entities.get(id)`, `.has`, `.ids()` (draw order), `.values()`, `for … of`, `.size`; never index them. Build a drawing in a test with `{ ...createDrawing("d"), entities: EntityStore.from([...]) }`.
- **The file form is `DrawingJson`** (`drawingToJson(doc)` or `JSON.stringify(doc)`); `DrawingSchema.parse(json)` gives a `Drawing`; `migrateDrawing(json)` accepts v1 or v2. Ops in a v1 log go through `migrateOpV1` (each record carries its `schemaVersion`). Step 20 uses these on load.
- `newLayer(id, name, over)` makes a layer with the reference's defaults; the colour helpers are `aci(n)`, `rgbFromHex`, `colorToHex`, `isInk`.
- The registry's `transform(e, t)` takes a geometry `Transform` (`translation`, `rotation`, `reflection`, `scaling`); `SCALE` (Step 26) is `scaling(k, base)`.
- Drawing-scope variables change only through `vars.set` (which commits) once attached; tests that need a value without a commit pass it to the editor before the runtime attaches.

## When the step is built

Add **"How this step was built in the repo"** above this section, as in Steps 13–15: what changed from this plan and why, the measurements, the sabotage table, and **API notes for later steps**. Then update the next step's start box if anything it relies on changed, and tick the step in [progress](progress.md).
