# Step 10: Snapping (`@cadweb/editor`, part 2)

**Goal:** when the cursor is near an endpoint, a midpoint, a centre, a crossing of two lines, or a grid point, lock onto it exactly. This is the feature that makes CAD _precise_: you never type "10.0003" because you can always click the exact end of the line you drew earlier.

> **In this repo.** The code below is the original tutorial's. The repo keeps its design (strategy-pattern providers, a Snapper that picks a winner, registry-driven, pixel tolerance, deterministic) and changes what matters for students and the agent. The next section shows what changed and why. Code: [`snap/`](../packages/editor/src/snap/), [`primitive.ts`](../packages/geometry/src/primitive.ts).

## How this step was built in the repo

| # | Tutorial | Repo | Why it matters |
|---|---|---|---|
| 1 | strict priority: an endpoint beats everything | **nearest wins**; priority only breaks ties at the same point | a short line's midpoint was unreachable (both ends in range always won) |
| 2 | no circle intersections ("exercise") | **line–circle, circle–circle** via curve primitives | bolt circles, tangents, construction geometry: daily mechanical drafting |
| 3 | intersections: first 40 ids paired | **exact pruning**: only curves passing within tolerance, nearest first | after Step 9 "first 40" meant the *oldest* 40; a dense spot lost the crossing under the cursor |
| 4 | same-entity pairs skipped | **only adjacent segments** skipped | a self-crossing polyline snaps at its crossing |
| 5 | endpoint, midpoint, centre, grid | **+ quadrant** (circle 0°/90°/180°/270°) | one of the most used snaps in mechanical drawing |
| 6 | result = point + kind | **+ `refs`**: the entities it came from | associative dimensions (M3) attach to them; logs can record *how* a point was drawn |
| 7 | `segments(e)` in the registry | **`primitives(e)`** (segment, circle; arc in M2) + fast `…Near` queries | one intersection routine per pair of primitives, not per pair of entity types |

### 1 · The ranking rule

```mermaid
flowchart TD
  C["candidates from every enabled provider"] --> O{"any OBJECT snap<br/>within tolerance?"}
  O -->|no| G["grid (fallback), or nothing"]
  O -->|yes| N["keep the nearest<br/>(and any within 1e-6 × tol of it: the same point found twice)"]
  N --> P["among those: kind priority<br/>endpoint · intersection · midpoint · centre · quadrant"]
  P --> X["then lowest x, then lowest y<br/>(never depends on order)"]
```

```mermaid
flowchart LR
  subgraph S["a 1-unit line, tolerance 1, cursor over its middle"]
    direction LR
    E1["endpoint 0.5 away"] ~~~ M["midpoint 0.05 away"] ~~~ E2["endpoint 0.5 away"]
  end
  S --> T["tutorial: endpoint ❌"]
  S --> R["repo: midpoint ✅"]
```

### 2 · Curve primitives: the kernel's first piece (ADR 0004)

```mermaid
flowchart LR
  L[line] --> SEG["segment"]
  PL[polyline] --> SEG
  CI[circle] --> CIR["circle"]
  ARC["arc (M2)"]:::later -.-> A2["arc"]:::later
  SEG & CIR & A2 --> I["intersectPrimitives(p, q)<br/>seg×seg · seg×circle · circle×circle"]
  I --> SN["intersection snap (now)"]
  I -.-> TR["trim · extend · fillet (M2)"]:::later
  classDef later stroke-dasharray: 5 5
```

A new entity type describes its primitives once. Everything that pairs curves works with it automatically. Tangency uses a **relative** tolerance (`1e-9` of the size), and properties check every intersection at scales from 1e-6 to 1e6.

### 3 · The intersection provider

```mermaid
flowchart LR
  A["index.search<br/>(bounds near cursor)"] --> B{"layer visible?"} --> C{"entity passes within tol?<br/>(exact pruning)"} --> D["its primitives within tol"]
  D --> E["sort: nearest, draw order, position<br/>keep 64"] --> F["pair them, skipping<br/>adjacent segments of one entity"] --> G["intersect in CANONICAL order"] --> H["points within tol<br/>+ refs"]
```

Why "canonical order": the property test caught the same crossing coming out `1e-17` apart depending on which curve was passed first. Pairs are now always intersected in draw order, so a crossing is bit-identical wherever the cursor is.

### 4 · Big polylines stay interactive

An imported survey contour can have 100,000 vertices. With the cursor on it:

