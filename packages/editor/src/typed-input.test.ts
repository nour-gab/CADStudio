import { distance, type Vec2 } from "@cadweb/geometry";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { resolveAlias } from "./aliases";
import { directionDeg, parseTypedPoint } from "./typed-input";

const point = (text: string, last: Vec2 = [100, 50]) => {
  const r = parseTypedPoint(text, last);
  return r?.ok ? r.point : r;
};

describe("parseTypedPoint: examples", () => {
  it("absolute", () => {
    expect(point("10,20")).toEqual([10, 20]);
    expect(point(" -3.5 , 4 ")).toEqual([-3.5, 4]);
  });
  it("numbers with a sign, a leading dot or an exponent (survey coordinates)", () => {
    expect(point("+5,.5")).toEqual([5, 0.5]);
    expect(point("4.2e9,-1E-3")).toEqual([4.2e9, -0.001]);
    expect(point("7.,0")).toEqual([7, 0]);
  });
  it("relative to the last point, and @ alone is the last point", () => {
    expect(point("@5,-3")).toEqual([105, 47]);
    expect(point("@ 5 , -3")).toEqual([105, 47]);
    expect(point("@")).toEqual([100, 50]);
  });
  it("polar along the axes is EXACT (Math.cos(π/2) is 6e-17, not 0)", () => {
    expect(point("@10<90", [0.1, 0.2])).toEqual([0.1, 10.2]);
    expect(point("@10<-90", [3, 3])).toEqual([3, -7]);
    expect(point("@10<450", [0, 0])).toEqual([0, 10]);
    expect(point("@4<60", [0, 0])?.valueOf()).toMatchObject([2, expect.any(Number)]);
  });
  it("point-shaped text that overflows is an error, not a point and not a command", () => {
    expect(parseTypedPoint("1e999,0", [0, 0])).toEqual({
      ok: false,
      message: "coordinates out of range",
    });
    expect(parseTypedPoint("@1e308,0", [1e308, 0])).toMatchObject({ ok: false });
  });
  it("returns null for anything that is not a point", () => {
    for (const bad of [
      "",
      "line",
      "1,",
      ",2",
      "@@1,2",
      "1 2",
      "@5",
      "10<45",
      "1,2,3",
      "e3,1",
      "1e,2",
      ".,1",
    ]) {
      expect(parseTypedPoint(bad, [0, 0]), bad).toBeNull();
    }
  });
});

describe("parseTypedPoint: properties", () => {
  it("polar entry lands the typed distance away from the last point", () => {
    fc.assert(
      fc.property(
        fc.tuple(
          fc.double({ min: -100, max: 100, noNaN: true }),
          fc.double({ min: -100, max: 100, noNaN: true }),
        ),
        fc.integer({ min: 1, max: 1000 }),
        fc.integer({ min: -720, max: 720 }),
        (last, d, deg) => {
          const p = point(`@${d}<${deg}`, last as Vec2) as Vec2;
          expect(distance(p, last as Vec2)).toBeCloseTo(d, 6);
        },
      ),
    );
  });

  it("at multiples of 90°, polar entry keeps one coordinate exactly (lines stay truly orthogonal)", () => {
    const grid = fc.integer({ min: -1_000_000, max: 1_000_000 }).map((n) => n / 1000);
    fc.assert(
      fc.property(
        fc.tuple(grid, grid),
        fc.integer({ min: 1, max: 10_000 }),
        fc.integer({ min: -8, max: 8 }),
        (last, d, k) => {
          const p = point(`@${d}<${k * 90}`, last) as Vec2;
          const axis = ((k % 2) + 2) % 2 === 0 ? 1 : 0; // horizontal keeps y, vertical keeps x
          expect(p[axis]).toBe(last[axis]);
        },
      ),
    );
  });

  it("every direction is a unit vector, and the exact table agrees with cos/sin", () => {
    for (let deg = -720; deg <= 720; deg += 15) {
      const [x, y] = directionDeg(deg);
      expect(Math.hypot(x, y)).toBeCloseTo(1, 15);
      expect(x).toBeCloseTo(Math.cos((deg * Math.PI) / 180), 14);
      expect(y).toBeCloseTo(Math.sin((deg * Math.PI) / 180), 14);
    }
  });

  it("relative entry is just a shift of the last point", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -999, max: 999 }),
        fc.integer({ min: -999, max: 999 }),
        (dx, dy) => {
          expect(point(`@${dx},${dy}`, [10, 20])).toEqual([10 + dx, 20 + dy]);
        },
      ),
    );
  });
});

describe("resolveAlias", () => {
  it("maps short and long names, ignoring case and spaces", () => {
    expect(resolveAlias("L")).toEqual({ kind: "tool", id: "line" });
    expect(resolveAlias(" REC ")).toEqual({ kind: "tool", id: "rect" });
    expect(resolveAlias("Undo")).toEqual({ kind: "undo" });
    expect(resolveAlias("erase")).toEqual({ kind: "delete" });
  });
  it("returns null for unknown names", () => {
    expect(resolveAlias("banana")).toBeNull();
    expect(resolveAlias("constructor")).toBeNull(); // not an inherited property of the table
    expect(resolveAlias("toString")).toBeNull();
    expect(resolveAlias("__proto__")).toBeNull();
  });
});
