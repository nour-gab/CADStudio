# Step 9: Spatial index and selection (`@cadweb/editor`, part 1)

**Goal:** answer "what is under this point?" and "what is inside this rectangle?" in microseconds even with 50,000 entities, and keep track of which entities are selected.

> **In this repo.** The code below is the original tutorial's. The repo keeps its ideas (R-tree, broad then narrow phase, pixel tolerance, incremental updates, window/crossing) and changes six things for students' real drawings, the agent and reproducible RL. The next section shows them. Code: [`spatial-index.ts`](../packages/editor/src/spatial/spatial-index.ts), [`selection.ts`](../packages/editor/src/selection.ts).

## How this step was built in the repo

| # | Tutorial | Repo | Why it matters for the goal |
|---|---|---|---|
| 1 | z-order counter inside the index | **draw order = id order** ([ADR 0011](adr/0011-draw-order.md)) | live session, reopened file, renderer and agent agree |
| 2 | results in R-tree order | **every query returns draw order** | same drawing ⇒ same observation ⇒ reproducible RL |
| 3 | crossing = bounding boxes overlap | **crossing = geometry touches** (`registry.intersectsBox`) | a student, or the agent, never selects a line that misses the box |
| 4 | click = topmost hit | **click = nearest hit**, topmost on ties (`registry.distance`) | the line 1 px away beats the circle 7 px away |
| 5 | `applyCommit` reads `op.id` from every op | **only entity ops** re-index; layer flags checked at query time | layer ops don't touch the tree; hiding a layer needs no re-index |
| 6 | `Selection.has` scans an array | **Set membership**, isolated listeners | select-all on 100k entities stays O(n) |

### 1 · Draw order lives in the ids

The tutorial's counter disagreed with a reloaded drawing after an undone delete. A probe found it, and [ADR 0011](adr/0011-draw-order.md) records the fix.

```mermaid
flowchart LR
  subgraph T["Tutorial: z counter in the index"]
    t1["delete A, undo"] --> t2["live: A below B ✅"]
    t1 --> t3["reload: A above B ❌"]
  end
  subgraph R["Repo: draw order = id order"]
    r1["delete A, undo<br/>(same id comes back)"] --> r2["live: A below B ✅"]
    r1 --> r3["reload: A below B ✅"]
  end
```

For this to work, `IdGenerator` ids must sort in creation order. UUIDv7 already does, and `sequentialIds` now zero-pads (`id-00000001`), because `"id-10" < "id-9"`.

### 2 · Broad phase, narrow phase, and a contract between them

```mermaid
flowchart LR
  Q["query<br/>point + tol / box"] --> B["broad phase<br/>R-tree on bounds"] --> L{"layer visible<br/>and unlocked?"} --> N["narrow phase<br/>registry.hitTest / intersectsBox"] --> O["ids in draw order"]
  C["registry contract:<br/>exact bounds check first,<br/>then the kind's geometry"] -.-> N
```

The registry now has `distance` and `intersectsBox` for every kind. `hitTest` and `intersectsBox` start with an exact bounds check, so the narrow phase can never claim a hit the broad phase rules out. The brute-force property found why that matters:

| What fast-check found | Cause | Fix |
|---|---|---|
| a segment ending at y = 0 "touched" a box starting at y = 1e-17 | Liang–Barsky clipping rounds `1 + 1e-17` to `1` | exact bounding-box pre-check in `segmentIntersectsBox` and in the registry |
| the index and brute force disagreed on a subnormal-length line | narrow phase rounding vs exact bounds | same contract: hits can never contradict bounds |
| sampled points "inside" a box that the segment misses (test bug) | `lerp(a, b, 1) ≠ b` near 1e-308 | tests use a 0.001 grid and a 1e-9 margin, as in Step 5½ |

### 3 · Exact crossing, nearest pick

```mermaid
flowchart TB
  subgraph X["Crossing box (dashed) and a diagonal line"]
    direction LR
    x1["bbox overlap?<br/>yes"] --> x2["tutorial: selected ❌"]
    x3["segment touches box?<br/>no"] --> x4["repo: not selected ✅"]
  end
  subgraph P["Click near two entities"]
    direction LR
    p1["line 1 px away (below)<br/>circle 7 px away (on top)"] --> p2["tutorial: circle ❌"]
    p1 --> p3["repo: line ✅ (nearest)"]
  end
```

### 4 · One random-session testkit for every package

