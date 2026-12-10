# ADR 0006: WebGL renderer, relative to a local origin

**Status:** accepted · 2026-12-05 · M2

## Context

The SVG renderer rebuilds everything per change: ideal for tests, too slow for 100k+ entities. Civil drawings use survey coordinates in the millions, and GPUs use 32-bit floats, so far-away geometry jitters.

## Decision

```mermaid
flowchart LR
  doc["Document<br/>float64<br/>x = 2 541 807.125"] --> sub["− local origin<br/>near the camera<br/>(float64)"] --> gpu["GPU<br/>float32<br/>x = 7.125 ✔"]
  port[Renderer port] --> svg[SVG adapter<br/>tests, export]
  port --> gl[WebGL adapter<br/>updates only what<br/>diffScene changed]
```

- Text with signed-distance-field fonts; linetypes and weights in screen space.
- Library (Pixi or similar) vs raw WebGL2: decided by a spike, 200k mixed entities, pan and zoom at 60 fps.

## Consequences

Editor and scene code don't change. The WebGL adapter needs its own browser test. It draws through the shared screen helpers and skips unchanged entities with `===` ([ADR 0014](0014-scene-identity-and-screen-clipping.md)); the spike must beat 69 ms for a 100k-entity pan, the current cost of rebuilding the scene's entity list.
