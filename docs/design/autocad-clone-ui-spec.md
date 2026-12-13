# AutoCAD Clone — Complete UI Specification

A reference document describing every element that should exist in the user interface of an AutoCAD-style 2D/3D CAD application, and what each element does.

The UI is described from the top of the window downward (bars and menus), then the central work area, then the bottom bars, then the floating/side panels, and finally the complete tool inventory organized by category.

---

## 1. Window Chrome (Top Bars)

### 1.1 Application Menu (the big "A" / logo button)
A round button in the top-left corner that opens a vertical menu of file-level operations.

| Item | What it does |
| --- | --- |
| New | Creates a new drawing from a template (.dwt) or blank. |
| Open | Loads an existing drawing file (.dwg, .dxf). |
| Save / Save As | Writes the current drawing to disk. |
| Export | Exports to PDF, DXF, DWF, image, or other formats. |
| Plot / Print | Opens the plot dialog to print the drawing or layout. |
| Drawing Utilities | Audit, recover, purge, and repair drawing data. |
| Recent Documents | Lists recently opened files with thumbnails. |
| Options | Opens the application-wide settings dialog (display, files, drafting, etc.). |
| Exit | Closes the application. |

### 1.2 Quick Access Toolbar (QAT)
A small customizable strip next to the Application Menu holding the most-used one-click commands. Default buttons:

| Button | What it does |
| --- | --- |
| New | New drawing. |
| Open | Open file. |
| Save | Quick save. |
| Save As | Save under a new name. |
| Plot | Print/plot. |
| Undo | Reverses the last action (keeps history stack). |
| Redo | Re-applies the last undone action. |
| Workspace drop-down | Switches UI layouts (Drafting & Annotation, 2D Drafting, 3D Modeling, Classic). |
| Customize | Opens the CUI (Customize User Interface) editor. |

### 1.3 InfoCenter / Search Bar
A search field on the right side of the title bar.

| Element | What it does |
| --- | --- |
| Search box | Type a command name; jumps to it or shows help. |
| Help (F1) | Opens the documentation. |
| Sign In | Logs into an account for cloud sync / online storage. |
| A360 / Cloud | Access to online drawings and shared views. |
| Keep Drawing | Pins the current file to the recent list. |

### 1.4 Title Bar
The horizontal strip at the very top showing:
- Application name + version.
- Current file name and path.
- `[Read-Only]` / unsaved-change asterisk `*` indicator.
- Standard OS window controls (minimize / maximize / close).

### 1.5 Ribbon
The primary control surface — a wide tabbed strip below the title bar. Each **tab** groups related **panels**, and each panel holds a set of **tools** (buttons, drop-downs, and fly-outs). The ribbon can be shown, minimized to panel tabs, or minimized to labels.

Default tabs and their panels:

#### Home tab (the main drafting surface)
| Panel | Tools it contains (purpose) |
| --- | --- |
| Draw | Line, Polyline, Circle, Arc, Ellipse, Rectangle, Polygon, Spline, Point, Ray, Construction Line, Donut, Wipeout, Hatch, Gradient, Boundary. |
| Modify | Erase, Move, Copy, Rotate, Mirror, Scale, Stretch, Offset, Array (rectangular/polar/path), Trim, Extend, Break, Join, Fillet, Chamfer, Blend, Edit Polyline, Edit Spline, Edit Hatch. |
| Annotation | Text (single & multiline), Leader, Dimension styles, Tables, Markups. |
| Layers | Layer drop-down, Layer Properties Manager toggle, Make Current, Match, Isolate, Freeze/Thaw, Lock/Unlock. |
| Block | Insert, Create, Edit, Attribute Define, Edit Attribute, Block Base. |
| Properties | Properties palette toggle, Match Properties, Quick Select, Layer States. |
| Groups | Create Group, Ungroup, Group Edit. |
| Utilities | Select Similar, Select All, Measure, Quick Calc, ID Point. |
| Clipboard | Cut, Copy, Paste, Paste as Block, Paste to Original Coordinates, Match Format. |

