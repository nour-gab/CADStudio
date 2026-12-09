# Step 2: Geometry (`@cadweb/geometry`)

**Goal:** a small library of pure 2D math: points/vectors, bounding boxes, and segment operations. Everything else sits on top of it.

> **Improved in [Step 5½](05b-hardening.md#2--tolerances-relative-to-scale).** `segmentIntersection` now decides "parallel" by the angle between the segments (relative tolerance), not by an absolute area, so tiny details and survey coordinates both work. Build this step as written; Step 5½ shows the change and the scale-invariance test that proves it.

## The ideas

**Pure functions.** Each function takes numbers in and returns numbers out. No classes, no hidden state, no I/O. Pure code is the easiest code to test and to trust.

**A point is a readonly tuple.** `type Vec2 = readonly [x: number, y: number]`. A tuple is cheap, serializes to JSON as `[1, 2]`, and `readonly` means nobody can mutate a point by accident (a classic source of "why did my other shape move?" bugs).

**The three bits of math you need.**

- **Dot product** `a·b = ax*bx + ay*by`. Tells you how much two vectors point the same way. Projecting a point onto a line uses it.
- **Cross product** (2D) `a×b = ax*by - ay*bx`. Tells you which side `b` is on relative to `a`, and is zero when they are parallel. Segment intersection uses it.
- **Parametric segments.** A segment from `a` to `b` is the set of points `a + t*(b-a)` for `t` between 0 and 1. "Clamp `t` to [0, 1]" is how you stop at the endpoints instead of continuing along the infinite line.

**Floating point is not exact.** `0.1 + 0.2 !== 0.3`. So in geometry you never compare numbers with `===`; you compare with a tolerance (we use `EPS` and `nearlyEqual`). You will see this in the code and in the tests.

**Two kinds of tests.**

- **Example tests**: you pick an input, you know the answer (`3-4-5 triangle has hypotenuse 5`). Great for documenting behavior and edge cases.
- **Property tests**: you state a rule that must hold for _any_ input ("distance is symmetric") and a library (**fast-check**) throws hundreds of random inputs at it. When it finds a failing input it _shrinks_ it to the smallest counterexample. This finds bugs you did not think to test.

## 2.1 Create the package

Remove the smoke test from Step 1 and give the package a `package.json`. The `exports` field is the "just-in-time" trick from Step 1: other packages import `@cadweb/geometry` and get `src/index.ts`.

```text
$ rm packages/geometry/src/smoke.test.ts
```

> **In this repo.** `packages/geometry/package.json` already exists, with the same fields plus the `test` and `typecheck` scripts Turbo needs. Don't replace it.

**`packages/geometry/package.json`**

```json
{
  "name": "@cadweb/geometry",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": "./src/index.ts"
  }
}
```

## 2.2 Vectors

Read the comments, they carry the explanation of each function.

**`packages/geometry/src/vec2.ts`**

```ts
/** A 2D point or vector. Readonly tuple: cheap, serializable, and can't be mutated by accident. */
export type Vec2 = readonly [x: number, y: number];

export const EPS = 1e-9;

export const vec = (x: number, y: number): Vec2 => [x, y];

export const add = (a: Vec2, b: Vec2): Vec2 => [a[0] + b[0], a[1] + b[1]];
export const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
export const scale = (a: Vec2, k: number): Vec2 => [a[0] * k, a[1] * k];
export const dot = (a: Vec2, b: Vec2): number => a[0] * b[0] + a[1] * b[1];

/** 2D cross product (the z-component of the 3D one). Sign tells which side b is on relative to a. */
export const cross = (a: Vec2, b: Vec2): number => a[0] * b[1] - a[1] * b[0];

export const length = (a: Vec2): number => Math.hypot(a[0], a[1]);
export const distance = (a: Vec2, b: Vec2): number => length(sub(a, b));
export const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
];

/** Unit vector in the same direction. Returns [0, 0] for a zero vector instead of NaN. */
export const normalize = (a: Vec2): Vec2 => {
  const len = length(a);
  return len < EPS ? [0, 0] : [a[0] / len, a[1] / len];
};

/** Rotate `p` by `angle` radians (counter-clockwise) around `about` (default: the origin). */
export const rotate = (p: Vec2, angle: number, about: Vec2 = [0, 0]): Vec2 => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const d = sub(p, about);
  return [about[0] + d[0] * c - d[1] * s, about[1] + d[0] * s + d[1] * c];
};

/** Mirror `p` across the infinite line through `a` and `b`. */
export const mirror = (p: Vec2, a: Vec2, b: Vec2): Vec2 => {
  const dir = normalize(sub(b, a));
  const rel = sub(p, a);
  const along = scale(dir, dot(rel, dir)); // component of rel parallel to the line
  const reflected = sub(scale(along, 2), rel); // 2*along - rel
  return add(a, reflected);
};

/** Are two points equal within a tolerance? Never compare floats with `===` in geometry. */
export const nearlyEqual = (a: Vec2, b: Vec2, eps = 1e-7): boolean => distance(a, b) <= eps;
```

Now the tests. Notice the two `describe` blocks: first _examples_ (known answers), then _properties_ (rules that must always hold). In the property tests, `fc.property(point, point, (a, b) => ...)` means "for random points a and b, this must hold", and `fc.pre(...)` skips inputs that do not make sense (a "line" through two identical points).

**`packages/geometry/src/vec2.test.ts`**

```ts
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  add,
  distance,
  length,
  lerp,
  mirror,
  nearlyEqual,
  normalize,
  rotate,
  sub,
  vec,
} from "./vec2";

// An "arbitrary" tells fast-check how to generate random inputs.
const num = fc.double({ min: -1000, max: 1000, noNaN: true, noDefaultInfinity: true });
const point = fc.tuple(num, num);

describe("vec2: examples (known answers)", () => {
  it("adds and subtracts", () => {
    expect(add(vec(1, 2), vec(3, 4))).toEqual([4, 6]);
    expect(sub(vec(5, 5), vec(2, 1))).toEqual([3, 4]);
  });

  it("measures length with the 3-4-5 triangle", () => {
    expect(length(vec(3, 4))).toBe(5);
    expect(distance(vec(0, 0), vec(3, 4))).toBe(5);
  });

  it("normalizes, and survives a zero vector", () => {
    expect(normalize(vec(0, 10))).toEqual([0, 1]);
    expect(normalize(vec(0, 0))).toEqual([0, 0]);
  });

  it("interpolates", () => {
    expect(lerp(vec(0, 0), vec(10, 20), 0.5)).toEqual([5, 10]);
  });

  it("rotates 90 degrees counter-clockwise", () => {
    expect(nearlyEqual(rotate(vec(1, 0), Math.PI / 2), vec(0, 1))).toBe(true);
  });

  it("rotates around another point", () => {
    // (2,1) rotated 180deg around (1,1) is (0,1)
    expect(nearlyEqual(rotate(vec(2, 1), Math.PI, vec(1, 1)), vec(0, 1))).toBe(true);
  });

  it("mirrors across the x axis", () => {
    expect(nearlyEqual(mirror(vec(3, 2), vec(0, 0), vec(1, 0)), vec(3, -2))).toBe(true);
  });
});

describe("vec2: properties (must hold for ANY input)", () => {
  it("distance is symmetric", () => {
    fc.assert(
      fc.property(point, point, (a, b) => {
        expect(distance(a, b)).toBeCloseTo(distance(b, a), 9);
      }),
    );
  });

  it("obeys the triangle inequality", () => {
    fc.assert(
      fc.property(point, point, point, (a, b, c) => {
        expect(distance(a, c)).toBeLessThanOrEqual(distance(a, b) + distance(b, c) + 1e-6);
      }),
    );
  });

  it("rotation preserves distance from the pivot", () => {
    fc.assert(
      fc.property(point, point, fc.double({ min: -7, max: 7, noNaN: true }), (p, pivot, angle) => {
        const r = rotate(p, angle, pivot);
        expect(distance(r, pivot)).toBeCloseTo(distance(p, pivot), 6);
      }),
    );
  });

  it("rotating forward then backward returns to the start", () => {
    fc.assert(
      fc.property(point, point, fc.double({ min: -7, max: 7, noNaN: true }), (p, pivot, angle) => {
        const back = rotate(rotate(p, angle, pivot), -angle, pivot);
        expect(nearlyEqual(back, p, 1e-6)).toBe(true);
      }),
    );
  });

  it("mirroring twice is the identity", () => {
    fc.assert(
      fc.property(point, point, point, (p, a, b) => {
        fc.pre(distance(a, b) > 1e-3); // skip degenerate "lines"
        expect(nearlyEqual(mirror(mirror(p, a, b), a, b), p, 1e-5)).toBe(true);
      }),
    );
  });
});
```

Run just this file:

```text
$ pnpm vitest run packages/geometry/src/vec2.test.ts
✓ packages/geometry/src/vec2.test.ts (12 tests)
Test Files 1 passed (1)
Tests 12 passed (12)
```

## 2.3 Bounding boxes

A bounding box (bbox) is the smallest axis-aligned rectangle containing a shape. Cheap to compute and compare, so the editor uses it to skip off-screen shapes and to find candidates for clicks and box-selection.

**`packages/geometry/src/bbox.ts`**

```ts
import type { Vec2 } from "./vec2";

/** Axis-aligned bounding box. Used by the spatial index, culling, and box-select later. */
export type BBox = { minX: number; minY: number; maxX: number; maxY: number };

export const bboxOfPoints = (pts: readonly Vec2[]): BBox => {
  if (pts.length === 0) throw new Error("bboxOfPoints: need at least one point");
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
};

export const bboxUnion = (a: BBox, b: BBox): BBox => ({
  minX: Math.min(a.minX, b.minX),
  minY: Math.min(a.minY, b.minY),
  maxX: Math.max(a.maxX, b.maxX),
  maxY: Math.max(a.maxY, b.maxY),
});

export const bboxExpand = (b: BBox, margin: number): BBox => ({
  minX: b.minX - margin,
  minY: b.minY - margin,
  maxX: b.maxX + margin,
  maxY: b.maxY + margin,
});

export const bboxContainsPoint = (b: BBox, p: Vec2): boolean =>
  p[0] >= b.minX && p[0] <= b.maxX && p[1] >= b.minY && p[1] <= b.maxY;

export const bboxesIntersect = (a: BBox, b: BBox): boolean =>
  a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
```

**`packages/geometry/src/bbox.test.ts`**

```ts
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { bboxContainsPoint, bboxExpand, bboxesIntersect, bboxOfPoints, bboxUnion } from "./bbox";

const num = fc.double({ min: -1000, max: 1000, noNaN: true, noDefaultInfinity: true });
const point = fc.tuple(num, num);

describe("bbox", () => {
  it("wraps points", () => {
    expect(
      bboxOfPoints([
        [1, 5],
        [-2, 3],
        [4, 0],
      ]),
    ).toEqual({ minX: -2, minY: 0, maxX: 4, maxY: 5 });
  });

  it("rejects an empty list", () => {
    expect(() => bboxOfPoints([])).toThrow();
  });

  it("detects overlap and separation", () => {
    const a = { minX: 0, minY: 0, maxX: 10, maxY: 10 };
    expect(bboxesIntersect(a, { minX: 5, minY: 5, maxX: 15, maxY: 15 })).toBe(true);
    expect(bboxesIntersect(a, { minX: 11, minY: 0, maxX: 20, maxY: 10 })).toBe(false);
    expect(bboxesIntersect(a, { minX: 10, minY: 0, maxX: 20, maxY: 10 })).toBe(true); // touching counts
  });

  it("expands by a margin", () => {
    expect(bboxExpand({ minX: 0, minY: 0, maxX: 1, maxY: 1 }, 2)).toEqual({
      minX: -2,
      minY: -2,
      maxX: 3,
      maxY: 3,
    });
  });

  it("property: the bbox of points contains every point", () => {
    fc.assert(
      fc.property(fc.array(point, { minLength: 1, maxLength: 30 }), (pts) => {
        const b = bboxOfPoints(pts);
        for (const p of pts) expect(bboxContainsPoint(b, p)).toBe(true);
      }),
    );
  });

  it("property: a union contains both inputs' corners", () => {
    fc.assert(
      fc.property(
        fc.array(point, { minLength: 1, maxLength: 10 }),
        fc.array(point, { minLength: 1, maxLength: 10 }),
        (p1, p2) => {
          const u = bboxUnion(bboxOfPoints(p1), bboxOfPoints(p2));
          for (const p of [...p1, ...p2]) expect(bboxContainsPoint(u, p)).toBe(true);
        },
      ),
    );
  });
});
```

```text
$ pnpm vitest run packages/geometry/src/bbox.test.ts
✓ packages/geometry/src/bbox.test.ts (6 tests)
Test Files 1 passed (1)
Tests 6 passed (6)
```

## 2.4 Segments

Two functions every CAD tool needs: "where on this segment is the point closest to my cursor?" (snapping, hit-testing) and "where do these two segments cross?" (trim, snap to intersection).

**`packages/geometry/src/segment.ts`**

```ts
import { add, cross, distance, dot, EPS, scale, sub, type Vec2 } from "./vec2";

/** Closest point to `p` on the finite segment a-b. */
export const closestPointOnSegment = (p: Vec2, a: Vec2, b: Vec2): Vec2 => {
  const ab = sub(b, a);
  const lenSq = dot(ab, ab);
  if (lenSq < EPS * EPS) return a; // degenerate segment: a point
  // t is how far along a->b the projection of p lands; clamp to stay on the segment
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / lenSq));
  return add(a, scale(ab, t));
};

export const distancePointToSegment = (p: Vec2, a: Vec2, b: Vec2): number =>
  distance(p, closestPointOnSegment(p, a, b));

/**
 * Intersection point of two finite segments, or null if they don't cross.
 * Parallel and collinear segments return null (overlap handling comes with trim/extend later).
 */
export const segmentIntersection = (a1: Vec2, a2: Vec2, b1: Vec2, b2: Vec2): Vec2 | null => {
  const r = sub(a2, a1);
  const s = sub(b2, b1);
  const denom = cross(r, s);
  if (Math.abs(denom) < EPS) return null; // parallel
  const qp = sub(b1, a1);
  const t = cross(qp, s) / denom; // position along segment a
  const u = cross(qp, r) / denom; // position along segment b
  if (t < -EPS || t > 1 + EPS || u < -EPS || u > 1 + EPS) return null;
  return add(a1, scale(r, t));
};
```

The tests. Pay attention to the property named _"the closest point lies ON the segment"_. There is a story behind it, right after the code.

**`packages/geometry/src/segment.test.ts`**

```ts
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { closestPointOnSegment, distancePointToSegment, segmentIntersection } from "./segment";
import { distance, nearlyEqual } from "./vec2";

const num = fc.double({ min: -1000, max: 1000, noNaN: true, noDefaultInfinity: true });
const point = fc.tuple(num, num);

describe("segment: examples", () => {
  it("projects onto the middle of a segment", () => {
    expect(closestPointOnSegment([5, 3], [0, 0], [10, 0])).toEqual([5, 0]);
  });

  it("clamps to the nearest endpoint past either end", () => {
    expect(closestPointOnSegment([-4, 2], [0, 0], [10, 0])).toEqual([0, 0]);
    expect(closestPointOnSegment([14, 2], [0, 0], [10, 0])).toEqual([10, 0]);
  });

  it("handles a zero-length segment", () => {
    expect(distancePointToSegment([3, 4], [0, 0], [0, 0])).toBe(5);
  });

  it("finds a crossing", () => {
    const hit = segmentIntersection([0, 0], [10, 10], [0, 10], [10, 0]);
    expect(hit && nearlyEqual(hit, [5, 5])).toBe(true);
  });

  it("returns null for parallel segments", () => {
    expect(segmentIntersection([0, 0], [10, 0], [0, 1], [10, 1])).toBeNull();
  });

  it("returns null when the infinite lines cross but the segments don't reach", () => {
    expect(segmentIntersection([0, 0], [1, 1], [0, 10], [10, 0])).toBeNull();
  });
});

describe("segment: properties", () => {
  it("closest point is never farther than either endpoint", () => {
    fc.assert(
      fc.property(point, point, point, (p, a, b) => {
        const d = distancePointToSegment(p, a, b);
        expect(d).toBeLessThanOrEqual(Math.min(distance(p, a), distance(p, b)) + 1e-6);
      }),
    );
  });

  it("the closest point lies ON the segment (a->c plus c->b equals a->b)", () => {
    fc.assert(
      fc.property(point, point, point, (p, a, b) => {
        const c = closestPointOnSegment(p, a, b);
        expect(distance(a, c) + distance(c, b)).toBeCloseTo(distance(a, b), 5);
      }),
    );
  });

  it("an intersection point lies on both segments", () => {
    fc.assert(
      fc.property(point, point, point, point, (a1, a2, b1, b2) => {
        const hit = segmentIntersection(a1, a2, b1, b2);
        fc.pre(hit !== null);
        // distance to each segment should be ~0 (scaled tolerance for large coordinates)
        expect(distancePointToSegment(hit as [number, number], a1, a2)).toBeLessThan(1e-4);
        expect(distancePointToSegment(hit as [number, number], b1, b2)).toBeLessThan(1e-4);
      }),
    );
  });
});
```

And the package's public entry point. **Other packages may only import from here**, never from individual files. That keeps internal files free to change.

**`packages/geometry/src/index.ts`**

```ts
export * from "./bbox";
export * from "./segment";
export * from "./vec2";
```

```text
$ pnpm test
✓ packages/geometry/src/bbox.test.ts (6 tests)
✓ packages/geometry/src/segment.test.ts (9 tests)
✓ packages/geometry/src/vec2.test.ts (12 tests)
Test Files 3 passed (3)
Tests 27 passed (27)
```

```text
$ pnpm typecheck
$ tsc --noEmit
```

```text
$ pnpm lint
$ biome check .
Checked 13 files in 15ms. No fixes applied.
```

## 2.5 Break it on purpose (mutation testing)

Passing tests prove little unless they _can_ fail. The trick: sabotage the code and check that tests notice. Remove the clamp that keeps the closest point on the segment:

In `packages/geometry/src/segment.ts`, temporarily change:

```diff
- Math.max(0, Math.min(1, dot(sub(p, a), ab) / lenSq))
+ dot(sub(p, a), ab) / lenSq
```

Run the tests:

```text
$ pnpm test
× clamps to the nearest endpoint past either end
× the closest point lies ON the segment (a->c plus c->b equals a->b)
Tests 2 failed | 25 passed (27)
Counterexample: [[-0.0000025009999999999994,0],[-1.0000000000001696e-9,0],[0,0]]
```

Two tests fail, and fast-check printed a **counterexample**: the smallest input that breaks the rule. (Your numbers may differ, the idea is the same.)

Here is the lesson. When we first wrote this code we had only one property: _"the closest point is never farther from `p` than either endpoint"_. It **passed even with this bug**, because the closest point on the _infinite line_ is always at least as close as the endpoints. A green test suite is not the same as a good test suite. The property _"a→c plus c→b equals a→b"_ (the closest point lies **on** the segment) is what actually pins the clamp down.

Remember this move. You will use it in every step: _sabotage, run, confirm red, restore._ Now undo the sabotage (put the original expression back) and check that you are green again:

```text
$ pnpm test
✓ packages/geometry/src/bbox.test.ts (6 tests)
✓ packages/geometry/src/segment.test.ts (9 tests)
✓ packages/geometry/src/vec2.test.ts (12 tests)
Test Files 3 passed (3)
Tests 27 passed (27)
```

## 2.6 Commit

```text
$ git add -A && git commit -qm "feat(geometry): vec2, bbox, segment with unit and property tests"
```

## Checkpoint

- 27 tests across three files, all green, typecheck and lint clean.
- You can explain the difference between an example test and a property test.
- You have seen a mutation fail a test.

Next: [Step 3: the document model →](03-document-model.md)
