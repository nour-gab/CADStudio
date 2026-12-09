import { createDrawing, DEFAULT_LAYER_ID, hashDrawing } from "@cadweb/doc-model";
import { OpError, TransactionRecordSchema } from "@cadweb/ops";
import { arbVec2 } from "@cadweb/testing";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fixedClock, memorySink, sequentialIds } from "./adapters";
import {
  assignLayer,
  type Command,
  createCircle,
  createLayer,
  createLine,
  createRectangle,
  deleteEntities,
  deleteLayer,
  moveEntities,
  parseCommand,
  rotateEntities,
} from "./commands";
import { Engine } from "./engine";
import { replay } from "./replay";
import { createTestEngine } from "./testkit";

type Action =
  | { k: "line"; a: [number, number]; b: [number, number] }
  | { k: "circle"; c: [number, number]; r: number }
  | { k: "rect"; o: [number, number]; w: number; h: number }
  | { k: "move"; pick: number; dx: number; dy: number }
  | { k: "rotate"; pick: number; angle: number }
  | { k: "delete"; pick: number }
  | { k: "stretch"; a: [number, number]; b: [number, number]; b2: [number, number] }
  | { k: "layer"; name: string }
  | { k: "dropLayer"; pick: number }
  | { k: "assign"; pick: number; layerPick: number }
  | { k: "undo" }
  | { k: "redo" };

const small = fc.double({ min: -500, max: 500, noNaN: true, noDefaultInfinity: true });
const pos = fc.double({ min: 0.01, max: 500, noNaN: true, noDefaultInfinity: true });

const arbAction: fc.Arbitrary<Action> = fc.oneof(
  fc.record({
    k: fc.constant("line" as const),
    a: arbVec2 as fc.Arbitrary<[number, number]>,
    b: arbVec2 as fc.Arbitrary<[number, number]>,
  }),
  fc.record({
    k: fc.constant("circle" as const),
    c: arbVec2 as fc.Arbitrary<[number, number]>,
    r: pos,
  }),
  fc.record({
    k: fc.constant("rect" as const),
    o: arbVec2 as fc.Arbitrary<[number, number]>,
    w: pos,
    h: pos,
  }),
  fc.record({ k: fc.constant("move" as const), pick: fc.nat(), dx: small, dy: small }),
  fc.record({
    k: fc.constant("rotate" as const),
    pick: fc.nat(),
    angle: fc.double({ min: -7, max: 7, noNaN: true }),
  }),
  fc.record({ k: fc.constant("delete" as const), pick: fc.nat() }),
  fc.record({
    k: fc.constant("stretch" as const),
    a: arbVec2 as fc.Arbitrary<[number, number]>,
    b: arbVec2 as fc.Arbitrary<[number, number]>,
    b2: arbVec2 as fc.Arbitrary<[number, number]>,
  }),
  // a small name pool, so duplicate names (rejected) happen
  fc.record({ k: fc.constant("layer" as const), name: fc.constantFrom("walls", "Walls", "dims") }),
  fc.record({ k: fc.constant("dropLayer" as const), pick: fc.nat() }),
  fc.record({ k: fc.constant("assign" as const), pick: fc.nat(), layerPick: fc.nat() }),
  fc.constant({ k: "undo" as const }),
  fc.constant({ k: "redo" as const }),
);

/** A multi-op transaction whose second op depends on the first (create a line, then change it). */
const createThenStretch = (
  a: [number, number],
  b: [number, number],
  b2: [number, number],
): Command => ({
  name: "test.create-then-stretch",
  args: { a, b, b2 },
  build: (_doc, { ids }) => {
    const id = ids.next();
    return [
      { t: "entity.create", entity: { id, type: "line", layerId: DEFAULT_LAYER_ID, a, b } },
      { t: "entity.patch", id, set: { b: b2 } },
    ];
  },
});

/** Perform one random action against the engine (skipping ones that don't apply yet). */
const run = (engine: Engine, a: Action): void => {
  const ids = Object.keys(engine.doc.entities).sort();
  const pick = (n: number) => ids[n % ids.length] as string;
  let cmd: Command | null = null;
  switch (a.k) {
    case "line":
      cmd = createLine({ a: a.a, b: a.b });
      break;
    case "circle":
      cmd = createCircle({ c: a.c, r: a.r });
      break;
    case "rect":
      cmd = createRectangle({ origin: a.o, width: a.w, height: a.h });
      break;
    case "move":
      if (ids.length) cmd = moveEntities({ ids: [pick(a.pick)], delta: [a.dx, a.dy] });
      break;
    case "rotate":
      if (ids.length) cmd = rotateEntities({ ids: [pick(a.pick)], angle: a.angle, about: [0, 0] });
      break;
    case "delete":
      if (ids.length) cmd = deleteEntities({ ids: [pick(a.pick)] });
      break;
    case "stretch":
      cmd = createThenStretch(a.a, a.b, a.b2);
      break;
    case "layer":
      cmd = createLayer({ name: a.name });
      break;
    case "dropLayer":
      cmd = deleteLayer({
        id: engine.doc.layerOrder[a.pick % engine.doc.layerOrder.length] as string,
      });
      break;
    case "assign": {
      const layers = engine.doc.layerOrder;
      if (ids.length)
        cmd = assignLayer({
          ids: [pick(a.pick)],
          layerId: layers[a.layerPick % layers.length] as string,
        });
      break;
    }
    case "undo":
      engine.undo();
      return;
    case "redo":
      engine.redo();
      return;
  }
  if (!cmd) return;
  const before = engine.doc;
  try {
    engine.execute(cmd);
  } catch (e) {
    // Some random commands are SUPPOSED to fail (duplicate layer name, layer in use, layer 0).
    // A failure must be a typed OpError and must change nothing.
    if (!(e instanceof OpError)) throw e;
    if (engine.doc !== before) throw new Error("a failed command changed the drawing");
  }
};

