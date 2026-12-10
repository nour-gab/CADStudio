import { type Drawing, defaultRegistry as reg } from "@cadweb/doc-model";
import {
  createCircle,
  createLayer,
  createLine,
  createPolyline,
  createRectangle,
  type Engine,
  updateLayer,
} from "@cadweb/engine";
import { arbActions, createTestEngine, freshEngine, runAction } from "@cadweb/engine/testkit";
import {
  distance,
  intersectPrimitives,
  nearlyEqual,
  type Primitive,
  segmentIntersection,
  type Vec2,
} from "@cadweb/geometry";
import { arbVec2 } from "@cadweb/testing";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { SpatialIndex } from "../spatial/spatial-index";
import { SNAP_TIE, Snapper } from "./snapper";
import type { SnapContext, SnapKind, SnapResult } from "./types";

const wire = (engine: Engine) => {
  const index = new SpatialIndex();
  index.rebuild(engine.doc);
  engine.subscribe(({ record, doc }) => index.applyCommit(record, doc));
  const ctx = (cursor: Vec2, tolerance = 1, gridSize = 0): SnapContext => ({
    cursor,
    tolerance,
    doc: engine.doc,
    index,
    registry: reg,
    gridSize,
  });
  return { index, ctx };
};
const setup = () => {
  const engine = createTestEngine();
  return { engine, ...wire(engine) };
};
const only = (...kinds: SnapKind[]) => new Snapper(kinds);
const ids = (e: Engine) => Object.keys(e.doc.entities).sort();

describe("Snapper: each kind", () => {
  it("endpoint within tolerance, nothing outside it", () => {
    const { engine, ctx } = setup();
    engine.execute(createLine({ a: [0, 0], b: [100, 0] }));
    expect(only("endpoint").snap(ctx([0.5, 0.5]))).toMatchObject({
      point: [0, 0],
      kind: "endpoint",
    });
    expect(only("endpoint").snap(ctx([5, 5]))).toBeNull();
  });

  it("midpoints, centres and quadrants", () => {
    const { engine, ctx } = setup();
    engine.execute(createLine({ a: [0, 0], b: [100, 0] }));
    engine.execute(createCircle({ c: [50, 50], r: 10 }));
    expect(only("midpoint").snap(ctx([50.2, 0.2]))).toMatchObject({
      point: [50, 0],
      kind: "midpoint",
    });
    expect(only("center").snap(ctx([49.8, 50.1]))).toMatchObject({
      point: [50, 50],
      kind: "center",
    });
    expect(only("quadrant").snap(ctx([50.3, 59.8]))).toMatchObject({
      point: [50, 60],
      kind: "quadrant",
    });
  });

  it("where two lines cross, with both entities as refs", () => {
    const { engine, ctx } = setup();
    engine.execute(createLine({ a: [0, 0], b: [10, 10] }));
    engine.execute(createLine({ a: [0, 10], b: [10, 0] }));
    const r = only("intersection").snap(ctx([5.3, 4.8]));
    expect(r?.kind).toBe("intersection");
    expect(nearlyEqual(r?.point as Vec2, [5, 5])).toBe(true);
    expect(r?.refs).toEqual(ids(engine));
  });

  it("where a line crosses a circle, and where two circles cross (bolt circles, construction)", () => {
    const { engine, ctx } = setup();
    engine.execute(createCircle({ c: [0, 0], r: 5 }));
    engine.execute(createLine({ a: [-10, 3], b: [10, 3] })); // crosses at (±4, 3)
    engine.execute(createCircle({ c: [8, 0], r: 5 })); // crosses the first at (4, ±3)
    expect(nearlyEqual(only("intersection").snap(ctx([-4.2, 3.1]))?.point as Vec2, [-4, 3])).toBe(
      true,
    );
    expect(nearlyEqual(only("intersection").snap(ctx([4.1, -2.8]))?.point as Vec2, [4, -3])).toBe(
      true,
    );
  });

  it("a polyline crossing ITSELF snaps at the crossing, but its own corners are not crossings", () => {
    const { engine, ctx } = setup();
    engine.execute(
      createPolyline({
        pts: [
          [0, 0],
          [10, 10],
          [10, 0],
          [0, 10],
        ],
      }),
    ); // a bow tie: crosses at (5, 5)
    engine.execute(createRectangle({ origin: [20, 0], width: 10, height: 10 }));
    expect(nearlyEqual(only("intersection").snap(ctx([5.2, 5.1]))?.point as Vec2, [5, 5])).toBe(
      true,
    );
    expect(only("intersection").snap(ctx([10.1, 9.9]))).toBeNull(); // a corner of the bow tie
    expect(only("intersection").snap(ctx([20.1, 0.1]))).toBeNull(); // a corner of the rectangle
  });

  it("the grid, as a fallback only", () => {
    const { engine, ctx } = setup();
    engine.execute(createLine({ a: [3, 3], b: [100, 3] }));
    expect(new Snapper().snap(ctx([13, 27], 1, 10))).toMatchObject({
      point: [10, 30],
      kind: "grid",
      refs: [],
    });
    expect(new Snapper().snap(ctx([3.4, 3.4], 1, 10))).toMatchObject({
      point: [3, 3],
      kind: "endpoint",
    });
    expect(new Snapper().snap(ctx([13, 27], 1, 0))).toBeNull(); // gridSize 0 = grid off
    // a grid point CLOSER than the endpoint still loses: the grid is only a fallback
    engine.execute(createLine({ a: [53.5, 53.5], b: [90, 90] }));
    expect(new Snapper().snap(ctx([53.1, 53.1], 1, 1))).toMatchObject({
      point: [53.5, 53.5],
      kind: "endpoint",
    });
  });
});

