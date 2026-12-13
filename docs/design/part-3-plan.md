# Part 3 plan: a familiar CAD workspace and the drafting toolset (milestone M2)

**Goal:** a student who learned AutoCAD in class opens cadweb in a browser and works the way they were taught. They type `L`, `TR`, `O` and get the prompts they expect, toggle ortho with F8, drag grips, set layers in a palette, and hand in a DXF. Nothing to install, no account, and work survives a closed tab.

**Not the goal:** a copy of AutoCAD. We match its *workflow*: command names and aliases, prompts and options, function keys, where panels sit. We do not copy its name, logo, icons, colours or artwork ([ADR 0015](../adr/0015-familiar-workflow-own-identity.md), [ADR 0008](../adr/0008-file-formats.md)). That is also what BricsCAD, ZWCAD, DraftSight and LibreCAD do, and it is what students need: muscle memory, not a lookalike.

## Where Part 3 sits

```mermaid
flowchart LR
  P1["Part 1<br/>headless core ✅"] --> P2["Part 2<br/>browser shell ✅"] --> P3["<b>Part 3 = M2</b><br/>workspace + drafting"]:::here --> P4["Part 4 = M3<br/>annotation, blocks,<br/>layouts, PDF"] --> M4["M4<br/>discipline packs"] --> M5["M5–M6<br/>agent, RL"]
  classDef here fill:#ffe9a8,stroke:#c99a00,stroke-width:2px
```

