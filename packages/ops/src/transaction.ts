import { z } from "zod";
import { OpSchema } from "./op";

export const ActorSchema = z.strictObject({
  type: z.enum(["human", "agent", "system"]),
  id: z.string().min(1),
  version: z.string().optional(), // agent/model version, later
});

/** Where the change came from. Later: the YAML pane, natural language, the agent, DXF import. */
export const SourceSchema = z.enum([
  "canvas",
  "yaml",
  "nl",
  "agent",
  "import",
  "undo",
  "redo",
  "cli",
]);

export const LoggedOpSchema = z.strictObject({
  opId: z.string().min(1), // idempotency key
  op: OpSchema,
  inverse: OpSchema, // stored so undo never has to recompute
});

/**
 * One user intent = one transaction = one undo step = one logical entry in the log.
 * `command` + `args` record the high-level intent; `ops` record exactly what changed.
 */
export const TransactionRecordSchema = z.strictObject({
  txId: z.string().min(1),
  drawingId: z.string().min(1),
  sessionId: z.string().min(1),
  command: z.string().min(1),
  args: z.unknown(),
  actor: ActorSchema,
  source: SourceSchema,
  clientTs: z.string(),
  ops: z.array(LoggedOpSchema).min(1),
});

export type Actor = z.infer<typeof ActorSchema>;
export type Source = z.infer<typeof SourceSchema>;
export type LoggedOp = z.infer<typeof LoggedOpSchema>;
export type TransactionRecord = z.infer<typeof TransactionRecordSchema>;
