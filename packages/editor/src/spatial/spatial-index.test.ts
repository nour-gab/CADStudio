import { runQuery } from "@cadweb/commands";
import {
  compareDrawOrder,
  type Drawing,
  type Entity,
  inDrawOrder,
  defaultRegistry as reg,
} from "@cadweb/doc-model";
import {
  createCircle,
  createLayer,
  createLine,
  deleteEntities,
  type Engine,
  moveEntities,
  updateLayer,
} from "@cadweb/engine";
import { arbActions, createTestEngine, freshEngine, runAction } from "@cadweb/engine/testkit";
import { type BBox, bboxContainsBox, bboxesIntersect, type Vec2 } from "@cadweb/geometry";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { SpatialIndex } from "./spatial-index";

/** An engine whose commits keep a SpatialIndex up to date: exactly how the Editor wires it. */
const wire = (engine: Engine): SpatialIndex => {
  const index = new SpatialIndex();
  index.rebuild(engine.doc);
  engine.subscribe(({ record, doc }) => index.applyCommit(record, doc));
  return index;
};
const wired = () => {
  const engine = createTestEngine();
  return { engine, index: wire(engine) };
};
const ids = (e: Engine) => inDrawOrder([...e.doc.entities.ids()]);
const box = (minX: number, minY: number, maxX: number, maxY: number): BBox => ({
  minX,
  minY,
  maxX,
  maxY,
});

describe("SpatialIndex: examples", () => {
  it("finds entities by box, and follows creates, moves, deletes and undo", () => {
    const { engine, index } = wired();
    engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    engine.execute(createCircle({ c: [100, 100], r: 5 }));
    const [line, circle] = ids(engine) as [string, string];
    expect(index.search(box(-1, -1, 11, 1))).toEqual([line]);

    engine.execute(moveEntities({ ids: [line], from: [0, 0], to: [100, 100] })); // now overlaps the circle
    expect(index.search(box(90, 90, 120, 120))).toEqual([line, circle]); // draw order, not tree order
    expect(index.search(box(-1, -1, 11, 1))).toEqual([]);

    engine.execute(deleteEntities({ ids: [circle] }));
    expect(index.size).toBe(1);
    engine.undo();
    expect(index.size).toBe(2);
  });

  it("a click picks the NEAREST entity, and the topmost only on a tie", () => {
    const { engine, index } = wired();
    engine.execute(createLine({ a: [0, 0], b: [10, 0] })); // bottom, 0.1 away from the click
    engine.execute(createLine({ a: [0, 0.4], b: [10, 0.4] })); // top, 0.3 away
    const [near, top] = ids(engine) as [string, string];
    expect(index.hitAll(engine.doc, [5, 0.1], 0.5)).toEqual([near, top]); // bottom to top
    expect(index.pick(engine.doc, [5, 0.1], 0.5)).toBe(near);
    expect(index.pick(engine.doc, [5, 0.2], 0.5)).toBe(top); // equally near: topmost wins
    expect(index.pick(engine.doc, [5, 2], 0.5)).toBeNull();
  });

  it("an undone delete returns at its old depth, in the live index AND after a reload", () => {
    const { engine, index } = wired();
    engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    const [bottom, top] = ids(engine) as [string, string];
    engine.execute(deleteEntities({ ids: [bottom] }));
    engine.undo();
    // The drawing's key order is now [top, bottom]. The tutorial's index kept a z counter, so the
    // live session said bottom-first while a reloaded drawing said top-first.
    const reloaded = new SpatialIndex();
    reloaded.rebuild(engine.doc);
    expect(index.hitAll(engine.doc, [5, 0], 0.1)).toEqual([bottom, top]);
    expect(reloaded.hitAll(engine.doc, [5, 0], 0.1)).toEqual([bottom, top]);
  });

  it("hidden and locked layers can't be picked or box-selected (through real layer commands)", () => {
    const { engine, index } = wired();
    engine.execute(createLayer({ name: "hidden" }));
    engine.execute(createLayer({ name: "locked" }));
    const [, hidden, locked] = engine.doc.layerOrder as [string, string, string];
    engine.execute(updateLayer({ id: hidden, set: { visible: false } }));
    engine.execute(updateLayer({ id: locked, set: { locked: true } }));
    engine.execute(createLine({ a: [0, 0], b: [10, 0], layerId: hidden }));
    engine.execute(createLine({ a: [0, 0], b: [10, 0], layerId: locked }));
    engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    const normal = ids(engine)[2] as string;
    expect(index.hitAll(engine.doc, [5, 0], 0.1)).toEqual([normal]);
    expect(index.boxSelect(engine.doc, box(-1, -1, 11, 1), "crossing")).toEqual([normal]);
    engine.execute(updateLayer({ id: hidden, set: { visible: true } })); // no re-index needed
    expect(index.hitAll(engine.doc, [5, 0], 0.1)).toHaveLength(2);
  });

  it("window needs the entity fully inside; crossing needs the GEOMETRY to touch", () => {
    const { engine, index } = wired();
    engine.execute(createLine({ a: [0, 0], b: [10, 0] })); // inside
    engine.execute(createLine({ a: [5, 0], b: [50, 0] })); // sticks out
    engine.execute(createLine({ a: [8, 15], b: [15, 8] })); // diagonal: its bbox overlaps, it misses
    engine.execute(createCircle({ c: [5, 5], r: 100 })); // encloses the box without touching it
    const [inside, sticksOut] = ids(engine) as [string, string];
    const b = box(-1, -1, 10, 10);
    expect(index.boxSelect(engine.doc, b, "window")).toEqual([inside]);
    expect(index.boxSelect(engine.doc, b, "crossing")).toEqual([inside, sticksOut]);
  });
});

