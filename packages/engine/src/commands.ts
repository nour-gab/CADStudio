import {
  aci,
  CADWEB_LIN,
  ClipSchema,
  currentLayerId,
  DEFAULT_LAYER_ID,
  type Drawing,
  type Entity,
  type EntityRegistry,
  LayerColorSchema,
  LineweightSchema,
  NumSchema,
  newLayer,
  parseLin,
  rgbFromHex,
  VarValueSchema,
  Vec2Schema,
} from "@cadweb/doc-model";
import {
  add,
  distance,
  insidePolygon,
  reflection,
  rotation,
  scale,
  scaling,
  sub,
  type Transform,
  translation,
  type Vec2,
} from "@cadweb/geometry";
import { invalidFromIssues, type Op, OpError } from "@cadweb/ops";
import { z } from "zod";
import type { IdGenerator } from "./ports";

export type CommandContext = { registry: EntityRegistry; ids: IdGenerator };

/**
 * A Command is a user INTENT ("move these 3 things by (10, 5)"), described as data plus a pure
 * builder that expands it into primitive ops for the current drawing. The tool, the CLI, the YAML
 * pane and the agent all go through commands, so there is exactly one place where intent becomes change.
 */
export interface Command<A = unknown> {
  readonly name: string;
  readonly args: A;
  build(doc: Drawing, ctx: CommandContext): Op[];
}

/**
 * Everything about one command, declared ONCE (ADR 0005): its name, a one-line summary, its
 * arguments as a Zod schema, and how it expands into ops. Validation, error paths, the logged args,
 * the CLI and the agent's tool definition all come from this. M2 adds prompts and UI metadata.
 */
export type CommandSpec<S extends z.ZodType = z.ZodType> = {
  readonly name: string;
  readonly summary: string;
  readonly args: S;
  build(args: z.output<S>, doc: Drawing, ctx: CommandContext): Op[];
};

export type CommandFactory<S extends z.ZodType> = ((input: z.input<S>) => Command<z.output<S>>) & {
  readonly spec: CommandSpec<S>;
};

const instantiate = <S extends z.ZodType>(
  spec: CommandSpec<S>,
  input: unknown,
): Command<z.output<S>> => {
  const parsed = spec.args.safeParse(input);
  if (!parsed.success) throw invalidFromIssues(parsed.error.issues);
  const args = parsed.data;
  return { name: spec.name, args, build: (doc, ctx) => spec.build(args, doc, ctx) };
};

export const defineCommand = <S extends z.ZodType>(spec: CommandSpec<S>): CommandFactory<S> =>
  Object.assign((input: z.input<S>) => instantiate(spec, input), { spec });

// ---------- shared argument schemas ----------
const id = z.string().min(1);
const ids = z
  .array(id)
  .min(1)
  .refine((xs) => new Set(xs).size === xs.length, "ids must be unique")
  .describe("ids of existing entities");
const layerId = id.optional().describe("layer to draw on (default: the current layer, CLAYER)");
const finite = NumSchema;
const differentPoints = (args: { a: Vec2; b: Vec2 }) =>
  args.a[0] !== args.b[0] || args.a[1] !== args.b[1];

const requireEntity = (doc: Drawing, entityId: string): Entity => {
  const e = doc.entities.get(entityId);
  if (!e) throw new OpError("NOT_FOUND", `entity ${entityId}`, { entityId });
  return e;
};

// ---------- create ----------
export const createLine = defineCommand({
  name: "line.create",
  summary: "Draw a straight line from point a to point b.",
  args: z
    .strictObject({ a: Vec2Schema, b: Vec2Schema, layerId })
    .refine(differentPoints, { message: "a and b must be different points", path: ["b"] }),
  build: (args, doc, { ids }) => [
    {
      t: "entity.create",
      entity: {
        id: ids.next(),
        type: "line",
        layerId: args.layerId ?? currentLayerId(doc),
        a: args.a,
        b: args.b,
      },
    },
  ],
});

export const createCircle = defineCommand({
  name: "circle.create",
  summary: "Draw a circle from its centre c and radius r.",
  args: z.strictObject({ c: Vec2Schema, r: z.number().positive(), layerId }),
  build: (args, doc, { ids }) => [
    {
      t: "entity.create",
      entity: {
        id: ids.next(),
        type: "circle",
        layerId: args.layerId ?? currentLayerId(doc),
        c: args.c,
        r: args.r,
      },
    },
  ],
});

