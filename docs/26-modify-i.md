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

- [x] The five commands with every option (the shortcuts below name what is not there yet).
- [x] Parity L3 green for their sessions (provisional transcripts until recorded ones arrive).
- [ ] Gate C can start counting.


## How this step was built in the repo

Built in parts, as Step 25. **Part 1:** `OFFSET`, `TRIM`, `EXTEND`, the engine's `entity.replace` and `entity.derive`, object picks ([ADR 0023](adr/0023-object-picks-and-entity-replace.md)). **Part 2:** `FILLET`, `CHAMFER`, and three of Part 1's shortcuts closed (OFFSETGAPTYPE, polyline widths, a miss starts a window).

```mermaid
flowchart LR
  subgraph cm["commands"]
    K["modify/curves.ts (pure)<br/>curveOf: one parameter u along the entity<br/>cutsOf · keptSpans · span · extendEnd · shapesOf"]
    T["commands/trim.ts: TRIM + EXTEND<br/>Quick/Standard · Fence · Crossing · Edge · eRase · Undo · Shift swap"]
    O["commands/offset.ts: OFFSET<br/>distance/Through · Erase · Layer · Multiple · Undo"]
    F["commands/fillet.ts: FILLET + CHAMFER<br/>Radius · Distance/Angle/mEthod · Trim · Polyline · Multiple · Undo · Shift = sharp"]
  end
  G["geometry: filletSolve · chamferSolve<br/>offsetChain(gap 0/1/2)"]
  RT["runtime: PointRequest.pick → answer.shift<br/>ctx.pickAt · ctx.near (host index)"]
  E["engine: entity.replace {changes} · entity.derive {from, shapes}"]
  RT --> T & O & F
  K --> T & O & F --> E
  G --> F & O
```

**Part 1: what changed from the plan, and why**

