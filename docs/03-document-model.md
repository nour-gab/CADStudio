# Step 3: The document model (`@cadweb/doc-model`)

**Goal:** define _what a drawing is_: its entities (line, circle, polyline), its layers, how to validate them, and how to ask "what is this entity's bounding box / is the cursor on it?" without a giant `switch` statement.

> **Roadmap note (M2).** Build this step exactly as written. In M2 the document model grows into the shape of DXF: tables (layers, linetypes, text styles, dimension styles), block definitions and model/paper spaces, plus arcs, ellipses and polylines with arc segments. The registry pattern you build here is what makes that growth cheap. See [ADR 0002](adr/0002-dxf-shaped-document-model.md) and [the roadmap](design/roadmap.md).

> **Improved in [Step 5½](05b-hardening.md).** Layers and the drawing became strict schemas; every number goes through `NumSchema` (−0 becomes +0, for cross-language hashing); `hashDrawing` became incremental (per-entity hashes summed). Build this step as written, then see Step 5½.

## The ideas

**Zod schemas are the single source of truth.** A Zod schema is a runtime validator _and_ it gives you the TypeScript type (`z.infer`). We define each shape once and get both. Later the same schemas will be exported as JSON Schema so a Python agent can use the exact same contract. Invalid data (a circle with radius `-3`, a coordinate that is `NaN`) is rejected at the boundary, so the rest of the code can assume data is valid.

**Strict objects.** `z.strictObject` rejects unknown fields instead of silently dropping them. A typo like `colour` becomes an error, not a lost value.

**Discriminated union.** `type: "line" | "circle" | "polyline"` is the _discriminator_. TypeScript and Zod use it to pick the right shape, so `if (e.type === "circle") e.r` is type-safe.

**A normalized store.** A drawing keeps entities in a map `id -> entity`, not in nested arrays. Lookups are O(1), references are by id, and changing one entity does not require rebuilding a tree.

**The registry pattern (Open/Closed principle).** Tools, the renderer and exporters need to ask type-specific questions ("bounds?", "hit test?", "move this"). If every caller does `switch (e.type)`, adding "arc" later means editing every caller. Instead, each entity type registers an `EntityKind` with those functions, and callers ask the registry. New type = new file, no edits elsewhere.

**Canonical hashing.** To prove "these two drawings are identical" cheaply (and later to verify replay), we serialize with sorted keys and hash it. Insertion order must not matter.

## 3.1 Create the package

> **In this repo.** `packages/doc-model/package.json` already exists, with the same fields plus the `test` and `typecheck` scripts Turbo needs. Don't replace it. The dependencies below are already installed too.

**`packages/doc-model/package.json`**

```json
{
  "name": "@cadweb/doc-model",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": "./src/index.ts"
  }
}
```

Add Zod, and link our own `geometry` package. `workspace:*` means "use the local copy in this repo":

```text
$ pnpm --filter @cadweb/doc-model add zod @cadweb/geometry@workspace:*
```

```text
$ cat packages/doc-model/package.json
{
  "name": "@cadweb/doc-model",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": "./src/index.ts"
  },
  "dependencies": {
    "@cadweb/geometry": "workspace:*",
    "zod": "^4.6.7"
  }
}
```

## 3.2 Schemas

**`packages/doc-model/src/schema.ts`**

