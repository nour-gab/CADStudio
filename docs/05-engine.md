# Step 5: The engine (`@cadweb/engine`)

**Goal:** the object that the UI, the CLI, and later the AI agent all talk to. It holds the current drawing, turns **commands** (user intents) into operations, applies them atomically, supports undo/redo, and records every transaction in an append-only log.

> **Roadmap note (M2).** Build this step exactly as written. In M2 every command gets a declarative spec in a command registry, which generates the command line, toolbar, help and the agent's tools ([ADR 0005](adr/0005-command-registry.md)). The `LogSink` port you define here is where local persistence in IndexedDB plugs in ([ADR 0007](adr/0007-local-first-persistence.md)).

> **Improved in [Step 5½](05b-hardening.md).** The engine now writes the log *before* changing state and isolates listeners; `ids` and `clock` are required (tests use `createTestEngine`); commands declare Zod argument schemas; records carry a hash chain; `Engine.restore` rebuilds the undo history from a log. Build this step as written, then see Step 5½.

## The ideas

**Commands are intents.** "Move these entities by (10, 5)" is an intent. A _command_ is that intent as data (`name`, `args`) plus a pure `build(doc)` function that expands it into primitive ops for the _current_ drawing. Tools, the CLI, the YAML pane and the agent will all go through commands, so there is exactly one place where intent turns into change. We log the command name and arguments too: later, "what did the user _mean_ to do?" is more valuable than "which numbers changed?".

**Ports and adapters.** The engine must never call `Date.now()`, `Math.random()`, `fetch()` or touch the DOM directly. Instead it depends on tiny interfaces (**ports**): `IdGenerator`, `Clock`, `OpSink`. Real implementations (**adapters**) plug in at the edge: UUIDv7 ids and the system clock in production, counters and a fixed clock in tests. The payoff is huge: the engine becomes **deterministic** (same inputs, same outputs, byte for byte), runnable in a browser, a server, a CLI or an agent sandbox, and trivially testable. We will enforce this with a test in Step 6.

**Undo/redo with stacks.** After each user command we remember `{ forward ops, inverse ops }`. Undo applies the inverses; redo re-applies the forwards. A _new_ command clears the redo stack (you branched history).

**Inverses run in reverse order.** If a transaction does "create line, then change its endpoint", undoing must "change the endpoint back, _then_ delete the line". Run them in the wrong order and the second step fails. This is a classic bug; we have a test and a mutation experiment for it.

**The log is append-only.** Undo does not delete history; it is itself recorded as a new transaction (`command: "undo"`, `source: "undo"`). Nothing in the log is ever edited. That is what makes **replay** possible: apply every op in the log, in order, from the initial drawing, and you reproduce the current drawing exactly. It is also what makes the log valuable as a record of how people (and later an agent) work.

**Events.** `engine.subscribe(listener)` lets the renderer, the YAML pane and panels react to each commit without the engine knowing they exist (the Observer pattern).

## 5.1 Create the package

> **In this repo.** `packages/engine/package.json` already exists, with the same fields plus the `test` and `typecheck` scripts Turbo needs. Don't replace it. The dependencies below are already installed too.

**`packages/engine/package.json`**

```json
{
  "name": "@cadweb/engine",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": "./src/index.ts"
  }
}
```

```text
$ pnpm --filter @cadweb/engine add uuidv7 @cadweb/ops@workspace:* @cadweb/doc-model@workspace:* @cadweb/geometry@workspace:*
```

The engine's tests reuse the shared generators from `@cadweb/testing`, as a **dev** dependency:

```text
$ pnpm --filter @cadweb/engine add -D @cadweb/testing@workspace:*
```

## 5.2 Ports and adapters

**`packages/engine/src/ports.ts`**

```ts
import type { TransactionRecord } from "@cadweb/ops";

/**
 * PORTS: the engine's only contact with the outside world. The engine never calls Date.now(),
 * Math.random() or fetch() directly, which is what makes it deterministic, testable, and
 * runnable in a browser, a server, a CLI, or an agent sandbox.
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
```

