# ADR 0015: Familiar workflow, own identity

**Status:** accepted · 2026-12-13 · M2, planned in [Part 3](../design/part-3-plan.md)

## Context

Most engineering students learn drafting on AutoCAD, so their muscle memory is its workflow: typed aliases (`L`, `TR`, `O`), command-line prompts with `[options]` and `<defaults>`, F3/F8/F10 toggles, grips, layer and properties palettes, DXF. A browser editor that ignores those habits has to be learned from scratch; one that copies the other product's look infringes its trademarks and copyright and gives us no identity. [ADR 0008](0008-file-formats.md) already says the product is "its own editor … not a copy of another product's name, look or branding".

## Decision

```mermaid
flowchart LR
  subgraph SAME["match (workflow, not protected expression)"]
    direction TB
    A["command names + aliases"]
    B["prompt grammar<br/>[options] &lt;default&gt;"]
    C["function keys, mouse habits"]
    D["panel conventions<br/>(ribbon, palettes, status toggles)"]
    E["open formats: DXF, PDF"]
  end
  subgraph OWN["our own"]
    direction TB
    F["name, logo"]
    G["icons (open licence or drawn)"]
    H["colours, theme, typography"]
    I["help text, tutorials"]
  end
  SAME --> R["command registry (ADR 0005):<br/>one declaration → command line,<br/>ribbon, help, agent tools"]
  OWN --> R
```

1. **Match the workflow**: names, aliases, prompt grammar, keys and panel placement follow the conventions students already know (shared by most desktop CAD programs). Aliases are data in the registry and users can change them.
2. **Own the identity**: no other product's name, logo, icons, screenshots, colour scheme or help text. Never write "AutoCAD clone" in the UI or marketing; "familiar to AutoCAD users" may appear in docs as a factual comparison.
3. **Exchange through open formats**: DXF from M2, PDF from M3. DWG stays behind its own licensing ADR.

## Consequences

- The registry grows fields for aliases and prompts (Step 17); the ribbon and help are generated, so parity is a test, not a checklist.
- Eval tasks can be phrased the way teachers phrase exercises ("TRIM the overhangs"), which also suits the agent in M5.
- Where the familiar behaviour is unsafe or unclear (for example, silent changes to system variables saved in drawings), we keep our rule, per-user preferences outside the drawing ([Part 3](../design/part-3-plan.md#how-the-workspace-stays-thin)), and document the difference.
