# Step 29: WebGL renderer, linetypes and lineweights

**Phase D · size L · depends on 19, 24 · updates [ADR 0006](adr/0006-webgl-renderer.md), keeps [ADR 0014](adr/0014-scene-identity-and-screen-clipping.md)**

> **In this repo: start state.** Steps 19 and 24 ticked. **What exists:** the `Renderer` port, `SceneBuilder` (identity reuse), `diffScene`, `screen.ts` clipping, the SVG adapter (ADR 0014); the Step 13 benchmark (pan 69 ms at 100k with SVG).
>
> **Touches:** new `packages/renderer/src/webgl/` (adapter, shaders, buffers), `apps/web` (adapter choice, fallback), e2e golden images (Chrome only: headless Firefox WebGL support to be checked).
>
> **Hands off:** the default renderer for the app; linetype and lineweight display.
>
> **Checkpoint:** `pnpm check`, `pnpm e2e`, the 200k benchmark.

## Why

Civil and architecture drawings reach 100k–500k entities; the SVG adapter pans at ≈69 ms per rebuild at 100k (Step 13). The replica must also *look* like a CAD drawing: dashed CENTER and HIDDEN linetypes scaled by `LTSCALE`, lineweights shown with LWT, highlighted selection, crisp grips and snap markers.

## Scope

| In | Out |
|---|---|
| WebGL2 adapter behind the existing `Renderer` port; SVG stays for tests, exports and as the fallback | WebGPU (later, same port) |
| GPU buffers per entity batch; updates from `diffScene` only (no full rebuild on pan/zoom) | |
| local origin per batch, float32-safe ([ADR 0006](adr/0006-webgl-renderer.md)); clipping rules of ADR 0014 | |
| linetypes: dash patterns from the `.lin` tables, scaled by `LTSCALE × CELTSCALE × entity ltscale`, continuous across polyline vertices (`PLINEGEN`) | complex linetypes with text/shapes (P2) |
| lineweights: on/off (`LWDISPLAY`), display scale, minimum 1 px | |
| highlight (dashed or glow for selection, `SELECTIONPREVIEW`), grips, snap markers, tracking lines in an overlay pass | |
| background and colour 7 rules for dark and light themes | |
| entity-level picking stays on the CPU (spatial index); no GPU picking | |

## Design

```mermaid
flowchart LR
  SB["SceneBuilder (13)<br/>primitives per entity"] --> D["diffScene"]
  D --> UP["buffer updater<br/>add · change · remove ranges"]
  UP --> VB["vertex buffers<br/>per batch (layer × style)"]
  CAM["camera (view)"] --> UNI["uniforms<br/>origin-relative matrix"]
  VB & UNI --> GL["WebGL2 draw<br/>lines as quads for width,<br/>dash in fragment shader"]
  OV["overlay: grips, markers,<br/>tracking, rubber band"] --> GL
```

- **Lines are drawn as screen-space quads** (two triangles per segment) so lineweights and dash patterns are exact in pixels; arcs are tessellated with the ADR 0014 sagitta rule, re-tessellated only when zoom crosses a factor of 2.
- **Dash phase** is carried as a per-vertex distance along the curve, so a dashed polyline continues its pattern across vertices.
- Pan and zoom change uniforms only; **no geometry rebuild** unless tessellation level changes.

## Work breakdown

| # | Task | Size |
|---|---|---|
| 1 | Spike: 200k mixed entities, pan/zoom at 60 fps on a school-class laptop GPU; decide batching | M |
| 2 | Adapter: buffers, diff updates, camera uniforms, local origins | L |
| 3 | Line quads, lineweights, dash shader, `.lin` patterns | M |
| 4 | Overlay pass; highlight; colour rules | S |
| 5 | Golden-image tests vs the SVG adapter | S |

## Tests

| Kind | What |
|---|---|
| golden | pixel comparison against the SVG adapter on 30 golden scenes (tolerance for antialiasing) in headless Chrome |
| property | after any sequence of diffs, the buffers equal a full rebuild (CPU-side check of buffer contents) |
| benchmark | 200k entities: pan/zoom frame ≤ 16 ms; one entity change ≤ 2 ms |
| e2e | linetype CENTER on a line looks dashed at two zoom levels; LWT toggles widths |

**Break it on purpose:** rebuild everything on pan · dash phase restarting at each vertex · float32 positions without local origin (jitter at 1000 px/mm).

## Exit criteria

- [ ] WebGL is the default in the app with SVG fallback; budgets met.
- [ ] Linetypes and lineweights match the parity screenshots (visual review, not pixel parity with the reference).


## When the step is built

Add **"How this step was built in the repo"** above this section, as in Steps 13–15: what changed from this plan and why, the measurements, the sabotage table, and **API notes for later steps**. Then update the next step's start box if anything it relies on changed, and tick the step in [progress](progress.md).
