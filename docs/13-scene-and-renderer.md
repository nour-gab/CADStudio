# Step 13: From editor state to pixels: scene, diff and the renderer port (`@cadweb/renderer`)

**Goal:** decide _what_ is on screen for one frame (as plain data), detect _what changed_ between frames, and put a **renderer port** between the editor and any graphics technology. We implement the port twice in spirit: an SVG renderer now (testable in plain Node), and a GPU renderer (PixiJS) later behind the exact same interface.

> **Roadmap note (M2).** The GPU renderer moves up to M2: architecture and civil drawings reach 100k+ entities. It renders relative to a local origin so survey coordinates do not jitter on 32-bit GPUs ([ADR 0006](adr/0006-webgl-renderer.md)). The SVG renderer you build here stays for tests and export.

> **In this repo (after [Step 5½](05b-hardening.md#api-changes-for-steps-6-and-later)).** This step's code was written for the original engine API. Adapt it with the API changes table: tests use `createTestEngine`, app code passes real ids and a clock. Camera: `createCamera()` needs a size (`createCamera(800, 600)`), see [Step 8 API notes](08-camera-and-viewport.md#api-notes-for-later-steps). Draw order: skip adding `inDrawOrder` to the index; `search` already returns draw order and `inDrawOrder` comes from `@cadweb/doc-model` ([ADR 0011](adr/0011-draw-order.md)). Snap markers: add a `quadrant` case (a diamond), see [Step 10 API notes](10-snapping.md#api-notes-for-later-steps). Editor: pass an engine, `new Editor({ engine: createTestEngine(), gridSize: 0 })`, see [Step 12 API notes](12-editor-facade.md#api-notes-for-later-steps). Commands in the tests: `createRectangle({ a: [-10, -10], b: [-5, -5] })` and `moveEntities({ ids, from: [0, 0], to: [9999, 0] })`, see [Step 11 API notes](11-tools.md#api-notes-for-later-steps).

> **In this repo: the plan.** The design stays: the Scene is plain data, `diffScene` uses `===`, a `Renderer` port, an SVG adapter, an adaptive grid, escaping. Two measurements on the tutorial's code changed the details. **(1)** A mouse move over 100k visible entities costs **81.7 ms** (build + diff), five frame budgets, even though nothing but the cursor moved. **(2)** Unclipped screen coordinates of a 50 m wall at 1000 px/mm are 2.5e7: browsers rasterize in float32, so the line jitters by up to **1 px** while panning. The section "How this step was built in the repo" below lists what changed and what it measured.

```mermaid
flowchart LR
  subgraph S["scene (WHAT): plain data, world units"]
    E["entities layer<br/>reused while doc, selection,<br/>camera are the same objects"]
    O["overlay<br/>ghosts, box, snap<br/>(every mouse move)"]
  end
  E & O --> SC["screen helpers (shared by adapters)<br/>primitives → screen paths,<br/>clipped to the viewport"]
  SC --> SVG["SVG adapter<br/>entity markup cached<br/>per (entities, camera)"]
  SC -.M2.-> GL["WebGL adapter<br/>(ADR 0006)"]
```

## How this step was built in the repo

Code: [`scene.ts`](../packages/renderer/src/scene.ts), [`screen.ts`](../packages/renderer/src/screen.ts), [`diff.ts`](../packages/renderer/src/diff.ts), [`grid.ts`](../packages/renderer/src/grid.ts), [`svg-renderer.ts`](../packages/renderer/src/svg/svg-renderer.ts), `clipSegmentToBox` in [`segment.ts`](../packages/geometry/src/segment.ts). Decision: [ADR 0014](adr/0014-scene-identity-and-screen-clipping.md).

| # | Tutorial | Repo | Why it matters |
|---|---|---|---|
| 1 | every frame rebuilds every `SceneEntity` | **`SceneBuilder`**: the same `entities` array while drawing, selection and camera are the same objects; the same `SceneEntity` while it looks the same; `diffScene` and `SvgRenderer` skip with `===` | a mouse move at 100k entities: **78 ms → 0.001 ms**; SVG mouse-move frame **143 ms → 3.6 ms** |
| 2 | the SVG adapter `switch`es on `entity.type` | the scene carries the registry's **primitives**; adapters draw primitives | CLAUDE.md's registry rule; M2's arc is one case in `screen.ts`, not one per adapter |
| 3 | screen coordinates as computed (2.5e7 px for a long wall zoomed in) | **clipped to the screen** (+8 px) in shared `screen.ts`; circles over 4096 px become their **visible arc** (≤ 0.1 px off) | browsers and GPUs rasterize in float32: **1 px** jitter measured; architecture and civil drawings live at these scales |
| 4 | colours escaped | colours **normalized** to `#rrggbb` (layer colour, then white, as fallbacks); still escaped | the SVG and WebGL adapters get the same, parseable colour; no user string reaches markup |
| 5 | grid spacing: a loop of up to 50 steps; lines by `x += spacing` | **closed form** (`log10`); lines at **integer index × spacing**; every 10th line **major** | O(1) at any zoom, no drift, bounded line count; students read the scale from major lines |
| 6 | snap markers: `switch` with a `default` plus | `Record<SnapKind, …>`, **quadrant diamond** included | a new snap kind is a compile error, not a silent plus |
| 7 | `polyline`, `polygon`, `circle` elements | **one `<path>` per entity** (a circle is two half arcs) | "one element per drawn entity" is one regex in a test; clipped pieces of one entity stay one element |

### 1 · A frame is mostly the same as the last one

```mermaid
flowchart TB
  F["frame: SceneBuilder.build(sceneInput(editor, camera))"] --> Q{"doc, selection,<br/>camera, registry<br/>=== last frame?"}
  Q -->|"yes (mouse move)"| SAME["same entities array<br/>diff: O(1), nothing to do<br/>SVG: entity markup reused"]
  Q -->|"no (edit, click, pan)"| CULL["index.search(visible + 4 px)<br/>skip hidden layers"]
  CULL --> EACH{"for each entity:<br/>made before for this object,<br/>same colour and highlight?"}
  EACH -->|yes| REUSE["reuse the SceneEntity object"]
  EACH -->|no| NEW["new SceneEntity<br/>(primitives reused if same entity)"]
  F --> OV["overlay: ghosts (cached per preview),<br/>box, snap, grid spacing"]
```

Measured at 100k lines, all on screen (one machine; the ratios are what matter):

```mermaid
xychart-beta
  title "ms per frame at 100k visible entities (tutorial, repo)"
  x-axis ["mouse move: tutorial", "mouse move: repo", "pan: tutorial", "pan: repo", "SVG mouse move: tutorial", "SVG mouse move: repo"]
  y-axis "ms" 0 --> 160
  bar [78, 0.001, 76, 69, 143, 3.6]
```

Panning with everything on screen still costs about 69 ms, mostly the index's sorted search. That is the WebGL spike's problem in M2 (level of detail, a camera-only fast path), measured against [ADR 0006](adr/0006-webgl-renderer.md)'s 60 fps target. The cache does **not** make the scene depend on history: a builder returns exactly what a fresh `buildScene` returns, for any sequence of frames (property-tested). Agent observations rendered from a scene are therefore reproducible.

### 2 · What reaches the rasterizer

```mermaid
flowchart LR
  P["primitives (world, float64)<br/>segment a→b · circle c, r"] --> W["worldToScreen<br/>(float64)"]
  W --> S{"segment?"}
  S -->|yes| C["clipSegmentToBox<br/>(screen + 8 px)<br/>inside ends returned as the same numbers"]
  C --> J["join pieces whose start === previous end<br/>closed when the run ends where it began"]
  S -->|"circle, r ≤ 4096 px"| N["native circle"]
  S -->|"circle, r > 4096 px"| A["visible arc only<br/>α = 2·asin(√((D² − (d − r)²) / 4rd))<br/>chords with sagitta ≤ 0.1 px"]
  A --> C
  J & N --> OUT["screen shapes: small numbers,<br/>exact in float32"]
```

The arc formula is the cancellation-free form of the law of cosines. The textbook form `(r² + d² − D²) / 2rd` loses every digit when r and d are 1e12 and D is 1e3; a sabotage that uses it fails the arc property. `clipSegmentToBox` lives in `@cadweb/geometry`, and `segmentIntersectsBox` (crossing selection, Step 9) is now `clipSegmentToBox(...) !== null`. What you can select with a box and what is drawn come from the same arithmetic.

### 3 · What testing found

| Finding | Fix |
|---|---|
| A per-frame `Map` by id, used to find reusable objects, made **panning 19% slower** than the tutorial (93 vs 78 ms) | one persistent `WeakMap<Entity, SceneEntity>`: pan is now 69 ms, faster than the tutorial while doing more |
| The grid property **seemed to hang** on some seeds: it generated cameras beyond Step 8's precision limit (zoom 1e3 at x = 1e9), lines landed 1e-4 px off screen, and shrinking took minutes | the property uses `clampZoom`, so only cameras the app can have |
| The "nudge into the window" lines after `log10` never fired in a useful way: where `log10` rounds, the answer is on the window's edge within 1e-15 either way | removed; the property checks the window with a 1e-12 margin |
| `10 * 10 ** -6` is `0.000009999999999999999` | small spacings are divided (`10 / 10 ** 6`), pinned by an example |
| 6 of 24 sabotages survived the first run (ghost cache, camera fast path, major lines, grid cache, spacing form) | 5 sharper tests; the sixth sabotage targeted the removed nudge |

### 4 · Break it on purpose

24 sabotages, each run against the renderer and geometry tests:

```mermaid
xychart-beta
  title "Sabotages caught (24 in total)"
  x-axis ["scene + cache", "diff", "grid", "screen + clip", "SVG"]
  y-axis "caught" 0 --> 8
  bar [7, 2, 4, 8, 3]
```

| Area | Sabotages (all caught) |
|---|---|
| scene + cache | hidden layers drawn; list reused across camera / selection changes; `SceneEntity` reused after a highlight / colour change; colours not normalized; ghosts reused across previews |
| diff | blind to colour (the tutorial's own); fast path forgets the camera |
| grid | rounds the wrong way; spacing by multiplication only; major every 5th; lines accumulate |
| screen + clip | no clipping; huge circles native; cancelling arc formula; chords too long; segments never joined; closed outlines left open; clip not clamped; inside ends recomputed |
| SVG | no escaping; markup reused across cameras; grid reused across spacings |

Tests: `@cadweb/renderer` **56** (the tutorial's 34 plus clipping, arcs, cache and grid properties), `@cadweb/geometry` 58 → 62. Ten repeated runs with fresh seeds: all green.

### API notes for later steps

- **Frame loop (Step 14).** Keep **one** `SceneBuilder` in the session and call `builder.build(sceneInput(editor, viewport.camera))` each frame. `buildScene(...)` still works, but rebuilds everything. `sceneInput` fills `doc`, `registry`, `index`, `selection`, `preview`, `snap`, `camera`, `gridSize` from the editor.
- **SVG.** Use `new SvgRenderer()` and read `renderer.last` after `renderer.render(scene)`; its output is byte-for-byte `renderSvg(scene)`, but a mouse move only re-renders the overlay. Every entity is one `<path>`.
- **Scene shape.** `SceneEntity` has `primitives`; `Scene.ghosts` is a list of primitive lists, not entities. `COLORS` adds `fallback`, `crossing` and `gridMajor`.
- **Adapters (M2 WebGL, PDF export).** Draw `toScreen(camera, primitives)` from `screen.ts` and `gridLines(camera, spacing)` from `grid.ts`; never switch on `entity.type`.

## The ideas

**Separate WHAT from HOW.** A screen has two questions with very different answers. _What_ should be visible? (these entities, this selection, that snap marker, grid lines this far apart.) _How_ is that drawn? (WebGL, SVG, canvas, PDF.) If one function answers both, you can only test it by looking at a screen. So we split them:

```text
Editor state + Camera  --buildScene-->  Scene (plain data)  --Renderer.render-->  pixels
                                           |
                                    testable in Node
```

A `Scene` is just objects and numbers. "What would be on screen?" becomes a normal test.

**The port.** `Renderer` is a two-method interface (`render(scene)`, `dispose()`). The editor and the web app depend on the _interface_; the SVG renderer or a Pixi renderer plugs in. This is the same ports-and-adapters idea as the engine's `LogSink` from Step 5, now on the output side of the UI.

**Culling.** With 50,000 entities, drawing all of them every frame is waste: the camera sees a few hundred. `buildScene` asks the spatial index from Step 9 for only the entities that overlap the **visible bounds** (padded by 4 pixels so something touching the edge is never clipped). Zoom in and the work shrinks.

**Draw order is stable.** Entities must be painted bottom-to-top in a stable order (otherwise things flicker when you move the mouse). The index remembers creation order; we add a small `inDrawOrder` method to sort any set of ids by it.

**The diff.** A GPU renderer keeps long-lived display objects. Rebuilding all of them on every mouse move would be slow, so `diffScene(prev, next)` says which entities were **added**, **updated** or **removed**, and whether the camera changed. The trick that makes this cheap: the document is immutable with structural sharing (Step 4), so an entity that did not change is literally the _same object_. Comparing 50,000 entities is 50,000 pointer comparisons (`===`), not 50,000 deep comparisons.

**An adaptive grid.** If grid lines are 10 units apart and you zoom out, they pack closer than a pixel and become a grey smear. `gridSpacing` multiplies or divides the spacing by 10 until neighbouring lines are between 12 and 120 pixels apart on screen. Zoom out: 10, 100, 1000. Zoom in: 1, 0.1.

**Escape user data.** An entity's `style.color` is any string a user (or an agent) supplies. Pasted raw into SVG markup, `red" onload="steal()` would escape the attribute. The SVG renderer escapes every such string. This is the kind of bug that only exists once a UI exists, so we write the test now.

## 13.1 Two small changes to Part 1 and Part 2 code

The renderer is a new layer, so the architecture test (Step 6) needs to know its allowed imports. Add one line to the table:

```diff
   view: ["geometry"],
   editor: ["engine", "ops", "doc-model", "geometry"],
+  renderer: ["editor", "doc-model", "geometry", "view"],
```

The renderer may import the editor and the view; it may **not** import `engine` or `ops`: it reads state, it never changes it. (The `@cadweb/engine` import in its tests is a dev-only convenience, and the scan skips test files.)

And the spatial index gets `inDrawOrder`:

**`packages/editor/src/spatial/spatial-index.ts`** (changes only)

```diff
@@ -91,6 +91,11 @@ export class SpatialIndex {
       .sort((a, b) => this.#zOf(a) - this.#zOf(b));
   }
 
+  /** Sort ids bottom-to-top (the order to draw them in). */
+  inDrawOrder(ids: readonly string[]): string[] {
+    return [...ids].sort((a, b) => this.#zOf(a) - this.#zOf(b));
+  }
+
   /** The topmost clickable entity at `p`, or null. */
   hit(doc: Drawing, p: Vec2, tol: number): string | null {
     return this.hitAll(doc, p, tol).at(-1) ?? null;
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

## 13.2 The package

```text
$ mkdir -p packages/renderer/src/svg
```

> **In this repo.** `packages/renderer/package.json` already exists, with the same fields plus the `test` and `typecheck` scripts Turbo needs. Don't replace it. The dependencies below are already installed too.

**`packages/renderer/package.json`**

```json
{
  "name": "@cadweb/renderer",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "exports": { ".": "./src/index.ts" },
  "dependencies": {
    "@cadweb/doc-model": "workspace:*",
    "@cadweb/editor": "workspace:*",
    "@cadweb/geometry": "workspace:*",
    "@cadweb/view": "workspace:*"
  },
  "devDependencies": {
    "@cadweb/engine": "workspace:*",
    "@cadweb/testing": "workspace:*",
    "fast-check": "^4.10.2"
  }
}
```

(Copy `tsconfig.json` from another package, then `pnpm install` to link the workspace.)

## 13.3 The grid

**`packages/renderer/src/grid.ts`**

```ts
import type { Camera } from "@cadweb/view";

const MIN_PX = 12; // grid lines closer than this on screen turn into a grey smear
const MAX_PX = 120;

/**
 * Pick a grid spacing that looks right at this zoom. Start from the user's grid size and multiply
 * or divide by 10 until neighbouring lines are between MIN_PX and MAX_PX apart on screen.
 * Zoom out and the grid coarsens (10, 100, 1000...); zoom in and it refines. Never a smear.
 */
export const gridSpacing = (camera: Camera, base: number): number => {
  let s = base;
  for (let i = 0; i < 50 && s * camera.zoom < MIN_PX; i++) s *= 10;
  for (let i = 0; i < 50 && s * camera.zoom > MAX_PX; i++) s /= 10;
  return s;
};
```

**`packages/renderer/src/grid.test.ts`**

```ts
import { createCamera } from "@cadweb/view";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { gridSpacing } from "./grid";

describe("gridSpacing", () => {
  it("keeps the user's grid size when its lines are comfortably apart", () => {
    expect(gridSpacing({ ...createCamera(), zoom: 2 }, 10)).toBe(10); // 20 px apart
  });
  it("coarsens when zoomed out so lines never smear together", () => {
    // 10 units at zoom 0.1 is 1 px apart. x10 = 10 px (still < 12). x10 again = 100 px: fine.
    expect(gridSpacing({ ...createCamera(), zoom: 0.1 }, 10)).toBe(1000);
  });
  it("refines when zoomed in", () => {
    expect(gridSpacing({ ...createCamera(), zoom: 50 }, 10)).toBe(1); // 500 px -> 50 px
  });

  it("always lands between 12 and 120 pixels, in steps of powers of ten", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1e-4, max: 1e4, noNaN: true }),
        fc.constantFrom(0.5, 1, 10, 25),
        (zoom, base) => {
          const s = gridSpacing({ ...createCamera(), zoom }, base);
          expect(s * zoom).toBeGreaterThanOrEqual(12 - 1e-9);
          expect(s * zoom).toBeLessThanOrEqual(120 + 1e-9);
          const steps = Math.log10(s / base);
          expect(Math.abs(steps - Math.round(steps))).toBeLessThan(1e-9);
        },
      ),
    );
  });
});
```

## 13.4 The scene

**`packages/renderer/src/scene.ts`**

```ts
import type { Drawing, Entity } from "@cadweb/doc-model";
import type { Preview, SnapKind, SnapResult, SpatialIndex } from "@cadweb/editor";
import { type BBox, bboxExpand, type Vec2 } from "@cadweb/geometry";
import { type Camera, pixelSize, visibleBounds } from "@cadweb/view";
import { gridSpacing } from "./grid";

