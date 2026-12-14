import { arcParam, distance, normAngle, TAU, type Vec2 } from "@cadweb/geometry";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type ArcDef,
  arc3P,
  arcStartCenterAngle,
  arcStartCenterEnd,
  arcStartCenterLength,
  arcStartEndAngle,
  arcStartEndDirection,
  arcStartEndRadius,
  circleTtr,
  circleTtt,
  type Tangent,
  touchPoint,
} from "./solvers";

const at = (a: ArcDef, ang: number): Vec2 => [
  a.c[0] + a.r * Math.cos(ang),
  a.c[1] + a.r * Math.sin(ang),
];
const sweep = (a: ArcDef) => normAngle(a.end - a.start) || TAU;
const near = (p: Vec2, q: Vec2, tol = 1e-9) =>
  distance(p, q) <= tol * Math.max(1, Math.hypot(...q));
/** Is p on the arc (on its circle, within its counter-clockwise run)? */
const onArc = (a: ArcDef, p: Vec2) =>
  Math.abs(distance(a.c, p) - a.r) <= 1e-9 * Math.max(1, a.r) &&
  arcParam(a.start, sweep(a), Math.atan2(p[1] - a.c[1], p[0] - a.c[0])) <= 1 + 1e-9;
/** The arc runs from s to e in the drawing direction: s is its start (ccw) or its end (cw). */
const ends = (a: ArcDef): [Vec2, Vec2] => [at(a, a.start), at(a, a.end)];

const pt = fc.tuple(
  fc.integer({ min: -100, max: 100 }),
  fc.integer({ min: -100, max: 100 }),
) as fc.Arbitrary<Vec2>;

describe("arc solvers: named cases", () => {
  it("3P: counter-clockwise or clockwise as the middle point says; collinear has none", () => {
    const ccw = arc3P([10, 0], [0, 10], [-10, 0]);
    expect(ccw).toMatchObject({ c: [0, 0], r: 10 });
    expect(ends(ccw as ArcDef)[0][0]).toBeCloseTo(10, 12);
    const cw = arc3P([10, 0], [0, -10], [-10, 0]) as ArcDef;
    expect(onArc(cw, [0, -10])).toBe(true);
    expect(onArc(cw, [0, 10])).toBe(false);
    expect(arc3P([0, 0], [1, 1], [2, 2])).toBeNull();
  });

  it("start, center, end / angle / length", () => {
    const sce = arcStartCenterEnd([10, 0], [0, 0], [0, 5]) as ArcDef;
    expect(sce.r).toBe(10);
    expect(sweep(sce)).toBeCloseTo(Math.PI / 2, 12);
    const sca = arcStartCenterAngle([10, 0], [0, 0], -Math.PI / 2) as ArcDef; // clockwise
    expect(onArc(sca, [0, -10])).toBe(true);
    const minor = arcStartCenterLength([10, 0], [0, 0], 10 * Math.SQRT2) as ArcDef;
    expect(sweep(minor)).toBeCloseTo(Math.PI / 2, 12);
    const major = arcStartCenterLength([10, 0], [0, 0], -10 * Math.SQRT2) as ArcDef;
    expect(sweep(major)).toBeCloseTo((3 * Math.PI) / 2, 12);
    expect(arcStartCenterLength([10, 0], [0, 0], 21)).toBeNull(); // longer than the diameter
  });

  it("start, end / angle / direction / radius", () => {
    const half = arcStartEndAngle([10, 0], [-10, 0], Math.PI) as ArcDef;
    expect(half.c[0]).toBeCloseTo(0, 12);
    expect(half.c[1]).toBeCloseTo(0, 12);
    expect(onArc(half, [0, 10])).toBe(true); // counter-clockwise from (10, 0)
    const halfCw = arcStartEndAngle([10, 0], [-10, 0], -Math.PI) as ArcDef;
    expect(onArc(halfCw, [0, -10])).toBe(true);
    const dir = arcStartEndDirection([10, 0], [-10, 0], Math.PI / 2) as ArcDef; // leaves going up
    expect(onArc(dir, [0, 10])).toBe(true);
    expect(arcStartEndDirection([0, 0], [10, 0], 0)).toBeNull(); // straight ahead: a line
    const small = arcStartEndRadius([10, 0], [0, 10], 10) as ArcDef;
    expect(sweep(small)).toBeCloseTo(Math.PI / 2, 12);
    const big = arcStartEndRadius([10, 0], [0, 10], -10) as ArcDef;
    expect(sweep(big)).toBeCloseTo((3 * Math.PI) / 2, 12);
    expect(arcStartEndRadius([0, 0], [30, 0], 10)).toBeNull();
  });
});

