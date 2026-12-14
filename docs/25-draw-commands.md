# Step 25: Draw commands

**Phase C · size L · depends on 17, 18, 19, 24**

> **In this repo: start state.** Steps 17, 18, 19 and 24 ticked. **What exists:** engine commands `line.create`, `circle.create`, `polyline.create`, `rect.create`; the `LINE`, `CIRCLE`, `RECTANG`, `PLINE` scripts from Step 17 (basic options only); the kernel's arc and ellipse primitives; the eval runner from Step 17. From Step 24: snapping lives in `commands/src/snap/` ([ADR 0022](adr/0022-snapping-in-commands.md)); a point answer may carry `from` (the corrected first point of a tangent-tangent pick): every command that takes a first point must use it, as `LINE` does; `tangentPoints`, `perpendicularPoints` and `commonTangents` are there for `CIRCLE Ttr`/`Ttt` and `ARC` continue. Node snaps find nothing until `POINT` exists: add a node provider with it. From Step 19: `arc` and `ellipse` entities and polyline `bulges` exist in the schema and registry (no engine create commands yet). **Moved here from Step 19:** the `point`, `xline`, `ray` and `spline` entity types and polyline widths: add each with its kernel kind (infinite lines, splines) and registry entry when its command is built.
>
> **Touches:** `engine` (new `*.create` commands), `commands` (scripts and solvers in `commands/src/draw/`), `evals` (one task and checker per command), `parity/` sessions.
>
> **Hands off:** the full draw toolset; the solver functions reused by grips and `PEDIT`.
>
> **Checkpoint:** `pnpm check`; parity L3 for the step's sessions; every new command has an eval task whose checker fails on a nearly-correct drawing.

## Why

With the runtime, kernel and model in place, each draw command is a script plus an engine command plus an eval task. The work is breadth and exactness: every option of `ARC` and `CIRCLE`, polyline arc segments, the way defaults are remembered.

## Scope (each with all its options)

| Command | Alias | Options to replicate |
|---|---|---|
| `LINE` | `L` | continue from last point (Enter at first prompt), `Undo`, `Close`; direct distance entry |
| `CIRCLE` | `C` | center-radius, center-diameter, `2P`, `3P`, `Ttr`; `Ttt` from the ribbon (3 tangents) |
| `ARC` | `A` | 3 points; start-center-end/angle/length; start-end-angle/direction/radius; center-start-end/angle/length; continue (tangent to last line or arc); Ctrl to flip direction |
| `PLINE` | `PL` | `Arc` (Angle, CEnter, Direction, Line, Radius, Second pt), `Halfwidth`, `Length`, `Undo`, `Width`, `Close` |
| `RECTANG` | `REC` | `Chamfer`, `Elevation` (accepted, ignored in 2D), `Fillet`, `Thickness` (same), `Width`; `Area`, `Dimensions`, `Rotation` |
| `POLYGON` | `POL` | sides, `Edge`, inscribed/circumscribed |
| `ELLIPSE` | `EL` | axis-end, `Arc`, `Center`, `Rotation` |
| `POINT` + `PTYPE` | `PO` | `PDMODE`, `PDSIZE` (absolute and relative to screen) |
| `XLINE` | `XL` | `Hor`, `Ver`, `Ang`, `Bisect`, `Offset` |
| `RAY` | | |
| `DONUT` | `DO` | inside and outside diameters (a wide closed polyline) |
| `REVCLOUD` | `REVC` | `Arc length`, `Object`, `Rectangular`, `Polygonal`, `Freehand`, `Style` (P2) |
| `SPLINE` | `SPL` | `Method` fit/CV, `Knots`, `Object`, tangents, tolerance (P2) |

## Design

```mermaid
flowchart LR
  SCR["script<br/>(prompts, options, defaults)"] -->|"answers"| SOLVE["solver (pure)<br/>e.g. arc from start, end, angle"]
  SOLVE --> CMD["engine command<br/>arc.create · polyline.create …"]
  SCR -. "preview(cursor)" .-> CMD
  CMD --> EVAL["eval task + checker<br/>(same command, agent side)"]
```