export const COLORS = {
  background: "#14161a",
  selected: "#4da3ff",
  ghost: "#ffd24a",
  grid: "#2a2e35",
} as const;

/** One entity as the renderer should draw it: the entity plus the decisions already made for it. */
export type SceneEntity = {
  /** Stable identity, used to diff frames. */
  readonly key: string;
  readonly entity: Entity;
  readonly color: string;
  readonly selected: boolean;
};

/**
 * Everything a renderer needs for ONE frame, as plain data. The renderer decides HOW to draw
 * (WebGL, SVG, canvas, a test double); the scene decides WHAT is drawn. Because the scene is
 * data, we can test "what would be on screen" without a screen.
 */
export type Scene = {
  readonly camera: Camera;
  readonly background: string;
  /** Real entities, culled to the visible area, bottom-to-top. */
  readonly entities: readonly SceneEntity[];
  /** Temporary previews from the active tool. Redrawn every frame; never diffed. */
  readonly ghosts: readonly Entity[];
  readonly box: Preview["box"] | undefined;
  readonly snap: { readonly point: Vec2; readonly kind: SnapKind } | undefined;
  /** World spacing of grid lines, or null when the grid is off. */
  readonly gridSpacing: number | null;
};

export type SceneInput = {
  doc: Drawing;
  index: SpatialIndex;
  selection: readonly string[];
  preview: Preview;
  snap: SnapResult | null;
  camera: Camera;
  /** Base grid size in drawing units; 0 hides the grid. */
  gridSize: number;
};

