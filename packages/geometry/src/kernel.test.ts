import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  bboxOf,
  bulgeOf,
  curveLength,
  distanceTo,
  fromBulge,
  paramOf,
  pointAt,
  reverse,
  sideOf,
  sizeOf,
  split,
  TAU,
} from "./curve";
import { chamferSolve, filletSolve } from "./fillet";
import { type Hit, intersect } from "./intersect";
import { offset, offsetChain } from "./offset";
import type { Primitive } from "./primitive";
import { orient2d } from "./tolerance";
import { distance, type Vec2 } from "./vec2";

/** FUZZ_RUNS=100000 pnpm --filter @cadweb/geometry fuzz runs the long version. */
const RUNS = Number(process.env.FUZZ_RUNS ?? 300);

const num = fc.integer({ min: -50_000, max: 50_000 }).map((i) => i / 1000);
const pt = fc.tuple(num, num) as fc.Arbitrary<Vec2>;
const rad = fc.integer({ min: 100, max: 40_000 }).map((i) => i / 1000);
const angle = fc.double({ min: -Math.PI, max: Math.PI, noNaN: true });
const sweep = fc.double({ min: 0.1, max: TAU, noNaN: true }).chain((s) => fc.constantFrom(s, -s));

const arbSegment = fc.record({ kind: fc.constant("segment" as const), a: pt, b: pt });
const arbCircle = fc.record({ kind: fc.constant("circle" as const), c: pt, r: rad });
const arbArc = fc.record({
  kind: fc.constant("arc" as const),
  c: pt,
  r: rad,
  start: angle,
  sweep,
});
const arbEllipse = fc.record({
  kind: fc.constant("ellipse" as const),
  c: pt,
  major: fc.tuple(angle, rad).map(([a, r]): Vec2 => [r * Math.cos(a), r * Math.sin(a)]),
  ratio: fc.double({ min: 0.2, max: 1, noNaN: true }),
  start: angle,
  sweep,
});
const arbAnalytic: fc.Arbitrary<Primitive> = fc.oneof(arbSegment, arbCircle, arbArc);
const arbPrim: fc.Arbitrary<Primitive> = fc.oneof(arbSegment, arbCircle, arbArc, arbEllipse);

const sample = (p: Primitive, n: number): Vec2[] =>
  Array.from({ length: n + 1 }, (_, i) => pointAt(p, i / n));

/** Proper crossings of two polylines, with the sine of the crossing angle. */
const polylineCrossings = (A: Vec2[], B: Vec2[]): { x: Vec2; sin: number }[] => {
  const out: { x: Vec2; sin: number }[] = [];
  for (let i = 0; i + 1 < A.length; i++)
    for (let j = 0; j + 1 < B.length; j++) {
      const [p, p2, q, q2] = [A[i], A[i + 1], B[j], B[j + 1]] as [Vec2, Vec2, Vec2, Vec2];
      const r: Vec2 = [p2[0] - p[0], p2[1] - p[1]];
      const s: Vec2 = [q2[0] - q[0], q2[1] - q[1]];
      const den = r[0] * s[1] - r[1] * s[0];
      if (den === 0) continue;
      const qp: Vec2 = [q[0] - p[0], q[1] - p[1]];
      const t = (qp[0] * s[1] - qp[1] * s[0]) / den;
      const u = (qp[0] * r[1] - qp[1] * r[0]) / den;
      if (t < 0 || t > 1 || u < 0 || u > 1) continue;
      const sin = Math.abs(den) / (Math.hypot(...r) * Math.hypot(...s));
      out.push({ x: [p[0] + r[0] * t, p[1] + r[1] * t], sin });
    }
  return out;
};

const points = (hits: Hit[]): Vec2[] =>
  hits.flatMap((h) => (h.kind === "overlap" ? [h.p, h.q] : [h.p]));