```ts
import { z } from "zod";

/**
 * Zod schemas are our single source of truth: they give us runtime validation
 * AND the TypeScript types (via z.infer). Later they also generate JSON Schema for the agent.
 */

// `.readonly()` makes the inferred type `readonly [number, number]`, matching geometry's Vec2.
// Zod's z.number() rejects NaN and Infinity, so bad coordinates can never enter a drawing.
export const Vec2Schema = z.tuple([z.number(), z.number()]).readonly();

export const StyleSchema = z.strictObject({
  color: z.string().optional(),
  lineweight: z.number().positive().optional(),
});

const entityBase = {
  id: z.string().min(1),
  layerId: z.string().min(1),
  style: StyleSchema.optional(),
};

export const LineSchema = z.strictObject({
  ...entityBase,
  type: z.literal("line"),
  a: Vec2Schema,
  b: Vec2Schema,
});

export const CircleSchema = z.strictObject({
  ...entityBase,
  type: z.literal("circle"),
  c: Vec2Schema,
  r: z.number().positive(),
});

export const PolylineSchema = z.strictObject({
  ...entityBase,
  type: z.literal("polyline"),
  pts: z.array(Vec2Schema).min(2),
  closed: z.boolean(),
});

// A discriminated union picks the right schema by looking at the `type` field.
export const EntitySchema = z.discriminatedUnion("type", [
  LineSchema,
  CircleSchema,
  PolylineSchema,
]);

export const LayerSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  color: z.string(),
  visible: z.boolean(),
  locked: z.boolean(),
});

export const DrawingSchema = z.object({
  id: z.string().min(1),
  units: z.enum(["mm", "cm", "m", "in"]),
  schemaVersion: z.number().int().positive(),
  entities: z.record(z.string(), EntitySchema),
  layers: z.record(z.string(), LayerSchema),
  layerOrder: z.array(z.string()),
});

export type Line = z.infer<typeof LineSchema>;
export type Circle = z.infer<typeof CircleSchema>;
export type Polyline = z.infer<typeof PolylineSchema>;
export type Entity = z.infer<typeof EntitySchema>;
export type Layer = z.infer<typeof LayerSchema>;
export type Drawing = z.infer<typeof DrawingSchema>;
export type EntityType = Entity["type"];

export const SCHEMA_VERSION = 1;
export const DEFAULT_LAYER_ID = "layer-0";
```

A few details worth noticing: `Vec2Schema` uses `.readonly()` so the inferred type matches geometry's `Vec2`; `z.number()` in Zod 4 already rejects `NaN` and `Infinity`; and `DEFAULT_LAYER_ID` gives every drawing a layer to put things on.

Let us poke at it. Create a throwaway file to see what validation errors look like:

**`packages/doc-model/src/try-it.ts`**

```ts
import { EntitySchema } from "./schema";

const result = EntitySchema.safeParse({
  id: "c1",
  type: "circle",
  layerId: "layer-0",
  c: [0, 0],
  r: -5,
});

console.log("valid?", result.success);
if (!result.success) {
  console.log("path:", result.error.issues[0]?.path, "message:", result.error.issues[0]?.message);
}
```

```text
$ pnpm exec tsx packages/doc-model/src/try-it.ts
valid? false
path: [ 'r' ] message: Too small: expected number to be >0
```

```text
$ rm packages/doc-model/src/try-it.ts
```

(Delete throwaway files when you are done so they do not end up in a commit.)

## 3.3 A fresh drawing

**`packages/doc-model/src/drawing.ts`**

```ts
import { DEFAULT_LAYER_ID, type Drawing, SCHEMA_VERSION } from "./schema";

/** A fresh, valid, empty drawing with the default layer. */
export const createDrawing = (id: string, units: Drawing["units"] = "mm"): Drawing => ({
  id,
  units,
  schemaVersion: SCHEMA_VERSION,
  entities: {},
  layers: {
    [DEFAULT_LAYER_ID]: {
      id: DEFAULT_LAYER_ID,
      name: "0",
      color: "#ffffff",
      visible: true,
      locked: false,
    },
  },
  layerOrder: [DEFAULT_LAYER_ID],
});
```

## 3.4 The entity registry

First the contract (`EntityKind`) and the registry factory. Note `createRegistry` is a _function that returns a registry_, not a global you mutate. No hidden global state means no import-order bugs and easy testing.

**`packages/doc-model/src/registry.ts`**

