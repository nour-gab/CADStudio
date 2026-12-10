import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type BBox, bboxContainsPoint } from "./bbox";
import { clipSegmentToBox, distancePointToSegment, segmentIntersectsBox } from "./segment";
import { distance, lerp, type Vec2 } from "./vec2";

const box: BBox = { minX: 0, minY: 0, maxX: 10, maxY: 10 };

describe("segmentIntersectsBox: examples", () => {
  it.each<[string, Vec2, Vec2, boolean]>([
    ["fully inside", [1, 1], [9, 9], true],
    ["crossing through", [-5, 5], [15, 5], true],
    ["one end inside", [5, 5], [50, 50], true],
    ["touching a corner", [-1, 11], [1, 9], true],
    ["ending exactly on an edge", [-5, 5], [0, 5], true],
    ["entirely to the left", [-5, 0], [-1, 10], false],
    ["diagonal whose bbox overlaps but which misses", [8, 15], [15, 8], false],
    ["a point inside", [3, 3], [3, 3], true],
    ["a point outside", [30, 3], [30, 3], false],
  ])("%s", (_, a, b, expected) => {
    expect(segmentIntersectsBox(a, b, box)).toBe(expected);
    expect(segmentIntersectsBox(b, a, box)).toBe(expected); // direction doesn't matter
  });

  it("is exact at endpoints: a box 1e-17 beyond the end is not touched", () => {
    const above: BBox = { minX: -1, minY: 1e-17, maxX: 1, maxY: 1 };
    expect(segmentIntersectsBox([0, -1], [0, 0], above)).toBe(false);
  });
});

// A 0.001 grid: no subnormals, where lerp itself can't land on its own endpoints.
const n = fc.integer({ min: -50_000, max: 50_000 }).map((i) => i / 1000);
const pt = fc.tuple(n, n) as fc.Arbitrary<Vec2>;
const arbBox = fc.tuple(pt, pt).map(([p, q]) => ({
  minX: Math.min(p[0], q[0]),
  minY: Math.min(p[1], q[1]),
  maxX: Math.max(p[0], q[0]),
  maxY: Math.max(p[1], q[1]),
}));

describe("segmentIntersectsBox: properties", () => {
  it("if any point of the segment is inside the box, it intersects", () => {
    fc.assert(
      fc.property(pt, pt, arbBox, fc.double({ min: 0, max: 1, noNaN: true }), (a, b, bx, t) => {
        // shrink by a rounding margin: a sample computed by lerp is only approximately on the segment
        const m = 1e-9;
        const inner = {
          minX: bx.minX + m,
          minY: bx.minY + m,
          maxX: bx.maxX - m,
          maxY: bx.maxY - m,
        };
        if (bboxContainsPoint(inner, lerp(a, b, t)))
          expect(segmentIntersectsBox(a, b, bx)).toBe(true);
      }),
      { numRuns: 2000 },
    );
  });

  it("if it intersects, a dense sample of the segment comes within a hair of the box", () => {
    fc.assert(
      fc.property(pt, pt, arbBox, (a, b, bx) => {
        fc.pre(segmentIntersectsBox(a, b, bx));
        const grown = {
          minX: bx.minX - 0.2,
          minY: bx.minY - 0.2,
          maxX: bx.maxX + 0.2,
          maxY: bx.maxY + 0.2,
        };
        const samples = Array.from({ length: 1001 }, (_, i) => lerp(a, b, i / 1000));
        expect(samples.some((s) => bboxContainsPoint(grown, s))).toBe(true);
      }),
      { numRuns: 2000 },
    );
  });
});

describe("clipSegmentToBox", () => {
  it("returns the visible piece, and ends that are inside as the same numbers", () => {
    expect(clipSegmentToBox([-5, 5], [15, 5], box)).toEqual([
      [0, 5],
      [10, 5],
    ]);
    const a: Vec2 = [1, 1];
    const b: Vec2 = [9, 9];
    const [p, q] = clipSegmentToBox(a, b, box) ?? [];
    expect(p).toBe(a); // identity, not just equality: chains of clipped pieces join with ===
    expect(q).toBe(b);
    expect(clipSegmentToBox([8, 15], [15, 8], box)).toBeNull();
  });

  it("a 50 m wall seen at 1000 px/mm keeps only screen-sized coordinates", () => {
    const screen = { minX: -4, minY: -4, maxX: 1604, maxY: 1004 };
    const piece = clipSegmentToBox([-24_999_627.9, 500], [25_000_372.1, 500], screen);
    expect(piece).toEqual([
      [-4, 500],
      [1604, 500],
    ]);
  });

  it("decides exactly like segmentIntersectsBox, stays inside the box and on the segment", () => {
    fc.assert(
      fc.property(pt, pt, arbBox, (a, b, bx) => {
        const piece = clipSegmentToBox(a, b, bx);
        expect(piece !== null).toBe(segmentIntersectsBox(a, b, bx));
        if (!piece) return;
        const scale = 1 + Math.max(...[...a, ...b].map(Math.abs));
        for (const p of piece) {
          expect(bboxContainsPoint(bx, p)).toBe(true);
          expect(distancePointToSegment(p, a, b)).toBeLessThan(1e-9 * scale);
        }
      }),
      { numRuns: 2000 },
    );
  });

  it("keeps every point of the segment that is inside the box (nothing visible is cut off)", () => {
    fc.assert(
      fc.property(pt, pt, arbBox, fc.double({ min: 0, max: 1, noNaN: true }), (a, b, bx, t) => {
        const s = lerp(a, b, t);
        fc.pre(bboxContainsPoint(bx, s));
        const piece = clipSegmentToBox(a, b, bx);
        expect(piece).not.toBeNull();
        const [p, q] = piece as [Vec2, Vec2];
        const scale = 1 + Math.max(...[...a, ...b].map(Math.abs));
        expect(distancePointToSegment(s, p, q)).toBeLessThan(1e-9 * scale);
        expect(distance(p, q)).toBeLessThanOrEqual(distance(a, b) * (1 + 1e-12));
      }),
      { numRuns: 2000 },
    );
  });
});