/** Pad the viewport by a few pixels so entities touching the edge are never clipped away. */
const CULL_MARGIN_PX = 4;

export const buildScene = (input: SceneInput): Scene => {
  const { doc, index, selection, camera } = input;
  const window: BBox = bboxExpand(visibleBounds(camera), CULL_MARGIN_PX * pixelSize(camera));
  const selected = new Set(selection);

  const entities: SceneEntity[] = [];
  for (const id of index.inDrawOrder(index.search(window))) {
    const entity = doc.entities[id];
    const layer = entity && doc.layers[entity.layerId];
    if (!entity || !layer?.visible) continue; // hidden layers are not drawn
    entities.push({
      key: id,
      entity,
      color: entity.style?.color ?? layer.color,
      selected: selected.has(id),
    });
  }

  return {
    camera,
    background: COLORS.background,
    entities,
    ghosts: input.preview.ghosts,
    box: input.preview.box,
    snap: input.snap ? { point: input.snap.point, kind: input.snap.kind } : undefined,
    gridSpacing: input.gridSize > 0 ? gridSpacing(camera, input.gridSize) : null,
  };
};
```

Notice what `buildScene` does _not_ do: it never calls the engine, never draws, never touches the DOM. It reads the document, the index, the selection, the tool's preview, the snap result and the camera, and returns data. Two details worth reading twice: hidden layers are skipped here (so no renderer ever has to remember), and the colour is the entity's own style colour if it has one, otherwise its layer's.

**`packages/renderer/src/scene.test.ts`**

```ts
import { createDrawing, defaultRegistry } from "@cadweb/doc-model";
import { Editor, SpatialIndex } from "@cadweb/editor";
import {
  createCircle,
  createLine,
  Engine,
  memorySink,
  moveEntities,
  sequentialIds,
} from "@cadweb/engine";
import { arbActions, freshEngine, runAction } from "@cadweb/engine/testkit";
import { bboxExpand, bboxesIntersect, type Vec2 } from "@cadweb/geometry";
import { type Camera, createCamera, pixelSize, visibleBounds } from "@cadweb/view";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { buildScene, COLORS, type SceneInput } from "./scene";

