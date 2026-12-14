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

- [ ] All P0/P1 draw commands with every option in the table; P2 if the time box allows.
- [ ] Parity L3 green for their sessions.


## When the step is built

Add **"How this step was built in the repo"** above this section, as in Steps 13–15: what changed from this plan and why, the measurements, the sabotage table, and **API notes for later steps**. Then update the next step's start box if anything it relies on changed, and tick the step in [progress](progress.md).
