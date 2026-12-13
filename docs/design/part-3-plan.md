# Part 3 plan: a behavioural replica of desktop CAD drafting, in the browser (milestone M2)

**Goal.** A student trained on AutoCAD opens cadweb in a browser and cannot tell the difference **in how it works**: the same commands and aliases, the same prompts and options in the same order, the same keys, mouse habits, grips, snaps, system variables and defaults, the same panels in the same places, and the same geometry for the same input, exchanged as DXF. Nothing to install, no account, work survives a closed tab.

**What "replica" means here, precisely** ([ADR 0015](../adr/0015-familiar-workflow-own-identity.md)): we replicate **behaviour**, which is measurable and is what students need, and we keep our own **brand assets** (name, logo, icons drawn by us, help text written by us), which is what trademark and copyright law protect. That is how BricsCAD, ZWCAD, GstarCAD and DraftSight are built.

```mermaid
flowchart LR
  subgraph REPLICA["replicated, and tested for"]
    direction TB
    R1["commands + aliases"]
    R2["prompt sequence,<br/>options, defaults"]
    R3["keys, mouse, grips,<br/>selection rules"]
    R4["system variables"]
    R5["workspace layout"]
    R6["geometry results"]
    R7["DXF in and out"]
  end
  subgraph OWN["our own"]
    direction TB
    O1["name + logo"]
    O2["icon artwork"]
    O3["help text"]
    O4["colour theme"]
  end
  REPLICA --> P["parity corpus<br/>recorded sessions replayed in CI"]
```

## How we know it is a replica: the parity corpus

"Perfect replica" is not a feeling; it is a test suite. A person with a licence for the reference program records **sessions**: what they typed and clicked, the command-line transcript, and the resulting DXF. Each session becomes a test that replays the same input in headless cadweb and compares.

```mermaid
sequenceDiagram
  autonumber
  participant P as Person + reference CAD
  participant C as parity/ folder
  participant CI as CI (Node, headless)
  P->>C: session.scr (input script)
  P->>C: transcript.txt (prompts as shown)
  P->>C: expected.dxf (result)
  CI->>CI: replay session.scr through the command runtime
  CI->>CI: compare prompts (level 2) and DXF entities (level 3)
  CI-->>C: parity report per command
```

| Level | Same… | Checked by | Starts in |
|---|---|---|---|
| **L1 commands** | names, aliases (default alias file), options and their capital letters, defaults | registry vs parity catalogue | 17 |
| **L2 prompts** | prompt sequence and options for the same input | transcript diff (normalized whitespace) | 17 |
| **L3 results** | entities after the same input, within 1e-9 relative | DXF diff | 25 |
| **L4 interaction** | keys, mouse, grips, dynamic input, selection | e2e in Chrome and Firefox | 21 |
| **L5 files** | DXF read → write → read keeps everything we model, keeps the rest untouched | round trip of real files | 30 |

The corpus is **data we record**, never text copied from the reference's documentation. Its parity score per command is the M2 dashboard, and later an eval set for the agent (M5): each session is a task with a checker.

## The parity catalogue: what M2 covers

Priorities come from coursework: **P0** used in nearly every first-year exercise, **P1** weekly, **P2** occasionally. Part 3 ships every P0 and P1; P2 where cheap. Everything in M2 is plain 2D drafting; annotation and output are Part 4.