const make = () => {
  const editor = new Editor({
    engine: new Engine({ ids: sequentialIds(), sink: memorySink() }),
    gridSize: 0,
  });
  const input = (
    over: Partial<SceneInput> = {},
    camera: Camera = createCamera(200, 100),
  ): SceneInput => ({
    doc: editor.engine.doc,
    index: editor.index,
    selection: editor.selection.ids,
    preview: editor.preview,
    snap: editor.snap,
    camera,
    gridSize: 0,
    ...over,
  });
  return { editor, input };
};

describe("buildScene: examples", () => {
  it("includes visible entities in creation order, with their layer colour", () => {
    const { editor, input } = make();
    editor.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    editor.engine.execute(createCircle({ c: [0, 0], r: 5 }));
    const scene = buildScene(input());
    expect(scene.entities.map((e) => e.entity.type)).toEqual(["line", "circle"]);
    expect(scene.entities[0]?.color).toBe("#ffffff"); // the default layer colour
    expect(scene.background).toBe(COLORS.background);
  });

  it("culls entities outside the camera's view", () => {
    const { editor, input } = make();
    editor.engine.execute(createLine({ a: [0, 0], b: [10, 0] })); // on screen
    editor.engine.execute(createLine({ a: [5000, 5000], b: [5010, 5000] })); // far away
    expect(buildScene(input()).entities).toHaveLength(1);
  });

  it("an entity's own colour beats its layer's", () => {
    const { editor, input } = make();
    editor.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    const id = Object.keys(editor.engine.doc.entities)[0] as string;
    editor.engine.execute({
      name: "test.colour",
      args: {},
      build: () => [{ t: "entity.patch", id, set: { style: { color: "#ff0000" } } }],
    });
    expect(buildScene(input()).entities[0]?.color).toBe("#ff0000");
  });

  it("marks selected entities", () => {
    const { editor, input } = make();
    editor.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    editor.engine.execute(createLine({ a: [0, 5], b: [10, 5] }));
    const [a, b] = Object.keys(editor.engine.doc.entities) as [string, string];
    editor.selection.set([b]);
    const scene = buildScene(input());
    expect(scene.entities.map((e) => [e.key, e.selected])).toEqual([
      [a, false],
      [b, true],
    ]);
  });

  it("does not draw entities on hidden layers", () => {
    const doc = createDrawing("d");
    doc.layers.hidden = { id: "hidden", name: "h", color: "#fff", visible: false, locked: false };
    doc.layerOrder.push("hidden");
    const editor = new Editor({
      engine: new Engine({ drawing: doc, ids: sequentialIds() }),
      gridSize: 0,
    });
    editor.engine.execute(createLine({ a: [0, 0], b: [10, 0], layerId: "hidden" }));
    const scene = buildScene({
      doc: editor.engine.doc,
      index: editor.index,
      selection: [],
      preview: editor.preview,
      snap: null,
      camera: createCamera(200, 100),
      gridSize: 0,
    });
    expect(scene.entities).toHaveLength(0);
  });

  it("carries the tool's previews and snap marker through, and the grid only when asked", () => {
    const { editor, input } = make();
    editor.gridSize = 10;
    editor.setTool("line");
    editor.pointer({ type: "down", world: [0, 0], pixelSize: 1 });
    editor.pointer({ type: "move", world: [31, 29], pixelSize: 1 });
    const zoomedIn = { ...createCamera(200, 100), zoom: 2 }; // 10 units = 20 px: comfortable
    const scene = buildScene(input({ gridSize: 10 }, zoomedIn));
    expect(scene.ghosts).toHaveLength(1);
    expect(scene.snap).toEqual({ point: [30, 30], kind: "grid" });
    expect(scene.gridSpacing).toBe(10);
    expect(buildScene(input({ gridSize: 0 }, zoomedIn)).gridSpacing).toBeNull();
  });
});

const arbCamera: fc.Arbitrary<Camera> = fc.record({
  cx: fc.double({ min: -5000, max: 5000, noNaN: true }),
  cy: fc.double({ min: -5000, max: 5000, noNaN: true }),
  zoom: fc.double({ min: 0.01, max: 20, noNaN: true }),
  width: fc.integer({ min: 100, max: 2000 }),
  height: fc.integer({ min: 100, max: 2000 }),
});

