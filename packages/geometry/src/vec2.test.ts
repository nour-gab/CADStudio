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