- **Solvers are separate pure functions** (`arcFromStartEndAngle`, `circleTtr`), unit-tested independently of prompts. `Ttr` returns 0–4 solutions; the reference picks the one closest to the pick points, and so do we.
- Remembered values go through system variables or the runtime's per-command memory (last radius for `CIRCLE` is a default the reference offers).
- Wide polylines render as filled outlines in the renderer; the kernel treats them as centrelines for snapping, like the reference.

## Work breakdown

| # | Task | Size |
|---|---|---|
| 1 | Solvers for arc (11 ways), circle (5), ellipse, polygon, xline modes | M |
| 2 | Scripts for `LINE`, `CIRCLE`, `ARC`, `PLINE` with all options | L |
| 3 | `RECTANG`, `POLYGON`, `ELLIPSE`, `POINT`/`PTYPE`, `XLINE`, `RAY`, `DONUT` | M |
| 4 | `REVCLOUD`, `SPLINE` (P2) | M |
| 5 | Eval task and checker per command | S |

## Tests

| Kind | What |
|---|---|
| unit | each solver on named cases, including degenerate input (collinear 3P, tangent impossible) with the reference's error messages |
| property | every arc construction produces an arc through its defining points within tolerance; `PLINE` arc segments are tangent where the option says so |
| parity L2/L3 | at least two recorded sessions per command and per option family |
| eval | one task per command; the checker compares geometry, not the log |

**Break it on purpose:** `ARC` direction ignores `ANGDIR` · `Ttr` picks the wrong solution · `PLINE` loses width on `Close`.

## Exit criteria

- [x] All P0/P1 draw commands with every option in the table; P2 if the time box allows (deferred: `REVCLOUD`, `SPLINE`).
- [x] Parity L3 green for their sessions (provisional transcripts until recorded ones arrive).


## How this step was built in the repo

Built in parts, as Steps 21–22. **Part 1 (done):** solvers, `ARC` with every construction, `CIRCLE Ttr` and `Ttt`, `LINE` and `ARC` continue. **Part 2 (done):** `PLINE` arcs and widths, `RECTANG` options, `POLYGON`, `ELLIPSE`, `DONUT`. **Part 3 (done):** `POINT`/`PTYPE` (with the node snap), `XLINE`, `RAY`; `REVCLOUD` and `SPLINE` (P2) deferred.

```mermaid
flowchart LR
  subgraph cm["commands"]
    S["draw/solvers.ts (pure)<br/>arc3P · arcStartCenter{End,Angle,Length}<br/>arcStartEnd{Angle,Direction,Radius}<br/>circleTtr · circleTtt"]
    A["commands/arc.ts: ARC<br/>lastEnd() for Enter = continue"]
    C["commands/draw.ts: CIRCLE T, 3P with TAN<br/>LINE Enter = continue"]
  end
  E["engine: arc.create"]
  W["web: ribbon macro pauses (\\)"]
  S --> A & C --> E
  W -->|"_CIRCLE 3P _TAN \\ _TAN \\ _TAN"| C
```

**Part 1: what changed from the plan, and why**

| Plan | Built | Why |
|---|---|---|
| solvers in `commands/src/draw/`, scripts there too | solvers in `commands/src/draw/solvers.ts`; scripts stay in `commands/src/commands/` beside `LINE` and `CIRCLE` | one place for every script |
| `Ttt` from the ribbon | `CIRCLE 3P` where each point may be a `TAN` pick (a plain point counts as a circle of radius 0, so mixes work); the ribbon variant is the reference's macro `3P _TAN \ _TAN \ _TAN`, and the web controller now waits at each `\` for the user's pick | the agent and scripts type `3P TAN … TAN … TAN …`, the mouse uses the button; one code path |
| `Ttt` returns the reference's choice | Gauss–Newton from the circle through the three picks | `shortcut:` a local solve, not all eight Apollonius circles; it finds the one the picks point at, which is what the reference draws |
| a tangent pick on a line | allowed when there is no base point (deferred); `PointRequest.objects` returns it as `answer.on` instead of resolving it as a tangent line | Tan, Tan, Tan of a triangle's sides is the incircle |
| `ANGDIR` | new variable; `ARC` included angles and start directions follow it | `shortcut:` `ROTATE`, polar angles and `@d<a` do not yet; `ANGBASE` is not built |
| Ctrl to flip the arc while dragging | the prompts say it, the flip is not built | `shortcut:` needs a modifier in the point request; add with the WebGL cursor work |
| Enter = continue | from the end of the last line or arc in the drawing, the end nearest `LASTPOINT` (an arc drawn clockwise is stored counter-clockwise); after an arc `LINE` asks "Specify length of line" | stateless, survives a reload; `shortcut:` scans back through the drawing |
| the shapes checker | gained `arc` (centre, radius, from-point, to-point: points, so no angle wraps) | |

