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
