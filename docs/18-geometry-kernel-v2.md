# Step 18: Geometry kernel v2

**Phase A · size L · depends on Part 1 geometry · updates [ADR 0004](adr/0004-geometry-kernel.md)**

> **In this repo: start state.** Independent of Step 17 (geometry depends on nothing), so it can run in parallel with it. **What exists:** `Primitive` is a data union `segment | circle` in `packages/geometry/src/primitive.ts` with one function per *pair of kinds* (`segmentCircleIntersections`, `circleCircleIntersections`, `segmentIntersection`), relative tolerances `TANGENT_TOL`, `PARAM_TOL`, `PARALLEL_TOL`, `EPS`, and `clipSegmentToBox`. Keep that style: **add kinds to the union and functions per pair**, no class hierarchy.
>
> **Touches:** `packages/geometry/src/` (new `arc.ts`, `ellipse.ts`, `spline.ts`, `intersect.ts`, `offset.ts`, `fillet.ts`, `tolerance.ts`, `predicates.ts`), `primitive.ts`, `renderer/src/screen.ts` (clip arcs and ellipses), ADR 0004.
>
> **Hands off:** the `Primitive` kinds `arc`, `ellipse`, `spline`; `intersect(p, q)`, `pointAt`, `paramOf`, `split`, `length`, `offset`, `filletSolve`, `chamferSolve`; one `Tolerance` object. Steps 19, 24, 25, 26, 27 use only these.
>
> **Checkpoint:** `pnpm check`; the long fuzz run (`pnpm --filter @cadweb/geometry fuzz`, nightly in CI) green once.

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
flowchart LR
  subgraph P["Primitive (data union, primitive.ts)"]
    direction TB
    SEG["segment<br/>a, b"]
    CIR["circle<br/>c, r"]
    ARC["arc (new)<br/>c, r, start, sweep (signed)"]
    ELL["ellipse (new)<br/>c, major axis, ratio,<br/>start, sweep"]
    SPL["spline (new)<br/>degree, knots, control points"]
  end
  P --> PER["per kind<br/>pointAt · paramOf · length ·<br/>tangentAt · bbox · split · reverse"]
  P --> PAIR["per pair of kinds<br/>intersect(p, q, tol) → Hit[]<br/>15 pairs, symmetric"]
  P --> OFF["offset(p, d) · filletSolve ·<br/>chamferSolve"]
  ENT["entities (doc-model)<br/>registry.primitives(e)"] --> P
```

- **Same style as Part 1**: primitives are plain data in a discriminated union, and every operation is a function that switches on `kind` (or on the pair of kinds). A bulge polyline is not a primitive: the registry breaks it into segments and arcs, as it already does for polylines into segments. New kinds are added to the union; callers that use `intersect` never change ([ADR 0004](adr/0004-geometry-kernel.md)).
- **Pairs are written once**: `intersect(q, p)` is `intersect(p, q)` with the parameters swapped, so 5 kinds need 15 pair functions, not 25.

- **Arcs are stored as center, radius, start angle, signed sweep**, which avoids the "which way round" ambiguity of start/end angles; DXF conversion (counter-clockwise start/end) is in Step 30.
- **Bulge** = tan(sweep / 4), as in DXF lightweight polylines, so polylines round-trip exactly.
- **Intersections** return `Hit { p, ta, tb, kind: "cross" | "touch" | "overlap" }`. Overlap is a parameter range, because `TRIM` against a collinear edge must not cut.
- **Splines** are intersected by subdividing to a tolerance and refining with Newton steps, with a cap on iterations and a fallback that reports "approximate".
- Exact orientation predicates (adaptive precision) where a sign decides topology (which side of a line a point is on, for offset sides and trimming).

## Work breakdown

| # | Task | Size |
|---|---|---|
| 1 | `Tolerance`, exact `orient2d`, angle normalization helpers; audit Part 1 code for magic epsilons | S |
| 2 | `arc` and `ellipse` kinds in the `Primitive` union with their per-kind functions; bulge ↔ arc conversion for the registry | M |
| 3 | Pairwise intersections for all 15 pairs, tangency and overlap; existing segment/circle functions folded into `intersect` | L |
| 4 | Offset for segment, arc, ellipse (approximation with error bound); offset of a sequence of primitives (a polyline) with joins and self-intersection cleanup | L |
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

- [x] Every pair intersects correctly against the sampler on 100k random pairs.
- [x] Offset and fillet solvers pass their named-case suite.
- [x] ADR 0004 updated; arcs and ellipses clip in `screen.ts` (tessellated, then clipped).


## How this step was built in the repo

```mermaid
flowchart TB
  subgraph geometry["packages/geometry/src"]
    TOLF["tolerance.ts<br/>TOL, orient2d"]
    CURVE["curve.ts<br/>per-kind functions"]
    INT["intersect.ts<br/>Hit: cross · touch · overlap"]
    OFF["offset.ts"]
    FIL["fillet.ts"]
    PRIM["primitive.ts<br/>union + Part 1 wrappers"]
  end
  PRIM --> CURVE --> INT --> OFF --> FIL
  TOLF --> CURVE
  INT -->|intersectPrimitives| SNAP["editor snaps (unchanged)"]
  CURVE -->|pointAt| SCREEN["renderer screen.ts<br/>arcs, ellipses tessellated"]
