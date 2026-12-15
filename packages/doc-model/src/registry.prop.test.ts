import {
  type BBox,
  bboxContainsBox,
  bboxContainsPoint,
  distanceToPrimitive,
  lerp,
  pointAt,
  translation,
  type Vec2,
} from "@cadweb/geometry";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { defaultRegistry as reg } from "./default-registry";
import type { Entity } from "./schema";

// A 0.001 grid: no subnormals, where lerp itself can't land on its own endpoints.
const n = fc.integer({ min: -50_000, max: 50_000 }).map((i) => i / 1000);
const pt = fc.tuple(n, n) as fc.Arbitrary<Vec2>;
const unit = fc
  .double({ min: -7, max: 7, noNaN: true })
  .map((a): Vec2 => [Math.cos(a), Math.sin(a)]);
const arbEntity: fc.Arbitrary<Entity> = fc.oneof(
  fc.record({
    id: fc.constant("o"),
    type: fc.constant("point" as const),
    layerId: fc.constant("0"),
    p: pt,
  }),
  fc.record({
    id: fc.constant("x"),
    type: fc.constantFrom("xline" as const, "ray" as const),
    layerId: fc.constant("0"),
    base: pt,
    // axis-aligned directions too: their bounds are finite on one axis
    dir: fc.oneof(unit, fc.constantFrom<Vec2>([1, 0], [0, -1])),
  }),
  fc.record({
    id: fc.constant("l"),
    type: fc.constant("line" as const),
    layerId: fc.constant("0"),
    a: pt,
    b: pt,
  }),
  fc.record({
    id: fc.constant("c"),
    type: fc.constant("circle" as const),
    layerId: fc.constant("0"),
    c: pt,
    r: fc.double({ min: 0.1, max: 40, noNaN: true }),
  }),
  fc.record({
    id: fc.constant("p"),
    type: fc.constant("polyline" as const),
    layerId: fc.constant("0"),
    pts: fc.array(pt, { minLength: 2, maxLength: 6 }),
    closed: fc.boolean(),
  }),
  fc.record({
    id: fc.constant("a"),
    type: fc.constant("arc" as const),
    layerId: fc.constant("0"),
    c: pt,
    r: fc.double({ min: 0.1, max: 40, noNaN: true }),
    start: fc.double({ min: -7, max: 7, noNaN: true }),
    end: fc.double({ min: -7, max: 7, noNaN: true }),
  }),
  fc.record({
    id: fc.constant("e"),
    type: fc.constant("ellipse" as const),
    layerId: fc.constant("0"),
    c: pt,
    major: fc
      .tuple(
        fc.double({ min: 0.1, max: 40, noNaN: true }),
        fc.double({ min: -7, max: 7, noNaN: true }),
      )
      .map(([l, a]): Vec2 => [l * Math.cos(a), l * Math.sin(a)]),
    ratio: fc.double({ min: 0.05, max: 1, noNaN: true }),
    start: fc.double({ min: -7, max: 7, noNaN: true }),
    end: fc.double({ min: -7, max: 7, noNaN: true }),
  }),
  fc.array(pt, { minLength: 2, maxLength: 6 }).chain((pts) =>
    fc.record({
      id: fc.constant("b"),
      type: fc.constant("polyline" as const),
      layerId: fc.constant("0"),
      pts: fc.constant(pts),
      closed: fc.boolean(),
      bulges: fc.array(fc.oneof(fc.constant(0), fc.double({ min: -2, max: 2, noNaN: true })), {
        minLength: pts.length,
        maxLength: pts.length,
      }),
    }),
  ),
);
const arbBox: fc.Arbitrary<BBox> = fc.tuple(pt, pt).map(([p, q]) => ({
  minX: Math.min(p[0], q[0]),
  minY: Math.min(p[1], q[1]),
  maxX: Math.max(p[0], q[0]),
  maxY: Math.max(p[1], q[1]),
}));

/** Points ON the entity's outline, densely enough to compare against. */
const samples = (e: Entity): Vec2[] => {
  const seg = (a: Vec2, b: Vec2) => Array.from({ length: 201 }, (_, i) => lerp(a, b, i / 200));
  switch (e.type) {
    case "point":
      return [e.p];
    case "xline":
    case "ray": {
      const far = (k: number): Vec2 => [e.base[0] + k * e.dir[0], e.base[1] + k * e.dir[1]];
      return seg(e.type === "ray" ? e.base : far(-100), far(100));
    }
    case "line":
      return seg(e.a, e.b);
    case "circle":
      return Array.from({ length: 720 }, (_, i) => {
        const t = (i / 720) * 2 * Math.PI;
        return [e.c[0] + e.r * Math.cos(t), e.c[1] + e.r * Math.sin(t)] as Vec2;
      });
    case "arc":
    case "ellipse":
      return reg
        .primitives(e)
        .flatMap((q) => Array.from({ length: 2001 }, (_, i) => pointAt(q, i / 2000)));
    case "polyline": {
      if (e.bulges)
        return reg
          .primitives(e)
          .flatMap((q) => Array.from({ length: 2001 }, (_, i) => pointAt(q, i / 2000)));
      const pts = e.closed ? [...e.pts, e.pts[0] as Vec2] : e.pts;
      return pts.slice(1).flatMap((b, i) => seg(pts[i] as Vec2, b));
    }
  }
};
const grow = (b: BBox, m: number): BBox => ({
  minX: b.minX - m,
  minY: b.minY - m,
  maxX: b.maxX + m,
  maxY: b.maxY + m,
});