**`packages/engine/src/adapters.ts`**

```ts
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
```

## 5.3 Commands

Look at `transformCommand`: move, rotate and mirror are the _same_ command with a different point-mapping function. The registry from Step 3 does the type-specific work (`registry.mapPoints`), so adding a new entity type never touches this file.

Also note that the creation commands take their ids from `ctx.ids`. The ids end up _inside_ the ops, which is why undo/redo and replay never need to generate ids again.

**`packages/engine/src/commands.ts`**

```ts
import {
  DEFAULT_LAYER_ID,
  type Drawing,
  type Entity,
  type EntityRegistry,
} from "@cadweb/doc-model";
import { add, mirror, rotate, type Vec2 } from "@cadweb/geometry";
import { type Op, OpError } from "@cadweb/ops";
import type { IdGenerator } from "./ports";

export type CommandContext = { registry: EntityRegistry; ids: IdGenerator };

/**
 * A Command is a user INTENT ("move these 3 things by (10, 5)"), described as data plus a pure
 * builder that expands it into primitive ops for the current drawing. The tool, the CLI, the YAML
 * pane and the agent all go through commands, so there is exactly one place where intent becomes change.
 */
export interface Command<A = unknown> {
  readonly name: string;
  readonly args: A;
  build(doc: Drawing, ctx: CommandContext): Op[];
}

const requireEntity = (doc: Drawing, id: string): Entity => {
  const e = doc.entities[id];
  if (!e) throw new OpError("NOT_FOUND", `entity ${id}`);
  return e;
};

// ---------- create ----------
export const createLine = (args: { a: Vec2; b: Vec2; layerId?: string }): Command => ({
  name: "line.create",
  args,
  build: (_doc, { ids }) => [
    {
      t: "entity.create",
      entity: {
        id: ids.next(),
        type: "line",
        layerId: args.layerId ?? DEFAULT_LAYER_ID,
        a: args.a,
        b: args.b,
      },
    },
  ],
});

export const createCircle = (args: { c: Vec2; r: number; layerId?: string }): Command => ({
  name: "circle.create",
  args,
  build: (_doc, { ids }) => [
    {
      t: "entity.create",
      entity: {
        id: ids.next(),
        type: "circle",
        layerId: args.layerId ?? DEFAULT_LAYER_ID,
        c: args.c,
        r: args.r,
      },
    },
  ],
});

export const createPolyline = (args: {
  pts: Vec2[];
  closed: boolean;
  layerId?: string;
}): Command => ({
  name: "polyline.create",
  args,
  build: (_doc, { ids }) => [
    {
      t: "entity.create",
      entity: {
        id: ids.next(),
        type: "polyline",
        layerId: args.layerId ?? DEFAULT_LAYER_ID,
        pts: args.pts,
        closed: args.closed,
      },
    },
  ],
});

export const createRectangle = (args: {
  origin: Vec2;
  width: number;
  height: number;
}): Command => ({
  name: "rectangle.create",
  args,
  build: (_doc, { ids }) => {
    const [x, y] = args.origin;
    return [
      {
        t: "entity.create",
        entity: {
          id: ids.next(),
          type: "polyline",
          layerId: DEFAULT_LAYER_ID,
          closed: true,
          pts: [
            [x, y],
            [x + args.width, y],
            [x + args.width, y + args.height],
            [x, y + args.height],
          ],
        },
      },
    ];
  },
});

// ---------- transform (rigid motions) ----------
const transformCommand = <A extends { ids: string[] }>(
  name: string,
  args: A,
  f: (a: A) => (p: Vec2) => Vec2,
): Command<A> => ({
  name,
  args,
  build: (doc, { registry }) =>
    args.ids.map((id) => ({
      t: "entity.patch" as const,
      id,
      set: registry.mapPoints(requireEntity(doc, id), f(args)) as Record<string, unknown>,
    })),
});

export const moveEntities = (args: { ids: string[]; delta: Vec2 }) =>
  transformCommand("move", args, (a) => (p) => add(p, a.delta));

export const rotateEntities = (args: { ids: string[]; angle: number; about: Vec2 }) =>
  transformCommand("rotate", args, (a) => (p) => rotate(p, a.angle, a.about));

export const mirrorEntities = (args: { ids: string[]; lineA: Vec2; lineB: Vec2 }) =>
  transformCommand("mirror", args, (a) => (p) => mirror(p, a.lineA, a.lineB));

// ---------- copy / delete ----------
export const copyEntities = (args: { ids: string[]; delta: Vec2 }): Command => ({
  name: "copy",
  args,
  build: (doc, { registry, ids }) =>
    args.ids.map((id) => {
      const source = requireEntity(doc, id);
      const moved = registry.mapPoints(source, (p) => add(p, args.delta));
      return {
        t: "entity.create" as const,
        entity: { ...source, ...moved, id: ids.next() } as Entity,
      };
    }),
});

export const deleteEntities = (args: { ids: string[] }): Command => ({
  name: "delete",
  args,
  build: (doc) =>
    args.ids.map((id) => {
      requireEntity(doc, id); // fail early with NOT_FOUND instead of half-deleting
      return { t: "entity.delete" as const, id };
    }),
});
```

