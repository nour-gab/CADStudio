import {
  createDrawing,
  DEFAULT_LAYER_ID,
  hashDrawing,
  type Line,
  type Polyline,
} from "@cadweb/doc-model";
import { nearlyEqual } from "@cadweb/geometry";
import { OpError, TransactionRecordSchema } from "@cadweb/ops";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fixedClock, memorySink, sequentialIds } from "./adapters";
import {
  type Command,
  copyEntities,
  createCircle,
  createLine,
  createRectangle,
  deleteEntities,
  mirrorEntities,
  moveEntities,
  parseCommand,
  rotateEntities,
} from "./commands";
import { Engine } from "./engine";
import { replay } from "./replay";
import { createTestEngine } from "./testkit";

/** A fresh engine with predictable ids ("id-00000001", ...) and an in-memory log we can inspect. */
const setup = () => {
  const sink = memorySink();
  const engine = createTestEngine({ drawing: createDrawing("d1"), sink });
  return { engine, sink };
};
const idsOf = (e: Engine) => [...e.doc.entities.ids()];

describe("execute", () => {
  it("creates an entity and logs one transaction with full provenance", () => {
    const { engine, sink } = setup();
    const rec = engine.execute(createLine({ a: [0, 0], b: [10, 0] }));

    expect(idsOf(engine)).toHaveLength(1);
    expect(sink.records).toEqual([rec]);
    expect(rec).toMatchObject({
      command: "line.create",
      args: { a: [0, 0], b: [10, 0] },
      actor: { type: "human", id: "local" },
      source: "canvas",
      drawingId: "d1",
    });
    expect(TransactionRecordSchema.safeParse(rec).success).toBe(true);
  });

  it("a failing command changes nothing and logs nothing", () => {
    const { engine, sink } = setup();
    const before = engine.doc;
    expect(() =>
      engine.execute(moveEntities({ ids: ["ghost"], from: [0, 0], to: [1, 1] })),
    ).toThrow(OpError);
    expect(engine.doc).toBe(before); // the very same object: nothing happened
    expect(sink.records).toHaveLength(0);
    expect(engine.canUndo).toBe(false);
  });

  it("is atomic: if one id is bad, none of the entities move", () => {
    const { engine } = setup();
    engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    const id = idsOf(engine)[0] as string;
    const before = engine.doc;
    expect(() =>
      engine.execute(moveEntities({ ids: [id, "ghost"], from: [0, 0], to: [5, 5] })),
    ).toThrow();
    expect(engine.doc).toBe(before);
  });

  it("rejects invalid geometry (circle with radius 0)", () => {
    const { engine } = setup();
    expect(() => engine.execute(createCircle({ c: [0, 0], r: 0 }))).toThrow(/INVALID/);
  });
});

describe("undo / redo", () => {
  it("undoes and redoes a creation", () => {
    const { engine } = setup();
    engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    expect(engine.canUndo).toBe(true);
    engine.undo();
    expect(idsOf(engine)).toHaveLength(0);
    expect(engine.canRedo).toBe(true);
    engine.redo();
    expect(idsOf(engine)).toHaveLength(1);
  });

  it("undoing a delete brings the entity back exactly", () => {
    const { engine } = setup();
    engine.execute(createLine({ a: [1, 2], b: [3, 4] }));
    const id = idsOf(engine)[0] as string;
    const original = engine.doc.entities.get(id);
    engine.execute(deleteEntities({ ids: [id] }));
    expect(idsOf(engine)).toHaveLength(0);
    engine.undo();
    expect(engine.doc.entities.get(id)).toEqual(original);
  });

  it("a new command clears the redo history", () => {
    const { engine } = setup();
    engine.execute(createLine({ a: [0, 0], b: [1, 1] }));
    engine.undo();
    expect(engine.canRedo).toBe(true);
    engine.execute(createCircle({ c: [0, 0], r: 2 }));
    expect(engine.canRedo).toBe(false);
  });

  it("undoes a transaction whose ops depend on each other (inverses run in reverse order)", () => {
    // create a line, THEN patch that same line, all in one transaction
    const createThenStretch: Command = {
      name: "test.create-then-stretch",
      args: {},
      build: (_doc, { ids }) => {
        const id = ids.next();
        return [
          {
            t: "entity.create",
            entity: { id, type: "line", layerId: DEFAULT_LAYER_ID, a: [0, 0], b: [1, 0] },
          },
          { t: "entity.patch", id, set: { b: [9, 9] } },
        ];
      },
    };
    const { engine } = setup();
    const start = engine.doc;
    engine.execute(createThenStretch);
    expect(idsOf(engine)).toHaveLength(1);
    engine.undo(); // must undo the patch BEFORE deleting the line
    expect(engine.doc).toEqual(start);
    engine.redo();
    expect(idsOf(engine)).toHaveLength(1);
  });

  it("undo and redo do nothing when there is nothing to do", () => {
    const { engine } = setup();
    expect(engine.undo()).toBeNull();
    expect(engine.redo()).toBeNull();
  });

  it("the log is append-only: an undo is recorded as its own transaction", () => {
    const { engine, sink } = setup();
    const created = engine.execute(createLine({ a: [0, 0], b: [1, 1] }));
    const undone = engine.undo();
    expect(sink.records).toHaveLength(2);
    expect(undone).toMatchObject({ command: "undo", source: "undo", undoes: created.txId });
  });
});