```ts
import type { BBox, Vec2 } from "@cadweb/geometry";
import type { Entity, EntityType } from "./schema";

/**
 * Everything the rest of the system needs to know about ONE entity type.
 * Tools, the renderer, snapping and exporters ask the registry; they never `switch (entity.type)`.
 * That is the Open/Closed principle: adding "arc" later means adding a kind, not editing callers.
 */
export interface EntityKind<T extends Entity = Entity> {
  readonly type: T["type"];
  bounds(e: T): BBox;
  /** Is point `p` close enough (within `tol`) to the entity to count as "clicking on it"? */
  hitTest(e: T, p: Vec2, tol: number): boolean;
  /**
   * Apply a RIGID point mapping (translate / rotate / mirror) and return the fields to patch.
   * Not valid for scaling: a circle's radius would need to change. Scale gets its own method later.
   */
  mapPoints(e: T, f: (p: Vec2) => Vec2): Partial<T>;
}

export interface EntityRegistry {
  get<K extends EntityType>(type: K): EntityKind<Extract<Entity, { type: K }>>;
  bounds(e: Entity): BBox;
  hitTest(e: Entity, p: Vec2, tol: number): boolean;
  mapPoints(e: Entity, f: (p: Vec2) => Vec2): Partial<Entity>;
}

// biome-ignore lint/suspicious/noExplicitAny: the registry erases per-type generics at its boundary
type AnyKind = EntityKind<any>;

export const createRegistry = (kinds: readonly AnyKind[]): EntityRegistry => {
  const byType = new Map<string, AnyKind>();
  for (const k of kinds) {
    if (byType.has(k.type)) throw new Error(`Entity kind already registered: ${k.type}`);
    byType.set(k.type, k);
  }
  const get = (type: string): AnyKind => {
    const k = byType.get(type);
    if (!k) throw new Error(`Unknown entity type: ${type}`);
    return k;
  };
  return {
    get: get as EntityRegistry["get"],
    bounds: (e) => get(e.type).bounds(e),
    hitTest: (e, p, tol) => get(e.type).hitTest(e, p, tol),
    mapPoints: (e, f) => get(e.type).mapPoints(e, f),
  };
};
```

One implementation per entity type. Look at what `hitTest` means for each: you "hit" a _line_ when you are near it, a _circle_ when you are near its ring (not its middle), a _polyline_ when you are near any segment (including the closing one if it is closed). And `mapPoints` applies a **rigid** motion (move/rotate/mirror) to the entity's defining points and returns _only the fields to change_, which becomes an `entity.patch` operation in Step 4. A circle's radius is not touched by a rigid motion, so it is not in the patch.

**`packages/doc-model/src/entities/line.ts`**

```ts
import { bboxOfPoints, distancePointToSegment } from "@cadweb/geometry";
import type { EntityKind } from "../registry";
import type { Line } from "../schema";

export const lineKind: EntityKind<Line> = {
  type: "line",
  bounds: (e) => bboxOfPoints([e.a, e.b]),
  hitTest: (e, p, tol) => distancePointToSegment(p, e.a, e.b) <= tol,
  mapPoints: (e, f) => ({ a: f(e.a), b: f(e.b) }),
};
```

**`packages/doc-model/src/entities/circle.ts`**

```ts
import { distance } from "@cadweb/geometry";
import type { EntityKind } from "../registry";
import type { Circle } from "../schema";

export const circleKind: EntityKind<Circle> = {
  type: "circle",
  bounds: (e) => ({
    minX: e.c[0] - e.r,
    minY: e.c[1] - e.r,
    maxX: e.c[0] + e.r,
    maxY: e.c[1] + e.r,
  }),
  // You "hit" a circle outline when you're near the ring, not when you're inside it.
  hitTest: (e, p, tol) => Math.abs(distance(p, e.c) - e.r) <= tol,
  // Rigid motions move the centre and leave the radius alone.
  mapPoints: (e, f) => ({ c: f(e.c) }),
};
```

**`packages/doc-model/src/entities/polyline.ts`**