## 5.4 The Engine

Read `#commit` first: it is the single place where state changes. It applies the ops (which throws _before_ any state changes if something is invalid), builds the log record, swaps in the new drawing, hands the record to the sink, and notifies subscribers.

**`packages/engine/src/engine.ts`**

```ts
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
```

## 5.5 Replay

Four lines, and the foundation of event sourcing:

**`packages/engine/src/replay.ts`**

```ts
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
```

**`packages/engine/src/index.ts`**

```ts
export * from "./adapters";
export * from "./commands";
export * from "./engine";
export * from "./ports";
export * from "./replay";
```

Try a tiny session by hand. This script creates a line, moves it, undoes, and prints the log:

**`packages/engine/src/try-it.ts`**

```ts
import { createLine, Engine, memorySink, moveEntities, sequentialIds } from "./index";

const sink = memorySink();
const engine = new Engine({ ids: sequentialIds(), sink });

engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
const id = Object.keys(engine.doc.entities)[0] as string;
engine.execute(moveEntities({ ids: [id], delta: [5, 5] }));
engine.undo();

for (const r of sink.records) {
  console.log(
    r.command.padEnd(12),
    `source=${r.source}`.padEnd(14),
    r.ops.map((o) => o.op.t).join(", "),
  );
}
console.log("line is back at:", JSON.stringify((engine.doc.entities[id] as { a: unknown }).a));
```

```text
$ pnpm exec tsx packages/engine/src/try-it.ts
line.create  source=canvas  entity.create
move         source=canvas  entity.patch
undo         source=undo    entity.patch
line is back at: [0,0]
```

```text
$ rm packages/engine/src/try-it.ts
```

Three transactions: the create, the move, and the **undo, recorded as its own entry**.

## 5.6 Example tests

These read like a specification of the engine's behavior. Pay attention to the "failing command changes nothing and logs nothing" test (it checks `engine.doc` is the _very same object_), the atomicity test, and the test with a custom command whose ops depend on each other.

**`packages/engine/src/engine.test.ts`**