describe("commands", () => {
  const lineAt = (e: Engine, id: string) => e.doc.entities.get(id) as Line;

  it("move", () => {
    const { engine } = setup();
    engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    const id = idsOf(engine)[0] as string;
    engine.execute(moveEntities({ ids: [id], from: [0, 0], to: [5, 3] }));
    expect(lineAt(engine, id).a).toEqual([5, 3]);
    expect(lineAt(engine, id).b).toEqual([15, 3]);
  });

  it("rotate 90 degrees about the origin", () => {
    const { engine } = setup();
    engine.execute(createLine({ a: [1, 0], b: [2, 0] }));
    const id = idsOf(engine)[0] as string;
    engine.execute(rotateEntities({ ids: [id], angle: Math.PI / 2, about: [0, 0] }));
    expect(nearlyEqual(lineAt(engine, id).a, [0, 1])).toBe(true);
    expect(nearlyEqual(lineAt(engine, id).b, [0, 2])).toBe(true);
  });

  it("mirror across the x axis", () => {
    const { engine } = setup();
    engine.execute(createLine({ a: [1, 2], b: [3, 4] }));
    const id = idsOf(engine)[0] as string;
    engine.execute(mirrorEntities({ ids: [id], lineA: [0, 0], lineB: [1, 0] }));
    expect(nearlyEqual(lineAt(engine, id).a, [1, -2])).toBe(true);
    expect(nearlyEqual(lineAt(engine, id).b, [3, -4])).toBe(true);
  });

  it("copy keeps the original and adds a new entity with a new id", () => {
    const { engine } = setup();
    engine.execute(createCircle({ c: [0, 0], r: 5 }));
    const original = idsOf(engine)[0] as string;
    engine.execute(copyEntities({ ids: [original], from: [0, 0], to: [20, 0] }));
    expect(idsOf(engine)).toHaveLength(2);
    const copyId = idsOf(engine).find((i) => i !== original) as string;
    expect(engine.doc.entities.get(original)).toMatchObject({ c: [0, 0], r: 5 });
    expect(engine.doc.entities.get(copyId)).toMatchObject({ c: [20, 0], r: 5 });
  });

  it("rectangle creates a closed 4-point polyline", () => {
    const { engine } = setup();
    engine.execute(createRectangle({ a: [0, 0], b: [4, 2] }));
    const rect = engine.doc.entities.values()[0];
    expect(rect).toMatchObject({ type: "polyline", closed: true });
    expect((rect as { pts: unknown[] }).pts).toHaveLength(4);
  });
});