#### Insert tab
| Panel | Purpose |
| --- | --- |
| Block | Insert blocks and external references (Xrefs). |
| Block Definition | Define, edit, and attribute blocks. |
| Reference | Attach/manage external DWG, image, PDF, DWF, point-cloud references. |
| Content | Tool palettes, DesignCenter, tool insertion. |
| Import | Import PDF, other CAD formats, point clouds, GIS data. |
| Link & Extract | Data links to spreadsheets, data extraction. |

#### Annotate tab
| Panel | Purpose |
| --- | --- |
| Text | Single-line and multiline text, spell check, find/replace, text style. |
| Dimensions | Linear, aligned, angular, arc length, radius, diameter, ordinate, jogged dimensions; dimension style manager. |
| Leaders | Multileader, add/remove leaders, align, collect. |
| Tables | Insert/edit tables, table styles. |
| Markup | Revision clouds, wipeouts, markups for review. |
| Break | Dimension/leader break tools. |
| Centerlines / Center Marks | Mechanical center marks and centerlines. |
| Symbols | Insert symbols (datum, surface finish, etc.). |
| Annotation Scaling | Add/remove scales, scale list, annotative object sync. |

#### Parametric tab
| Panel | Purpose |
| --- | --- |
| Geometric Constraints | Coincident, collinear, concentric, fixed, parallel, perpendicular, horizontal, vertical, tangent, smooth, symmetric, equal. |
| Dimensional Constraints | Linear, horizontal, vertical, aligned, angular, radial, diameter. |
| Manage | Constraints bar toggle, delete constraints, parameters manager. |

#### View tab
| Panel | Purpose |
| --- | --- |
| Views | Top, front, side, isometric, SW/SE/NE/NW isometric; named views manager. |
| Viewports | Create model viewports, join/single. |
| Model Viewports | Configuration presets (1/2/3/4 viewports). |
| Visual Styles | 2D Wireframe, 3D Wireframe, Hidden, Conceptual, Realistic, Shaded. |
| Camera | Create, walk, fly. |
| Coordinates | UCS origin, Z-axis, 3-point, view, object; origin toggle. |
| Palettes | Navwheel, tool palettes, DesignCenter, external references, sheet set, properties toggles. |
| Windows | Tile horizontally/vertically, cascade, switch windows. |

#### Manage tab
| Panel | Purpose |
| --- | --- |
| Action Recorder | Record and play macros. |
| Customization | CUI editor, edit aliases, keyboard shortcuts. |
| Applications | Load/unload AutoLISP / .NET / VBA / ObjectARX add-ons. |
| Run Script | Execute .scr script files. |
| Layer & Layer States | Advanced layer control. |
| Block Libraries | Manage library content. |
| CAD Standards | Configure, check, convert drawing standards (.dws). |
| Inquiry tools | Data extraction, distance, area, list, point ID. |

#### Output tab
| Panel | Purpose |
| --- | --- |
| Plot | Plot, batch plot, plot preview, page setup. |
| Export | DWF/PDF/DGN/FBX/other export, export layout to image. |
| Print | Print to printer. |
| Send | Email drawing, share via cloud. |
| Sync | Cloud sync settings. |

#### Add-ins / Plug-ins tab (conditional)
Shown only when extensions are installed; each add-in can register its own panel.

---

## 2. Central Work Area

### 2.1 Drawing Area (the canvas)
The large central region where geometry is drawn and edited.
- Renders the model space or a paper layout.
- Displays the **crosshairs** and **cursor** at the pointer position.
- Background color is configurable (default: black for model, white for layouts).
- Supports panning, zooming, and 3D orbiting.

### 2.2 Crosshairs / Cursor
The on-screen pointer. In a command it snaps to set points; outside a command it acts as a selection pointer. Length is configurable.

### 2.3 Pickbox
The small square at the intersection of the crosshairs used to select objects by clicking.

### 2.4 ViewCube (3D)
An on-canvas 3D navigation widget (top-right of the drawing area) for rotating the view between standard orthographic and isometric orientations. Click a face/edge/corner to reorient; drag to orbit.

### 2.5 Navigation Bar
A vertical floating toolbar usually docked at the top-right of the canvas:

| Button | What it does |
| --- | --- |
| Pan | Slides the view without changing zoom. |
| Zoom (drop-down) | Zoom in/out, extents, window, previous. |
| Orbit / Free Orbit | Rotates the 3D view around the target. |
| SteeringWheel | Opens the NavWheel for walk/look/zoom/pan combos. |
| ShowMotion | Saved view animations. |

### 2.6 UCS Icon
The X/Y (and Z) axis triad at the origin showing the current User Coordinate System orientation. Indicates positive axis directions and the origin location.

### 2.7 Model Space vs. Layout (Paper Space) Tabs
A row of tabs at the bottom-left of the canvas:
- **Model** — the full-scale design space.
- **Layout1 / Layout2 / …** — paper-space sheets used for plotting, each with a title block and one or more scaled viewports.

### 2.8 Dynamic Input (heads-up display)
When enabled, command prompts and coordinate/length/angle entry fields appear near the cursor instead of only at the command line, so the user can keep their eyes on the drawing.

### 2.9 In-Canvas Tooltips & Badges
- Tooltips appear when hovering over geometry with the cursor.
- A small **command badge** appears when hovering an object, offering a quick command (e.g. "Add vertex", "Convert to polyline").
- A **dimension input tooltip** shows live length/angle while drawing.

### 2.10 Selection Cycling Badge
When multiple objects overlap under the pickbox, a small badge lets the user cycle through the candidates.

### 2.11 Right-Click (Context) Menus
Right-clicking shows a context-sensitive menu containing:
- Repeat last command.
- Recent input values.
- Pan / Zoom.
- Quick action for the current command (Enter / Cancel / Cancel-all).
- Selection-specific actions (e.g. for a polyline: "Edit Polyline", "Spline").

---

## 3. Bottom Bars

### 3.1 Command Line (Command Prompt)
The single most important AutoCAD element — a horizontal input bar (often docked at the bottom-center or floating) where commands are typed and options chosen. It is bidirectional:
- The user types a command name or alias (e.g. `L` for Line).
- The application prompts for the next step ("Specify first point:", "Specify next point or [Undo]:"), and the user responds with coordinates, distances, or option keywords.
- Supports `Space` / `Enter` to confirm and `Esc` to cancel.

### 3.2 Command History / Expanded Prompt
The multi-line area above/with the command line showing previous prompts, inputs, and results. Can be expanded into a taller floating window. Useful for reading what the app just asked or what it reported.

### 3.3 Status Bar
The thin strip at the very bottom of the window. From left to right it typically contains:

| Indicator / Toggle | What it does |
| --- | --- |
| Coordinate readout | Live X, Y, Z pointer coordinates (absolute or relative). |
| Grid Display (F7) | Shows the background grid. |
| Snap Mode (F9) | Constrains the cursor to grid points. |
| Ortho Mode (F8) | Constrains drawing/editing to horizontal or vertical. |
| Polar Tracking (F10) | Snaps the cursor to set polar angles. |
| Object Snap (F3) | Snaps to exact points on geometry (endpoint, midpoint, etc.). |
| 3D Object Snap (F4) | Snaps to 3D features (vertex, edge midpoint, etc.). |
| Object Snap Tracking (F11) | Tracks along alignment paths from object snap points. |
| Isolate / Hide | Isolate or hide selected objects. |
| Dynamic UCS | Auto-aligns the UCS to the face under the cursor (3D). |
| Dynamic Input (F12) | Toggles heads-up display near cursor. |
| Lineweight Display | Shows lineweights as drawn on screen. |
| Transparency Display | Shows object transparency. |
| Selection Cycling | Toggles the cycling badge for overlapping objects. |
| Annotation Scale | Sets the scale applied to annotative objects. |
| Annotation Visibility | Controls which annotation scales are visible. |
| Auto-scale | Automatically adds the current scale to annotative objects. |
| Workspace Switching | Switches the whole UI layout. |
| Comments | Add/view comments and marks. |
| Hardware Acceleration | Toggles GPU acceleration on/off. |
| Isolate Objects | Quick isolate/hide. |
| Customization (gear) | Add/remove status bar buttons. |
| Drawing Status icons | Trusted/audit status, sync status, cloud status. |