```ts
import { createDrawing, DEFAULT_LAYER_ID, type Line } from "@cadweb/doc-model";
import { nearlyEqual } from "@cadweb/geometry";
import { OpError, TransactionRecordSchema } from "@cadweb/ops";
import { describe, expect, it } from "vitest";
import { memorySink, sequentialIds } from "./adapters";
import {
  type Command,
  copyEntities,
  createCircle,
  createLine,
  createRectangle,
  deleteEntities,
  mirrorEntities,
  moveEntities,
  rotateEntities,
} from "./commands";
import { Engine } from "./engine";
import { replay } from "./replay";

/** A fresh engine with predictable ids ("id-1", ...) and an in-memory log we can inspect. */
const setup = () => {
  const sink = memorySink();
  const engine = new Engine({ drawing: createDrawing("d1"), ids: sequentialIds(), sink });
  return { engine, sink };
};
const idsOf = (e: Engine) => Object.keys(e.doc.entities);

describe("execute", () => {
  it("creates an entity and logs one transaction with full provenance", () => {
    const { engine, sink } = setup();
    const rec = engine.execute(createLine({ a: [0, 0], b: [10, 0] }));

    expect(idsOf(engine)).toHaveLength(1);
    expect(sink.records).toEqual([rec]);
    expect(rec).toMatchObject({
      command: "line.create",
      args: { a: [0, 0], b: [10, 0] },
      actor: { type: "human", id: "local" },
      source: "canvas",
      drawingId: "d1",
    });
    expect(TransactionRecordSchema.safeParse(rec).success).toBe(true);
  });

  it("a failing command changes nothing and logs nothing", () => {
    const { engine, sink } = setup();
    const before = engine.doc;
    expect(() => engine.execute(moveEntities({ ids: ["ghost"], delta: [1, 1] }))).toThrow(OpError);
    expect(engine.doc).toBe(before); // the very same object: nothing happened
    expect(sink.records).toHaveLength(0);
    expect(engine.canUndo).toBe(false);
  });

  it("is atomic: if one id is bad, none of the entities move", () => {
    const { engine } = setup();
    engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    const id = idsOf(engine)[0] as string;
    const before = engine.doc;
    expect(() => engine.execute(moveEntities({ ids: [id, "ghost"], delta: [5, 5] }))).toThrow();
    expect(engine.doc).toBe(before);
  });

  it("rejects invalid geometry (circle with radius 0)", () => {
    const { engine } = setup();
    expect(() => engine.execute(createCircle({ c: [0, 0], r: 0 }))).toThrow(/INVALID/);
  });
});

describe("undo / redo", () => {
  it("undoes and redoes a creation", () => {
    const { engine } = setup();
    engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    expect(engine.canUndo).toBe(true);
    engine.undo();
    expect(idsOf(engine)).toHaveLength(0);
    expect(engine.canRedo).toBe(true);
    engine.redo();
    expect(idsOf(engine)).toHaveLength(1);
  });

  it("undoing a delete brings the entity back exactly", () => {
    const { engine } = setup();
    engine.execute(createLine({ a: [1, 2], b: [3, 4] }));
    const id = idsOf(engine)[0] as string;
    const original = engine.doc.entities[id];
    engine.execute(deleteEntities({ ids: [id] }));
    expect(idsOf(engine)).toHaveLength(0);
    engine.undo();
    expect(engine.doc.entities[id]).toEqual(original);
  });

  it("a new command clears the redo history", () => {
    const { engine } = setup();
    engine.execute(createLine({ a: [0, 0], b: [1, 1] }));
    engine.undo();
    expect(engine.canRedo).toBe(true);
    engine.execute(createCircle({ c: [0, 0], r: 2 }));
    expect(engine.canRedo).toBe(false);
  });

  it("undoes a transaction whose ops depend on each other (inverses run in reverse order)", () => {
    // create a line, THEN patch that same line, all in one transaction
    const createThenStretch: Command = {
      name: "test.create-then-stretch",
      args: {},
      build: (_doc, { ids }) => {
        const id = ids.next();
        return [
          {
            t: "entity.create",
            entity: { id, type: "line", layerId: DEFAULT_LAYER_ID, a: [0, 0], b: [1, 0] },
          },
          { t: "entity.patch", id, set: { b: [9, 9] } },
        ];
      },
    };
    const { engine } = setup();
    const start = engine.doc;
    engine.execute(createThenStretch);
    expect(idsOf(engine)).toHaveLength(1);
    engine.undo(); // must undo the patch BEFORE deleting the line
    expect(engine.doc).toEqual(start);
    engine.redo();
    expect(idsOf(engine)).toHaveLength(1);
  });

  it("undo and redo do nothing when there is nothing to do", () => {
    const { engine } = setup();
    expect(engine.undo()).toBeNull();
    expect(engine.redo()).toBeNull();
  });

  it("the log is append-only: an undo is recorded as its own transaction", () => {
    const { engine, sink } = setup();
    const created = engine.execute(createLine({ a: [0, 0], b: [1, 1] }));
    const undone = engine.undo();
    expect(sink.records).toHaveLength(2);
    expect(undone).toMatchObject({
      command: "undo",
      source: "undo",
      args: { undoes: created.txId },
    });
  });
});

describe("commands", () => {
  const lineAt = (e: Engine, id: string) => e.doc.entities[id] as Line;

  it("move", () => {
    const { engine } = setup();
    engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    const id = idsOf(engine)[0] as string;
    engine.execute(moveEntities({ ids: [id], delta: [5, 3] }));
    expect(lineAt(engine, id).a).toEqual([5, 3]);
    expect(lineAt(engine, id).b).toEqual([15, 3]);
  });

  it("rotate 90 degrees about the origin", () => {
    const { engine } = setup();
    engine.execute(createLine({ a: [1, 0], b: [2, 0] }));
    const id = idsOf(engine)[0] as string;
    engine.execute(rotateEntities({ ids: [id], angle: Math.PI / 2, about: [0, 0] }));
    expect(nearlyEqual(lineAt(engine, id).a, [0, 1])).toBe(true);
    expect(nearlyEqual(lineAt(engine, id).b, [0, 2])).toBe(true);
  });

  it("mirror across the x axis", () => {
    const { engine } = setup();
    engine.execute(createLine({ a: [1, 2], b: [3, 4] }));
    const id = idsOf(engine)[0] as string;
    engine.execute(mirrorEntities({ ids: [id], lineA: [0, 0], lineB: [1, 0] }));
    expect(nearlyEqual(lineAt(engine, id).a, [1, -2])).toBe(true);
    expect(nearlyEqual(lineAt(engine, id).b, [3, -4])).toBe(true);
  });

  it("copy keeps the original and adds a new entity with a new id", () => {
    const { engine } = setup();
    engine.execute(createCircle({ c: [0, 0], r: 5 }));
    const original = idsOf(engine)[0] as string;
    engine.execute(copyEntities({ ids: [original], delta: [20, 0] }));
    expect(idsOf(engine)).toHaveLength(2);
    const copyId = idsOf(engine).find((i) => i !== original) as string;
    expect(engine.doc.entities[original]).toMatchObject({ c: [0, 0], r: 5 });
    expect(engine.doc.entities[copyId]).toMatchObject({ c: [20, 0], r: 5 });
  });

  it("rectangle creates a closed 4-point polyline", () => {
    const { engine } = setup();
    engine.execute(createRectangle({ origin: [0, 0], width: 4, height: 2 }));
    const rect = Object.values(engine.doc.entities)[0];
    expect(rect).toMatchObject({ type: "polyline", closed: true });
    expect((rect as { pts: unknown[] }).pts).toHaveLength(4);
  });
});

describe("events and replay", () => {
  it("notifies subscribers on every commit, until they unsubscribe", () => {
    const { engine } = setup();
    const seen: string[] = [];
    const off = engine.subscribe((e) => seen.push(e.record.command));
    engine.execute(createLine({ a: [0, 0], b: [1, 1] }));
    engine.undo();
    off();
    engine.redo();
    expect(seen).toEqual(["line.create", "undo"]);
  });

  it("replaying the log rebuilds exactly the same drawing", () => {
    const { engine, sink } = setup();
    engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    engine.execute(createCircle({ c: [5, 5], r: 2 }));
    const id = idsOf(engine)[0] as string;
    engine.execute(moveEntities({ ids: [id], delta: [1, 1] }));
    engine.undo();
    engine.redo();
    engine.execute(deleteEntities({ ids: [id] }));

    const rebuilt = replay(createDrawing("d1"), sink.records);
    expect(rebuilt).toEqual(engine.doc);
  });
});
```

