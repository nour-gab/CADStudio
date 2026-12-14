# Step 23: Selection sets and grips

**Phase B · size M · depends on 17, 19**

> **In this repo: start state.** Steps 17 and 19 ticked. **What exists:** `applySelection`, `SelectionMode` and `SelectionOptions` in `editor/src/selection.ts`; `SpatialIndex` with `BoxMode` window/crossing; the Part 2 select tool, ported to a script in Step 17; registry v2 `grips`/`moveGrip` stubs from Step 19. From Steps 21-22: `SelectionRequest.single` (first pick answers), visibility rules `layerShown`/`layerThawed` and `editableIds` (use them for grips and hover), `ALL` already skips frozen layers only, `Editor.apply` for modeless changes, the right-click menu in `Controller.contextMenu`.
>
> **Touches:** `commands` (the `selection` request and its options), `editor/src/selection.ts`, `editor/src/spatial/` (fence and polygon queries), `doc-model` registry (grips per entity), `renderer` (grip and highlight overlay).
>
> **Hands off:** `getSelection` for every command that asks for objects; grips per entity type; Previous and Last sets.
>
> **Checkpoint:** `pnpm check`, `pnpm e2e`.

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

- [x] Every selection option works in any command that asks for objects.
- [x] Grips and their five modes, with Copy and Base point, match the transcripts.


## How this step was built in the repo

```mermaid
flowchart TB
  subgraph dm["doc-model"]
    G["entities/grips.ts<br/>grips(e) · stretchGrip(e, i, to)<br/>line · circle · arc · ellipse · polyline"]
  end
  subgraph en["engine commands"]
    T["rotate · mirror · scale (copy flag)<br/>stretch {grips, to, copy}"]
  end
  subgraph cm["commands"]
    Q["select-query.ts<br/>window · crossing · fence · wpolygon · cpolygon"]
    RT["runtime: Select objects: options<br/>W C BOX F WP CP ALL L P R A U AU SI<br/>implied window · Previous · angle request"]
    GR["GRIP script<br/>STRETCH → MOVE → ROTATE → SCALE → MIRROR<br/>Base point · Copy · Undo · eXit"]
    QS["QSELECT · SELECTSIMILAR<br/>select effect → host.select"]
  end
  subgraph ed["editor"]
    E["press on a grip → _GRIP + the grip point<br/>PICKADD · Shift removes · click-click window<br/>hover · pending W/F/CP ghost"]
  end
  subgraph rd["renderer"]
    R["overlay: grips (GRIPSIZE squares), hover (thick)"]
  end
  G --> T --> GR
  Q --> RT
  RT --> GR & QS
  E -->|"runtime.submit / point"| GR
  E --> R
```

```mermaid
sequenceDiagram
  participant U as student (or agent)
  participant E as Editor
  participant R as Runtime (GRIP)
  participant En as Engine
  U->>E: press on a grip of the selection
  E->>R: submit("_GRIP"), point(grip)
  R-->>E: ** STRETCH ** Specify stretch point
  U->>E: Enter / Space
  R-->>E: ** MOVE ** Specify move point
  U->>E: click
  R->>En: move {ids, from: grip, to}
  En-->>E: commit (one run named GRIP, U takes it back)
```

**What changed from the plan, and why**