```mermaid
xychart-beta
  title "One snap on a 100k-vertex contour (ms; 16.7 ms = one frame)"
  x-axis ["full lists per provider", "+ near-queries", "+ allocation-free scans", "+ shared per-snap memo, cached bounds"]
  y-axis "ms" 0 --> 80
  bar [73, 50, 16.7, 5.8]
```

| Step | What changed |
|---|---|
| near-queries | `registry.snapPointsNear / primitivesNear`: a kind may answer "what's within r of p" without building full lists (property: equal to filtering the full lists, same order) |
| allocation-free | `distancePointToSegment` on plain numbers, **bit-identical** to the vector version (property, 5,000 runs) |
| memo + cache | the four point providers share one scan per snap; bounds are cached per entity object (safe: entities are immutable) |

Typical snaps at 100k entities take 0.01 ms (0.08 ms zoomed out). **Known limit:** a single huge polyline is still scanned linearly (≈ 6 ms). A per-segment index belongs to the M2 entity-store decision.

### 5 · Tested against brute force

The snapper must give the **same point, kind and refs** as a search over every visible entity with no index, no pruning and no cap, and with the ranking written out independently. This runs over random sessions with layers, hide/lock, undo and redo: 400 runs in CI, stress-tested at 5,000.

```mermaid
xychart-beta
  title "Failing tests per sabotage"
  x-axis ["strict priority", "cap keeps oldest", "skip own pairs", "locked don't snap", "grid competes", "no canonical order", "no tangency", "half of seg×circle"]
  y-axis "failing tests" 0 --> 4
  bar [2, 1, 1, 2, 2, 2, 1, 3]
```

### API notes for later steps

| The tutorial writes | Use instead |
|---|---|
| `registry.segments(e)` (Step 16 exercises) | `registry.primitives(e)` (segments and circles) |
| `SnapResult` = `{ point, kind, distance }` | also `refs: string[]`. Step 13's scene keeps `{ point, kind }` as written |
| Step 13 `marker()`: endpoint, midpoint, center, intersection, grid | add `case "quadrant"` (a diamond), or it is drawn as the grid's plus |
| Step 13 marker test lists five kinds | add `"quadrant"` |
| Step 16 exercise "perpendicular provider" | the same shape, plus `refs`; check it against the brute-force property here |

## The ideas

**Strategy pattern.** Each kind of snap is a tiny object with the same shape: `{ kind, priority, candidates(ctx) }`. The `Snapper` does not know what an "endpoint" is. It asks every enabled provider for candidates and picks a winner. Adding "perpendicular" or "tangent" later means adding one provider and listing it, with no edits to the snapper (the **open/closed** principle).

**Who wins?** Several candidates can be in range at once. The rule, in order: (1) lower `priority` number wins (endpoint 0, intersection 1, midpoint 2, centre 3, grid 9), (2) then the one nearest the cursor, (3) then, so ties are **deterministic**, the lowest x, then lowest y. Determinism matters: the same inputs must always give the same snap, or the action log would not replay identically.

**The registry grows.** To snap to "the endpoints of whatever entity this is", the snapper must ask the entity. It must not `switch (entity.type)`: that is the exact thing the registry from Step 3 exists to avoid. So we extend `EntityKind` with two new methods, `snapPoints(e)` and `segments(e)`. TypeScript then forces every entity kind to implement them (a new entity type that forgets gets a compile error).

**Intersections are quadratic.** Finding where two lines cross for every pair of nearby entities is O(n²). The provider only looks at entities near the cursor (via the spatial index from Step 9) and caps that at 40, so a dense area can never freeze the UI.

**Tolerance in pixels** again: `ctx.tolerance` arrives already converted to world units.

## 10.1 Extend the registry

This changes **Part 1 files**. Only the changed lines are shown (`+` = added):

**`packages/doc-model/src/registry.ts`** (changes only)

