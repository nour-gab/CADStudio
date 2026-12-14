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

/** Version of the record format below. Bump it (and keep a reader for the old one) on any change. */
export const LOG_VERSION = 1;

/**
 * How the user obtained one POINT argument of a command (ADR 0013): snapped to an endpoint of
 * entity id-7, typed, a free click... Replay ignores it; it is data about HOW people draw, for
 * the agent (human sessions become trajectories that say "joined to that line's end") and, later,
 * for associative dimensions. Optional and additive: records without it stay valid (log v1).
 */
export const PickViaSchema = z.enum([
  "endpoint",
  "midpoint",
  "center",
  "quadrant",
  "intersection",
  "grid",
  "typed",
  "free",
  // Step 24: every object snap kind, and what the drafting pipeline produces
  "gcenter",
  "node",
  "insertion",
  "perpendicular",
  "tangent",
  "nearest",
  "apparent",
  "extension",
  "parallel",
  "tracking",
  "polar",
  "ortho",
]);
export const PickSchema = z.strictObject({
  /** Where the point sits in the command's args, e.g. ["b"] or ["pts", 2]. */
  path: z.array(z.union([z.string().min(1), z.number().int().nonnegative()])).min(1),
  via: PickViaSchema,
  /** The entities an object snap came from (empty for grid, typed and free points). */
  refs: z.array(z.string().min(1)),
});

/**
 * One user intent = one transaction = one undo step = one logical entry in the log.
 * `command` + `args` record the high-level intent; `ops` record exactly what changed.
 * The remaining fields exist so the log can be verified, restored and learned from (ADR 0010).
 */
export const TransactionRecordSchema = z.strictObject({
  logVersion: z.literal(LOG_VERSION),
  txId: z.string().min(1),
  /** 0, 1, 2... per drawing, with no gaps: the order of the log. */
  seq: z.number().int().nonnegative(),
  drawingId: z.string().min(1),
  /** The drawing schema version the ops were written against. */
  schemaVersion: z.number().int().positive(),
  sessionId: z.string().min(1),
  command: z.string().min(1),
  args: z.unknown(),
  picks: z.array(PickSchema).optional(),
  actor: ActorSchema,
  source: SourceSchema,
  clientTs: z.string(),
  ops: z.array(LoggedOpSchema).min(1),
  /** Drawing hash before and after: verifies replay, and identifies states across languages. */
  hashBefore: z.string().min(1),
  hashAfter: z.string().min(1),
  /**
   * The command run this transaction belongs to (Step 20): a LINE of three segments is three
   * transactions of one run, and U takes back the whole run, also after a reload. `id` is the run's
   * first txId; `name` is what U prints. Optional and additive (log v1).
   */
  run: z.strictObject({ id: z.string().min(1), name: z.string().min(1) }).optional(),
  /** For undo / redo records: the txId of the transaction being undone or redone. */
  undoes: z.string().min(1).optional(),
  redoes: z.string().min(1).optional(),
  /** Groups records into an episode (an agent run, an exercise) and links it to an eval task. */
  episodeId: z.string().min(1).optional(),
  taskId: z.string().min(1).optional(),
  /** Free-form string metadata, e.g. harness and prompt versions for agent actions. */
  meta: z.record(z.string(), z.string()).optional(),
});

export type Actor = z.infer<typeof ActorSchema>;
export type Pick = z.infer<typeof PickSchema>;
export type PickVia = z.infer<typeof PickViaSchema>;
export type Source = z.infer<typeof SourceSchema>;
export type LoggedOp = z.infer<typeof LoggedOpSchema>;
export type TransactionRecord = z.infer<typeof TransactionRecordSchema>;
export type Run = NonNullable<TransactionRecord["run"]>;
