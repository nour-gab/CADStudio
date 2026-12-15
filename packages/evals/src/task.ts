import { NumSchema, Vec2Schema } from "@cadweb/doc-model";
import { z } from "zod";

/** A shape a checker expects to find in the drawing (the result, not the steps). */
export const ShapeSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("line"), a: Vec2Schema, b: Vec2Schema }),
  z.strictObject({ type: z.literal("circle"), c: Vec2Schema, r: NumSchema }),
  /** Counter-clockwise from the point `from` to the point `to` (points, so no angle wraps). */
  z.strictObject({
    type: z.literal("arc"),
    c: Vec2Schema,
    r: NumSchema,
    from: Vec2Schema,
    to: Vec2Schema,
  }),
  /** `bulges` and `widths` as the entity stores them; absent means straight and thin. */
  z.strictObject({
    type: z.literal("polyline"),
    pts: z.array(Vec2Schema).min(2),
    closed: z.boolean(),
    bulges: z.array(NumSchema).optional(),
    widths: z.array(z.tuple([NumSchema, NumSchema])).optional(),
  }),
  z.strictObject({ type: z.literal("point"), p: Vec2Schema }),
  /** Any base on the line and any non-zero direction along it (either way) match. */
  z.strictObject({ type: z.literal("xline"), base: Vec2Schema, dir: Vec2Schema }),
  /** The start and the direction (this way) must match. */
  z.strictObject({ type: z.literal("ray"), base: Vec2Schema, dir: Vec2Schema }),
  /** A whole ellipse; with `from`/`to` an elliptical arc between those points, counter-clockwise. */
  z.strictObject({
    type: z.literal("ellipse"),
    c: Vec2Schema,
    major: Vec2Schema,
    ratio: NumSchema,
    from: Vec2Schema.optional(),
    to: Vec2Schema.optional(),
  }),
]);
export type Shape = z.infer<typeof ShapeSchema>;

/**
 * An eval task (design/agent-and-rl.md#eval-tasks): data, so the same task is a test today, a
 * student exercise, an agent benchmark (M5) and an RL reward (M6).
 */
export const TaskSchema = z.strictObject({
  id: z.string().regex(/^[a-z]+\/[a-z0-9-]+$/),
  discipline: z.enum([
    "general",
    "mechanical",
    "architecture",
    "civil",
    "electrical",
    "industrial",
  ]),
  difficulty: NumSchema.pipe(z.number().int().min(1).max(5)),
  /** Held-out tasks are never trained on (SFT, preferences, RL): they measure generalisation. */
  split: z.enum(["train", "heldout"]),
  /** A `.scr` that builds the starting drawing ("" = empty). shortcut: no DXF fixtures until Step 30. */
  start: z.string(),
  /** A `.scr` run first in another drawing that shares the clipboard (PASTEORIG between drawings). */
  source: z.string().optional(),
  instruction: z.string().min(1),
  checker: z.string(),
  params: z.record(z.string(), z.unknown()),
  tolerance: NumSchema.pipe(z.number().positive()),
  /** A reference `.scr`: proves the task can be solved with the commands that ship. */
  solution: z.string(),
});
export type Task = z.infer<typeof TaskSchema>;

export type CheckResult = { pass: boolean; score: number; reasons: string[] };
