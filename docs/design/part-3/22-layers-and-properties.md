# Step 22: Layers and properties

**Phase B · size M · depends on 19, 21**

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
| 1 | Layer model and commands (from 19's ops), `-LAYER`, `LAY*` commands | M |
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
