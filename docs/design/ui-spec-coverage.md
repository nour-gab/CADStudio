# UI specification: where each part is built

[autocad-clone-ui-spec.md](autocad-clone-ui-spec.md) lists every element of a desktop CAD interface. This page maps each section to the step that builds it, so the spec is a checklist, not a wish list. cadweb is 2D only: anything 3D is out.

```mermaid
flowchart LR
  subgraph DONE["built"]
    D1["command line, history, F2 (17)"]
    D2["ribbon Home: Draw, Modify (21a)"]
    D3["QAT undo/redo, title, Model tab (21a)"]
    D4["status bar: coords, GRID F7,<br/>SNAP F9, OSNAP F3 (21a)"]
    D5["Mocha / Latte themes (21a)"]
  end
  subgraph M2["M2: steps 20-31"]
    S20["app menu, open/save,<br/>drawing tabs (20)"]
    S21["rest of shell: View tab, ZOOM,<br/>context menus, keymap, palettes frame (21)"]
    S22["layers + Properties (22)"]
    S23["selection modes, grips,<br/>cycling (23)"]
    S24["ORTHO, POLAR, OTRACK, DYN,<br/>all OSNAP modes (24)"]
    S25["draw tools (25)"]
    S26["modify I (26), modify II, clipboard (27)"]
    S28["inquiry, units, templates (28)"]
    S30["DXF (30)"]
  end
  subgraph M3["M3: annotation + output"]
    A1["text, dimensions, leaders,<br/>hatch, blocks, layouts, plot/PDF"]
  end
  subgraph LATER["later or out"]
    L1["parametric (after M3)"]
    L2["3D: out"]
    L3["CUI, add-ins, cloud: P2"]
  end
  DONE --> M2 --> M3 --> LATER
```

| Spec section | Built in | Notes |
|---|---|---|
| 1.1 Application menu | [20](../20-saving-and-recovery.md), [21](../21-workspace-shell.md) | New, Open, Save need Step 20's storage; Plot is M3. Exit is the browser's. |
| 1.2 Quick access toolbar | 21a: Undo, Redo · 20: New, Open, Save | Each button is typed input (`_U`, `_REDO`). Workspace drop-down: [21](../21-workspace-shell.md). |
| 1.3 InfoCenter search | 17 (command line autocomplete) | Help (F1) is ours, written by us ([ADR 0015](../adr/0015-familiar-workflow-own-identity.md)). Sign-in and cloud: not planned (local-first, [ADR 0007](../adr/0007-local-first-persistence.md)). |
| 1.4 Title bar | 21a (name) · 20 (unsaved `*`) | |
| 1.5 Ribbon, Home | 21a: Draw, Modify panels from the registry · each new command adds its own button (25-28) | Layers, Properties: 22. Clipboard: 27. Utilities: 28. Annotation, Block, Groups: M3. |
| 1.5 Insert, Annotate, Output tabs | M3 | Placeholders in 21. |
| 1.5 Parametric tab | after M3 | [roadmap](roadmap.md#when-needed-not-scheduled) |
| 1.5 View tab | 21a: Extents, theme, history · 21: ZOOM, named views | No visual styles, cameras or UCS triad (3D). |
| 1.5 Manage tab | 17 (scripts run headless) · 21 (run `.scr` from the browser) | CUI editor, add-ins, CAD standards: P2. |
| 2.1-2.3 Canvas, crosshairs, pickbox | 13-15, 17 (`PICKBOX`) | Full-screen crosshair cursor: 24. |
| 2.4 ViewCube, 2.5 orbit | out (3D) | Pan and zoom only. |
| 2.6 UCS icon | 24 | 2D origin marker only. |
| 2.7 Model / layout tabs | 21a: Model · M3: layouts | |
| 2.8 Dynamic input | 24 (`DYNMODE`, F12) | |
| 2.9-2.10 Tooltips, cycling badge | 23, 24 | |
| 2.11 Context menus | 21 | Right click is Enter today (17). |
| 3.1-3.2 Command line, history | 17 | Done: prompts, options, ↑/↓, Tab, F2. |
| 3.3 Status bar | 21a: coords, MODEL, GRID, SNAP, OSNAP · 24: ORTHO, POLAR, OTRACK, DYN · 29: LWT | 3D snap, dynamic UCS, annotation scale (M3), hardware acceleration: out or later. |
| 4.1, 4.7 Properties, quick properties | 22 | |
| 4.2 Layer manager | 22 | Plot style columns: M3. |
| 4.3-4.10 Tool palettes, DesignCenter, Xrefs, sheet sets, block editor, markups | M3-M4 (blocks, symbol libraries) · rest P2 | |
| 5 Classic toolbars | 21 (workspace switch) | Same buttons, other layout: the ribbon model makes this cheap. |
| 6.1 Draw | 17: LINE, CIRCLE, RECTANG, PLINE · 25: ARC, ELLIPSE, POLYGON, SPLINE, POINT, XLINE, RAY, DONUT | Hatch, text, tables, leaders, wipeout, revcloud: M3. |
| 6.2 Modify | 17: MOVE, ERASE · 26-27: the rest | Block and hatch editing: M3. |
| 6.3 Dimensions | M3 | Associative ([ADR 0003](../adr/0003-associativity-in-transactions.md)). |
| 6.4 Object snaps | 10, 17: end, mid, center, quadrant, intersection · 24: the rest | F3 suspends them (21a, the reference's 16384 bit). |
| 6.5 Inquiry | 28 | |
| 6.6 Layer tools | 22 | |
| 6.7 Blocks | M3 | |
| 6.8 View | 14 (wheel, pan) · 21 (ZOOM options, named views) | Orbit and isometric views: out. |
| 6.9 UCS | 24 (2D UCS, origin and rotation only) | |
| 6.10 Plot, export | 30 (DXF) · M3 (PDF, layouts) | |
| 6.11 Selection | 9, 17 (window, crossing, shift, ALL, typed point) · 23 (fence, polygons, lasso, previous, last) | |
| 6.12 Help | 21 | Our own help text. |
| 7 Dialogs | 22 (layers), 28 (units), M3 (styles, plot) | Options dialog: 21 (lists the user sysvars). |
| 8 Keys | 17: F2, Esc, Enter, Space · 21a: F3, F7, F9 · 21: Ctrl keys, the rest · 24: F8, F10, F11, F12 | Browser limits are measured in Step 21. |
| 9 Conventions | 17 | Repeat on Enter, right click = Enter, noun-verb and verb-noun, transparent commands. |
| 10 Workspaces | 21 | Drafting and Annotation, Classic. No 3D workspace. |
