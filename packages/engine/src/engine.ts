import {
  combineHash,
  createDrawing,
  type Drawing,
  defaultRegistry,
  type EntityRegistry,
  entitySum,
  metaHash,
  updateEntitySum,
} from "@cadweb/doc-model";
import {
  type Actor,
  applyOps,
  LOG_VERSION,
  type LoggedOp,
  type Op,
  OpError,
  type Pick as OpPick,
  PickSchema,
  type Source,
  type TransactionRecord,
} from "@cadweb/ops";
import { memorySink } from "./adapters";
import type { Command } from "./commands";
import type { Clock, IdGenerator, OpSink } from "./ports";

export type ExecuteOptions = {
  /** How the user obtained the command's point arguments (snapped, typed, free). Logged, not replayed. */
  picks?: readonly OpPick[];
};

/** Does `path` lead to a point ([x, y], two finite numbers) inside `args`? */
const isPointAt = (args: unknown, path: readonly (string | number)[]): boolean => {
  let v: unknown = args;
  for (const k of path) {
    if (v === null || typeof v !== "object") return false;
    v = (v as Record<string | number, unknown>)[k];
  }
  return (
    Array.isArray(v) &&
    v.length === 2 &&
    v.every((n) => typeof n === "number" && Number.isFinite(n))
  );
};

export type EngineEvent = { type: "commit"; record: TransactionRecord; doc: Drawing };

export type EngineOptions = {
  /** Required: production passes uuidV7Ids(); tests use createTestEngine from "@cadweb/engine/testkit". */
  ids: IdGenerator;
  /** Required: production passes systemClock. */
  clock: Clock;
  drawing?: Drawing;
  sink?: OpSink;
  registry?: EntityRegistry;
  actor?: Actor;
  sessionId?: string;
  source?: Source;
  /** Stamped on every record: groups an agent run or an exercise, and links it to an eval task. */
  episodeId?: string;
  taskId?: string;
  /** Stamped on every record: e.g. { harness: "v3", prompt: "p12" } for agent actions. */
  meta?: Record<string, string>;
  /**
   * Called when a subscriber throws. The commit has already happened and stays valid; one broken
   * listener must not corrupt undo history or starve the others. Default: rethrow asynchronously,
   * so the error is still visible (console, test runner) without breaking the engine.
   */
  onListenerError?: (error: unknown, event: EngineEvent) => void;
};

/** What we remember about each committed user action so it can be undone and redone. */
type HistoryEntry = { forward: Op[]; inverse: Op[]; txId: string };
type Kind = "do" | "undo" | "redo";
/** The state after applying some ops, computed before anything is changed. */
type Next = { doc: Drawing; inverse: Op[]; meta: bigint; sum: bigint };

const rethrowLater = (error: unknown): void =>
  queueMicrotask(() => {
    throw error;
  });

const kindOf = (source: Source): Kind =>
  source === "undo" ? "undo" : source === "redo" ? "redo" : "do";

export class Engine {
  #doc: Drawing;
  #seq = 0;
  /** The two parts of the incremental drawing hash (see doc-model canonical.ts). */
  #meta: bigint;
  #sum: bigint;
  readonly #opts: EngineOptions;
  readonly #ids: IdGenerator;
  readonly #sink: OpSink;
  readonly #registry: EntityRegistry;
  readonly #sessionId: string;
  readonly #onListenerError: (error: unknown, event: EngineEvent) => void;
  readonly #undoStack: HistoryEntry[] = [];
  readonly #redoStack: HistoryEntry[] = [];
  readonly #listeners = new Set<(e: EngineEvent) => void>();