| Plan | Built | Why |
|---|---|---|
| `entity.split`, `entity.replace` | `entity.replace {changes: [{id, with: shapes}]}` (no shapes = delete) and `entity.derive {from, shapes}`; shapes inherit the source's layer, colour, linetype, scale, lineweight; the first keeps the id | one command covers split, xline→ray, circle→arc; a fence over several objects is one Undo |
| a pick returns the entity | a `point` request with `pick: true`: no snap moves it, Shift rides on the answer, the script calls `ctx.pickAt` | the piece is chosen from the same point; the agent and scripts pick by typing `x,y` |
| quick mode: no edge → refuse | quick mode deletes an object nothing cuts, standard mode says "Object does not intersect an edge." | the reference since 2021 |
| a closed object with one cut | refused: "Cannot TRIM a closed object with only one cutting edge." | the plan's rule; the exact reference wording is unrecorded (provisional) |
| TRIM of XLINE/RAY | an xline cut keeps rays, a ray cut keeps a ray or a line; EXTEND refuses both | the reference's behaviour, decided as Step 25 asked |
| polyline offset with joins | kernel `offsetChain` (OFFSETGAPTYPE 0: extend to meet); an ellipse becomes a polyline of chords | OFFSETGAPTYPE 1/2 added in Part 2; `shortcut:` the reference makes a spline from an ellipse |
| `Layer` option | the session variable `OFFSETLAYER` (cadweb's name) | the reference keeps it without a name; scripts and the agent need to read it |
| `Project` | accepted and stored in `PROJMODE`, no effect | 2D only |
| a miss starts a fence/window (quick mode) | Part 2: a miss asks for the opposite corner of a crossing window, drawn as one (`PointRequest.window`) | `shortcut:` a freehand fence by dragging waits for the WebGL cursor work |
| trimmed polylines | stay polylines with their bulges and, since Part 2, their widths (interpolated where a segment is cut) | |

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

**Part 2: what changed from the plan, and why**

| Plan | Built | Why |
|---|---|---|
| kept side from the kernel's corner parameters | the kept piece is whichever of "move the start" or "move the end" to the cut still holds the pick (the shorter when both do) | an arc extended backwards past its start has a corner parameter near 2π/sweep, not below 0; the test needs no parameter at all |
| one command per corner | `entity.replace` cuts both objects and adds the arc or line in one step; No trim uses `entity.derive`; a circle is never cut | one Undo; the new arc keeps the objects' layer, or goes on the current one when they differ |
| Shift on the second pick | radius 0 (FILLET) or distances 0 (CHAMFER): a sharp corner, extending short lines | the reference |
| Polyline mode | every straight vertex, one at a time on the updated polyline; "n lines were filleted", "n were too short"; the polyline keeps its id | an arc between two converging lines (an earlier fillet) is replaced by the new one (Step 27 closed this); `shortcut:` TRIMMODE 0 is ignored for polylines |
| two picks on one polyline | adjacent segments: that vertex, in place; segments one apart: the one between is replaced; a polyline's end segment and a line or arc: they join into the polyline (Step 27 closed these) | `shortcut:` segments two or more apart, a middle segment with another object, and a closed polyline with another object are refused with a message |
| CHAMFER angle method | d2 = d1·sin θ / sin(φ + θ) in the corner's triangle, φ the angle between the picked sides | CHAMFERC/CHAMFERD stored, CHAMMODE picks the method |
| variables | `FILLETRAD`, `CHAMFERA`–`D` (drawing), `TRIMMODE` (user), `CHAMMODE` (session) | as the reference |

**Found while building (Part 2):**
- **Headless picks needed exact points:** the headless host's pick tolerance was 0, so a typed point on a slanted line (float rounding) missed it. Scripts and the agent pick by typing, so it is now 1e-9.
- **The fuzz found two crashes:** TRIM keeping a sliver shorter than 1e-9 of a denormal-sized polyline (`shapesOf` now drops empty spans), and FILLET picking a POINT (no primitives). Both are pinned as fixed examples in the fuzz.
- **A weak test:** the CHAMFER angle test used 45° in a square corner, where d2 = d1 whatever the formula. Now 30°.

**Tests (Part 2):**
- **runtime:** FILLET (trim, Shift, sides kept, No trim, radius too large, same-polyline vertex, Polyline option with counts), CHAMFER (Distance, Angle); trimmed widths kept; a miss trims through a crossing window; OFFSETGAPTYPE 1.
- **properties:** for random corners and radii, the fillet arc's ends are the kept lines' ends and the radius there is square to them (tangent).
- **kernel:** `offsetChain` with gap 1 (arcs centred at the corners) and 2 (chamfers 2 from the corner), connected.
- **editor:** a TRIM miss draws a crossing box to the cursor.
- **fuzz:** `FILLET`, `CHAMFER` in the command contract fuzz.
- **evals:** `mechanical/bracket-fillet`, `mechanical/plate-chamfer` (held out).
- **parity:** `fillet-chamfer` (provisional).
- **browser:** FILLET from the ribbon with clicks (preview on hover, 3 entities after), CHAMFER with Shift+click, no console errors.

| Sabotage | Caught by |
|---|---|
| fillet keeps the wrong side | 5 runtime sessions, the tangency property, the eval reference solution |
| CHAMFER angle method uses d1 for both | the 30° runtime session |
| a FILLET on the wrong sides; a CHAMFER on one corner only | the eval checkers (sabotage tests) |

**API notes for later steps:** `replaceEntities` (`entity.replace`), `deriveEntities` (`entity.derive`); `PointRequest.pick`, `answer.shift`; `ScriptContext.pickAt`, `ScriptContext.near`; `RuntimeHost.pick`/`search`; `modify/curves.ts` (`curveOf`, `paramNear`, `cutsOf`, `keptSpans`, `span`, `shapeOf`, `polylineOf`, `shapesOf`, `extendEnd`); `offsetShapes`; variables `OFFSETERASE`, `OFFSETGAPTYPE`, `OFFSETLAYER`, `TRIMEXTENDMODE`, `EDGEMODE`, `PROJMODE`; Part 2: `FILLET`, `CHAMFER` (`commands/fillet.ts`), `PointRequest.window` (a crossing box from that corner), `offsetChain(chain, d, closed, gap)`, variables `FILLETRAD`, `TRIMMODE`, `CHAMFERA`–`D`, `CHAMMODE`. Headless picks have a 1e-9 tolerance.

## When the step is built

Add **"How this step was built in the repo"** above this section, as in Steps 13–15: what changed from this plan and why, the measurements, the sabotage table, and **API notes for later steps**. Then update the next step's start box if anything it relies on changed, and tick the step in [progress](progress.md).
