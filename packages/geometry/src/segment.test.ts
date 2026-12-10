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

describe("segment: tolerances are relative to scale", () => {
  it("finds a crossing between tiny segments (0.00001 units long)", () => {
    const hit = segmentIntersection([0, 0], [1e-5, 1e-5], [0, 1e-5], [1e-5, 0]);
    expect(hit && nearlyEqual(hit, [5e-6, 5e-6], 1e-12)).toBe(true);
  });

  it("finds a crossing at survey coordinates (millions of units from the origin)", () => {
    const [x, y] = [2_541_807, 7_103_452];
    const hit = segmentIntersection([x, y], [x + 10, y + 10], [x, y + 10], [x + 10, y]);
    expect(hit && nearlyEqual(hit, [x + 5, y + 5], 1e-6)).toBe(true);
  });

  it("property: scaling the input by k scales the intersection by k", () => {
    // A grid of 0.001 in the unit square: after scaling, lengths span 1e-9 to 1e9 (every real
    // drawing), without subnormal floats like 1e-160 that no CAD input contains.
    const unit = fc.integer({ min: -1000, max: 1000 }).map((n) => n / 1000);
    const pt = fc.tuple(unit, unit);
    const k = fc.constantFrom(1e-6, 1e-3, 1, 1e3, 1e6);
    fc.assert(
      fc.property(pt, pt, pt, pt, k, (a1, a2, b1, b2, s) => {
        const base = segmentIntersection(a1, a2, b1, b2);
        fc.pre(base !== null);
        const sc = (p: readonly [number, number]): [number, number] => [p[0] * s, p[1] * s];
        const scaled = segmentIntersection(sc(a1), sc(a2), sc(b1), sc(b2));
        expect(scaled).not.toBeNull();
        expect(distance(scaled as [number, number], sc(base as [number, number]))).toBeLessThan(
          1e-6 * s,
        );
      }),
      { numRuns: 2000 },
    );
  });
});

describe("distancePointToSegment (allocation-free)", () => {
  it("is BIT-IDENTICAL to distance(p, closestPointOnSegment(p, a, b))", () => {
    fc.assert(
      fc.property(point, point, point, (p, a, b) => {
        expect(distancePointToSegment(p, a, b)).toBe(distance(p, closestPointOnSegment(p, a, b)));
      }),
      { numRuns: 5000 },
    );
  });
});