describe("arc solvers: properties", () => {
  it("every construction passes through its defining points", () => {
    fc.assert(
      fc.property(pt, pt, pt, (s, m, e) => {
        const a = arc3P(s, m, e);
        if (!a) return;
        for (const p of [s, m, e]) expect(onArc(a, p)).toBe(true);
      }),
    );
    fc.assert(
      fc.property(pt, pt, fc.double({ min: -6.2, max: 6.2, noNaN: true }), (s, e, ang) => {
        fc.pre(Math.abs(ang) > 1e-3 && distance(s, e) > 0);
        const a = arcStartEndAngle(s, e, ang) as ArcDef;
        expect(onArc(a, s) && onArc(a, e)).toBe(true);
        expect(sweep(a)).toBeCloseTo(Math.abs(ang), 9);
        // counter-clockwise starts at s; clockwise ends at s
        expect(near(ang > 0 ? ends(a)[0] : ends(a)[1], s, 1e-9)).toBe(true);
      }),
    );
    fc.assert(
      fc.property(pt, pt, fc.double({ min: 0, max: 6.28, noNaN: true }), (s, e, dir) => {
        const a = arcStartEndDirection(s, e, dir);
        if (!a) return;
        expect(onArc(a, s) && onArc(a, e)).toBe(true);
        // tangent at s is the direction: the radius at s is perpendicular to it
        const rad: Vec2 = [s[0] - a.c[0], s[1] - a.c[1]];
        expect(Math.abs(rad[0] * Math.cos(dir) + rad[1] * Math.sin(dir))).toBeLessThan(
          1e-9 * Math.max(1, a.r),
        );
      }),
    );
  });
});

describe("circle solvers", () => {
  const line = (a: Vec2, b: Vec2): Tangent => ({ kind: "line", a, b });
  it("Ttr between two perpendicular lines: the corner the picks point at", () => {
    const x = line([0, 0], [100, 0]);
    const y = line([0, 0], [0, 100]);
    expect(circleTtr(x, [5, 0], y, [0, 5], 5)).toEqual({ c: [5, 5], r: 5 });
    const other = circleTtr(x, [-5, 0], y, [0, -5], 5);
    expect(other?.c[0]).toBeCloseTo(-5, 12);
    expect(other?.c[1]).toBeCloseTo(-5, 12);
    expect(circleTtr(line([0, 0], [1, 0]), [0, 0], line([0, 10], [1, 10]), [0, 10], 2)).toBeNull();
  });

  it("Ttr from a line to a circle touches both", () => {
    const t1 = line([-50, 0], [50, 0]);
    const t2: Tangent = { kind: "circle", c: [0, 30], r: 10 };
    expect(circleTtr(t1, [-8, 0], t2, [-7, 25], 6)).toBeNull(); // the gap is 20: too small
    const c = circleTtr(t1, [-13, 0], t2, [-7, 25], 12);
    expect(c).not.toBeNull();
    if (!c) return;
    expect(c.c[1]).toBeCloseTo(12, 9); // above the line, outside the circle
    expect(distance(c.c, [0, 30])).toBeCloseTo(22, 9);
    expect(c.c[0]).toBeLessThan(0); // the left one, where the picks are
    expect(distance(touchPoint(t1, c.c), [-13, 0])).toBeLessThan(1);
  });

  it("Ttt of a triangle's sides is its incircle", () => {
    const [A, B, C]: Vec2[] = [
      [0, 0],
      [40, 0],
      [0, 30],
    ];
    const c = circleTtt(
      [line(A as Vec2, B as Vec2), line(B as Vec2, C as Vec2), line(C as Vec2, A as Vec2)],
      [
        [20, 0],
        [20, 15],
        [0, 15],
      ],
    );
    expect(c?.r).toBeCloseTo(10, 9); // (a + b - c) / 2 for a 30-40-50 right triangle
    expect(c?.c[0]).toBeCloseTo(10, 9);
    expect(c?.c[1]).toBeCloseTo(10, 9);
  });
});
