import {
  type Arc,
  type Circle,
  type Color,
  DEFAULT_LAYER_ID,
  type Drawing,
  defaultRegistry,
  type Ellipse,
  type Entity,
  type Layer,
  type Line,
  newLayer,
  type Polyline,
} from "@cadweb/doc-model";
import { translation, type Vec2 } from "@cadweb/geometry";
import type { Op } from "@cadweb/ops";
import fc from "fast-check";

/**
 * Arbitraries = recipes that tell fast-check how to generate random-but-valid test data.
 * Everything here generates VALID entities; invalid input is covered by example tests.
 */
const coord = fc.double({ min: -10_000, max: 10_000, noNaN: true, noDefaultInfinity: true });
export const arbVec2: fc.Arbitrary<Vec2> = fc.tuple(coord, coord);

const layerId = fc.constant(DEFAULT_LAYER_ID);
const angle = fc.double({ min: -7, max: 7, noNaN: true });

export const arbColor: fc.Arbitrary<Color> = fc.oneof(
  fc.record({ kind: fc.constant("aci" as const), index: fc.integer({ min: 1, max: 255 }) }),
  fc.record({
    kind: fc.constant("rgb" as const),
    r: fc.integer({ min: 0, max: 255 }),
    g: fc.integer({ min: 0, max: 255 }),
    b: fc.integer({ min: 0, max: 255 }),
  }),
  fc.constant({ kind: "byblock" as const }),
);
/** Some lines carry their own colour; the rest are ByLayer (no colour), as in real drawings. */
export const arbLine: fc.Arbitrary<Line> = fc
  .record({
    id: fc.uuid(),
    type: fc.constant("line" as const),
    layerId,
    a: arbVec2,
    b: arbVec2,
    color: fc.option(arbColor, { nil: undefined }),
  })
  .map(({ color, ...e }) => (color ? { ...e, color } : e));

export const arbCircle: fc.Arbitrary<Circle> = fc.record({
  id: fc.uuid(),
  type: fc.constant("circle" as const),
  layerId,
  c: arbVec2,
  r: fc.double({ min: 0.001, max: 10_000, noNaN: true, noDefaultInfinity: true }),
});

export const arbPolyline: fc.Arbitrary<Polyline> = fc.oneof(
  fc.record({
    id: fc.uuid(),
    type: fc.constant("polyline" as const),
    layerId,
    pts: fc.array(arbVec2, { minLength: 2, maxLength: 8 }),
    closed: fc.boolean(),
  }),
  fc.array(arbVec2, { minLength: 2, maxLength: 8 }).chain((pts) =>
    fc.record({
      id: fc.uuid(),
      type: fc.constant("polyline" as const),
      layerId,
      pts: fc.constant(pts),
      closed: fc.boolean(),
      bulges: fc.array(fc.oneof(fc.constant(0), fc.double({ min: -3, max: 3, noNaN: true })), {
        minLength: pts.length,
        maxLength: pts.length,
      }),
    }),
  ),
);

export const arbArc: fc.Arbitrary<Arc> = fc.record({
  id: fc.uuid(),
  type: fc.constant("arc" as const),
  layerId,
  c: arbVec2,
  r: fc.double({ min: 0.001, max: 10_000, noNaN: true, noDefaultInfinity: true }),
  start: angle,
  end: angle,
});

export const arbEllipse: fc.Arbitrary<Ellipse> = fc.record({
  id: fc.uuid(),
  type: fc.constant("ellipse" as const),
  layerId,
  c: arbVec2,
  major: fc
    .tuple(fc.double({ min: 0.001, max: 10_000, noNaN: true }), angle)
    .map(([l, a]): Vec2 => [l * Math.cos(a), l * Math.sin(a)]),
  ratio: fc.double({ min: 0.01, max: 1, noNaN: true }),
  start: angle,
  end: angle,
});

export const arbEntity: fc.Arbitrary<Entity> = fc.oneof(
  arbLine,
  arbCircle,
  arbPolyline,
  arbArc,
  arbEllipse,
);

/**
 * An "intent" is what a user might try to do, described independently of the current drawing
 * (e.g. "delete the 3rd entity"). `intentToOp` turns it into a concrete, valid op for a given state.
 * This is how we generate long, realistic sequences of operations that are always applicable.
 */
export type Intent =
  | { kind: "create"; entity: Entity }
  | { kind: "delete"; pick: number }
  | { kind: "move"; pick: number; dx: number; dy: number }
  | { kind: "createLayer"; layer: Layer }
  | { kind: "patchLayer"; pick: number; visible: boolean; locked: boolean; name: string }
  | { kind: "deleteLayer"; pick: number }
  | { kind: "setLayer"; pick: number; layerPick: number }
  | { kind: "setVar"; name: string; value: number | null }
  | { kind: "loadLinetype"; name: string }
  | { kind: "unloadLinetype"; pick: number }
  | { kind: "layerLinetype"; pick: number; ltPick: number };

/** A small pool of names, so name clashes (and their rejection) actually happen. */
const arbLayerName = fc.constantFrom(
  "walls",
  "WALLS",
  "dims",
  "hidden",
  "centre",
  "text",
  "grid",
  "notes",
  "electrical",
  "furniture",
);

