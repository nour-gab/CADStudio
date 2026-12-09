import { z } from "zod";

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

export const StyleSchema = z.strictObject({
  color: z.string().optional(),
  lineweight: z.number().positive().optional(),
});

const entityBase = {
  id: z.string().min(1),
  layerId: z.string().min(1),
  style: StyleSchema.optional(),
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

export const PolylineSchema = z.strictObject({
  ...entityBase,
  type: z.literal("polyline"),
  pts: z.array(Vec2Schema).min(2),
  closed: z.boolean(),
});

// A discriminated union picks the right schema by looking at the `type` field.
export const EntitySchema = z.discriminatedUnion("type", [
  LineSchema,
  CircleSchema,
  PolylineSchema,
]);

export const LayerSchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  color: z.string(),
  visible: z.boolean(),
  locked: z.boolean(),
});

export const DrawingSchema = z.strictObject({
  id: z.string().min(1),
  units: z.enum(["mm", "cm", "m", "in"]),
  schemaVersion: z.number().int().positive(),
  entities: z.record(z.string(), EntitySchema),
  layers: z.record(z.string(), LayerSchema),
  layerOrder: z.array(z.string()),
});

export type Line = z.infer<typeof LineSchema>;
export type Circle = z.infer<typeof CircleSchema>;
export type Polyline = z.infer<typeof PolylineSchema>;
export type Entity = z.infer<typeof EntitySchema>;
export type Layer = z.infer<typeof LayerSchema>;
export type Drawing = z.infer<typeof DrawingSchema>;
export type EntityType = Entity["type"];

export const SCHEMA_VERSION = 1;
export const DEFAULT_LAYER_ID = "layer-0";