describe("Snapper: ranking", () => {
  it("the NEAREST snap wins: a short line's midpoint is reachable (the tutorial's strict priority made it impossible)", () => {
    const { engine, ctx } = setup();
    engine.execute(createLine({ a: [0, 0], b: [1, 0] })); // 1 unit long, tolerance 1: both ends are in range
    expect(new Snapper().snap(ctx([0.5, 0.05], 1))).toMatchObject({
      point: [0.5, 0],
      kind: "midpoint",
    });
  });

  it("at the SAME point, the kind priority decides: a corner that is also a crossing is an endpoint", () => {
    const { engine, ctx } = setup();
    engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    engine.execute(createLine({ a: [0, 0], b: [0, 10] }));
    engine.execute(createLine({ a: [-5, -5], b: [5, 5] })); // passes through (0, 0) too
    expect(new Snapper().snap(ctx([0.2, 0.1]))?.kind).toBe("endpoint");
  });

  it("in a dense spot (100 lines), the crossing under the cursor is still found", () => {
    const { engine, ctx } = setup();
    for (let i = 0; i < 100; i++) engine.execute(createLine({ a: [i, -50], b: [i, 50] })); // 100 verticals
    engine.execute(createLine({ a: [-10, 7], b: [110, 7] })); // the newest: one horizontal
    // The tutorial paired the first 40 ids: the horizontal (newest) was never considered.
    const r = only("intersection").snap(ctx([73.2, 7.1], 0.5));
    expect(nearlyEqual(r?.point as Vec2, [73, 7])).toBe(true);
  });

  it("with more curves in reach than the cap, the NEAREST are kept, not the oldest", () => {
    const { engine, ctx } = setup();
    // 70 verticals 0.01 apart, all within reach of the cursor (zoomed out over a hatch-like area)
    for (let i = 0; i < 70; i++) engine.execute(createLine({ a: [i / 100, -1], b: [i / 100, 1] }));
    engine.execute(createLine({ a: [-1, 0.003], b: [2, 0.003] })); // the newest, right under the cursor
    const r = only("intersection").snap(ctx([0.351, 0.003], 1));
    expect(nearlyEqual(r?.point as Vec2, [0.35, 0.003])).toBe(true);
  });
});