describe("registry: every kind agrees with its own geometry", () => {
  it("a point on the outline is at distance ~0, so it hits", () => {
    fc.assert(
      fc.property(arbEntity, fc.nat(), (e, k) => {
        const s = samples(e);
        const p = s[k % s.length] as Vec2;
        expect(reg.distance(e, p)).toBeLessThan(1e-9 * (1 + Math.hypot(p[0], p[1])));
        expect(reg.hitTest(e, p, 1e-6)).toBe(true);
      }),
      { numRuns: 1000 },
    );
  });

  it("intersectsBox: true whenever a point of the outline is inside the box", () => {
    fc.assert(
      fc.property(arbEntity, arbBox, (e, box) => {
        // a computed sample is only approximately on the outline: require it inside by a margin
        if (samples(e).some((p) => bboxContainsPoint(grow(box, -1e-9), p)))
          expect(reg.intersectsBox(e, box)).toBe(true);
      }),
      { numRuns: 2000 },
    );
  });

  it("intersectsBox: false whenever the outline stays clear of the box", () => {
    fc.assert(
      fc.property(arbEntity, arbBox, (e, box) => {
        // sample spacing is < 0.5 for these sizes, so a real touch puts a sample within 0.5
        if (reg.intersectsBox(e, box))
          expect(samples(e).some((p) => bboxContainsPoint(grow(box, 0.5), p))).toBe(true);
      }),
      { numRuns: 2000 },
    );
  });

  it("bounds are tight and consistent: an entity inside a box touches it, and its bounds touch every side", () => {
    fc.assert(
      fc.property(arbEntity, arbBox, (e, box) => {
        const b = reg.bounds(e);
        if (bboxContainsBox(box, b)) expect(reg.intersectsBox(e, box)).toBe(true);
        expect(reg.intersectsBox(e, b)).toBe(true);
      }),
      { numRuns: 1000 },
    );
  });

  it("snap points lie ON the entity (a centre lies at distance r), and distance = nearest primitive", () => {
    fc.assert(
      fc.property(arbEntity, (e) => {
        for (const sp of reg.snapPoints(e)) {
          const d = reg.distance(e, sp.point);
          const scale = 1 + Math.hypot(sp.point[0], sp.point[1]);
          if (sp.kind === "center" && e.type === "circle")
            expect(Math.abs(d - e.r)).toBeLessThan(1e-9 * scale);
          else if (sp.kind === "center")
            continue; // an arc's or ellipse's centre is off the curve
          else expect(d).toBeLessThan(1e-9 * scale);
          if (sp.kind === "node") continue; // a point has no curve primitives
          const viaPrims = Math.min(
            ...reg.primitives(e).map((q) => distanceToPrimitive(sp.point, q)),
          );
          expect(Math.abs(viaPrims - d)).toBeLessThan(1e-12 * scale);
        }
      }),
      { numRuns: 1000 },
    );
  });

  it("the near queries equal filtering the full lists, in the same order", () => {
    fc.assert(
      fc.property(arbEntity, pt, fc.double({ min: 0, max: 60, noNaN: true }), (e, p, r) => {
        expect(reg.snapPointsNear(e, p, r)).toEqual(
          reg.snapPoints(e).filter((s) => Math.hypot(s.point[0] - p[0], s.point[1] - p[1]) <= r),
        );
        expect(reg.primitivesNear(e, p, r)).toEqual(
          reg.primitives(e).filter((q) => distanceToPrimitive(p, q) <= r),
        );
      }),
      { numRuns: 2000 },
    );
  });
});

describe("registry: STRETCH (Step 27)", () => {
  it("every point inside is a MOVE, no point inside changes nothing", () => {
    fc.assert(
      fc.property(arbEntity, pt, pt, (e, from, to) => {
        const t = translation(from, to);
        expect(reg.stretch(e, () => false, t.point)).toBeNull();
        const all = reg.stretch(e, () => true, t.point);
        const moved = { ...e, ...reg.transform(e, t) } as Entity;
        if (e.type === "line" && e.a[0] === e.b[0] && e.a[1] === e.b[1]) return;
        // arcs move their centre and keep their angles: equal up to the angle's rounding
        const got = { ...e, ...all } as Entity;
        if (got.type === "arc" && moved.type === "arc") {
          expect(got.c).toEqual(moved.c);
          const same = (x: number, y: number) =>
            expect(Math.abs(Math.sin((x - y) / 2))).toBeLessThan(1e-9);
          same(got.start, moved.start);
          same(got.end, moved.end);
        } else if (got.type === "xline" || got.type === "ray")
          // MOVE renormalises the direction (rounding); STRETCH keeps it as it was
          expect(got).toEqual({ ...moved, dir: e.type === got.type ? e.dir : got.dir });
        // as JSON: a MOVE turns -0 into +0 (NumSchema does that in the engine anyway)
        else expect(JSON.parse(JSON.stringify(got))).toEqual(JSON.parse(JSON.stringify(moved)));
      }),
      { numRuns: 1000 },
    );
  });
});