describe("intersect: differential against a dense sampler", () => {
  it("every hit is on both curves; every clear crossing of the samples is a hit", () => {
    fc.assert(
      fc.property(arbPrim, arbPrim, (a, b) => {
        const size = Math.max(sizeOf(a), sizeOf(b));
        const hits = intersect(a, b);
        for (const h of hits) {
          if (h.kind === "overlap") continue;
          expect(distanceTo(a, h.p)).toBeLessThan(1e-6 * size);
          expect(distanceTo(b, h.p)).toBeLessThan(1e-6 * size);
          expect(distance(pointAt(a, h.ta), h.p)).toBeLessThan(1e-6 * size);
          expect(distance(pointAt(b, h.tb), h.p)).toBeLessThan(1e-6 * size);
        }
        // completeness: where the sampled curves cross at a clear angle, the curves cross nearby
        const M = 200;
        const found = points(hits);
        for (const c of polylineCrossings(sample(a, M), sample(b, M))) {
          if (c.sin < 0.05) continue; // grazing: the samples may cross where the curves only touch
          const near = found.some((p) => distance(p, c.x) < 1e-2 * size);
          expect(near, `missed a crossing near ${c.x}`).toBe(true);
        }
      }),
      { numRuns: RUNS },
    );
  });

  it("is symmetric: intersect(b, a) is intersect(a, b) with the parameters swapped", () => {
    fc.assert(
      fc.property(arbPrim, arbPrim, (a, b) => {
        const ab = intersect(a, b);
        const ba = intersect(b, a);
        expect(ba).toHaveLength(ab.length);
        const size = Math.max(sizeOf(a), sizeOf(b));
        for (const h of ab)
          expect(points(ba).some((p) => distance(p, h.p) < 1e-6 * size)).toBe(true);
      }),
      { numRuns: RUNS },
    );
  });

  it("is invariant under translation and uniform scale (1e-6 to 1e6)", () => {
    const k = fc.constantFrom(1e-6, 1e-3, 1, 1e3, 1e6);
    const move = (p: Primitive, s: number, d: Vec2): Primitive => {
      const f = (x: Vec2): Vec2 => [x[0] * s + d[0], x[1] * s + d[1]];
      if (p.kind === "segment" || p.kind === "infinite") return { ...p, a: f(p.a), b: f(p.b) };
      if (p.kind === "ellipse") return { ...p, c: f(p.c), major: [p.major[0] * s, p.major[1] * s] };
      return { ...p, c: f(p.c), r: p.r * s };
    };
    fc.assert(
      fc.property(arbAnalytic, arbAnalytic, k, pt, (a, b, s, d0) => {
        const d: Vec2 = [d0[0] * s, d0[1] * s];
        const base = intersect(a, b).filter((h) => h.kind === "cross");
        const moved = intersect(move(a, s, d), move(b, s, d)).filter((h) => h.kind === "cross");
        // crossings at a clear angle survive any scale; tangencies may legitimately flip
        expect(moved.length).toBe(base.length);
      }),
      { numRuns: RUNS },
    );
  });
});