```text
$ pnpm vitest run packages/engine/src/engine.test.ts
✓ packages/engine/src/engine.test.ts (17 tests)
Test Files 1 passed (1)
Tests 17 passed (17)
```

## 5.7 Property tests: random sessions

Here we generate whole random _sessions_: create, move, rotate, delete, undo, redo, and a multi-op command whose ops depend on each other, in any order. After every session we check five invariants. The `run()` function interprets each random action against the live engine (skipping actions that do not apply yet, like "move" on an empty drawing).

**`packages/engine/src/engine.prop.test.ts`**

```ts
import { createDrawing, DEFAULT_LAYER_ID, hashDrawing } from "@cadweb/doc-model";
import { TransactionRecordSchema } from "@cadweb/ops";
import { arbVec2 } from "@cadweb/testing";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { memorySink, sequentialIds } from "./adapters";
import {
  type Command,
  createCircle,
  createLine,
  createRectangle,
  deleteEntities,
  moveEntities,
  rotateEntities,
} from "./commands";
import { Engine } from "./engine";
import { replay } from "./replay";

type Action =
  | { k: "line"; a: [number, number]; b: [number, number] }
  | { k: "circle"; c: [number, number]; r: number }
  | { k: "rect"; o: [number, number]; w: number; h: number }
  | { k: "move"; pick: number; dx: number; dy: number }
  | { k: "rotate"; pick: number; angle: number }
  | { k: "delete"; pick: number }
  | { k: "stretch"; a: [number, number]; b: [number, number]; b2: [number, number] }
  | { k: "undo" }
  | { k: "redo" };

const small = fc.double({ min: -500, max: 500, noNaN: true, noDefaultInfinity: true });
const pos = fc.double({ min: 0.01, max: 500, noNaN: true, noDefaultInfinity: true });

const arbAction: fc.Arbitrary<Action> = fc.oneof(
  fc.record({
    k: fc.constant("line" as const),
    a: arbVec2 as fc.Arbitrary<[number, number]>,
    b: arbVec2 as fc.Arbitrary<[number, number]>,
  }),
  fc.record({
    k: fc.constant("circle" as const),
    c: arbVec2 as fc.Arbitrary<[number, number]>,
    r: pos,
  }),
  fc.record({
    k: fc.constant("rect" as const),
    o: arbVec2 as fc.Arbitrary<[number, number]>,
    w: pos,
    h: pos,
  }),
  fc.record({ k: fc.constant("move" as const), pick: fc.nat(), dx: small, dy: small }),
  fc.record({
    k: fc.constant("rotate" as const),
    pick: fc.nat(),
    angle: fc.double({ min: -7, max: 7, noNaN: true }),
  }),
  fc.record({ k: fc.constant("delete" as const), pick: fc.nat() }),
  fc.record({
    k: fc.constant("stretch" as const),
    a: arbVec2 as fc.Arbitrary<[number, number]>,
    b: arbVec2 as fc.Arbitrary<[number, number]>,
    b2: arbVec2 as fc.Arbitrary<[number, number]>,
  }),
  fc.constant({ k: "undo" as const }),
  fc.constant({ k: "redo" as const }),
);

/** A multi-op transaction whose second op depends on the first (create a line, then change it). */
const createThenStretch = (
  a: [number, number],
  b: [number, number],
  b2: [number, number],
): Command => ({
  name: "test.create-then-stretch",
  args: { a, b, b2 },
  build: (_doc, { ids }) => {
    const id = ids.next();
    return [
      { t: "entity.create", entity: { id, type: "line", layerId: DEFAULT_LAYER_ID, a, b } },
      { t: "entity.patch", id, set: { b: b2 } },
    ];
  },
});

/** Perform one random action against the engine (skipping ones that don't apply yet). */
const run = (engine: Engine, a: Action): void => {
  const ids = Object.keys(engine.doc.entities).sort();
  const pick = (n: number) => ids[n % ids.length] as string;
  let cmd: Command | null = null;
  switch (a.k) {
    case "line":
      cmd = createLine({ a: a.a, b: a.b });
      break;
    case "circle":
      cmd = createCircle({ c: a.c, r: a.r });
      break;
    case "rect":
      cmd = createRectangle({ origin: a.o, width: a.w, height: a.h });
      break;
    case "move":
      if (ids.length) cmd = moveEntities({ ids: [pick(a.pick)], delta: [a.dx, a.dy] });
      break;
    case "rotate":
      if (ids.length) cmd = rotateEntities({ ids: [pick(a.pick)], angle: a.angle, about: [0, 0] });
      break;
    case "delete":
      if (ids.length) cmd = deleteEntities({ ids: [pick(a.pick)] });
      break;
    case "stretch":
      cmd = createThenStretch(a.a, a.b, a.b2);
      break;
    case "undo":
      engine.undo();
      return;
    case "redo":
      engine.redo();
      return;
  }
  if (cmd) engine.execute(cmd);
};

const fresh = () => {
  const sink = memorySink();
  const initial = createDrawing("d");
  return { engine: new Engine({ drawing: initial, ids: sequentialIds(), sink }), sink, initial };
};

const arbActions = fc.array(arbAction, { maxLength: 60 });

describe("engine invariants (property tests over random sessions)", () => {
  it("INVARIANT 1: undoing everything returns to the empty drawing", () => {
    fc.assert(
      fc.property(arbActions, (actions) => {
        const { engine, initial } = fresh();
        for (const a of actions) run(engine, a);
        while (engine.canUndo) engine.undo();
        expect(hashDrawing(engine.doc)).toBe(hashDrawing(initial));
      }),
    );
  });

  it("INVARIANT 2: undo-all then redo-all returns to the same state as redo-all alone", () => {
    fc.assert(
      fc.property(arbActions, (actions) => {
        const { engine } = fresh();
        for (const a of actions) run(engine, a);
        while (engine.canRedo) engine.redo();
        const tip = hashDrawing(engine.doc);
        while (engine.canUndo) engine.undo();
        while (engine.canRedo) engine.redo();
        expect(hashDrawing(engine.doc)).toBe(tip);
      }),
    );
  });

  it("INVARIANT 3: replaying the log always reproduces the live drawing (event sourcing works)", () => {
    fc.assert(
      fc.property(arbActions, (actions) => {
        const { engine, sink, initial } = fresh();
        for (const a of actions) run(engine, a);
        expect(hashDrawing(replay(initial, sink.records))).toBe(hashDrawing(engine.doc));
      }),
    );
  });

  it("INVARIANT 4: determinism, the same session always produces the identical log", () => {
    fc.assert(
      fc.property(arbActions, (actions) => {
        const a = fresh();
        const b = fresh();
        for (const x of actions) {
          run(a.engine, x);
          run(b.engine, x);
        }
        expect(a.sink.records).toEqual(b.sink.records);
      }),
    );
  });

  it("INVARIANT 5: every logged record is valid under the TransactionRecord schema", () => {
    fc.assert(
      fc.property(arbActions, (actions) => {
        const { engine, sink } = fresh();
        for (const a of actions) run(engine, a);
        for (const r of sink.records)
          expect(TransactionRecordSchema.safeParse(r).success).toBe(true);
      }),
    );
  });
});
```

