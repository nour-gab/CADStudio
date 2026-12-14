# Step 26: Modify I (offset, trim, extend, fillet, chamfer)

**Phase C · size L · depends on 18, 23, 25**

> **In this repo: start state.** Steps 18, 23 and 25 ticked. **What exists:** kernel `intersect`, `paramOf`, `split`, `offset`, `filletSolve`, `chamferSolve` (Step 18); `getSelection` (Step 23); `FILLETRAD` does not exist yet (add it here); `OFFSETDIST` (Step 25: session, −1 means Through). From Step 25: the kernel kind `infinite` (XLINE, RAY: t unbounded, t ≥ 0 for a ray). `piece`/`split` give finite pieces, `withStart`/`withEnd` keep it whole and `filletSolve` refuses it, so decide here what TRIM/EXTEND/OFFSET do to xlines and rays (the reference turns a trimmed xline into a ray and a trimmed ray into a line). Points have no curve primitives: TRIM and OFFSET skip them.
>
> **Touches:** `engine` (`entity.split`, `entity.replace` commands if not already present), `commands/src/modify/`, `evals`, `parity/`.
>
> **Hands off:** the five most-used modify commands. **Gate C (beta) starts counting after this step.**
>
> **Checkpoint:** `pnpm check`; L3 ≥ 95 % on the step's sessions; the fuzz suite (random drawings × random picks) green.

## Why

These five are what students use most after `LINE`, and the hardest to make identical: they depend on picking the right side, the right piece and the right corner, and they fail in visible ways at the edges. They get the most property tests in the project.

## Scope

| Command | Alias | Options to replicate |
|---|---|---|
| `OFFSET` | `O` | distance (`OFFSETDIST`), `Through`, `Erase`, `Layer` (current/source), `Multiple`, `Undo`, `Exit`; side by pick |
| `TRIM` | `TR` | quick mode (all as edges) and standard mode (select edges), `Fence`, `Crossing`, `Project` (2D: none), `Edge` extend/no extend, `eRase`, `Undo`; Shift+pick extends |
| `EXTEND` | `EX` | same structure as `TRIM`, Shift+pick trims |
| `FILLET` | `F` | `Radius` (`FILLETRAD`), `Polyline` (all vertices), `Trim`/`No trim`, `Multiple`, `Undo`; radius 0 makes a sharp corner; Shift+pick = radius 0; parallel lines get a half circle |
| `CHAMFER` | `CHA` | `Distance` (`CHAMFERA`, `CHAMFERB`), `Angle`, `Method`, `Polyline`, `Trim`, `Multiple`, `Undo`; Shift+pick = sharp corner |

## Design

```mermaid
sequenceDiagram
  autonumber
  participant U as user
  participant S as TRIM script
  participant K as kernel (18)
  participant E as engine
  U->>S: pick on a piece of an entity (quick mode)
  S->>K: intersections of the entity with all visible cutting edges
  K-->>S: hits with parameters, sorted along the entity
  S->>S: piece = interval of parameters containing the pick
  S->>E: entity.split + entity.delete piece (one transaction)
  S-->>U: next "Select object to trim" prompt, Undo available
```

- **Which piece** is decided by parameter intervals between consecutive hits, not by screen distance; the pick parameter comes from `paramOf(pick)`.
- **Closed entities** (circle, closed polyline) need two hits to trim; with one hit the reference refuses, and so do we, with its message.
- **Fillet corner choice** uses the pick points on each entity: the kept parts are the ones the picks are on, as in the reference.
- **Each pick is its own transaction** inside the command, so `Undo` inside `TRIM` and `U` after it both work as expected.
- Commands use the kernel's offset/fillet/chamfer solvers (18); this step adds selection-side logic and prompts.

## Work breakdown

| # | Task | Size |
|---|---|---|
| 1 | `OFFSET` with all options; polyline offset with joins | M |
| 2 | `TRIM`/`EXTEND` quick and standard modes, fence/crossing, Shift swap | L |
| 3 | `FILLET` incl. polyline mode and parallel lines | M |
| 4 | `CHAMFER` incl. angle method and polyline mode | M |
| 5 | Eval tasks with geometric checkers | S |

## Tests

| Kind | What |
|---|---|
| property | trim then undo is the identity; trim never creates entities outside the original curve; extend reaches exactly the boundary (on-curve within tolerance) |
| property | offset of a closed shape stays closed and is at distance d everywhere (sampled); offset by d then by −d returns the original for convex shapes |
| property | fillet arc is tangent to both kept pieces; radius 0 gives a sharp corner at the intersection |
| fuzz | random drawings × random picks: no crash, no invalid entity (Zod-checked) after any command |
| parity L2/L3 | sessions of the typical exercises: bracket with fillets, floor-plan with offsets, slots with trims |

**Break it on purpose:** trim chooses the piece by screen distance · fillet keeps the wrong side · offset flips side for clockwise polylines · `Erase` option ignored.

## Budgets

Each pick in `TRIM` quick mode at 100k entities ≤ 10 ms (spatial index narrows the edges).

## Exit criteria

- [ ] The five commands with every option; L3 parity ≥ 95 % on their sessions.
- [ ] Gate C can start counting.


## How this step was built in the repo

Built in parts, as Step 25. **Part 1 (done):** `OFFSET`, `TRIM`, `EXTEND`, the engine's `entity.replace` and `entity.derive`, object picks ([ADR 0023](adr/0023-object-picks-and-entity-replace.md)). **Part 2 (next):** `FILLET`, `CHAMFER` (with `FILLETRAD`, `CHAMFERA`/`B`, polyline modes).