```diff
@@ -1,6 +1,9 @@
 import type { BBox, Vec2 } from "@cadweb/geometry";
 import type { Entity, EntityType } from "./schema";
 
+export type SnapPointKind = "endpoint" | "midpoint" | "center";
+export type SnapPoint = { readonly point: Vec2; readonly kind: SnapPointKind };
+
 /**
  * Everything the rest of the system needs to know about ONE entity type.
  * Tools, the renderer, snapping and exporters ask the registry; they never `switch (entity.type)`.
@@ -16,6 +19,10 @@ export interface EntityKind<T extends Entity = Entity> {
    * Not valid for scaling: a circle's radius would need to change. Scale gets its own method later.
    */
   mapPoints(e: T, f: (p: Vec2) => Vec2): Partial<T>;
+  /** Interesting points a cursor can lock onto: endpoints, midpoints, centres. */
+  snapPoints(e: T): SnapPoint[];
+  /** The straight segments of the outline (empty for curves). Used to find intersections. */
+  segments(e: T): Array<[Vec2, Vec2]>;
 }
 
 export interface EntityRegistry {
@@ -23,6 +30,8 @@ export interface EntityRegistry {
   bounds(e: Entity): BBox;
   hitTest(e: Entity, p: Vec2, tol: number): boolean;
   mapPoints(e: Entity, f: (p: Vec2) => Vec2): Partial<Entity>;
+  snapPoints(e: Entity): SnapPoint[];
+  segments(e: Entity): Array<[Vec2, Vec2]>;
 }
 
 // biome-ignore lint/suspicious/noExplicitAny: the registry erases per-type generics at its boundary
@@ -44,5 +53,7 @@ export const createRegistry = (kinds: readonly AnyKind[]): EntityRegistry => {
     bounds: (e) => get(e.type).bounds(e),
     hitTest: (e, p, tol) => get(e.type).hitTest(e, p, tol),
     mapPoints: (e, f) => get(e.type).mapPoints(e, f),
+    snapPoints: (e) => get(e.type).snapPoints(e),
+    segments: (e) => get(e.type).segments(e),
   };
 };
```

Each entity kind now says what its snap points and segments are. A line has two endpoints and a midpoint; a circle only a centre (no straight segments); a polyline has its vertices as endpoints plus the midpoint of each segment.

**`packages/doc-model/src/entities/line.ts`** (changes only)

```diff
@@ -1,4 +1,4 @@
-import { bboxOfPoints, distancePointToSegment } from "@cadweb/geometry";
+import { bboxOfPoints, distancePointToSegment, lerp } from "@cadweb/geometry";
 import type { EntityKind } from "../registry";
 import type { Line } from "../schema";
 
@@ -7,4 +7,10 @@ export const lineKind: EntityKind<Line> = {
   bounds: (e) => bboxOfPoints([e.a, e.b]),
   hitTest: (e, p, tol) => distancePointToSegment(p, e.a, e.b) <= tol,
   mapPoints: (e, f) => ({ a: f(e.a), b: f(e.b) }),
+  snapPoints: (e) => [
+    { point: e.a, kind: "endpoint" },
+    { point: e.b, kind: "endpoint" },
+    { point: lerp(e.a, e.b, 0.5), kind: "midpoint" },
+  ],
+  segments: (e) => [[e.a, e.b]],
 };
```

**`packages/doc-model/src/entities/circle.ts`** (changes only)

```diff
@@ -14,4 +14,7 @@ export const circleKind: EntityKind<Circle> = {
   hitTest: (e, p, tol) => Math.abs(distance(p, e.c) - e.r) <= tol,
   // Rigid motions move the centre and leave the radius alone.
   mapPoints: (e, f) => ({ c: f(e.c) }),
+  snapPoints: (e) => [{ point: e.c, kind: "center" }],
+  // A circle has no straight segments. (Circle intersections are an exercise.)
+  segments: () => [],
 };
```

**`packages/doc-model/src/entities/polyline.ts`** (changes only)

```diff
@@ -1,8 +1,8 @@
-import { bboxOfPoints, distancePointToSegment, type Vec2 } from "@cadweb/geometry";
+import { bboxOfPoints, distancePointToSegment, lerp, type Vec2 } from "@cadweb/geometry";
 import type { EntityKind } from "../registry";
 import type { Polyline } from "../schema";
 
-const segments = (e: Polyline): Array<[Vec2, Vec2]> => {
+const segmentsOf = (e: Polyline): Array<[Vec2, Vec2]> => {
   const out: Array<[Vec2, Vec2]> = [];
   for (let i = 0; i < e.pts.length - 1; i++) out.push([e.pts[i] as Vec2, e.pts[i + 1] as Vec2]);
   if (e.closed) out.push([e.pts[e.pts.length - 1] as Vec2, e.pts[0] as Vec2]);
@@ -12,6 +12,11 @@ const segments = (e: Polyline): Array<[Vec2, Vec2]> => {
 export const polylineKind: EntityKind<Polyline> = {
   type: "polyline",
   bounds: (e) => bboxOfPoints(e.pts),
-  hitTest: (e, p, tol) => segments(e).some(([a, b]) => distancePointToSegment(p, a, b) <= tol),
+  hitTest: (e, p, tol) => segmentsOf(e).some(([a, b]) => distancePointToSegment(p, a, b) <= tol),
   mapPoints: (e, f) => ({ pts: e.pts.map((pt) => f(pt)) }),
+  snapPoints: (e) => [
+    ...e.pts.map((point) => ({ point, kind: "endpoint" as const })),
+    ...segmentsOf(e).map(([a, b]) => ({ point: lerp(a, b, 0.5), kind: "midpoint" as const })),
+  ],
+  segments: segmentsOf,
 };
```

