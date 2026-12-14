import { type Entity, EntitySchema, defaultRegistry as reg } from "@cadweb/doc-model";
import { arbEntity, arbVec2 } from "@cadweb/testing";
import fc from "fast-check";
import { describe, expect, it } from "vitest";

const close = (a: readonly number[], b: readonly number[], tol: number) =>
  a.every((v, i) => Math.abs(v - (b[i] as number)) <= tol * Math.max(1, Math.abs(v)));

describe("grips", () => {
  it("a grip dragged onto itself changes nothing (within rounding)", () => {
    fc.assert(
      fc.property(arbEntity, fc.nat(), (e, k) => {
        const gs = reg.grips(e);
        const i = k % gs.length;
        const patch = reg.stretchGrip(e, i, gs[i] as readonly [number, number]);
        if (!patch) return; // a degenerate entity (zero-length piece) may refuse
        const next = { ...e, ...patch } as Entity;
        reg.grips(next).forEach((g, j) => {
          expect(close(g, gs[j] as readonly number[], 1e-6), `${e.type} grip ${j}`).toBe(true);
        });
      }),
    );
  });

  it("endpoints, vertices and centres land exactly where they are dragged; results are valid", () => {
    fc.assert(
      fc.property(arbEntity, fc.nat(), arbVec2, (e, k, to) => {
        const i = k % reg.grips(e).length;
        const patch = reg.stretchGrip(e, i, to);
        if (!patch) return;
        const next = { ...e, ...patch } as Entity;
        expect(EntitySchema.safeParse(next).success).toBe(true);
        const exact =
          i === 0 || (e.type === "line" && i === 2) || (e.type === "polyline" && i < e.pts.length);
        if (exact) expect(reg.grips(next)[i]).toEqual(to);
      }),
    );
  });

  it("examples: line midpoint moves the line; circle quadrant sets the radius; arc end re-bends", () => {
    const base = { id: "x", layerId: "0" };
    expect(reg.stretchGrip({ ...base, type: "line", a: [0, 0], b: [10, 0] }, 1, [5, 5])).toEqual({
      a: [0, 5],
      b: [10, 5],
    });
    expect(reg.stretchGrip({ ...base, type: "circle", c: [0, 0], r: 1 }, 2, [-3, 4])).toEqual({
      r: 5,
    });
    const arc = <{ r: number; end: number } | null>(
      reg.stretchGrip(
        { ...base, type: "arc", c: [0, 0], r: 10, start: 0, end: Math.PI },
        3,
        [0, -10],
      )
    );
    expect(arc?.r).toBeCloseTo(10); // the end went round the same circle: start 0, through 90°, to 270°
    expect(arc?.end).toBeCloseTo((3 * Math.PI) / 2);
    expect(
      reg.stretchGrip(
        { ...base, type: "ellipse", c: [0, 0], major: [10, 0], ratio: 0.5, start: 0, end: 0 },
        2,
        [0, 20],
      ),
    ).toBeNull();
  });
});
