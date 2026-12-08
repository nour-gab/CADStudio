import { EntitySchema } from "@cadweb/doc-model";
import { z } from "zod";

/**
 * The primitive operations. EVERY change to a drawing is one of these.
 * Keep this set small: high-level commands (move, rotate, trim...) expand into these.
 *
 * In `entity.patch`, `set` holds top-level fields to overwrite.
 * A value of `null` means "remove this optional field" (so inverses are JSON-safe).
 */
export const OpSchema = z.discriminatedUnion("t", [
  z.strictObject({ t: z.literal("entity.create"), entity: EntitySchema }),
  z.strictObject({ t: z.literal("entity.delete"), id: z.string().min(1) }),
  z.strictObject({
    t: z.literal("entity.patch"),
    id: z.string().min(1),
    set: z.record(z.string(), z.unknown()),
  }),
]);

export type Op = z.infer<typeof OpSchema>;