```

**What changed from the plan, and why**

| Plan | Built | Why |
|---|---|---|
| splines (de Boor, fit points, subdivision) | not built | P2; the numeric intersection is generic over `pointAt`/`tangentAt`, so a spline kind plugs in when `SPLINE` is scheduled (Step 25) |
| 15 pair functions | 4 exact carriers (line/line, line/round, round/round, line/ellipse) + 1 numeric routine | a circle and an arc share a carrier (filter by angle); a line against an ellipse is a line against the unit circle after a linear map, exact and 1.2 µs instead of 160 µs |
| `split`, `paramOf`, `length` per kind | as planned, plus `withStart`/`withEnd` (trim or extend one end), `sideOf`, `fromBulge`/`bulgeOf` | what OFFSET joins, FILLET and EXTEND need |
| one `Tolerance` object | `TOL` (relative: param, tangent, parallel, point) | the Part 1 constants stay as its values, so no behaviour changed |
| exact predicates | `orient2d`: Shewchuk's floating-point filter, exact BigInt fallback | ~20 lines instead of adaptive expansions; the fallback is rare |
| offset with self-intersection cleanup | neighbour joins (extend to meet, else a bridge), pieces eaten by a concave corner dropped | full loop removal is a `shortcut:` until OFFSET's parity sessions need it (Step 26) |
| ellipse offset | chord chain (256 per turn) | the true offset is not an ellipse; the reference makes a spline (`shortcut:`) |
| `screen.ts` clips arcs and ellipses | tessellated in screen pixels to `ARC_TOLERANCE_PX`, at most 4096 chords; bulge joints shared so a polyline stays one path | the visible-part trick for huge arcs is a `shortcut:` for Step 29 |

The Part 1 functions (`segmentCircleIntersections`, `circleCircleIntersections`, `intersectPrimitives`, `distanceToPrimitive`) are one-line wrappers over the new kernel, so their old tests now test it.

**Measurements** (Node, this machine): segment/segment 0.14 µs, segment/arc 0.28 µs, arc/circle 0.28 µs, ellipse/segment 1.2 µs, ellipse/circle 48 µs, ellipse/ellipse 47 µs (budget 2 µs analytic, 50 µs numeric). `offsetChain` of a 1,000-piece bulge polyline: 1.4 ms (budget 5 ms). Long fuzz, 100k random pairs of every kind: green in 2.5 min (`pnpm --filter @cadweb/geometry fuzz`).

**Tests:** differential (hits lie on both curves; every clear crossing of 200-chord samples is a hit), symmetry, translation and scale invariance 1e-6 to 1e6, `pointAt(paramOf)`, split keeps length and ends, bbox holds the curve, offset d then −d and on the asked side, bulge round trip, the named tough cases (tangent circles inside and out at three scales, collinear and same-circle overlaps through angle 0, near-parallel 1e-12 rad, a 50 m wall in mm, extension, ellipse vertices and tangency), `orient2d` on cases plain floating point gets wrong, offset joins (L both sides, closed square, eaten piece, bulge chain), fillet (right angle, crossing lines by picks, radius too large, parallel half circle, r = 0, line and circle) and chamfer.

| Sabotage | Caught by |
|---|---|
| tangent circles reported as two hits | tangent-circles case |
| overlap kind lost (same-circle arcs) | same-circle overlap case |
| offset side flipped for clockwise arcs | offset property, after adding the side check (it passed before: "d away" and "there and back" both still hold) |
| absolute epsilon instead of relative | on-both-curves and scale-invariance properties |

**API notes for later steps**

- Parameters: t in [0, 1] for every kind; `intersect(a, b, {extendA, extendB})` returns `Hit[]` ordered along a; overlaps are ranges (`ta`, `tb`) and must not cut in TRIM.
- EXTEND: intersect the object with `extendA: true` and keep hits with t > 1 (or < 0 at the start); `withEnd`/`withStart` move an end onto a point of the carrier.
- OFFSET: `offset(p, d)` for one object (empty when it collapses: "Cannot offset that object" in the reference), `offsetChain(pieces, d, closed)` for polylines; d > 0 is left of the direction of travel, so the command picks the sign from `sideOf(p, pickedPoint)`.
- FILLET / CHAMFER: `filletSolve(a, b, r, pickA, pickB)` and `chamferSolve(...)` return the cut parameters and the new arc or line, or a reason matching the reference's message.
- Bulge polylines (Step 19): `fromBulge(a, b, bulge)` per vertex gives segments and arcs; `bulgeOf(arc)` back.

## When the step is built

Add **"How this step was built in the repo"** above this section, as in Steps 13–15: what changed from this plan and why, the measurements, the sabotage table, and **API notes for later steps**. Then update the next step's start box if anything it relies on changed, and tick the step in [progress](progress.md).