**`packages/doc-model/src/snap-points.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { defaultRegistry } from "./default-registry";
import type { Circle, Line, Polyline } from "./schema";

const line: Line = { id: "l", type: "line", layerId: "x", a: [0, 0], b: [10, 0] };
const circle: Circle = { id: "c", type: "circle", layerId: "x", c: [5, 5], r: 3 };
const triangle = (closed: boolean): Polyline => ({
  id: "p",
  type: "polyline",
  layerId: "x",
  closed,
  pts: [
    [0, 0],
    [10, 0],
    [10, 10],
  ],
});

describe("snapPoints", () => {
  it("line: two endpoints and a midpoint", () => {
    expect(defaultRegistry.snapPoints(line)).toEqual([
      { point: [0, 0], kind: "endpoint" },
      { point: [10, 0], kind: "endpoint" },
      { point: [5, 0], kind: "midpoint" },
    ]);
  });

  it("circle: just the centre", () => {
    expect(defaultRegistry.snapPoints(circle)).toEqual([{ point: [5, 5], kind: "center" }]);
  });

  it("polyline: every vertex, plus one midpoint per segment (closing segment included when closed)", () => {
    const kinds = (e: Polyline) => defaultRegistry.snapPoints(e).map((s) => s.kind);
    expect(kinds(triangle(false))).toEqual([
      "endpoint",
      "endpoint",
      "endpoint",
      "midpoint",
      "midpoint",
    ]);
    expect(kinds(triangle(true))).toEqual([
      "endpoint",
      "endpoint",
      "endpoint",
      "midpoint",
      "midpoint",
      "midpoint",
    ]);
  });
});

describe("segments", () => {
  it("line: one segment; circle: none; polyline: one per edge", () => {
    expect(defaultRegistry.segments(line)).toEqual([
      [
        [0, 0],
        [10, 0],
      ],
    ]);
    expect(defaultRegistry.segments(circle)).toEqual([]);
    expect(defaultRegistry.segments(triangle(false))).toHaveLength(2);
    expect(defaultRegistry.segments(triangle(true))).toHaveLength(3);
  });
});
```

```text
$ pnpm vitest run packages/doc-model
RUN  v5.1.0 ~/cadweb

 Test Files  4 passed (4)
      Tests  29 passed (29)
```

## 10.2 Types and providers

**`packages/editor/src/snap/types.ts`**

```ts
import type { Drawing, EntityRegistry, SnapPointKind } from "@cadweb/doc-model";
import type { Vec2 } from "@cadweb/geometry";
import type { SpatialIndex } from "../spatial/spatial-index";

export type SnapKind = SnapPointKind | "intersection" | "grid";

export type SnapCandidate = { readonly point: Vec2; readonly kind: SnapKind };
export type SnapResult = SnapCandidate & { readonly distance: number };

/** Everything a provider may look at. `tolerance` is in WORLD units (pixels * pixelSize). */
export type SnapContext = {
  readonly cursor: Vec2;
  readonly tolerance: number;
  readonly doc: Drawing;
  readonly index: SpatialIndex;
  readonly registry: EntityRegistry;
  readonly gridSize: number;
};

/**
 * STRATEGY pattern: each way of snapping is one small object with the same shape. The Snapper
 * does not know what an "endpoint" is; it just asks every enabled provider for candidates.
 * A new snap (perpendicular, tangent, quadrant...) is a new provider, with no edits elsewhere.
 */
export interface SnapProvider {
  readonly kind: SnapKind;
  /** Lower wins when several candidates are in range: endpoints beat midpoints beat the grid. */
  readonly priority: number;
  candidates(ctx: SnapContext): SnapCandidate[];
}
```