```mermaid
flowchart LR
  subgraph cm["commands"]
    K["modify/curves.ts (pure)<br/>curveOf: one parameter u along the entity<br/>cutsOf · keptSpans · span · extendEnd · shapesOf"]
    T["commands/trim.ts: TRIM + EXTEND<br/>Quick/Standard · Fence · Crossing · Edge · eRase · Undo · Shift swap"]
    O["commands/offset.ts: OFFSET<br/>distance/Through · Erase · Layer · Multiple · Undo"]
  end
  RT["runtime: PointRequest.pick → answer.shift<br/>ctx.pickAt · ctx.near (host index)"]
  E["engine: entity.replace {changes} · entity.derive {from, shapes}"]
  RT --> T & O
  K --> T & O --> E
```

**Part 1: what changed from the plan, and why**

| Plan | Built | Why |
|---|---|---|
| `entity.split`, `entity.replace` | `entity.replace {changes: [{id, with: shapes}]}` (no shapes = delete) and `entity.derive {from, shapes}`; shapes inherit the source's layer, colour, linetype, scale, lineweight; the first keeps the id | one command covers split, xline→ray, circle→arc; a fence over several objects is one Undo |
| a pick returns the entity | a `point` request with `pick: true`: no snap moves it, Shift rides on the answer, the script calls `ctx.pickAt` | the piece is chosen from the same point; the agent and scripts pick by typing `x,y` |
| quick mode: no edge → refuse | quick mode deletes an object nothing cuts, standard mode says "Object does not intersect an edge." | the reference since 2021 |
| a closed object with one cut | refused: "Cannot TRIM a closed object with only one cutting edge." | the plan's rule; the exact reference wording is unrecorded (provisional) |
| TRIM of XLINE/RAY | an xline cut keeps rays, a ray cut keeps a ray or a line; EXTEND refuses both | the reference's behaviour, decided as Step 25 asked |
| polyline offset with joins | kernel `offsetChain` (OFFSETGAPTYPE 0: extend to meet); an ellipse becomes a polyline of chords | `shortcut:` OFFSETGAPTYPE 1/2 read as 0; the reference makes a spline from an ellipse |
| `Layer` option | the session variable `OFFSETLAYER` (cadweb's name) | the reference keeps it without a name; scripts and the agent need to read it |
| `Project` | accepted and stored in `PROJMODE`, no effect | 2D only |
| a miss starts a fence/window (quick mode) | ignored | `shortcut:` typed `Fence`/`Crossing` cover it; add with the WebGL cursor work |
| trimmed polylines | stay polylines with their bulges; their widths are dropped | `shortcut:` map widths per piece when a parity session shows wide polylines trimmed |

**Found while building:**
- **Edge=Extend found nothing:** the bounds pre-filter dropped an edge that only reaches the trimmed object through its extension. Off when EDGEMODE is 1.
- **58 ms per TRIM pick at 100k:** two scans of every entity. The host now answers `pick`/`near` from the editor's spatial index: 18.6 ms. The profiler then showed `near()` sorting every id before checking it needed them: 0.3 ms.

**Tests:**
- **runtime:** 14 sessions in `modify.test.ts` (each option, messages, Undo inside, U after, Shift swap).
- **properties:**
  - kept pieces lie on the original curve and the picked point is gone;
  - an extended end lies on an edge and on its own line;
  - an offset circle or rectangle (either direction) is nowhere nearer than d, with each side's middle exactly d away, and offsetting back by d returns it;
  - TRIM then `U` is the identity.
- **fuzz:** `TRIM`, `EXTEND`, `OFFSET` in the command contract fuzz.
- **editor:** picks are never snapped, and Shift+click extends.
- **budget:** a TRIM pick at 100k entities is about 0.3 ms (budget 10).
- **evals:** `mechanical/slot-trim`, `architecture/wall-offset` (held out), `mechanical/ribs-extend`.
- **parity:** `offset-trim-extend` (provisional).

| Sabotage | Caught by |
|---|---|
| trim picks the piece by distance to its middle | the xline/ray runtime session, the eval reference solutions |
| offset of a closed polyline always to the left (wrong when clockwise) | the RECTANG offset session, the offset property (now with clockwise rectangles too), the eval reference solutions |
| `Erase` option ignored | the runtime Erase session |
| EXTEND moves the far end | 5 tests |
| a pick reaches no trim (is the fuzz exercising TRIM at all?) | the command fuzz |

**API notes for later steps:** `replaceEntities` (`entity.replace`), `deriveEntities` (`entity.derive`); `PointRequest.pick`, `answer.shift`; `ScriptContext.pickAt`, `ScriptContext.near`; `RuntimeHost.pick`/`search`; `modify/curves.ts` (`curveOf`, `paramNear`, `cutsOf`, `keptSpans`, `span`, `shapeOf`, `polylineOf`, `shapesOf`, `extendEnd`); `offsetShapes`; variables `OFFSETERASE`, `OFFSETGAPTYPE`, `OFFSETLAYER`, `TRIMEXTENDMODE`, `EDGEMODE`, `PROJMODE`. FILLET (Part 2) should pick with `pick: true` and commit through `entity.replace`.

## When the step is built

Add **"How this step was built in the repo"** above this section, as in Steps 13–15: what changed from this plan and why, the measurements, the sabotage table, and **API notes for later steps**. Then update the next step's start box if anything it relies on changed, and tick the step in [progress](progress.md).