The engine's random sessions moved to [`@cadweb/engine/testkit`](../packages/engine/src/testkit/random-session.ts) (`arbActions`, `runAction`, `freshEngine`). They now also **hide and lock layers**, so the index's layer filtering is tested under undo and redo.

```mermaid
flowchart LR
  K["engine/testkit<br/>random sessions"] --> E["engine invariants 1–8"]
  K --> S["spatial index ≡ brute force<br/>≡ rebuilt index (exact arrays)"]
  K -.-> L["later: snapping, scene, editor"]
```

### Measured at 100,000 entities

A 10 km × 6 km grid of lines and circles:

| Operation | Index | Brute-force scan |
|---|---|---|
| pick under the cursor | **0.0025 ms** | 43 ms (17,000× slower, too slow for 60 Hz) |
| crossing box 200 × 200 | 0.031 ms | — |
| cull: what's on screen | 0.17 ms | — |
| update after a commit (1 entity) | 0.0045 ms | — |
| update after dragging 100 entities | 0.13 ms | — |
| rebuild (open a file) | 92 ms | — |

```mermaid
xychart-beta
  title "Per-frame cost at 100k entities (ms; 16.7 ms = one frame at 60 Hz)"
  x-axis ["pick: brute scan", "pick: index", "cull: index", "commit update: index"]
  y-axis "ms" 0 --> 50
  bar [43, 0.0025, 0.17, 0.0045]
```

### Sabotage

```mermaid
xychart-beta
  title "Failing tests per sabotage"
  x-axis ["tree order", "bbox crossing", "topmost pick", "ignore patches", "ignore locks", "circle: box inside", "unpadded ids", "no bounds check"]
  y-axis "failing tests" 0 --> 5
  bar [4, 2, 2, 3, 2, 2, 2, 2]
```

The last one is caught by a contract test with a deliberately sloppy entity kind, because today's built-in kinds are already exact without it.

### API notes for later steps

| The tutorial writes | Use instead |
|---|---|
| `index.hit(doc, p, tol)` (Step 12 `ToolContext`) | `index.pick(doc, p, tol)`: nearest, then topmost |
| Step 13: add `inDrawOrder` to `SpatialIndex` | not needed: `index.search(box)` already returns draw order. `inDrawOrder(ids)` / `compareDrawOrder` come from `@cadweb/doc-model` |
| `index.inDrawOrder(index.search(window))` | `index.search(window)` |
| `"id-1"`, `"id-2"` in expected output | `"id-00000001"`, `"id-00000002"` |
| `freshEngine`, `arbActions`, `runAction` | same names, from `@cadweb/engine/testkit`; sessions also include layer actions |
| a test sets `doc.layers.x = …` directly | create and hide layers with `createLayer` / `updateLayer`: no client mutates a drawing |

## The ideas

**Why an index.** The naive way to click-test is to loop over every entity. With 50,000 entities and a mouse that moves 60 times a second, that is 3 million tests per second, all wasted because the cursor is near maybe two of them. A **spatial index** stores each entity's _bounding box_ in an **R-tree** (a tree of nested rectangles). Asking "which boxes overlap this small window?" skips whole branches of the tree. We use the small, well-tested `rbush` library.

**Two phases.** Searching is always _coarse then precise_:

