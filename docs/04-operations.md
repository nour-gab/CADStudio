# Step 4: Operations (`@cadweb/ops` and `@cadweb/testing`)

**Goal:** the most important idea in the whole project. _Every change to a drawing is an operation_: a small piece of data describing exactly one change, that can be validated, applied, **inverted** (for undo), stored (for persistence), and replayed (for rebuilding state).

> **Roadmap note (M2, M3).** Build this step exactly as written. Later, table and block changes become operations too (`layer.create`, `block.define`...), and associative entities such as dimensions update through *derived* ops committed in the same transaction ([ADR 0003](adr/0003-associativity-in-transactions.md)). The transaction record gains fields for learning from the log (`seq`, document hashes, `undoes`, episode and agent metadata), listed in [agent-and-rl.md](design/agent-and-rl.md#what-the-log-must-record).

> **Improved in [Step 5½](05b-hardening.md).** Ops gained `layer.create` / `layer.patch` / `layer.delete`; `OpError` gained machine-readable `details` (entity, layer, field path) and the code `IN_USE`; the transaction record became v1 (seq, hashes, `undoes`, episode fields). Build this step as written, then see Step 5½.

## The ideas

**Operations are data, not function calls.** Instead of `drawing.addLine(...)` mutating something, we create `{ t: "entity.create", entity: {...} }` and pass it to `applyOp(drawing, op)`, which returns a _new_ drawing. Data can be logged, sent over a network, stored in a database, and replayed. A method call cannot.

**Three primitive operations are enough.** `entity.create`, `entity.delete`, `entity.patch`. Everything else (move, rotate, mirror, copy, later trim and offset) is a _command_ that expands into these. A tiny, uniform set keeps validation, undo and storage simple.

**Every op has an inverse, computed when it is applied.** Apply `create` and you get back a `delete` that undoes it. Apply `delete` and the inverse is a `create` carrying the full entity that was removed. Apply `patch` and the inverse is a `patch` with the _old_ values. In a patch, `null` means "remove this optional field"; that keeps inverses JSON-safe.

**Immutability with Immer.** `applyOp` never changes the drawing you give it. It returns a new one. Immer lets us write "mutating" code on a draft and produces a new object that **shares** all untouched parts with the old one (structural sharing), so it stays cheap even for big drawings. Immutability gives us free undo, safe sharing, and easy testing.

**Atomic batches.** `applyOps` applies a list of ops all-or-nothing. If the 3rd op fails, the caller's drawing is untouched. A **transaction** (one user intent) is such a batch.

**Typed errors.** Failures throw `OpError` with a `code` (`NOT_FOUND`, `ALREADY_EXISTS`, `INVALID`) so callers (the UI, the API, later an AI agent) can react to the _kind_ of failure.

**The log record.** A `TransactionRecord` is what we will store: the command name and arguments (the _intent_), who did it (`actor`), where it came from (`source`), when, and the ops with their inverses. We define its schema here; the engine produces records in Step 5.

## 4.1 Create the package

> **In this repo.** `packages/ops/package.json` already exists, with the same fields plus the `test` and `typecheck` scripts Turbo needs. Don't replace it. The dependencies below are already installed too.

**`packages/ops/package.json`**

```json
{
  "name": "@cadweb/ops",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": "./src/index.ts"
  }
}
```

```text
$ pnpm --filter @cadweb/ops add immer zod @cadweb/doc-model@workspace:* @cadweb/geometry@workspace:*
```

## 4.2 Errors and the op schema

**`packages/ops/src/error.ts`**

```ts
export type OpErrorCode = "NOT_FOUND" | "ALREADY_EXISTS" | "INVALID";

/** A typed error so callers (UI, API, the agent later) can react to the *kind* of failure. */
export class OpError extends Error {
  constructor(
    readonly code: OpErrorCode,
    message: string,
  ) {
    super(`${code}: ${message}`);
    this.name = "OpError";
  }
}
```

**`packages/ops/src/op.ts`**

```ts
import { EntitySchema } from "@cadweb/doc-model";
import { z } from "zod";

/**
 * The primitive operations. EVERY change to a drawing is one of these.
 * Keep this set small: high-level commands (move, rotate, trim...) expand into these.
 *
 * In `entity.patch`, `set` holds top-level fields to overwrite.
 * A value of `null` means "remove this optional field" (so inverses are JSON-safe).
 */
export const OpSchema = z.discriminatedUnion("t", [
  z.strictObject({ t: z.literal("entity.create"), entity: EntitySchema }),
  z.strictObject({ t: z.literal("entity.delete"), id: z.string().min(1) }),
  z.strictObject({
    t: z.literal("entity.patch"),
    id: z.string().min(1),
    set: z.record(z.string(), z.unknown()),
  }),
]);

export type Op = z.infer<typeof OpSchema>;
```

## 4.3 `applyOp` and `applyOps`

This is the core. Read it slowly, once: look at what each case returns (new drawing _and_ inverse), and at the validation that happens **before** any change.

**`packages/ops/src/apply.ts`**

```ts
import { type Drawing, type Entity, EntitySchema } from "@cadweb/doc-model";
import { castDraft, produce } from "immer";
import { OpError } from "./error";
import type { Op } from "./op";

export type ApplyResult = { doc: Drawing; inverse: Op };

const PROTECTED_FIELDS = new Set(["id", "type"]);

/**
 * Apply ONE op to a drawing. Pure: never mutates `doc`, returns a new drawing plus the
 * inverse op that undoes exactly this change. Throws OpError (and changes nothing) if the op is invalid.
 */
export const applyOp = (doc: Drawing, op: Op): ApplyResult => {
  switch (op.t) {
    case "entity.create": {
      // Ops can be built directly in code (not only parsed from JSON), so re-validate here.
      const parsed = EntitySchema.safeParse(op.entity);
      if (!parsed.success)
        throw new OpError("INVALID", parsed.error.issues[0]?.message ?? "bad entity");
      const entity = parsed.data;
      if (doc.entities[entity.id]) throw new OpError("ALREADY_EXISTS", `entity ${entity.id}`);
      if (!doc.layers[entity.layerId])
        throw new OpError("INVALID", `unknown layer ${entity.layerId}`);
      const next = produce(doc, (d) => {
        d.entities[entity.id] = castDraft(entity);
      });
      return { doc: next, inverse: { t: "entity.delete", id: entity.id } };
    }

    case "entity.delete": {
      const prev = doc.entities[op.id];
      if (!prev) throw new OpError("NOT_FOUND", `entity ${op.id}`);
      const next = produce(doc, (d) => {
        delete d.entities[op.id];
      });
      // To undo a delete we must re-create the entity exactly as it was.
      return { doc: next, inverse: { t: "entity.create", entity: prev } };
    }

    case "entity.patch": {
      const prev = doc.entities[op.id];
      if (!prev) throw new OpError("NOT_FOUND", `entity ${op.id}`);

      const candidate: Record<string, unknown> = { ...prev };
      const before: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(op.set)) {
        if (PROTECTED_FIELDS.has(key)) throw new OpError("INVALID", `cannot patch "${key}"`);
        // Remember the old value; `null` in an inverse means "this field did not exist".
        before[key] = key in prev ? (prev as Record<string, unknown>)[key] : null;
        if (value === null) delete candidate[key];
        else candidate[key] = value;
      }

      // The patched entity must still be a valid entity (this also rejects unknown fields).
      const parsed = EntitySchema.safeParse(candidate);
      if (!parsed.success)
        throw new OpError("INVALID", parsed.error.issues[0]?.message ?? "bad patch");
      const entity: Entity = parsed.data;
      if (!doc.layers[entity.layerId])
        throw new OpError("INVALID", `unknown layer ${entity.layerId}`);

      const next = produce(doc, (d) => {
        d.entities[op.id] = castDraft(entity);
      });
      return { doc: next, inverse: { t: "entity.patch", id: op.id, set: before } };
    }
  }
};

export type ApplyManyResult = { doc: Drawing; inverse: Op[] };

/**
 * Apply a list of ops atomically (a "transaction"): either all succeed, or it throws and the
 * original drawing is untouched. The returned `inverse` list is already in reverse order,
 * so applying it with applyOps undoes the whole batch.
 */
export const applyOps = (doc: Drawing, ops: readonly Op[]): ApplyManyResult => {
  let current = doc;
  const inverses: Op[] = [];
  for (const op of ops) {
    const { doc: next, inverse } = applyOp(current, op);
    current = next;
    inverses.push(inverse);
  }
  return { doc: current, inverse: inverses.reverse() };
};
```

Let us see it work. A throwaway script that creates a line, patches it, and prints the inverses:

**`packages/ops/src/try-it.ts`**

```ts
import { createDrawing } from "@cadweb/doc-model";
import { applyOp } from "./apply";

const d0 = createDrawing("d");

const { doc: d1, inverse: undoCreate } = applyOp(d0, {
  t: "entity.create",
  entity: { id: "a", type: "line", layerId: "layer-0", a: [0, 0], b: [10, 0] },
});
console.log("entities after create:", Object.keys(d1.entities));
console.log("inverse of create:    ", JSON.stringify(undoCreate));

const { doc: d2, inverse: undoPatch } = applyOp(d1, {
  t: "entity.patch",
  id: "a",
  set: { b: [20, 5] },
});
console.log("line after patch:     ", JSON.stringify(d2.entities.a));
console.log("inverse of patch:     ", JSON.stringify(undoPatch));

console.log("original drawing untouched:", Object.keys(d0.entities).length === 0);
console.log("unchanged parts are shared:", d1.layers === d2.layers);
```

```text
$ pnpm exec tsx packages/ops/src/try-it.ts
entities after create: [ 'a' ]
inverse of create:     {"t":"entity.delete","id":"a"}
line after patch:      {"id":"a","layerId":"layer-0","type":"line","a":[0,0],"b":[20,5]}
inverse of patch:      {"t":"entity.patch","id":"a","set":{"b":[10,0]}}
original drawing untouched: true
unchanged parts are shared: true
```

```text
$ rm packages/ops/src/try-it.ts
```

## 4.4 The transaction record schema

**`packages/ops/src/transaction.ts`**

```ts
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

/**
 * One user intent = one transaction = one undo step = one logical entry in the log.
 * `command` + `args` record the high-level intent; `ops` record exactly what changed.
 */
export const TransactionRecordSchema = z.strictObject({
  txId: z.string().min(1),
  drawingId: z.string().min(1),
  sessionId: z.string().min(1),
  command: z.string().min(1),
  args: z.unknown(),
  actor: ActorSchema,
  source: SourceSchema,
  clientTs: z.string(),
  ops: z.array(LoggedOpSchema).min(1),
});

export type Actor = z.infer<typeof ActorSchema>;
export type Source = z.infer<typeof SourceSchema>;
export type LoggedOp = z.infer<typeof LoggedOpSchema>;
export type TransactionRecord = z.infer<typeof TransactionRecordSchema>;
```

**`packages/ops/src/index.ts`**

```ts
export * from "./apply";
export * from "./error";
export * from "./op";
export * from "./transaction";
```

## 4.5 Example tests

Notice the little `code()` helper: it runs a function and returns the error code (or `"NO_ERROR"`), so each test can assert _which kind_ of failure happened.

**`packages/ops/src/apply.test.ts`**

```ts
import {
  createDrawing,
  DEFAULT_LAYER_ID,
  type Drawing,
  type Entity,
  type Line,
} from "@cadweb/doc-model";
import { describe, expect, it } from "vitest";
import { applyOp, applyOps } from "./apply";
import { OpError } from "./error";
import type { Op } from "./op";

const line = (id: string, a: [number, number] = [0, 0], b: [number, number] = [10, 0]): Line => ({
  id,
  type: "line",
  layerId: DEFAULT_LAYER_ID,
  a,
  b,
});
const empty = (): Drawing => createDrawing("d1");
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof OpError ? e.code : "OTHER";
  }
  return "NO_ERROR";
};

describe("entity.create", () => {
  it("adds the entity and returns a delete as its inverse", () => {
    const { doc, inverse } = applyOp(empty(), { t: "entity.create", entity: line("a") });
    expect(doc.entities.a).toEqual(line("a"));
    expect(inverse).toEqual({ t: "entity.delete", id: "a" });
  });

  it("does not mutate the input drawing", () => {
    const before = empty();
    applyOp(before, { t: "entity.create", entity: line("a") });
    expect(Object.keys(before.entities)).toHaveLength(0);
  });

  it("rejects a duplicate id", () => {
    const { doc } = applyOp(empty(), { t: "entity.create", entity: line("a") });
    expect(code(() => applyOp(doc, { t: "entity.create", entity: line("a") }))).toBe(
      "ALREADY_EXISTS",
    );
  });

  it("rejects an invalid entity (a circle with radius 0) even when built directly in code", () => {
    const bad = { id: "c", type: "circle", layerId: DEFAULT_LAYER_ID, c: [0, 0], r: 0 } as Entity;
    expect(code(() => applyOp(empty(), { t: "entity.create", entity: bad }))).toBe("INVALID");
  });

  it("rejects an unknown layer", () => {
    const e = { ...line("a"), layerId: "nope" };
    expect(code(() => applyOp(empty(), { t: "entity.create", entity: e }))).toBe("INVALID");
  });
});

describe("entity.delete", () => {
  it("removes the entity; the inverse re-creates it exactly", () => {
    const { doc: withLine } = applyOp(empty(), { t: "entity.create", entity: line("a") });
    const { doc, inverse } = applyOp(withLine, { t: "entity.delete", id: "a" });
    expect(doc.entities.a).toBeUndefined();
    expect(inverse).toEqual({ t: "entity.create", entity: line("a") });
  });

  it("rejects a missing id", () => {
    expect(code(() => applyOp(empty(), { t: "entity.delete", id: "ghost" }))).toBe("NOT_FOUND");
  });
});

describe("entity.patch", () => {
  const start = () => applyOp(empty(), { t: "entity.create", entity: line("a") }).doc;

  it("overwrites fields; the inverse restores the old values", () => {
    const { doc, inverse } = applyOp(start(), { t: "entity.patch", id: "a", set: { b: [20, 5] } });
    expect((doc.entities.a as Line).b).toEqual([20, 5]);
    expect(inverse).toEqual({ t: "entity.patch", id: "a", set: { b: [10, 0] } });
  });

  it("rejects a patch that would make the entity invalid, and changes nothing", () => {
    const before = applyOp(empty(), {
      t: "entity.create",
      entity: { id: "c", type: "circle", layerId: DEFAULT_LAYER_ID, c: [0, 0], r: 5 },
    }).doc;
    expect(code(() => applyOp(before, { t: "entity.patch", id: "c", set: { r: -1 } }))).toBe(
      "INVALID",
    );
  });

  it("refuses to patch id or type", () => {
    expect(code(() => applyOp(start(), { t: "entity.patch", id: "a", set: { id: "z" } }))).toBe(
      "INVALID",
    );
    expect(
      code(() => applyOp(start(), { t: "entity.patch", id: "a", set: { type: "circle" } })),
    ).toBe("INVALID");
  });

  it("rejects unknown fields instead of silently dropping them", () => {
    expect(
      code(() => applyOp(start(), { t: "entity.patch", id: "a", set: { colour: "red" } })),
    ).toBe("INVALID");
  });

  it("sets and removes an optional field; null in the inverse means 'remove'", () => {
    const styled = applyOp(start(), {
      t: "entity.patch",
      id: "a",
      set: { style: { color: "red" } },
    });
    expect((styled.doc.entities.a as Line).style).toEqual({ color: "red" });
    expect(styled.inverse).toEqual({ t: "entity.patch", id: "a", set: { style: null } });

    const removed = applyOp(styled.doc, styled.inverse);
    expect("style" in (removed.doc.entities.a as Line)).toBe(false);
  });

  it("rejects a missing entity", () => {
    expect(
      code(() => applyOp(empty(), { t: "entity.patch", id: "ghost", set: { b: [1, 1] } })),
    ).toBe("NOT_FOUND");
  });
});

describe("applyOps (atomic batches)", () => {
  it("applies in order and its inverse undoes the whole batch", () => {
    const ops: Op[] = [
      { t: "entity.create", entity: line("a") },
      { t: "entity.create", entity: line("b") },
      { t: "entity.patch", id: "a", set: { b: [99, 99] } },
      { t: "entity.delete", id: "b" },
    ];
    const start = empty();
    const { doc, inverse } = applyOps(start, ops);
    expect(Object.keys(doc.entities)).toEqual(["a"]);
    expect(applyOps(doc, inverse).doc).toEqual(start);
  });

  it("is atomic: if the 3rd op fails, the caller's drawing is unchanged", () => {
    const start = empty();
    const ops: Op[] = [
      { t: "entity.create", entity: line("a") },
      { t: "entity.create", entity: line("b") },
      { t: "entity.delete", id: "ghost" }, // fails
    ];
    expect(code(() => applyOps(start, ops))).toBe("NOT_FOUND");
    expect(Object.keys(start.entities)).toHaveLength(0);
  });
});
```

**`packages/ops/src/transaction.test.ts`**

```ts
import { DEFAULT_LAYER_ID } from "@cadweb/doc-model";
import { describe, expect, it } from "vitest";
import { TransactionRecordSchema } from "./transaction";

const valid = {
  txId: "t1",
  drawingId: "d1",
  sessionId: "s1",
  command: "line.create",
  args: { a: [0, 0], b: [1, 1] },
  actor: { type: "human", id: "me" },
  source: "canvas",
  clientTs: "2026-01-01T00:00:00.000Z",
  ops: [
    {
      opId: "o1",
      op: {
        t: "entity.create",
        entity: { id: "e1", type: "line", layerId: DEFAULT_LAYER_ID, a: [0, 0], b: [1, 1] },
      },
      inverse: { t: "entity.delete", id: "e1" },
    },
  ],
};

describe("TransactionRecordSchema", () => {
  it("accepts a well-formed record", () => {
    expect(TransactionRecordSchema.safeParse(valid).success).toBe(true);
  });

  it("rejects a record with no ops", () => {
    expect(TransactionRecordSchema.safeParse({ ...valid, ops: [] }).success).toBe(false);
  });

  it("rejects unknown top-level fields", () => {
    expect(TransactionRecordSchema.safeParse({ ...valid, surprise: true }).success).toBe(false);
  });

  it("rejects an unknown source or actor type", () => {
    expect(TransactionRecordSchema.safeParse({ ...valid, source: "telepathy" }).success).toBe(
      false,
    );
    expect(
      TransactionRecordSchema.safeParse({ ...valid, actor: { type: "robot", id: "x" } }).success,
    ).toBe(false);
  });

  it("rejects an invalid op inside the record", () => {
    const bad = { ...valid, ops: [{ ...valid.ops[0], op: { t: "entity.explode", id: "e1" } }] };
    expect(TransactionRecordSchema.safeParse(bad).success).toBe(false);
  });
});
```

```text
$ pnpm test
✓ packages/doc-model/src/canonical.test.ts (5 tests)
✓ packages/doc-model/src/registry.test.ts (12 tests)
✓ packages/doc-model/src/schema.test.ts (8 tests)
✓ packages/geometry/src/bbox.test.ts (6 tests)
✓ packages/geometry/src/segment.test.ts (9 tests)
✓ packages/geometry/src/vec2.test.ts (12 tests)
✓ packages/ops/src/apply.test.ts (15 tests)
✓ packages/ops/src/transaction.test.ts (5 tests)
Test Files 8 passed (8)
Tests 72 passed (72)
```

## 4.6 Property tests: the invariants

Examples check cases you thought of. For something this central we want guarantees that hold for _any_ sequence of operations. That needs random but **valid** sequences, which is harder than random numbers: you cannot delete entity #3 if there are only two.

The solution is **model-based testing with intents**. An _intent_ is described independently of the current drawing (`{ kind: "delete", pick: 7 }` means "delete whichever entity is number 7 mod count"). A small function, `intentToOp`, turns an intent into a concrete valid op for the current drawing, or `null` when it does not apply (e.g. deleting from an empty drawing). Feed fast-check random lists of intents and you get long, realistic, always-valid sessions.

These helpers are shared by several packages' tests, so they live in their own small package, `@cadweb/testing`.

> **In this repo.** `packages/testing/package.json` already exists, with the same fields plus the `test` and `typecheck` scripts Turbo needs. Don't replace it. The dependencies below are already installed too.

**`packages/testing/package.json`**

```json
{
  "name": "@cadweb/testing",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": "./src/index.ts"
  }
}
```

```text
$ pnpm --filter @cadweb/testing add fast-check @cadweb/doc-model@workspace:* @cadweb/geometry@workspace:* @cadweb/ops@workspace:*
```

**`packages/testing/src/arbitraries.ts`**

```ts
import {
  type Circle,
  DEFAULT_LAYER_ID,
  type Drawing,
  defaultRegistry,
  type Entity,
  type Line,
  type Polyline,
} from "@cadweb/doc-model";
import { add, type Vec2 } from "@cadweb/geometry";
import type { Op } from "@cadweb/ops";
import fc from "fast-check";

/**
 * Arbitraries = recipes that tell fast-check how to generate random-but-valid test data.
 * Everything here generates VALID entities; invalid input is covered by example tests.
 */
const coord = fc.double({ min: -10_000, max: 10_000, noNaN: true, noDefaultInfinity: true });
export const arbVec2: fc.Arbitrary<Vec2> = fc.tuple(coord, coord);

const layerId = fc.constant(DEFAULT_LAYER_ID);

export const arbLine: fc.Arbitrary<Line> = fc.record({
  id: fc.uuid(),
  type: fc.constant("line" as const),
  layerId,
  a: arbVec2,
  b: arbVec2,
});

export const arbCircle: fc.Arbitrary<Circle> = fc.record({
  id: fc.uuid(),
  type: fc.constant("circle" as const),
  layerId,
  c: arbVec2,
  r: fc.double({ min: 0.001, max: 10_000, noNaN: true, noDefaultInfinity: true }),
});

export const arbPolyline: fc.Arbitrary<Polyline> = fc.record({
  id: fc.uuid(),
  type: fc.constant("polyline" as const),
  layerId,
  pts: fc.array(arbVec2, { minLength: 2, maxLength: 8 }),
  closed: fc.boolean(),
});

export const arbEntity: fc.Arbitrary<Entity> = fc.oneof(arbLine, arbCircle, arbPolyline);

/**
 * An "intent" is what a user might try to do, described independently of the current drawing
 * (e.g. "delete the 3rd entity"). `intentToOp` turns it into a concrete, valid op for a given state.
 * This is how we generate long, realistic sequences of operations that are always applicable.
 */
export type Intent =
  | { kind: "create"; entity: Entity }
  | { kind: "delete"; pick: number }
  | { kind: "move"; pick: number; dx: number; dy: number };

export const arbIntent: fc.Arbitrary<Intent> = fc.oneof(
  fc.record({ kind: fc.constant("create" as const), entity: arbEntity }),
  fc.record({ kind: fc.constant("delete" as const), pick: fc.nat() }),
  fc.record({
    kind: fc.constant("move" as const),
    pick: fc.nat(),
    dx: fc.double({ min: -500, max: 500, noNaN: true, noDefaultInfinity: true }),
    dy: fc.double({ min: -500, max: 500, noNaN: true, noDefaultInfinity: true }),
  }),
);

export const intentToOp = (doc: Drawing, intent: Intent): Op | null => {
  const ids = Object.keys(doc.entities).sort();
  switch (intent.kind) {
    case "create":
      return doc.entities[intent.entity.id] ? null : { t: "entity.create", entity: intent.entity };
    case "delete": {
      if (ids.length === 0) return null;
      return { t: "entity.delete", id: ids[intent.pick % ids.length] as string };
    }
    case "move": {
      if (ids.length === 0) return null;
      const id = ids[intent.pick % ids.length] as string;
      const entity = doc.entities[id] as Entity;
      const set = defaultRegistry.mapPoints(entity, (p) => add(p, [intent.dx, intent.dy]));
      return { t: "entity.patch", id, set: set as Record<string, unknown> };
    }
  }
};
```

**`packages/testing/src/index.ts`**

```ts
export * from "./arbitraries";
```

Now the invariants themselves. Read the test names: they are the contract of the whole operations layer.

**`packages/testing/src/ops.prop.test.ts`**

```ts
import { createDrawing, type Drawing, EntitySchema } from "@cadweb/doc-model";
import { applyOp, applyOps, type Op } from "@cadweb/ops";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { arbIntent, type Intent, intentToOp } from "./arbitraries";

const arbIntents = fc.array(arbIntent, { maxLength: 40 });

/** Turn a list of intents into the list of ops that are valid when applied in order. */
const buildOps = (start: Drawing, intents: Intent[]): Op[] => {
  let doc = start;
  const ops: Op[] = [];
  for (const intent of intents) {
    const op = intentToOp(doc, intent);
    if (!op) continue;
    doc = applyOp(doc, op).doc;
    ops.push(op);
  }
  return ops;
};

describe("ops invariants (property tests)", () => {
  it("INVARIANT 1: applying an op then its inverse restores the previous drawing, at every step", () => {
    fc.assert(
      fc.property(arbIntents, (intents) => {
        let doc = createDrawing("d");
        for (const intent of intents) {
          const op = intentToOp(doc, intent);
          if (!op) continue;
          const { doc: next, inverse } = applyOp(doc, op);
          expect(applyOp(next, inverse).doc).toEqual(doc);
          doc = next;
        }
      }),
    );
  });

  it("INVARIANT 2: undoing a whole batch of ops returns to the starting drawing", () => {
    fc.assert(
      fc.property(arbIntents, (intents) => {
        const start = createDrawing("d");
        const { doc, inverse } = applyOps(start, buildOps(start, intents));
        expect(applyOps(doc, inverse).doc).toEqual(start);
      }),
    );
  });

  it("INVARIANT 3: applyOp never mutates the drawing it was given", () => {
    fc.assert(
      fc.property(arbIntents, (intents) => {
        let doc = createDrawing("d");
        for (const intent of intents) {
          const op = intentToOp(doc, intent);
          if (!op) continue;
          const before = JSON.stringify(doc);
          const next = applyOp(doc, op).doc;
          expect(JSON.stringify(doc)).toBe(before); // the OLD drawing is byte-for-byte unchanged
          doc = next;
        }
      }),
    );
  });

  it("INVARIANT 4: every entity in the resulting drawing is schema-valid", () => {
    fc.assert(
      fc.property(arbIntents, (intents) => {
        const start = createDrawing("d");
        const { doc } = applyOps(start, buildOps(start, intents));
        for (const e of Object.values(doc.entities)) {
          expect(EntitySchema.safeParse(e).success).toBe(true);
        }
      }),
    );
  });

  it("INVARIANT 5: determinism, the same ops from the same start give the same drawing", () => {
    fc.assert(
      fc.property(arbIntents, (intents) => {
        const start = createDrawing("d");
        const ops = buildOps(start, intents);
        expect(applyOps(start, ops).doc).toEqual(applyOps(start, ops).doc);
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
✓ packages/geometry/src/bbox.test.ts (6 tests)
✓ packages/geometry/src/segment.test.ts (9 tests)
✓ packages/geometry/src/vec2.test.ts (12 tests)
✓ packages/ops/src/apply.test.ts (15 tests)
✓ packages/ops/src/transaction.test.ts (5 tests)
✓ packages/testing/src/ops.prop.test.ts (5 tests)
Test Files 9 passed (9)
Tests 77 passed (77)
```

```text
$ pnpm typecheck
$ tsc --noEmit
```

```text
$ pnpm lint
$ biome check .
Checked 38 files in 46ms. No fixes applied.
```

## 4.7 Break it on purpose

**Experiment 1:** the inverse of a patch records the _new_ value instead of the old one (so "undo" would do nothing):

In `packages/ops/src/apply.ts`, temporarily change:

```diff
- before[key] = key in prev ? (prev as Record<string, unknown>)[key] : null;
+ before[key] = value;
```

Run the tests:

```text
$ pnpm test
× INVARIANT 1: applying an op then its inverse restores the previous drawing, at every step
× overwrites fields; the inverse restores the old values
× sets and removes an optional field; null in the inverse means 'remove'
Tests 3 failed | 74 passed (77)
Counterexample: [[{"kind":"create","entity":{"id":"00000000-0000-1000-8000-000000000000","type":"polyline","layerId":"layer-0","pts":[[0,0],[0,0]],"cl...
```

Both the example tests _and_ the property tests catch it.

**Experiment 2:** a bug that a real test run of ours caught while building this tutorial. We originally validated entities only when parsing JSON, but forgot that code can construct an op directly, bypassing the parser. Remove the validation in `entity.create`:

In `packages/ops/src/apply.ts`, temporarily change:

```diff
- const parsed = EntitySchema.safeParse(op.entity);
-       if (!parsed.success)
-         throw new OpError("INVALID", parsed.error.issues[0]?.message ?? "bad entity");
-       const entity = parsed.data;
+ const entity = op.entity;
```

Run the tests:

```text
$ pnpm test
× rejects an invalid entity (a circle with radius 0) even when built directly in code
Tests 1 failed | 76 passed (77)
```

An invalid circle (radius 0) would sneak into a drawing. Lesson: **validate at every boundary where untrusted data can enter, even inside your own code**, and write the failing test _first_ (we did).

Put both lines back, confirm green, and commit:

```text
$ pnpm test
✓ packages/doc-model/src/canonical.test.ts (5 tests)
✓ packages/doc-model/src/registry.test.ts (12 tests)
✓ packages/doc-model/src/schema.test.ts (8 tests)
✓ packages/geometry/src/bbox.test.ts (6 tests)
✓ packages/geometry/src/segment.test.ts (9 tests)
✓ packages/geometry/src/vec2.test.ts (12 tests)
✓ packages/ops/src/apply.test.ts (15 tests)
✓ packages/ops/src/transaction.test.ts (5 tests)
✓ packages/testing/src/ops.prop.test.ts (5 tests)
Test Files 9 passed (9)
Tests 77 passed (77)
```

```text
$ git add -A && git commit -qm "feat(ops): invertible operations, atomic batches, transaction schema; testing package"
```

## Checkpoint

- 5 invariants proven over random sessions: undo-per-step, undo-whole-batch, no mutation of inputs, always schema-valid, deterministic.
- You understand _why_ ops are data and why every op carries its inverse.

Next: [Step 5: the engine →](05-engine.md)