### 3.4 Layout / Model Tab Row
Already described in §2.7; sits just above the status bar on the left.

### 3.5 Trusted File / Drawing Status Icons
Small icons near the right of the status bar showing whether the drawing is trusted (signed), and its save/sync state.

---

## 4. Side / Floating Panels

### 4.1 Properties Palette
A dockable panel showing the properties of the currently selected object(s): layer, color, linetype, lineweight, geometry (start/end point, length, angle, area), and (for special objects) text content, dimension style, etc. Editable fields let the user change properties directly.

### 4.2 Layer Properties Manager
A dockable panel that is the master table of all layers:
| Column | Purpose |
| --- | --- |
| Status | Indicates the current layer. |
| Name | Layer name (rename inline). |
| On | Toggles visibility. |
| Freeze | Freezes layer in all or selected viewports. |
| Lock | Prevents editing. |
| Color | Layer color. |
| Linetype | Layer linetype (Continuous, Hidden, Center, …). |
| Lineweight | Layer line thickness. |
| Plot Style | Plot style table assignment. |
| Plot | Whether the layer prints. |
| New VP Freeze | Freezes in new viewports. |
| Description | Optional note. |

Plus a top toolbar: New Layer, Delete, Set Current, New Property Filter, New Group Filter, Layer States Manager.

### 4.3 Tool Palettes
A tabbed dockable window holding user-organized collections of blocks, hatches, commands, and tools (drag-and-drop onto the canvas).

### 4.4 DesignCenter
A file/object browser that lets the user explore and drag in blocks, layers, styles, dimension styles, text styles, linetypes, and layouts from other drawings.

### 4.5 External References Palette
Lists attached DWG/DGN/image/PDF/DWF/point-cloud references with status (loaded/reloaded/unloaded/missing), binding, and clipping controls.

### 4.6 Sheet Set Manager
Organizes multi-sheet projects: lists layouts as sheets, manages sheet numbers, title-block fields, and callout links across sheets.

### 4.7 Properties / Quick Properties
A smaller "Quick Properties" panel that shows a chosen subset of an object's properties on selection (lighter than the full palette).

### 4.8 Block Authoring Palettes (Block Editor)
When editing a block, this palette exposes parameter and action tools (Linear, Rotate, Flip, Visibility, Lookup, Alignment) used to make dynamic blocks.

### 4.9 Markup Set Manager
Lists review markups (redlines) imported from DWF/PDF for review and reply.

### 4.10 Data Extraction / Inquiry Palette
For running queries, exporting object data to tables or spreadsheets.

---

## 5. Classic (Legacy) Toolbars
In the "AutoCAD Classic" workspace the ribbon is replaced by stacked toolbars. Common ones:

| Toolbar | Contents |
| --- | --- |
| Standard | New, Open, Save, Print, Cut, Copy, Paste, Match Properties, Undo, Redo, Help. |
| Styles | Text/dimension/table/dim style drop-downs. |
| Layers | Layer combo, layer control buttons. |
| Properties | Color, linetype, lineweight, plot style drop-downs. |
| Draw | All drawing tools. |
| Modify | All editing tools. |
| Workspaces | Workspace switcher. |
| Object Snap | Toggle individual OSNAP modes. |
| UCS | UCS manipulation tools. |
| View | Standard views, zoom, pan. |
| Inquiry | Distance, area, list, ID. |
| Dimension | All dimension types. |
| Text | Single & multiline text. |
| Insert | Blocks and Xref tools. |

---

## 6. Complete Tool Inventory

### 6.1 Draw tools

