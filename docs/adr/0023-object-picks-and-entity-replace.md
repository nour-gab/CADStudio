# ADR 0023: Object picks are point requests; modify commands replace entities through `entity.replace`

**Status:** accepted · 2026-12-14 · Step 26

## Context

`TRIM`, `EXTEND` and `OFFSET` ask "Select object to trim" and need two things from one click: which object, and *where on it* (the piece to remove, the end to extend, the side). A `selection` request answers ids only. The agent and `.scr` scripts must be able to make the same pick by typing, as the reference's scripts do (a point at a select-object prompt picks there).

The results are not moves: a trimmed line becomes two lines, an xline becomes a ray, a circle becomes an arc, an offset copies a source's layer and linetype. The engine had `entity.update` (patch fields of one type) and creates per type, nothing that turns one entity into others.

## Decision

```mermaid
flowchart LR
  U["click (Shift held?)<br/>or typed x,y"] --> R["PointRequest {pick: true}<br/>no osnap, ortho, polar, grid"]
  R --> A["answer {kind: point, p, shift?}"]
  A --> S["script: ctx.pickAt(p) → id<br/>p → parameter → piece / end / side"]
  S --> K["modify/curves.ts (pure):<br/>curveOf · cutsOf · keptSpans · extendEnd · shapesOf"]
  K --> C["entity.replace {changes: [{id, with: shapes}]}<br/>entity.derive {from, shapes}<br/>entity.update (EXTEND of a polyline)"]
  ED["Editor host: pick = spatial index<br/>search(box) = index"] -.-> S
  HL["headless host: scans"] -.-> S
```

- An object pick is a `point` request with `pick: true`. The editor gives it no snap; a click carries `shift` (TRIM ↔ EXTEND). The script resolves the object with `ScriptContext.pickAt(p)` and the piece from `p` by curve parameter, never by screen distance.
- `ScriptContext.near(box)` is the broad phase for cutting edges. The editor answers `pick` and `near` from its spatial index (a TRIM pick at 100k entities: 0.3 ms); the headless host scans.
- `entity.replace` takes a list of `{id, with: shapes}`: each shape is entity fields without an id, inheriting the source's layer, colour, linetype, scale and lineweight unless it sets them; the first shape keeps the source's id; no shapes deletes it. One list is one transaction, so a TRIM fence over several objects undoes in one step.
- `entity.derive` creates shapes from a source that stays (OFFSET), with the same inheritance.

## Consequences

- The agent trims, extends and offsets with the same commands and the same typed points as a student; the engine-level commands are also tools on their own (`entity.replace` can split anything into anything valid).
- Draw order follows ids, so the piece that keeps the source's id keeps its place and extra pieces (a split line's second half) land on top. `shortcut:` give them the source's place once `DRAWORDER` makes draw order user-visible (Step 35, [ADR 0011](0011-draw-order.md)).
- A pick in empty space does nothing; the reference starts a freehand fence or crossing window there. `shortcut:` the typed `Fence`/`Crossing` options cover it.
