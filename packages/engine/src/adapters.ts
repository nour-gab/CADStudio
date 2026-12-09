import type { TransactionRecord } from "@cadweb/ops";
import { uuidv7 } from "uuidv7";
import type { Clock, IdGenerator, OpSink } from "./ports";

/** Production ids: time-ordered UUIDv7. */
export const uuidV7Ids = (): IdGenerator => ({ next: () => uuidv7() });

/** Test ids: "id-1", "id-2", ... Predictable, so tests and snapshots are stable. */
export const sequentialIds = (prefix = "id"): IdGenerator => {
  let n = 0;
  return { next: () => `${prefix}-${++n}` };
};

export const systemClock: Clock = { now: () => new Date().toISOString() };

export const fixedClock = (iso = "2026-01-01T00:00:00.000Z"): Clock => ({ now: () => iso });

/** Keeps every committed transaction in an array. */
export const memorySink = (): OpSink & { records: TransactionRecord[] } => {
  const records: TransactionRecord[] = [];
  return { records, append: (r) => void records.push(r) };
};
