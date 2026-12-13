import {
  createDrawing,
  defaultRegistry,
  type Entity,
  EntitySchema,
  hashDrawing,
} from "@cadweb/doc-model";
import {
  createLayer,
  Engine,
  fixedClock,
  memorySink,
  replay,
  sequentialIds,
  updateLayer,
} from "@cadweb/engine";
import { createTestEngine } from "@cadweb/engine/testkit";
import { bboxesIntersect, type Vec2 } from "@cadweb/geometry";
import { OpError, TransactionRecordSchema } from "@cadweb/ops";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Editor } from "./editor";
import { SpatialIndex } from "./spatial/spatial-index";
import type { ToolId } from "./tools";

type Ev =
  | { k: "tool"; id: ToolId }
  | { k: "ptr"; type: "down" | "move" | "up"; x: number; y: number; shift: boolean; px: number }
  | { k: "vertex"; type: "down" | "move" | "up"; n: number; px: number }
  | { k: "key"; key: string }
  | { k: "type"; text: string }
  | { k: "undo" | "redo" | "delete" }
  | { k: "newLayer"; name: string }
  | { k: "flags"; n: number; visible: boolean; locked: boolean };

// Small coordinates make coincidences (same point twice, clicks ON entities) common, which is where
// tools break. "vertex" clicks land exactly on existing entities: the tutorial's generator rarely
// selected something and then removed exactly that, so its "forget to prune" mutant survived.
const coord = fc.integer({ min: -60, max: 60 }).map((n) => n / 2);
const ptrType = fc.constantFrom("down" as const, "move" as const, "up" as const);
const px = fc.constantFrom(0.05, 1, 3);
const arbEvent: fc.Arbitrary<Ev> = fc.oneof(
  {
    weight: 2,
    arbitrary: fc
      .constantFrom<ToolId>("select", "line", "circle", "rect", "polyline", "move")
      .map((id) => ({ k: "tool" as const, id })),
  },
  {
    weight: 10,
    arbitrary: fc.record({
      k: fc.constant("ptr" as const),
      type: ptrType,
      x: coord,
      y: coord,
      shift: fc.boolean(),
      px,
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({ k: fc.constant("vertex" as const), type: ptrType, n: fc.nat(), px }),
  },
  {
    weight: 3,
    arbitrary: fc
      .constantFrom("Escape", "Enter", "c", "Backspace", "x")
      .map((key) => ({ k: "key" as const, key })),
  },
  {
    weight: 3,
    arbitrary: fc
      .constantFrom(
        "0,0",
        "10,10",
        "@5,0",
        "@3<45",
        "@10<90",
        "@-5,2",
        "@",
        "4.2e9,1",
        "+5,.5",
        "l",
        "c",
        "rec",
        "pl",
        "m",
        "u",
        "redo",
        "e",
        "undo",
        "3",
        "d",
        "2p",
        "close",
        "'setvar",
        "osmode",
        "_line",
        "garbage",
        "@@",
        "1,",
        "  ",
        "99999999999999999999,1",
        "1e999,0",
        "constructor",
        "__proto__",
      )
      .map((text) => ({ k: "type" as const, text })),
  },
  {
    weight: 2,
    arbitrary: fc
      .constantFrom("undo" as const, "redo" as const, "delete" as const)
      .map((k) => ({ k })),
  },
  // What a layer panel or the agent does from outside the tools.
  {
    weight: 1,
    arbitrary: fc.record({
      k: fc.constant("newLayer" as const),
      name: fc.constantFrom("walls", "axes"),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      k: fc.constant("flags" as const),
      n: fc.nat(),
      visible: fc.boolean(),
      locked: fc.boolean(),
    }),
  },
);

const vertexOf = (editor: Editor, n: number): Vec2 => {
  const pts = [...editor.engine.doc.entities.ids()]
    .sort()
    .flatMap((id) =>
      defaultRegistry.snapPoints(editor.engine.doc.entities.get(id) as Entity).map((s) => s.point),
    );
  return pts[n % Math.max(1, pts.length)] ?? [0, 0];
};

/** Performs one event; returns how many calls it made on the editor or its engine. */
const apply = (editor: Editor, ev: Ev): number => {
  switch (ev.k) {
    case "tool":
      editor.setTool(ev.id);
      break;
    case "ptr":
      editor.pointer({ type: ev.type, world: [ev.x, ev.y], shift: ev.shift, pixelSize: ev.px });
      break;
    case "vertex":
      editor.pointer({ type: ev.type, world: vertexOf(editor, ev.n), pixelSize: ev.px });
      break;
    case "key":
      editor.key(ev.key);
      break;
    case "type":
      editor.typed(ev.text);
      break;
    case "undo":
      editor.undo();
      break;
    case "redo":
      editor.redo();
      break;
    case "delete":
      editor.deleteSelection();
      break;
    case "newLayer":
      try {
        const rec = editor.engine.execute(createLayer({ name: ev.name }));
        const op = rec.ops[0]?.op as { layer: { id: string } };
        editor.setLayer(op.layer.id);
        return 2;
      } catch (e) {
        if (!(e instanceof OpError)) throw e; // duplicate name: rejected, fine
      }
      break;
    case "flags": {
      const layers = editor.engine.doc.layerOrder;
      const id = layers[ev.n % layers.length] as string;
      editor.engine.execute(updateLayer({ id, set: { visible: ev.visible, locked: ev.locked } }));
      break;
    }
  }
  return 1;
};

/** Plays a session, checking per-event invariants. Returns the editor and its log. */
const play = (events: Ev[], gridSize: number) => {
  const sink = memorySink();
  const initial = createDrawing("d");
  const editor = new Editor({ engine: createTestEngine({ drawing: initial, sink }), gridSize });
  let notes = 0;
  editor.subscribe(() => notes++);
  for (const ev of events) {
    notes = 0;
    const calls = apply(editor, ev); // must not throw
    // one notification per call, whatever the call did (commit, prune, re-index, tool state)
    expect(notes).toBeLessThanOrEqual(calls);
    // nothing a user does through the editor ever hits an engine error: commands only commit what
    // runs (Step 17's dry run), delete only touches editable entities, undo and redo only what
    // exists. Refused input ("Unknown command") is feedback, not a failure.
    expect(editor.failure).toBeNull();
  }
  return { editor, sink, initial };
};

describe("Editor fuzzing: random user chaos", () => {
  it("never throws, never corrupts the drawing, and the log replays and restores to the live state", () => {
    fc.assert(
      fc.property(
        fc.array(arbEvent, { maxLength: 120, size: "max" }),
        fc.constantFrom(0, 5),
        (events, gridSize) => {
          const { editor, sink, initial } = play(events, gridSize);
          const doc = editor.engine.doc;
          // 1. every entity is valid, every record is valid (picks included)
          for (const e of doc.entities.values())
            expect(EntitySchema.safeParse(e).success).toBe(true);
          for (const r of sink.records)
            expect(TransactionRecordSchema.safeParse(r).success).toBe(true);
          // 2. event sourcing holds: replay gives the drawing, restore gives drawing AND history
          expect(hashDrawing(replay(initial, sink.records))).toBe(hashDrawing(doc));
          const restored = Engine.restore(initial, sink.records, {
            ids: sequentialIds(),
            clock: fixedClock(),
          });
          expect([restored.hash, restored.canUndo, restored.canRedo]).toEqual([
            editor.engine.hash,
            editor.engine.canUndo,
            editor.engine.canRedo,
          ]);
          // 3. the selection only names entities that exist and can be seen
          for (const id of editor.selection.ids) {
            const e = doc.entities.get(id);
            expect(e).toBeDefined();
            expect(doc.layers[(e as Entity).layerId]?.visible).toBe(true);
          }
          // 4. the incrementally maintained index matches a fresh one
          const fresh = new SpatialIndex();
          fresh.rebuild(doc);
          expect(editor.index.size).toBe(fresh.size);
          for (const id of [...doc.entities.ids()])
            expect(editor.index.boundsOf(id)).toEqual(fresh.boundsOf(id));
          // 5. and window search matches brute force, in draw order
          const box = { minX: -10, minY: -10, maxX: 10, maxY: 10 };
          const brute = [...doc.entities.ids()]
            .sort()
            .filter((id) =>
              bboxesIntersect(defaultRegistry.bounds(doc.entities.get(id) as Entity), box),
            );
          expect([...editor.index.search(box)]).toEqual(brute);
          // 6. the current layer always exists
          expect(doc.layers[editor.layerId]).toBeDefined();
        },
      ),
      { numRuns: 300 },
    );
  });

  it("is reproducible: the same events give the same log (an RL episode replays from its inputs)", () => {
    fc.assert(
      fc.property(fc.array(arbEvent, { maxLength: 80, size: "max" }), (events) => {
        const strip = (s: ReturnType<typeof play>) =>
          s.sink.records.map((r) => [r.command, r.args, r.picks, r.hashAfter]);
        expect(strip(play(events, 5))).toEqual(strip(play(events, 5)));
      }),
      { numRuns: 100 },
    );
  });

  it("undoing everything the user did always returns to the empty drawing", () => {
    fc.assert(
      fc.property(fc.array(arbEvent, { maxLength: 100, size: "max" }), (events) => {
        const { editor, initial } = play(events, 5);
        for (let i = 0; i < 10_000 && (editor.engine.canUndo || editor.busy); i++) editor.undo();
        expect(editor.engine.canUndo).toBe(false);
        expect(hashDrawing(editor.engine.doc)).toBe(hashDrawing(initial));
      }),
      { numRuns: 200 },
    );
  });
});
