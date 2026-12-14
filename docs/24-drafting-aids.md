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

- [x] Every snap kind in the scope, running and one-off.
- [x] Ortho, polar, tracking, dynamic input match the transcripts, including direct distance entry.
- [x] Gate B (alpha) can be run.


## How this step was built in the repo

```mermaid
flowchart TB
  subgraph cm["commands/src/snap (moved from editor, ADR 0022)"]
    PR["providers.ts<br/>end mid cen gce qua int per tan nea app ext par grid<br/>(centre and gcenter also from the edge)"]
    SN["snapper.ts<br/>rank ?? distance → kind priority → x → y<br/>snapAll (Tab) · snapTyped (typed overrides)"]
    AR["arbiter.ts draft()<br/>object snap → tracking crossing → polar/tracking line<br/>→ ortho (after grid) → grid"]
    DF["deferred.ts<br/>parseOverride · parseModifier · resolveDeferred<br/>commonTangents"]
  end
  subgraph rt["commands runtime"]
    MS["per-request mod stack<br/>osnap · FROM · M2P · TK<br/># absolute · dynamic relative · direct distance"]
  end
  subgraph ed["editor"]
    E["#snapAt: override or draft() with vars<br/>dwell → acquired (max 7) · Tab → cycleSnap<br/>Shift flips ortho · APERTURE px"]
  end
  subgraph web["apps/web controller"]
    C["F8 F10 F11 F12 · Tab · dwell timer 400 ms<br/>Shift+right click snap menu · tooltip at cursor"]
  end
  subgraph rd["renderer"]
    R["marker per kind · dotted tracking lines<br/>snap / polar tooltip · acquired pluses"]
  end
  PR --> SN --> AR --> E
  DF --> MS
  E -->|"host.snap · host.direction"| MS
  C --> E --> R
```

The precedence, as one table (the doc comment of `draft()` and the arbiter tests):

| Order | Wins when | Result kind |
|---|---|---|
| 1 | an object snap is in the aperture | its kind (ortho, polar and grid do not move it) |
| 2 | two tracking/polar rays from different points cross within the aperture | `tracking` (exact coordinates when both rays are axis-aligned) |
| 3 | the cursor is within the aperture of one polar or tracking ray | `polar` / `tracking` (polar snap rounds the length) |
| 4 | ortho is on (Shift flips it) and there is a base point | `ortho`, exactly horizontal or vertical, after the grid |
| 5 | the grid snap is on | `grid` |
| 6 | nothing applies | the free cursor |

```mermaid
sequenceDiagram
  participant U as student / agent
  participant R as Runtime (LINE)
  participant H as host.snap
  U->>R: TAN
  R-->>U: to
  U->>R: -1,9.9
  R->>H: snap(p, tangent, from: none)
  H-->>R: nearest on circle, deferred
  U->>R: TAN, then 101,9.9
  R->>R: resolveDeferred: common tangent nearest both picks
  R-->>U: answer {p: second end, from: first end}
```

**What changed from the plan, and why**

| Plan | Built | Why |
|---|---|---|
| snap providers in `editor/src/snap/`, new `editor/src/tracking/` | the whole snap module moved to `commands/src/snap/`; tracking is part of one pure `draft()` | typed overrides, `FROM` and tan-tan must work headless for scripts, evals and the agent ([ADR 0022](adr/0022-snapping-in-commands.md)); the editor re-exports the old names |
| `SnapPointKind` extended in doc-model | unchanged; the log's `PickViaSchema` (ops) gained every kind plus `tracking`, `polar`, `ortho` | the log records how each point was picked; doc-model never needed the new kinds |
| node, insertion | overrides and `OSMODE` bits exist; no provider yet | there are no point entities (Step 25) or blocks (Part 4); `NOD` answers "No node found for specified point." |
| magnet, `AUTOSNAP` 2 | the snapped point is always used; the bit only exists | `shortcut:` there is no separate cursor to lock; add it when the WebGL cursor exists (Step 29) |
| polar absolute/relative | absolute angles only (`POLARANG`, `POLARADDANG` with `POLARMODE` 4; tracking along polar angles with `POLARMODE` 2) | `shortcut:` relative-to-last-segment polar (`POLARMODE` 1) when a parity session asks for it |
| dynamic input fields (x, y, length, angle, Tab between, ↓ for options) | one tooltip at the cursor with the prompt and the typed text; text typed over the drawing is dynamic input, so a second point is relative (`DYNPICOORDS` 0) and `#` makes it absolute | `shortcut:` separate length/angle fields with Tab; the command line already offers the options |
| deferred tangent | tan-tan picks the common tangent nearest both picks; tan or per to a fixed point; `LINE` uses the corrected first point (`answer.from`) | `shortcut:` an arc's sweep is not checked, so a tangent point may be on the arc's missing part |
| direct distance entry along polar | `host.direction(base)`: the arbiter's exact `dir` (polar, tracking, ortho), else towards the cursor; headless has none and says so | the headless runtime has no cursor |
| prompts | `of` for points, `to` for TAN, PER, NEA, PAR; FROM `Base point:` then `<Offset>:`; M2P `First point of mid:`; TK `First tracking point:` | as in the reference |
| `AUTOSNAP` default | 63 (marker, magnet, tooltip, polar, tracking, tracking tooltip): polar and tracking are on, as in the reference | tests written for Steps 10–23 pin `AUTOSNAP` 7 in their helpers |

