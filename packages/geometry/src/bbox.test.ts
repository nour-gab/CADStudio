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