  constructor(opts: EngineOptions) {
    // Also checked at runtime: JavaScript callers (CLI, env server) don't get the type check.
    if (!opts?.ids || !opts?.clock)
      throw new Error("Engine needs `ids` and `clock` (tests: use createTestEngine)");
    this.#opts = opts;
    this.#ids = opts.ids;
    this.#sink = opts.sink ?? memorySink();
    this.#registry = opts.registry ?? defaultRegistry;
    this.#sessionId = opts.sessionId ?? this.#ids.next();
    this.#onListenerError = opts.onListenerError ?? rethrowLater;
    this.#doc = opts.drawing ?? createDrawing(this.#ids.next());
    this.#meta = metaHash(this.#doc); // the only full hash: once, at start
    this.#sum = entitySum(this.#doc.entities);
  }

  /**
   * Rebuild an engine from its log: the drawing AND the undo/redo history, so undo still works after
   * reopening a file or resuming an episode. Every record is verified (seq, drawing, hash before and
   * after, undo/redo targets); a log that does not match throws instead of producing a wrong drawing.
   * Records are not re-sent to the sink and listeners are not notified.
   */
  static restore(
    initial: Drawing,
    records: readonly TransactionRecord[],
    opts: Omit<EngineOptions, "drawing">,
  ): Engine {
    const engine = new Engine({ ...opts, drawing: initial });
    for (const record of records) engine.#absorb(record);
    return engine;
  }

  /** The current drawing. Immutable: never changes in place, a new object appears after each commit. */
  get doc(): Drawing {
    return this.#doc;
  }
  /** Hash of the current drawing, maintained incrementally. Always equals hashDrawing(doc). */
  get hash(): string {
    return combineHash(this.#meta, this.#sum);
  }
  /** The entity registry the engine builds commands with. Read models (index, snapper) must use the same. */
  get registry(): EntityRegistry {
    return this.#registry;
  }
  /** The txId that undo would take back next (the runtime groups a command's transactions by it). */
  get undoTop(): string | undefined {
    return this.#undoStack.at(-1)?.txId;
  }
  /** The txId that redo would bring back next. */
  get redoTop(): string | undefined {
    return this.#redoStack.at(-1)?.txId;
  }

  get canUndo(): boolean {
    return this.#undoStack.length > 0;
  }
  get canRedo(): boolean {
    return this.#redoStack.length > 0;
  }

  subscribe(listener: (e: EngineEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * Run a command as ONE atomic transaction. Throws (and changes nothing) if any op is invalid.
   * `picks` says how the user obtained the command's point arguments (ADR 0013); each must name a
   * point in the args.
   */
  execute(command: Command, opts: ExecuteOptions = {}): TransactionRecord {
    const picks = opts.picks ?? [];
    picks.forEach((pick, i) => {
      if (!isPointAt(command.args, pick.path))
        throw new OpError("INVALID", `pick ${i} does not name a point in the args`, {
          path: ["picks", i, "path"],
        });
    });
    const ops = command.build(this.#doc, { registry: this.#registry, ids: this.#ids });
    if (ops.length === 0)
      throw new OpError("INVALID", `command "${command.name}" produced no operations`);
    return this.#commit(ops, "do", {
      command: command.name,
      args: command.args,
      ...(picks.length > 0 && { picks: picks.map((p) => PickSchema.parse(p)) }),
      source: this.#opts.source ?? "canvas",
    });
  }

  /** Undo the last action. The undo is itself logged as a new transaction (the log is append-only). */
  undo(): TransactionRecord | null {
    const entry = this.#undoStack.at(-1);
    if (!entry) return null;
    return this.#commit(entry.inverse, "undo", {
      command: "undo",
      args: {},
      source: "undo",
      undoes: entry.txId,
    });
  }