| Tool | Command | What it does |
| --- | --- | --- |
| Line | `LINE` / `L` | Draws straight segments between picked points. |
| Polyline | `PLINE` / `PL` | Draws connected line/arc segments as one object with width. |
| Circle | `CIRCLE` / `C` | Draws a circle by center+radius, 2-point, 3-point, or tangent. |
| Arc | `ARC` / `A` | Draws an arc via several point combinations. |
| Ellipse | `ELLIPSE` / `EL` | Draws an ellipse or elliptical arc. |
| Rectangle | `RECTANG` / `REC` | Draws a rectangular polyline. |
| Polygon | `POLYGON` / `POL` | Draws a regular polygon by edge or inscribed/circumscribed. |
| Spline | `SPLINE` / `SPL` | Draws a smooth NURBS curve through fit/control points. |
| Point | `POINT` / `PO` | Places a single point marker. |
| Donut | `DONUT` / `DO` | Draws filled rings/circles. |
| Ray | `RAY` | Draws a semi-infinite line from a point. |
| Construction Line | `XLINE` / `XL` | Draws an infinite line in both directions. |
| Multiline | `MLINE` / `ML` | Draws parallel multi-line walls. |
| Hatch | `HATCH` / `H` | Fills an enclosed area with a pattern. |
| Gradient | `GRADIENT` | Fills with a gradient. |
| Boundary | `BOUNDARY` / `BO` | Creates a polyline region from an enclosed area. |
| Region | `REGION` / `REG` | Converts a closed shape to a 2D region. |
| Wipeout | `WIPEOUT` | Draws a masking frame to hide underlying geometry. |
| Revision Cloud | `REVCLOUD` | Draws a cloud-shaped revision marker. |
| Table | `TABLE` | Inserts a table. |
| Text (single) | `TEXT` / `DT` | Single-line text. |
| Text (multiline) | `MTEXT` / `T` | Paragraph text with formatting. |
| Leader | `LEADER` / `MLEADER` | Draws an annotation leader with text. |

### 6.2 Modify tools

| Tool | Command | What it does |
| --- | --- | --- |
| Erase | `ERASE` / `E` | Deletes selected objects. |
| Move | `MOVE` / `M` | Moves objects from base point to target. |
| Copy | `COPY` / `CO` | Duplicates objects; supports multiple copies. |
| Rotate | `ROTATE` / `RO` | Rotates objects about a base point. |
| Mirror | `MIRROR` / `MI` | Creates a mirrored copy across an axis. |
| Scale | `SCALE` / `SC` | Enlarges/shrinks objects by a factor. |
| Stretch | `STRETCH` / `S` | Stretches objects crossing a selection window. |
| Offset | `OFFSET` / `O` | Creates a parallel copy at a distance. |
| Array | `ARRAY` / `AR` | Creates rectangular, polar, or path arrays. |
| Trim | `TRIM` / `TR` | Cuts objects back to a cutting edge. |
| Extend | `EXTEND` / `EX` | Extends objects to a boundary. |
| Break | `BREAK` / `BR` | Removes part of an object between two points. |
| Break at Point | `BREAK` | Splits an object at one point. |
| Join | `JOIN` / `J` | Joins collinear/coplanar objects into one. |
| Fillet | `FILLET` / `F` | Rounds or sharpens the corner between two objects. |
| Chamfer | `CHAMFER` / `CHA` | Bevels the corner between two objects. |
| Blend Curve | `BLEND` | Creates a smooth spline between two curves. |
| Align | `ALIGN` / `AL` | Moves + rotates/scales objects to align with reference points. |
| Edit Polyline | `PEDIT` / `PE` | Edits polyline vertices, width, fit/spline. |
| Edit Spline | `SPLINEDIT` | Edits spline control/fit points. |
| Edit Hatch | `HATCHEDIT` / `HE` | Changes hatch pattern/scale/origin. |
| Explode | `EXPLODE` / `X` | Breaks a compound object into its components. |
| Match Properties | `MATCHPROP` / `MA` | Copies properties from one object to others. |
| Change Properties | `CHPROP` | Changes layer/color/linetype/lineweight of objects. |
| Group | `GROUP` / `G` | Groups objects for joint selection. |

### 6.3 Dimension tools