// ADR 0012: what you pick is what you get. These cases all failed with origin + width and
// p + delta, which miss the picked point by one rounding step for about a third of all pairs.
describe("commands land exactly on the points they were given", () => {
  const grid = fc.integer({ min: -1_000_000, max: 1_000_000 }).map((n) => n / 1000);
  const pt = fc.tuple(grid, grid);

  it("a rectangle's corners are exactly a, b and their mixes", () => {
    fc.assert(
      fc.property(pt, pt, (a, b) => {
        fc.pre(a[0] !== b[0] && a[1] !== b[1]);
        const { engine } = setup();
        engine.execute(createRectangle({ a, b }));
        const rect = engine.doc.entities.values()[0] as Polyline;
        expect(rect.pts).toEqual([a, [b[0], a[1]], b, [a[0], b[1]]]);
      }),
    );
  });

  it("move and copy put the base point of an entity exactly on the destination", () => {
    fc.assert(
      fc.property(pt, pt, pt, (a, b, to) => {
        fc.pre(a[0] !== b[0] || a[1] !== b[1]);
        const { engine } = setup();
        engine.execute(createLine({ a, b }));
        const id = idsOf(engine)[0] as string;
        engine.execute(copyEntities({ ids: [id], from: b, to }));
        engine.execute(moveEntities({ ids: [id], from: b, to }));
        for (const e of engine.doc.entities.values()) expect((e as Line).b).toEqual(to);
      }),
    );
  });

  it("from [0, 0] is a plain displacement (what the old delta argument did)", () => {
    const { engine } = setup();
    engine.execute(createLine({ a: [0.403, 1], b: [2, 3] }));
    const id = idsOf(engine)[0] as string;
    engine.execute(moveEntities({ ids: [id], from: [0, 0], to: [7.281, 0] }));
    expect((engine.doc.entities.get(id) as Line).a).toEqual([0.403 + 7.281, 1]);
  });

  it("degenerate shapes are rejected with the field to fix", () => {
    const { engine } = setup();
    expect(() => createLine({ a: [1, 1], b: [1, 1] })).toThrow(/different points/);
    expect(() => createRectangle({ a: [0, 0], b: [5, 0] })).toThrow(/flat/);
    expect(() =>
      engine.execute(parseCommand("rectangle.create", { a: [0, 0], b: [0, 9] })),
    ).toThrow(OpError);
  });
});

describe("events and replay", () => {
  it("notifies subscribers on every commit, until they unsubscribe", () => {
    const { engine } = setup();
    const seen: string[] = [];
    const off = engine.subscribe((e) => seen.push(e.record.command));
    engine.execute(createLine({ a: [0, 0], b: [1, 1] }));
    engine.undo();
    off();
    engine.redo();
    expect(seen).toEqual(["line.create", "undo"]);
  });

  it("replaying the log rebuilds exactly the same drawing", () => {
    const { engine, sink } = setup();
    engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    engine.execute(createCircle({ c: [5, 5], r: 2 }));
    const id = idsOf(engine)[0] as string;
    engine.execute(moveEntities({ ids: [id], from: [0, 0], to: [1, 1] }));
    engine.undo();
    engine.redo();
    engine.execute(deleteEntities({ ids: [id] }));

    const rebuilt = replay(createDrawing("d1"), sink.records);
    expect(rebuilt).toEqual(engine.doc);
  });
});

describe("commit safety", () => {
  it("a throwing subscriber does not break the commit: the action stays undoable", () => {
    const errors: unknown[] = [];
    const engine = createTestEngine({ onListenerError: (err) => errors.push(err) });
    engine.execute(createLine({ a: [0, 0], b: [1, 0] }));
    const id = [...engine.doc.entities.ids()][0] as string;
    engine.subscribe(() => {
      throw new Error("panel crashed");
    });
    const seen: string[] = [];
    engine.subscribe((e) => seen.push(e.record.command)); // registered AFTER the crashing one

    expect(() =>
      engine.execute(moveEntities({ ids: [id], from: [0, 0], to: [5, 0] })),
    ).not.toThrow();
    expect(errors).toHaveLength(1);
    expect(seen).toEqual(["move"]); // later listeners still hear about it
    engine.undo(); // must undo the MOVE, not the create
    expect((engine.doc.entities.get(id) as Line).a).toEqual([0, 0]);
  });

  it("a failing sink aborts the commit: nothing changes, nothing is undoable", () => {
    const engine = createTestEngine({
      sink: {
        append: () => {
          throw new Error("disk full");
        },
      },
    });
    const before = engine.doc;
    expect(() => engine.execute(createLine({ a: [0, 0], b: [1, 0] }))).toThrow(/disk full/);
    expect(engine.doc).toBe(before);
    expect(engine.canUndo).toBe(false);
  });

  it("production engines must be given real ids and a clock (no test defaults)", () => {
    // @ts-expect-error ids and clock are required: test defaults live in createTestEngine
    expect(() => new Engine({})).toThrow();
  });
});

