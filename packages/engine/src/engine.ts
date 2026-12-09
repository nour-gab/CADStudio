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
import { fixedClock, memorySink, sequentialIds } from "./adapters";
import type { Command } from "./commands";
import type { Clock, IdGenerator, OpSink } from "./ports";

export type EngineEvent = { type: "commit"; record: TransactionRecord; doc: Drawing };

export type EngineOptions = {
  drawing?: Drawing;
  ids?: IdGenerator;
  clock?: Clock;
  sink?: OpSink;
  registry?: EntityRegistry;
  actor?: Actor;
  sessionId?: string;
  source?: Source;
};

/** What we remember about each committed user action so it can be undone and redone. */
type HistoryEntry = { forward: Op[]; inverse: Op[]; txId: string };

export class Engine {
  #doc: Drawing;
  readonly #ids: IdGenerator;
  readonly #clock: Clock;
  readonly #sink: OpSink;
  readonly #registry: EntityRegistry;
  readonly #actor: Actor;
  readonly #sessionId: string;
  readonly #source: Source;
  readonly #undoStack: HistoryEntry[] = [];
  readonly #redoStack: HistoryEntry[] = [];
  readonly #listeners = new Set<(e: EngineEvent) => void>();

  constructor(opts: EngineOptions = {}) {
    this.#ids = opts.ids ?? sequentialIds();
    this.#clock = opts.clock ?? fixedClock();
    this.#sink = opts.sink ?? memorySink();
    this.#registry = opts.registry ?? defaultRegistry;
    this.#actor = opts.actor ?? { type: "human", id: "local" };
    this.#sessionId = opts.sessionId ?? this.#ids.next();
    this.#source = opts.source ?? "canvas";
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
    const record = this.#commit(ops, command.name, command.args, this.#source);
    // Only user-initiated commands are undoable; they also invalidate the redo history.
    // To undo a batch you must undo its ops in REVERSE order (last change first).
    const inverse = record.ops.map((o) => o.inverse).reverse();
    this.#undoStack.push({ forward: ops, inverse, txId: record.txId });
    this.#redoStack.length = 0;
    return record;
  }

  /** Undo the last action. The undo is itself logged as a new transaction (the log is append-only). */
  undo(): TransactionRecord | null {
    const entry = this.#undoStack.pop();
    if (!entry) return null;
    const record = this.#commit(entry.inverse, "undo", { undoes: entry.txId }, "undo");
    this.#redoStack.push(entry);
    return record;
  }

  redo(): TransactionRecord | null {
    const entry = this.#redoStack.pop();
    if (!entry) return null;
    const record = this.#commit(entry.forward, "redo", { redoes: entry.txId }, "redo");
    this.#undoStack.push(entry);
    return record;
  }

  #commit(ops: Op[], command: string, args: unknown, source: Source): TransactionRecord {
    const { doc, inverse } = applyOps(this.#doc, ops); // throws before we change any state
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
    this.#doc = doc;
    this.#sink.append(record);
    for (const l of this.#listeners) l({ type: "commit", record, doc });
    return record;
  }
}
