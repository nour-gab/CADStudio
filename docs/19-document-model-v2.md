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

- [ ] v2 schema with all M2 entities; v1 logs replay.
- [ ] Entity store ADR accepted; commit budget met.
- [ ] Layer, linetype and variable ops are undoable and logged.


## When the step is built

Add **"How this step was built in the repo"** above this section, as in Steps 13–15: what changed from this plan and why, the measurements, the sabotage table, and **API notes for later steps**. Then update the next step's start box if anything it relies on changed, and tick the step in [progress](progress.md).