| Area | P0 | P1 | P2 | Step |
|---|---|---|---|---|
| Command line | aliases, prompts, options, Enter/Space repeat, Esc, `U`, `UNDO`, `REDO` | transparent `'ZOOM` `'PAN`, `-` command-line forms, history F2 | `MREDO`, script files `.scr` | 17 |
| Settings | `OSNAP`, `ORTHO`, `UNITS`, `LIMITS` | `SETVAR`, `DSETTINGS` | `OPTIONS` subset | 17, 24, 28 |
| Draw | `LINE`, `CIRCLE` (all options), `ARC` (all 11), `PLINE` with arcs, `RECTANG` (chamfer, fillet), `POLYGON` | `ELLIPSE`, `POINT` + `PTYPE`, `XLINE`, `RAY`, `DONUT` | `REVCLOUD`, `SPLINE` (fit + CV) | 25 |
| Modify | `ERASE`, `MOVE`, `COPY`, `ROTATE`, `MIRROR`, `SCALE`, `OFFSET`, `TRIM`, `EXTEND`, `FILLET`, `CHAMFER` | `STRETCH`, `ARRAY` (rect, polar, path), `BREAK`, `JOIN`, `EXPLODE`, `PEDIT` | `LENGTHEN`, `ALIGN`, `DIVIDE`, `MEASURE`, `OVERKILL` | 26, 27 |
| Selection | pick, window, crossing, Shift to remove, `PICKFIRST` | `F`, `WP`, `CP`, `ALL`, `L`, `P`, `QSELECT` | `SELECTSIMILAR`, cycling | 23 |
| Grips | stretch, Space cycles Stretch/Move/Rotate/Scale/Mirror | multi-grip, Copy option | multifunction grip menus | 23 |
| Drafting aids | endpoint, midpoint, center, intersection, perpendicular, tangent, quadrant, nearest; F3, F8 | polar F10, object tracking F11, dynamic input F12, `FROM`, `TK`, extension | apparent intersection, parallel, `M2P` | 24 |
| Layers + properties | `LAYER` palette, current layer, on/off, freeze, lock, colour, linetype, lineweight | `MATCHPROP`, Properties palette, `LAYISO` `LAYUNISO` | `LAYMRG`, layer states | 22 |
| Inquiry | `DIST`, `AREA`, `ID`, `LIST` | `MEASUREGEOM` | `MASSPROP` (regions are Part 4) | 28 |
| View | wheel zoom, middle-button pan, `ZOOM` E/W/P/A, `PAN`, `REGEN` | named views `VIEW` | | 21 |
| Display | ACI colours, linetypes from `.lin`, lineweights, `LTSCALE`, `LWDISPLAY` | true colour, `CELTSCALE` | draw order `DRAWORDER` | 19, 29 |
| Files | New, Open, Save, Save As, recent, recovery | DXF R12, 2000, 2018 | templates | 20, 30 |
| Clipboard | Ctrl+C, Ctrl+V between drawings | Ctrl+Shift+C (with base point) | paste to original coordinates | 27 |

## The steps

Fifteen steps, in four phases with a gate at the end of each. Each step is its own doc, `docs/17-…` to `docs/31-…`, written as an engineering plan: a start box (start state, what it touches, what it hands off, checkpoint), scope, design, work breakdown, tests, budgets, risks, exit criteria. Run one with "improve the plan, then implement @docs/17-command-runtime.md", as in Part 2. Every step keeps the loop of Parts 1–2: measure, implement, property and differential tests, break it on purpose, write "as built", tick [progress](../progress.md). **Every command also ships with an eval task and its checker** ([agent-and-rl](agent-and-rl.md)).

```mermaid
flowchart LR
  subgraph A["Phase A: foundations"]
    direction TB
    S17["17 command runtime,<br/>command line, sysvars"]
    S18["18 geometry kernel v2"]
    S19["19 document model v2,<br/>entity store"]
    S20["20 saving, recovery,<br/>several drawings"]
  end
  subgraph B["Phase B: the workspace"]
    direction TB
    S21["21 workspace shell"]
    S22["22 layers + properties"]
    S23["23 selection sets + grips"]
    S24["24 drafting aids"]
  end
  subgraph C["Phase C: the toolset"]
    direction TB
    S25["25 draw commands"]
    S26["26 modify I"]
    S27["27 modify II, clipboard"]
    S28["28 inquiry, units, templates"]
  end
  subgraph D["Phase D: fidelity + release"]
    direction TB
    S29["29 WebGL renderer,<br/>linetypes, lineweights"]
    S30["30 DXF in and out"]
    S31["31 online release"]
  end
  S17 --> S21
  S18 --> S19 --> S20
  S19 --> S22
  S17 --> S23 --> S24
  S18 --> S25 --> S26 --> S27
  S24 --> S25
  S28 --> S31
  S19 --> S29
  S19 --> S30
  A --> GA{{"gate A"}} --> B --> GB{{"gate B: alpha"}} --> C --> GC{{"gate C: beta"}} --> D --> GD{{"gate D: M2"}}
```