export const createArc = defineCommand({
  name: "arc.create",
  summary:
    "Draw an arc from its centre c and radius r, counter-clockwise from angle start to angle end (radians from +X).",
  args: z
    .strictObject({ c: Vec2Schema, r: z.number().positive(), start: finite, end: finite, layerId })
    .refine((a) => Number.isFinite(a.start) && Number.isFinite(a.end), {
      message: "start and end must be finite angles",
      path: ["end"],
    }),
  build: (args, doc, { ids }) => [
    {
      t: "entity.create",
      entity: {
        id: ids.next(),
        type: "arc",
        layerId: args.layerId ?? currentLayerId(doc),
        c: args.c,
        r: args.r,
        start: args.start,
        end: args.end,
      },
    },
  ],
});

export const createEllipse = defineCommand({
  name: "ellipse.create",
  summary:
    "Draw an ellipse or elliptical arc: centre c, major the vector from c to the end of the major axis, ratio minor/major in (0, 1], counter-clockwise from eccentric angle start to end (0 and 2π: whole).",
  args: z
    .strictObject({
      c: Vec2Schema,
      major: Vec2Schema,
      ratio: z.number().positive().max(1),
      start: finite.default(0),
      end: finite.default(2 * Math.PI),
      layerId,
    })
    .refine((a) => a.major[0] !== 0 || a.major[1] !== 0, {
      message: "the major axis must not be zero",
      path: ["major"],
    }),
  build: (args, doc, { ids }) => [
    {
      t: "entity.create",
      entity: {
        id: ids.next(),
        type: "ellipse",
        layerId: args.layerId ?? currentLayerId(doc),
        c: args.c,
        major: args.major,
        ratio: args.ratio,
        start: args.start,
        end: args.end,
      },
    },
  ],
});

export const createPoint = defineCommand({
  name: "point.create",
  summary: "Place a point object at p (drawn with PDMODE/PDSIZE; snaps as a node).",
  args: z.strictObject({ p: Vec2Schema, layerId }),
  build: (args, doc, { ids }) => [
    {
      t: "entity.create",
      entity: {
        id: ids.next(),
        type: "point",
        layerId: args.layerId ?? currentLayerId(doc),
        p: args.p,
      },
    },
  ],
});

/** DIVIDE and MEASURE: many points in one step. */
export const createPoints = defineCommand({
  name: "points.create",
  summary: "Place point objects at each of pts, in one step (DIVIDE, MEASURE).",
  args: z.strictObject({ pts: z.array(Vec2Schema).min(1).max(100_000), layerId }),
  build: (args, doc, { ids }) =>
    args.pts.map((p) => ({
      t: "entity.create" as const,
      entity: {
        id: ids.next(),
        type: "point" as const,
        layerId: args.layerId ?? currentLayerId(doc),
        p,
      },
    })),
});

const infinite = (type: "xline" | "ray", what: string) =>
  defineCommand({
    name: `${type}.create`,
    summary: `Draw ${what} through base along dir (any non-zero vector; stored as a unit vector).`,
    args: z
      .strictObject({ base: Vec2Schema, dir: Vec2Schema, layerId })
      .refine(
        (a) =>
          Number.isFinite(Math.hypot(a.dir[0], a.dir[1])) && Math.hypot(a.dir[0], a.dir[1]) > 0,
        {
          message: "the direction must not be zero",
          path: ["dir"],
        },
      ),
    build: (args, doc, { ids }) => {
      const l = Math.hypot(args.dir[0], args.dir[1]);
      return [
        {
          t: "entity.create",
          entity: {
            id: ids.next(),
            type,
            layerId: args.layerId ?? currentLayerId(doc),
            base: args.base,
            dir: [args.dir[0] / l, args.dir[1] / l],
          },
        },
      ];
    },
  });

export const createXline = infinite("xline", "an infinite construction line (XLINE)");
export const createRay = infinite("ray", "a half-infinite line (RAY) from base");

