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


## When the step is built

Add **"How this step was built in the repo"** above this section, as in Steps 13–15: what changed from this plan and why, the measurements, the sabotage table, and **API notes for later steps**. Then update the next step's start box if anything it relies on changed, and tick the step in [progress](progress.md).