const fresh = () => {
  const sink = memorySink();
  const initial = createDrawing("d");
  return { engine: createTestEngine({ drawing: initial, sink }), sink, initial };
};

const arbActions = fc.array(arbAction, { maxLength: 60 });

describe("engine invariants (property tests over random sessions)", () => {
  it("INVARIANT 1: undoing everything returns to the empty drawing", () => {
    fc.assert(
      fc.property(arbActions, (actions) => {
        const { engine, initial } = fresh();
        for (const a of actions) run(engine, a);
        while (engine.canUndo) engine.undo();
        expect(hashDrawing(engine.doc)).toBe(hashDrawing(initial));
      }),
    );
  });

  it("INVARIANT 2: undo-all then redo-all returns to the same state as redo-all alone", () => {
    fc.assert(
      fc.property(arbActions, (actions) => {
        const { engine } = fresh();
        for (const a of actions) run(engine, a);
        while (engine.canRedo) engine.redo();
        const tip = hashDrawing(engine.doc);
        while (engine.canUndo) engine.undo();
        while (engine.canRedo) engine.redo();
        expect(hashDrawing(engine.doc)).toBe(tip);
      }),
    );
  });

  it("INVARIANT 3: replaying the log always reproduces the live drawing (event sourcing works)", () => {
    fc.assert(
      fc.property(arbActions, (actions) => {
        const { engine, sink, initial } = fresh();
        for (const a of actions) run(engine, a);
        expect(hashDrawing(replay(initial, sink.records))).toBe(hashDrawing(engine.doc));
      }),
    );
  });

  it("INVARIANT 4: determinism, the same session always produces the identical log", () => {
    fc.assert(
      fc.property(arbActions, (actions) => {
        const a = fresh();
        const b = fresh();
        for (const x of actions) {
          run(a.engine, x);
          run(b.engine, x);
        }
        expect(a.sink.records).toEqual(b.sink.records);
      }),
    );
  });

  it("INVARIANT 5: every logged record is valid under the TransactionRecord schema", () => {
    fc.assert(
      fc.property(arbActions, (actions) => {
        const { engine, sink } = fresh();
        for (const a of actions) run(engine, a);
        for (const r of sink.records)
          expect(TransactionRecordSchema.safeParse(r).success).toBe(true);
      }),
    );
  });

  it("INVARIANT 6: every logged command parses back from plain JSON (the agent's tool-call path)", () => {
    fc.assert(
      fc.property(arbActions, (actions) => {
        const { engine, sink } = fresh();
        for (const a of actions) run(engine, a);
        for (const r of sink.records) {
          if (r.source === "undo" || r.source === "redo") continue;
          const json = JSON.parse(JSON.stringify({ command: r.command, args: r.args }));
          if (r.command.startsWith("test.")) continue; // test-only commands are not registered
          expect(parseCommand(json.command, json.args).args).toEqual(r.args);
        }
      }),
    );
  });

  it("INVARIANT 7: the incremental hash always equals a full recompute, and records chain", () => {
    fc.assert(
      fc.property(arbActions, (actions) => {
        const { engine, sink } = fresh();
        for (const a of actions) {
          run(engine, a);
          expect(engine.hash).toBe(hashDrawing(engine.doc));
        }
        sink.records.forEach((r, i) => {
          expect(r.seq).toBe(i);
          if (i > 0) expect(r.hashBefore).toBe(sink.records[i - 1]?.hashAfter);
        });
      }),
    );
  });

  it("INVARIANT 8: an engine restored from the log behaves like the live one", () => {
    const arbMoves = fc.array(fc.constantFrom("undo" as const, "redo" as const), { maxLength: 20 });
    fc.assert(
      fc.property(arbActions, arbMoves, (actions, moves) => {
        const { engine, sink, initial } = fresh();
        for (const a of actions) run(engine, a);
        const restored = Engine.restore(initial, sink.records, {
          ids: sequentialIds("r"),
          clock: fixedClock(),
        });
        expect(restored.hash).toBe(engine.hash);
        for (const m of moves) {
          expect([restored.canUndo, restored.canRedo]).toEqual([engine.canUndo, engine.canRedo]);
          engine[m]();
          restored[m]();
          expect(restored.hash).toBe(engine.hash);
        }
      }),
    );
  });
});