| Tool | Command | What it does |
| --- | --- | --- |
| Linear | `DIMLINEAR` / `DLI` | Horizontal or vertical dimension. |
| Aligned | `DIMALIGNED` / `DAL` | Dimension parallel to an object. |
| Angular | `DIMANGULAR` / `DAN` | Dimension of an angle. |
| Arc Length | `DIMARC` / `DAR` | Length of an arc. |
| Radius | `DIMRADIUS` / `DRA` | Radius of a circle/arc. |
| Diameter | `DIMDIAMETER` / `DDI` | Diameter of a circle/arc. |
| Jogged | `DIMJOGGED` / `DJO` | Jogged radius dimension. |
| Ordinate | `DIMORDINATE` / `DOR` | X/Y ordinate from a datum. |
| Quick Dimension | `QDIM` | Dimensions multiple objects at once. |
| Baseline | `DIMBASELINE` / `DBA` | Chain dimensions from a common base. |
| Continue | `DIMCONTINUE` / `DCO` | Continuous chained dimensions. |
| Dimension Style | `DIMSTYLE` / `D` | Manage dimension style settings. |
| Center Mark | `DIMCENTER` | Adds a center mark to a circle/arc. |
| Tolerance | `TOLERANCE` | Adds a geometric tolerance frame. |
| Inspect | `DIMINSPECT` | Adds an inspection record to a dimension. |
| Leader | `MLEADER` / `MLD` | Multi-leader annotation. |
| Edit Dimension Text | `DIMTEDIT` | Moves/rotates dimension text. |
| Update | `DIM` / `-DIMSTYLE` Apply | Updates dims to current style. |

### 6.4 Object Snap (OSNAP) modes
Each snaps the cursor to a precise point on geometry when toggled on:

| Snap | Snaps to |
| --- | --- |
| Endpoint | End of a line/arc. |
| Midpoint | Middle of a line/arc. |
| Center | Center of a circle/arc/ellipse. |
| Node | A point object. |
| Quadrant | 0/90/180/270° point of a circle/arc. |
| Intersection | Where two objects cross. |
| Extended | Implied intersection when objects are extended. |
| Insertion | Insertion point of a block/text. |
| Perpendicular | Point perpendicular to an object. |
| Tangent | Tangent point on a curve. |
| Nearest | Nearest point on an object. |
| Apparent Intersection | Where objects appear to intersect in the view. |
| Parallel | Tracks parallel to an object. |
| None | Disables OSNAP temporarily. |
| From | Offsets a snap from a base point. |
| Temporary Tracking | Tracks along a path. |

### 6.5 Inquiry tools

| Tool | Command | What it does |
| --- | --- | --- |
| Distance | `DIST` / `DI` | Reports distance and angle between two points. |
| Area | `AREA` / `AA` | Computes area/perimeter of a region or object. |
| List | `LIST` / `LI` | Lists all properties of selected objects. |
| ID Point | `ID` | Reports coordinates of a picked point. |
| Time | `TIME` | Shows drawing edit/total time stats. |
| Status | `STATUS` | Shows drawing statistics. |
| Mass Properties | `MASSPROP` | Area, centroid, moments of a region/solid. |
| Quick Calc | `QC` / `QUICKCALC` | On-screen calculator with unit conversion. |

### 6.6 Layer tools

| Tool | Command | What it does |
| --- | --- | --- |
| Layer Properties | `LAYER` / `LA` | Opens the Layer Properties Manager. |
| Make Current | `LAYMCUR` | Sets the picked object's layer as current. |
| Layer Isolate | `LAYISO` | Isolates selected layers (hides others). |
| Layer Unisolate | `LAYUNISO` | Restores isolated layers. |
| Layer Freeze | `LAYFRZ` | Freezes the picked object's layer. |
| Layer Thaw | `LAYTHW` | Thaws frozen layers. |
| Layer Lock | `LAYLCK` | Locks a layer. |
| Layer Unlock | `LAYULK` | Unlocks a layer. |
| Layer Off | `LAYOFF` | Turns a layer off. |
| Layer On | `LAYON` | Turns all layers on. |
| Layer Match | `LAYMCH` | Changes objects to a target layer. |
| Layer Walk | `LAYWALK` | Walks through layers one at a time. |
| Layer Merge | `LAYMRG` | Merges one layer into another. |
| Layer Delete | `LAYDEL` | Deletes a layer and its objects. |
| Layer States | `LAYERSTATE` / `LMS` | Save/restore layer configurations. |

### 6.7 Block tools