describe("buildScene: properties", () => {
  it("culling keeps exactly the entities whose bounds touch the (padded) viewport", () => {
    fc.assert(
      fc.property(arbActions, arbCamera, (actions, camera) => {
        const { engine } = freshEngine();
        const index = new SpatialIndex();
        index.rebuild(engine.doc);
        engine.subscribe(({ record, doc }) => index.applyCommit(record, doc));
        for (const a of actions) runAction(engine, a);

        const scene = buildScene({
          doc: engine.doc,
          index,
          selection: [],
          preview: { ghosts: [] },
          snap: null,
          camera,
          gridSize: 0,
        });
        const window = bboxExpand(visibleBounds(camera), 4 * pixelSize(camera));
        const brute = Object.values(engine.doc.entities)
          .filter((e) => bboxesIntersect(defaultRegistry.bounds(e), window))
          .map((e) => e.id);
        expect(scene.entities.map((e) => e.key).sort()).toEqual([...brute].sort());
      }),
    );
  });

  it("the scene never contains more than the document does, and keys are unique", () => {
    fc.assert(
      fc.property(arbActions, (actions) => {
        const { engine } = freshEngine();
        const index = new SpatialIndex();
        index.rebuild(engine.doc);
        engine.subscribe(({ record, doc }) => index.applyCommit(record, doc));
        for (const a of actions) runAction(engine, a);
        const camera: Camera = { cx: 0, cy: 0, zoom: 0.01, width: 2000, height: 2000 };
        const scene = buildScene({
          doc: engine.doc,
          index,
          selection: [],
          preview: { ghosts: [] },
          snap: null,
          camera,
          gridSize: 0,
        });
        const keys = scene.entities.map((e) => e.key);
        expect(new Set(keys).size).toBe(keys.length);
        expect(keys.length).toBe(Object.keys(engine.doc.entities).length); // everything is in view here
      }),
    );
  });
});

describe("sanity", () => {
  it("moving an entity far away takes it out of view", () => {
    const { editor, input } = make();
    editor.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    const id = Object.keys(editor.engine.doc.entities)[0] as string;
    expect(buildScene(input()).entities).toHaveLength(1);
    editor.engine.execute(moveEntities({ ids: [id], delta: [9999, 0] as Vec2 }));
    expect(buildScene(input()).entities).toHaveLength(0);
  });
});
```

```text
$ pnpm vitest run packages/renderer/src/scene.test.ts packages/renderer/src/grid.test.ts
RUN  v5.1.0 ~/cadweb

 Test Files  2 passed (2)
      Tests  13 passed (13)
```

## 13.5 The port and the diff

**`packages/renderer/src/renderer.ts`**

```ts
import type { Scene } from "./scene";

/**
 * The renderer PORT. The editor never imports a graphics library; it hands a Scene to whatever
 * implements this. Adapters: SVG (headless, below), PixiJS/WebGL (the browser), later maybe PDF.
 */
export interface Renderer {
  render(scene: Scene): void;
  dispose(): void;
}
```

**`packages/renderer/src/diff.ts`**

```ts
import type { Scene, SceneEntity } from "./scene";

export type SceneDiff = {
  readonly added: SceneEntity[];
  readonly updated: SceneEntity[];
  readonly removed: string[];
  readonly cameraChanged: boolean;
};

const sameLook = (a: SceneEntity, b: SceneEntity): boolean =>
  // `===` on entities is enough: the document is immutable with structural sharing, so an entity
  // that did not change is literally the SAME object. Comparing 50,000 entities costs 50,000 pointer checks.
  a.entity === b.entity && a.color === b.color && a.selected === b.selected;

/**
 * What changed between two frames? A GPU renderer uses this to touch only the display objects
 * that need it instead of redrawing everything on every mouse move.
 */
export const diffScene = (prev: Scene | null, next: Scene): SceneDiff => {
  if (!prev) {
    return { added: [...next.entities], updated: [], removed: [], cameraChanged: true };
  }
  const before = new Map(prev.entities.map((e) => [e.key, e]));
  const added: SceneEntity[] = [];
  const updated: SceneEntity[] = [];
  const seen = new Set<string>();
  for (const e of next.entities) {
    seen.add(e.key);
    const old = before.get(e.key);
    if (!old) added.push(e);
    else if (!sameLook(old, e)) updated.push(e);
  }
  const removed = [...before.keys()].filter((k) => !seen.has(k));
  return { added, updated, removed, cameraChanged: prev.camera !== next.camera };
};
```

**`packages/renderer/src/diff.test.ts`**

```ts
import { Editor, SpatialIndex } from "@cadweb/editor";
import { createLine, Engine, memorySink, moveEntities, sequentialIds } from "@cadweb/engine";
import { arbActions, freshEngine, runAction } from "@cadweb/engine/testkit";
import type { Camera } from "@cadweb/view";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { diffScene } from "./diff";
import { buildScene, type Scene } from "./scene";

const camera: Camera = { cx: 0, cy: 0, zoom: 1, width: 400, height: 300 };
const frame = (editor: Editor, cam: Camera = camera): Scene =>
  buildScene({
    doc: editor.engine.doc,
    index: editor.index,
    selection: editor.selection.ids,
    preview: editor.preview,
    snap: editor.snap,
    camera: cam,
    gridSize: 0,
  });
const make = () =>
  new Editor({ engine: new Engine({ ids: sequentialIds(), sink: memorySink() }), gridSize: 0 });