  redo(): TransactionRecord | null {
    const entry = this.#redoStack.at(-1);
    if (!entry) return null;
    return this.#commit(entry.forward, "redo", {
      command: "redo",
      args: {},
      source: "redo",
      redoes: entry.txId,
    });
  }

  /** Pure: the state after `ops`, including the updated hash parts. Throws if any op is invalid. */
  #next(ops: Op[]): Next {
    const { doc, inverse } = applyOps(this.#doc, ops);
    const touched: string[] = [];
    let layersChanged = false;
    for (const op of ops) {
      if (op.t === "entity.create") touched.push(op.entity.id);
      else if (op.t === "entity.delete" || op.t === "entity.patch") touched.push(op.id);
      else layersChanged = true;
    }
    return {
      doc,
      inverse, // already in reverse order: ready to undo the batch
      meta: layersChanged ? metaHash(doc) : this.#meta,
      sum: updateEntitySum(this.#sum, this.#doc, doc, touched),
    };
  }

  /**
   * The ONLY place a new transaction is created. Order matters:
   *   1. compute the next state (pure; throws before anything changes)
   *   2. append to the sink (throws before anything changes: an unlogged change must not exist)
   *   3. install the new drawing, hash and history together
   *   4. notify listeners, each isolated: a throwing listener cannot undo steps 1-3
   */
  #commit(
    ops: Op[],
    kind: Kind,
    fields: Pick<TransactionRecord, "command" | "args" | "picks" | "source" | "undoes" | "redoes">,
  ): TransactionRecord {
    const next = this.#next(ops);
    const logged: LoggedOp[] = ops.map((op, i) => ({
      opId: this.#ids.next(),
      op,
      inverse: next.inverse[ops.length - 1 - i] as Op,
    }));
    const { episodeId, taskId, meta } = this.#opts;
    const record: TransactionRecord = {
      logVersion: LOG_VERSION,
      txId: this.#ids.next(),
      seq: this.#seq,
      drawingId: this.#doc.id,
      schemaVersion: this.#doc.schemaVersion,
      sessionId: this.#sessionId,
      ...fields,
      actor: this.#opts.actor ?? { type: "human", id: "local" },
      clientTs: this.#opts.clock.now(),
      ops: logged,
      hashBefore: this.hash,
      hashAfter: combineHash(next.meta, next.sum),
      ...(episodeId && { episodeId }),
      ...(taskId && { taskId }),
      ...(meta && { meta }),
    };
    this.#sink.append(record);
    this.#install(next, record, kind, ops);
    const event: EngineEvent = { type: "commit", record, doc: next.doc };
    for (const l of this.#listeners) {
      try {
        l(event);
      } catch (error) {
        this.#onListenerError(error, event);
      }
    }
    return record;
  }

  /** Take a record from an existing log: verify it against the current state, then install it. */
  #absorb(record: TransactionRecord): void {
    const at = `log record seq ${record.seq} (${record.txId})`;
    const fail = (why: string) => {
      throw new OpError("INVALID", `${at}: ${why}`, { path: ["records", record.seq] });
    };
    if (record.seq !== this.#seq) fail(`expected seq ${this.#seq}`);
    if (record.drawingId !== this.#doc.id) fail(`belongs to drawing ${record.drawingId}`);
    if (record.hashBefore !== this.hash) fail("hashBefore does not match the drawing");
    const kind = kindOf(record.source);
    if (kind === "undo" && this.#undoStack.at(-1)?.txId !== record.undoes)
      fail("undoes a transaction that is not on top of the undo stack");
    if (kind === "redo" && this.#redoStack.at(-1)?.txId !== record.redoes)
      fail("redoes a transaction that is not on top of the redo stack");
    const forward = record.ops.map((o) => o.op);
    const next = this.#next(forward);
    if (combineHash(next.meta, next.sum) !== record.hashAfter)
      fail("hashAfter does not match the result of its ops");
    this.#install(next, record, kind, forward);
  }

  #install(next: Next, record: TransactionRecord, kind: Kind, forward: Op[]): void {
    this.#doc = next.doc;
    this.#meta = next.meta;
    this.#sum = next.sum;
    this.#seq = record.seq + 1;
    if (kind === "do") {
      this.#undoStack.push({ forward, inverse: next.inverse, txId: record.txId });
      this.#redoStack.length = 0; // a new action branches history
    } else if (kind === "undo") {
      this.#redoStack.push(this.#undoStack.pop() as HistoryEntry);
    } else {
      this.#undoStack.push(this.#redoStack.pop() as HistoryEntry);
    }
  }
}
