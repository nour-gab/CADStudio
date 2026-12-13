import { DrawingJsonSchema } from "@cadweb/doc-model";
import { OpSchema } from "@cadweb/ops";
import { z } from "zod";

/** One undoable transaction as the engine keeps it: what to redo, what to undo, and its run. */
export const HistoryEntrySchema = z.strictObject({
  forward: z.array(OpSchema),
  inverse: z.array(OpSchema),
  txId: z.string().min(1),
  run: z.strictObject({ id: z.string().min(1), name: z.string().min(1) }).optional(),
});
export type HistoryEntry = z.infer<typeof HistoryEntrySchema>;

/**
 * An engine's state at one point of its log (Step 20): the drawing (file form), its hash, the seq
 * of the next record, and both history stacks. Records with seq ≥ `seq` come after it.
 */
export const EngineSnapshotSchema = z.strictObject({
  drawing: DrawingJsonSchema,
  hash: z.string().min(1),
  seq: z.number().int().nonnegative(),
  undo: z.array(HistoryEntrySchema),
  redo: z.array(HistoryEntrySchema),
});
export type EngineSnapshot = z.infer<typeof EngineSnapshotSchema>;
