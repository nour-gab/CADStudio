# Step 23: Selection sets and grips

**Phase B · size M · depends on 17, 19**

## Why

`Select objects:` is the most frequent prompt in desktop CAD, and its options (`W`, `C`, `F`, `WP`, `CP`, `ALL`, `L`, `P`, `R`, `A`, Shift to remove) are pure muscle memory. Grips are how students edit without commands at all. Both must feel identical.

## Scope

| In | Out |
|---|---|
| `selection` request in the runtime with every option: implied window/crossing by drag direction, `W`, `C`, `BOX`, `AU`, `F` (fence), `WP`, `CP` (polygons), `ALL`, `L` (last), `P` (previous), `R`/`A` (remove/add mode), `U` (undo last pick), `SI` (single), Shift+click to remove | `G` (group, Part 4) |
| noun-verb (`PICKFIRST`) and verb-noun; `PICKADD`; `PICKBOX` size | |
| lasso by press-and-drag (on by a variable) | |
| hover highlight (selection preview), selection cycling for overlapping entities | |
| `QSELECT` (by type, property, operator, value), `SELECTSIMILAR` | |
| grips per entity type from the registry: endpoints, midpoints, centers, quadrants, vertices; `GRIPS`, `GRIPSIZE`, colours | multifunction grip menus (P2) |
| hot grip modes: Stretch → Move → Rotate → Scale → Mirror by Space or Enter, with Base point, Copy, Reference, Undo options; multiple hot grips with Shift | |

## Design

```mermaid
stateDiagram-v2
  direction LR
  state "Scale" as Scaling
  [*] --> Cold: entity selected, grips shown
  Cold --> Hot: click a grip
  Hot --> Stretch
  Stretch --> Move: Space
  Move --> Rotate: Space
  Rotate --> Scaling: Space
  Scaling --> Mirror: Space
  Mirror --> Stretch: Space
  Stretch --> Cold: click commits stretch
  Move --> Cold: click commits move
  Rotate --> Cold: click commits rotate
  Scaling --> Cold: click commits scale
  Mirror --> Cold: click commits mirror
  Hot --> Cold: Esc
```

- **A grip edit is a script** (Step 17) started by the click, with the grip as base point; it commits the same engine command `MOVE`/`ROTATE`/… would. The log cannot tell a grip edit from a typed one except by its picks — which is the point (ADR 0012).
- Grip positions come from the registry's `grips(entity)`; stretching a grip calls `stretchGrip(entity, gripIndex, to)`, also in the registry, so new entity types bring their own grips.
- Fence and polygon selection use the kernel's intersection (Step 18) for crossing tests; the spatial index narrows candidates.
- Only grips of entities near the viewport are built; a 100k-vertex polyline shows vertex grips near the cursor only (budget below).

## Work breakdown

| # | Task | Size |
|---|---|---|
| 1 | Selection request and option parser; window/crossing/fence/polygons on the spatial index | M |
| 2 | Previous/Last bookkeeping, `PICKFIRST`/`PICKADD`, Shift remove, lasso | S |
| 3 | Hover preview and cycling | S |
| 4 | Registry grips and `stretchGrip` for every M2 entity | M |
| 5 | Grip scripts and mode cycling; multiple hot grips | M |
| 6 | `QSELECT`, `SELECTSIMILAR` | S |

## Tests

| Kind | What |
|---|---|
| differential | every selection mode against a brute-force filter on random drawings |
| property | grip stretch then undo restores the hash; a grip Move logs the same command as `MOVE` with the same points |
| parity L2/L4 | `Select objects:` sessions with every option; grip mode cycling |
| benchmark | showing grips for 1,000 selected entities ≤ 4 ms; hover preview at 100k ≤ 2 ms |

**Break it on purpose:** crossing mode by drag direction inverted · Previous forgets after an undo · grips on locked layers editable.

## Exit criteria

- [ ] Every selection option works in any command that asks for objects.
- [ ] Grips and their five modes, with Copy and Base point, match the transcripts.