describe("Snapper: layers and settings", () => {
  it("hidden layers don't snap; LOCKED layers do (you may snap to what you may not edit)", () => {
    const { engine, ctx } = setup();
    engine.execute(createLayer({ name: "hidden" }));
    engine.execute(createLayer({ name: "locked" }));
    const [, hidden, locked] = engine.doc.layerOrder as [string, string, string];
    engine.execute(updateLayer({ id: hidden, set: { visible: false } }));
    engine.execute(updateLayer({ id: locked, set: { locked: true } }));
    engine.execute(createLine({ a: [0, 0], b: [10, 0], layerId: hidden }));
    engine.execute(createLine({ a: [50, 0], b: [60, 0], layerId: locked }));
    expect(only("endpoint").snap(ctx([0, 0]))).toBeNull();
    expect(only("endpoint").snap(ctx([50, 0]))?.kind).toBe("endpoint");
  });

  it("nothing enabled, nothing snaps; toggling works at runtime", () => {
    const { engine, ctx } = setup();
    engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    expect(only().snap(ctx([0, 0]))).toBeNull();
    const s = only("endpoint");
    s.toggle("endpoint", false);
    expect(s.snap(ctx([0, 0]))).toBeNull();
    s.toggle("endpoint");
    expect(s.snap(ctx([0, 0]))?.kind).toBe("endpoint");
  });
});

// ---------- properties: the snapper must equal a brute-force search over EVERY entity ----------

const PRIORITY: Record<SnapKind, number> = {
  endpoint: 0,
  intersection: 1,
  midpoint: 2,
  center: 3,
  quadrant: 4,
  grid: 9,
};

/** Every object-snap candidate, from every visible entity, no index, no pruning, no cap. */
const bruteCandidates = (doc: Drawing, cursor: Vec2, tol: number) => {
  const visible = Object.values(doc.entities)
    .filter((e) => doc.layers[e.layerId]?.visible)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const out: { point: Vec2; kind: SnapKind; refs: string[] }[] = [];
  for (const e of visible)
    for (const sp of reg.snapPoints(e)) out.push({ point: sp.point, kind: sp.kind, refs: [e.id] });
  const prims = visible.flatMap((e) => reg.primitives(e).map((p) => ({ id: e.id, p })));
  const sharesEnd = (a: Primitive, b: Primitive) =>
    a.kind === "segment" &&
    b.kind === "segment" &&
    [a.a, a.b].some((u) => [b.a, b.b].some((v) => u[0] === v[0] && u[1] === v[1]));
  for (let i = 0; i < prims.length; i++)
    for (let j = i + 1; j < prims.length; j++) {
      const a = prims[i] as (typeof prims)[number];
      const b = prims[j] as (typeof prims)[number];
      if (a.id === b.id && sharesEnd(a.p, b.p)) continue;
      const refs = [...new Set([a.id, b.id])].sort();
      for (const x of intersectPrimitives(a.p, b.p))
        out.push({ point: x, kind: "intersection", refs });
    }
  return out.filter((c) => distance(c.point, cursor) <= tol);
};

/** The ranking rule written out independently: nearest, then (among ties) priority, x, y. */
const bruteSnap = (doc: Drawing, cursor: Vec2, tol: number): SnapResult | null => {
  const cs = bruteCandidates(doc, cursor, tol).map((c) => ({
    ...c,
    distance: distance(c.point, cursor),
  }));
  if (!cs.length) return null;
  const min = Math.min(...cs.map((c) => c.distance));
  const best = cs
    .filter((c) => c.distance <= min + tol * SNAP_TIE)
    .sort(
      (a, b) =>
        PRIORITY[a.kind] - PRIORITY[b.kind] ||
        a.distance - b.distance ||
        a.point[0] - b.point[0] ||
        a.point[1] - b.point[1],
    )[0];
  return best ?? null;
};

const arbOffset = fc.tuple(
  fc.double({ min: -3, max: 3, noNaN: true }),
  fc.double({ min: -3, max: 3, noNaN: true }),
);

