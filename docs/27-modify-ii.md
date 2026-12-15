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

- [x] Every command in the table; P2 if time allows.
- [x] Clipboard round trip between tabs and to plain text.


## How this step was built in the repo

Built in parts, as Steps 25 and 26. **Part 1:** `COPY`, `ROTATE`, `SCALE`, `MIRROR` (task 1; `MOVE` already had its options). **Part 2:** `STRETCH`, `ARRAY` (tasks 2 and 3). **Part 3:** `BREAK`, `BREAKATPOINT`, `JOIN`, `EXPLODE`, `PEDIT` (task 4). **Part 4:** `LENGTHEN`, `ALIGN`, `DIVIDE`, `MEASURE`, `OVERKILL` (task 5). **Part 5:** the clipboard (task 6).

```mermaid
flowchart LR
  OBJ["objects(ctx)<br/>Select objects: or the noun-verb set"] --> S["commands/transform.ts<br/>COPY · ROTATE · SCALE · MIRROR"]
  S -->|"preview: dry run of the same command"| G["ghost"]
  S --> E["engine: copy {count} · rotate · scale · mirror {copy}"]
  E --> END["command ends → runtime clears the selection<br/>(GRIP and QSELECT keep theirs)"]
```

**Part 1: what changed from the plan, and why**