export const createPolyline = defineCommand({
  name: "polyline.create",
  summary:
    "Draw a polyline through the points pts; closed joins the last point to the first. bulges[i] bends the segment from pts[i] into an arc (tan of a quarter of its sweep, positive counter-clockwise); widths[i] is its [start, end] width.",
  args: z.strictObject({
    pts: z.array(Vec2Schema).min(2),
    closed: z.boolean().default(false),
    bulges: z.array(finite).optional(),
    widths: z.array(z.tuple([finite, finite])).optional(),
    layerId,
  }),
  build: (args, doc, { ids }) => [
    {
      t: "entity.create",
      entity: {
        id: ids.next(),
        type: "polyline",
        layerId: args.layerId ?? currentLayerId(doc),
        pts: args.pts,
        closed: args.closed,
        ...(args.bulges?.some((b) => b !== 0) && { bulges: args.bulges }),
        ...(args.widths?.some(([a, b]) => a !== 0 || b !== 0) && { widths: args.widths }),
      },
    },
  ],
});

export const createRectangle = defineCommand({
  name: "rectangle.create",
  summary:
    "Draw an axis-aligned rectangle (a closed polyline) from corner a to the opposite corner b.",
  args: z
    .strictObject({ a: Vec2Schema, b: Vec2Schema, layerId })
    .refine((r) => r.a[0] !== r.b[0] && r.a[1] !== r.b[1], {
      message: "a and b must differ in both x and y (the rectangle would be flat)",
      path: ["b"],
    }),
  // The corners are built from the given coordinates only, never by adding a width: the opposite
  // corner is exactly the point the user picked (ADR 0012).
  build: (args, doc, { ids }) => {
    const { a, b } = args;
    return [
      {
        t: "entity.create",
        entity: {
          id: ids.next(),
          type: "polyline",
          layerId: args.layerId ?? currentLayerId(doc),
          closed: true,
          pts: [a, [b[0], a[1]], b, [a[0], b[1]]],
        },
      },
    ];
  },
});

// ---------- transform ----------
const transform = (
  doc: Drawing,
  registry: EntityRegistry,
  entityIds: readonly string[],
  t: Transform,
  copyWith?: IdGenerator,
): Op[] =>
  entityIds.map((entityId) => {
    const e = requireEntity(doc, entityId);
    const set = registry.transform(e, t) as Record<string, unknown>;
    // Copy (grip modes, and later COPY's siblings): the original stays, a transformed copy is made.
    return copyWith
      ? { t: "entity.create" as const, entity: { ...e, ...set, id: copyWith.next() } as Entity }
      : { t: "entity.patch" as const, id: entityId, set };
  });
const copyFlag = z
  .boolean()
  .default(false)
  .describe("keep the originals and make transformed copies");

// Move and copy take the base point and its destination, not a vector (ADR 0012): `from` lands
// EXACTLY on `to`, so a corner snapped onto an endpoint really touches it. To move by a vector v,
// use from [0, 0] and to v (bit-identical to adding v).
const fromTo = {
  from: Vec2Schema.describe("base point (use [0, 0] to move by the vector `to`)"),
  to: Vec2Schema.describe("where the base point lands"),
};

export const moveEntities = defineCommand({
  name: "move",
  summary: "Move entities so that the base point from lands exactly on to.",
  args: z.strictObject({ ids, ...fromTo }),
  build: (args, doc, { registry }) =>
    transform(doc, registry, args.ids, translation(args.from, args.to)),
});

export const rotateEntities = defineCommand({
  name: "rotate",
  summary: "Rotate entities by angle (radians, counter-clockwise) around the point about.",
  args: z.strictObject({ ids, angle: finite, about: Vec2Schema, copy: copyFlag }),
  build: (args, doc, { registry, ids }) =>
    transform(
      doc,
      registry,
      args.ids,
      rotation(args.angle, args.about),
      args.copy ? ids : undefined,
    ),
});

export const mirrorEntities = defineCommand({
  name: "mirror",
  summary: "Mirror entities across the line through lineA and lineB.",
  args: z
    .strictObject({ ids, lineA: Vec2Schema, lineB: Vec2Schema, copy: copyFlag })
    .refine((a) => distance(a.lineA, a.lineB) > 0 && Number.isFinite(distance(a.lineA, a.lineB)), {
      message: "lineA and lineB must be different points, a finite distance apart",
      path: ["lineB"],
    }),
  build: (args, doc, { registry, ids }) =>
    transform(
      doc,
      registry,
      args.ids,
      reflection(args.lineA, args.lineB),
      args.copy ? ids : undefined,
    ),
});