describe("Snapper: properties (random sessions with layers, hide/lock, undo, redo)", () => {
  it("equals a brute-force search over every entity: same point, kind and refs", () => {
    fc.assert(
      fc.property(
        arbActions,
        fc.nat(),
        arbOffset,
        fc.double({ min: 0.01, max: 5, noNaN: true }),
        (actions, pick, [ox, oy], tol) => {
          const { engine } = freshEngine();
          const { ctx } = wire(engine);
          for (const a of actions) runAction(engine, a);
          // Aim near something interesting: any snap point or crossing in the drawing.
          const anchors = bruteCandidates(engine.doc, [0, 0], Number.POSITIVE_INFINITY).map(
            (c) => c.point,
          );
          fc.pre(anchors.length > 0);
          const a = anchors[pick % anchors.length] as Vec2;
          const cursor: Vec2 = [a[0] + ox * tol, a[1] + oy * tol];
          const got = new Snapper().snap(ctx(cursor, tol));
          const want = bruteSnap(engine.doc, cursor, tol);
          if (!want) expect(got).toBeNull();
          else {
            expect(got?.kind).toBe(want.kind);
            expect(got?.point).toEqual(want.point);
            expect(got?.refs).toEqual(want.refs);
          }
        },
      ),
      { numRuns: 400 },
    );
  });

  it("an object snap is never farther from the cursor than the tolerance", () => {
    fc.assert(
      fc.property(
        arbActions,
        arbVec2,
        fc.double({ min: 0.1, max: 50, noNaN: true }),
        (actions, cursor, tol) => {
          const { engine } = freshEngine();
          const { ctx } = wire(engine);
          for (const a of actions) runAction(engine, a);
          const r = new Snapper().snap(ctx(cursor, tol));
          if (r) expect(r.distance).toBeLessThanOrEqual(tol);
        },
      ),
    );
  });

  it("a live index and a reloaded one give the identical snap (reproducible sessions)", () => {
    fc.assert(
      fc.property(arbActions, fc.nat(), arbOffset, (actions, pick, [ox, oy]) => {
        const { engine } = freshEngine();
        const live = wire(engine);
        for (const a of actions) runAction(engine, a);
        const reloaded = new SpatialIndex();
        reloaded.rebuild(engine.doc);
        const anchors = Object.values(engine.doc.entities).flatMap((e) =>
          reg.snapPoints(e).map((s) => s.point),
        );
        fc.pre(anchors.length > 0);
        const a = anchors[pick % anchors.length] as Vec2;
        const c = live.ctx([a[0] + ox, a[1] + oy], 2);
        expect(new Snapper().snap(c)).toEqual(new Snapper().snap({ ...c, index: reloaded }));
      }),
    );
  });

  it("two crossing lines always snap at their crossing", () => {
    fc.assert(
      fc.property(arbVec2, arbVec2, arbVec2, arbVec2, (a1, a2, b1, b2) => {
        const x = segmentIntersection(a1, a2, b1, b2);
        fc.pre(x !== null);
        const { engine, ctx } = setup();
        engine.execute(createLine({ a: a1, b: a2 }));
        engine.execute(createLine({ a: b1, b: b2 }));
        const r = only("intersection").snap(ctx([(x as Vec2)[0] + 0.01, (x as Vec2)[1] - 0.01], 1));
        expect(nearlyEqual(r?.point as Vec2, x as Vec2, 1e-6)).toBe(true);
      }),
    );
  });

  it("grid snapping is idempotent and always within half a cell", () => {
    fc.assert(
      fc.property(arbVec2, fc.double({ min: 0.5, max: 100, noNaN: true }), (cursor, size) => {
        const { ctx } = setup();
        const p = (only("grid").snap(ctx(cursor, 1, size)) as SnapResult).point;
        const again = (only("grid").snap(ctx(p, 1, size)) as SnapResult).point;
        expect(nearlyEqual(again, p, 1e-6 * Math.max(1, size))).toBe(true);
        expect(Math.abs(p[0] - cursor[0])).toBeLessThanOrEqual(size / 2 + 1e-6);
        expect(Math.abs(p[1] - cursor[1])).toBeLessThanOrEqual(size / 2 + 1e-6);
      }),
    );
  });
});
