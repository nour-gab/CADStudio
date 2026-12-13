# ADR 0015: A behavioural replica with its own identity

**Status:** accepted · 2026-12-13 · M2, planned in [Part 3](../design/part-3-plan.md)

## Context

Most engineering students learn drafting on AutoCAD. Their skill is its **behaviour**: typed aliases (`L`, `TR`, `O`), the prompt sequence with `[options]` and `<defaults>`, F3/F8/F10/F12, grips and Space to cycle grip modes, `Select objects:` and its options, system variables, the ribbon/palette/status-bar layout, DXF. The goal is a replica they cannot tell apart **in use**. Copying the other product's **brand assets** (name, logo, icon artwork, help text, splash screens) would infringe its trademarks and copyright, and is not what makes students productive. [ADR 0008](0008-file-formats.md) already says the product is "its own editor … not a copy of another product's name, look or branding".

## Decision

```mermaid
flowchart LR
  subgraph SAME["replicate exactly (behaviour)"]
    direction TB
    A["command names, aliases,<br/>option letters, defaults"]
    B["prompt sequence and wording<br/>of short functional prompts"]
    C["keys, mouse, grips,<br/>selection rules"]
    D["system variable names,<br/>values and effects"]
    E["panel placement:<br/>ribbon, palettes, status bar,<br/>command window, tabs"]
    F["geometry for the same input"]
    G["open formats: DXF, then PDF"]
  end
  subgraph OWN["our own (identity)"]
    direction TB
    H["name, logo, splash"]
    I["icon artwork, drawn by us<br/>to the same metaphors"]
    J["help pages and tutorials,<br/>written by us"]
    K["colour theme"]
  end
  SAME --> T["parity corpus:<br/>recorded sessions replayed in CI"]
  OWN --> R["review checklist"]
```

1. **Behaviour is replicated and measured.** Parity levels L1 commands, L2 prompts, L3 results, L4 interaction, L5 files, checked against a corpus of sessions we record on the reference program ([Part 3](../design/part-3-plan.md#how-we-know-it-is-a-replica-the-parity-corpus)). Where behaviour and our rules conflict (for example a setting that would silently change another person's drawing), we keep our rule and list the difference in the parity report.
2. **Identity is ours.** No other product's name, logo, icon artwork, screenshots, splash, help text or documentation text, in the app or the repo. Icons are drawn for the project (or come from an open-licence set) with the usual metaphors, so a ribbon reads the same at a glance. Docs may say "works like AutoCAD" as a factual comparison; the UI never uses the name.
3. **Exchange through open formats.** DXF from M2, PDF from M3. DWG stays behind its own licensing ADR.

## Consequences

- The command registry gains aliases, prompts and option letters (Step 17, [ADR 0016](0016-commands-as-input-scripts.md)); settings become system variables ([ADR 0017](0017-system-variables.md)).
- Parity is a number on a dashboard, so "is it a replica yet?" has an answer per command.
- The parity sessions double as agent eval tasks phrased the way teachers phrase exercises (M5).
- Every UI review includes the identity checklist in decision 2.