**Exit test for Part 3 (the M2 exit from the [roadmap](roadmap.md#m2-drafting-mvp)):** a first-year drafting exercise (a bracket with fillets, slots and a bolt circle; a floor-plan outline with offsets) is drawn from scratch using only the keyboard and the mouse, the tab is closed and reopened, and the drawing is exchanged as DXF with another CAD program without losing geometry or layers.

## What the workspace looks like

The layout follows the conventions every desktop CAD program shares. Each region has one owner and is built from data, never hand-written per command.

```mermaid
flowchart TB
  subgraph TOP["top"]
    direction LR
    AM["application menu<br/>New · Open · Save · Export DXF"] --- QAT["quick access<br/>Undo · Redo · Save"] --- DT["drawing tabs<br/>bracket.dxf · plan.dxf · +"]
  end
  subgraph RIB["ribbon (generated from the command registry)"]
    direction LR
    H["Home tab<br/>Draw · Modify · Layers ·<br/>Properties · Utilities"] --- AN["Annotate tab<br/>(Part 4)"] --- V["View tab<br/>zoom · palettes · theme"]
  end
  subgraph MID["middle"]
    direction LR
    CV["drawing area<br/>crosshair · grips · dynamic input<br/>snap markers · tracking lines"] --- PAL["docked palettes<br/>Properties · Layers"]
  end
  subgraph BOT["bottom"]
    direction LR
    CL["command line<br/>prompt · [options] · &lt;default&gt;<br/>history (F2) · autocomplete"] --- ST["status bar toggles<br/>GRID · SNAP · ORTHO · POLAR ·<br/>OSNAP · OTRACK · DYN · LWT · units"]
    MT["Model · Layout1 tabs (Part 4)"]
  end
  TOP --> RIB --> MID --> BOT
```

### Familiar habits, and where each one lands

| What students know | cadweb | Step |
|---|---|---|
| Typing `L`, `C`, `TR`, `O`, `F`, `CO`, `M`, `RO`, `MI`, `SC`, `AR` | aliases in the registry, editable | 17 |
| `Specify first point or [Undo]:`, options in brackets, defaults in `<>` | command-line prompts generated from each argument | 17 |
| Enter or Space repeats the last command | yes, empty input repeats | 17 |
| Typed values: `10,20`, `@5,0`, `@10<45`, `#` absolute with dynamic input | typed points exist (Step 12); `#` and dynamic-input fields added | 17, 21 |
| Drawing stays when the laptop sleeps | autosave of the op log, crash recovery | 18 |
| Ribbon with Home / Annotate / View, tooltips with the command name | generated from the registry | 19 |
| Right click: Enter, repeat, recent input | context menu; "right click = Enter" stays a setting (Step 14) | 19 |
| Layer Properties Manager, layer dropdown, ByLayer | layer ops + palette + dropdown | 20 |
| Properties palette (select, then edit numbers), Match Properties (`MA`) | yes | 20 |
| F3 OSNAP · F7 GRID · F8 ORTHO · F9 SNAP · F10 POLAR · F11 OTRACK · F12 DYN | status-bar toggles with the same keys | 21 |
| Shift + right click: one-off snap menu; `FROM`, `TK` | temporary snap overrides | 21 |
| Hover highlight, grips, hot grip + Space to cycle Stretch/Move/Rotate/Scale/Mirror | yes | 22 |
| Select first then command (noun-verb), or command first (verb-noun) | both | 22 |
| `ARC` 3P / SCE / SCA, `CIRCLE` 2P / 3P / TTR, `ELLIPSE`, `POLYGON` | draw commands with their options | 24 |
| `TRIM` / `EXTEND` quick mode, `OFFSET` Through, `FILLET` R / Polyline / Trim | modify I | 25 |
| `ARRAY` rectangular / polar / path, `STRETCH` crossing, `JOIN`, `BREAK`, `EXPLODE` | modify II | 26 |
| `DIST`, `AREA`, `LIST`, `ID`, `UNITS` (architectural feet-inches, surveyor bearings) | inquiry and units | 27 |
| Linetypes (CENTER, HIDDEN), lineweights, `LTSCALE`, LWT toggle | WebGL renderer | 28 |
| Exchanging `.dxf` with classmates and teachers | DXF read and write | 29 |
| Works on the school computer without installing anything | an installable, offline web app (PWA) | 30 |

## The steps

Same loop as Parts 1 and 2: plan in the step's doc → measure → implement → property and differential tests → break it on purpose → as-built section → tick [progress](../progress.md). From here on, **every command also ships with an eval task and its checker** ([agent-and-rl](agent-and-rl.md)): the editor's test today, the agent's benchmark in M5.

```mermaid
flowchart LR
  S17["17 command registry<br/>+ command line"]:::found --> S19["19 workspace shell"]
  S18["18 saving<br/>+ recovery"]:::found --> S19
  S17 --> S20["20 layers +<br/>properties"] & S21["21 precision<br/>toggles, DYN"] & S22["22 selection<br/>+ grips"]
  S23["23 kernel v2<br/>arc · ellipse · bulge"]:::found --> S24["24 draw<br/>commands"] --> S25["25 modify I<br/>trim · extend ·<br/>offset · fillet"] --> S26["26 modify II<br/>array · stretch ·<br/>join · break"]
  S20 --> S28["28 WebGL<br/>linetypes · weights"]
  S23 --> S29["29 DXF in/out"]
  S20 --> S29
  S19 & S21 & S22 & S26 & S27["27 inquiry<br/>+ units"] & S28 & S29 --> S30["30 online:<br/>PWA, deploy,<br/>M2 exit test"]
  classDef found fill:#eaf7ea,stroke:#3a9a3a
```

Green steps are foundations: everything after them is data added to them. They come first because they cannot be retrofitted cheaply.

| Step | Builds | Exit test (what must be true) | Biggest risk, measured first |
|---|---|---|---|
| **17** Command registry + command line | `@cadweb/commands`: each command declared once (name, aliases, arguments with prompts, options, defaults) → command line, help, ribbon entries, agent tool schemas ([ADR 0005](../adr/0005-command-registry.md)). Prompts `[Undo/Close]`, `<10.0>`, history, autocomplete, Space repeats | every existing tool runs by name and alias with prompts; the generated agent schemas validate every logged command | prompts and clicks must fill the same arguments (ADR 0012), so a typed command and a drawn one log identically |
| **18** Saving and recovery | IndexedDB `LogSink` + snapshots ([ADR 0007](../adr/0007-local-first-persistence.md)); autosave on every commit; New / Open / Save As / recent; `.cadweb` file download and open; several drawings open at once | kill the tab mid-command, reopen: same hash, same undo history; 1,000 random sessions survive a simulated crash | the write order (sink before state, Step 5½) must also hold in IndexedDB transactions |
| **19** Workspace shell | layout regions above; ribbon, quick access, application menu, drawing tabs, command window, status bar, context menus, tooltips, light and dark themes, keyboard map. UI state (panel layout, toggles) lives in plain stores outside React, tested in Node like the Controller | e2e: every ribbon button runs its command; every shortcut in the keyboard map is unique and documented | React re-renders: the drawing area must not re-render when a palette does |
| **20** Layers and properties | layer ops with inverses (create, rename, delete, on/off, freeze, lock, colour, linetype, lineweight, current); Layer palette; layer dropdown; Properties palette with numeric editing; Quick Properties; `MA` | every op's inverse restores the hash (property); editing a coordinate in the palette is one undoable command | freezing hides from selection and snapping, not just from drawing |
| **21** Precision | status toggles F3/F7–F12; running object snaps with settings; perpendicular, tangent, nearest, extension, apparent intersection; ortho; polar tracking with increments; object snap tracking; dynamic input fields at the cursor (Tab between length and angle) | ortho lines are exactly orthogonal, polar lines exactly on their angle (the exact table from Step 12); each snap matches brute force | tracking lines from many acquired points must stay fast at 100k entities |
| **22** Selection and grips | hover preview; Ctrl+A; lasso; selection cycling; `QSELECT`, select similar; noun-verb and verb-noun; grips, hot grips, Space cycles Stretch → Move → Rotate → Scale → Mirror | a grip edit is the same command as the typed one (same log); grips never appear on locked layers | grips on a 100k-vertex polyline: show only near the cursor |
| **23** Geometry kernel v2 | arc, ellipse, polylines with bulges in the document model (schema v2 with a migration of old logs); `arc` primitive in the curve kernel and in `screen.ts` ([ADR 0004](../adr/0004-geometry-kernel.md), [ADR 0014](../adr/0014-scene-identity-and-screen-clipping.md)); intersections for every primitive pair; offset curves | every pair intersection matches a brute-force sampler; old logs replay to the same hash after migration | angles near 0 and 2π, tiny and huge radii (relative tolerances, Step 5½) |
| **24** Draw commands | `ARC` (3P, SCE, SCA, SER…), `CIRCLE` 2P / 3P / TTR, `ELLIPSE`, `POLYGON`, `POINT` and point style, `XLINE`, `RAY`, `DONUT`, `REVCLOUD`; `SPLINE` if time allows | each option has an eval task; TTR finds every tangent solution | TTR and 3P have zero, one or many answers |
| **25** Modify I | `TRIM` and `EXTEND` (quick mode and with edges), `OFFSET` (distance, Through, Erase, Layer), `FILLET` (radius, polyline, trim mode), `CHAMFER` | trim then undo is the identity; offset of a closed shape stays closed; fillet radius 0 makes a sharp corner | the most-used commands in coursework: they get the most property tests |
| **26** Modify II | `COPY` (multiple), `ROTATE` and `SCALE` with Reference and Copy, `MIRROR`, `STRETCH`, `ARRAY` (rectangular, polar, path), `BREAK`, `JOIN`, `EXPLODE`, `LENGTHEN`, `ALIGN`, `DIVIDE`, `MEASURE` | every command's preview equals its commit (dry runs, Step 11) | `ARRAY` of 10,000 items in one transaction |
| **27** Inquiry, units, setup | `DIST`, `AREA` (add and subtract), `LIST`, `ID`, `MEASUREGEOM`; `UNITS` (decimal, architectural, engineering; decimal degrees, DMS, surveyor bearings); `LIMITS`; templates (ISO mm, ANSI inch) | formatting then parsing any length or angle gives it back (round trip) | `5'-3 1/2"` and `N 45d30' E` parse and print exactly |
| **28** WebGL renderer | the second adapter behind the `Renderer` port: local origin ([ADR 0006](../adr/0006-webgl-renderer.md)), linetypes with `LTSCALE`, lineweights and the LWT toggle, grips and markers in the overlay | pan and zoom at 60 fps with 200k mixed entities (the spike); pixels match the SVG adapter on golden scenes | the 69 ms pan rebuild measured in Step 13 |
| **29** DXF in and out | `@cadweb/dxf`, headless, strings in and out: header (units), layers, linetypes, the M2 entities; unknown entities kept and written back | round trip of real files from several CAD programs keeps geometry and layers; fuzzed DXF never crashes the reader | every program writes DXF a little differently |
| **30** Online | installable offline web app (service worker, manifest, open `.dxf` files from the OS); static deployment; help pages generated from the registry; performance budgets in CI (start-up, frame time); the M2 exit test as an e2e | the exit test passes in Chrome and Firefox | offline first load, and updates that never lose an open drawing |

**Decided before Step 20:** the entity store ([roadmap M2](roadmap.md#m2-drafting-mvp)). A commit copies the entities object (≈50 ms at 100k, [Step 5½](../05b-hardening.md#known-limit-the-entity-container-is-copied-per-commit)), which layer edits (20), grip drags (22) and a 10,000-item `ARRAY` (26) all hit. Bucketed or persistent map, measured on those three, recorded as a new ADR.

## How the workspace stays thin

Part 2 kept React a thin shell over a tested core. Part 3 keeps that rule while the UI grows from one toolbar to a full workspace:

```mermaid
flowchart LR
  REG["command registry<br/>(data)"] --> RIBBON["ribbon, menus,<br/>help, tooltips"] & CMD["command line<br/>prompts, options"] & AGENT["agent tools<br/>(M5)"]
  WS["workspace store<br/>panels · toggles · theme<br/>(plain object, Node-tested)"] --> UI["React components<br/>print state, forward events"]
  ED["Editor + Controller<br/>(Part 2)"] --> UI
  PREF["preferences port<br/>localStorage in the app,<br/>memory in tests"] --> WS
  DRAW["drawing settings<br/>units · limits · LTSCALE<br/>(in the drawing, DXF header)"] --> ED
```

- **Per-user settings** (running snaps, polar increment, theme, panel layout) live in preferences, not in the drawing. **Per-drawing settings** (units, limits, linetype scale) live in the drawing, where DXF stores them. Mixing the two is a classic CAD bug: opening a classmate's file must not change your snap settings.
- **The ribbon and menus are generated** from the registry, so a command added in Step 25 appears in the command line, the ribbon, the help and the agent's tools at once.
- **Icons are our own**: an open-licence icon set or drawn for the project, never extracted from another product.

## Part 4 outline (M3): annotation, blocks and output

Listed here so the inventory is complete. Planned in detail when Part 3 is done.

| Area | Commands and features |
|---|---|
| Text | `TEXT`, `MTEXT`, text styles, annotative scale |
| Dimensions | linear, aligned, angular, radius, diameter, ordinate, baseline, continue; dimension styles; **associative** ([ADR 0003](../adr/0003-associativity-in-transactions.md)) |
| Leaders and tables | multileaders, `TABLE` |
| Hatch | patterns and solid fill, associative boundaries, draw-order overrides ([ADR 0011](../adr/0011-draw-order.md)) |
| Blocks | `BLOCK`, `INSERT`, attributes, a block editor, `WBLOCK`, groups |
| Layouts and output | paper space, layouts, scaled viewports, title blocks, plot styles, `PLOT` to PDF |
| References | external references (civil), images |
| Constraints | geometric and dimensional constraints (after associativity) |
| Automation | script files (`.scr`): the command line is text, so a script is a list of command-line inputs, and the agent can use the same path |

## Not planned

| Feature | Why not |
|---|---|
| 3D modelling, rendering, BIM | product scope is 2D ([features](features.md)) |
| LISP, VBA, .NET plug-ins | script files and the registry cover coursework; a plug-in API is a security surface |
| DWG files | licensing first ([ADR 0008](../adr/0008-file-formats.md)); DXF covers exchange |
| Real-time collaboration | when needed, with a server-sequenced log ([roadmap](roadmap.md#when-needed-not-scheduled)) |
| The other product's name, logo, icons, colours or artwork | trademarks and copyright; our own identity ([ADR 0015](../adr/0015-familiar-workflow-own-identity.md)) |

## Budgets that every step keeps

| Budget | Value | Checked by |
|---|---|---|
| Frame time while drawing | ≤ 16 ms at 100k entities | benchmarks in the step, then a CI budget (Step 30) |
| Start-up to first draw | ≤ 2 s on a school laptop | e2e timing (Step 30) |
| Lost work after a crash | nothing committed is lost | crash property (Step 18) |
| Command parity | every command reachable by name, alias, ribbon and agent tool | generated from the registry (Step 17), checked in a test |
| Tests | each step ends green, with its sabotages caught | the same loop as Parts 1 and 2 |