**`packages/editor/src/snap/providers.ts`**

```ts
import type { SnapPointKind } from "@cadweb/doc-model";
import { bboxExpand, distance, segmentIntersection, type Vec2 } from "@cadweb/geometry";
import type { SnapCandidate, SnapContext, SnapProvider } from "./types";

/** Ids of visible entities near the cursor (hidden layers are invisible, so they must not snap). */
const nearbyIds = (ctx: SnapContext): string[] => {
  const [x, y] = ctx.cursor;
  const window = bboxExpand({ minX: x, minY: y, maxX: x, maxY: y }, ctx.tolerance);
  return ctx.index.search(window).filter((id) => {
    const e = ctx.doc.entities[id];
    return e && ctx.doc.layers[e.layerId]?.visible;
  });
};

/** Builds a provider for "special points of kind K" (endpoint, midpoint, centre). */
const pointProvider = (kind: SnapPointKind, priority: number): SnapProvider => ({
  kind,
  priority,
  candidates(ctx) {
    const out: SnapCandidate[] = [];
    for (const id of nearbyIds(ctx)) {
      const entity = ctx.doc.entities[id];
      if (!entity) continue;
      for (const sp of ctx.registry.snapPoints(entity)) {
        if (sp.kind === kind && distance(sp.point, ctx.cursor) <= ctx.tolerance) {
          out.push({ point: sp.point, kind });
        }
      }
    }
    return out;
  },
});

export const endpointSnap = pointProvider("endpoint", 0);
export const midpointSnap = pointProvider("midpoint", 2);
export const centerSnap = pointProvider("center", 3);

/** Where two straight edges of nearby entities cross, if the crossing is within reach of the cursor. */
export const intersectionSnap: SnapProvider = {
  kind: "intersection",
  priority: 1,
  candidates(ctx) {
    const MAX_ENTITIES = 40; // pairs grow quadratically: cap the work in very dense areas
    const ids = nearbyIds(ctx).slice(0, MAX_ENTITIES);
    const segs = ids.flatMap((id) => {
      const e = ctx.doc.entities[id];
      return e ? ctx.registry.segments(e).map((s) => ({ id, s })) : [];
    });
    const out: SnapCandidate[] = [];
    for (let i = 0; i < segs.length; i++) {
      for (let j = i + 1; j < segs.length; j++) {
        const a = segs[i];
        const b = segs[j];
        if (!a || !b || a.id === b.id) continue; // a polyline's own corners are endpoints, not crossings
        const hit = segmentIntersection(a.s[0], a.s[1], b.s[0], b.s[1]);
        if (hit && distance(hit, ctx.cursor) <= ctx.tolerance)
          out.push({ point: hit, kind: "intersection" });
      }
    }
    return out;
  },
};

const roundToGrid = (v: number, size: number): number => Math.round(v / size) * size;

/** The nearest grid point. Always available (lowest priority), so object snaps win when in range. */
export const gridSnap: SnapProvider = {
  kind: "grid",
  priority: 9,
  candidates(ctx) {
    if (!(ctx.gridSize > 0)) return [];
    const p: Vec2 = [
      roundToGrid(ctx.cursor[0], ctx.gridSize),
      roundToGrid(ctx.cursor[1], ctx.gridSize),
    ];
    return [{ point: p, kind: "grid" }];
  },
};

export const defaultProviders: readonly SnapProvider[] = [
  endpointSnap,
  intersectionSnap,
  midpointSnap,
  centerSnap,
  gridSnap,
];
```

Notice `pointProvider`: endpoint, midpoint and centre are the _same algorithm_ with a different `kind`, so one factory builds all three (no copy-paste). Notice also `a.id === b.id` in the intersection provider: the corners of a single polyline are endpoints, not "crossings", and counting them would make every vertex show an intersection marker.

## 10.3 The snapper

**`packages/editor/src/snap/snapper.ts`**