| Plan | Built | Why |
|---|---|---|
| COPY `Array` | the engine's `copy` takes `count`: n copies, each one step of from→to further, in one command | one Undo inside COPY, one U after; the first copy still lands exactly on `to` |
| ROTATE `Reference` | the reference angle is typed or taken from the base point to a click; the new angle is typed, clicked or `Points` | as the reference after the leftovers pass below: a point given for the reference angle starts a two-point pick, and a typed angle follows ANGDIR |
| SCALE `Reference` | a reference length typed or measured between two clicks (the distance answer's `at`), the new length typed, clicked or `Points` | as the reference |
| `COPYMODE` | user variable, `mOde` sets it | as the reference |

**Found while building:**
- **Objects stayed selected after a command.** After MOVE (and now COPY) through `Select objects:`, the objects stayed selected with grips, and the next command skipped `Select objects:`. The editor host never implemented `select`, so QSELECT's result never reached the editor's selection either. The runtime now clears the selection when a command that took it ends (on Esc too). A command that sets a selection (QSELECT, SELECTSIMILAR) or edits by grips (GRIP) keeps its selection.
- **MIRROR across a very long line threw:** `reflection` squared the direction, which overflows to Infinity for a line 1e308 long (and underflows to 0 for one 1e-170 long). It now uses `Math.hypot`. The engine's `mirror` also refuses a line whose length itself overflows. Found by the command fuzz, pinned as a fixed example.

**Tests (Part 1):**
- **runtime:** COPY (several copies, Undo, Array, Fit, COPYMODE Single), ROTATE (angle, Copy, Reference), SCALE (factor, Copy, Reference typed and picked), MIRROR (keep, erase).
- **property:** ROTATE by a then −a, and SCALE by f then 1/f, restore a random line.
- **editor:** nothing stays selected after MOVE and COPY; SELECTSIMILAR keeps its result.
- **kernel:** a reflection stays conformal and finite for very long and very short lines.
- **fuzz:** the four commands in the command contract fuzz.
- **evals:** `mechanical/hole-row-copy`, `mechanical/bracket-mirror` (held out), `mechanical/plate-scale`, `mechanical/arm-rotate`.
- **parity:** `copy-rotate-scale-mirror` (provisional).
- **browser:** COPY from the ribbon with clicks (ghost while hovering, 3 entities), no console errors.

| Sabotage | Caught by |
|---|---|
| SCALE Reference divides the wrong way | the SCALE runtime session |
| COPY Array makes one copy too many | the COPY runtime session, the command fuzz |
| one hole too few; MIRROR erasing the source; SCALE about the centre; ROTATE the wrong way | the eval checkers (sabotage tests) |

**API notes for later steps:** `copyEntities` takes `count` (default 1); `AngleRequest.defaultText`; the runtime frame's `consumed` flag clears the host selection when a command ends, and a `select` effect after it keeps the new selection; the editor host implements `select`. `COPY`, `ROTATE`, `SCALE`, `MIRROR` live in `commands/transform.ts` and reuse `objects` and `MAX_PREVIEW_ENTITIES` from `modify.ts`.

**Part 2: STRETCH and ARRAY**

```mermaid
flowchart LR
  SEL["Select objects:<br/>C, CP, or a right-to-left drag"] -->|"answer: ids + areas"| ST["STRETCH"]
  ST -->|"in an area"| RS["registry.stretch(e, inside, move)<br/>line ends · polyline vertices<br/>arc ends, height kept · centres"]
  ST -->|"picked alone"| MV["moved whole"]
  RS --> E1["engine entity.stretch: one commit"]
  MV --> E1
  AR["ARRAY · ARRAYRECT · ARRAYPOLAR · ARRAYPATH"] -->|"items: to + angle"| E2["engine array: one commit"]
  E2 --> TS["applyOps on a transient store<br/>(ADR 0019 amendment)"]
```

| Plan | Built | Why |
|---|---|---|
| vertex-in-window rule per type, in the registry | `EntityKind.stretch(e, inside, move)`: line ends; polyline vertices (bulges kept); an arc's ends keeping its height over the chord; circles, ellipses, points, XLINE/RAY move when their centre or base is inside | the reference's rules; `shortcut:` an elliptical arc moves whole by its centre |
| the crossing window | the selection answer carries `areas`, every crossing window and polygon used (typed `C`, `CP`, a right-to-left box, or a dragged crossing box or lasso, which the editor reports with `noteCrossing`) | objects picked one by one, outside every area, move whole, as in the reference |
| noun-verb STRETCH | the preselection is cleared and `Select objects:` asked | `shortcut:` the editor does not keep the window a preselection was made with |
| `ARRAY` rectangular, polar, path | one prompt per type, "Select grip to edit array" with a subset of the reference's options, the whole array previewed; Enter commits all copies in one engine `array` command (items: where the base point lands and the turn) | not associative (`ARRAYCLASSIC`; associative arrays are blocks, Part 4); `shortcut:` no array grips, the options are typed |
| polar | Items, Angle between, Fill angle, ROTate items | `shortcut:` the items' reference point is the selection's centre, not the last object's base point |
| path | Method (Divide/Measure), Items, Align items; the originals stand at the path's start | as the reference's default base point |
| 100 × 100 at 100k ≤ 150 ms | 360 ms at first: each create copied a ≈400-entry store bucket. `applyOps` now works on a transient store (each bucket copied once per commit): ≈22 ms | [ADR 0019 amendment](adr/0019-entity-store.md#amendment-step-27-transient-batches); `COPY` Array gains the same |

**Tests (Part 2):**
- **registry property:** STRETCH with every point inside equals a MOVE, with none inside changes nothing, for every entity type.
- **runtime:** STRETCH (a crossing window, a line through it untouched, a picked object moved whole, `CP`, Displacement, an arc's height kept); ARRAY (defaults, COUnt, Spacing, COLumns Total, one Undo; polar turned and not over a fill angle; path Divide with Align).
- **editor:** a crossing window dragged at `Select objects:` is the window STRETCH stretches in.
- **store:** a transient batch changes only itself; the frozen store is immutable again.
- **budget:** `ARRAY` of 100 × 100 at 100k entities, one commit, best of 3 under 150 ms.
- **fuzz:** STRETCH and the four ARRAY commands in the command contract fuzz.
- **evals:** `mechanical/plate-stretch`, `mechanical/hole-grid`, `mechanical/flange-bolts` (held out), `mechanical/slot-row`, `architecture/fence-posts`.
- **parity:** `stretch-array` (provisional).

| Sabotage | Caught by |
|---|---|
| STRETCH moves an entity fully inside the window by the wrong rule (a crossing entity left alone) | the registry property, the STRETCH runtime session |
| the polar array's base point fixed when the command starts (found while building: ROTate items No put the copies off) | the polar runtime session |
| a window round the whole plate; an array a step short, one hole short, posts every 20 | the eval checkers (sabotage tests) |

**API notes (Part 2):** `EntityKind.stretch` / `registry.stretch`; engine `entity.stretch` (`stretch`, `move`, `areas`, `from`, `to`) and `array` (`ids`, `base`, `items: {to, angle}[]`); the selection answer's `areas`; `Runtime.noteCrossing(pts)`; `SelectAction.crossing`; `insidePolygon` and `boxPolygon` in `geometry`; `walker(curve)` in `modify/curves.ts` (length, point and direction at a distance: DIVIDE and MEASURE reuse it); `EntityStore.transient()` / `persistent()`.

**Part 3: BREAK, JOIN, EXPLODE, PEDIT**

```mermaid
flowchart LR
  BR["BREAK · BREAKATPOINT"] -->|"two parameters on the curve"| KS["curves.ts keptSpans + shapesOf<br/>(TRIM's model)"]
  J["JOIN"] --> M["merge collinear lines<br/>and arcs on one circle (gaps allowed)"]
  M --> CH["modify/join.ts chains:<br/>pieces end to end, the source keeps its id"]
  PJ["PEDIT Join"] --> CH
  X["EXPLODE"] -->|"primitives → lines and arcs"| R["engine entity.replace: one commit"]
  KS --> R
  CH --> R
  PE["PEDIT Close · Width · Fit · Spline · Decurve · Reverse · Edit vertex"] -->|"modify/pline-edit.ts"| U["engine entity.update: one commit each"]
```

| Plan | Built | Why |
|---|---|---|
| BREAK first point, `F`, two points, at a point | the pick is the first point; `First point`; `@` or the same point breaks at that point; `BREAKATPOINT`; a closed curve loses the part from the first point forward (a circle: counter-clockwise), and refuses one point ("Arc cannot be full 360 degrees.") | as the reference; the kept pieces keep the source's id and properties |
| JOIN lines, arcs, mixed | collinear lines become one line and arcs on one circle one arc (or a circle), gaps allowed; then pieces whose ends meet (within 1e-9 of their size) chain into a polyline, closed when its ends meet; `cLose` for a lone arc | the reference's rules; a gap between pieces that are not collinear is not bridged |
| EXPLODE | polylines into lines and arcs; a wide one says its width is lost | `shortcut:` only polylines until blocks, dimensions and hatches exist (Part 4) |
| PEDIT | `Open`/`Close`, `Join`, `Width`, `Edit vertex` (Next, Previous, Insert, Move, Width), `Fit` (two tangent arcs per segment), `Spline curve` (SPLINETYPE 5/6, SPLINESEGS pieces per frame segment), `Decurve`, `Reverse`, `Undo`, `Multiple` with a fuzz distance; a picked line or arc is turned into a polyline (PEDITACCEPT) | `shortcut:` no `Ltype gen`; Edit vertex names the current vertex in its prompt instead of drawing an X; Decurve keeps the vertices Fit or Spline added (no spline frame is stored); Multiple Join bridges a gap with a straight piece (`Add`) |

**Found while building:** a piece that attaches before the source's start became the chain's first piece, so PEDIT Join reported "0 segments added" and JOIN gave the joined object another piece's id and properties. Chains now remember the piece they grew from (`seed`); a regression test pins it. The parity transcript showed it first.

**Tests (Part 3):**
- **runtime:** BREAK (two points, First point, `@`, a circle counter-clockwise, at a point, a full circle refused); JOIN (collinear with a gap, mixed into a polyline, `cLose`, no bridging of a gap); EXPLODE (a wide polyline, not explodable); PEDIT (convert, Join, Close, Width, Reverse, Undo; Fit through every vertex; Spline from end to end; Decurve; Edit vertex; Multiple with a fuzz distance); the source keeps its id.
- **property:** JOIN then EXPLODE gives back the same pieces (lines no two on one infinite line).
- **fuzz:** the five commands in the command contract fuzz.
- **evals:** `architecture/door-opening`, `mechanical/shaft-split`, `mechanical/outline-join`, `mechanical/plate-explode` (held out), `mechanical/profile-close`.
- **parity:** `break-join-explode-pedit` (provisional).

| Sabotage | Caught by |
|---|---|
| JOIN accepts a gap between pieces that are not collinear | the "does not bridge a gap" runtime test |
| the joined object keeps a piece's id instead of the source's | the "JOIN keeps the source" regression test |
| BREAK the wrong span; JOIN only two lines; EXPLODE nothing; PEDIT Width instead of Close | the eval checkers (sabotage tests) |

**API notes (Part 3):** `modify/join.ts` (`pieceOf`, `chains(pieces, tol, fuzz)` with `seed` and `count`, `chainShape`, `mergeLines`, `mergeArcs`, `join`); `modify/pline-edit.ts` (`reversed`, `fitted`, `splined`, `decurved`, `withWidth`: fields to patch, null removes); variables `SPLINESEGS`, `SPLINETYPE`, `PEDITACCEPT`.

**Part 4: LENGTHEN, ALIGN, DIVIDE, MEASURE, OVERKILL**

```mermaid
flowchart LR
  LEN["LENGTHEN<br/>DElta · Percent · Total · DYnamic"] -->|"the end nearer the pick:<br/>line · arc · polyline end piece"| UPD["engine entity.update"]
  AL["ALIGN<br/>1 or 2 pairs, scale"] --> ALG["engine align<br/>(turn and scale about from, move onto to)"]
  DIV["DIVIDE · MEASURE"] -->|"walker(curve): point at a length"| PTS["engine points.create<br/>(one commit)"]
  OK["OVERKILL"] -->|"modify/overkill.ts"| REP["engine entity.replace<br/>(merged lines; duplicates deleted)"]
```

| Plan | Built | Why |
|---|---|---|
| LENGTHEN `DElta`, `Percent`, `Total`, `DYnamic` | a pick measures ("Current length", an arc's included angle); each mode changes the end nearer the pick of a line, an arc (also by an `Angle`) or an open polyline's end piece (straight or bent); `Undo` | as the reference; `shortcut:` elliptical arcs are not lengthened |
| ALIGN 1 or 2 pairs, scale | one pair moves, two turn the source line onto the destination line and scale when asked, as one engine `align` command | `shortcut:` a third pair (3D) is ignored with a message |
| DIVIDE, MEASURE | POINT objects (one `points.create` commit); DIVIDE: k − 1 points on an open curve, k from the start on a closed one; MEASURE: from the end nearer the pick, none on the far end | `shortcut:` no `Block` option until blocks exist (Part 4) |
| OVERKILL (P2) | the `-OVERKILL` command line: `tolerance`, `parTial overlap`, `Endtoend`; exact duplicates with the same properties deleted (the first in draw order kept), overlapping or end-to-end collinear lines combined | `shortcut:` no Ignore, Plines or Associativity; only lines are combined; lines are compared pairwise (fine for student drawings) |

**Tests (Part 4):**
- **runtime:** LENGTHEN (measure, DElta at either end, Undo, Total, Percent, an arc by an Angle, a polyline's end piece, DYnamic); ALIGN (one pair, two pairs scaled); DIVIDE (a line, a circle); MEASURE (from the end nearer the pick); OVERKILL (a duplicate circle, overlapping and end-to-end lines into one, Endtoend off).
- **fuzz:** the five commands in the command contract fuzz.
- **evals:** `mechanical/shaft-lengthen`, `mechanical/plate-align`, `architecture/beam-divide`, `architecture/joist-marks` (held out), `mechanical/edge-cleanup`.
- **parity:** `lengthen-align-divide-overkill` (provisional). Writing it showed LENGTHEN's change prompt should always offer `[Undo]` and never show `<exit>`, as the reference.

| Sabotage | Caught by |
|---|---|
| LENGTHEN the end away from the pick; ALIGN scaled; DIVIDE in 4; MEASURE from the far end; OVERKILL without combining | the eval checkers (sabotage tests) |

**API notes (Part 4):** engine `align` (`ids`, `from`, `to`, `angle`, `factor`) and `points.create` (`pts`, `layerId`); `commands/lengthen.ts` (`lengthened(ctx, e, atStart, d)`); `modify/overkill.ts` (`overkill(entities, {tol, partial, endToEnd})`).

**Part 5: the clipboard**

```mermaid
flowchart LR
  CC["COPYCLIP · CUTCLIP · COPYBASE"] -->|"clipOf + writeClip"| TXT["text/plain<br/>999 comment: canonical JSON<br/>ENTITIES section: DXF"]
  TXT -->|"copy event (Ctrl+C) or<br/>navigator.clipboard"| SYS["system clipboard"]
  SYS -->|"paste event (Ctrl+V)"| RC["readClip<br/>(Zod; null for other text)"]
  RC --> PC["PASTECLIP: insertion point<br/>PASTEORIG: the base, another drawing only"]
  PC --> ENG["engine paste<br/>(new ids, layers by name, linetypes)"]
```

| Plan | Built | Why |
|---|---|---|
| text/plain DXF fragment plus a custom web format with canonical JSON | one text: a DXF group 999 comment holds `cadweb-clipboard` and the canonical JSON, then an `ENTITIES` section | a custom MIME format is not readable across tabs in every browser; DXF readers skip 999 comments, so the same text pastes into a text editor or another CAD program |
| system clipboard through the Clipboard API | the browser's `copy`, `cut` and `paste` events: written and read synchronously through their `DataTransfer`; `navigator.clipboard.writeText` only when the command was typed | the events need no permission prompt; a typed COPYCLIP still pastes in the same tab |
| PASTECLIP picks the insertion point | the COPYCLIP base is the lower-left of the objects' extents, COPYBASE asks for it; a preview follows the cursor | as the reference |
| PASTEORIG | the original coordinates; refused in the drawing the objects came from | as the reference (it would land on the originals) |
| layers | matched by name, ignoring case; a missing one is created with the source's colour and linetype, a missing linetype is loaded | as the reference; `shortcut:` a same-named layer's properties win, no "duplicate definitions" report |

**Tests (Part 5):**
- **unit:** `writeClip`/`readClip` round trip; foreign text, other JSON and a bad version are refused.
- **runtime:** COPYCLIP then PASTECLIP into another drawing (new ids, the layer created, at the insertion point); CUTCLIP, COPYBASE, PASTEORIG refused at home and pasted in another drawing.
- **property:** copy-paste between two engines gives the same geometry up to the translation, and every id is new.
- **fuzz:** the five commands in the command contract fuzz.
- **evals:** `mechanical/hole-paste`, `mechanical/hole-cut`, `architecture/sill-copybase`, `mechanical/hole-transfer` (held out). Tasks gain an optional `source` script that runs first in another drawing sharing the clipboard.
- **parity:** `clipboard` (provisional).
- **e2e:** a line selected in one browser context, the copy event, the paste event in another context, a click: the line is pasted. `shortcut:` the clipboard events are dispatched by the test; whether Ctrl+C raises them is the browser's job and is checked by hand.

| Sabotage | Caught by |
|---|---|
| pasted entities keep the source ids | the copy-paste property ("every id is new") |
| PASTECLIP at the centre instead of the base; CUTCLIP pasted back in place; COPYCLIP instead of COPYBASE; PASTECLIP instead of PASTEORIG | the eval checkers (sabotage tests) |

**API notes (Part 5):** `@cadweb/doc-model` `ClipSchema`, `clipOf(doc, ids, base)`, `writeClip(clip)`, `readClip(text)`; engine `paste` (`clip`, `to`); runtime effect `{kind: "clipboard", text}`, `ScriptContext.clipboard()`, `RuntimeHost.clipboard` (`write`, `read`); `headlessRuntime(engine, {clipboard})`; `EditorOptions.clipboard`; Step 30's DXF writer can start from `dxfEntity`.

**Leftovers from Steps 26 and 27, closed**

| Was | Now | Test |
|---|---|---|
| ROTATE: a typed angle ignored ANGDIR; a clicked reference angle was measured from the base point | an angle answer given by a point carries `at` (as a distance's does), so typed numbers follow ANGDIR and points do not; a point at the reference angle starts a two-point pick; ARC's included angle follows the same rule | "a typed angle follows ANGDIR…" runtime test |
| FILLET, CHAMFER: two picks one segment apart refused; the Polyline option skipped vertices next to an arc | `cutVertex(…, gap)`: the segment between is replaced when the two lines close in on each other; the Polyline option re-fillets an earlier fillet arc at the new radius | "replaces the segment between two picks one apart…" |
| FILLET of a polyline with another object refused | with TRIMMODE 1 a polyline's end segment and a line or arc join into the polyline (the polyline's id and direction kept); with TRIMMODE 0 the arc is added | "a polyline's end segment and a line…" |
| the CLI's `rotate`, `mirror`, `copy` shorthand | removed: it shadowed the real ROTATE, MIRROR and COPY (the shorthand matched any case) | the CLI tests use `#1 RO`, `#1 CO`, `#2 MI` |

Still open, on purpose: TRIMMODE 0 for a polyline's own vertices (the reference's behaviour needs a recorded transcript), a freehand fence drawn by dragging (waits on the WebGL cursor work), the ellipse offset as a spline (needs the SPLINE entity).

## When the step is built

Add **"How this step was built in the repo"** above this section, as in Steps 13–15: what changed from this plan and why, the measurements, the sabotage table, and **API notes for later steps**. Then update the next step's start box if anything it relies on changed, and tick the step in [progress](progress.md).