describe("diffScene: examples", () => {
  it("the first frame adds everything", () => {
    const e = make();
    e.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    const d = diffScene(null, frame(e));
    expect(d.added).toHaveLength(1);
    expect(d.cameraChanged).toBe(true);
  });

  it("an identical frame changes nothing at all", () => {
    const e = make();
    e.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    const s = frame(e);
    expect(diffScene(s, frame(e))).toEqual({
      added: [],
      updated: [],
      removed: [],
      cameraChanged: false,
    });
  });

  it("adding an entity adds only that one", () => {
    const e = make();
    e.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    const known = new Set(Object.keys(e.engine.doc.entities));
    const before = frame(e);
    e.engine.execute(createLine({ a: [0, 5], b: [10, 5] }));
    const d = diffScene(before, frame(e));
    expect(d.added).toHaveLength(1);
    expect(known.has(d.added[0]?.key ?? "")).toBe(false);
    expect(d.updated).toEqual([]);
    expect(d.removed).toEqual([]);
  });

  it("moving one entity updates only that one (the others are the same objects)", () => {
    const e = make();
    e.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    e.engine.execute(createLine({ a: [0, 5], b: [10, 5] }));
    const [first] = Object.keys(e.engine.doc.entities) as [string];
    const before = frame(e);
    e.engine.execute(moveEntities({ ids: [first], delta: [1, 1] }));
    const d = diffScene(before, frame(e));
    expect(d.updated.map((x) => x.key)).toEqual([first]);
    expect(d.added).toEqual([]);
  });

  it("selecting updates only the entity whose highlight changed", () => {
    const e = make();
    e.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    e.engine.execute(createLine({ a: [0, 5], b: [10, 5] }));
    const [first] = Object.keys(e.engine.doc.entities) as [string];
    const before = frame(e);
    e.selection.set([first]);
    expect(diffScene(before, frame(e)).updated.map((x) => x.key)).toEqual([first]);
  });

  it("deleting reports the removed key; panning reports a camera change but no entity work", () => {
    const e = make();
    e.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    const [only] = Object.keys(e.engine.doc.entities) as [string];
    const before = frame(e);
    e.undo();
    expect(diffScene(before, frame(e)).removed).toEqual([only]);

    e.redo();
    const a = frame(e);
    const b = frame(e, { ...camera, cx: 1 });
    const d = diffScene(a, b);
    expect(d.cameraChanged).toBe(true);
    expect([d.added, d.updated, d.removed]).toEqual([[], [], []]);
  });
});

describe("diffScene: appearance-only changes", () => {
  it("reports an entity whose colour changed even though the document entity is identical", () => {
    const e = make();
    e.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    const a = frame(e);
    const [se] = a.entities;
    if (!se) throw new Error("expected one entity");
    const b: Scene = { ...a, entities: [{ ...se, color: "#123456" }] };
    expect(diffScene(a, b).updated.map((x) => x.key)).toEqual([se.key]);
  });
});

describe("diffScene: property", () => {
  it("applying the diff to the previous frame reproduces the next frame", () => {
    fc.assert(
      fc.property(arbActions, arbActions, (first, second) => {
        const { engine } = freshEngine();
        const index = new SpatialIndex();
        index.rebuild(engine.doc);
        engine.subscribe(({ record, doc }) => index.applyCommit(record, doc));
        const big: Camera = { cx: 0, cy: 0, zoom: 0.01, width: 2000, height: 2000 }; // sees everything
        const snapshot = () =>
          buildScene({
            doc: engine.doc,
            index,
            selection: [],
            preview: { ghosts: [] },
            snap: null,
            camera: big,
            gridSize: 0,
          });

        for (const a of first) runAction(engine, a);
        const prev = snapshot();
        for (const a of second) runAction(engine, a);
        const next = snapshot();

        const d = diffScene(prev, next);
        const rebuilt = new Map(prev.entities.map((e) => [e.key, e]));
        for (const k of d.removed) rebuilt.delete(k);
        for (const e of [...d.added, ...d.updated]) rebuilt.set(e.key, e);

        expect([...rebuilt.keys()].sort()).toEqual(next.entities.map((e) => e.key).sort());
        for (const e of next.entities) {
          expect(rebuilt.get(e.key)).toEqual(e);
          expect(rebuilt.get(e.key)?.entity).toBe(e.entity); // document entities keep identity (structural sharing)
        }
        // "updated" really are entities that existed before, "added" really are new
        const prevKeys = new Set(prev.entities.map((e) => e.key));
        for (const e of d.updated) expect(prevKeys.has(e.key)).toBe(true);
        for (const e of d.added) expect(prevKeys.has(e.key)).toBe(false);
      }),
    );
  });
});
```

The **property test** is the important one: _apply the diff to the previous frame's entities and you must get exactly the next frame's entities_, for any sequence of random actions. If the diff ever missed an addition or a removal, replaying it would disagree with reality.

```text
$ pnpm vitest run packages/renderer/src/diff.test.ts
RUN  v5.1.0 ~/cadweb

 Test Files  1 passed (1)
      Tests  8 passed (8)
```

## 13.6 The SVG renderer

**`packages/renderer/src/svg/svg-renderer.ts`**

```ts
import type { Entity } from "@cadweb/doc-model";
import type { Vec2 } from "@cadweb/geometry";
import { type Camera, worldToScreen } from "@cadweb/view";
import type { Renderer } from "../renderer";
import { COLORS, type Scene } from "../scene";

/** Round to 2 decimals so output is stable and compact (and easy to assert on in tests). */
const n = (v: number): string => String(Number(v.toFixed(2)));

/**
 * Colours come from user data (an entity's style.color is any string). Never paste them into
 * markup unescaped: a colour like `red" onload="steal()` would otherwise break out of the attribute.
 */
const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const pts = (camera: Camera, points: readonly Vec2[]): string =>
  points
    .map((p) => worldToScreen(camera, p))
    .map(([x, y]) => `${n(x)},${n(y)}`)
    .join(" ");

const shape = (camera: Camera, e: Entity, stroke: string, extra = ""): string => {
  const attrs = `stroke="${esc(stroke)}" stroke-width="1" fill="none"${extra}`;
  switch (e.type) {
    case "line":
      return `<polyline points="${pts(camera, [e.a, e.b])}" ${attrs}/>`;
    case "circle": {
      const [cx, cy] = worldToScreen(camera, e.c);
      return `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(e.r * camera.zoom)}" ${attrs}/>`;
    }
    case "polyline":
      return `<${e.closed ? "polygon" : "polyline"} points="${pts(camera, e.pts)}" ${attrs}/>`;
  }
};

const marker = (camera: Camera, kind: string, p: Vec2): string => {
  const [x, y] = worldToScreen(camera, p);
  const a = `stroke="${COLORS.ghost}" stroke-width="1.5" fill="none"`;
  switch (kind) {
    case "endpoint":
      return `<rect x="${n(x - 5)}" y="${n(y - 5)}" width="10" height="10" ${a}/>`;
    case "midpoint":
      return `<polygon points="${n(x)},${n(y - 6)} ${n(x - 6)},${n(y + 5)} ${n(x + 6)},${n(y + 5)}" ${a}/>`;
    case "center":
      return `<circle cx="${n(x)}" cy="${n(y)}" r="6" ${a}/>`;
    case "intersection":
      return `<path d="M${n(x - 5)},${n(y - 5)}L${n(x + 5)},${n(y + 5)}M${n(x + 5)},${n(y - 5)}L${n(x - 5)},${n(y + 5)}" ${a}/>`;
    default:
      return `<path d="M${n(x - 4)},${n(y)}H${n(x + 4)}M${n(x)},${n(y - 4)}V${n(y + 4)}" ${a}/>`; // grid: a plus
  }
};