```text
$ pnpm test
✓ packages/doc-model/src/canonical.test.ts (5 tests)
✓ packages/doc-model/src/registry.test.ts (12 tests)
✓ packages/doc-model/src/schema.test.ts (8 tests)
✓ packages/engine/src/engine.prop.test.ts (5 tests)
✓ packages/engine/src/engine.test.ts (17 tests)
✓ packages/geometry/src/bbox.test.ts (6 tests)
✓ packages/geometry/src/segment.test.ts (9 tests)
✓ packages/geometry/src/vec2.test.ts (12 tests)
✓ packages/ops/src/apply.test.ts (15 tests)
✓ packages/ops/src/transaction.test.ts (5 tests)
✓ packages/testing/src/ops.prop.test.ts (5 tests)
Test Files 11 passed (11)
Tests 99 passed (99)
```

```text
$ pnpm typecheck
$ tsc --noEmit
```

```text
$ pnpm lint
$ biome check .
Checked 47 files in 63ms. No fixes applied.
```

## 5.8 Break it on purpose

**Experiment 1:** undo applies inverses in the original order instead of reversed.

In `packages/engine/src/engine.ts`, temporarily change:

```diff
- const inverse = record.ops.map((o) => o.inverse).reverse();
+ const inverse = record.ops.map((o) => o.inverse);
```

