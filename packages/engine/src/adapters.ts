import type { TransactionRecord } from "@cadweb/ops";
import { uuidv7 } from "uuidv7";
import type { Clock, IdGenerator, OpSink } from "./ports";

/** Production ids: UUIDv7, time-ordered and monotonic within a process (sorts in creation order). */
export const uuidV7Ids = (): IdGenerator => ({ next: () => uuidv7() });

/**
 * Test ids: "id-00000001", "id-00000002", ... Predictable, so tests and snapshots are stable.
 * Zero-padded so they SORT in creation order ("id-10" would sort before "id-9"): the IdGenerator
 * contract, which draw order relies on.
 */
export const sequentialIds = (prefix = "id"): IdGenerator => {
  let n = 0;
  return { next: () => `${prefix}-${String(++n).padStart(8, "0")}` };
};

export const systemClock: Clock = { now: () => new Date().toISOString() };

export const fixedClock = (iso = "2026-01-01T00:00:00.000Z"): Clock => ({ now: () => iso });

/** Keeps every committed transaction in an array. */
export const memorySink = (): OpSink & { records: TransactionRecord[] } => {
  const records: TransactionRecord[] = [];
  return { records, append: (r) => void records.push(r) };
};