export const scaleEntities = defineCommand({
  name: "scale",
  summary: "Scale entities by factor around the base point about.",
  args: z.strictObject({ ids, factor: z.number().positive(), about: Vec2Schema, copy: copyFlag }),
  build: (args, doc, { registry, ids }) =>
    transform(
      doc,
      registry,
      args.ids,
      scaling(args.factor, args.about),
      args.copy ? ids : undefined,
    ),
});

/**
 * ALIGN (Step 27): turn by `angle` and scale by `factor` about `from`, then move `from` onto `to`,
 * in one step. With angle 0 and factor 1 it is a MOVE (`from` lands exactly on `to`).
 */
export const alignEntities = defineCommand({
  name: "align",
  summary:
    "Move entities so from lands on to, turned by angle (radians, counter-clockwise) and scaled by factor about from (ALIGN).",
  args: z.strictObject({
    ids,
    ...fromTo,
    angle: finite.default(0),
    factor: z.number().positive().default(1),
  }),
  build: (args, doc, { registry }) => {
    const move = translation(args.from, args.to);
    const turn = rotation(args.angle, args.from);
    const size = scaling(args.factor, args.from);
    const [c, s] = [Math.cos(args.angle) * args.factor, Math.sin(args.angle) * args.factor];
    const t: Transform =
      args.angle === 0 && args.factor === 1
        ? move
        : { point: (p) => move.point(turn.point(size.point(p))), linear: [c, s, -s, c] };
    return transform(doc, registry, args.ids, t);
  },
});

/**
 * Drag grips to a point (Step 23): each listed grip of each entity goes to `to`, through the
 * registry's `stretchGrip`. Several grips at the same place (two lines meeting) move together.
 */
export const stretchGrips = defineCommand({
  name: "stretch",
  summary:
    "Drag grips to the point to: each {id, index} names grip number index of an entity (registry grip order). With from, every grip moves by to - from instead (several hot grips).",
  args: z.strictObject({
    grips: z.array(z.strictObject({ id, index: z.number().int().nonnegative() })).min(1),
    to: Vec2Schema,
    from: Vec2Schema.optional(),
    copy: copyFlag,
  }),
  build: (args, doc, { registry, ids }) => {
    const byEntity = new Map<string, number[]>();
    for (const g of args.grips) byEntity.set(g.id, [...(byEntity.get(g.id) ?? []), g.index]);
    return [...byEntity].map(([entityId, indexes]) => {
      let e = requireEntity(doc, entityId);
      const start = registry.grips(e); // grip positions before any of this entity's grips move
      let set: Record<string, unknown> = {};
      for (const i of indexes) {
        if (i >= start.length)
          throw new OpError("INVALID", `entity ${entityId} has no grip ${i}`, {
            entityId,
            path: ["grips"],
          });
        const g = start[i] as Vec2;
        const to: Vec2 = args.from
          ? [g[0] + args.to[0] - args.from[0], g[1] + args.to[1] - args.from[1]]
          : args.to;
        const patch = registry.stretchGrip(e, i, to);
        if (!patch)
          throw new OpError("INVALID", `grip ${i} of ${entityId} cannot go there`, {
            entityId,
            path: ["to"],
          });
        e = { ...e, ...patch } as Entity;
        set = { ...set, ...patch };
      }
      return args.copy
        ? { t: "entity.create" as const, entity: { ...e, id: ids.next() } }
        : {
            t: "entity.patch" as const,
            id: entityId,
            set,
          };
    });
  },
});

/**
 * STRETCH (Step 27): the points of each `stretch` entity inside one of the crossing `areas` move
 * by from→to (the registry's per-type rule), the rest stay; the `move` entities (picked one by
 * one, as the reference does) move whole. An entity with no point inside is left as it is.
 */