```ts
import { bboxOfPoints, distancePointToSegment, type Vec2 } from "@cadweb/geometry";
import type { EntityKind } from "../registry";
import type { Polyline } from "../schema";

const segments = (e: Polyline): Array<[Vec2, Vec2]> => {
  const out: Array<[Vec2, Vec2]> = [];
  for (let i = 0; i < e.pts.length - 1; i++) out.push([e.pts[i] as Vec2, e.pts[i + 1] as Vec2]);
  if (e.closed) out.push([e.pts[e.pts.length - 1] as Vec2, e.pts[0] as Vec2]);
  return out;
};

export const polylineKind: EntityKind<Polyline> = {
  type: "polyline",
  bounds: (e) => bboxOfPoints(e.pts),
  hitTest: (e, p, tol) => segments(e).some(([a, b]) => distancePointToSegment(p, a, b) <= tol),
  mapPoints: (e, f) => ({ pts: e.pts.map((pt) => f(pt)) }),
};
```

The default registry wires the built-in kinds together:

**`packages/doc-model/src/default-registry.ts`**

```ts
import { circleKind } from "./entities/circle";
import { lineKind } from "./entities/line";
import { polylineKind } from "./entities/polyline";
import { createRegistry } from "./registry";

/** The registry with every built-in entity type. Pass your own to `createRegistry` to extend it. */
export const defaultRegistry = createRegistry([lineKind, circleKind, polylineKind]);
```

## 3.5 Canonical JSON and hashing

**`packages/doc-model/src/canonical.ts`**

```ts
import type { Drawing } from "./schema";

/** JSON with object keys sorted, so equal drawings always serialize to identical strings. */
export const canonicalJson = (value: unknown): string =>
  JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : v,
  );

/** cyrb53: a small, fast, NON-cryptographic 53-bit string hash. Good enough to compare states. */
const cyrb53 = (str: string): string => {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
};

export const hashDrawing = (doc: Drawing): string => cyrb53(canonicalJson(doc));
```

`cyrb53` is a small, fast, _non-cryptographic_ hash. We only need "different drawings give different hashes", not security.

## 3.6 Public entry point

**`packages/doc-model/src/index.ts`**

```ts
export * from "./canonical";
export * from "./default-registry";
export * from "./drawing";
export * from "./entities/circle";
export * from "./entities/line";
export * from "./entities/polyline";
export * from "./registry";
export * from "./schema";
```

## 3.7 Tests

Schema validation. Each test names one rule. Good test names read like the specification.

**`packages/doc-model/src/schema.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { createDrawing } from "./drawing";
import { DEFAULT_LAYER_ID, DrawingSchema, EntitySchema } from "./schema";

const line = { id: "e1", type: "line", layerId: DEFAULT_LAYER_ID, a: [0, 0], b: [10, 0] };

describe("EntitySchema", () => {
  it("accepts a valid line", () => {
    expect(EntitySchema.safeParse(line).success).toBe(true);
  });

  it("rejects an unknown type", () => {
    expect(EntitySchema.safeParse({ ...line, type: "banana" }).success).toBe(false);
  });

  it("rejects a circle with zero or negative radius", () => {
    const circle = { id: "c", type: "circle", layerId: "l", c: [0, 0] };
    expect(EntitySchema.safeParse({ ...circle, r: 0 }).success).toBe(false);
    expect(EntitySchema.safeParse({ ...circle, r: -3 }).success).toBe(false);
    expect(EntitySchema.safeParse({ ...circle, r: 3 }).success).toBe(true);
  });

  it("rejects a polyline with fewer than 2 points", () => {
    const pl = { id: "p", type: "polyline", layerId: "l", closed: false };
    expect(EntitySchema.safeParse({ ...pl, pts: [[0, 0]] }).success).toBe(false);
    expect(
      EntitySchema.safeParse({
        ...pl,
        pts: [
          [0, 0],
          [1, 1],
        ],
      }).success,
    ).toBe(true);
  });

  it("rejects NaN and Infinity coordinates", () => {
    expect(EntitySchema.safeParse({ ...line, a: [Number.NaN, 0] }).success).toBe(false);
    expect(EntitySchema.safeParse({ ...line, b: [Number.POSITIVE_INFINITY, 0] }).success).toBe(
      false,
    );
  });

  it("rejects a point with the wrong arity", () => {
    expect(EntitySchema.safeParse({ ...line, a: [1, 2, 3] }).success).toBe(false);
  });
});

describe("createDrawing", () => {
  it("produces a drawing that passes its own schema", () => {
    expect(DrawingSchema.safeParse(createDrawing("d1")).success).toBe(true);
  });

  it("starts empty with one default layer", () => {
    const d = createDrawing("d1", "cm");
    expect(d.units).toBe("cm");
    expect(Object.keys(d.entities)).toHaveLength(0);
    expect(d.layerOrder).toEqual([DEFAULT_LAYER_ID]);
  });
});
```