describe("per-kind functions: properties", () => {
  it("pointAt(paramOf(x)) is x for points on the curve", () => {
    fc.assert(
      fc.property(arbPrim, fc.double({ min: 0, max: 1, noNaN: true }), (p, t) => {
        const x = pointAt(p, t);
        expect(distance(pointAt(p, paramOf(p, x)), x)).toBeLessThan(1e-7 * sizeOf(p));
      }),
      { numRuns: RUNS },
    );
  });

  it("split keeps the length and the ends; reverse swaps the ends; the bbox holds the curve", () => {
    fc.assert(
      fc.property(
        arbPrim,
        fc.array(fc.double({ min: 0, max: 1, noNaN: true }), { maxLength: 4 }),
        (p, ts) => {
          const pieces = split(p, ts);
          const total = pieces.reduce((s, q) => s + curveLength(q), 0);
          expect(Math.abs(total - curveLength(p))).toBeLessThan(1e-6 * Math.max(1, curveLength(p)));
          if (p.kind !== "circle") {
            const size = sizeOf(p);
            expect(distance(pointAt(pieces[0] as Primitive, 0), pointAt(p, 0))).toBeLessThan(
              1e-9 * size,
            );
            expect(distance(pointAt(pieces.at(-1) as Primitive, 1), pointAt(p, 1))).toBeLessThan(
              1e-9 * size,
            );
            expect(distance(pointAt(reverse(p), 0), pointAt(p, 1))).toBeLessThan(1e-9 * size);
          }
          const box = bboxOf(p);
          const pad = 1e-9 * sizeOf(p);
          for (const x of sample(p, 50)) {
            expect(x[0]).toBeGreaterThanOrEqual(box.minX - pad);
            expect(x[0]).toBeLessThanOrEqual(box.maxX + pad);
            expect(x[1]).toBeGreaterThanOrEqual(box.minY - pad);
            expect(x[1]).toBeLessThanOrEqual(box.maxY + pad);
          }
        },
      ),
      { numRuns: RUNS },
    );
  });

  it("offset by d then -d returns the curve; every offset point is d away", () => {
    const d = fc.integer({ min: 1, max: 99 }).map((i) => i / 1000);
    fc.assert(
      fc.property(arbAnalytic, d, fc.boolean(), (p, dist, left) => {
        const s = left ? dist : -dist;
        const [o] = offset(p, s);
        if (!o) return; // collapsed inward
        const [back] = offset(o, -s);
        for (const t of [0, 0.3, 1]) {
          expect(distance(pointAt(back as Primitive, t), pointAt(p, t))).toBeLessThan(
            1e-9 * sizeOf(p),
          );
          expect(Math.abs(distanceTo(p, pointAt(o, t)) - dist)).toBeLessThan(1e-9 * sizeOf(p));
        }
        // and on the asked side: left of the direction of travel for d > 0
        if (p.kind !== "circle") expect(sideOf(p, pointAt(o, 0.5))).toBe(left ? 1 : -1);
      }),
      { numRuns: RUNS },
    );
  });

  it("bulge and arc round-trip, ends exactly where the vertices are (within 1e-9)", () => {
    fc.assert(
      fc.property(pt, pt, fc.double({ min: -3, max: 3, noNaN: true }), (a, b, bulge) => {
        fc.pre(Math.abs(bulge) > 1e-3 && distance(a, b) > 1e-3);
        const arc = fromBulge(a, b, bulge);
        const size = Math.max(sizeOf(arc), 1);
        expect(distance(pointAt(arc, 0), a)).toBeLessThan(1e-9 * size);
        expect(distance(pointAt(arc, 1), b)).toBeLessThan(1e-9 * size);
        expect(Math.abs(bulgeOf(arc) - bulge)).toBeLessThan(1e-9 * Math.max(1, Math.abs(bulge)));
      }),
      { numRuns: RUNS },
    );
  });
});

