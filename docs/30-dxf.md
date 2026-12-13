# Step 30: DXF in and out

**Phase D · size L · depends on 19, 28 · updates [ADR 0008](adr/0008-file-formats.md)**

> **In this repo: start state.** Steps 19 and 28 ticked. **What exists:** schema v2 with tables and `vars` (Step 19), sysvars with their DXF header codes declared (Step 17), the parity harness waiting for DXF comparison (Step 17).
>
> **Touches:** new `packages/dxf` (add to `LAYERS`: `dxf: doc-model, geometry`), `apps/web` (open, save as, drag-and-drop, import report), `parity/` (L3 and L5 switched on), a corpus folder `fixtures/dxf/` with a licence note per file.
>
> **Hands off:** `readDxf`, `writeDxf`; DXF-based expected results for the parity harness.
>
> **Checkpoint:** `pnpm check`; corpus round trip green.

## Why

DXF is how students hand in work, receive templates and move between lab computers. It is also the parity harness's L3/L5 currency: expected results are DXF files.

## Scope

| In | Out |
|---|---|
| new headless package `@cadweb/dxf`: `readDxf(text) → { drawing, report }`, `writeDxf(drawing, version) → text` | binary DXF (P2), DWG (licensing ADR) |
| versions: read R12 through 2018 ASCII; write R12, 2000, 2018 | |
| HEADER: units, limits, `LTSCALE`, angle settings, and every drawing-scope variable in ADR 0017's table that has a header code | |
| TABLES: LAYER, LTYPE (and STYLE/DIMSTYLE kept opaque until Part 4) | |
| ENTITIES: LINE, CIRCLE, ARC, ELLIPSE, LWPOLYLINE, POLYLINE (2D, read and convert), POINT, XLINE, RAY, SPLINE | |
| **unknown data preserved**: entities, tables, objects and extended data we do not model are kept as opaque group-code lists and written back unchanged | editing unknown entities |
| handles: ours mapped to DXF handles on write, DXF handles kept as metadata on read | |
| encoding: UTF-8 for 2007+, code page for older files (`$DWGCODEPAGE`) | |
| an import report: what was converted, what was kept opaque, what was dropped | |
| `OPEN`/`SAVEAS` with DXF in the file dialogs; drag-and-drop a `.dxf` on the window | |

## Design

```mermaid
flowchart LR
  TXT["DXF text"] --> TOK["tokenizer<br/>group code + value pairs,<br/>streaming"] --> SEC["section readers<br/>HEADER · TABLES · BLOCKS ·<br/>ENTITIES · OBJECTS"]
  SEC --> MAP["mappers<br/>DXF entity → v2 entity<br/>(one per type, completeness-tested)"]
  SEC --> OPQ["opaque store<br/>unknown group lists"]
  MAP & OPQ --> DOC["Drawing v2 + report"]
  DOC --> W["writer<br/>(version-specific)"]
  OPQ --> W
  W --> OUT["DXF text"]
```

- **Each entity type's DXF mapping lives in `@cadweb/dxf`, keyed by type** (not in the registry, so `doc-model` never knows a file format); a test fails when a type in the registry has no mapper, so adding an entity in Part 4 cannot forget its DXF.
- Arcs: DXF stores counter-clockwise start/end angles in degrees; the mapper converts to center/radius/start/sweep (18) and back, with tests at the 0°/360° seam.
- The reader is a **pure function over strings** (no file APIs), so it runs in Node tests, in the browser, and in a worker for big files.

## Work breakdown

| # | Task | Size |
|---|---|---|
| 1 | Collect the corpus: student files, exports from at least three CAD programs, edge files (R12, huge, odd encodings); licence-check each file | S |
| 2 | Tokenizer and section readers, streaming, error positions | M |
| 3 | Mappers for each entity and table; opaque store | L |
| 4 | Writer for R12, 2000, 2018 | M |
| 5 | Import report UI; open/save/drag-and-drop | S |
| 6 | Parity L3 switched on: expected.dxf comparison in the harness | S |

## Tests

| Kind | What |
|---|---|
| round trip | every corpus file: read → write → read gives the same model and the same opaque data |
| property | random v2 drawings: write → read gives back the drawing exactly (ids aside) |
| fuzz | mutated DXF never crashes the reader; errors carry a line number |
| interop | files we write open in at least three other CAD programs (manual checklist per release, recorded) |
| benchmark | read a 50 MB DXF ≤ 3 s in a worker |

**Break it on purpose:** drop unknown entities silently · write arcs clockwise · lose layer colour on R12 · decode an old file as UTF-8.

## Exit criteria

- [ ] Corpus round trip green; parity L3/L5 running.
- [ ] Gate D's interop checklist filled in.


## When the step is built

Add **"How this step was built in the repo"** above this section, as in Steps 13–15: what changed from this plan and why, the measurements, the sabotage table, and **API notes for later steps**. Then update the next step's start box if anything it relies on changed, and tick the step in [progress](progress.md).
