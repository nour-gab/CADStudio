# ADR 0018: Catppuccin Mocha and Latte are our colour themes

**Status:** accepted · 2026-12-13 · first built in [Step 21](../21-workspace-shell.md) (shell, part 1)

## Context

[ADR 0015](0015-familiar-workflow-own-identity.md) keeps the colour theme ours, not the reference program's. Students work in long sessions in both bright rooms and at night, so the app needs a dark and a light theme that are easy on the eyes, have enough contrast and are clearly not someone else's product. The canvas and the chrome must change together, and a drawing must stay readable in both.

## Decision

```mermaid
flowchart LR
  V["COLORTHEME<br/>(user sysvar, 0 dark · 1 light)"] --> CSS["chrome: CSS variables<br/>:root[data-theme]"]
  V --> PAL["canvas: renderer Palette<br/>PALETTES.dark / .light"]
  OS["prefers-color-scheme"] -->|"first visit only"| V
  T["status-bar ☀/☾, View tab,<br/>SETVAR COLORTHEME"] --> V
```

1. **Dark is [Catppuccin Mocha](https://catppuccin.com/palette), light is Catppuccin Latte** (MIT palette). The same roles in both: `base` canvas and ribbon, `mantle` panels, `crust` title and status bars, `text` ink, `blue` selection and window box, `green` crossing box, `yellow` (Latte: its `yellow`) rubber band and snap marker, `mauve` brand.
2. **One switch, `COLORTHEME`**: a user-scope system variable, named as in the reference ([ADR 0017](0017-system-variables.md)). The chrome reads it through `data-theme`, the canvas through `sceneInput`, and nothing else keeps its own copy. On the first visit it follows the system setting.
3. **Colour 7 flips**, as in the reference: entities whose colour is white or black draw in the palette's `ink` (Mocha `text` or Latte `text`), so the default layer is visible on both canvases. Any other colour draws as stored. The file is never changed by the theme.
4. Icons are our own one-stroke SVGs used as CSS masks, so they take the text colour in both themes.

## Consequences

- Switching theme rebuilds the scene once (the palette is part of the scene cache key) and costs no work per frame.
- Light-on-light colours that a student picks (for example `#eff1f5`) can vanish on Latte. The reference has the same issue; a contrast-aware ink for near-background colours is a later option, not done.
- A high-contrast theme (Step 21 scope) is a third `Palette` and CSS block, with no change to the code.