describe("intersect: named tough cases", () => {
  const circle = (c: Vec2, r: number): Primitive => ({ kind: "circle", c, r });
  const seg = (a: Vec2, b: Vec2): Primitive => ({ kind: "segment", a, b });
  const arc = (c: Vec2, r: number, start: number, sw: number): Primitive => ({
    kind: "arc",
    c,
    r,
    start,
    sweep: sw,
  });

  it("tangent circles touch once, outside and inside, at any size", () => {
    for (const k of [1e-6, 1, 1e6]) {
      const out = intersect(circle([0, 0], 5 * k), circle([10 * k, 0], 5 * k));
      expect(out.map((h) => h.kind)).toEqual(["touch"]);
      const inside = intersect(circle([0, 0], 5 * k), circle([2 * k, 0], 3 * k));
      expect(inside.map((h) => h.kind)).toEqual(["touch"]);
    }
  });

  it("a line tangent to a circle touches once", () => {
    expect(intersect(seg([-10, 5], [10, 5]), circle([0, 0], 5)).map((h) => h.kind)).toEqual([
      "touch",
    ]);
  });

  it("collinear segments overlap over a range; end to end they touch", () => {
    const [h] = intersect(seg([0, 0], [10, 0]), seg([5, 0], [20, 0]));
    expect(h).toMatchObject({ kind: "overlap", ta: [0.5, 1], tb: [0, 1 / 3] });
    expect(intersect(seg([0, 0], [10, 0]), seg([10, 0], [20, 0])).map((h) => h.kind)).toEqual([
      "touch",
    ]);
  });

  it("arcs on the same circle overlap over their shared angles, through angle 0", () => {
    const a = arc([0, 0], 1, -0.5, 1); // -0.5 .. 0.5 rad
    const b = arc([0, 0], 1, 0, 1); // 0 .. 1 rad
    const [h] = intersect(a, b);
    expect(h?.kind).toBe("overlap");
    if (h?.kind !== "overlap") return;
    expect(h.ta[0]).toBeCloseTo(0.5, 9);
    expect(h.ta[1]).toBeCloseTo(1, 9);
    expect(h.tb[0]).toBeCloseTo(0, 9);
    expect(h.tb[1]).toBeCloseTo(0.5, 9);
    // a clockwise arc on the same circle overlaps the same way
    expect(intersect(a, arc([0, 0], 1, 1, -1))[0]?.kind).toBe("overlap");
  });

  it("an arc through angle 0 meets the x axis there", () => {
    const hits = intersect(arc([0, 0], 1, -0.2, 0.4), seg([0, 0], [2, 0]));
    expect(hits).toHaveLength(1);
    expect(hits[0]?.kind === "cross" && hits[0].ta).toBeCloseTo(0.5, 9);
  });

  it("near-parallel segments (1e-12 rad) give at most one hit and no NaN", () => {
    const h = intersect(seg([0, 0], [1, 0]), seg([0, -1e-13], [1, 1e-12 - 1e-13]));
    expect(h.length).toBeLessThanOrEqual(1);
    for (const x of points(h)) expect(Number.isFinite(x[0]) && Number.isFinite(x[1])).toBe(true);
  });

  it("a 50 m wall drawn in mm: a 1 mm notch still meets it, a 1e-4 mm gap does not", () => {
    const wall = seg([0, 0], [50_000, 0]);
    expect(intersect(wall, seg([25_000, -1], [25_000, 1]))).toHaveLength(1);
    expect(intersect(wall, seg([25_000, 1e-4], [25_000, 1]))).toHaveLength(0);
  });

  it("extension: a segment reaches a line it would meet if longer", () => {
    const a = seg([0, 0], [1, 0]);
    const b = seg([5, -1], [5, 1]);
    expect(intersect(a, b)).toHaveLength(0);
    const [h] = intersect(a, b, { extendA: true });
    expect(h?.kind === "cross" && h.ta).toBeCloseTo(5, 12);
  });

  it("an ellipse meets its axis at its vertices and touches a line at its top", () => {
    const e: Primitive = {
      kind: "ellipse",
      c: [0, 0],
      major: [10, 0],
      ratio: 0.5,
      start: 0,
      sweep: TAU,
    };
    const across = intersect(e, seg([-20, 0], [20, 0]));
    expect(across.map((h) => h.kind)).toEqual(["cross", "cross"]);
    expect(across.map((h) => Math.round(Math.abs(h.p[0])))).toEqual([10, 10]);
    const top = intersect(e, seg([-20, 5], [20, 5]));
    expect(top.map((h) => h.kind)).toEqual(["touch"]);
    expect(top[0]?.p[0]).toBeCloseTo(0, 5);
  });
});

describe("orient2d", () => {
  it("is exact where floating point is not", () => {
    expect(orient2d([0, 0], [1, 1], [3, 3])).toBe(0);
    const ulp = 2 ** -51;
    expect(orient2d([0, 0], [1, 1], [3, 3 + 3 * ulp])).toBeGreaterThan(0);
    expect(orient2d([0, 0], [1, 1], [3, 3 - 3 * ulp])).toBeLessThan(0);
    // classic failure of the naive formula: points almost on the line through two far points
    const a: Vec2 = [12, 12];
    const b: Vec2 = [24, 24];
    expect(orient2d(a, b, [0.5, 0.5])).toBe(0);
    expect(Math.sign(orient2d(a, b, [0.5 + 2 ** -53, 0.5]))).toBe(-1);
  });
});

