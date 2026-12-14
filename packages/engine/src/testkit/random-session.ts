import { createDrawing, DEFAULT_LAYER_ID } from "@cadweb/doc-model";
import { OpError } from "@cadweb/ops";
import { arbVec2 } from "@cadweb/testing";
import fc from "fast-check";
import { memorySink } from "../adapters";
import {
  assignLayer,
  type Command,
  createCircle,
  createLayer,
  createLine,
  createPoint,
  createRay,
  createRectangle,
  createXline,
  deleteEntities,
  deleteLayer,
  moveEntities,
  rotateEntities,
  updateLayer,
} from "../commands";
import type { Engine } from "../engine";
import { createTestEngine } from "./test-engine";

/**
 * TEST KIT: random "user sessions" (draw, edit, layers, hide/lock, undo, redo...) that every
 * package's property tests reuse: the engine checks its invariants with them, the editor checks its
 * spatial index against brute force with them. Not part of the runtime API (`pnpm arch` keeps
 * testkits out of production code).
 */

export type Action =
  | { k: "line"; a: [number, number]; b: [number, number] }
  | { k: "circle"; c: [number, number]; r: number }
  | { k: "rect"; a: [number, number]; b: [number, number] }
  | { k: "point"; p: [number, number] }
  | { k: "xline" | "ray"; base: [number, number]; dir: [number, number] }
  | { k: "move"; pick: number; from: [number, number]; to: [number, number] }
  | { k: "rotate"; pick: number; angle: number }
  | { k: "delete"; pick: number }
  | { k: "stretch"; a: [number, number]; b: [number, number]; b2: [number, number] }
  | { k: "layer"; name: string }
  | { k: "dropLayer"; pick: number }
  | { k: "assign"; pick: number; layerPick: number }
  | { k: "layerFlags"; layerPick: number; visible: boolean; locked: boolean }
  | { k: "undo" }
  | { k: "redo" };

const small = fc.double({ min: -500, max: 500, noNaN: true, noDefaultInfinity: true });
const pos = fc.double({ min: 0.01, max: 500, noNaN: true, noDefaultInfinity: true });

export const arbAction: fc.Arbitrary<Action> = fc.oneof(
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
    a: arbVec2 as fc.Arbitrary<[number, number]>,
    b: arbVec2 as fc.Arbitrary<[number, number]>,
  }),
  fc.record({ k: fc.constant("point" as const), p: arbVec2 as fc.Arbitrary<[number, number]> }),
  fc.record({
    k: fc.constantFrom("xline" as const, "ray" as const),
    base: arbVec2 as fc.Arbitrary<[number, number]>,
    // axis-aligned too: then the bounds are finite on one axis
    dir: fc.oneof(
      fc.tuple(small, small),
      fc.constantFrom<[number, number]>([1, 0], [0, 1], [-1, 0]),
    ),
  }),
  fc.record({
    k: fc.constant("move" as const),
    pick: fc.nat(),
    from: fc.tuple(small, small),
    to: fc.tuple(small, small),
  }),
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
  fc.record({
    k: fc.constant("layerFlags" as const),
    layerPick: fc.nat(),
    visible: fc.boolean(),
    locked: fc.boolean(),
  }),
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
export const runAction = (engine: Engine, a: Action): void => {
  const before = engine.doc;
  try {
    const cmd = commandFor(engine, a);
    if (cmd) engine.execute(cmd);
  } catch (e) {
    // Some random commands are SUPPOSED to fail (duplicate layer name, layer in use, layer 0, a
    // zero-length line). A failure must be a typed OpError and must change nothing.
    if (!(e instanceof OpError)) throw e;
    if (engine.doc !== before) throw new Error("a failed command changed the drawing");
  }
};

/** The command for one random action (null when it doesn't apply yet; undo/redo run directly). */
const commandFor = (engine: Engine, a: Action): Command | null => {
  const ids = engine.doc.entities.ids();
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
      cmd = createRectangle({ a: a.a, b: a.b });
      break;
    case "point":
      cmd = createPoint({ p: a.p });
      break;
    case "xline":
      cmd = createXline({ base: a.base, dir: a.dir });
      break;
    case "ray":
      cmd = createRay({ base: a.base, dir: a.dir });
      break;
    case "move":
      if (ids.length) cmd = moveEntities({ ids: [pick(a.pick)], from: a.from, to: a.to });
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
    case "layerFlags": {
      const layers = engine.doc.layerOrder;
      cmd = updateLayer({
        id: layers[a.layerPick % layers.length] as string,
        set: { visible: a.visible, locked: a.locked },
      });
      break;
    }
    case "undo":
      engine.undo();
      return null;
    case "redo":
      engine.redo();
      return null;
  }
  return cmd;
};

export const freshEngine = () => {
  const sink = memorySink();
  const initial = createDrawing("d");
  return { engine: createTestEngine({ drawing: initial, sink }), sink, initial };
};

export const arbActions = fc.array(arbAction, { maxLength: 60 });
