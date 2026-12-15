import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  add,
  anchoredTranslation,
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

describe("anchoredTranslation: the anchor lands exactly", () => {
  // Grid points across scales, like real drawings: mm parts, metre plans, survey coordinates.
  const gridNum = fc.oneof(
    fc.integer({ min: -1_000_000, max: 1_000_000 }).map((n) => n / 1000),
    fc.integer({ min: -1_000_000, max: 1_000_000 }).map((n) => 4.2e9 + n / 1000),
    fc.integer({ min: -1_000_000, max: 1_000_000 }).map((n) => n * 1e-9),
  );
  const gridPoint = fc.tuple(gridNum, gridNum);

  it("the naive p + (to - from) misses `to` for many pairs (why this function exists)", () => {
    expect(add([0.403, 0], sub([7.684, 0], [0.403, 0]))[0]).toBe(7.684000000000001);
    expect(anchoredTranslation([0.403, 0], [7.684, 0])([0.403, 0])).toEqual([7.684, 0]);
  });

  it("from lands exactly on to, at every scale", () => {
    fc.assert(
      fc.property(gridPoint, gridPoint, (from, to) => {
        expect(anchoredTranslation(from, to)(from)).toEqual(to);
      }),
      { numRuns: 2000 },
    );
  });

  it("a point sharing one coordinate with the anchor lands exactly on that line", () => {
    fc.assert(
      fc.property(gridPoint, gridPoint, gridNum, (from, to, y) => {
        // e.g. the other end of a vertical edge through the base point stays on the target's x
        expect(anchoredTranslation(from, to)([from[0], y])[0]).toBe(to[0]);
      }),
    );
  });

  it("every other point moves by to - from, as a plain translation", () => {
    fc.assert(
      fc.property(gridPoint, gridPoint, gridPoint, (from, to, p) => {
        fc.pre(p[0] !== from[0] && p[1] !== from[1]);
        expect(anchoredTranslation(from, to)(p)).toEqual(add(p, sub(to, from)));
      }),
    );
  });

  it("with from = [0, 0] it is exactly a displacement by `to`", () => {
    fc.assert(
      fc.property(point, point, (to, p) => {
        expect(anchoredTranslation([0, 0], to)(p)).toEqual(add(p, to));
      }),
    );
  });
});

describe("reflection (Step 27)", () => {
  it("stays a conformal mirror for very long and very short lines (no overflow)", async () => {
    const { isConformal, reflection } = await import("./transform");
    for (const [a, b] of [
      [
        [0, 0],
        [0, 1e308],
      ],
      [
        [0, 0],
        [1e-170, 1e-170],
      ],
    ] as const) {
      const t = reflection(a, b);
      expect(isConformal(t)).toBe(true);
      expect(t.linear.every(Number.isFinite)).toBe(true);
    }
  });
});