describe("offsetChain: joins", () => {
  const seg = (a: Vec2, b: Vec2): Primitive => ({ kind: "segment", a, b });
  const ends = (ps: Primitive[]) => ps.map((p) => [pointAt(p, 0), pointAt(p, 1)]);
  const close = (a: unknown, b: unknown) =>
    expect(
      JSON.stringify(a, (_, v) => (typeof v === "number" ? Math.round(v * 1e9) / 1e9 + 0 : v)),
    ).toBe(JSON.stringify(b));

  it("an L offset inside gets a sharp inner corner, outside an extended corner", () => {
    const L = [seg([0, 0], [10, 0]), seg([10, 0], [10, 10])];
    close(ends(offsetChain(L, 1)), [
      [
        [0, 1],
        [9, 1],
      ],
      [
        [9, 1],
        [9, 10],
      ],
    ]);
    close(ends(offsetChain(L, -1)), [
      [
        [0, -1],
        [11, -1],
      ],
      [
        [11, -1],
        [11, 10],
      ],
    ]);
  });

  it("a closed square offset inward stays a closed square", () => {
    const sq = [
      seg([0, 0], [10, 0]),
      seg([10, 0], [10, 10]),
      seg([10, 10], [0, 10]),
      seg([0, 10], [0, 0]),
    ];
    const out = offsetChain(sq, 1, true);
    expect(out).toHaveLength(4);
    const xs = out.flatMap((p) => [pointAt(p, 0), pointAt(p, 1)]);
    for (const x of xs)
      for (const v of x) expect([1, 9].some((w) => Math.abs(v - w) < 1e-9)).toBe(true);
  });

  it("a piece shorter than the offset between two inner corners is eaten", () => {
    // a lying U, 0.5 wide, offset inward by 1: the 0.5 end would run backwards, so it goes
    const chain = [seg([0, 0], [10, 0]), seg([10, 0], [10, 0.5]), seg([10, 0.5], [0, 0.5])];
    const out = offsetChain(chain, 1);
    const backwards = out.filter((p) => p.kind === "segment" && p.a[0] === 9 && p.b[0] === 9);
    expect(backwards).toEqual([]);
    expect(offsetChain(chain, -1)).toHaveLength(3); // outside, nothing is eaten
  });

  it("a polyline with a bulge arc keeps tangent joins", () => {
    const chain = [seg([0, 0], [10, 0]), fromBulge([10, 0], [10, 10], 1), seg([10, 10], [0, 10])];
    const out = offsetChain(chain, -1);
    expect(out).toHaveLength(3);
    for (let i = 1; i < out.length; i++)
      expect(
        distance(pointAt(out[i - 1] as Primitive, 1), pointAt(out[i] as Primitive, 0)),
      ).toBeLessThan(1e-9);
  });
});

describe("filletSolve and chamferSolve", () => {
  const seg = (a: Vec2, b: Vec2): Primitive => ({ kind: "segment", a, b });
  const a = seg([0, 0], [10, 0]);
  const b = seg([0, 0], [0, 10]);

  it("fillets a right angle where it was picked", () => {
    const f = filletSolve(a, b, 2, [5, 0], [0, 5]);
    expect(f.ok).toBe(true);
    if (!f.ok || f.arc?.kind !== "arc") return;
    expect(f.arc.c[0]).toBeCloseTo(2, 12);
    expect(f.arc.c[1]).toBeCloseTo(2, 12);
    expect(f.ta).toBeCloseTo(0.2, 12);
    expect(f.tb).toBeCloseTo(0.2, 12);
    expect(Math.abs(f.arc.sweep)).toBeCloseTo(Math.PI / 2, 12);
  });

  it("the corner of crossing lines is chosen by the picks", () => {
    const h = seg([-10, 0], [10, 0]);
    const v = seg([0, -10], [0, 10]);
    const f = filletSolve(h, v, 1, [-5, 0], [0, 5]); // keep the left half and the upper half
    expect(f.ok && f.arc?.kind === "arc" && f.arc.c).toEqual([-1, 1]);
  });

  it("refuses a radius the lines can't hold, and handles parallel lines with a half circle", () => {
    expect(filletSolve(a, b, 20, [5, 0], [0, 5])).toEqual({
      ok: false,
      reason: "radius too large",
    });
    const f = filletSolve(seg([0, 0], [10, 0]), seg([0, 4], [10, 4]), 99, [9, 0], [9, 4]);
    expect(f.ok && f.arc?.kind === "arc" && [f.arc.c, f.arc.r]).toEqual([[10, 2], 2]);
  });

  it("radius 0 is the sharp corner, extending lines that stop short", () => {
    const f = filletSolve(seg([2, 0], [10, 0]), seg([0, 3], [0, 10]), 0, [5, 0], [0, 5]);
    expect(f).toMatchObject({ ok: true, arc: null, pa: [0, 0] });
  });

  it("fillets a line and a circle tangent to both", () => {
    const c: Primitive = { kind: "circle", c: [5, 5], r: 2 };
    const line = seg([0, 0], [10, 0]);
    // the gap is 3: radius 1 can't reach both, radius 2 can
    expect(filletSolve(line, c, 1, [1, 0], [5, 3])).toEqual({
      ok: false,
      reason: "radius too large",
    });
    const f = filletSolve(line, c, 2, [1, 0], [5, 3]);
    expect(f.ok).toBe(true);
    if (!f.ok || f.arc?.kind !== "arc") return;
    expect(f.arc.c[1]).toBeCloseTo(2, 9); // 2 above the line
    expect(Math.abs(distance(f.arc.c, [5, 5]) - 4)).toBeLessThan(1e-9); // 2 outside the circle
  });

  it("chamfers by two distances; too long a distance is refused", () => {
    const c = chamferSolve(a, b, 2, 3, [5, 0], [0, 5]);
    expect(c).toMatchObject({ ok: true, pa: [2, 0], pb: [0, 3] });
    expect(chamferSolve(a, b, 20, 3, [5, 0], [0, 5])).toEqual({
      ok: false,
      reason: "distance too large",
    });
    expect(chamferSolve(a, seg([0, 1], [10, 1]), 1, 1, [5, 0], [5, 1])).toEqual({
      ok: false,
      reason: "parallel",
    });
  });
});