| Step | Spec | One line | Size | New ADR |
|---|---|---|---|---|
| 17 | [command runtime](../17-command-runtime.md) | commands as input-request scripts; command line with prompts, options, transparent commands; system variables | L | [0016](../adr/0016-commands-as-input-scripts.md), [0017](../adr/0017-system-variables.md) |
| 18 | [geometry kernel v2](../18-geometry-kernel-v2.md) | arc, ellipse, bulge segments, spline; intersections, offset, trim parameters | L | update [0004](../adr/0004-geometry-kernel.md) |
| 19 | [document model v2](../19-document-model-v2.md) | DXF tables (layers, linetypes), ACI colour, lineweight, new entities, schema migration, entity store | L | entity store |
| 20 | [saving](../20-saving-and-recovery.md) | IndexedDB log + snapshots, autosave, crash recovery, several drawings open | M | update [0007](../adr/0007-local-first-persistence.md) |
| 21 | [workspace shell](../21-workspace-shell.md) | ribbon, application menu, quick access, drawing tabs, command window, status bar, palettes, keymap, themes | L | |
| 22 | [layers + properties](../22-layers-and-properties.md) | layer manager, layer dropdown, Properties palette, `MATCHPROP`, `LAYISO` | M | |
| 23 | [selection + grips](../23-selection-and-grips.md) | `Select objects:` with every option, `PICKFIRST`, `QSELECT`, grips and grip modes | M | |
| 24 | [drafting aids](../24-drafting-aids.md) | every object snap, ortho, polar, object tracking, dynamic input, `FROM`, snap and grid | L | |
| 25 | [draw](../25-draw-commands.md) | `ARC`, `CIRCLE`, `PLINE` with arcs, `RECTANG`, `POLYGON`, `ELLIPSE`, `POINT`, `XLINE`, `RAY`, `DONUT`, `SPLINE` | L | |
| 26 | [modify I](../26-modify-i.md) | `OFFSET`, `TRIM`, `EXTEND`, `FILLET`, `CHAMFER` | L | |
| 27 | [modify II](../27-modify-ii.md) | `COPY`, `ROTATE`, `SCALE`, `MIRROR`, `STRETCH`, `ARRAY`, `BREAK`, `JOIN`, `EXPLODE`, `PEDIT`, `LENGTHEN`, `ALIGN`, `DIVIDE`, `MEASURE`, clipboard | L | |
| 28 | [inquiry + units](../28-inquiry-units-templates.md) | `DIST`, `AREA`, `ID`, `LIST`; `UNITS` formats; `LIMITS`; templates | M | |
| 29 | [WebGL renderer](../29-webgl-renderer.md) | second renderer adapter; linetypes, lineweights, highlight, grips at 60 fps | L | update [0006](../adr/0006-webgl-renderer.md) |
| 30 | [DXF](../30-dxf.md) | `@cadweb/dxf` read and write R12/2000/2018, unknown data preserved | L | update [0008](../adr/0008-file-formats.md) |
| 31 | [online release](../31-online-release.md) | installable offline app, file handling, deploy, budgets in CI, M2 exit test | M | |

Sizes for one developer working with an assistant: **S** ≤ 3 days, **M** ≤ 1 week, **L** ≤ 2 weeks. Part 3 is about **5 months**; the gates are where to re-plan.

### Gates