The registry: bounds, hit-testing, rigid motion, error handling.

**`packages/doc-model/src/registry.test.ts`**

```ts
import { add, nearlyEqual, type Vec2 } from "@cadweb/geometry";
import { describe, expect, it } from "vitest";
import { defaultRegistry } from "./default-registry";
import { lineKind } from "./entities/line";
import { createRegistry } from "./registry";
import type { Circle, Line, Polyline } from "./schema";

const line: Line = { id: "l", type: "line", layerId: "x", a: [0, 0], b: [10, 0] };
const circle: Circle = { id: "c", type: "circle", layerId: "x", c: [5, 5], r: 3 };
const square: Polyline = {
  id: "p",
  type: "polyline",
  layerId: "x",
  closed: true,
  pts: [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
  ],
};

describe("bounds", () => {
  it("line", () =>
    expect(defaultRegistry.bounds(line)).toEqual({ minX: 0, minY: 0, maxX: 10, maxY: 0 }));
  it("circle", () =>
    expect(defaultRegistry.bounds(circle)).toEqual({ minX: 2, minY: 2, maxX: 8, maxY: 8 }));
  it("polyline", () =>
    expect(defaultRegistry.bounds(square)).toEqual({ minX: 0, minY: 0, maxX: 10, maxY: 10 }));
});

describe("hitTest", () => {
  it("line: near hits, far misses", () => {
    expect(defaultRegistry.hitTest(line, [5, 0.4], 0.5)).toBe(true);
    expect(defaultRegistry.hitTest(line, [5, 2], 0.5)).toBe(false);
  });

  it("circle: hits the ring, not the middle", () => {
    expect(defaultRegistry.hitTest(circle, [8, 5], 0.1)).toBe(true); // on the ring
    expect(defaultRegistry.hitTest(circle, [5, 5], 0.1)).toBe(false); // centre is not the outline
  });

  it("closed polyline: the closing edge counts", () => {
    expect(defaultRegistry.hitTest(square, [0, 5], 0.1)).toBe(true); // left edge = closing segment
  });

  it("open polyline: no closing edge", () => {
    expect(defaultRegistry.hitTest({ ...square, closed: false }, [0, 5], 0.1)).toBe(false);
  });
});

describe("mapPoints (rigid motion)", () => {
  const shift = (p: Vec2): Vec2 => add(p, [100, 50]);

  it("moves a line's endpoints", () => {
    expect(defaultRegistry.mapPoints(line, shift)).toEqual({ a: [100, 50], b: [110, 50] });
  });

  it("moves a circle's centre and leaves the radius out of the patch", () => {
    const patch = defaultRegistry.mapPoints(circle, shift) as Partial<Circle>;
    expect(patch).toEqual({ c: [105, 55] });
    expect("r" in patch).toBe(false);
  });

  it("moves every polyline vertex", () => {
    const patch = defaultRegistry.mapPoints(square, shift) as Partial<Polyline>;
    expect(patch.pts?.every((p, i) => nearlyEqual(p, add(square.pts[i] as Vec2, [100, 50])))).toBe(
      true,
    );
  });
});

describe("createRegistry", () => {
  it("throws on an unknown entity type", () => {
    const bogus = { ...line, type: "banana" } as unknown as Line;
    expect(() => defaultRegistry.bounds(bogus)).toThrow(/Unknown entity type/);
  });

  it("throws if the same kind is registered twice", () => {
    expect(() => createRegistry([lineKind, lineKind])).toThrow(/already registered/);
  });
});
```

