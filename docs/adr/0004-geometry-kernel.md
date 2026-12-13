# ADR 0004: Our own 2D geometry kernel

**Status:** accepted · 2026-12-05 · M2–M3 · relative tolerances already applied to segments in [Step 5½](../05b-hardening.md#2--tolerances-relative-to-scale) · curve primitives (segment, circle) and their intersections in [Step 10](../10-snapping.md#2--curve-primitives-the-kernels-first-piece-adr-0004) · arcs, ellipses, every pair, offset, fillet and chamfer in [Step 18](../18-geometry-kernel-v2.md#how-this-step-was-built-in-the-repo) (2026-12-13)

## Context

Trim, extend, offset, fillet, chamfer and hatch need robust intersections and offsets. This is the project's largest technical risk. Full kernels (OpenCascade and similar) are 3D, heavy in WASM, and far bigger than needed.

## Decision

```mermaid
flowchart LR
  subgraph exact["Exact"]
    line[line] & arc["arc / bulge"] & circle[circle]
  end
  subgraph refined["Exact or refined numerically"]
    ellipse[ellipse]
  end
  subgraph approx["Approximated (stated tolerance)"]
    spline[spline] -->|adaptive flattening| arcs[arcs + segments]
  end
  exact & refined & approx --> ops2["intersect · offset · closest point · split"]
  regions["hatch boundaries,<br/>region booleans"] --> lib["Clipper2 or similar<br/>behind an interface"]
```

- Tolerances are always explicit parameters.
- Every algorithm gets a differential test against brute force or sampling, plus properties such as "offset by d then −d returns the original" and "intersection points lie on both curves".

### As built in Step 18

```mermaid
flowchart LR
  P["Primitive (data union)<br/>segment · circle · arc · ellipse"] --> K["curve.ts: pointAt · tangentAt · paramOf ·<br/>curveLength · bboxOf · split · reverse ·<br/>withStart/withEnd · fromBulge/bulgeOf · sideOf"]
  P --> I["intersect(a, b, {extendA, extendB}) → Hit[]<br/>cross · touch · overlap"]
  I --> X1["exact: line/line, line/round,<br/>round/round, line/ellipse (affine map)"]
  I --> X2["numeric: round/ellipse, ellipse/ellipse<br/>(samples → Newton, 1e-7 for tangency)"]
  P --> O["offset · offsetChain (sharp joins, eaten pieces dropped)"]
  P --> F["filletSolve · chamferSolve<br/>(reference's failure reasons)"]
  T["TOL (relative) · orient2d (exact sign)"] --> I & O & F
```

- One parameter t in [0, 1] for every kind; an extension reports t outside it (segments) or above 1 (arcs, counted forward from the start).
- Splines are not in yet: the numeric path is written for any parametric pair, so a spline needs only its per-kind functions (Step 25 if `SPLINE` is in scope).

## Consequences

- Small, headless, testable kernel. Spline work is approximate, visibly.
- Revisit if parametric constraints or exact spline booleans are needed.
