import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type BBox, bboxContainsPoint } from "./bbox";
import { segmentIntersectsBox } from "./segment";
import { lerp, type Vec2 } from "./vec2";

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
});

const n = fc.double({ min: -50, max: 50, noNaN: true, noDefaultInfinity: true });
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
        if (bboxContainsPoint(bx, lerp(a, b, t))) expect(segmentIntersectsBox(a, b, bx)).toBe(true);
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