```ts
import { distance } from "@cadweb/geometry";
import { defaultProviders } from "./providers";
import type { SnapContext, SnapKind, SnapProvider, SnapResult } from "./types";

/**
 * Collects candidates from every enabled provider and picks the winner: best priority first,
 * then nearest to the cursor, then (to stay deterministic on exact ties) lowest x, then lowest y.
 */
export class Snapper {
  readonly enabled: Set<SnapKind>;
  readonly #providers: readonly SnapProvider[];

  constructor(
    enabled: Iterable<SnapKind> = ["endpoint", "intersection", "midpoint", "center", "grid"],
    providers: readonly SnapProvider[] = defaultProviders,
  ) {
    this.enabled = new Set(enabled);
    this.#providers = providers;
  }

  toggle(kind: SnapKind, on = !this.enabled.has(kind)): void {
    if (on) this.enabled.add(kind);
    else this.enabled.delete(kind);
  }

  snap(ctx: SnapContext): SnapResult | null {
    let best: { priority: number; result: SnapResult } | null = null;
    for (const provider of this.#providers) {
      if (!this.enabled.has(provider.kind)) continue;
      for (const c of provider.candidates(ctx)) {
        const result: SnapResult = { ...c, distance: distance(c.point, ctx.cursor) };
        if (!best || beats(provider.priority, result, best.priority, best.result)) {
          best = { priority: provider.priority, result };
        }
      }
    }
    return best?.result ?? null;
  }
}

const beats = (pa: number, a: SnapResult, pb: number, b: SnapResult): boolean => {
  if (pa !== pb) return pa < pb;
  if (a.distance !== b.distance) return a.distance < b.distance;
  if (a.point[0] !== b.point[0]) return a.point[0] < b.point[0];
  return a.point[1] < b.point[1];
};
```

## 10.4 Tests

**`packages/editor/src/snap/snapper.test.ts`**