Run the tests:

```text
$ pnpm test
× INVARIANT 1: undoing everything returns to the empty drawing
× INVARIANT 2: undo-all then redo-all returns to the same state as redo-all alone
× INVARIANT 3: replaying the log always reproduces the live drawing (event sourcing works)
× INVARIANT 4: determinism, the same session always produces the identical log
× INVARIANT 5: every logged record is valid under the TransactionRecord schema
× undoes a transaction whose ops depend on each other (inverses run in reverse order)
Tests 6 failed | 93 passed (99)
Counterexample: [[{"k":"stretch","a":[0,0],"b":[0,0],"b2":[0,0]}]]
```

Six tests fail: the example test _and_ every property test, because the random sessions include the dependent-ops command. (Fun fact: our first version of the property test did not include that command, so the bug slipped through it. The example test caught it first, and we then added dependent ops to the random sessions. **When you fix a bug, make the random generators able to produce it.**)

**Experiment 2:** a new command forgets to clear the redo history.

In `packages/engine/src/engine.ts`, temporarily change:

```diff
- this.#redoStack.length = 0;
+ // bug: redo history is kept after a new command
```

Run the tests:

```text
$ pnpm test
× INVARIANT 2: undo-all then redo-all returns to the same state as redo-all alone
× a new command clears the redo history
Tests 2 failed | 97 passed (99)
Counterexample: [[{"k":"circle","c":[0,0],"r":0.01},{"k":"rotate","pick":0,"angle":0},{"k":"undo"},{"k":"delete","pick":0}]]
```