**Checked in a real browser (Firefox, screenshots):** markers, polar and tracking lines and tooltips draw where expected. Three fixes came from it: the prompt at the cursor now sits below the snap tooltip instead of over it; the tooltip angle uses `AUPREC` (new, default 0) and the length `LUPREC`, so "Tracking: 161.5549 < 338°" instead of six decimals; the snap menu opens on pointer down with Shift **or Ctrl** (Firefox keeps Shift + right click for its own menu and never sends `contextmenu` to the page), and a long menu opens upwards or scrolls instead of running off the window. An e2e test covers the endpoint tooltip, the polar tooltip, the prompt at the cursor and the Ctrl + right click menu.

`AngleRequest` already has a base point, so rotation prompts get polar and ortho through the same `draft()` without extra code. A property test from Step 10 (two crossing lines) failed on a random run with a 3e-19-long segment; a line that short is a point, so the test now requires real segments.

**Measurements** (median of 30, Node): the whole arbiter with every object snap, polar and three acquired points, per mouse move at 100k lines: **0.10 ms** (budget 4 ms).

**Tests:**
- snap kinds: nearest, perpendicular and tangent from a base, deferred tangent with no base, centre and gcenter from the edge, extension and parallel from acquired points, apparent intersection, frozen layers never tracked.
- arbiter properties: ortho exactly on an axis, polar exactly on the angle (axis angles bit-exact), tracking crossings on both lines and independent of acquisition order, an object snap beats everything.
- runtime: typed `END`, `NON`, a missed override, `PER`, `TAN TAN` (external and crossing tangents), `FROM` with `@`, `M2P`, `TK`, `#`, dynamic relative points, a number with no direction.
- editor: Shift flips ortho, polar plus direct distance entry, distance towards the cursor, `APERTURE`, dwell acquires and releases.
- controller: F8/F10 exclude each other, F11, F12, Shift+right-click menu (no Enter, the choice is a one-off snap), dynamic submit, the tooltip, dwell timer, Tab.
- parity sessions `osnap-tan-tan` and `from-m2p` (provisional); eval tasks `mechanical/belt-tangent` and `mechanical/hole-from-corner`.
- benchmark above.

| Sabotage | Caught by |
|---|---|
| grid snap overriding an object snap | arbiter "an object snap beats polar, ortho, tracking and the grid" |
| polar angle computed in degrees with float drift (exact table removed) | arbiter "polar … axis angles are exact", "tracking lines cross" |
| tracking acquiring a point on a frozen layer (`layerShown` check removed) | snap "a frozen layer's entity is never tracked" |

**Gate B (alpha) checklist**, run by a student on a P0 exercise in the browser:

- [ ] draw a part with lines, circles, rectangles and polylines on two layers
- [ ] snap to endpoints, midpoints, centres and intersections; a tangent line between two circles
- [ ] ortho (F8) and polar (F10) with typed distances; object snap tracking from two points (F11)
- [ ] fix a mistake with grips and U; save, reload, continue
- [x] parity L1/L2 green (`pnpm vitest run packages/evals`)

**API notes for later steps**

- `commands/src/snap/` exports `Snapper`, `draft`, `polarAngles`, `snapTyped`, `resolveDeferred`, `commonTangents`, `tangentPoints`, `perpendicularPoints`, `parseOverride`, `parseModifier`; the editor re-exports the Step 10 names.
- The point answer may carry `from`: a command that takes a first point must use it for its first point (only `LINE` does). Step 25's `CIRCLE Ttr`/`Ttt` and `ARC` continue can reuse `tangentPoints` and `commonTangents`.
- `RuntimeHost.snap?(p, kind, from)` and `direction?(base)`; `runtime.override`, `runtime.deferred`, `runtime.base`; `submit(text, {dynamic})`.
- Editor: `snap` is a `Draft` (`lines`, `dir`), `acquired`, `dwell()`, `cycleSnap()`, `typed(text, {dynamic})`. Scene: `snap.lines`, `snap.tooltip`, `acquired`; `snapTooltip(editor)`.
- Controller: `contextMenu(shift)`, `MenuItem.within` (typed into the running command), `submit(text, atCursor)`, `OSNAP_MENU`, `DWELL_MS`; toggles `ORTHO`, `POLAR`, `OTRACK`, `DYN`.
- Variables: `OSMODE` (all 14 bits), `AUPREC`, `ORTHOMODE`, `AUTOSNAP`, `POLARANG`, `POLARADDANG`, `POLARMODE`, `SNAPTYPE`, `POLARDIST`, `APERTURE`, `DYNMODE`, `DYNPICOORDS`.

## When the step is built

Add **"How this step was built in the repo"** above this section, as in Steps 13–15: what changed from this plan and why, the measurements, the sabotage table, and **API notes for later steps**. Then update the next step's start box if anything it relies on changed, and tick the step in [progress](progress.md).