// ---------- properties: the index is an optimisation, so it must answer EXACTLY like brute force ----------

const pickable = (doc: Drawing, e: Entity) => {
  const l = doc.layers[e.layerId];
  return !!l && l.visible && !l.locked;
};
const brute = {
  search: (doc: Drawing, b: BBox) =>
    doc.entities
      .values()
      .filter((e) => bboxesIntersect(reg.bounds(e), b))
      .map((e) => e.id)
      .sort(compareDrawOrder),
  hitAll: (doc: Drawing, p: Vec2, tol: number) =>
    doc.entities
      .values()
      .filter((e) => pickable(doc, e) && reg.hitTest(e, p, tol))
      .map((e) => e.id)
      .sort(compareDrawOrder),
  boxSelect: (doc: Drawing, b: BBox, mode: "window" | "crossing") =>
    doc.entities
      .values()
      .filter((e) => pickable(doc, e))
      .filter((e) =>
        mode === "window" ? bboxContainsBox(b, reg.bounds(e)) : reg.intersectsBox(e, b),
      )
      .map((e) => e.id)
      .sort(compareDrawOrder),
  pick: (doc: Drawing, p: Vec2, tol: number) => {
    const hits = brute.hitAll(doc, p, tol);
    const d = (id: string) => reg.distance(doc.entities.get(id) as Entity, p);
    const min = Math.min(...hits.map(d));
    return hits.filter((id) => d(id) === min).at(-1) ?? null;
  },
};

/** A point ON an entity (so queries find things), and a box of random size around it. */
const anchorOf = (e: Entity): Vec2 =>
  reg.snapPoints(e).find((s) => s.kind !== "center")?.point ?? [0, 0];
const arbQuery = fc.record({
  pick: fc.nat(),
  dx: fc.double({ min: -3000, max: 3000, noNaN: true }),
  dy: fc.double({ min: -3000, max: 3000, noNaN: true }),
  w: fc.double({ min: 0, max: 6000, noNaN: true }),
  h: fc.double({ min: 0, max: 6000, noNaN: true }),
  tol: fc.double({ min: 0, max: 50, noNaN: true }),
});
type RawQuery = typeof arbQuery extends fc.Arbitrary<infer T> ? T : never;
type Query = { p: Vec2; b: BBox; tol: number };
const realise = (doc: Drawing, q: RawQuery): Query => {
  const es = inDrawOrder([...doc.entities.ids()]).map((id) => doc.entities.get(id) as Entity);
  const [x, y] = es.length ? anchorOf(es[q.pick % es.length] as Entity) : [0, 0];
  return { p: [x, y], b: box(x + q.dx, y + q.dy, x + q.dx + q.w, y + q.dy + q.h), tol: q.tol };
};