describe("the log can be verified and restored", () => {
  const session = () => {
    const { engine, sink } = setup();
    engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    const id = idsOf(engine)[0] as string;
    engine.execute(moveEntities({ ids: [id], from: [0, 0], to: [1, 1] }));
    engine.execute(createCircle({ c: [5, 5], r: 2 }));
    engine.undo();
    return { engine, sink };
  };

  it("records carry seq 0,1,2..., the schema version, and a hash chain", () => {
    const { engine, sink } = session();
    expect(sink.records.map((r) => r.seq)).toEqual([0, 1, 2, 3]);
    expect(sink.records.every((r) => r.schemaVersion === 2 && r.logVersion === 1)).toBe(true);
    for (let i = 1; i < sink.records.length; i++)
      expect(sink.records[i]?.hashBefore).toBe(sink.records[i - 1]?.hashAfter);
    expect(sink.records.at(-1)?.hashAfter).toBe(hashDrawing(engine.doc));
    expect(engine.hash).toBe(hashDrawing(engine.doc));
  });

  it("restore rebuilds the drawing AND the undo/redo history", () => {
    const { engine, sink } = session();
    const restored = Engine.restore(createDrawing("d1"), sink.records, {
      ids: sequentialIds("r"),
      clock: fixedClock(),
    });
    expect(restored.doc).toEqual(engine.doc);
    expect([restored.canUndo, restored.canRedo]).toEqual([true, true]);
    restored.redo(); // the circle comes back after a "reload"
    engine.redo();
    expect(restored.doc).toEqual(engine.doc);
  });

  it("a restored engine continues the sequence instead of restarting it", () => {
    const { sink } = session();
    const out = memorySink();
    const restored = Engine.restore(createDrawing("d1"), sink.records, {
      ids: sequentialIds("r"),
      clock: fixedClock(),
      sink: out,
    });
    restored.execute(createLine({ a: [1, 1], b: [2, 2] }));
    expect(out.records[0]?.seq).toBe(sink.records.length);
    expect(out.records[0]?.hashBefore).toBe(sink.records.at(-1)?.hashAfter);
  });

  it("restore rejects a log that was tampered with", () => {
    const { sink } = session();
    const tampered = structuredClone(sink.records);
    const first = tampered[0]?.ops[0]?.op as unknown as { entity: { b: [number, number] } };
    first.entity.b = [99, 99];
    expect(() =>
      Engine.restore(createDrawing("d1"), tampered, { ids: sequentialIds(), clock: fixedClock() }),
    ).toThrow(/hash/);
  });

  it("restore rejects a tampered LAST record (only its own hashAfter can catch that)", () => {
    const { engine, sink } = setup();
    engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    engine.execute(createLine({ a: [5, 5], b: [6, 6] }));
    const tampered = structuredClone(sink.records);
    const last = tampered.at(-1)?.ops[0]?.op as unknown as { entity: { b: [number, number] } };
    last.entity.b = [99, 99];
    expect(() =>
      Engine.restore(createDrawing("d1"), tampered, { ids: sequentialIds(), clock: fixedClock() }),
    ).toThrow(/hashAfter/);
  });

  it("stamps episode and task ids on every record (for agent runs and exercises)", () => {
    const engine = createTestEngine({ episodeId: "ep-7", taskId: "mech/flange-6-holes" });
    const rec = engine.execute(createLine({ a: [0, 0], b: [1, 1] }));
    expect(rec).toMatchObject({ episodeId: "ep-7", taskId: "mech/flange-6-holes" });
  });
});

// ADR 0013: the log says how each point was obtained; replay ignores it.
describe("picks: how the user obtained the points", () => {
  it("are logged with the record and survive a restore", () => {
    const { engine, sink } = setup();
    const picks = [
      { path: ["a"], via: "endpoint" as const, refs: ["id-00000009"] },
      { path: ["b"], via: "typed" as const, refs: [] },
    ];
    const rec = engine.execute(createLine({ a: [0, 0], b: [5, 0] }), { picks });
    expect(rec.picks).toEqual(picks);
    expect(TransactionRecordSchema.parse(rec).picks).toEqual(picks);
    const restored = Engine.restore(createDrawing("d1"), sink.records, {
      ids: sequentialIds(),
      clock: fixedClock(),
    });
    expect(restored.hash).toBe(engine.hash);
  });

  it("are left out when there are none (records stay as before)", () => {
    const { engine } = setup();
    expect("picks" in engine.execute(createLine({ a: [0, 0], b: [5, 0] }))).toBe(false);
  });

  it("must name a point in the args, or nothing happens", () => {
    const { engine, sink } = setup();
    const bad = (path: (string | number)[]) => () =>
      engine.execute(createCircle({ c: [0, 0], r: 5 }), {
        picks: [{ path, via: "free", refs: [] }],
      });
    expect(bad(["r"])).toThrow(/does not name a point/);
    expect(bad(["nope", 1])).toThrow(OpError);
    expect(sink.records).toHaveLength(0);
    expect(bad(["c"])).not.toThrow();
  });
});
