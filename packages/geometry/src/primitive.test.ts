import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { distanceToPrimitive } from "./curve";
import {
  circleCircleIntersections,
  intersectPrimitives,
  segmentCircleIntersections,
} from "./intersect";
import type { Primitive } from "./primitive";
import { distance, nearlyEqual, type Vec2 } from "./vec2";

const close = (a: Vec2, b: Vec2) => nearlyEqual(a, b, 1e-9);

describe("segment-circle", () => {
  it("a line through the centre meets the circle twice, in order along the line", () => {
    const xs = segmentCircleIntersections([-10, 0], [10, 0], [0, 0], 5);
    expect(xs).toHaveLength(2);
    expect(close(xs[0] as Vec2, [-5, 0]) && close(xs[1] as Vec2, [5, 0])).toBe(true);
  });
  it("a tangent line touches once", () => {
    const xs = segmentCircleIntersections([-10, 5], [10, 5], [0, 0], 5);
    expect(xs).toHaveLength(1);
    expect(close(xs[0] as Vec2, [0, 5])).toBe(true);
  });
  it("a segment that stops inside the circle meets it once; one that misses, never", () => {
    expect(segmentCircleIntersections([0, 0], [10, 0], [0, 0], 5)).toHaveLength(1);
    expect(segmentCircleIntersections([0, 0], [1, 0], [0, 0], 5)).toHaveLength(0); // wholly inside
    expect(segmentCircleIntersections([-10, 9], [10, 9], [0, 0], 5)).toHaveLength(0);
  });
});

describe("circle-circle", () => {
  it("two overlapping circles meet twice", () => {
    const xs = circleCircleIntersections([0, 0], 5, [8, 0], 5);
    expect(xs).toHaveLength(2);
    expect(xs.every((p) => close(p, [4, 3]) || close(p, [4, -3]))).toBe(true);
  });
  it("externally and internally tangent circles meet once", () => {
    expect(circleCircleIntersections([0, 0], 5, [10, 0], 5)).toHaveLength(1);
    expect(circleCircleIntersections([0, 0], 5, [2, 0], 3)).toHaveLength(1);
  });
  it("separate, nested and concentric circles don't meet", () => {
    expect(circleCircleIntersections([0, 0], 5, [20, 0], 5)).toHaveLength(0);
    expect(circleCircleIntersections([0, 0], 5, [1, 0], 1)).toHaveLength(0);
    expect(circleCircleIntersections([0, 0], 5, [0, 0], 5)).toHaveLength(0);
  });
});

// a 0.001 grid (no subnormals), plus a scale k to check it works from micrometres to survey sizes
const n = fc.integer({ min: -50_000, max: 50_000 }).map((i) => i / 1000);
const pt = fc.tuple(n, n) as fc.Arbitrary<Vec2>;
const rad = fc.integer({ min: 100, max: 40_000 }).map((i) => i / 1000);
const k = fc.constantFrom(1e-6, 1e-3, 1, 1e3, 1e6);
const arbPrim: fc.Arbitrary<Primitive> = fc.oneof(
  fc.record({ kind: fc.constant("segment" as const), a: pt, b: pt }),
  fc.record({ kind: fc.constant("circle" as const), c: pt, r: rad }),
);
const scaled = (q: Primitive, s: number): Primitive =>
  q.kind === "segment"
    ? { kind: "segment", a: [q.a[0] * s, q.a[1] * s], b: [q.b[0] * s, q.b[1] * s] }
    : q.kind === "circle"
      ? { kind: "circle", c: [q.c[0] * s, q.c[1] * s], r: q.r * s }
      : q;

describe("intersectPrimitives: properties", () => {
  it("every intersection lies on both primitives, at any scale", () => {
    fc.assert(
      fc.property(arbPrim, arbPrim, k, (p0, q0, s) => {
        const [p, q] = [scaled(p0, s), scaled(q0, s)];
        for (const x of intersectPrimitives(p, q)) {
          const size = s * 100; // the scale of the problem
          expect(distanceToPrimitive(x, p)).toBeLessThan(1e-6 * size);
          expect(distanceToPrimitive(x, q)).toBeLessThan(1e-6 * size);
        }
      }),
      { numRuns: 3000 },
    );
  });

  it("is symmetric: p with q gives the same points as q with p", () => {
    fc.assert(
      fc.property(arbPrim, arbPrim, (p, q) => {
        const a = intersectPrimitives(p, q);
        const b = intersectPrimitives(q, p);
        expect(b).toHaveLength(a.length);
        for (const x of a) expect(b.some((y) => distance(x, y) < 1e-6)).toBe(true);
      }),
      { numRuns: 2000 },
    );
  });

  it("a segment from inside a circle to outside always crosses it exactly once", () => {
    fc.assert(
      fc.property(
        pt,
        rad,
        fc.double({ min: 0, max: 0.9, noNaN: true }),
        fc.double({ min: 1.1, max: 5, noNaN: true }),
        fc.double({ min: 0, max: 6.28, noNaN: true }),
        fc.double({ min: 0, max: 6.28, noNaN: true }),
        (c, r, fin, fout, t1, t2) => {
          const a: Vec2 = [c[0] + fin * r * Math.cos(t1), c[1] + fin * r * Math.sin(t1)];
          const b: Vec2 = [c[0] + fout * r * Math.cos(t2), c[1] + fout * r * Math.sin(t2)];
          expect(segmentCircleIntersections(a, b, c, r)).toHaveLength(1);
        },
      ),
      { numRuns: 2000 },
    );
  });

  it("two circles whose centres are closer than r1 + r2 and farther than |r1 - r2| meet twice", () => {
    fc.assert(
      fc.property(
        pt,
        rad,
        rad,
        fc.double({ min: 0.05, max: 0.95, noNaN: true }),
        fc.double({ min: 0, max: 6.28, noNaN: true }),
        (c1, r1, r2, f, th) => {
          const lo = Math.abs(r1 - r2);
          const d = lo + f * (r1 + r2 - lo);
          fc.pre(d > 0);
          const c2: Vec2 = [c1[0] + d * Math.cos(th), c1[1] + d * Math.sin(th)];
          expect(circleCircleIntersections(c1, r1, c2, r2)).toHaveLength(2);
        },
      ),
      { numRuns: 2000 },
    );
  });
});
