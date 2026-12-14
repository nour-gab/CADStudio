import { type Entity, defaultRegistry as reg } from "@cadweb/doc-model";
import { distanceTo, type Primitive, pointAt, sizeOf, type Vec2 } from "@cadweb/geometry";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { offsetShapes } from "../commands/offset";
import { curveOf, cutsOf, extendEnd, keptSpans, span } from "./curves";

/*
 * Step 26 properties of the TRIM, EXTEND and OFFSET geometry, on the pure functions the commands
 * call: what stays is on the original curve, the picked piece is gone, an extended end is on an
 * edge, an offset is at its distance.
 */

const n = fc.integer({ min: -50, max: 50 });
const pt = fc.tuple(n, n);
const line = fc
  .tuple(pt, pt)
  .filter(([a, b]) => a[0] !== b[0] || a[1] !== b[1])
  .map(([a, b]): Entity => ({ id: "x", layerId: "0", type: "line", a, b }));
const circle = fc
  .tuple(pt, fc.integer({ min: 1, max: 40 }))
  .map(([c, r]): Entity => ({ id: "x", layerId: "0", type: "circle", c, r }));
const pline = fc
  .tuple(fc.array(pt, { minLength: 3, maxLength: 6 }), fc.boolean())
  .filter(([pts]) =>
    pts.every((p, i) => i === 0 || p[0] !== pts[i - 1]?.[0] || p[1] !== pts[i - 1]?.[1]),
  )
  .map(([pts, closed]): Entity => ({ id: "x", layerId: "0", type: "polyline", pts, closed }));
const target = fc.oneof(line, circle, pline);
const edges = fc.array(fc.oneof(line, circle), { minLength: 1, maxLength: 5 });

const sample = (ps: readonly Primitive[]): Vec2[] =>
  ps.flatMap((p) => [0, 0.25, 0.5, 0.75, 1].map((t) => pointAt(p, t)));
const near = (x: Vec2, ps: readonly Primitive[]) => Math.min(...ps.map((p) => distanceTo(p, x)));

describe("Step 26 geometry properties", () => {
  it("TRIM: every kept piece lies on the original curve, and the picked point is gone", () => {
    fc.assert(
      fc.property(target, edges, fc.double({ min: 0, max: 1, noNaN: true }), (e, es, f) => {
        const c = curveOf(reg, e);
        if (!c) return;
        const cuts = cutsOf(
          c,
          es.flatMap((x) => reg.primitives(x)),
          false,
        );
        const u = c.lo + f * (c.hi - c.lo);
        const kept = keptSpans(
          c,
          cuts,
          (u0, u1) => (u >= u0 && u <= u1) || (c.closed && u + c.hi <= u1),
        );
        if (!Array.isArray(kept)) return;
        const scale = Math.max(...c.prims.map(sizeOf), 1);
        const pick = span(c, u, u)[0] ?? null; // the pick as a degenerate piece: its point
        const p = pick ? pointAt(pick, 0) : null;
        for (const [u0, u1] of kept) {
          const ps = span(c, u0, u1);
          for (const x of sample(ps)) expect(near(x, c.prims)).toBeLessThan(1e-9 * scale);
          // the picked point is on no kept piece, unless it sits right at a cut
          if (p && cuts.every((k) => Math.abs(k - u) > 1e-6 && Math.abs(k + c.hi - u) > 1e-6))
            expect(near(p, ps)).toBeGreaterThan(0);
        }
      }),
      { numRuns: 300 },
    );
  });

  it("EXTEND: the moved end lies on an edge and on the line it extends", () => {
    fc.assert(
      fc.property(line, edges, fc.boolean(), (e, es, atEnd) => {
        if (e.type !== "line") return;
        const c = curveOf(reg, e);
        if (!c) return;
        const prims = es.flatMap((x) => reg.primitives(x));
        const out = extendEnd(c, atEnd ? e.b : e.a, prims, false);
        if (!out) return;
        const s = out[0] as Extract<Primitive, { kind: "segment" }>;
        const moved = atEnd ? s.b : s.a;
        const scale = Math.max(...prims.map(sizeOf), sizeOf(s), 1);
        expect(near(moved, prims)).toBeLessThan(1e-9 * scale);
        // still on the original carrier, and the other end did not move
        const [a, b] = [e.a, e.b];
        const cross = (b[0] - a[0]) * (moved[1] - a[1]) - (b[1] - a[1]) * (moved[0] - a[0]);
        expect(Math.abs(cross)).toBeLessThan(1e-9 * scale * scale);
        expect(atEnd ? s.a : s.b).toEqual(atEnd ? e.a : e.b);
      }),
      { numRuns: 300 },
    );
  });

  it("OFFSET: a circle or a convex polygon's copy is d away; back by d is the original", () => {
    const convex = fc
      .tuple(pt, fc.integer({ min: 2, max: 30 }), fc.integer({ min: 2, max: 30 }), fc.boolean())
      .map(([o, w, h, cw]): Entity => {
        const pts: Vec2[] = [o, [o[0] + w, o[1]], [o[0] + w, o[1] + h], [o[0], o[1] + h]];
        // clockwise too: "left of the direction of travel" is then the outside
        return {
          id: "x",
          layerId: "0",
          type: "polyline",
          closed: true,
          pts: cw ? pts.reverse() : pts,
        };
      });
    fc.assert(
      fc.property(fc.oneof(circle, convex), fc.integer({ min: 1, max: 20 }), (e, d) => {
        const far: Vec2 = [1e4, 1e4]; // outside: the copy grows
        const [s] = offsetShapes(reg, e, far, d) ?? [];
        expect(s).toBeDefined();
        const copy = { ...s, id: "y", layerId: "0" } as unknown as Entity;
        const orig = reg.primitives(e);
        // nothing nearer than d; each side's middle exactly d away (OFFSETGAPTYPE 0 keeps the
        // corners sharp, so near them the copy is further than d)
        for (const p of reg.primitives(copy)) {
          for (const x of sample([p])) expect(near(x, orig)).toBeGreaterThan(d - 1e-9 * 1e4);
          expect(Math.abs(near(pointAt(p, 0.5), orig) - d)).toBeLessThan(1e-9 * 1e4);
        }
        // and back in by d (a point inside the copy, outside nothing): the original again
        const mid = (k: 0 | 1) =>
          e.type === "polyline" ? e.pts.reduce((sum, p) => sum + p[k], 0) / e.pts.length : 0;
        const centre: Vec2 = e.type === "circle" ? e.c : [mid(0), mid(1)];
        const [back] = offsetShapes(reg, copy, centre, d) ?? [];
        const again = reg.primitives({ ...back, id: "z", layerId: "0" } as unknown as Entity);
        for (const x of sample(again)) expect(near(x, orig)).toBeLessThan(1e-9 * 1e4);
      }),
      { numRuns: 200 },
    );
  });
});
