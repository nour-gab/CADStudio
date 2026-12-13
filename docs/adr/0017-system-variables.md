# ADR 0017: Settings are system variables with a scope

**Status:** proposed · 2026-12-13 · decided in [Step 17](../design/part-3/17-command-runtime.md)

## Context

Desktop CAD keeps every setting as a named **system variable**: `OSMODE` (running snaps, a bit field), `ORTHOMODE`, `POLARANG`, `FILLETRAD`, `OFFSETDIST`, `CLAYER`, `LTSCALE`, `LUNITS`, `LUPREC`, `PICKFIRST`… Students and teachers set them by name (`FILLETRAD` ↵ `5`), scripts set them, DXF files carry many of them in the header, and commands remember their last value through them (`OFFSET` offers `<10.0000>` because `OFFSETDIST` is 10). Part 2 has a handful of ad-hoc settings in the editor.

## Decision

```mermaid
flowchart LR
  T["sysvar table (data)<br/>name · type · default · range ·<br/>scope · DXF header code"] --> D["drawing scope<br/>stored in the drawing,<br/>changed by an op (undoable)"]
  T --> U["user scope<br/>preferences port<br/>(localStorage in the app)"]
  T --> S["session scope<br/>memory only"]
  D & U & S --> API["get / set by name<br/>SETVAR · commands · scripts ·<br/>status bar · agent"]
  D --> DXF["DXF header in and out"]
```

1. One table in `@cadweb/commands` declares every variable: name, Zod type (so `NumSchema` applies), default, valid range, scope, and DXF header code if any.
2. **Drawing** variables (units, `LTSCALE`, `LIMMIN`/`LIMMAX`, `PDMODE`, `CLAYER`…) live in the drawing and change through an engine op, so they are undoable and logged. **User** variables (`OSMODE`, `PICKFIRST`, `GRIPS`, `DYNMODE`…) live behind a preferences port. **Session** variables are memory only.
3. A variable's scope follows the reference program where students would notice a difference; where we deviate, the parity report lists it. Opening another person's drawing never changes user-scope settings.
4. Commands read their remembered values from variables (`OFFSETDIST`, `FILLETRAD`, `CHAMFERA`), and write them back through the same API.

## Consequences

- `SETVAR`, typing a variable's name at the command line, the status-bar toggles and the agent use one API; there are no hidden settings.
- The drawing schema gains a `vars` record (Step 19); DXF maps it to the header (Step 30).
- Bit-field variables (`OSMODE`) get typed helpers so code never manipulates bits by hand outside the table.
