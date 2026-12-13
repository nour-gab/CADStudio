import { OpError, type TransactionRecord } from "@cadweb/ops";
import { Engine, type EngineOptions } from "./engine";
import type { OpSink } from "./ports";
import type { EngineSnapshot } from "./snapshot";

/** What the recent list and recovery know about a stored drawing. */
export type DrawingMeta = {
  readonly id: string;
  readonly name: string;
  /** ISO time of the last change. */
  readonly modified: string;
  /** Open in a tab when the app last ran: reopened on start (crash recovery). */
  readonly open: boolean;
  /** The drawing's hash when it was last saved to a file: differs = changes not in any file. */
  readonly savedHash?: string;
};

/**
 * PORT: where drawings are kept between sessions (IndexedDB in the app, memory in tests). Async,
 * and each method's promise resolves only once the data is durable.
 */
export interface DrawingStore {
  append(drawingId: string, record: TransactionRecord): Promise<void>;
  putSnapshot(drawingId: string, snapshot: EngineSnapshot): Promise<void>;
  /** The latest snapshot and every record from its seq on, in seq order (null: no such drawing). */
  load(
    drawingId: string,
  ): Promise<{ snapshot: EngineSnapshot; records: TransactionRecord[] } | null>;
  /** Forget records with seq ≥ `seq` (a tail that failed verification). */
  dropFrom(drawingId: string, seq: number): Promise<void>;
  putMeta(meta: DrawingMeta): Promise<void>;
  listMeta(): Promise<DrawingMeta[]>;
  remove(drawingId: string): Promise<void>;
}

export type SaveState = {
  /** Writes queued and not yet durable. */
  readonly pending: number;
  /** Records since the last snapshot (the host snapshots when idle and this is large). */
  readonly sinceSnapshot: number;
  /** Why the last write failed; cleared by the next success. */
  readonly error: string | null;
};

type Task = () => Promise<void>;

/**
 * The engine's sink for a stored drawing (Step 20, ADR 0007). `append` stays synchronous, as the
 * engine requires: it queues the record, and writes run strictly in order in the background. The
 * drawing in memory is ahead of the disk by `pending` records; a crash loses only those, and
 * reopening gives the state after the last durable record. A failed write keeps its place at the
 * head of the queue (nothing later is written out of order) and is retried with the next write or
 * `retry()`: the student keeps working and sees the error, instead of losing work to a rollback.
 */
export class PersistentLog implements OpSink {
  readonly #store: DrawingStore;
  readonly #id: string;
  readonly #onChange: () => void;
  readonly #queue: Task[] = [];
  #sinceSnapshot = 0;
  #error: string | null = null;
  #busy = false;
  #idle: Array<() => void> = [];

  constructor(store: DrawingStore, drawingId: string, onChange: () => void = () => {}) {
    this.#store = store;
    this.#id = drawingId;
    this.#onChange = onChange;
  }

  get state(): SaveState {
    return { pending: this.#queue.length, sinceSnapshot: this.#sinceSnapshot, error: this.#error };
  }

  append(record: TransactionRecord): void {
    this.#sinceSnapshot++;
    this.#enqueue(() => this.#store.append(this.#id, record));
  }

  /** Queue a snapshot (after every record already queued, so it never runs ahead of them). */
  checkpoint(snapshot: EngineSnapshot): void {
    this.#sinceSnapshot = 0;
    this.#enqueue(() => this.#store.putSnapshot(this.#id, snapshot));
  }

  retry(): void {
    void this.#pump();
  }

  /** Resolves once everything queued so far is durable (or the head write failed). */
  idle(): Promise<void> {
    return this.#queue.length === 0 && !this.#busy
      ? Promise.resolve()
      : new Promise((resolve) => this.#idle.push(resolve));
  }

  #enqueue(task: Task): void {
    this.#queue.push(task);
    this.#onChange();
    void this.#pump();
  }

  async #pump(): Promise<void> {
    if (this.#busy) return;
    this.#busy = true;
    try {
      while (this.#queue.length > 0) {
        const head = this.#queue[0] as Task;
        try {
          await head();
        } catch (e) {
          this.#error = e instanceof Error ? e.message : String(e);
          this.#onChange();
          return; // keep it at the head; retried by the next write or retry()
        }
        this.#queue.shift();
        if (this.#error) this.#error = null;
        this.#onChange();
      }
    } finally {
      this.#busy = false;
      if (this.#queue.length === 0 || this.#error) for (const r of this.#idle.splice(0)) r();
    }
  }
}

/**
 * Open a stored drawing: its latest snapshot, then every later record, each verified (ADR 0010).
 * A record that fails verification and everything after it are dropped from the store, and
 * `dropped` says how many: the student gets the last state that can be trusted, and a message.
 */
export const openFromStore = async (
  store: DrawingStore,
  drawingId: string,
  opts: Omit<EngineOptions, "drawing">,
): Promise<{ engine: Engine; dropped: number }> => {
  const data = await store.load(drawingId);
  if (!data) throw new OpError("NOT_FOUND", `drawing ${drawingId} is not stored here`);
  const engine = Engine.resume(data.snapshot, [], opts);
  for (const [i, record] of data.records.entries()) {
    try {
      engine.absorb(record);
    } catch (e) {
      if (!(e instanceof OpError)) throw e;
      await store.dropFrom(drawingId, record.seq);
      return { engine, dropped: data.records.length - i };
    }
  }
  return { engine, dropped: 0 };
};

/** A DrawingStore in memory (tests, the CLI). */
export const memoryDrawingStore = (): DrawingStore & {
  readonly records: Map<string, TransactionRecord[]>;
} => {
  const records = new Map<string, TransactionRecord[]>();
  const snapshots = new Map<string, EngineSnapshot>();
  const metas = new Map<string, DrawingMeta>();
  const clone = <T>(v: T): T => structuredClone(v);
  return {
    records,
    append: async (id, r) => {
      const list = records.get(id) ?? [];
      records.set(id, [...list.filter((x) => x.seq !== r.seq), clone(r)]);
    },
    putSnapshot: async (id, s) => void snapshots.set(id, clone(s)),
    load: async (id) => {
      const snapshot = snapshots.get(id);
      if (!snapshot) return null;
      const later = (records.get(id) ?? []).filter((r) => r.seq >= snapshot.seq);
      return { snapshot: clone(snapshot), records: clone(later).sort((a, b) => a.seq - b.seq) };
    },
    dropFrom: async (id, seq) =>
      void records.set(
        id,
        (records.get(id) ?? []).filter((r) => r.seq < seq),
      ),
    putMeta: async (m) => void metas.set(m.id, { ...m }),
    listMeta: async () => [...metas.values()],
    remove: async (id) => {
      records.delete(id);
      snapshots.delete(id);
      metas.delete(id);
    },
  };
};