Restore both lines, confirm green, commit:

```text
$ pnpm test
✓ packages/doc-model/src/canonical.test.ts (5 tests)
✓ packages/doc-model/src/registry.test.ts (12 tests)
✓ packages/doc-model/src/schema.test.ts (8 tests)
✓ packages/engine/src/engine.prop.test.ts (5 tests)
✓ packages/engine/src/engine.test.ts (17 tests)
✓ packages/geometry/src/bbox.test.ts (6 tests)
✓ packages/geometry/src/segment.test.ts (9 tests)
✓ packages/geometry/src/vec2.test.ts (12 tests)
✓ packages/ops/src/apply.test.ts (15 tests)
✓ packages/ops/src/transaction.test.ts (5 tests)
✓ packages/testing/src/ops.prop.test.ts (5 tests)
Test Files 11 passed (11)
Tests 99 passed (99)
```

```text
$ git add -A && git commit -qm "feat(engine): commands, undo/redo, append-only log, replay"
```

## Checkpoint

- You can explain commands vs ops, ports vs adapters, and why undo inverses are reversed.
- 5 engine invariants hold over random sessions, including: _replaying the log always reproduces the live drawing_ and _the same session always produces the identical log_.

Next: [Step 6: CLI and architecture tests →](06-cli-and-architecture-tests.md)