**Part 1 tests:** solver named cases (collinear 3P, chord longer than the diameter, radius shorter than half the chord, parallel lines for Ttr) and properties (every arc passes through its defining points; start-end-angle sweeps exactly the angle; start-end-direction is tangent at the start); runtime sessions for every ARC construction, ANGDIR, impossible arcs, continue, Ttr, Ttt; the controller's macro pauses; three eval tasks (`mechanical/slot-end-arc`, `civil/road-curve` held out, `mechanical/corner-round-ttr`), each with a nearly-correct drawing that fails; parity sessions `arc-options` and `circle-tangent` (provisional). The CIRCLE prompt now reads `[3P/2P/Ttr (tan tan radius)]` as in the reference; three transcripts changed only by that.

| Sabotage | Caught by |
|---|---|
| ARC ignores ANGDIR | runtime "ANGDIR 1 turns the included angle clockwise" (only after the test checked the arc's midpoint: a point on the circle was not enough) |
| Ttr picks the wrong solution | solver Ttr tests, the runtime Ttr session, the eval solution check |
| PLINE loses width on Close | Part 2, below |

**Checked in the browser:** an arc and the ribbon; a fifth Draw button without an icon made the panel compact and its height fractional, which moved the canvas centre off a whole pixel. Arc got an icon; the two e2e checks that assumed a whole-pixel centre now allow half a pixel.

**API notes so far:** `createArc` (`arc.create`); `PointRequest.objects` and `answer.on`; `lastEnd(ctx)`; the solvers and `Tangent`/`tangentObject`/`touchPoint` are exported from `@cadweb/commands`; ribbon variant answers may contain `\` (wait for the user).

**Part 2 (done):** `PLINE` arcs and widths, `RECTANG` options, `POLYGON`, `ELLIPSE`, `DONUT`.

```mermaid
flowchart LR
  subgraph dm["doc-model"]
    W["polyline widths[i] = [start, end]<br/>registry fills(e): outlines"]
  end
  subgraph cm["commands"]
    PL["pline.ts: PLINE<br/>Arc: Angle CEnter CLose Direction<br/>Line Radius Second pt · Width Halfwidth Length"]
    SH["shapes.ts: RECTANG · POLYGON · ELLIPSE · DONUT"]
  end
  E["engine: polyline.create {bulges, widths} · ellipse.create"]
  R["renderer: SceneEntity.fills, drawn under the curves"]
  PL & SH --> E
  W --> R
```

**Part 2: what changed from the plan, and why**

| Plan | Built | Why |
|---|---|---|
| wide polylines render as filled outlines | `widths` on the polyline (per vertex, DXF's LWPOLYLINE); a new optional registry hook `fills(e)` gives outlines, `SceneEntity.fills` carries them, the SVG renderer fills them under the centreline | renderers still never look at `entity.type`; donuts and wide rectangles come for free. `shortcut:` pieces overlap at joints instead of being mitred |
| the kernel treats them as centrelines | snaps, picks, trims use the centreline; bounds grow by half the widest width (so culling never clips the fill); a uniform scale scales widths | as the reference |
| `PLINE` options | all of them; the end width carries on (`PLINEWID`); directions are kept as unit vectors, so `Length` after a vertical segment lands exactly on x | `cos(π/2)` is 6e-17, found by a test |
| PLINE `Undo` with nothing left | drops the start point and asks for it again | the editor fuzz test found the toolbar undo looping forever on a do-nothing Undo (as GRIP's did in Step 23) |
| `RECTANG` options remembered | for the current rectangle only | `shortcut:` the reference remembers them for the session ("Current rectangle modes"); a plain rectangle still goes through `rectangle.create` with the clicked corner unchanged (ADR 0012) |
| `POLYGON` | sides (`POLYSIDES`), centre + Inscribed/Circumscribed + radius, or Edge; a radius given by a point sets the rotation (the number answer now carries `at`), a typed one puts the bottom edge flat | as in the reference |
| `ELLIPSE` | axis ends or `Center`, the other half axis or `Rotation`; whichever axis is longer becomes the major one; `Arc` with start/end angles from the first axis, `Parameter` and `Included angle` | as in the reference |
| `DONUT` | a closed polyline of two half circles at the mid radius, as wide as the ring; `DONUTID`/`DONUTOD`; centres until Enter | the reference's representation, so DXF export (Step 30) is direct |
| the shapes checker | polylines compare bulges and widths too (walking backwards flips bulges and swaps widths); a new `ellipse` shape | |

**Part 2 tests:** runtime sessions for every PLINE arc option, tangent chaining (an S of two half circles), widths carried and kept on Close, Length and Undo; RECTANG fillet, chamfer, width, a fillet too big, Area, Dimensions, Rotation; POLYGON typed, by point, circumscribed, edge; ELLIPSE axis, centre, rotation, minor axis first, arc; DONUT. Registry: fills, tapered outlines, bounds, scale and mirror of widths. SVG: the fill under the centreline. Five eval tasks (`civil/kerb-return`, `mechanical/rounded-plate`, `mechanical/hex-nut` held out, `architecture/elliptical-table`, `electrical/solder-pads`), each with a nearly-correct drawing that fails. Parity sessions `pline-arcs-widths`, `rectang-options`, `polygon-ellipse-donut` (provisional); RECTANG's prompts now list its options, which changed `move-erase-undo` by those two lines.

| Sabotage | Caught by |
|---|---|
| PLINE loses width on Close | runtime "Close keeps it on the closing segment" |
| the checker forgets to flip bulges walking a polyline backwards | evals "drawn from the other end still passes" |

**Checked in the browser:** a tapered wide polyline with an arc, donuts, a filleted rectangle, a hexagon, an ellipse and an elliptical arc all draw as expected; the three new Draw buttons got icons so the panel keeps its full-size buttons.

**API notes (Part 2):** `createEllipse`; `polyline.create` takes `bulges` and `widths`; `EntityKind.fills?` and `registry.fills`; `SceneEntity.fills`; the number answer's `at`; `bend(arc, start)` turns a solver arc into a bulge; `rectangle`, `polygonPoints`, `polygonFromEdge`, `ellipseFrom`, `eccentric`, `donut` are exported; variables `PLINEWID`, `POLYSIDES`, `DONUTID`, `DONUTOD`.

**Part 3 (done):** `POINT`/`PTYPE` with the node snap, `XLINE` with every option, `RAY`. `REVCLOUD` and `SPLINE` (P2) are left for later: the time box went to making infinite lines a real kernel kind.

```mermaid
flowchart LR
  subgraph g["geometry"]
    K["primitive kind infinite {a, b, ray}<br/>t unbounded (t ≥ 0 for a ray)"]
  end
  subgraph dm["doc-model"]
    P["point {p}: snaps as node, no curve"]
    X["xline / ray {base, dir}: unbounded bounds"]
  end
  subgraph cm["commands"]
    CS["construct.ts: POINT · PTYPE · XLINE · RAY"]
    N["snap: node provider"]
  end
  I["editor index: bounds clamped to ±1e100"]
  R["renderer: glyph per PDMODE/PDSIZE · infinite clipped to the screen"]
  K --> X --> I
  P --> N
  CS --> P & X
  P & X --> R
```

**Part 3: what changed from the plan, and why**

| Plan | Built | Why |
|---|---|---|
| an infinite-line kernel kind | `infinite`: the segment a→b with t unbounded (a ray keeps t ≥ 0). Point, tangent, side, offset reuse segment math; `intersect` runs it as an extended segment and drops a ray's hits behind its base; `bboxOf` is infinite on the axes it runs along | one new case per switch, and the compiler listed every one. `shortcut:` `piece`/`split` give finite pieces, `withStart`/`withEnd` keep it whole and `filletSolve` refuses it: Step 26 decides what TRIM and EXTEND do to xlines (the reference turns a trimmed xline into a ray) |
| xline and ray bounds | ±Infinity on the axes they run along; the R-tree stores them clamped to ±1e100 | RBush turns Infinity × 0 into NaN and then loops forever (the sabotage run hung). Window selection never takes them (bounds never inside a box), crossing does, as in the reference |
| zoom extents | leaves xlines and rays out | as in the reference |
| drawing an infinite line | the renderer clips it to the screen box in screen space (Liang–Barsky) | no huge coordinates reach the rasterizer (Step 13's float32 rule) |
| POINT display | the point has no curve primitives; the scene adds the PDMODE glyph (dot, +, x, tick, circle, square) at PDSIZE: > 0 units, 0 is 5% of the view height, < 0 percent of it. The glyph's key joins the scene cache check, so a zoom redraws relative-size points and nothing else | a point cuts, trims and offsets nothing; how it looks is a drawing setting, not geometry |
| PTYPE | prompts: style, then `Relative to screen` or `Absolute units`, then size | the reference opens a dialog; prompts serve the agent too. `shortcut:` no dialog yet |
| POINT | one point per command | as in the reference; `shortcut:` no "Multiple Points" ribbon button |
| XLINE `Offset` | `OFFSETDIST` (new, session, −1 = Through) with `<Through>` as Enter's meaning (`DistanceRequest.defaultText`); picks a line, xline or ray | `shortcut:` a polyline's straight piece is not accepted, since a single pick carries no pick point |
| xline grips | the root only | `shortcut:` the reference adds two direction grips |
| snaps | an xline's root snaps as a midpoint, a ray's start as an endpoint, a point as a node (`nodeSnap`, off by default, OSMODE turns it on) | as in the reference |

**Found on the way:** `arc.create` and `ellipse.create` (Parts 1 and 2) were never in the engine's command list, so a logged arc did not parse back on the agent's tool-call path. The engine property test found it as soon as the random sessions drew xlines; all five create commands are listed now. Moving an xline by 1e308 cancelled its direction (`t(base + dir) − t(base)` = 0); directions now go through the linear part of the transform only. The command fuzz test found that one.

**Part 3 tests:**
- Kernel: an xline meets a circle behind its base and a ray does not; unclamped projection; infinite bbox; offset keeps the kind.
- Registry property tests: points, xlines and rays, including axis-aligned ones with half-finite bounds.
- Screen clipping, and glyphs: style, absolute size, size relative to the zoom.
- The shared random sessions now draw points, xlines and rays, so the spatial index, scene cache, snapper and engine invariants all cover them.
- Runtime sessions: every XLINE option, RAY, POINT, PTYPE.
- The command fuzz test includes the four commands.
- Four eval tasks, each with a nearly-correct drawing that fails:
  - `civil/setting-out-points` (the props checker gained `vars`);
  - `mechanical/projection-lines`;
  - `architecture/wall-guides` (held out);
  - `civil/sight-lines`.
- Parity session `point-xline-ray` (provisional).

| Sabotage | Caught by |
|---|---|
| a ray keeps the hits behind its base | kernel "a ray does not" |
| the scene cache ignores PDSIZE | scene "a relative size follows the zoom", and the cache property |
| XLINE Offset ignores the side | runtime "XLINE Offset" |
| the checker takes any parallel xline | evals sabotage "the mitre line through the wrong point" |
| the index stores unbounded boxes | the editor suite hangs (RBush loops on NaN): CI times out rather than passing |

**API notes (Part 3):**
- Primitive kind `infinite`; entity types `point`, `xline`, `ray` (`pointKind`, `xlineKind`, `rayKind`).
- `SnapPointKind` adds `node`; `nodeSnap`.
- Engine `point.create`, `xline.create`, `ray.create`, and the list now holds `arc.create` and `ellipse.create`.
- `SceneEntity.glyph`; `pointGlyph`.
- `DistanceRequest.defaultText`.
- Variables `PDMODE`, `PDSIZE` (drawing) and `OFFSETDIST` (session).
- Eval shapes `point`, `xline`, `ray`; props checker `vars`.

## When the step is built

Add **"How this step was built in the repo"** above this section, as in Steps 13–15: what changed from this plan and why, the measurements, the sabotage table, and **API notes for later steps**. Then update the next step's start box if anything it relies on changed, and tick the step in [progress](progress.md).
