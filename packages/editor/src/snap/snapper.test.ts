import {
  type Acquired,
  ALL_SNAP_KINDS,
  type DraftSettings,
  draft,
  polarAngles,
  SNAP_TIE,
  type SnapContext,
  type SnapKind,
  Snapper,
  type SnapResult,
} from "@cadweb/commands";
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
  distanceToPrimitive,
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

const wire = (engine: Engine) => {
  const index = new SpatialIndex();
  index.rebuild(engine.doc);
  engine.subscribe(({ record, doc }) => index.applyCommit(record, doc));
  const ctx = (cursor: Vec2, tolerance = 1, gridSize = 0): SnapContext => ({
    cursor,
    tolerance,
    doc: engine.doc,
    search: (box) => index.search(box),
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
const ids = (e: Engine) => [...e.doc.entities.ids()].sort();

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
    engine.execute(createRectangle({ a: [20, 0], b: [30, 10] }));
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

const PRIORITY: Partial<Record<SnapKind, number>> = {
  endpoint: 0,
  intersection: 1,
  midpoint: 2,
  center: 3,
  quadrant: 4,
  grid: 9,
};

/** Every object-snap candidate, from every visible entity, no index, no pruning, no cap. */
const bruteCandidates = (doc: Drawing, cursor: Vec2, tol: number) => {
  const visible = doc.entities
    .values()
    .filter((e) => doc.layers[e.layerId]?.visible)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const out: { point: Vec2; kind: SnapKind; refs: string[]; rank?: number }[] = [];
  for (const e of visible)
    for (const sp of reg.snapPoints(e))
      if (ALL_SNAP_KINDS.includes(sp.kind))
        // node is off by default (OSMODE turns it on)
        out.push({ point: sp.point, kind: sp.kind, refs: [e.id] });
  // Step 24: a circle's (arc's, ellipse's) centre also snaps when the cursor is on the curve,
  // ranked just inside the aperture
  for (const e of visible)
    if (
      (e.type === "circle" || e.type === "arc" || e.type === "ellipse") &&
      reg.primitives(e).some((p) => distanceToPrimitive(cursor, p) <= tol)
    )
      out.push({ point: e.c, kind: "center", refs: [e.id], rank: tol * (1 - 1e-3) });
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
  return out.filter((c) => (c.rank ?? distance(c.point, cursor)) <= tol);
};

/** The ranking rule written out independently: nearest, then (among ties) priority, x, y. */
const bruteSnap = (doc: Drawing, cursor: Vec2, tol: number): SnapResult | null => {
  const cs = bruteCandidates(doc, cursor, tol).map(({ rank, ...c }) => ({
    ...c,
    distance: rank ?? distance(c.point, cursor),
  }));
  if (!cs.length) return null;
  const min = Math.min(...cs.map((c) => c.distance));
  const best = cs
    .filter((c) => c.distance <= min + tol * SNAP_TIE)
    .sort(
      (a, b) =>
        (PRIORITY[a.kind] ?? 9) - (PRIORITY[b.kind] ?? 9) ||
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
        const anchors = engine.doc.entities
          .values()
          .flatMap((e) => reg.snapPoints(e).map((s) => s.point));
        fc.pre(anchors.length > 0);
        const a = anchors[pick % anchors.length] as Vec2;
        const c = live.ctx([a[0] + ox, a[1] + oy], 2);
        expect(new Snapper().snap(c)).toEqual(
          new Snapper().snap({ ...c, search: (box) => reloaded.search(box) }),
        );
      }),
    );
  });

  it("two crossing lines always snap at their crossing", () => {
    fc.assert(
      fc.property(arbVec2, arbVec2, arbVec2, arbVec2, (a1, a2, b1, b2) => {
        const x = segmentIntersection(a1, a2, b1, b2);
        // a line shorter than 1e-6 is a point, not a line to cross (fast-check found 3e-19)
        fc.pre(x !== null && distance(a1, a2) > 1e-6 && distance(b1, b2) > 1e-6);
        // a crossing within rounding of an end is "touching or not" by tolerance: oracle and
        // kernel measure it differently (fast-check found one 1e-6 past the end of a 1006 line)
        const ends = [a1, a2, b1, b2].map((p) => distance(p, x as Vec2));
        if (Math.min(...ends) <= 1e-6 * Math.max(1, distance(a1, a2), distance(b1, b2))) return;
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

describe("Step 24 snaps: each new kind", () => {
  it("NEArest is the closest point on the curve; PERpendicular and TANgent measure from the base", () => {
    const { engine, ctx } = setup();
    engine.execute(createLine({ a: [0, 0], b: [100, 0] }));
    engine.execute(createCircle({ c: [50, 50], r: 10 }));
    expect(only("nearest").snap(ctx([30, 0.4]))?.point).toEqual([30, 0]);
    // perpendicular from (20, 30) to the line is (20, 0), whatever the cursor's x along it
    expect(only("perpendicular").snap({ ...ctx([20.5, 0.5]), from: [20, 30] })?.point).toEqual([
      20, 0,
    ]);
    // tangent from (50, 0) to the circle: both points are at distance sqrt(50² − 10²) from it
    const t = only("tangent").snap({ ...ctx([40.5, 48.5], 3), from: [50, 0] });
    expect(t?.kind).toBe("tangent");
    expect(distance(t?.point ?? [0, 0], [50, 0])).toBeCloseTo(Math.sqrt(2400), 9);
    expect(distance(t?.point ?? [0, 0], [50, 50])).toBeCloseTo(10, 9);
  });

  it("with no base point, TANgent and PERpendicular are deferred (resolved by the next point)", () => {
    const { engine, ctx } = setup();
    engine.execute(createCircle({ c: [0, 0], r: 10 }));
    const t = only("tangent").snap(ctx([10.2, 0]));
    expect(t).toMatchObject({ kind: "tangent", point: [10, 0], deferred: true });
  });

  it("CENter from the edge of a circle; GCEnter from the edge of a closed polyline", () => {
    const { engine, ctx } = setup();
    engine.execute(createCircle({ c: [0, 0], r: 10 }));
    engine.execute(createRectangle({ a: [100, 0], b: [120, 10] }));
    expect(only("center").snap(ctx([0, 10.3]))?.point).toEqual([0, 0]);
    expect(only("gcenter").snap(ctx([110, 10.3]))?.point).toEqual([110, 5]);
  });

  it("EXTension runs past an acquired endpoint; PARallel follows an acquired line from the base", () => {
    const { engine, ctx } = setup();
    engine.execute(createLine({ a: [0, 0], b: [10, 10] }));
    const id = ids(engine)[0] as string;
    const acquired: Acquired[] = [{ point: [10, 10], refs: [id] }];
    expect(only("extension").snap({ ...ctx([20.3, 19.7]), acquired })?.point).toEqual([20, 20]);
    const par = only("parallel").snap({ ...ctx([50.4, 29.6]), acquired, from: [30, 10] });
    expect(par?.point[0]).toBeCloseTo(50, 9);
    expect(par?.point[1]).toBeCloseTo(30, 9);
  });

  it("APParent: where two lines would meet if extended", () => {
    const { engine, ctx } = setup();
    engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    engine.execute(createLine({ a: [12, 1], b: [12, 10] }));
    expect(only("apparent").snap(ctx([11.5, 0.5], 2))?.point).toEqual([12, 0]);
  });

  it("a frozen layer's entity is never tracked, even if it was acquired before freezing", () => {
    const { engine, ctx } = setup();
    engine.execute(createLayer({ name: "A" }));
    const [, layer] = engine.doc.layerOrder as [string, string];
    engine.execute(createLine({ a: [0, 0], b: [10, 0], layerId: layer }));
    const id = ids(engine)[0] as string;
    const acquired: Acquired[] = [{ point: [10, 0], refs: [id] }];
    expect(only("extension").snap({ ...ctx([20, 0.2]), acquired })).not.toBeNull();
    engine.execute(updateLayer({ id: layer, set: { frozen: true } }));
    expect(only("extension").snap({ ...ctx([20, 0.2]), acquired })).toBeNull();
  });
});

describe("Step 24: the drafting arbiter (properties)", () => {
  const off: DraftSettings = { ortho: false, polar: null, tracking: null, polarSnap: 0 };
  const empty = () => setup().ctx;
  const arbP = fc.tuple(
    fc.integer({ min: -1000, max: 1000 }),
    fc.integer({ min: -1000, max: 1000 }),
  ) as fc.Arbitrary<Vec2>;

  it("ortho gives a point EXACTLY on the horizontal or vertical through the base", () => {
    const ctx = empty();
    fc.assert(
      fc.property(arbVec2, arbVec2, (from, cursor) => {
        const r = draft(new Snapper([]), { ...ctx(cursor), from }, { ...off, ortho: true });
        expect(r?.kind).toBe("ortho");
        const p = r?.point ?? [NaN, NaN];
        expect(p[0] === from[0] || p[1] === from[1]).toBe(true);
      }),
    );
  });

  it("polar gives a point on a polar angle; axis angles are exact (no float drift)", () => {
    const ctx = empty();
    const angles = polarAngles(15);
    fc.assert(
      fc.property(
        arbP,
        fc.constantFrom(...angles),
        fc.integer({ min: 20, max: 500 }),
        (from, a, len) => {
          // 0.3 off the ray, sideways; at 20 or more along, the next ray (15° away) is out of reach
          const rad = (a * Math.PI) / 180;
          const [cx, cy] = [Math.cos(rad), Math.sin(rad)];
          const cursor: Vec2 = [from[0] + len * cx - 0.3 * cy, from[1] + len * cy + 0.3 * cx];
          const r = draft(new Snapper([]), { ...ctx(cursor, 1), from }, { ...off, polar: angles });
          expect(r?.kind).toBe("polar");
          const p = r?.point ?? [NaN, NaN];
          const got = (Math.atan2(p[1] - from[1], p[0] - from[0]) * 180) / Math.PI;
          expect(Math.abs(((got - a + 540) % 360) - 180)).toBeLessThan(1e-9);
          if (a % 90 === 0) expect(p[0] === from[0] || p[1] === from[1]).toBe(true);
        },
      ),
    );
  });

  it("where two tracking lines cross, the point lies on both; order of acquisition never matters", () => {
    const ctx = empty();
    fc.assert(
      fc.property(arbP, arbP, (a, b) => {
        fc.pre(a[0] !== b[0] && a[1] !== b[1]);
        const corner: Vec2 = [b[0], a[1]]; // horizontal through a meets vertical through b
        const acquired: Acquired[] = [
          { point: a, refs: [] },
          { point: b, refs: [] },
        ];
        const s = { ...off, tracking: [0, 90, 180, 270] };
        const r = draft(new Snapper([]), { ...ctx(corner, 2), acquired }, s);
        const r2 = draft(
          new Snapper([]),
          { ...ctx(corner, 2), acquired: [...acquired].reverse() },
          s,
        );
        expect(r?.kind).toBe("tracking");
        expect(r?.point).toEqual(corner);
        expect(r2?.point).toEqual(r?.point);
      }),
    );
  });

  it("an object snap beats polar, ortho, tracking and the grid", () => {
    const { engine, ctx } = setup();
    engine.execute(createLine({ a: [10.3, 0.2], b: [50, 40] }));
    const all: DraftSettings = {
      ortho: true,
      polar: polarAngles(90),
      tracking: [0, 90],
      polarSnap: 1,
    };
    const r = draft(only("endpoint"), { ...ctx([10, 0], 1, 1), from: [0, 0] }, all);
    expect(r).toMatchObject({ kind: "endpoint", point: [10.3, 0.2] });
    expect(draft(only("endpoint"), { ...ctx([10, 0], 1, 1), from: [0, 0] }, off)?.kind).toBe(
      "endpoint",
    );
  });
});
