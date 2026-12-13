# Step 18: Geometry kernel v2

**Phase A · size L · depends on Part 1 geometry · updates [ADR 0004](../../adr/0004-geometry-kernel.md)**

## Why

Every P0 modify command (`TRIM`, `EXTEND`, `OFFSET`, `FILLET`, `CHAMFER`, `BREAK`) is geometry: intersections between any two curve types, parameters along a curve, splitting, offsetting. Doing this per command produces 30 slightly different intersection routines. One kernel, tested to the bone, makes Steps 25–27 mostly prompt plumbing.

## Scope

| In | Out |
|---|---|
| primitives: segment, circular arc, full circle, ellipse and elliptical arc, polyline with bulges (a chain of segments and arcs), spline (NURBS, degree ≤ 3) | 3D anything, surfaces, regions (Part 4 hatch) |
| per primitive: point at parameter, parameter of closest point, length, tangent, bounding box, split at parameters, reverse | |
| intersections for every pair, including tangency and overlap (collinear segments, concentric arcs) | |
| offset of every primitive; offset of a bulge polyline with joins (arc join and the reference's default behaviour) | offset of splines beyond a fitted approximation |
| fillet and chamfer between any two of segment/arc/polyline segment | |
| tolerances: one `Tolerance` object (absolute + relative), no magic numbers | |

## Design

```mermaid
classDiagram
  direction LR
  class Curve {
    <<interface>>
    pointAt(t) Vec2
    paramOf(p) number
    length() number
    tangentAt(t) Vec2
    bbox() BBox
    split(ts) Curve[]
    offset(d) Curve[]
  }
  class Segment
  class Arc {
    center
    radius
    start angle
    sweep signed
  }
  class EllipseArc
  class BulgeChain {
    vertices
    bulges
    closed
  }
  class Spline {
    degree
    knots
    control points
  }
  Curve <|.. Segment
  Curve <|.. Arc
  Curve <|.. EllipseArc
  Curve <|.. BulgeChain
  Curve <|.. Spline
  class Intersect {
    intersect(a, b, tol) Hit[]
  }
  Intersect ..> Curve
```

- **Arcs are stored as center, radius, start angle, signed sweep**, which avoids the "which way round" ambiguity of start/end angles; DXF conversion (counter-clockwise start/end) is in Step 30.
- **Bulge** = tan(sweep / 4), as in DXF lightweight polylines, so polylines round-trip exactly.
- **Intersections** return `Hit { p, ta, tb, kind: "cross" | "touch" | "overlap" }`. Overlap is a parameter range, because `TRIM` against a collinear edge must not cut.
- **Splines** are intersected by subdividing to a tolerance and refining with Newton steps, with a cap on iterations and a fallback that reports "approximate".
- Exact orientation predicates (adaptive precision) where a sign decides topology (which side of a line a point is on, for offset sides and trimming).

## Work breakdown

| # | Task | Size |
|---|---|---|
| 1 | `Tolerance`, exact `orient2d`, angle normalization helpers; audit Part 1 code for magic epsilons | S |
| 2 | `Arc`, `EllipseArc` primitives, `BulgeChain`, conversion bulge ↔ arc | M |
| 3 | Pairwise intersections (segment, arc, circle, ellipse, chain), tangency and overlap | L |
| 4 | Offset for segment, arc, ellipse (approximation with error bound), chain with joins; self-intersection cleanup for chains | L |
| 5 | Fillet/chamfer solvers between two curves, including the "no solution" cases the reference reports | M |
| 6 | Spline evaluation (de Boor), fit-point interpolation, subdivision intersection | M |
| 7 | Update ADR 0004; extend `screen.ts` (ADR 0014) to clip arcs and ellipses | S |

## Tests

| Kind | What |
|---|---|
| differential | every intersection pair against a brute-force sampler at 10k points per curve, on random curves |
| property | `pointAt(paramOf(p))` is `p` for points on the curve; `split` then re-join gives the same length; offset by d then −d returns the original for convex shapes |
| property | results are invariant under translation and uniform scale (1e-6 to 1e6), within the relative tolerance |
| unit | named tough cases: tangent circles, near-parallel segments (1e-12 rad), arcs through 0/2π, zero-length chains, huge radii |
| fuzz | 1M random pairs in CI nightly, failures saved as named cases |

**Break it on purpose:** report one hit for tangent circles as two · lose the overlap kind · flip the offset side for clockwise arcs · use an absolute epsilon for a 50 m wall in mm.

## Budgets

Intersection of two primitives ≤ 2 µs (segment/arc), ≤ 50 µs (spline pairs); offset of a 1,000-vertex bulge polyline ≤ 5 ms.

## Risks

| Risk | Mitigation |
|---|---|
| Offset of polylines with self-intersections is a research problem | the reference's results are the spec; parity sessions on typical student shapes; document the limits |
| Spline work balloons | splines are P2: evaluation and intersection only; offset approximated |

## Exit criteria

- [ ] Every pair intersects correctly against the sampler on 100k random pairs.
- [ ] Offset and fillet solvers pass their named-case suite.
- [ ] ADR 0004 updated; arcs and ellipses clip in `screen.ts`.
