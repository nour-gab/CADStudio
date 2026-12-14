# Step 24: Drafting aids (precision input)

**Phase B · size L · depends on 17, 18, 23**

> **In this repo: start state.** Steps 17, 18 and 23 ticked. **What exists:** `editor/src/snap/` (`Snapper`, providers `endpointSnap`, `midpointSnap`, `centerSnap`, `chooseSnap`, `SNAP_TIE`, `ALL_SNAP_KINDS`), `SnapPointKind` in doc-model (`endpoint`, `midpoint`, `center`, `quadrant`), the grid snap in `EditorOptions` (a sysvar since Step 17), the exact direction table from Step 12, `@` relative input. From Step 23: `AngleRequest` (rotation prompts; give it the same polar/ortho treatment as points) and `runtime.wantsPoint` (the editor routes every wanted point, including GRIP's and a pending typed window, through `#snapAt`).
>
> **Touches:** `editor/src/snap/` (providers for every kind, deferred snaps, arbiter), new `editor/src/tracking/`, `doc-model` (`SnapPointKind` extended), `commands` (one-off snap overrides at point prompts, `FROM`, `M2P`, `TK`), `apps/web` (dynamic input fields, Shift+right-click menu), renderer overlay.
>
> **Hands off:** the final-point pipeline (snap → tracking → ortho/polar → grid) every point request uses. **Gate B (alpha) is run after this step.**
>
> **Checkpoint:** `pnpm check`, `pnpm e2e`; gate B's checklist in the as-built section.

## Why

Precision is what separates CAD from drawing: a student who cannot snap to a tangent or track from a midpoint cannot do the exercise. Part 2 has endpoint, midpoint and center snaps with deterministic tie-breaking (Step 10); the replica needs all the running snaps, ortho, polar tracking, object snap tracking and dynamic input, in the same visual language (marker shapes, tooltips, dotted tracking lines).

## Scope

| In | Out |
|---|---|
| object snaps: endpoint, midpoint, center, geometric center (closed polylines), node, quadrant, intersection, extension, insertion (Part 4 objects later), perpendicular, tangent, nearest, apparent intersection, parallel | |
| running snaps from `OSMODE`; one-off overrides by typing `END`, `MID`, `CEN`, `INT`, `PER`, `TAN`, `NEA`… at a point prompt; Shift+right-click snap menu; `FROM`, `TK`, `M2P` | |
| deferred snaps (perpendicular and tangent decided when the second point is known) | |
| marker shapes per snap kind, snap tooltip, magnet, `APERTURE`; Tab cycles candidates | |
| ortho (F8, Shift held = temporary), polar tracking (F10, `POLARANG`, additional angles, absolute/relative), snap and grid (F9, F7, `SNAPUNIT`, `GRIDUNIT`, polar snap) | isometric snap (P2) |
| object snap tracking (F11): acquire points by hovering, tracking lines along polar angles, intersection of two tracking lines | |
| dynamic input (F12): pointer input fields (x, y; relative by default with `#` for absolute), dimension input (length, angle; Tab between), dynamic prompts with options under the cursor (↓ to list) | |
| priority rules between snap, tracking, ortho and typed input as in the reference | |

## Design

```mermaid
flowchart LR
  CUR["raw cursor (world)"] --> OS["object snaps<br/>(registry providers,<br/>spatial index)"]
  CUR --> TR["tracking<br/>(acquired points × polar angles)"]
  OS --> ARB["arbiter<br/>priority + deterministic ties<br/>(Step 10 rules extended)"]
  TR --> ARB
  ARB --> OR["ortho / polar constraint<br/>(unless an object snap won)"]
  OR --> SN["grid snap<br/>(only if nothing else applied)"]
  SN --> PT["final point + marker + tooltip"]
  DI["dynamic input fields<br/>(typed length, angle)"] --> PT
```

- **Each snap kind is a provider in the registry** (Step 10's pattern): `candidates(entity, cursor, context)`; intersection and apparent intersection are pairwise providers over the kernel.
- **Deferred snaps** return a constraint, not a point (`tangent to circle C`); the request resolves it when the other point is known. This is how `LINE` tangent-to-tangent works.
- **Typed lengths with polar tracking**: typing `50` while tracking along 30° gives the point 50 units along 30°. The arbiter exposes the current direction so the runtime can resolve "direct distance entry".
- The order of precedence is one table, tested, documented; parity sessions decide its contents.

## Work breakdown

| # | Task | Size |
|---|---|---|
| 1 | Snap providers for every kind over the v2 entities | L |
| 2 | Deferred perpendicular/tangent; one-off overrides; Shift+right-click menu; `FROM`, `M2P`, `TK` | M |
| 3 | Arbiter with the precedence table; ortho, polar, grid snap | M |
| 4 | Object snap tracking (acquisition, lines, intersections) | M |
| 5 | Dynamic input fields, prompts at the cursor, `#` and `@` handling | M |
| 6 | Markers, tooltips, tracking lines in the overlay (SVG now, WebGL in 29) | S |

## Tests

| Kind | What |
|---|---|
| differential | each snap kind against a brute-force search over all entities |
| exact | ortho results exactly axis-aligned; polar results exactly on the angle (the exact direction table from Step 12) |
| property | tracking intersection lies on both tracking lines within tolerance; tie-breaking is deterministic for any entity order |
| parity L2/L3 | sessions: tangent-tangent line, `FROM` with `@`, direct distance entry along polar |
| benchmark | full arbiter per mouse move at 100k entities ≤ 4 ms |

**Break it on purpose:** grid snap overriding an object snap · polar angle computed in degrees with float drift · tracking acquiring a point on a frozen layer.

## Exit criteria

- [ ] Every snap kind in the scope, running and one-off.
- [ ] Ortho, polar, tracking, dynamic input match the transcripts, including direct distance entry.
- [ ] Gate B (alpha) can be run.


## When the step is built

Add **"How this step was built in the repo"** above this section, as in Steps 13–15: what changed from this plan and why, the measurements, the sabotage table, and **API notes for later steps**. Then update the next step's start box if anything it relies on changed, and tick the step in [progress](progress.md).