const gridPath = (camera: Camera, spacing: number): string => {
  const half = { w: camera.width / 2 / camera.zoom, h: camera.height / 2 / camera.zoom };
  const x0 = Math.ceil((camera.cx - half.w) / spacing) * spacing;
  const y0 = Math.ceil((camera.cy - half.h) / spacing) * spacing;
  const parts: string[] = [];
  for (let x = x0; x <= camera.cx + half.w; x += spacing) {
    const [sx] = worldToScreen(camera, [x, 0]);
    parts.push(`M${n(sx)},0V${n(camera.height)}`);
  }
  for (let y = y0; y <= camera.cy + half.h; y += spacing) {
    const [, sy] = worldToScreen(camera, [0, y]);
    parts.push(`M0,${n(sy)}H${n(camera.width)}`);
  }
  return `<path d="${parts.join("")}" stroke="${COLORS.grid}" stroke-width="1" fill="none"/>`;
};

/** A pure function from Scene to SVG text. No DOM, so it runs in tests, on a server, in an agent. */
export const renderSvg = (scene: Scene): string => {
  const { camera } = scene;
  const out: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${camera.width}" height="${camera.height}" viewBox="0 0 ${camera.width} ${camera.height}">`,
    `<rect width="${camera.width}" height="${camera.height}" fill="${esc(scene.background)}"/>`,
  ];
  if (scene.gridSpacing) out.push(gridPath(camera, scene.gridSpacing));
  for (const e of scene.entities) {
    out.push(shape(camera, e.entity, e.selected ? COLORS.selected : e.color));
  }
  for (const g of scene.ghosts) out.push(shape(camera, g, COLORS.ghost, ' stroke-dasharray="4 3"'));
  if (scene.box) {
    const [x1, y1] = worldToScreen(camera, [scene.box.minX, scene.box.maxY]);
    const [x2, y2] = worldToScreen(camera, [scene.box.maxX, scene.box.minY]);
    const color = scene.box.mode === "window" ? COLORS.selected : "#6bd66b"; // crossing boxes are green
    out.push(
      `<rect x="${n(x1)}" y="${n(y1)}" width="${n(x2 - x1)}" height="${n(y2 - y1)}" stroke="${color}" stroke-width="1" stroke-dasharray="${scene.box.mode === "window" ? "none" : "5 3"}" fill="${color}" fill-opacity="0.08"/>`,
    );
  }
  if (scene.snap) out.push(marker(camera, scene.snap.kind, scene.snap.point));
  out.push("</svg>");
  return out.join("\n");
};

/** The SVG adapter for the Renderer port: it just remembers the latest frame as text. */
export class SvgRenderer implements Renderer {
  last = "";
  render(scene: Scene): void {
    this.last = renderSvg(scene);
  }
  dispose(): void {
    this.last = "";
  }
}
```

Why SVG first? It is **text**. A frame is a string, and a test can say `expect(svg).toContain('<polyline points="100,50 120,30"')`. Also look at how it converts coordinates: it calls `worldToScreen` from the camera (Step 8), the single place where y is flipped, so a line going up in the drawing goes up on screen.

**`packages/renderer/src/svg/svg-renderer.test.ts`**

```ts
import { DEFAULT_LAYER_ID, type Entity } from "@cadweb/doc-model";
import { Editor, SpatialIndex } from "@cadweb/editor";
import { createCircle, createLine, createRectangle } from "@cadweb/engine";
import { arbActions, freshEngine, runAction } from "@cadweb/engine/testkit";
import { type Camera, createCamera } from "@cadweb/view";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { buildScene, COLORS, type Scene } from "../scene";
import { renderSvg, SvgRenderer } from "./svg-renderer";

// 200 x 100 screen, zoom 2, centred on the origin: world (0,0) is at pixel (100, 50).
const cam: Camera = { ...createCamera(200, 100), zoom: 2 };
const base: Scene = {
  camera: cam,
  background: "#000",
  entities: [],
  ghosts: [],
  box: undefined,
  snap: undefined,
  gridSpacing: null,
};
const withEntity = (
  entity: Entity,
  over: Partial<{ color: string; selected: boolean }> = {},
): Scene => ({
  ...base,
  entities: [
    { key: entity.id, entity, color: over.color ?? "#fff", selected: over.selected ?? false },
  ],
});
const line: Entity = { id: "l", type: "line", layerId: DEFAULT_LAYER_ID, a: [0, 0], b: [10, 10] };

describe("renderSvg: examples", () => {
  it("wraps everything in an svg element sized like the camera, with a background", () => {
    const svg = renderSvg(base);
    expect(svg).toContain(
      '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100">',
    );
    expect(svg).toContain('<rect width="200" height="100" fill="#000"/>');
    expect(svg.endsWith("</svg>")).toBe(true);
  });

  it("draws a line in screen coordinates, with y flipped", () => {
    // world (0,0) -> (100,50); world (10,10) -> (120, 30): up in the world is up on screen
    expect(renderSvg(withEntity(line))).toContain(
      '<polyline points="100,50 120,30" stroke="#fff" stroke-width="1" fill="none"/>',
    );
  });

  it("scales a circle's radius by the zoom", () => {
    const c: Entity = { id: "c", type: "circle", layerId: DEFAULT_LAYER_ID, c: [0, 0], r: 5 };
    expect(renderSvg(withEntity(c))).toContain('<circle cx="100" cy="50" r="10"');
  });

  it("draws closed polylines as polygons and open ones as polylines", () => {
    const pl = (closed: boolean): Entity => ({
      id: "p",
      type: "polyline",
      layerId: DEFAULT_LAYER_ID,
      closed,
      pts: [
        [0, 0],
        [10, 0],
        [10, 10],
      ],
    });
    expect(renderSvg(withEntity(pl(true)))).toContain("<polygon ");
    expect(renderSvg(withEntity(pl(false)))).toContain("<polyline ");
  });

  it("highlights selected entities", () => {
    expect(renderSvg(withEntity(line, { selected: true }))).toContain(
      `stroke="${COLORS.selected}"`,
    );
  });

  it("draws ghosts dashed, in the ghost colour", () => {
    const svg = renderSvg({ ...base, ghosts: [line] });
    expect(svg).toContain(`stroke="${COLORS.ghost}"`);
    expect(svg).toContain('stroke-dasharray="4 3"');
  });

  it("draws window boxes solid-blue and crossing boxes dashed-green", () => {
    const box = { minX: 0, minY: 0, maxX: 10, maxY: 10 };
    expect(renderSvg({ ...base, box: { ...box, mode: "window" } })).toContain(
      `stroke="${COLORS.selected}"`,
    );
    const crossing = renderSvg({ ...base, box: { ...box, mode: "crossing" } });
    expect(crossing).toContain('stroke="#6bd66b"');
    expect(crossing).toContain('stroke-dasharray="5 3"');
  });

  it("draws a different marker for each snap kind", () => {
    const svg = (kind: "endpoint" | "midpoint" | "center" | "intersection" | "grid") =>
      renderSvg({ ...base, snap: { point: [0, 0], kind } });
    expect(svg("endpoint")).toContain("<rect x=");
    expect(svg("midpoint")).toContain("<polygon ");
    expect(svg("center")).toContain("<circle ");
    expect(svg("intersection")).toContain('<path d="M95,45L105,55');
    expect(svg("grid")).toContain("H104");
  });

  it("draws grid lines only when a spacing is given", () => {
    expect(renderSvg(base)).not.toContain(COLORS.grid);
    expect(renderSvg({ ...base, gridSpacing: 10 })).toContain(COLORS.grid);
  });

  it("ESCAPES colours so user data cannot break out of the attribute", () => {
    const evil = 'red" onload="alert(1)';
    const svg = renderSvg(withEntity(line, { color: evil }));
    expect(svg).toContain("red&quot; onload=&quot;alert(1)");
    expect(svg).not.toContain('onload="alert(1)"');
  });

  it("SvgRenderer implements the port: render stores the frame, dispose clears it", () => {
    const r = new SvgRenderer();
    r.render(withEntity(line));
    expect(r.last).toContain("<polyline");
    r.dispose();
    expect(r.last).toBe("");
  });
});

