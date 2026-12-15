# Step 28: Inquiry, units and templates

**Phase C · size M · depends on 17, 19**

> **In this repo: start state.** Steps 17 and 19 ticked (can run any time after them). **What exists:** the prompt formatter from Step 17 prints decimals only; `units` in the drawing; `AUNITS`, `LUNITS`, `LUPREC`, `AUPREC`, `ANGBASE`, `ANGDIR` sysvars declared. Since Step 27: a typed angle is parsed in the runtime's `angle` case as degrees, and ROTATE and ARC apply ANGDIR themselves to angle answers without `at` (a typed number); `parseAngle` belongs in that runtime case, and then those two command-side sign flips go.
>
> **Touches:** `commands/src/units/` (formatter and parser), `commands` (inquiry scripts, `UNITS`, `LIMITS`), templates in `apps/web/public/templates/`, `parity/`.
>
> **Hands off:** `formatLength`, `parseLength`, `formatAngle`, `parseAngle` used by every prompt, palette and `LIST`.
>
> **Checkpoint:** `pnpm check`.

## Why

Engineering students check their work by measuring (`DIST`, `AREA`, `LIST`), and the disciplines write numbers differently: millimetres in mechanical, feet-and-inches in US architecture, bearings in civil. Getting a length's text exactly right is part of the replica.

## Scope

| In | Out |
|---|---|
| `DIST` (`DI`), `ID`, `LIST` (`LI`), `AREA` (`AA`: points, `Object`, `Add`, `Subtract`), `MEASUREGEOM` (`MEA`: Distance, Radius, Angle, Area, Volume excluded, quick mode) | `MASSPROP` (regions, Part 4) |
| `UNITS` dialog and `-UNITS`: length types decimal, engineering, architectural, fractional, scientific (`LUNITS`), precision (`LUPREC`); angle types decimal degrees, deg/min/sec, grads, radians, surveyor (`AUNITS`, `AUPREC`); `ANGBASE`, `ANGDIR`; insertion units (`INSUNITS`) | |
| input parsing of every format: `5'-3 1/2"`, `3'4`, `1.5e2`, `45d30'15"`, `N 45d30' E`, `1.2r`, `100g`, expressions `(2*3)+4` | the `CAL` calculator (P2) |
| `LIMITS` with `On`/`Off`; `ZOOM All` respects limits | |
| templates: start a drawing from "ISO metric" or "ANSI imperial" (units, layers, linetypes, variables); `.cadweb` files usable as templates | |
| `MEASUREMENT`, `LTSCALE` defaults per template | |

## Design

```mermaid
flowchart LR
  VAL["number (internal: drawing units, radians)"] --> FMT["format(value, LUNITS, LUPREC)<br/>formatAngle(value, AUNITS, AUPREC, ANGBASE, ANGDIR)"]
  TXT["typed text"] --> PARSE["parse(text, LUNITS)<br/>parseAngle(text, AUNITS)"]
  PARSE --> VAL
  FMT --> OUT["prompts, palettes, LIST, dynamic input"]
```

- **One formatter and one parser** for every number the UI prints or reads. Prompts in Step 17 already use them; this step fills in the formats.
- Architectural and fractional formats use exact rational rounding to 1/2^n (the precision), never floating `toFixed`.
- Angles are stored as radians counter-clockwise from east; `ANGBASE`/`ANGDIR` change only input and display, like the reference.

## Work breakdown

| # | Task | Size |
|---|---|---|
| 1 | Formatter and parser for all length and angle types | M |
| 2 | Inquiry commands with their transcript output | M |
| 3 | `UNITS`, `-UNITS`, `LIMITS` | S |
| 4 | Templates and the "new drawing" choice | S |

## Tests

| Kind | What |
|---|---|
| property | `parse(format(x))` equals `x` rounded to the precision, for every format and precision |
| unit | named cases from each discipline (`10'-0 3/16"`, `S 12d30' W`) |
| differential | `AREA` of random polygons against the shoelace formula; with arcs, against sampling |
| parity L2 | `LIST` and `DIST` transcripts byte-for-byte after whitespace normalization |

**Break it on purpose:** architectural rounding through floats · surveyor bearings with the quadrant swapped · `ANGDIR` applied to stored values.

## Exit criteria

- [ ] All unit formats round-trip; inquiry transcripts match.
- [ ] Templates for metric and imperial.


## When the step is built

Add **"How this step was built in the repo"** above this section, as in Steps 13–15: what changed from this plan and why, the measurements, the sabotage table, and **API notes for later steps**. Then update the next step's start box if anything it relies on changed, and tick the step in [progress](progress.md).
