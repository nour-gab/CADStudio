import { z } from "zod";
import { ColorSchema, LayerColorSchema, LineweightSchema } from "./color";

/**
 * Zod schemas are our single source of truth: they give us runtime validation
 * AND the TypeScript types (via z.infer). Later they also generate JSON Schema for the agent.
 */

// `.readonly()` makes the inferred type `readonly [number, number]`, matching geometry's Vec2.
// Zod's z.number() rejects NaN and Infinity, so bad coordinates can never enter a drawing.
// EVERY number in a schema goes through NumSchema: -0 becomes +0. JSON.stringify(-0) is "0" (Python
// writes "-0.0"), so letting -0 in would make in-memory state differ from its JSON, and TypeScript and
// Python hashes differ for the same drawing. (Found twice by property tests: in points, then in angles.)
export const NumSchema = z.number().transform((v) => (Object.is(v, -0) ? 0 : v));
export const Vec2Schema = z.tuple([NumSchema, NumSchema]).readonly();

// Schema v2 (Step 19): DXF's per-entity properties. A property that is ABSENT is ByLayer.
const entityBase = {
  id: z.string().min(1),
  layerId: z.string().min(1),
  color: ColorSchema.optional(),
  /** A linetype name from the drawing's table, or "ByBlock". */
  linetype: z.string().min(1).optional(),
  ltscale: z.number().positive().optional(),
  lineweight: LineweightSchema.optional(),
};

export const LineSchema = z.strictObject({
  ...entityBase,
  type: z.literal("line"),
  a: Vec2Schema,
  b: Vec2Schema,
});

export const CircleSchema = z.strictObject({
  ...entityBase,
  type: z.literal("circle"),
  c: Vec2Schema,
  r: z.number().positive(),
});

/** Angles in radians; the arc runs counter-clockwise from `start` to `end`, as in DXF. */
export const ArcSchema = z.strictObject({
  ...entityBase,
  type: z.literal("arc"),
  c: Vec2Schema,
  r: z.number().positive(),
  start: NumSchema,
  end: NumSchema,
});

/** `major`: centre to the end of the major axis; `ratio` minor/major; eccentric angles, CCW. */
export const EllipseSchema = z.strictObject({
  ...entityBase,
  type: z.literal("ellipse"),
  c: Vec2Schema,
  major: Vec2Schema.refine((v) => v[0] !== 0 || v[1] !== 0, "major axis must not be zero"),
  ratio: z.number().positive().max(1),
  start: NumSchema,
  end: NumSchema,
});

/**
 * `bulges[i]` bends the segment from pts[i] to the next point (the closing one for the last
 * point): tan(sweep / 4), positive counter-clockwise, as DXF's LWPOLYLINE. Absent: all straight.
 */
export const PolylineSchema = z
  .strictObject({
    ...entityBase,
    type: z.literal("polyline"),
    pts: z.array(Vec2Schema).min(2),
    closed: z.boolean(),
    bulges: z.array(NumSchema).optional(),
    /**
     * `widths[i]`: [start, end] width of the segment from pts[i] (the closing one for the last
     * point), as DXF's LWPOLYLINE. Absent: all zero (a thin line). Drawn filled; snaps, picks and
     * trims use the centreline, as in the reference.
     */
    widths: z.array(z.tuple([NumSchema, NumSchema])).optional(),
  })
  .refine((p) => !p.bulges || p.bulges.length === p.pts.length, {
    message: "bulges needs one entry per point",
    path: ["bulges"],
  })
  .refine((p) => !p.widths || p.widths.length === p.pts.length, {
    message: "widths needs one entry per point",
    path: ["widths"],
  })
  .refine((p) => !p.widths || p.widths.every(([a, b]) => a >= 0 && b >= 0), {
    message: "widths must not be negative",
    path: ["widths"],
  });

/** POINT: drawn with the drawing's PDMODE glyph at PDSIZE; snaps as a node. */
export const PointSchema = z.strictObject({
  ...entityBase,
  type: z.literal("point"),
  p: Vec2Schema,
});

const DirSchema = Vec2Schema.refine((v) => v[0] !== 0 || v[1] !== 0, "direction must not be zero");

/** XLINE: the infinite line through `base` along `dir` (a unit vector, as DXF stores it). */
export const XlineSchema = z.strictObject({
  ...entityBase,
  type: z.literal("xline"),
  base: Vec2Schema,
  dir: DirSchema,
});

/** RAY: the half-line from `base` along `dir` (a unit vector). */
export const RaySchema = z.strictObject({
  ...entityBase,
  type: z.literal("ray"),
  base: Vec2Schema,
  dir: DirSchema,
});

// A discriminated union picks the right schema by looking at the `type` field.
export const EntitySchema = z.discriminatedUnion("type", [
  LineSchema,
  CircleSchema,
  ArcSchema,
  EllipseSchema,
  PolylineSchema,
  PointSchema,
  XlineSchema,
  RaySchema,
]);

export const LayerSchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  color: LayerColorSchema,
  linetype: z.string().min(1),
  lineweight: LineweightSchema,
  /** On/off: an off layer is not drawn but its entities still regenerate. */
  visible: z.boolean(),
  /** Frozen: not drawn and not selectable (Step 22 makes freezing skip regeneration too). */
  frozen: z.boolean(),
  locked: z.boolean(),
  plot: z.boolean(),
  description: z.string().optional(),
});

/** A linetype: dash pattern in drawing units (positive dash, negative gap, 0 dot); empty = solid. */
export const LinetypeSchema = z.strictObject({
  name: z.string().min(1),
  description: z.string(),
  pattern: z.array(NumSchema),
});

/** Drawing-scope system variables (ADR 0017): they travel with the file and undo with it. */
export const VarValueSchema = z.union([NumSchema, z.string()]);

/** The file form: entities as a plain `id → entity` record. */
export const DrawingJsonSchema = z.strictObject({
  id: z.string().min(1),
  units: z.enum(["mm", "cm", "m", "in"]),
  schemaVersion: z.literal(2),
  entities: z.record(z.string(), EntitySchema),
  layers: z.record(z.string(), LayerSchema),
  layerOrder: z.array(z.string()),
  /** Keyed by upper-case name; "Continuous" is always there. */
  linetypes: z.record(z.string(), LinetypeSchema),
  vars: z.record(z.string(), VarValueSchema),
});

export type Line = z.infer<typeof LineSchema>;
export type Circle = z.infer<typeof CircleSchema>;
export type Arc = z.infer<typeof ArcSchema>;
export type Ellipse = z.infer<typeof EllipseSchema>;
export type Polyline = z.infer<typeof PolylineSchema>;
export type Point = z.infer<typeof PointSchema>;
export type Xline = z.infer<typeof XlineSchema>;
export type Ray = z.infer<typeof RaySchema>;
export type Entity = z.infer<typeof EntitySchema>;
export type Layer = z.infer<typeof LayerSchema>;
export type Linetype = z.infer<typeof LinetypeSchema>;
export type DrawingJson = z.infer<typeof DrawingJsonSchema>;
export type EntityType = Entity["type"];

export const SCHEMA_VERSION = 2;
export const DEFAULT_LAYER_ID = "layer-0";