describe("renderSvg: end to end with the editor", () => {
  it("draws what the user drew", () => {
    const editor = new Editor({ gridSize: 0 });
    editor.engine.execute(createLine({ a: [0, 0], b: [20, 0] }));
    editor.engine.execute(createCircle({ c: [0, 0], r: 5 }));
    editor.engine.execute(createRectangle({ origin: [-10, -10], width: 5, height: 5 }));
    const svg = renderSvg(
      buildScene({
        doc: editor.engine.doc,
        index: editor.index,
        selection: [],
        preview: editor.preview,
        snap: null,
        camera: cam,
        gridSize: 0,
      }),
    );
    expect((svg.match(/<polyline /g) ?? []).length).toBe(1);
    expect((svg.match(/<circle /g) ?? []).length).toBe(1);
    expect((svg.match(/<polygon /g) ?? []).length).toBe(1);
  });
});

describe("renderSvg: property", () => {
  it("emits exactly one shape per visible entity, whatever the user did", () => {
    fc.assert(
      fc.property(arbActions, (actions) => {
        const { engine } = freshEngine();
        const index = new SpatialIndex();
        index.rebuild(engine.doc);
        engine.subscribe(({ record, doc }) => index.applyCommit(record, doc));
        for (const a of actions) runAction(engine, a);
        const big: Camera = { cx: 0, cy: 0, zoom: 0.01, width: 2000, height: 2000 };
        const scene = buildScene({
          doc: engine.doc,
          index,
          selection: [],
          preview: { ghosts: [] },
          snap: null,
          camera: big,
          gridSize: 0,
        });
        const svg = renderSvg(scene);
        const shapes = (svg.match(/<(polyline|polygon|circle) /g) ?? []).length;
        expect(shapes).toBe(scene.entities.length);
      }),
    );
  });
});
```

The tests use a camera chosen so the arithmetic is obvious: 200 by 100 pixels, zoom 2, so world `(0,0)` is pixel `(100, 50)` and world `(10,10)` is pixel `(120, 30)`. Then: a **property test** says the number of shapes in the SVG always equals the number of entities in the scene, whatever the user did.

```text
$ pnpm vitest run packages/renderer
RUN  v5.1.0 ~/cadweb

 Test Files  4 passed (4)
      Tests  34 passed (34)
```

**`packages/renderer/src/index.ts`**

```ts
export * from "./diff";
export * from "./grid";
export * from "./renderer";
export * from "./scene";
export * from "./svg/svg-renderer";
```

## 13.7 Break it on purpose

Draw entities on hidden layers:

**Sabotage:** in `packages/renderer/src/scene.ts`, change

```ts
if (!entity || !layer?.visible) continue;
```

to

```ts
if (!entity) continue;
```

Run `pnpm vitest run packages/renderer`:

```text
  × does not draw entities on hidden layers
Tests  1 failed | 33 passed (34)
```

Restore the line and the tests are green again.

Stop the grid from coarsening when you zoom out:

**Sabotage:** in `packages/renderer/src/grid.ts`, change

```ts
s * camera.zoom < MIN_PX; i++) s *= 10;
```

to

```ts
s * camera.zoom < 0; i++) s *= 10;
```

Run `pnpm vitest run packages/renderer`:

```text
  × coarsens when zoomed out so lines never smear together
  × always lands between 12 and 120 pixels, in steps of powers of ten
Tests  2 failed | 32 passed (34)
```

Restore the line and the tests are green again.

Make the diff blind to a changed colour:

**Sabotage:** in `packages/renderer/src/diff.ts`, change

```ts
a.entity === b.entity && a.color === b.color && a.selected === b.selected;
```

to

```ts
a.entity === b.entity && a.selected === b.selected;
```

Run `pnpm vitest run packages/renderer`:

```text
  × reports an entity whose colour changed even though the document entity is identical
Tests  1 failed | 33 passed (34)
```

Restore the line and the tests are green again.

> **Another lesson about tests.** This last sabotage originally _survived_: every test passed. No test changed an entity's colour while keeping the entity identical, so nothing noticed. The fix was the small test "reports an entity whose colour changed even though the document entity is identical", which builds two scenes by hand. If a sabotage survives, write the test that kills it, then re-run the sabotage.

Remove the escaping, so user data can break out of an attribute:

**Sabotage:** in `packages/renderer/src/svg/svg-renderer.ts`, change

```ts
s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
```

to

```ts
s;
```

Run `pnpm vitest run packages/renderer`:

```text
  × ESCAPES colours so user data cannot break out of the attribute
Tests  1 failed | 33 passed (34)
```

Restore the line and the tests are green again.

## 13.8 Checkpoint

```text
$ pnpm test && pnpm typecheck && pnpm lint
$ git add -A && git commit -m "feat(renderer): scene, diff, grid, SVG renderer"
```

**What you have:** a fully tested path from editor state to a picture, with no browser involved. **Next:** the `Controller` that turns raw mouse and keyboard input into editor calls, and the React app that shows it.

[← Step 12](12-editor-facade.md) · [Step 14: the web app →](14-web-app.md)
