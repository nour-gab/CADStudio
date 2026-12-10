# ADR 0014: Renderers draw clipped primitives; the scene is reused by identity

**Status:** accepted · 2026-12-10 · implemented in [Step 13](../13-scene-and-renderer.md#how-this-step-was-built-in-the-repo)

## Context

Step 13 turns editor state into pixels: a `Scene` (plain data), `diffScene`, a `Renderer` port, an SVG adapter. Measuring the tutorial's version showed three problems that every later adapter (WebGL in M2, [ADR 0006](0006-webgl-renderer.md); PDF export) would inherit:

| Problem | Measured |
|---|---|
| Every frame rebuilds every `SceneEntity`, so a mouse move costs as much as an edit | **78 ms** per mouse move at 100k visible entities (build + diff) |
| Screen coordinates are not clipped; browsers and GPUs rasterize in float32 | a 50 m wall in mm at 1000 px/mm has its far end at 2.5e7 px: **1 px** jitter while panning |
| The SVG adapter `switch`es on `entity.type` | every new entity kind (arc in M2, text in M3) edits every adapter |

## Decision

```mermaid
flowchart LR
  subgraph SB["SceneBuilder (WHAT)"]
    direction TB
    K{"doc, selection,<br/>camera, registry<br/>same objects?"} -->|yes| R["same entities array"]
    K -->|no| B["cull · colour #rrggbb ·<br/>reuse SceneEntity per entity object<br/>(WeakMap)"]
  end
  SB --> P["SceneEntity.primitives<br/>(registry, world units)"]
  P --> SC["screen.ts (shared)<br/>world → screen · clip to screen + 8 px ·<br/>huge circle → visible arc (≤ 0.1 px)"]
  SC --> A1["SVG adapter"] & A2["WebGL adapter (M2)"]
```

1. **Adapters draw primitives.** A `SceneEntity` carries `primitives` from the registry (the curve kernel, [ADR 0004](0004-geometry-kernel.md)). No adapter looks at `entity.type`.
2. **Everything handed to a rasterizer is clipped in screen space**, by shared helpers (`screen.ts`): segments by Liang–Barsky (`clipSegmentToBox`, which crossing selection also uses), circles larger than 4096 px by the visible arc only, with chords at most 0.1 px from the true circle.
3. **The scene is reused by identity.** While the drawing, selection, camera and registry are the same objects, `entities` is the same array. Each `SceneEntity` is the same object while its entity, colour and highlight hold. `diffScene`, `SvgRenderer` and later the WebGL adapter skip unchanged work with `===`.
4. **The cache is invisible.** A `SceneBuilder` returns exactly what a fresh `buildScene` would, for any sequence of frames (property-tested). The scene depends on the state only, never on how the user got there, so agent observations rendered from it are reproducible.
5. **Colours are normalized** in the scene to `#rrggbb`. Anything else falls back to the layer's colour, then to white. Adapters still escape text as defence in depth.

## Consequences

| | |
|---|---|
| ✅ | A mouse move at 100k visible entities: 78 ms → **0.001 ms** for build + diff. An SVG mouse-move frame: 143 ms → **3.6 ms** |
| ✅ | No coordinate far off screen reaches a rasterizer, whatever the zoom (property-tested up to 1e5 px per unit) |
| ✅ | An entity kind built from existing primitives needs no renderer change. A new primitive (M2's arc) is one case in `screen.ts` |
| ⚠️ | Panning with all 100k entities on screen still rebuilds the list: about 69 ms, mostly the index's sorted search. That is the WebGL spike's problem in M2 (level of detail, a camera-only fast path), measured against ADR 0006's 60 fps target |
| ⚠️ | Huge circles are drawn as chords (at most 0.1 px off), not as native circles |
| ⏳ M2–M3 | Lineweights and linetypes (`style.lineweight` exists in the schema) are applied in screen space by the same helpers |