1. **Broad phase** (index): which bounding boxes overlap a window around the cursor? A handful.
2. **Narrow phase** (geometry): for just those, run the exact `hitTest` from the registry (distance to the line, to the circle's rim...).

**Tolerance is in pixels.** The window is `tolerancePx * pixelSize(camera)` wide (Step 8), so clicking "near" a line feels the same at every zoom.

**Incremental updates.** After each committed transaction the engine tells us exactly which entities were touched (`record.ops`). We update only those rectangles in the tree. Rebuilding the whole tree on every change would make dragging slow.

**Draw order (z-order).** Later-created entities draw on top, and must be picked first when two overlap. The tree does not keep order, so the index remembers a counter per entity (`#z`). That counter **survives delete and undo**: if you delete the top line and undo, it returns on top, not at the bottom.

**Selection modes, AutoCAD style.** Drag **left to right** = _window_: select only what is entirely inside. Drag **right to left** = _crossing_: select everything the box touches. We approximate "touches" by bounding-box overlap (so a diagonal line whose box overlaps the rectangle but whose line misses it is still picked). That is a documented trade-off; it is fast and almost always what users expect.

**Hidden and locked layers** are never hit-testable.

## 9.1 Create the package

```text
$ mkdir -p packages/editor/src/spatial
$ pnpm --filter @cadweb/editor add rbush @cadweb/engine@workspace:* @cadweb/ops@workspace:* @cadweb/doc-model@workspace:* @cadweb/geometry@workspace:*
$ pnpm --filter @cadweb/editor add -D @types/rbush @cadweb/testing@workspace:* fast-check
```

> **In this repo.** `packages/editor/package.json` already exists, with the same fields plus the `test` and `typecheck` scripts Turbo needs. Don't replace it. The dependencies below are already installed too.

**`packages/editor/package.json`**

```json
{
  "name": "@cadweb/editor",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": "./src/index.ts"
  },
  "dependencies": {
    "@cadweb/doc-model": "workspace:*",
    "@cadweb/engine": "workspace:*",
    "@cadweb/geometry": "workspace:*",
    "@cadweb/ops": "workspace:*",
    "rbush": "^4.0.1"
  },
  "devDependencies": {
    "@cadweb/testing": "workspace:*",
    "@types/rbush": "^4.0.0",
    "fast-check": "^4.10.2"
  }
}
```

## 9.2 The index

**`packages/editor/src/spatial/spatial-index.ts`**

```ts
import type { Drawing } from "@cadweb/doc-model";
import { defaultRegistry, type EntityRegistry } from "@cadweb/doc-model";
import { type BBox, bboxExpand, bboxesIntersect, type Vec2 } from "@cadweb/geometry";
import type { TransactionRecord } from "@cadweb/ops";
import RBush from "rbush";

type Item = BBox & { id: string };

/**
 * An R-tree over entity bounding boxes. "Which entities are near this point / inside this window?"
 * becomes a tree lookup (roughly O(log n)) instead of checking every entity (O(n)).
 *
 * It is a READ MODEL: it can always be rebuilt from the drawing, and it is updated INCREMENTALLY from
 * committed transactions (only the entities a transaction touched), never rebuilt per frame.
 */
export class SpatialIndex {
  readonly #tree = new RBush<Item>();
  readonly #items = new Map<string, Item>();
  /** Draw order. Assigned the first time we see an id and never reset, so undo keeps z-order stable. */
  readonly #z = new Map<string, number>();
  #nextZ = 0;
  readonly #registry: EntityRegistry;

  constructor(registry: EntityRegistry = defaultRegistry) {
    this.#registry = registry;
  }

  get size(): number {
    return this.#items.size;
  }

  /** Throw everything away and index the whole drawing (used on load). Bulk loading is fast. */
  rebuild(doc: Drawing): void {
    this.#tree.clear();
    this.#items.clear();
    const items: Item[] = [];
    for (const e of Object.values(doc.entities)) {
      const item = { id: e.id, ...this.#registry.bounds(e) };
      this.#items.set(e.id, item);
      this.#touchZ(e.id);
      items.push(item);
    }
    this.#tree.load(items);
  }

  /** Re-index exactly these entities: remove the old box, insert the new one (if the entity still exists). */
  update(doc: Drawing, ids: Iterable<string>): void {
    for (const id of ids) {
      const old = this.#items.get(id);
      if (old) {
        this.#tree.remove(old);
        this.#items.delete(id);
      }
      const entity = doc.entities[id];
      if (entity) {
        const item = { id, ...this.#registry.bounds(entity) };
        this.#tree.insert(item);
        this.#items.set(id, item);
        this.#touchZ(id);
      }
    }
  }

  /** Incremental update from one committed transaction. */
  applyCommit(record: TransactionRecord, doc: Drawing): void {
    const touched = new Set<string>();
    for (const { op } of record.ops) touched.add(op.t === "entity.create" ? op.entity.id : op.id);
    this.update(doc, touched);
  }

  /** Ids of entities whose bounding box overlaps `box`. */
  search(box: BBox): string[] {
    return this.#tree.search(box).map((i) => i.id);
  }

  boundsOf(id: string): BBox | undefined {
    const i = this.#items.get(id);
    return i && { minX: i.minX, minY: i.minY, maxX: i.maxX, maxY: i.maxY };
  }

  /** Every entity within `tol` of `p` that can be clicked, ordered bottom-to-top. */
  hitAll(doc: Drawing, p: Vec2, tol: number): string[] {
    const window = bboxExpand({ minX: p[0], minY: p[1], maxX: p[0], maxY: p[1] }, tol);
    return this.search(window)
      .filter((id) => {
        const e = doc.entities[id];
        const layer = e && doc.layers[e.layerId];
        // Hidden and locked layers cannot be clicked.
        return e && layer?.visible && !layer.locked && this.#registry.hitTest(e, p, tol);
      })
      .sort((a, b) => this.#zOf(a) - this.#zOf(b));
  }

  /** Sort ids bottom-to-top (the order to draw them in). */
  inDrawOrder(ids: readonly string[]): string[] {
    return [...ids].sort((a, b) => this.#zOf(a) - this.#zOf(b));
  }

  /** The topmost clickable entity at `p`, or null. */
  hit(doc: Drawing, p: Vec2, tol: number): string | null {
    return this.hitAll(doc, p, tol).at(-1) ?? null;
  }

  /**
   * Box selection, AutoCAD style:
   *  - "window": entities entirely INSIDE the box (dragging left to right)
   *  - "crossing": entities that TOUCH the box (dragging right to left)
   * Crossing uses bounding boxes, so a diagonal line whose box overlaps but whose line misses is
   * still picked: a documented approximation (one of the exercises tightens it).
   */
  boxSelect(doc: Drawing, box: BBox, mode: "window" | "crossing"): string[] {
    return this.search(box)
      .filter((id) => {
        const e = doc.entities[id];
        const layer = e && doc.layers[e.layerId];
        const b = this.boundsOf(id);
        if (!e || !b || !layer?.visible || layer.locked) return false;
        if (mode === "crossing") return bboxesIntersect(b, box);
        return b.minX >= box.minX && b.maxX <= box.maxX && b.minY >= box.minY && b.maxY <= box.maxY;
      })
      .sort((a, b) => this.#zOf(a) - this.#zOf(b));
  }

  #touchZ(id: string): void {
    if (!this.#z.has(id)) this.#z.set(id, this.#nextZ++);
  }
  #zOf(id: string): number {
    return this.#z.get(id) ?? -1;
  }
}
```

Things worth noticing:

- `applyCommit` reads **ids out of the ops**. An `entity.create` op carries the whole entity, every other op carries an `id`. One loop, no special cases per tool.
- `hitAll` returns _every_ hit bottom-to-top and `hit` takes the last. Later we use `hitAll` for "cycle through overlapping objects".
- `inDrawOrder` is what the renderer uses (Step 13) so that a culled subset still draws in the right stacking order.

## 9.3 A shared test kit: random sessions

The strongest tests in this part say _"for any sequence of user actions, X holds"_. In Part 1 we wrote a random-session generator inside the engine's property test. Now three packages want it, so we move it into a **test kit** that lives in the engine and is exported through a separate entry point (`@cadweb/engine/testkit`). Putting it in `engine` (not in a new package) avoids a dependency cycle, and the architecture test skips folders named `testkit` because test helpers may use `fast-check`.

**`packages/engine/src/testkit/random-session.ts`**

```ts
import { createDrawing, DEFAULT_LAYER_ID } from "@cadweb/doc-model";
import { arbVec2 } from "@cadweb/testing";
import fc from "fast-check";
import { memorySink, sequentialIds } from "../adapters";
import {
  type Command,
  createCircle,
  createLine,
  createRectangle,
  deleteEntities,
  moveEntities,
  rotateEntities,
} from "../commands";
import { Engine } from "../engine";

/**
 * TEST KIT: random "user sessions" (create / move / rotate / delete / undo / redo ...) that other
 * packages' tests reuse to throw realistic activity at their own code. Not part of the runtime API.
 */

export type Action =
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

export const arbAction: fc.Arbitrary<Action> = fc.oneof(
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
export const runAction = (engine: Engine, a: Action): void => {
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

export const freshEngine = () => {
  const sink = memorySink();
  const initial = createDrawing("d");
  return { engine: new Engine({ drawing: initial, ids: sequentialIds(), sink }), sink, initial };
};

export const arbActions = fc.array(arbAction, { maxLength: 60 });
```

**`packages/engine/src/testkit/index.ts`**

```ts
export * from "./random-session";
```

> **In this repo.** Only add the `"./testkit"` line to `exports`. Keep the existing `scripts` block, and don't paste the whole file below.

Add the subpath to `packages/engine/package.json`, and change `engine.prop.test.ts` to import from `./testkit` (the old copy is deleted):

**`packages/engine/package.json`**

```json
{
  "name": "@cadweb/engine",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": "./src/index.ts",
    "./testkit": "./src/testkit/index.ts"
  },
  "dependencies": {
    "@cadweb/doc-model": "workspace:*",
    "@cadweb/geometry": "workspace:*",
    "@cadweb/ops": "workspace:*",
    "uuidv7": "^1.2.1"
  },
  "devDependencies": {
    "@cadweb/testing": "workspace:*"
  }
}
```

```text
$ pnpm vitest run packages/engine
RUN  v5.1.0 ~/cadweb

 Test Files  2 passed (2)
      Tests  22 passed (22)
```

## 9.4 Tests

**`packages/editor/src/spatial/spatial-index.test.ts`**

```ts
import { createDrawing, type Drawing, defaultRegistry, type Entity } from "@cadweb/doc-model";
import {
  createCircle,
  createLine,
  deleteEntities,
  Engine,
  memorySink,
  moveEntities,
  sequentialIds,
} from "@cadweb/engine";
import { arbActions, freshEngine, runAction } from "@cadweb/engine/testkit";
import { type BBox, bboxesIntersect, type Vec2 } from "@cadweb/geometry";
import { arbVec2 } from "@cadweb/testing";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { SpatialIndex } from "./spatial-index";

/** An engine whose commits keep a SpatialIndex up to date: exactly how the Editor will wire it. */
const wired = (drawing: Drawing = createDrawing("d")) => {
  const engine = new Engine({ drawing, ids: sequentialIds(), sink: memorySink() });
  const index = new SpatialIndex();
  index.rebuild(engine.doc);
  engine.subscribe(({ record, doc }) => index.applyCommit(record, doc));
  return { engine, index };
};
const idsOf = (e: Engine) => Object.keys(e.doc.entities);
const sorted = (a: string[]) => [...a].sort();

describe("SpatialIndex: examples", () => {
  it("finds entities by window, and follows creates, moves and deletes", () => {
    const { engine, index } = wired();
    engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    engine.execute(createCircle({ c: [100, 100], r: 5 }));
    const [line, circle] = idsOf(engine) as [string, string];

    expect(index.search({ minX: -1, minY: -1, maxX: 11, maxY: 1 })).toEqual([line]);
    expect(index.search({ minX: 90, minY: 90, maxX: 110, maxY: 110 })).toEqual([circle]);

    engine.execute(moveEntities({ ids: [line], delta: [100, 100] })); // now overlaps the circle
    expect(sorted(index.search({ minX: 90, minY: 90, maxX: 120, maxY: 120 }))).toEqual(
      sorted([line, circle]),
    );
    expect(index.search({ minX: -1, minY: -1, maxX: 11, maxY: 1 })).toEqual([]);

    engine.execute(deleteEntities({ ids: [circle] }));
    expect(index.size).toBe(1);
    engine.undo(); // the circle comes back
    expect(index.size).toBe(2);
  });

  it("hit-tests with a tolerance and returns the topmost entity", () => {
    const { engine, index } = wired();
    engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    engine.execute(createLine({ a: [0, 0], b: [10, 0] })); // exactly on top of the first
    const [bottom, top] = idsOf(engine) as [string, string];
    expect(index.hit(engine.doc, [5, 0.4], 0.5)).toBe(top);
    expect(index.hitAll(engine.doc, [5, 0.4], 0.5)).toEqual([bottom, top]);
    expect(index.hit(engine.doc, [5, 2], 0.5)).toBeNull();
  });

  it("keeps z-order stable when a deletion is undone", () => {
    const { engine, index } = wired();
    engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    const [bottom, top] = idsOf(engine) as [string, string];
    engine.execute(deleteEntities({ ids: [bottom] }));
    engine.undo();
    expect(index.hitAll(engine.doc, [5, 0], 0.1)).toEqual([bottom, top]);
  });

  it("ignores hidden and locked layers", () => {
    const doc = createDrawing("d");
    doc.layers.hidden = {
      id: "hidden",
      name: "hidden",
      color: "#fff",
      visible: false,
      locked: false,
    };
    doc.layers.locked = {
      id: "locked",
      name: "locked",
      color: "#fff",
      visible: true,
      locked: true,
    };
    doc.layerOrder.push("hidden", "locked");
    const { engine, index } = wired(doc);
    engine.execute(createLine({ a: [0, 0], b: [10, 0], layerId: "hidden" }));
    engine.execute(createLine({ a: [0, 0], b: [10, 0], layerId: "locked" }));
    engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    const normal = idsOf(engine)[2] as string;
    expect(index.hitAll(engine.doc, [5, 0], 0.1)).toEqual([normal]);
    expect(
      index.boxSelect(engine.doc, { minX: -1, minY: -1, maxX: 11, maxY: 1 }, "crossing"),
    ).toEqual([normal]);
  });

  it("window selection needs the entity fully inside, crossing only needs a touch", () => {
    const { engine, index } = wired();
    engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    engine.execute(createLine({ a: [5, 0], b: [50, 0] })); // sticks out of the box
    const [inside, sticksOut] = idsOf(engine) as [string, string];
    const box = { minX: -1, minY: -1, maxX: 12, maxY: 1 };
    expect(index.boxSelect(engine.doc, box, "window")).toEqual([inside]);
    expect(index.boxSelect(engine.doc, box, "crossing")).toEqual([inside, sticksOut]);
  });
});

const arbBox: fc.Arbitrary<BBox> = fc.tuple(arbVec2, arbVec2).map(([p, q]) => ({
  minX: Math.min(p[0], q[0]),
  minY: Math.min(p[1], q[1]),
  maxX: Math.max(p[0], q[0]),
  maxY: Math.max(p[1], q[1]),
}));

/** A point that is certainly ON the entity (a vertex), so a hit test there must succeed. */
const vertexOf = (e: Entity): Vec2 =>
  e.type === "line" ? e.a : e.type === "circle" ? [e.c[0] + e.r, e.c[1]] : (e.pts[0] as Vec2);

describe("SpatialIndex: properties (random sessions, with undo and redo)", () => {
  it("the incrementally updated index equals one rebuilt from scratch", () => {
    fc.assert(
      fc.property(arbActions, (actions) => {
        const { engine } = freshEngine();
        const live = new SpatialIndex();
        live.rebuild(engine.doc);
        engine.subscribe(({ record, doc }) => live.applyCommit(record, doc));
        for (const a of actions) runAction(engine, a);

        const rebuilt = new SpatialIndex();
        rebuilt.rebuild(engine.doc);
        expect(live.size).toBe(rebuilt.size);
        for (const id of idsOf(engine)) expect(live.boundsOf(id)).toEqual(rebuilt.boundsOf(id));
      }),
    );
  });

  it("window search returns exactly what a brute-force scan returns", () => {
    fc.assert(
      fc.property(arbActions, arbBox, (actions, box) => {
        const { engine } = freshEngine();
        const index = new SpatialIndex();
        index.rebuild(engine.doc);
        engine.subscribe(({ record, doc }) => index.applyCommit(record, doc));
        for (const a of actions) runAction(engine, a);

        const brute = Object.values(engine.doc.entities)
          .filter((e) => bboxesIntersect(defaultRegistry.bounds(e), box))
          .map((e) => e.id);
        expect(sorted(index.search(box))).toEqual(sorted(brute));
      }),
    );
  });

  it("hit testing agrees with brute force, and always finds a point sitting on an entity", () => {
    fc.assert(
      fc.property(arbActions, fc.nat(), (actions, pick) => {
        const { engine } = freshEngine();
        const index = new SpatialIndex();
        index.rebuild(engine.doc);
        engine.subscribe(({ record, doc }) => index.applyCommit(record, doc));
        for (const a of actions) runAction(engine, a);

        const entities = Object.values(engine.doc.entities);
        fc.pre(entities.length > 0);
        const target = entities[pick % entities.length] as Entity;
        const p = vertexOf(target);
        const tol = 0.5;
        const brute = entities.filter((e) => defaultRegistry.hitTest(e, p, tol)).map((e) => e.id);
        const hits = index.hitAll(engine.doc, p, tol);
        expect(sorted(hits)).toEqual(sorted(brute));
        expect(hits).toContain(target.id);
      }),
    );
  });
});
```

**`packages/editor/src/spatial/draw-order.test.ts`**

```ts
import { createDrawing } from "@cadweb/doc-model";
import { createLine, Engine, memorySink, sequentialIds } from "@cadweb/engine";
import { describe, expect, it } from "vitest";
import { SpatialIndex } from "./spatial-index";

describe("SpatialIndex.inDrawOrder", () => {
  it("sorts any list of ids by creation order, oldest (bottom) first", () => {
    const engine = new Engine({
      drawing: createDrawing("d"),
      ids: sequentialIds(),
      sink: memorySink(),
    });
    const index = new SpatialIndex();
    index.rebuild(engine.doc);
    engine.subscribe(({ record, doc }) => index.applyCommit(record, doc));
    for (let i = 0; i < 12; i++) engine.execute(createLine({ a: [0, i], b: [10, i] }));
    const created = Object.keys(engine.doc.entities);
    // lexical order of "id-10" vs "id-2" is NOT creation order: this is why we track z explicitly
    expect([...created].sort()).not.toEqual(created);
    expect(index.inDrawOrder([...created].reverse())).toEqual(created);
  });
});
```

The most important tests are the **properties over random sessions** (random creates, moves, deletes, undos and redos):

1. the **incrementally updated** index equals one **rebuilt from scratch**;
2. window search equals a **brute-force scan** of every entity;
3. hit testing agrees with brute force, and a point sitting exactly on an entity always finds it.

The index is an _optimisation_, so its correctness is defined as "gives the same answer as the slow obvious version".

```text
$ pnpm vitest run packages/editor/src/spatial
RUN  v5.1.0 ~/cadweb

 Test Files  2 passed (2)
      Tests  9 passed (9)
```

## 9.5 Selection

Selection is separate from the document: it is **UI state**, not drawing data, so it is not logged and not undoable. (Selecting something and pressing Ctrl+Z does not "unselect"; it undoes your last _edit_.)

**`packages/editor/src/selection.ts`**

```ts
import type { Drawing } from "@cadweb/doc-model";

export type SelectionMode = "replace" | "add" | "toggle" | "remove";

/**
 * Pure selection arithmetic: current ids + incoming ids + a mode -> new ids.
 * Order is preserved and duplicates never appear. Easy to test because it touches nothing else.
 */
export const applySelection = (
  current: readonly string[],
  incoming: readonly string[],
  mode: SelectionMode,
): string[] => {
  const dedupe = (ids: readonly string[]) => [...new Set(ids)];
  switch (mode) {
    case "replace":
      return dedupe(incoming);
    case "add":
      return dedupe([...current, ...incoming]);
    case "remove": {
      const drop = new Set(incoming);
      return current.filter((id) => !drop.has(id));
    }
    case "toggle": {
      const flip = new Set(incoming);
      const kept = current.filter((id) => !flip.has(id));
      const added = dedupe(incoming).filter((id) => !current.includes(id));
      return [...kept, ...added];
    }
  }
};

/** Observable holder for the selection. The UI highlights these ids; commands act on them. */
export class Selection {
  #ids: readonly string[] = [];
  readonly #listeners = new Set<(ids: readonly string[]) => void>();

  get ids(): readonly string[] {
    return this.#ids;
  }

  has(id: string): boolean {
    return this.#ids.includes(id);
  }

  subscribe(listener: (ids: readonly string[]) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  set(ids: readonly string[], mode: SelectionMode = "replace"): void {
    this.#assign(applySelection(this.#ids, ids, mode));
  }

  clear(): void {
    this.#assign([]);
  }

  /** Forget ids that no longer exist (an entity was deleted, or its creation was undone). */
  prune(doc: Drawing): void {
    this.#assign(this.#ids.filter((id) => doc.entities[id]));
  }

  #assign(next: readonly string[]): void {
    const same = next.length === this.#ids.length && next.every((id, i) => id === this.#ids[i]);
    if (same) return;
    this.#ids = next;
    for (const l of this.#listeners) l(next);
  }
}
```

There are four modes: **replace** (plain click), **toggle** (Shift+click), **add** and **remove**. `applySelection` just implements them; the select tool in Step 11 decides which one a gesture means. `prune` is the safety net: when entities disappear (delete, undo of a create), their ids are dropped from the selection automatically, so the selection can never point at something that does not exist.

**`packages/editor/src/selection.test.ts`**

```ts
import { createDrawing, DEFAULT_LAYER_ID } from "@cadweb/doc-model";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { applySelection, Selection, type SelectionMode } from "./selection";

describe("applySelection: examples", () => {
  it("replace swaps the selection and removes duplicates", () => {
    expect(applySelection(["a", "b"], ["c", "c", "d"], "replace")).toEqual(["c", "d"]);
  });
  it("add appends without duplicating", () => {
    expect(applySelection(["a", "b"], ["b", "c"], "add")).toEqual(["a", "b", "c"]);
  });
  it("remove drops the given ids", () => {
    expect(applySelection(["a", "b", "c"], ["b"], "remove")).toEqual(["a", "c"]);
  });
  it("toggle flips membership (shift-click behaviour)", () => {
    expect(applySelection(["a", "b"], ["b", "c"], "toggle")).toEqual(["a", "c"]);
  });
});

const ids = fc.array(fc.constantFrom("a", "b", "c", "d", "e", "f"), { maxLength: 8 });
const mode = fc.constantFrom<SelectionMode>("replace", "add", "toggle", "remove");

describe("applySelection: properties", () => {
  it("never produces duplicates", () => {
    fc.assert(
      fc.property(ids, ids, mode, (cur, inc, m) => {
        const base = [...new Set(cur)];
        const out = applySelection(base, inc, m);
        expect(new Set(out).size).toBe(out.length);
      }),
    );
  });

  it("toggling the same ids twice restores the original set", () => {
    fc.assert(
      fc.property(ids, ids, (cur, inc) => {
        const base = [...new Set(cur)];
        const twice = applySelection(applySelection(base, inc, "toggle"), inc, "toggle");
        expect([...twice].sort()).toEqual([...base].sort());
      }),
    );
  });

  it("add is idempotent", () => {
    fc.assert(
      fc.property(ids, ids, (cur, inc) => {
        const base = [...new Set(cur)];
        const once = applySelection(base, inc, "add");
        expect(applySelection(once, inc, "add")).toEqual(once);
      }),
    );
  });
});

describe("Selection", () => {
  it("notifies only when the selection really changes", () => {
    const sel = new Selection();
    const seen: string[][] = [];
    sel.subscribe((s) => seen.push([...s]));
    sel.set(["a"]);
    sel.set(["a"]); // same: no event
    sel.set(["b"], "add");
    sel.clear();
    sel.clear(); // already empty: no event
    expect(seen).toEqual([["a"], ["a", "b"], []]);
  });

  it("prune forgets ids that no longer exist in the drawing", () => {
    const doc = createDrawing("d");
    doc.entities.keep = { id: "keep", type: "circle", layerId: DEFAULT_LAYER_ID, c: [0, 0], r: 1 };
    const sel = new Selection();
    sel.set(["keep", "gone"]);
    sel.prune(doc);
    expect(sel.ids).toEqual(["keep"]);
  });
});
```

```text
$ pnpm vitest run packages/editor/src/selection
RUN  v5.1.0 ~/cadweb

 Test Files  1 passed (1)
      Tests  9 passed (9)
```

## 9.6 Break it on purpose

Make crossing selection behave like window selection (a very natural mix-up):

**Sabotage:** in `packages/editor/src/spatial/spatial-index.ts`, change

```ts
if (mode === "crossing") return bboxesIntersect(b, box);
```

to

```ts
if (mode === "crossing") return false;
```

Run `pnpm vitest run packages/editor/src/spatial`:

```text
  × ignores hidden and locked layers
  × window selection needs the entity fully inside, crossing only needs a touch
Tests  2 failed | 7 passed (9)
```

Restore the line and the tests are green again.

Make the _top_ entity lose to the one underneath it:

**Sabotage:** in `packages/editor/src/spatial/spatial-index.ts`, change

```ts
.sort((a, b) => this.#zOf(a) - this.#zOf(b));
  }

  /** Sort ids
```

to

```ts
.sort((a, b) => this.#zOf(b) - this.#zOf(a));
  }

  /** Sort ids
```

Run `pnpm vitest run packages/editor/src/spatial`:

```text
  × hit-tests with a tolerance and returns the topmost entity
  × keeps z-order stable when a deletion is undone
Tests  2 failed | 7 passed (9)
```

Restore the line and the tests are green again.

## 9.7 Checkpoint

```text
$ pnpm test && pnpm typecheck && pnpm lint
$ git add -A && git commit -m "feat(editor): spatial index and selection"
```

**In the repo:** `pnpm check` green, **253 tests**.

**What you have:** instant hit-testing and box selection that is provably equal to brute force. **Next:** snapping, the feature that makes CAD _precise_.

[← Step 8](08-camera-and-viewport.md) · [Step 10: snapping →](10-snapping.md)