| Tool | Command | What it does |
| --- | --- | --- |
| Insert | `INSERT` / `I` | Inserts a block or file. |
| Create Block | `BLOCK` / `B` | Defines a block from selected objects. |
| Write Block | `WBLOCK` / `W` | Saves a block/object to an external file. |
| Block Editor | `BEDIT` / `BE` | Edits a block definition (dynamic blocks). |
| Define Attribute | `ATTDEF` / `ATT` | Adds editable attributes to a block. |
| Edit Attribute | `EATTEDIT` | Edits attribute values in inserted blocks. |
| Block Attribute Manager | `BATTMAN` | Manages attributes across block references. |
| Explode | `EXPLODE` / `X` | Breaks a block back into its components. |

### 6.8 View / Navigation tools

| Tool | Command / Key | What it does |
| --- | --- | --- |
| Zoom Realtime | `Z` + `Enter` → `R` / mouse wheel | Continuous zoom in/out. |
| Zoom Window | `Z` → `W` | Zoom to a picked rectangle. |
| Zoom Previous | `Z` → `P` | Returns to the last view. |
| Zoom Extents | `Z` → `E` | Fits all objects in view. |
| Zoom All | `Z` → `A` | Fits drawing limits in view. |
| Zoom Scale | `Z` → `S` | Zooms by a scale factor. |
| Zoom Center | `Z` → `C` | Centers view at a point at a magnification. |
| Zoom Object | `Z` → `O` | Zooms to selected objects. |
| Pan Realtime | `P` / mouse wheel drag | Pans the view. |
| Pan Point | `-PAN` | Pans by a displacement. |
| Orbit | `3DORBIT` / `3DO` | 3D orbit. |
| Constrained Orbit | `3DCORBIT` | Constrained 3D orbit. |
| Free Orbit | `3DFORBIT` | Unconstrained orbit. |
| SW / SE / NE / NW Isometric | `V` | Standard ISO views. |
| Top / Front / Right | `V` | Orthographic views. |
| Named Views | `VIEW` / `V` | Save/restore named views. |
| Viewports | `VPORTS` | Create multiple viewports in model space. |
| Redraw | `REDRAW` / `R` | Cleans up display artifacts. |
| Regen | `REGEN` / `RE` | Regenerates the drawing database & display. |
| Visual Style | `VSCURRENT` | Switches 2D/3D/Hiddem/Conceptual/Realistic. |

### 6.9 Coordinate system (UCS) tools

| Tool | Command | What it does |
| --- | --- | --- |
| UCS | `UCS` | Sets a new UCS by various methods. |
| UCS Origin | `UCS` → `O` | Moves the origin. |
| UCS Z-Axis | `UCS` → `ZA` | Sets Z-axis direction. |
| UCS 3-Point | `UCS` → `3` | Sets origin, X, Y directions. |
| UCS Object | `UCS` → `OB` | Aligns UCS to an object. |
| UCS View | `UCS` → `V` | Aligns UCS to the current view. |
| UCS World | `UCS` → `W` | Restores the world UCS. |
| UCS Previous | `UCS` → `P` | Restores previous UCS. |
| Named UCS | `DDUCS` / `UCSMAN` | Manage saved UCSs. |

### 6.10 Plot / Output tools

| Tool | Command | What it does |
| --- | --- | --- |
| Plot | `PLOT` / `CTRL+P` | Plot a drawing/layout. |
| Plot Preview | `PREVIEW` | Preview the plot. |
| Page Setup | `PAGESETUP` | Define page setup for a layout. |
| Plot Style Manager | `STYLESMANAGER` | Manage plot style tables (.ctb/.stb). |
| Publish | `PUBLISH` | Batch plot/publish multiple layouts/sheets. |
| Export PDF | `EXPORTPDF` | Export drawing to PDF. |
| Export DWF | `EXPORTDWF` | Export to DWF/DWFx for review. |
| Export DXF | `DXFOUT` | Export to DXF. |

### 6.11 Selection tools (modifier behaviors)
Not separate buttons, but selection behaviors the UI should support:

| Behavior | How it works |
| --- | --- |
| Window (left-to-right) | Selects only objects fully inside the rectangle. |
| Crossing (right-to-left) | Selects objects inside or crossing the rectangle. |
| Fence | Selects objects a polyline crosses. |
| WPolygon / CPolygon | Window/Crossing selection by a polygon. |
| All | `Ctrl+A` selects everything. |
| Remove from selection | Hold `Shift` while selecting. |
| Lasso | Freehand selection area. |
| Previous | Re-selects the last selection set. |
| Last | Selects the most recently drawn object. |

