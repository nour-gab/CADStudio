import {
  createDrawing,
  type Drawing,
  defaultRegistry,
  type EntityRegistry,
} from "@cadweb/doc-model";
import {
  type Actor,
  applyOps,
  type LoggedOp,
  type Op,
  OpError,
  type Source,
  type TransactionRecord,
} from "@cadweb/ops";
import { memorySink } from "./adapters";
import type { Command } from "./commands";
import type { Clock, IdGenerator, OpSink } from "./ports";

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
  /**
   * Called when a subscriber throws. The commit has already happened and stays valid; one broken
   * listener must not corrupt undo history or starve the others. Default: rethrow asynchronously,
   * so the error is still visible (console, test runner) without breaking the engine.
   */
  onListenerError?: (error: unknown, event: EngineEvent) => void;
};

/** What we remember about each committed user action so it can be undone and redone. */
type HistoryEntry = { forward: Op[]; inverse: Op[]; txId: string };

const rethrowLater = (error: unknown): void =>
  queueMicrotask(() => {
    throw error;
  });

export class Engine {
  #doc: Drawing;
  readonly #ids: IdGenerator;
  readonly #clock: Clock;
  readonly #sink: OpSink;
  readonly #registry: EntityRegistry;
  readonly #actor: Actor;
  readonly #sessionId: string;
  readonly #source: Source;
  readonly #onListenerError: (error: unknown, event: EngineEvent) => void;
  readonly #undoStack: HistoryEntry[] = [];
  readonly #redoStack: HistoryEntry[] = [];
  readonly #listeners = new Set<(e: EngineEvent) => void>();

  constructor(opts: EngineOptions) {
    // Also checked at runtime: JavaScript callers (CLI, env server) don't get the type check.
    if (!opts?.ids || !opts?.clock)
      throw new Error("Engine needs `ids` and `clock` (tests: use createTestEngine)");
    this.#ids = opts.ids;
    this.#clock = opts.clock;
    this.#sink = opts.sink ?? memorySink();
    this.#registry = opts.registry ?? defaultRegistry;
    this.#actor = opts.actor ?? { type: "human", id: "local" };
    this.#sessionId = opts.sessionId ?? this.#ids.next();
    this.#source = opts.source ?? "canvas";
    this.#onListenerError = opts.onListenerError ?? rethrowLater;
    this.#doc = opts.drawing ?? createDrawing(this.#ids.next());
  }

  /** The current drawing. Immutable: never changes in place, a new object appears after each commit. */
  get doc(): Drawing {
    return this.#doc;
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

  /** Run a command as ONE atomic transaction. Throws (and changes nothing) if any op is invalid. */
  execute(command: Command): TransactionRecord {
    const ops = command.build(this.#doc, { registry: this.#registry, ids: this.#ids });
    if (ops.length === 0)
      throw new OpError("INVALID", `command "${command.name}" produced no operations`);
    return this.#commit(ops, command.name, command.args, this.#source, (record) => {
      // To undo a batch you must undo its ops in REVERSE order (last change first).
      const inverse = record.ops.map((o) => o.inverse).reverse();
      this.#undoStack.push({ forward: ops, inverse, txId: record.txId });
      this.#redoStack.length = 0; // a new action branches history
    });
  }

  /** Undo the last action. The undo is itself logged as a new transaction (the log is append-only). */
  undo(): TransactionRecord | null {
    const entry = this.#undoStack.at(-1);
    if (!entry) return null;
    return this.#commit(entry.inverse, "undo", { undoes: entry.txId }, "undo", () => {
      this.#redoStack.push(this.#undoStack.pop() as HistoryEntry);
    });
  }

  redo(): TransactionRecord | null {
    const entry = this.#redoStack.at(-1);
    if (!entry) return null;
    return this.#commit(entry.forward, "redo", { redoes: entry.txId }, "redo", () => {
      this.#undoStack.push(this.#redoStack.pop() as HistoryEntry);
    });
  }

  /**
   * The ONLY place state changes. Order matters:
   *   1. apply ops (pure; throws before anything changes)
   *   2. append to the sink (throws before anything changes: an unlogged change must not exist)
   *   3. swap in the new drawing and update history, together
   *   4. notify listeners, each isolated: a throwing listener cannot undo steps 1-3
   */
  #commit(
    ops: Op[],
    command: string,
    args: unknown,
    source: Source,
    updateHistory: (record: TransactionRecord) => void,
  ): TransactionRecord {
    const { doc, inverse } = applyOps(this.#doc, ops);
    // applyOps returns inverses in reverse order; pair each op with the inverse of THAT op.
    const logged: LoggedOp[] = ops.map((op, i) => ({
      opId: this.#ids.next(),
      op,
      inverse: inverse[ops.length - 1 - i] as Op,
    }));
    const record: TransactionRecord = {
      txId: this.#ids.next(),
      drawingId: this.#doc.id,
      sessionId: this.#sessionId,
      command,
      args,
      actor: this.#actor,
      source,
      clientTs: this.#clock.now(),
      ops: logged,
    };
    this.#sink.append(record);
    this.#doc = doc;
    updateHistory(record);
    const event: EngineEvent = { type: "commit", record, doc };
    for (const l of this.#listeners) {
      try {
        l(event);
      } catch (error) {
        this.#onListenerError(error, event);
      }
    }
    return record;
  }
}
