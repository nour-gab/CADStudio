# Step 27: Modify II and the clipboard

**Phase C · size L · depends on 23, 26**

> **In this repo: start state.** Steps 23 and 26 ticked. **What exists:** engine `move`, `rotate`, `mirror`, `copy` commands (Part 1); registry v2 `transform`, `stretch`, `explode` (Step 19); the `MOVE` script; from Step 26, `entity.replace`/`entity.derive` (cut or replace an entity keeping its id and properties), object picks (`PointRequest.pick`, `ctx.pickAt`, `ctx.near`), `modify/curves.ts` (one parameter along an entity: cuts, spans, `extendEnd`), and TRIM/EXTEND/OFFSET/FILLET/CHAMFER to reuse for JOIN and BREAK.
>
> **Touches:** `engine` (scale, stretch, array, join, explode commands), `doc-model` registry (per-type `stretch`/`explode`), `commands/src/modify/`, `apps/web` (Clipboard API), `evals`, `parity/`.
>
> **Hands off:** the complete modify toolbox and the clipboard formats (Step 30 reuses the DXF fragment writer).
>
> **Checkpoint:** `pnpm check`, `pnpm e2e` (copy and paste between two drawing tabs).

## Why

The rest of the modify toolbox, most of it simple once Steps 17–26 exist, plus the clipboard that every user presses without thinking.

## Scope

| Command | Alias | Options to replicate |
|---|---|---|
| `MOVE` | `M` | base point or `Displacement` (Part 2 tool, now complete) |
| `COPY` | `CO`, `CP` | `Displacement`, `mOde` single/multiple (`COPYMODE`), `Array` |
| `ROTATE` | `RO` | angle, `Copy`, `Reference` |
| `SCALE` | `SC` | factor, `Copy`, `Reference` |
| `MIRROR` | `MI` | erase source yes/no (`MIRRTEXT` reserved for Part 4) |
| `STRETCH` | `S` | crossing window or polygon, base point or displacement |
| `ARRAY` | `AR` | rectangular, polar, path; associative arrays are Part 4 blocks, so M2 arrays are **non-associative** (`ARRAYCLASSIC` behaviour) and listed as a parity difference |
| `BREAK`, break at point | `BR` | first point, `F` (first), two points; break at point |
| `JOIN` | `J` | lines into lines, arcs into arcs/circle, mixed into polylines |
| `EXPLODE` | `X` | polylines into lines and arcs (width lost, as in the reference) |
| `PEDIT` | `PE` | `Close`/`Open`, `Join`, `Width`, `Edit vertex` (subset), `Fit`, `Spline`, `Decurve`, `Reverse`, `Multiple` |
| `LENGTHEN` | `LEN` | `DElta`, `Percent`, `Total`, `DYnamic` |
| `ALIGN` | `AL` | 1 or 2 pairs, scale option |
| `DIVIDE`, `MEASURE` | `DIV`, `ME` | points at intervals (blocks in Part 4) |
| `OVERKILL` | | duplicates and overlaps (P2) |
| clipboard | | `COPYCLIP` Ctrl+C, `CUTCLIP` Ctrl+X, `PASTECLIP` Ctrl+V (pick insertion point), `COPYBASE` Ctrl+Shift+C, `PASTEORIG` |

## Design

```mermaid
flowchart LR
  SEL["selection"] --> CC["COPYCLIP"]
  CC --> FMT["clipboard payload<br/>text/plain: DXF fragment<br/>custom web format: canonical JSON + base point"]
  FMT --> SYS["system clipboard<br/>(Clipboard API)"]
  SYS --> PC["PASTECLIP<br/>new ids, current layer rules,<br/>missing layers created"]
  PC --> ENG["one transaction"]
```

- **The clipboard carries a DXF fragment as text**, so pasting into another CAD program's command line or a text editor gives something useful, and a custom format with canonical JSON for lossless paste between cadweb tabs.
- Pasted entities get new ids from the engine's id port; layers that do not exist in the target are created, as the reference does.
- `ARRAY` of 10,000 items is one transaction; the entity store from Step 19 keeps that commit under budget.

## Work breakdown

| # | Task | Size |
|---|---|---|
| 1 | `COPY`, `ROTATE`, `SCALE`, `MIRROR` with Reference/Copy; port `MOVE` options | M |
| 2 | `STRETCH` (vertex-in-window rule per entity type, in the registry) | M |
| 3 | `ARRAY` rectangular/polar/path with previews | M |
| 4 | `BREAK`, `JOIN`, `EXPLODE`, `PEDIT` | M |
| 5 | `LENGTHEN`, `ALIGN`, `DIVIDE`, `MEASURE`, `OVERKILL` | M |
| 6 | Clipboard commands and formats | S |

## Tests

| Kind | What |
|---|---|
| property | every command's preview equals its commit (dry run, Step 11) |
| property | `ROTATE` Reference then inverse rotation restores geometry; `SCALE` factor f then 1/f likewise; `JOIN` then `EXPLODE` preserves the set of curve pieces |
| property | copy-paste between two engines: geometry equal up to translation; ids all new |
| benchmark | `ARRAY` of 100 × 100 at 100k existing entities ≤ 150 ms commit |
| parity L2/L3 | sessions for each command |

**Break it on purpose:** `STRETCH` moves entities fully inside the window by the wrong rule · pasted entities keep source ids · `JOIN` accepts gaps without the reference's fuzz distance.

## Exit criteria

- [ ] Every command in the table; P2 if time allows.
- [ ] Clipboard round trip between tabs and to plain text.


## When the step is built

Add **"How this step was built in the repo"** above this section, as in Steps 13–15: what changed from this plan and why, the measurements, the sabotage table, and **API notes for later steps**. Then update the next step's start box if anything it relies on changed, and tick the step in [progress](progress.md).