export const stretchEntities = defineCommand({
  name: "entity.stretch",
  summary:
    "STRETCH: move the points of the stretch entities that lie inside any of the crossing areas (polygons) from from to to; the move entities move whole.",
  args: z.strictObject({
    stretch: z.array(id).default([]).describe("entities whose points inside the areas move"),
    move: z.array(id).default([]).describe("entities that move whole"),
    areas: z
      .array(z.array(Vec2Schema).min(3))
      .describe("crossing windows or polygons, each as its corner points"),
    ...fromTo,
  }),
  build: (args, doc, { registry }) => {
    const t = translation(args.from, args.to);
    const inside = (p: Vec2) => args.areas.some((a) => insidePolygon(p, a));
    const ops: Op[] = transform(doc, registry, args.move, t);
    for (const entityId of args.stretch) {
      if (args.move.includes(entityId)) continue;
      const set = registry.stretch(requireEntity(doc, entityId), inside, t.point);
      if (set) ops.push({ t: "entity.patch", id: entityId, set: set as Record<string, unknown> });
    }
    return ops;
  },
});

// ---------- copy / delete ----------
export const copyEntities = defineCommand({
  name: "copy",
  summary:
    "Copy entities so that the copy's base point from lands exactly on to. The originals stay.",
  args: z.strictObject({
    ids,
    ...fromTo,
    count: z
      .number()
      .int()
      .min(1)
      .max(100_000)
      .default(1)
      .describe("copies in a row, each one from→to further on (COPY Array)"),
  }),
  build: (args, doc, { registry, ids }) => {
    const d = sub(args.to, args.from);
    return Array.from({ length: args.count }, (_, i) => {
      // the first copy lands exactly on `to`; the next ones are whole steps of from→to further
      const t = translation(args.from, i === 0 ? args.to : add(args.to, scale(d, i)));
      return args.ids.map((entityId) => {
        const source = requireEntity(doc, entityId);
        const moved = registry.transform(source, t);
        return {
          t: "entity.create" as const,
          entity: { ...source, ...moved, id: ids.next() } as Entity,
        };
      });
    }).flat();
  },
});

/**
 * ARRAY (Step 27): copies of the entities, one per item, each turned by its angle about `base`
 * and moved so `base` lands on its `to` (an angle of 0 lands it exactly). Rectangular, polar and
 * path arrays are all lists of items; the originals stay. Non-associative, as ARRAYCLASSIC.
 */
export const arrayEntities = defineCommand({
  name: "array",
  summary:
    "Copy entities once per item: each copy turned by angle (radians, counter-clockwise) about base, then moved so base lands on to. The originals stay.",
  args: z.strictObject({
    ids,
    base: Vec2Schema.describe("the point of the originals each item places"),
    items: z
      .array(
        z.strictObject({
          to: Vec2Schema.describe("where base lands for this copy"),
          angle: finite.default(0).describe("turn of this copy about base, radians"),
        }),
      )
      .min(1)
      .max(100_000),
  }),
  build: (args, doc, { registry, ids }) => {
    const sources = args.ids.map((entityId) => requireEntity(doc, entityId));
    return args.items.flatMap(({ to, angle }) => {
      const move = translation(args.base, to);
      const t: Transform =
        angle === 0
          ? move
          : {
              point: (p) => move.point(rotation(angle, args.base).point(p)),
              linear: rotation(angle).linear,
            };
      return sources.map((source) => ({
        t: "entity.create" as const,
        entity: { ...source, ...registry.transform(source, t), id: ids.next() } as Entity,
      }));
    });
  },
});

export const deleteEntities = defineCommand({
  name: "delete",
  summary: "Delete entities.",
  args: z.strictObject({ ids }),
  build: (args, doc) =>
    args.ids.map((entityId) => {
      requireEntity(doc, entityId); // fail early with NOT_FOUND instead of half-deleting
      return { t: "entity.delete" as const, id: entityId };
    }),
});

