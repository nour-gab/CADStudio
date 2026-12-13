import { EntitySchema, LayerSchema, LinetypeSchema, VarValueSchema } from "@cadweb/doc-model";
import { z } from "zod";

const id = z.string().min(1);
/** Top-level fields to overwrite. `null` means "remove this optional field" (keeps inverses JSON-safe). */
const patchSet = z.record(z.string(), z.unknown());

/**
 * The primitive operations. EVERY change to a drawing is one of these.
 * Keep this set small: high-level commands (move, rotate, trim...) expand into these.
 */
export const OpSchema = z.discriminatedUnion("t", [
  z.strictObject({ t: z.literal("entity.create"), entity: EntitySchema }),
  z.strictObject({ t: z.literal("entity.delete"), id }),
  z.strictObject({ t: z.literal("entity.patch"), id, set: patchSet }),
  // `index` = position in layerOrder; omitted = append. Set by the inverse of a delete.
  z.strictObject({
    t: z.literal("layer.create"),
    layer: LayerSchema,
    index: z.number().int().nonnegative().optional(),
  }),
  z.strictObject({ t: z.literal("layer.delete"), id }),
  z.strictObject({ t: z.literal("layer.patch"), id, set: patchSet }),
  // Step 19: the linetype table and drawing variables. `value: null` removes a variable.
  z.strictObject({ t: z.literal("linetype.load"), linetype: LinetypeSchema }),
  z.strictObject({ t: z.literal("linetype.unload"), name: id }),
  z.strictObject({ t: z.literal("var.set"), name: id, value: VarValueSchema.nullable() }),
]);

export type Op = z.infer<typeof OpSchema>;