| Gate | Passes when | Then you can… |
|---|---|---|
| **A** foundations | every existing tool runs through the runtime with prompts; an arc round-trips model → log → replay; a killed tab reopens with the same hash | build UI on stable interfaces |
| **B** alpha | a student draws a P0 exercise with lines, circles, polylines, layers, snaps, ortho, grips; parity L1/L2 green for the commands that exist | show it to students and collect sessions |
| **C** beta | every P0/P1 command exists; parity L3 ≥ 95 % of sessions; an exercise per discipline completed | freeze features, chase fidelity |
| **D** M2 | DXF round trip with three other CAD programs; 60 fps at 200k entities; offline install; the [M2 exit test](roadmap.md#m2-drafting-mvp) as an e2e | start Part 4 |

## Architecture after Part 3

Two new headless packages and one new app-side layer. The rules of Parts 1–2 hold: everything that changes a drawing is an engine command, core packages are deterministic, React only prints state.

```mermaid
flowchart TB
  subgraph HEADLESS["headless, deterministic (Node-tested)"]
    direction LR
    G["geometry<br/>+ arc, ellipse, bulge,<br/>spline, offset, intersect"] --> DM["doc-model v2<br/>tables, ACI, linetypes"] --> OPS["ops"] --> ENG["engine<br/>+ entity store"]
    ENG --> CMDS["<b>commands</b> (new)<br/>registry, runtime,<br/>sysvars, prompts"]
    CMDS --> ED["editor<br/>selection, snaps,<br/>tracking, grips"]
    DM --> DXF["<b>dxf</b> (new)<br/>strings in, strings out"]
    ED --> REN["renderer<br/>SVG + WebGL"]
  end
  subgraph APP["apps/web"]
    direction LR
    WS["workspace store<br/>(plain TS, Node-tested)"] --> UI["React shell<br/>ribbon, palettes, status bar"]
    PERS["IndexedDB adapter<br/>(OpSink, snapshots)"]
    PWA["service worker,<br/>file handling"]
  end
  ED --> WS
  REN --> UI
  ENG --> PERS
```

Proposed additions to `LAYERS` in `.dependency-cruiser.cjs`:

| Package | May import |
|---|---|
| `commands` | engine, ops, doc-model, geometry |
| `evals` | commands, engine, ops, doc-model, geometry |
| `editor` | + commands |
| `dxf` | doc-model, geometry |

### Decisions that shape every step

| Decision | Why | Where |
|---|---|---|
| Interactive commands are **scripts that request input** (`getPoint`, `getDistance`, `getKeyword`, `getSelection`), not hand-written state machines | 100+ commands with options, defaults and Undo inside them; one runtime gives prompts, typed input, previews, scripts and the agent the same path | [ADR 0016](../adr/0016-commands-as-input-scripts.md), Step 17 |
| Every setting is a **system variable** with a name, type, default and scope (drawing, user, session) | the reference stores settings this way; `SETVAR`, scripts, DXF header and the agent all read the same table | [ADR 0017](../adr/0017-system-variables.md), Step 17 |
| Per-user settings stay **out of the drawing**, per-drawing settings stay **in it** | opening a classmate's file must not change your snaps; units must travel with the file | ADR 0017 |
| The ribbon, menus, help and agent tools are **generated from the registry** | parity L1 becomes a test, never a checklist | [ADR 0005](../adr/0005-command-registry.md), Step 21 |
| Commit cost is **O(changed)**, not O(drawing) | a commit copies the entities object today (≈50 ms at 100k, [Step 5½](../05b-hardening.md#known-limit-the-entity-container-is-copied-per-commit)); grips, layers and `ARRAY` all commit often or big | Step 19 |
| Geometry results are compared with **relative tolerances** and exact predicates where topology depends on them | trim, fillet and offset fail at the edges first | Step 18 |

## Risk register

| # | Risk | Likelihood · impact | Mitigation | Owner step |
|---|---|---|---|---|
| 1 | "Replica" grows without end | high · high | the parity catalogue is the scope; P2 only when cheap; the gates re-plan | all |
| 2 | Browsers reserve keys (Ctrl+N/T/W, F5, F11, F12) | certain · medium | keymap with fallbacks; the installed app (standalone window) captures more; measured per browser | 21, 31 |
| 3 | Geometry fails on near-tangent, tiny or huge inputs | high · high | relative tolerances, differential tests against sampling, fuzzing with extreme scales | 18, 26 |
| 4 | Every program writes DXF differently | high · medium | corpus of real files from several programs; unknown data kept verbatim | 30 |
| 5 | 100k+ entities: commits, snapping, rendering | medium · high | entity store decision in Step 19; WebGL; budgets in CI | 19, 29, 31 |
| 6 | Browser storage is evicted | medium · high | `navigator.storage.persist()`, warn before closing, explicit file save always available | 20 |
| 7 | IP: confusing similarity of brand assets | low · high | ADR 0015 checklist in review: no other product's name, logo, icon artwork, help text | 21 |
| 8 | React re-renders slow the canvas | medium · medium | stores outside React; the canvas never re-renders when a palette does; a test counts renders | 21 |
| 9 | The command runtime is the wrong abstraction | low · very high | built first, with the six existing tools ported and the hardest P0 command (`TRIM`) prototyped before gate A | 17 |

## Part 4 and later: the rest of the replica

Part 3 replicates **drafting**. Annotation and output complete the 2D replica in Part 4 (M3), planned in detail at gate D.

| Step (draft) | Area | Commands and features |
|---|---|---|
| 32 | Text | `TEXT`, `MTEXT`, text styles, SHX-compatible open fonts, fields |
| 33 | Dimensions | `DIMLINEAR`, `DIMALIGNED`, `DIMANGULAR`, `DIMRADIUS`, `DIMDIAMETER`, `DIMORDINATE`, `DIMBASELINE`, `DIMCONTINUE`, `QDIM`; dimension styles; associative ([ADR 0003](../adr/0003-associativity-in-transactions.md)) |
| 34 | Leaders, tables | `MLEADER`, `TABLE` |
| 35 | Hatch | `HATCH` with `.pat` patterns, gradients, associative boundaries, `DRAWORDER` ([ADR 0011](../adr/0011-draw-order.md)) |
| 36 | Blocks | `BLOCK`, `INSERT`, attributes, block editor, `WBLOCK`, `GROUP`, dynamic-block subset |
| 37 | Layouts | paper space, layouts, `MVIEW` viewports, viewport scale, annotative scaling |
| 38 | Output | page setup, plot styles (CTB), `PLOT` to PDF, batch plot |
| 39 | References | external DXF references, images, PDF underlay |
| 40 | Constraints | geometric and dimensional constraints, `PARAMETERS` |

## Not planned

| Feature | Why not |
|---|---|
| 3D modelling, rendering, BIM | product scope is 2D ([features](features.md)) |
| LISP, VBA, .NET, ObjectARX plug-ins | script files and the registry cover coursework; a plug-in API is a security surface. Revisit with a sandboxed scripting ADR if teachers ask |
| DWG files | licensing first ([ADR 0008](../adr/0008-file-formats.md)); DXF covers exchange |
| Real-time collaboration | when needed, with a server-sequenced log ([roadmap](roadmap.md#when-needed-not-scheduled)) |
| The other product's name, logo, icon artwork, help text | trademarks and copyright ([ADR 0015](../adr/0015-familiar-workflow-own-identity.md)) |

## Budgets every step keeps

| Budget | Value | Checked by |
|---|---|---|
| Frame time while drawing or dragging grips | ≤ 16 ms at 100k entities (200k with WebGL) | benchmarks in the step, CI budget from Step 31 |
| Commit | ≤ 5 ms for a one-entity change at 100k entities | benchmark from Step 19 |
| Start-up to first draw | ≤ 2 s on a school laptop, warm cache | e2e timing, Step 31 |
| Lost work after a crash | nothing committed | crash property, Step 20 |
| Parity | L1 100 %, L2 100 %, L3 ≥ 99 % of sessions at gate D | parity report |
| Tests | each step green with its sabotages caught | the same loop as Parts 1–2 |