// ---------- layers ----------
// A colour as users type it: an ACI number (1 red ... 7 white/black ... 255) or a true colour.
// The parsed form is also accepted, so a logged command parses back (invariant 6).
const color = z
  .union([
    z.number().int().min(1).max(255),
    z.string().regex(/^#[0-9a-fA-F]{6}$/),
    LayerColorSchema,
  ])
  .describe("ACI colour number 1-255 (7 = white/black), or a true colour #rrggbb")
  .transform((c) =>
    typeof c === "number" ? aci(c) : typeof c === "string" ? (rgbFromHex(c) ?? aci(7)) : c,
  );

const linetype = z
  .string()
  .min(1)
  .describe('a loaded linetype name, e.g. "CONTINUOUS" or "HIDDEN"');
const layerFields = {
  color,
  linetype,
  lineweight: LineweightSchema.describe("lineweight in 1/100 mm (25 = 0.25 mm), -3 = default"),
  visible: z.boolean().describe("on (drawn) or off"),
  frozen: z.boolean().describe("frozen: not drawn, not selectable, not snappable"),
  locked: z.boolean().describe("locked: drawn faded, cannot be edited"),
  plot: z.boolean(),
  description: z.string(),
};
const isCurrent = (doc: Drawing, layerId: string) => currentLayerId(doc) === layerId;

export const createLayer = defineCommand({
  name: "layer.create",
  summary: "Create a layer. Names are unique, ignoring case.",
  args: z.strictObject({
    name: z.string().min(1),
    color: color.prefault(7),
    linetype: linetype.default("CONTINUOUS"),
    lineweight: layerFields.lineweight.default(-3),
    visible: z.boolean().default(true),
    frozen: z.boolean().default(false),
    locked: z.boolean().default(false),
    plot: z.boolean().default(true),
    description: z.string().optional(),
  }),
  build: (args, _doc, { ids }) => {
    const { description, ...rest } = args;
    const layer = newLayer(ids.next(), args.name, { ...rest, ...(description && { description }) });
    return [{ t: "layer.create", layer }];
  },
});

export const updateLayer = defineCommand({
  name: "layer.update",
  summary:
    "Change a layer: name, colour, linetype, lineweight, on/off, freeze, lock, plot, description. The current layer cannot be frozen; renaming it keeps it current.",
  args: z.strictObject({
    id,
    set: z
      .strictObject({
        name: z.string().min(1).optional(),
        ...Object.fromEntries(Object.entries(layerFields).map(([k, v]) => [k, v.optional()])),
      } as { name: z.ZodOptional<z.ZodString> } & {
        [K in keyof typeof layerFields]: z.ZodOptional<(typeof layerFields)[K]>;
      })
      .refine((s) => Object.keys(s).length > 0, "set at least one field"),
  }),
  build: (args, doc) => {
    const layer = doc.layers[args.id];
    if (!layer) throw new OpError("NOT_FOUND", `layer ${args.id}`, { layerId: args.id });
    const current = isCurrent(doc, args.id);
    if (current && args.set.frozen)
      throw new OpError("INVALID", "the current layer cannot be frozen", {
        layerId: args.id,
        path: ["set", "frozen"],
      });
    const ops: Op[] = [{ t: "layer.patch", id: args.id, set: args.set }];
    // CLAYER holds a NAME (as in DXF): a rename of the current layer must carry CLAYER along.
    if (current && args.set.name !== undefined && args.set.name !== layer.name)
      ops.push({ t: "var.set", name: "CLAYER", value: args.set.name });
    return ops;
  },
});

export const deleteLayer = defineCommand({
  name: "layer.delete",
  summary:
    "Delete an empty layer. Layer 0, the current layer and layers that hold entities cannot be deleted.",
  args: z.strictObject({ id }),
  build: (args, doc) => {
    if (isCurrent(doc, args.id) && args.id !== DEFAULT_LAYER_ID)
      throw new OpError("IN_USE", "the current layer cannot be deleted", { layerId: args.id });
    return [{ t: "layer.delete", id: args.id }];
  },
});

export const setCurrentLayer = defineCommand({
  name: "layer.current",
  summary: "Make a layer current: new entities are drawn on it. Frozen layers cannot be current.",
  args: z.strictObject({ id }),
  build: (args, doc) => {
    const layer = doc.layers[args.id];
    if (!layer) throw new OpError("NOT_FOUND", `layer ${args.id}`, { layerId: args.id });
    if (layer.frozen)
      throw new OpError("INVALID", `layer ${layer.name} is frozen`, { layerId: args.id });
    return [{ t: "var.set", name: "CLAYER", value: layer.name }];
  },
});

export const assignLayer = defineCommand({
  name: "layer.assign",
  summary: "Move entities to another layer.",
  args: z.strictObject({ ids, layerId: id }),
  build: (args, doc) =>
    args.ids.map((entityId) => {
      requireEntity(doc, entityId);
      return { t: "entity.patch" as const, id: entityId, set: { layerId: args.layerId } };
    }),
});

// ---------- properties ----------
export const updateEntities = defineCommand({
  name: "entity.update",
  summary:
    'Change entity fields: general properties (layerId, color {"kind":"aci","index":1} or {"kind":"rgb","r":0,"g":128,"b":255} or {"kind":"byblock"}, linetype, ltscale, lineweight) or geometry (a, b, c, r, pts, ...). A field set to null goes back to ByLayer.',
  args: z.strictObject({
    changes: z
      .array(
        z.strictObject({
          id,
          set: z
            .record(z.string(), z.unknown())
            .refine((s) => Object.keys(s).length > 0, "set at least one field")
            .refine((s) => !("id" in s || "type" in s), "id and type cannot change"),
        }),
      )
      .min(1)
      .refine((cs) => new Set(cs.map((c) => c.id)).size === cs.length, "ids must be unique"),
  }),
  // The op re-validates the whole entity (EntitySchema), so a bad field fails with its path.
  build: (args, doc) =>
    args.changes.map((c) => {
      requireEntity(doc, c.id);
      return { t: "entity.patch" as const, id: c.id, set: c.set }; // null removes = ByLayer
    }),
});

const BUNDLED = new Map(parseLin(CADWEB_LIN).map((l) => [l.name.toUpperCase(), l]));

export const loadLinetype = defineCommand({
  name: "linetype.load",
  summary:
    "Load a linetype into the drawing: one of the bundled ones by name (DASHED, HIDDEN, CENTER, PHANTOM, DOT, DASHDOT, DIVIDE, BORDER, each also with 2 and X2), or your own pattern.",
  args: z.strictObject({
    name: z.string().min(1),
    description: z.string().optional(),
    pattern: z
      .array(NumSchema)
      .optional()
      .describe("dash lengths: positive dash, negative gap, 0 dot (drawing units)"),
  }),
  build: (args) => {
    const bundled = BUNDLED.get(args.name.toUpperCase());
    if (!args.pattern && !bundled)
      throw new OpError("NOT_FOUND", `linetype ${args.name} is not in cadweb.lin`, {
        path: ["name"],
      });
    const linetype = args.pattern
      ? { name: args.name, description: args.description ?? "", pattern: args.pattern }
      : (bundled as NonNullable<typeof bundled>);
    return [{ t: "linetype.load", linetype }];
  },
});

// ---------- modify: pieces of an entity (Step 26) ----------
const GENERAL = ["layerId", "color", "linetype", "ltscale", "lineweight"] as const;
/** What a new piece inherits from its source: layer, colour, linetype, scale, lineweight. */
const generalOf = (e: Entity): Record<string, unknown> =>
  Object.fromEntries(GENERAL.filter((k) => e[k] !== undefined).map((k) => [k, e[k]]));
const shape = z
  .record(z.string(), z.unknown())
  .refine((s) => typeof s.type === "string", "every shape needs a type")
  .refine((s) => !("id" in s), "a shape has no id: it gets one")
  .describe('an entity without id, e.g. {"type":"line","a":[0,0],"b":[5,0]}');

export const replaceEntities = defineCommand({
  name: "entity.replace",
  summary:
    "Replace entities by shapes (TRIM, EXTEND, FILLET), in one step: each shape keeps its source's layer, colour and linetype unless it sets them, and the first keeps the source's id. No shapes: the entity is deleted.",
  args: z.strictObject({
    changes: z
      .array(z.strictObject({ id, with: z.array(shape) }))
      .min(1)
      .refine((cs) => new Set(cs.map((c) => c.id)).size === cs.length, "ids must be unique"),
  }),
  build: (args, doc, { ids }) =>
    args.changes.flatMap((c) => {
      const general = generalOf(requireEntity(doc, c.id));
      return [
        { t: "entity.delete" as const, id: c.id },
        ...c.with.map((s, i) => ({
          t: "entity.create" as const,
          entity: { ...general, ...s, id: i === 0 ? c.id : ids.next() } as Entity,
        })),
      ];
    }),
});

export const deriveEntities = defineCommand({
  name: "entity.derive",
  summary:
    "Create shapes from a source entity that stays (OFFSET): each keeps the source's layer, colour and linetype unless it sets them.",
  args: z.strictObject({ from: id, shapes: z.array(shape).min(1) }),
  build: (args, doc, { ids }) => {
    const general = generalOf(requireEntity(doc, args.from));
    return args.shapes.map((s) => ({
      t: "entity.create" as const,
      entity: { ...general, ...s, id: ids.next() } as Entity,
    }));
  },
});

// ---------- clipboard (Step 27) ----------
/**
 * PASTECLIP, PASTEORIG: the clipboard's objects with NEW ids, moved so its base point lands on
 * `to`. A layer is matched by name (ignoring case); one the drawing lacks is created with the
 * source's settings, and so is a linetype it lacks, as the reference does. One step.
 */
export const pasteClip = defineCommand({
  name: "paste",
  summary:
    "Paste clipboard objects (COPYCLIP's format) with new ids so the clip's base point lands on to; missing layers and linetypes are created.",
  args: z.strictObject({ clip: ClipSchema, to: Vec2Schema }),
  build: (args, doc, { registry, ids }) => {
    const ops: Op[] = [];
    for (const lt of args.clip.linetypes)
      if (!doc.linetypes[lt.name.toUpperCase()]) ops.push({ t: "linetype.load", linetype: lt });
    const layerOf = new Map<string, string>();
    for (const layer of args.clip.layers) {
      const name = layer.name.toLowerCase();
      const there = Object.values(doc.layers).find((l) => l.name.toLowerCase() === name);
      if (there) layerOf.set(layer.id, there.id);
      else {
        const id = ids.next();
        layerOf.set(layer.id, id);
        ops.push({ t: "layer.create", layer: { ...layer, id } });
      }
    }
    const t = translation(args.clip.base, args.to);
    for (const e of args.clip.entities)
      ops.push({
        t: "entity.create",
        entity: {
          ...e,
          ...registry.transform(e, t),
          id: ids.next(),
          layerId: layerOf.get(e.layerId) ?? currentLayerId(doc),
        } as Entity,
      });
    return ops;
  },
});

// ---------- drawing variables ----------
export const setVar = defineCommand({
  name: "var.set",
  summary:
    "Set a drawing-scope system variable (it is saved with the drawing and undoes with it). Validation by the variable's type happens in Vars.",
  args: z.strictObject({ name: id, value: VarValueSchema }),
  build: (args) => [{ t: "var.set", name: args.name.toUpperCase(), value: args.value }],
});

// ---------- the list ----------
const factories = [
  createLine,
  createCircle,
  createArc,
  createEllipse,
  createPolyline,
  createRectangle,
  createPoint,
  createPoints,
  createXline,
  createRay,
  moveEntities,
  rotateEntities,
  mirrorEntities,
  scaleEntities,
  alignEntities,
  stretchGrips,
  stretchEntities,
  copyEntities,
  arrayEntities,
  deleteEntities,
  createLayer,
  updateLayer,
  deleteLayer,
  setCurrentLayer,
  assignLayer,
  updateEntities,
  replaceEntities,
  deriveEntities,
  pasteClip,
  loadLinetype,
  setVar,
] as const;

/** Every built-in command. The M2 command registry builds on this list. */
export const commandSpecs: readonly CommandSpec[] = factories.map(
  (f) => f.spec as unknown as CommandSpec,
);

const byName = new Map(commandSpecs.map((s) => [s.name, s]));

/** Build a command from its name and plain-JSON arguments: the path the CLI and the agent use. */
export const parseCommand = (name: string, args: unknown): Command => {
  const spec = byName.get(name);
  if (!spec) throw new OpError("NOT_FOUND", `unknown command "${name}"`, { path: ["command"] });
  return instantiate(spec, args);
};

export type ToolSchema = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};

/** Every command as a tool definition (JSON Schema of its input), for the agent. */
export const toolSchemas = (): ToolSchema[] =>
  commandSpecs.map((s) => ({
    name: s.name,
    description: s.summary,
    inputSchema: JSON.parse(
      JSON.stringify(z.toJSONSchema(s.args, { io: "input" }), (key, value) =>
        // Zod marks readonly tuples `readOnly`, which in JSON Schema means "server-provided".
        key === "readOnly" ? undefined : value,
      ),
    ) as Record<string, unknown>,
  }));