export const arbLayer: fc.Arbitrary<Layer> = fc
  .record({
    id: fc.uuid(),
    name: arbLayerName,
    color: arbColor.filter((c) => c.kind !== "byblock"),
    visible: fc.boolean(),
    frozen: fc.boolean(),
    locked: fc.boolean(),
  })
  .map(({ id, name, ...rest }) => newLayer(id, name, rest as Partial<Layer>));

/**
 * Weighted so sessions build several layers and then delete from the MIDDLE of the order:
 * a bug in delete's inverse position was invisible to the properties until these weights existed.
 */
export const arbIntent: fc.Arbitrary<Intent> = fc.oneof(
  { weight: 3, arbitrary: fc.record({ kind: fc.constant("create" as const), entity: arbEntity }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("delete" as const), pick: fc.nat() }) },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant("move" as const),
      pick: fc.nat(),
      dx: fc.double({ min: -500, max: 500, noNaN: true, noDefaultInfinity: true }),
      dy: fc.double({ min: -500, max: 500, noNaN: true, noDefaultInfinity: true }),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({ kind: fc.constant("createLayer" as const), layer: arbLayer }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("patchLayer" as const),
      pick: fc.nat(),
      visible: fc.boolean(),
      locked: fc.boolean(),
      name: arbLayerName,
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({ kind: fc.constant("deleteLayer" as const), pick: fc.nat() }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("setLayer" as const),
      pick: fc.nat(),
      layerPick: fc.nat(),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("setVar" as const),
      name: fc.constantFrom("SNAPUNIT", "GRIDMODE", "ltscale"),
      value: fc.option(fc.integer({ min: 0, max: 20 }), { nil: null }),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("loadLinetype" as const),
      name: fc.constantFrom("DASHED", "Hidden", "CENTER"),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant("unloadLinetype" as const), pick: fc.nat() }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("layerLinetype" as const),
      pick: fc.nat(),
      ltPick: fc.nat(),
    }),
  },
);

const nameTaken = (doc: Drawing, name: string, exceptId?: string) =>
  Object.values(doc.layers).some(
    (l) => l.id !== exceptId && l.name.toLowerCase() === name.toLowerCase(),
  );

export const intentToOp = (doc: Drawing, intent: Intent): Op | null => {
  const ids = doc.entities.ids();
  switch (intent.kind) {
    case "create":
      return doc.entities.get(intent.entity.id)
        ? null
        : { t: "entity.create", entity: intent.entity };
    case "delete": {
      if (ids.length === 0) return null;
      return { t: "entity.delete", id: ids[intent.pick % ids.length] as string };
    }
    case "move": {
      if (ids.length === 0) return null;
      const id = ids[intent.pick % ids.length] as string;
      const entity = doc.entities.get(id) as Entity;
      const set = defaultRegistry.transform(entity, translation([0, 0], [intent.dx, intent.dy]));
      return { t: "entity.patch", id, set: set as Record<string, unknown> };
    }
    case "createLayer": {
      const { layer } = intent;
      if (doc.layers[layer.id] || nameTaken(doc, layer.name)) return null;
      return { t: "layer.create", layer };
    }
    case "patchLayer": {
      const layerId = doc.layerOrder[intent.pick % doc.layerOrder.length] as string;
      const set: Record<string, unknown> = { visible: intent.visible, locked: intent.locked };
      if (!nameTaken(doc, intent.name, layerId)) set.name = intent.name;
      return { t: "layer.patch", id: layerId, set };
    }
    case "deleteLayer": {
      const layerId = doc.layerOrder[intent.pick % doc.layerOrder.length] as string;
      const inUse = doc.entities.values().some((e) => e.layerId === layerId);
      if (layerId === DEFAULT_LAYER_ID || inUse) return null;
      return { t: "layer.delete", id: layerId };
    }
    case "setLayer": {
      if (ids.length === 0) return null;
      const id = ids[intent.pick % ids.length] as string;
      const layerId = doc.layerOrder[intent.layerPick % doc.layerOrder.length] as string;
      return { t: "entity.patch", id, set: { layerId } };
    }
    case "setVar":
      return { t: "var.set", name: intent.name, value: intent.value };
    case "loadLinetype":
      return doc.linetypes[intent.name.toUpperCase()]
        ? null
        : {
            t: "linetype.load",
            linetype: { name: intent.name, description: "", pattern: [0.5, -0.25] },
          };
    case "unloadLinetype": {
      const names = Object.keys(doc.linetypes).sort();
      const name = names[intent.pick % names.length] as string;
      const used = (lt?: string) => lt?.toUpperCase() === name;
      if (name === "CONTINUOUS") return null;
      if (Object.values(doc.layers).some((l) => used(l.linetype))) return null;
      if (doc.entities.values().some((e) => used(e.linetype))) return null;
      return { t: "linetype.unload", name };
    }
    case "layerLinetype": {
      const layerId = doc.layerOrder[intent.pick % doc.layerOrder.length] as string;
      const names = Object.keys(doc.linetypes).sort();
      const lt = doc.linetypes[names[intent.ltPick % names.length] as string];
      return { t: "layer.patch", id: layerId, set: { linetype: lt?.name } };
    }
  }
};