describe("SpatialIndex: properties (random sessions with layers, hide/lock, undo, redo)", () => {
  it("search, hitAll, pick and boxSelect equal brute force, exactly and in draw order", () => {
    fc.assert(
      fc.property(
        arbActions,
        fc.array(arbQuery, { minLength: 1, maxLength: 5 }),
        (actions, queries) => {
          const { engine } = freshEngine();
          const index = wire(engine);
          for (const a of actions) runAction(engine, a);
          const doc = engine.doc;
          for (const raw of queries) {
            const { p, b, tol } = realise(doc, raw);
            expect(index.search(b)).toEqual(brute.search(doc, b));
            expect(index.hitAll(doc, p, tol)).toEqual(brute.hitAll(doc, p, tol));
            expect(index.pick(doc, p, tol)).toEqual(brute.pick(doc, p, tol));
            expect(index.boxSelect(doc, b, "window")).toEqual(brute.boxSelect(doc, b, "window"));
            expect(index.boxSelect(doc, b, "crossing")).toEqual(
              brute.boxSelect(doc, b, "crossing"),
            );
          }
        },
      ),
      { numRuns: 300 },
    );
  });

  it("typed W and C (the command line, the agent) select exactly what a drag selects", () => {
    fc.assert(
      fc.property(
        arbActions,
        fc.array(arbQuery, { minLength: 1, maxLength: 5 }),
        (actions, queries) => {
          const { engine } = freshEngine();
          const index = wire(engine);
          for (const a of actions) runAction(engine, a);
          const ctx = { doc: engine.doc, registry: reg };
          for (const raw of queries) {
            const { b } = realise(engine.doc, raw);
            for (const kind of ["window", "crossing"] as const)
              expect(runQuery(ctx, { kind, box: b })).toEqual(index.boxSelect(engine.doc, b, kind));
            // a lasso is a polygon: the index answers it exactly like the typed WP / CP / F
            const poly: Vec2[] = [
              [b.minX, b.minY],
              [b.maxX, b.minY],
              [(b.minX + b.maxX) / 2, b.maxY],
            ];
            for (const kind of ["wpolygon", "cpolygon", "fence"] as const)
              expect(index.query(engine.doc, { kind, pts: poly })).toEqual(
                runQuery(ctx, { kind, pts: poly }),
              );
          }
        },
      ),
      { numRuns: 300 },
    );
  });

  it("the live index answers EXACTLY like one rebuilt from the drawing (a reload)", () => {
    fc.assert(
      fc.property(
        arbActions,
        fc.array(arbQuery, { minLength: 1, maxLength: 5 }),
        (actions, queries) => {
          const { engine } = freshEngine();
          const live = wire(engine);
          for (const a of actions) runAction(engine, a);
          const reloaded = new SpatialIndex();
          reloaded.rebuild(engine.doc);
          expect(live.size).toBe(reloaded.size);
          for (const id of [...engine.doc.entities.ids()])
            expect(live.boundsOf(id)).toEqual(reloaded.boundsOf(id));
          for (const raw of queries) {
            const { p, b, tol } = realise(engine.doc, raw);
            expect(live.search(b)).toEqual(reloaded.search(b));
            expect(live.pick(engine.doc, p, tol)).toEqual(reloaded.pick(engine.doc, p, tol));
            expect(live.boxSelect(engine.doc, b, "crossing")).toEqual(
              reloaded.boxSelect(engine.doc, b, "crossing"),
            );
          }
        },
      ),
      { numRuns: 300 },
    );
  });

  it("a point sitting on a pickable entity always finds it", () => {
    fc.assert(
      fc.property(arbActions, fc.nat(), (actions, n) => {
        const { engine } = freshEngine();
        const index = wire(engine);
        for (const a of actions) runAction(engine, a);
        const targets = engine.doc.entities.values().filter((e) => pickable(engine.doc, e));
        fc.pre(targets.length > 0);
        const t = targets[n % targets.length] as Entity;
        expect(index.hitAll(engine.doc, anchorOf(t), 1e-6)).toContain(t.id);
      }),
    );
  });
});
