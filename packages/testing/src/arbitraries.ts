import {
  type Circle,
  DEFAULT_LAYER_ID,
  type Drawing,
  defaultRegistry,
  type Entity,
  type Line,
  type Polyline,
} from "@cadweb/doc-model";
import { add, type Vec2 } from "@cadweb/geometry";
import type { Op } from "@cadweb/ops";
import fc from "fast-check";

/**
 * Arbitraries = recipes that tell fast-check how to generate random-but-valid test data.
 * Everything here generates VALID entities; invalid input is covered by example tests.
 */
const coord = fc.double({ min: -10_000, max: 10_000, noNaN: true, noDefaultInfinity: true });
export const arbVec2: fc.Arbitrary<Vec2> = fc.tuple(coord, coord);

const layerId = fc.constant(DEFAULT_LAYER_ID);

export const arbLine: fc.Arbitrary<Line> = fc.record({
  id: fc.uuid(),
  type: fc.constant("line" as const),
  layerId,
  a: arbVec2,
  b: arbVec2,
});

export const arbCircle: fc.Arbitrary<Circle> = fc.record({
  id: fc.uuid(),
  type: fc.constant("circle" as const),
  layerId,
  c: arbVec2,
  r: fc.double({ min: 0.001, max: 10_000, noNaN: true, noDefaultInfinity: true }),
});

export const arbPolyline: fc.Arbitrary<Polyline> = fc.record({
  id: fc.uuid(),
  type: fc.constant("polyline" as const),
  layerId,
  pts: fc.array(arbVec2, { minLength: 2, maxLength: 8 }),
  closed: fc.boolean(),
});

export const arbEntity: fc.Arbitrary<Entity> = fc.oneof(arbLine, arbCircle, arbPolyline);

/**
 * An "intent" is what a user might try to do, described independently of the current drawing
 * (e.g. "delete the 3rd entity"). `intentToOp` turns it into a concrete, valid op for a given state.
 * This is how we generate long, realistic sequences of operations that are always applicable.
 */
export type Intent =
  | { kind: "create"; entity: Entity }
  | { kind: "delete"; pick: number }
  | { kind: "move"; pick: number; dx: number; dy: number };

export const arbIntent: fc.Arbitrary<Intent> = fc.oneof(
  fc.record({ kind: fc.constant("create" as const), entity: arbEntity }),
  fc.record({ kind: fc.constant("delete" as const), pick: fc.nat() }),
  fc.record({
    kind: fc.constant("move" as const),
    pick: fc.nat(),
    dx: fc.double({ min: -500, max: 500, noNaN: true, noDefaultInfinity: true }),
    dy: fc.double({ min: -500, max: 500, noNaN: true, noDefaultInfinity: true }),
  }),
);

export const intentToOp = (doc: Drawing, intent: Intent): Op | null => {
  const ids = Object.keys(doc.entities).sort();
  switch (intent.kind) {
    case "create":
      return doc.entities[intent.entity.id] ? null : { t: "entity.create", entity: intent.entity };
    case "delete": {
      if (ids.length === 0) return null;
      return { t: "entity.delete", id: ids[intent.pick % ids.length] as string };
    }
    case "move": {
      if (ids.length === 0) return null;
      const id = ids[intent.pick % ids.length] as string;
      const entity = doc.entities[id] as Entity;
      const set = defaultRegistry.mapPoints(entity, (p) => add(p, [intent.dx, intent.dy]));
      return { t: "entity.patch", id, set: set as Record<string, unknown> };
    }
  }
};
