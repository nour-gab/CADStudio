# ADR 0004: Our own 2D geometry kernel

**Status:** accepted · 2026-12-05 · M2–M3 · relative tolerances already applied to segments in [Step 5½](../05b-hardening.md#2--tolerances-relative-to-scale) · curve primitives (segment, circle) and their intersections in [Step 10](../10-snapping.md#2--curve-primitives-the-kernels-first-piece-adr-0004)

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

## Consequences

- Small, headless, testable kernel. Spline work is approximate, visibly.
- Revisit if parametric constraints or exact spline booleans are needed.