Canonical hashing: the important test is the first one, _insertion order must not change the hash_.

**`packages/doc-model/src/canonical.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { canonicalJson, hashDrawing } from "./canonical";
import { createDrawing } from "./drawing";
import { DEFAULT_LAYER_ID, type Entity } from "./schema";

const line = (id: string, x: number): Entity => ({
  id,
  type: "line",
  layerId: DEFAULT_LAYER_ID,
  a: [x, 0],
  b: [x + 1, 1],
});

describe("canonicalJson", () => {
  it("ignores object key order", () => {
    expect(canonicalJson({ b: 1, a: { d: 4, c: 3 } })).toBe(
      canonicalJson({ a: { c: 3, d: 4 }, b: 1 }),
    );
  });

  it("keeps array order (order is meaningful in arrays)", () => {
    expect(canonicalJson([1, 2])).not.toBe(canonicalJson([2, 1]));
  });
});

describe("hashDrawing", () => {
  it("is the same for equal drawings, whatever order entities were inserted in", () => {
    const a = createDrawing("d");
    a.entities.x = line("x", 0);
    a.entities.y = line("y", 5);
    const b = createDrawing("d");
    b.entities.y = line("y", 5);
    b.entities.x = line("x", 0);
    expect(hashDrawing(a)).toBe(hashDrawing(b));
  });

  it("changes when anything changes", () => {
    const a = createDrawing("d");
    a.entities.x = line("x", 0);
    const b = createDrawing("d");
    b.entities.x = line("x", 0.000001);
    expect(hashDrawing(a)).not.toBe(hashDrawing(b));
  });

  it("is a fixed-width hex string", () => {
    expect(hashDrawing(createDrawing("d"))).toMatch(/^[0-9a-f]{14}$/);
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
Test Files 6 passed (6)
Tests 52 passed (52)
```

```text
$ pnpm typecheck
$ tsc --noEmit
```

```text
$ pnpm lint
$ biome check .
Checked 26 files in 27ms. No fixes applied.
```

## 3.8 Break it on purpose

**Experiment 1:** forget the "radius must be positive" rule.

In `packages/doc-model/src/schema.ts`, temporarily change:

```diff
- r: z.number().positive(),
+ r: z.number(),
```

Run the tests:

```text
$ pnpm test
× rejects a circle with zero or negative radius
Tests 1 failed | 51 passed (52)
```

**Experiment 2:** make circle hit-testing treat the _inside_ as a hit (a very natural mistake):

In `packages/doc-model/src/entities/circle.ts`, temporarily change:

```diff
- Math.abs(distance(p, e.c) - e.r) <= tol
+ distance(p, e.c) <= e.r + tol
```

Run the tests:

```text
$ pnpm test
× circle: hits the ring, not the middle
Tests 1 failed | 51 passed (52)
```

Restore both lines and confirm you are green:

```text
$ pnpm test
✓ packages/doc-model/src/canonical.test.ts (5 tests)
✓ packages/doc-model/src/registry.test.ts (12 tests)
✓ packages/doc-model/src/schema.test.ts (8 tests)
✓ packages/geometry/src/bbox.test.ts (6 tests)
✓ packages/geometry/src/segment.test.ts (9 tests)
✓ packages/geometry/src/vec2.test.ts (12 tests)
Test Files 6 passed (6)
Tests 52 passed (52)
```

## 3.9 Commit

```text
$ git add -A && git commit -qm "feat(doc-model): zod schemas, drawing factory, entity registry, canonical hash"
```

## Checkpoint

- 25 more tests, everything green, typecheck and lint clean.
- You can explain why we validate with Zod, why the registry exists, and why hashing uses sorted keys.

Next: [Step 4: operations →](04-operations.md)