describe("infinite lines (XLINE, RAY)", () => {
  const xl: Primitive = { kind: "infinite", a: [0, 0], b: [1, 0], ray: false };
  const ray: Primitive = { ...xl, ray: true };
  const circle: Primitive = { kind: "circle", c: [-10, 0], r: 2 };

  it("an xline meets a circle far behind its base; a ray does not", () => {
    expect(intersect(xl, circle).map((h) => h.p)).toEqual([
      [-12, 0],
      [-8, 0],
    ]);
    expect(intersect(ray, circle)).toEqual([]);
    expect(intersect(circle, ray)).toEqual([]);
  });

  it("crosses a segment beyond b, with the segment parameter unbounded", () => {
    const seg: Primitive = { kind: "segment", a: [50, -1], b: [50, 1] };
    const [h] = intersect(ray, seg);
    expect(h?.kind === "cross" && h.ta).toBe(50);
  });

  it("projects without clamping (a ray clamps at its base) and is unbounded in its bbox", () => {
    expect(paramOf(xl, [-7, 3])).toBe(-7);
    expect(paramOf(ray, [-7, 3])).toBe(0);
    expect(bboxOf(ray)).toEqual({ minX: 0, minY: 0, maxX: Infinity, maxY: 0 });
    expect(bboxOf(xl).minX).toBe(-Infinity);
  });

  it("offsets to a parallel line of the same kind", () => {
    expect(offset(ray, 2)).toEqual([{ kind: "infinite", a: [0, 2], b: [1, 2], ray: true }]);
  });
});

describe("offsetChain: OFFSETGAPTYPE (Step 26)", () => {
  const square: Primitive[] = [
    { kind: "segment", a: [0, 0], b: [10, 0] },
    { kind: "segment", a: [10, 0], b: [10, 10] },
    { kind: "segment", a: [10, 10], b: [0, 10] },
    { kind: "segment", a: [0, 10], b: [0, 0] },
  ];
  it("0 extends to sharp corners; 1 rounds them about the old vertex; 2 chamfers them d from it", () => {
    expect(offsetChain(square, -2, true, 0)).toHaveLength(4);
    const round = offsetChain(square, -2, true, 1);
    const arcs = round.filter((p) => p.kind === "arc");
    expect(round).toHaveLength(8);
    expect(arcs.map((a) => (a.kind === "arc" ? [a.c, a.r] : null))).toEqual(
      expect.arrayContaining([
        [[10, 0], 2],
        [[10, 10], 2],
        [[0, 10], 2],
        [[0, 0], 2],
      ]),
    );
    const cut = offsetChain(square, -2, true, 2);
    expect(cut).toHaveLength(8);
    // every chamfer line is exactly 2 from its corner, and the chain stays connected
    for (const p of cut) {
      if (
        p.kind !== "segment" ||
        Math.abs(p.a[0] - p.b[0]) < 1e-9 ||
        Math.abs(p.a[1] - p.b[1]) < 1e-9
      )
        continue;
      const corner = square
        .map((q) => pointAt(q, 1))
        .reduce((m, v) => (distanceTo(p, v) < distanceTo(p, m) ? v : m));
      expect(distanceTo(p, corner)).toBeCloseTo(2, 9);
    }
    cut.forEach((p, i) => {
      const next = cut[(i + 1) % cut.length] as Primitive;
      expect(distanceTo(next, pointAt(p, 1))).toBeLessThan(1e-9);
    });
    // an inside offset has no gaps to fill: the same as type 0
    expect(offsetChain(square, 2, true, 1)).toEqual(offsetChain(square, 2, true, 0));
  });
});
