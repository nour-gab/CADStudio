# Step 22: Layers and properties

**Phase B · size M · depends on 19, 21**

> **In this repo: start state.** Steps 19 and 21 ticked. **What exists:** layer commands `layer.create/update/delete/assign` in the engine (extend them to the v2 fields, do not add parallel ones); the palette frame from Step 21; colour and linetype tables from Step 19.
>
> **Touches:** `engine` (layer commands v2), `commands` (`LAYER`, `-LAYER`, `LAY*`, `MATCHPROP`, `LINETYPE` scripts), `doc-model` (registry `properties`), `editor` (frozen/locked filtering in `SpatialIndex` queries and the `Snapper`), `apps/web/src/palettes/`.
>
> **Hands off:** the properties model (the agent's "inspect entity" observation in M5 reuses it).
>
> **Checkpoint:** `pnpm check`, `pnpm e2e`.

## Why

Every drawing a teacher grades is checked layer by layer: outlines on one layer, hidden lines on another with the HIDDEN linetype, centre lines on CENTER. Students live in the layer manager and the Properties palette.

## Scope

| In | Out |
|---|---|
| `LAYER` palette: list with on, freeze, lock, colour, linetype, lineweight, plot, description; new, delete (only if empty and not current or 0), rename, set current; filters by name | layer states, VP overrides (Part 4) |
| layer dropdown on the ribbon with the same toggles inline | |
| `-LAYER` command-line form (Make, Set, New, ON, OFF, Color, Ltype, LWeight, Freeze, Thaw, LOck, Unlock) | |
| colour picker: ACI grid, true colour, ByLayer, ByBlock | colour books |
| `LINETYPE` load from a bundled `.lin` file (our own copy of the standard pattern definitions, checked for licence) | |
| Properties palette: common properties for any selection (mixed values shown as *VARIES*), geometry fields per type (start, end, center, radius, length, area) editable as numbers | |
| Quick Properties on selection (a small panel near the cursor), on/off by variable | |
| `MATCHPROP` (`MA`) with Settings; `LAYISO`, `LAYUNISO`, `LAYOFF`, `LAYON`, `LAYFRZ`, `LAYTHW`, `LAYCUR` | `LAYMRG` (P2) |
| frozen and off layers: hidden from display; frozen also from selection, snapping and regeneration; locked layers dimmed and not selectable for edits | |

## Design

```mermaid
flowchart LR
  SEL["selection (editor)"] --> PM["properties model<br/>(pure): fields, common values,<br/>VARIES"]
  DOC["drawing tables"] --> PM
  PM --> PAL["Properties palette"]
  PAL -->|"edit field"| CMD["entity.update command<br/>(one transaction, undoable)"]
  LM["layer model (pure)"] --> LP["Layer palette + dropdown"]
  LP -->|"toggle"| LCMD["layer.update command"]
  CMD & LCMD --> ENG["engine"]
```

- Every edit in a palette is **one command**, so it is undoable, logged with `actor`, and available to the agent. A number typed in a field goes through the same parser as the command line (units, expressions like `10+5`).
- Frozen-layer filtering is done in the spatial index query and the snapper, not in each tool.

## Work breakdown

| # | Task | Size |
|---|---|---|
| 1 | Extend the existing `layer.*` engine commands to the v2 fields; `-LAYER` and `LAY*` scripts | M |
| 2 | Layer palette and dropdown | M |
| 3 | `.lin` parser and bundled linetypes; `LINETYPE` load | S |
| 4 | Properties model, palette, Quick Properties | M |
| 5 | `MATCHPROP` | S |
| 6 | Frozen/locked filtering in selection and snapping | S |

## Tests

| Kind | What |
|---|---|
| property | properties model: editing a field then undo restores the hash; *VARIES* shown iff values differ |
| property | entities on frozen layers are never returned by selection or snapping (differential against a brute-force filter) |
| unit | `.lin` parser on the standard patterns; deleting layer 0 or the current layer is refused with the reference's message |
| parity L2/L3 | `-LAYER` sessions; `MATCHPROP` sessions |
| e2e | change a line's layer in the palette; the colour changes (ByLayer) |

**Break it on purpose:** palette edits that skip the engine · frozen layers still snappable · locked layers selectable for `MOVE`.

## Exit criteria

- [ ] Layer manager and Properties palette cover the scope; all edits undoable.
- [ ] `-LAYER` and `MATCHPROP` transcripts match.


## How this step was built in the repo

```mermaid
flowchart TB
  subgraph dm["doc-model"]
    LR["layers.ts<br/>layerShown · layerThawed · layerLocked<br/>layerByName · currentLayerId (CLAYER)"]
    LIN["lin.ts<br/>parseLin · CADWEB_LIN (our own)"]
    PF["entities/fields.ts<br/>registry properties / setProperty"]
  end
  subgraph en["engine commands"]
    LC["layer.create / update (all fields)<br/>layer.current · layer.delete<br/>entity.update · linetype.load"]
  end
  subgraph cm["commands (scripts)"]
    CLI["-LAYER, LAYOFF/ON/FRZ/THW,<br/>LAYISO/UNISO, LAYCUR, LAYMCUR,<br/>LINETYPE, CHPROP, MATCHPROP"]
  end
  subgraph use["who reads the one visibility rule"]
    SC["scene: off/frozen hidden,<br/>locked faded, dashes"]
    SI["spatial index picks"]
    SN["snap providers"]
    RT["runtime ALL (thawed)"]
    SEL["selection prune"]
  end
  subgraph web["apps/web"]
    PM["palette-model.ts<br/>rows, VARIES, commands"]
    PT["palettes.tsx<br/>Layer, Properties, Quick Properties,<br/>colour picker, layer dropdown"]
  end
  LR --> SC & SI & SN & RT & SEL
  CLI --> LC
  PM --> LC
  PT -->|"editor.apply(cmd, 'LAYER')"| PM
  PF --> PM
```

**What changed from the plan, and why**

| Plan | Built | Why |
|---|---|---|
| the palettes type `-LAYER` and `CHPROP` | the palettes build engine commands (`palette-model.ts`) and run them with `editor.apply`, logged as a `LAYER` or `PROPERTIES` run | typed input cannot carry a layer name with a space (Space is Enter), and typing cancels the running command while the reference's palettes are modeless; every change still goes through the engine and U names it ([ADR 0020](adr/0020-shell-port-and-modeless-palettes.md)) |
| the engine refuses edits on locked layers | locks stay an interaction rule (`editableIds`, the pick filter), as recorded in `editable.ts` | reversing a recorded decision needs its own ADR; the agent's scripts already go through `objects()`, which leaves locked entities out and says so |
| current layer in the editor | `CLAYER`, a drawing variable holding a **name** (as in DXF): saved, undoable; a rename of the current layer carries `CLAYER` with it | it survives reload and is what scripts and the agent read |
| `ALL` = visible | `ALL` = not frozen (off layers included), a point pick = on and thawed | the reference's behaviour (and its classic trap); frozen never selectable or snappable |
| `MATCHPROP` with Settings | all five general properties, always; each destination pick applies at once (`single` selection request) | the parity transcript showed our first version needed an Enter after each pick |
| LAYISO lock-and-fade setting | LAYISO turns the other layers off and remembers exactly which in `$LAYISO` (a drawing variable) | LAYUNISO restores only those, also after a reload; `shortcut:` lock-and-fade |
| lineweight display | stored, edited, listed; not drawn yet | `LWDISPLAY` with the WebGL renderer (Step 29) |
| bundled `.lin` | our own `cadweb.lin`: 8 families (DASHED, HIDDEN, CENTER, PHANTOM, DOT, DASHDOT, DIVIDE, BORDER) × normal, `2` (half), `X2` (double), in mm | no copied file; complex linetypes are skipped by the parser |

Dashes are drawn in screen pixels from pattern × `LTSCALE` × entity `ltscale`; a pattern denser than 2 px per dash draws solid, as the reference does. Locked layers draw at 50 % opacity (the reference's `LAYLOCKFADECTL` default).

**Tests:** layer rules (shown, thawed, CLAYER by name, fallback to 0); `.lin` parser (24 bundled linetypes, complex ones skipped); every editable property round-trips through `setProperty`, derived ones refuse, bulged polyline area; engine (new entities on CLAYER, rename keeps current, undo restores, freezing/deleting the current layer refused, frozen cannot become current, `entity.update` null = ByLayer, `linetype.load` by name); scene (off/frozen hidden, locked faded, dash arrays by zoom and LTSCALE; the diff and cache properties now include `dash` and `faded`); editor (frozen: not picked, not snapped, pruned from the selection; locked: snapped, not picked); runtime (LAYISO/LAYUNISO with one U, CHPROP and ByLayer, locked left out, LINETYPE wildcards); palette models (rows, U says LAYER, refused delete shows a message, VARIES, mixed types); 12 eval tasks with a new `props` checker, a test that every command has a task (utility, file, view and palette commands exempt) and a test that every task script ends back at `Command:` with no refused input; parity sessions `layer-cli` and `matchprop` (provisional); e2e (palette: new layer, current by double click, red by `-LAYER`, freeze hides it, render count unchanged by mouse moves).

| Sabotage | Caught by |
|---|---|
| a palette change that skips the engine | 4 palette-model tests (hash, undo stack, U names LAYER) |
| frozen layers still snappable | editor "layer states" test |
| locked layers selectable for MOVE | 3 tests (editor, controller) |

**API notes for later steps**

- Visibility is one rule: `layerShown(doc, layerId)` for drawing, picking, snapping; `layerThawed` for `ALL` and extents; `editableIds` for locks. New consumers (grips in Step 23, the WebGL renderer) use these.
- New entities take `ctx.layerId()` (= `currentLayerId(doc)`); engine create commands default to it too.
- General properties: `entity.update {changes: [{id, set}]}`, `null` = ByLayer. Geometry fields: `registry.properties(e)` / `registry.setProperty(e, key, value)`; a new entity kind adds both (see `entities/fields.ts`).
- `SelectionRequest.single`: the first pick answers (no Enter). `KeywordRequest.allowNone`: Enter answers `none` (option loops).
- Eval tasks about properties use the `props` checker; `.scr` spacing is checked by the hygiene test.

## When the step is built

Add **"How this step was built in the repo"** above this section, as in Steps 13–15: what changed from this plan and why, the measurements, the sabotage table, and **API notes for later steps**. Then update the next step's start box if anything it relies on changed, and tick the step in [progress](progress.md).
