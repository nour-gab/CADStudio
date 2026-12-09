import type { TransactionRecord } from "@cadweb/ops";

/**
 * PORTS: the engine's only contact with the outside world. The engine never calls Date.now(),
 * Math.random() or fetch() directly, which is what makes it deterministic, testable, and
 * runnable in a browser, a server, a CLI, or an agent sandbox.
 */
/**
 * Contract: every id is new, and SORTS AFTER the previous one (string comparison). Draw order is id
 * order (ADR 0011), so this is what makes "created later" mean "drawn on top".
 */
export interface IdGenerator {
  next(): string;
}

export interface Clock {
  now(): string; // ISO-8601
}

/** Where committed transactions go: memory, an HTTP API, IndexedDB... */
export interface OpSink {
  append(record: TransactionRecord): void;
}