```ts
import { createDrawing, defaultRegistry, type Entity } from "@cadweb/doc-model";
import {
  createCircle,
  createLine,
  createRectangle,
  Engine,
  memorySink,
  sequentialIds,
} from "@cadweb/engine";
import { arbActions, freshEngine, runAction } from "@cadweb/engine/testkit";
import { distance, nearlyEqual, segmentIntersection, type Vec2 } from "@cadweb/geometry";
import { arbVec2 } from "@cadweb/testing";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { SpatialIndex } from "../spatial/spatial-index";
import { Snapper } from "./snapper";
import type { SnapContext, SnapKind } from "./types";

const setup = () => {
  const engine = new Engine({
    drawing: createDrawing("d"),
    ids: sequentialIds(),
    sink: memorySink(),
  });
  const index = new SpatialIndex();
  index.rebuild(engine.doc);
  engine.subscribe(({ record, doc }) => index.applyCommit(record, doc));
  const ctx = (cursor: Vec2, tolerance = 1, gridSize = 10): SnapContext => ({
    cursor,
    tolerance,
    doc: engine.doc,
    index,
    registry: defaultRegistry,
    gridSize,
  });
  return { engine, index, ctx };
};
const only = (...kinds: SnapKind[]) => new Snapper(kinds);

describe("Snapper: examples", () => {
  it("snaps to an endpoint within tolerance, and not outside it", () => {
    const { engine, ctx } = setup();
    engine.execute(createLine({ a: [0, 0], b: [100, 0] }));
    expect(only("endpoint").snap(ctx([0.5, 0.5]))).toMatchObject({
      point: [0, 0],
      kind: "endpoint",
    });
    expect(only("endpoint").snap(ctx([5, 5]))).toBeNull();
  });

  it("snaps to midpoints and circle centres", () => {
    const { engine, ctx } = setup();
    engine.execute(createLine({ a: [0, 0], b: [100, 0] }));
    engine.execute(createCircle({ c: [50, 50], r: 10 }));
    expect(only("midpoint").snap(ctx([50.2, 0.2]))).toMatchObject({
      point: [50, 0],
      kind: "midpoint",
    });
    expect(only("center").snap(ctx([49.8, 50.1]))).toMatchObject({
      point: [50, 50],
      kind: "center",
    });
  });

  it("snaps to where two lines cross", () => {
    const { engine, ctx } = setup();
    engine.execute(createLine({ a: [0, 0], b: [10, 10] }));
    engine.execute(createLine({ a: [0, 10], b: [10, 0] }));
    const r = only("intersection").snap(ctx([5.3, 4.8]));
    expect(r?.kind).toBe("intersection");
    expect(nearlyEqual(r?.point as Vec2, [5, 5])).toBe(true);
  });

  it("does not report a polyline's own corners as intersections", () => {
    const { engine, ctx } = setup();
    engine.execute(createRectangle({ origin: [0, 0], width: 10, height: 10 }));
    expect(only("intersection").snap(ctx([0.1, 0.1]))).toBeNull();
  });

  it("snaps to the grid, always, even far from any entity", () => {
    const { ctx } = setup();
    expect(only("grid").snap(ctx([13, 27], 1, 10))).toMatchObject({
      point: [10, 30],
      kind: "grid",
    });
  });

  it("prefers an endpoint over the grid when both are in range", () => {
    const { engine, ctx } = setup();
    engine.execute(createLine({ a: [3, 3], b: [100, 3] }));
    expect(new Snapper().snap(ctx([3.4, 3.4], 1, 10))).toMatchObject({
      point: [3, 3],
      kind: "endpoint",
    });
  });

  it("falls back to the grid when no object is in range", () => {
    const { engine, ctx } = setup();
    engine.execute(createLine({ a: [3, 3], b: [100, 3] }));
    expect(new Snapper().snap(ctx([48, 52], 1, 10))).toMatchObject({
      point: [50, 50],
      kind: "grid",
    });
  });

  it("returns nothing when no snap kinds are enabled", () => {
    const { engine, ctx } = setup();
    engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    expect(only().snap(ctx([0, 0]))).toBeNull();
  });

  it("can be toggled at runtime", () => {
    const { engine, ctx } = setup();
    engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    const s = only("endpoint");
    s.toggle("endpoint", false);
    expect(s.snap(ctx([0, 0]))).toBeNull();
    s.toggle("endpoint");
    expect(s.snap(ctx([0, 0]))?.kind).toBe("endpoint");
  });

  it("ignores entities on hidden layers", () => {
    const doc = createDrawing("d");
    doc.layers.hidden = { id: "hidden", name: "h", color: "#fff", visible: false, locked: false };
    doc.layerOrder.push("hidden");
    const engine = new Engine({ drawing: doc, ids: sequentialIds(), sink: memorySink() });
    const index = new SpatialIndex();
    index.rebuild(engine.doc);
    engine.subscribe(({ record, doc: d }) => index.applyCommit(record, d));
    engine.execute(createLine({ a: [0, 0], b: [10, 0], layerId: "hidden" }));
    const ctx: SnapContext = {
      cursor: [0, 0],
      tolerance: 1,
      doc: engine.doc,
      index,
      registry: defaultRegistry,
      gridSize: 0,
    };
    expect(only("endpoint").snap(ctx)).toBeNull();
  });
});

describe("Snapper: properties", () => {
  const session = (actions: Parameters<typeof runAction>[1][]) => {
    const { engine } = freshEngine();
    const index = new SpatialIndex();
    index.rebuild(engine.doc);
    engine.subscribe(({ record, doc }) => index.applyCommit(record, doc));
    for (const a of actions) runAction(engine, a);
    const ctx = (cursor: Vec2, tolerance: number): SnapContext => ({
      cursor,
      tolerance,
      doc: engine.doc,
      index,
      registry: defaultRegistry,
      gridSize: 0,
    });
    return { engine, ctx };
  };

  it("endpoint snapping equals a brute-force nearest-endpoint search", () => {
    fc.assert(
      fc.property(
        arbActions,
        fc.nat(),
        fc.double({ min: -2, max: 2, noNaN: true }),
        fc.double({ min: -2, max: 2, noNaN: true }),
        (actions, pick, ox, oy) => {
          const { engine, ctx } = session(actions);
          const entities = Object.values(engine.doc.entities) as Entity[];
          fc.pre(entities.length > 0);
          // Put the cursor near a real vertex so snaps actually happen.
          const anchor = defaultRegistry
            .snapPoints(entities[pick % entities.length] as Entity)
            .find((s) => s.kind === "endpoint");
          fc.pre(anchor !== undefined);
          const cursor: Vec2 = [
            (anchor as { point: Vec2 }).point[0] + ox,
            (anchor as { point: Vec2 }).point[1] + oy,
          ];
          const tol = 1;

          const brute = entities
            .flatMap((e) => defaultRegistry.snapPoints(e))
            .filter((s) => s.kind === "endpoint" && distance(s.point, cursor) <= tol)
            .map((s) => distance(s.point, cursor));
          const got = only("endpoint").snap(ctx(cursor, tol));
          if (brute.length === 0) expect(got).toBeNull();
          else expect(got?.distance).toBeCloseTo(Math.min(...brute), 9);
        },
      ),
    );
  });

  it("an object snap is never farther from the cursor than the tolerance", () => {
    fc.assert(
      fc.property(
        arbActions,
        arbVec2,
        fc.double({ min: 0.1, max: 50, noNaN: true }),
        (actions, cursor, tol) => {
          const { ctx } = session(actions);
          const r = only("endpoint", "midpoint", "center", "intersection").snap(ctx(cursor, tol));
          if (r) expect(r.distance).toBeLessThanOrEqual(tol + 1e-9);
        },
      ),
    );
  });

  it("two crossing lines always snap at their crossing", () => {
    fc.assert(
      fc.property(arbVec2, arbVec2, arbVec2, arbVec2, (a1, a2, b1, b2) => {
        const x = segmentIntersection(a1, a2, b1, b2);
        fc.pre(x !== null);
        const { engine, ctx } = setup();
        engine.execute(createLine({ a: a1, b: a2 }));
        engine.execute(createLine({ a: b1, b: b2 }));
        const cursor: Vec2 = [(x as Vec2)[0] + 0.01, (x as Vec2)[1] - 0.01];
        const r = only("intersection").snap(ctx(cursor, 1));
        expect(r).not.toBeNull();
        expect(nearlyEqual(r?.point as Vec2, x as Vec2, 1e-6)).toBe(true);
      }),
    );
  });

  it("grid snapping is idempotent and always within half a cell", () => {
    fc.assert(
      fc.property(arbVec2, fc.double({ min: 0.5, max: 100, noNaN: true }), (cursor, size) => {
        const { ctx } = setup();
        const once = only("grid").snap(ctx(cursor, 1, size));
        expect(once).not.toBeNull();
        const p = (once as { point: Vec2 }).point;
        const again = only("grid").snap(ctx(p, 1, size));
        expect(nearlyEqual((again as { point: Vec2 }).point, p, 1e-6 * Math.max(1, size))).toBe(
          true,
        );
        expect(Math.abs(p[0] - cursor[0])).toBeLessThanOrEqual(size / 2 + 1e-6);
        expect(Math.abs(p[1] - cursor[1])).toBeLessThanOrEqual(size / 2 + 1e-6);
      }),
    );
  });
});
```