| Plan | Built | Why |
|---|---|---|
| registry `grips`/`moveGrip` stubs from Step 19 | they did not exist; built here as `grips(e)` and `stretchGrip(e, i, to)` (returns a patch, or null when the grip cannot go there, such as an ellipse minor axis longer than its major) | a new entity kind brings its own grips; the engine's `stretch` command applies the patch |
| one grip script per mode, started by the click | one command, `GRIP`, that the editor starts with the pressed grip as its first answer | scripts, parity sessions and the agent edit by grips through the same command; the log names the run `GRIP` and holds the same `move`/`rotate`/… engine commands `MOVE` would ([ADR 0021](adr/0021-grip-editing-as-a-command.md)) |
| option parsing and fence/polygon queries on the spatial index | options in the runtime (`frame.sel` state), queries as pure functions in `commands/select-query.ts` (bounds prefilter, then the kernel's intersections) | the runtime has no index (headless CLI and evals); a differential test checks typed W/C against the index's `boxSelect` on random sessions. `shortcut:` it scans every entity; move it onto the index if typed fences at 100k get slow |
| grips only near the viewport | `GRIPOBJLIMIT` (100, the reference's default): past it no grips are shown | simpler, and what the reference does |
| click on empty space clears | it starts a window; the next click is the opposite corner; Esc clears. `PICKADD` 2 (default): a click adds, Shift removes; 0 restores replace/toggle | the reference's behaviour; editor tests updated |
| GRIP Undo | takes back the last Copy; with nothing to take back it ends GRIP | found by the editor fuzz test: the toolbar Undo sends a command's own Undo, and a do-nothing Undo looped forever |
| QSELECT dialog | the dialog as prompts: Apply to (when something is selected), object type, any general or geometry property (the registry's fields: Radius, Length, Area…; angles typed in degrees), operator Equals / Not equal / Greater than / Less than / Wildcard / Select all, Include or Exclude, Append; a Utilities ribbon panel | scripts and the agent use the same flow a dialog would fill in |
| SELECTSIMILAR with settings | `SELECTSIMILARMODE` (default 130) bits 1 colour, 2 layer, 4 linetype, 8 linetype scale, 16 lineweight; `SEttings` at `Select objects:` sets it (`SelectionRequest.keywords`) | plot style, object style and name have no property here yet |
| lasso | `PICKAUTO` bit 4: press and drag draws a lasso; heading right first is a window lasso, left a crossing one; answered by `SpatialIndex.query` with the same rule as typed WP/CP | default `PICKAUTO` 1 keeps the box drag (the reference's default is 5); students turn it on |
| selection cycling | Shift+Space steps through the objects under the cursor (top first); the next click picks the highlighted one (`SELECTIONCYCLING`) | `shortcut:` value 2's pick list is drawn as the hover highlight, not a list |
| multiple hot grips | Shift+click grips to make them hot (Esc cools them first); a click on one runs `GRIP` → `Multiple` with all of them, the clicked one last as the base; STRETCH moves them all by one displacement (`stretch {from}`) | as in the reference |
| Reference option | ROTATE: reference angle then new angle; SCALE: reference length then new length | `shortcut:` the Points sub-option (two picks) |
| grip colours | `GRIPCOLOR` 150, `GRIPHOVER` 11, `GRIPHOT` 12 (colour numbers, the reference's defaults) | |

A one-pick request (`single`, as in MATCHPROP) prints no "n found", as in the reference. When the selection already exists (noun-verb), that set also becomes Previous. Previous survives an undo; it is filtered to the entities that still exist when it is used.

**Measurements** (median of 30, Node): grips for 1,000 selected lines **0.43 ms** (budget 4 ms); hover at 100k lines **0.018 ms** per mouse move (budget 2 ms).

**Tests:**
- grips: a grip dragged onto itself changes nothing; endpoints, vertices and centres land exactly; results are schema-valid; the engine's `stretch`, `scale` and copy flags.
- runtime: every option, implied window by direction, Remove/Add/Undo totals, Last and Previous after an undo, SIngle, the invalid-option message; GRIP stretch at a shared corner (both lines follow), mode cycling, MOVE/ROTATE/SCALE from the grip, Copy plus Undo plus eXit, locked layers.
- QSELECT and SELECTSIMILAR through the headless selection store.
- differential: typed W/C against the spatial index (300 random sessions).
- editor: grips shown and dragged, locked/GRIPS/GRIPOBJLIMIT, hover, PICKADD 0 and 2, click-click window.
- renderer: grip squares and hover path.
- 3 eval tasks (`mechanical/stretch-corner`, `architecture/erase-columns`, `civil/erase-similar-trees`).
- parity sessions `select-options` and `grip-modes` (provisional).
- e2e: select a line, three grips appear, click the end grip and a point, the line changes.

| Sabotage | Caught by |
|---|---|
| crossing by drag direction inverted | runtime "a missed point starts a box" |
| Previous cleared on undo | runtime "Previous … survives an undo" |
| grips on locked layers editable (both guards removed) | runtime "grips on a locked layer are not editable" |
| lasso direction inverted | tool lasso test, editor PICKAUTO 5 test |
| hot grips ignore the displacement (`from`) | runtime "Multiple hot grips move by one displacement" |

Removing only one of GRIP's two lock guards was not caught: the script filters editable ids when it starts and again before each commit, so either guard alone keeps locked objects safe.

**API notes for later steps**

- New requests: `AngleRequest` (typed degrees → radians; a point gives the angle from `base`); `DistanceRequest.allowNone`.
- New effects: `{kind: "previous", ids}` and `{kind: "select", ids}` (host `select?`; the headless runtime keeps its own selection, so scripts can QSELECT then ERASE).
- `runtime.wantsPoint`: the editor sends clicks to `runtime.point` whenever a point is wanted, including a pending W/C/F/WP/CP; `runtime.selectionPreview(cursor)` gives its ghost; `runtime.removing` says a click removes.
- Engine: `rotate`, `mirror`, `scale` take `copy`; `stretch {grips: [{id, index}], to, copy}` drags grips; `copyEntities` is Move with Copy.
- Variables: `PICKADD`, `PICKAUTO`, `SELECTIONCYCLING`, `SELECTSIMILARMODE`, `GRIPS`, `GRIPSIZE`, `GRIPOBJLIMIT`, `GRIPCOLOR`, `GRIPHOVER`, `GRIPHOT`.
- `SelectionRequest.keywords`: a command's own options at `Select objects:`. `SpatialIndex.query(doc, q)` answers any `Query` (lasso, fence) with `matchesQuery`, the rule typed options use.
- Editor: `cycle()`, `hotGrips`, `hoverGrip`; `Preview.lasso`.
- Step 24: GRIP asks ordinary point, angle and distance requests, so the snap and tracking pipeline applies to grip edits without changes.

## When the step is built

Add **"How this step was built in the repo"** above this section, as in Steps 13–15: what changed from this plan and why, the measurements, the sabotage table, and **API notes for later steps**. Then update the next step's start box if anything it relies on changed, and tick the step in [progress](progress.md).