### 6.12 Help & learning
| Element | What it does |
| --- | --- |
| Help (F1) | Opens documentation. |
| Search | Searches commands and help topics. |
| New Features / What's New | Highlights changes in this version. |
| Learning palette | Tutorials and guided lessons. |

---

## 7. Dialog Boxes Worth Calling Out

| Dialog | Purpose |
| --- | --- |
| Options | App-wide settings (display, open/save, drafting, selection, profiles, system). |
| Drawing Units (`UNITS`) | Sets linear/angular units, precision, angle direction. |
| Linetype Manager (`LTYPE`) | Load and assign linetypes. |
| Text Style (`STYLE`) | Define text fonts, heights, obliquing. |
| Dimension Style Manager (`DIMSTYLE`) | Create/modify dimension appearance. |
| Layer Properties Manager (`LAYER`) | Full layer table (see §4.2). |
| Plot Dialog | Printer, paper size, scale, area, orientation, plot styles. |
| Page Setup Manager | Named page setups per layout. |
| Customize User Interface (CUI) | Edit ribbon, menus, toolbars, aliases, shortcuts. |
| External References | Manage Xrefs (see §4.5). |
| Tool Palettes | Manage palettes (see §4.3). |
| Block Editor | Author dynamic blocks (see §4.8). |
| Sheet Set Manager | Manage sheets (see §4.6). |

---

## 8. Keyboard Shortcuts & Function Keys

| Key | Action |
| --- | --- |
| F1 | Help |
| F2 | Toggle command-line text window |
| F3 | Toggle Object Snap |
| F4 | Toggle 3D Object Snap |
| F5 | Cycle isoplane (isometric drafting) |
| F6 | Toggle coordinate display |
| F7 | Toggle Grid |
| F8 | Toggle Ortho |
| F9 | Toggle Snap |
| F10 | Toggle Polar Tracking |
| F11 | Toggle Object Snap Tracking |
| F12 | Toggle Dynamic Input |
| Esc | Cancel current command / clear selection |
| Enter / Space | Confirm input / repeat last command |
| Ctrl+N / O / S | New / Open / Save |
| Ctrl+P | Plot |
| Ctrl+Z / Y | Undo / Redo |
| Ctrl+A | Select all |
| Ctrl+1 | Properties palette |
| Ctrl+2 | DesignCenter |
| Ctrl+3 | Tool palettes |
| Ctrl+4 | Sheet Set Manager |
| Ctrl+9 | Toggle command line |

---

## 9. Visual / Behavioral Conventions to Preserve

- **Crosshair-centered drafting** — the cursor is the focal point; the user rarely looks away from the canvas.
- **Command-line-driven workflow** — every button should also be reachable by typing its command alias.
- **Transparent commands** — commands like `ZOOM`, `PAN`, `OSNAP` can run inside another command without canceling it.
- **Repeat on Enter** — pressing Enter re-issues the last command.
- **Right-click = Enter** (configurable) in the middle of a command.
- **Selection-first or command-first** — the app supports both: pick objects then a tool, or a tool then objects.
- **Modal vs. action** — drawing tools are modal (stay active until Esc); modify tools act once and end.
- **Annotative scaling** — annotations carry multiple scales; the status bar controls which is active.
- **Paper vs. model space separation** — viewports in layouts show model-space content at a set scale.

---

## 10. Suggested Default Workspaces

| Workspace | Layout |
| --- | --- |
| Drafting & Annotation | Ribbon (Home, Insert, Annotate, Parametric, View, Manage, Output), drawing area, command line, status bar. |
| 3D Modeling | Adds 3D tool panels (Solid, Surface, Mesh, Solid Editing, Section, Convert, primitives), ViewCube, navigation bar, Visual Styles. |
| AutoCAD Classic | Legacy toolbars (Standard, Draw, Modify, Layers, Properties, Object Snap) in place of the ribbon; command line; status bar. |

---

*End of UI specification.*
