import type { Drawing } from "@cadweb/doc-model";
import { applyOps, type TransactionRecord } from "@cadweb/ops";

/**
 * Rebuild a drawing from its log. The log records every transaction (undo and redo included),
 * so replay is just "apply every op, in order". This is the heart of event sourcing.
 */
export const replay = (initial: Drawing, records: readonly TransactionRecord[]): Drawing =>
  records.reduce(
    (doc, r) =>
      applyOps(
        doc,
        r.ops.map((o) => o.op),
      ).doc,
    initial,
  );