The examples cover each kind (endpoint, midpoint, centre, crossing, grid), the priority rule (an endpoint beats the grid, the grid is the fallback), hidden layers (invisible entities never snap), runtime toggling, and the polyline-corner case. The **property tests** say things that must hold for any drawing:

1. endpoint snapping equals a **brute-force nearest-endpoint search**;
2. an object snap is **never farther** from the cursor than the tolerance;
3. two crossing lines **always** snap at their crossing;
4. grid snapping is **idempotent** (snapping a snapped point changes nothing) and always within half a cell.

```text
$ pnpm vitest run packages/editor/src/snap
RUN  v5.1.0 ~/cadweb

 Test Files  1 passed (1)
      Tests  14 passed (14)
```

## 10.5 Break it on purpose

Reverse the priority rule (grid would beat endpoints):

**Sabotage:** in `packages/editor/src/snap/snapper.ts`, change

```ts
if (pa !== pb) return pa < pb;
```

to

```ts
if (pa !== pb) return pa > pb;
```

Run `pnpm vitest run packages/editor/src/snap`:

```text
  × prefers an endpoint over the grid when both are in range
Tests  1 failed | 13 passed (14)
```

Restore the line and the tests are green again.

Prefer the _farther_ candidate among equals:

**Sabotage:** in `packages/editor/src/snap/snapper.ts`, change

```ts
if (a.distance !== b.distance) return a.distance < b.distance;
```

to

```ts
if (a.distance !== b.distance) return a.distance > b.distance;
```

Run `pnpm vitest run packages/editor/src/snap`:

```text
  × endpoint snapping equals a brute-force nearest-endpoint search
Tests  1 failed | 13 passed (14)
```

Restore the line and the tests are green again.

## 10.6 Checkpoint

```text
$ pnpm test && pnpm typecheck && pnpm lint
$ git add -A && git commit -m "feat(editor): snapping providers and snapper; registry snapPoints and segments"
```

**In the repo:** `pnpm check` green, **288 tests**.

**What you have:** precise, deterministic snapping that is extensible by adding one object. **Next:** the tools. A tool turns clicks into commands.

[← Step 9](09-spatial-index-and-selection.md) · [Step 11: tools as state machines →](11-tools.md)
