# Step 8: The camera (`@cadweb/view`)

**Goal:** the math that connects the drawing (in _world_ units, like millimetres) to the screen (in _pixels_). Zoom, pan, "zoom to fit", and the conversion you need to turn a mouse position into a point in the drawing. Still no UI: this is pure functions, so we can test it completely.

## The ideas

**Two coordinate systems.** The drawing lives in **world coordinates**: y points **up**, like on paper. The browser draws in **screen coordinates**: y points **down**, origin at the top-left. Every bug of the form "my drawing is upside down" or "my click lands in the wrong place" comes from mixing these up, so we put the conversion in exactly one place.

**A camera is five numbers.** `cx, cy` = the world point shown at the centre of the screen. `zoom` = pixels per world unit. `width, height` = the size of the screen in pixels. From those:

```text
screenX = (worldX - cx) * zoom + width / 2
screenY = height / 2 - (worldY - cy) * zoom      <- the minus sign is the y flip
```

**Immutable cameras.** Every function returns a _new_ camera. That makes "did the camera change?" a simple `===` check later (the renderer uses it), and makes the functions trivially testable.

**Zoom around the cursor.** If you zoom around the centre of the screen, the thing you are pointing at slides away. Natural zoom keeps the world point **under the mouse** fixed: we compute that point, change the zoom, then solve for the new centre so the same point is again under the mouse. The property test below checks exactly that for random cameras.

**Pixel tolerances.** "Click within 8 pixels of a line" must mean 8 _pixels_, whatever the zoom. `pixelSize(camera)` = world units per pixel, so `8 * pixelSize` is the tolerance in world units. You will use this in Steps 9 to 12.

> **In this repo.** The tutorial code below is the starting idea. The repo's [`camera.ts`](../packages/view/src/camera.ts) keeps the same formulas and API, and fixes five things that matter for students' real drawings. The next section shows what changed and why.

## How this step was built in the repo

### 1 · Zoom limits come from float precision, not a fixed range

The tutorial clamps zoom to `[1e-4, 1e4]`: the same "absolute tolerance" mistake fixed in [Step 5½](05b-hardening.md#2--tolerances-relative-to-scale). A civil student's site plan in millimetres sits at UTM coordinates around (5e8, 4.2e9). There, a float64 can't separate points closer than about 1e-6 mm, so past a certain zoom, clicks and snaps land on a coarse grid of representable numbers.

```mermaid
flowchart LR
  P["world point p<br/>magnitude m = max(1, |x|, |y|)"] --> L["maxZoomAt(p) = 1 / (1e-11 · m)<br/><i>one pixel ≥ ~45,000 representable values</i>"]
  L --> C["zoom ∈ [1e-9, min(1e9, maxZoomAt)]"]
  C --> OK["1/1000 px steps stay distinct<br/>at any coordinates"]
```

| Where you are | Tutorial max zoom | Repo max zoom | 1/1000 px steps distinct at that zoom? |
|---|---|---|---|
| near the origin | 1e4 px/unit | 1e9 px/unit | ✅ both |
| survey coordinates (northing 4.2e9 mm) | 1e4 px/mm | ≈ 24 px/mm | ❌ tutorial · ✅ repo |

```mermaid
xychart-beta
  title "Max zoom allowed (log10 px per unit) vs coordinate magnitude"
  x-axis ["1", "1e3", "1e6", "1e9", "1e12", "1e15"]
  y-axis "log10 zoom" -6 --> 10
  line [9, 8, 5, 2, -1, -4]
  line [4, 4, 4, 4, 4, 4]
```

The flat line is the tutorial's fixed limit: too tight near the origin, and beyond about 1e7 it allows zooms the floats can't support.

### 2 · A camera is always valid

Wheel deltas can be `NaN`, a hidden canvas is 0×0, and a resize can report junk. Every function either returns a valid camera or the **same** camera it was given.

```mermaid
flowchart LR
  IN["pan · zoom · resize · fit<br/>(any numbers)"] --> G1{"input finite<br/>and sensible?"}
  G1 -->|no| SAME["return the SAME camera"]
  G1 -->|yes| N[compute next camera] --> G2{"isValidCamera(next)?<br/>finite · zoom in limits · 0 ≤ size ≤ 1e5"}
  G2 -->|no| SAME
  G2 -->|yes| NEXT[next camera]
```

The property *"any sequence of input, junk included, leaves a valid camera"* found two real bugs while this was built:

| Counterexample fast-check found | Cause | Fix |
|---|---|---|
| zoom at a pixel 2e11 px off-screen | the precision limit was checked at the cursor, but the new centre was far from it | re-check the limit at the new centre, then solve the centre from the final zoom |
| fit a box at y = 1e20 | no zoom is both ≥ `MIN_ZOOM` and precise enough out there | the final `isValidCamera` guard (`keepValid`) refuses it |

### 3 · No change, no notification

```mermaid
sequenceDiagram
  participant UI as input handler
  participant VP as Viewport
  participant R as renderer
  UI->>VP: panBy(0, 0) / zoomAt(p, 1) / setSize(same)
  Note over VP: camera function returns the SAME object
  VP--xR: (no notification, no redraw)
  UI->>VP: zoomAt(p, 1.1)
  VP->>R: new camera
```

### 4 · The Viewport isolates subscribers

This uses the same rule as the engine's safe commits: a throwing subscriber can't starve the others. Errors go to `onListenerError`, which by default rethrows them asynchronously.

### 5 · Sizes are explicit

`createCamera(width, height)` has no defaults and `new Viewport(camera)` needs a camera. A made-up 800×600 hides "forgot to call `setSize`" bugs.

### Properties measure in pixels

All properties compare positions in **screen pixels** (within 1/1000 px), with cameras from the origin to ±5e9 and zoom log-uniform over 15 orders of magnitude. An error in world units would mean nothing across that range.

```mermaid
xychart-beta
  title "Tests per sabotage (out of 41 view tests)"
  x-axis ["y flip", "zoom at centre", "fixed zoom limit", "no factor guard", "pan(0,0) new object", "no keepValid", "no listener isolation"]
  y-axis "failing tests" 0 --> 8
  bar [6, 1, 7, 2, 2, 1, 1]
```

### API notes for later steps

| The tutorial writes | Use instead |
|---|---|
| `createCamera()` (Step 13 grid tests) | `createCamera(800, 600)` |
| `new Viewport()` | `new Viewport(createCamera(w, h))` |
| `MIN_ZOOM` / `MAX_ZOOM` as the zoom range | `clampZoom(z, around)` and `maxZoomAt(p)` |
| §8.7: edit `ALLOWED` in the architecture test | nothing to do: `view` is in `LAYERS`, and the [Step 6 test](06-cli-and-architecture-tests.md#how-this-step-was-built-in-the-repo) finds new packages itself |

Screen units are **CSS pixels**. The renderer (Step 13) multiplies by `devicePixelRatio`, so "within 8 px" means the same on every screen.

## 8.1 Create the package

```text
$ mkdir -p packages/view/src
$ pnpm --filter @cadweb/view add @cadweb/geometry@workspace:*
```

> **In this repo.** `packages/view/package.json` already exists, with the same fields plus the `test` and `typecheck` scripts Turbo needs. Don't replace it. The dependencies below are already installed too.

**`packages/view/package.json`**

```json
{
  "name": "@cadweb/view",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": "./src/index.ts"
  },
  "dependencies": {
    "@cadweb/geometry": "workspace:*"
  }
}
```

> The `exports` field points at the TypeScript source (a "just-in-time" package, same as Part 1): no build step, other packages import `@cadweb/view` directly.

## 8.2 The camera

**`packages/view/src/camera.ts`**

```ts
import type { BBox, Vec2 } from "@cadweb/geometry";

/**
 * A camera maps WORLD coordinates (drawing units, y points UP like on paper) to SCREEN
 * coordinates (pixels, y points DOWN like in a browser).
 *
 *   screenX = (worldX - cx) * zoom + width / 2
 *   screenY = height / 2 - (worldY - cy) * zoom      <- the minus sign flips y
 *
 * (cx, cy) is the world point shown at the centre of the screen; zoom is pixels per world unit.
 * The camera is immutable data: every function returns a NEW camera.
 */
export type Camera = {
  readonly cx: number;
  readonly cy: number;
  readonly zoom: number;
  readonly width: number;
  readonly height: number;
};

export const MIN_ZOOM = 1e-4;
export const MAX_ZOOM = 1e4;

export const clampZoom = (z: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

export const createCamera = (width = 800, height = 600): Camera => ({
  cx: 0,
  cy: 0,
  zoom: 1,
  width,
  height,
});

export const worldToScreen = (c: Camera, p: Vec2): Vec2 => [
  (p[0] - c.cx) * c.zoom + c.width / 2,
  c.height / 2 - (p[1] - c.cy) * c.zoom,
];

export const screenToWorld = (c: Camera, s: Vec2): Vec2 => [
  (s[0] - c.width / 2) / c.zoom + c.cx,
  c.cy - (s[1] - c.height / 2) / c.zoom,
];

/** How many world units one screen pixel covers. Tolerances ("within 8 px") convert with this. */
export const pixelSize = (c: Camera): number => 1 / c.zoom;

/** Drag the drawing by (dx, dy) screen pixels: the world point under the finger stays under it. */
export const panByScreen = (c: Camera, dx: number, dy: number): Camera => ({
  ...c,
  cx: c.cx - dx / c.zoom,
  cy: c.cy + dy / c.zoom,
});

/**
 * Zoom by `factor` (2 = twice as big) while keeping the world point under `screenPoint` fixed.
 * That is what makes mouse-wheel zoom feel natural: you zoom INTO the thing you point at.
 */
export const zoomAt = (c: Camera, screenPoint: Vec2, factor: number): Camera => {
  const zoom = clampZoom(c.zoom * factor);
  const w = screenToWorld(c, screenPoint); // the world point to keep fixed
  return {
    ...c,
    zoom,
    cx: w[0] - (screenPoint[0] - c.width / 2) / zoom,
    cy: w[1] + (screenPoint[1] - c.height / 2) / zoom,
  };
};

/** The window was resized: keep the same world point in the centre. */
export const resizeCamera = (c: Camera, width: number, height: number): Camera => ({
  ...c,
  width,
  height,
});

/** The rectangle of the world currently on screen. Used for culling (skip what you cannot see). */
export const visibleBounds = (c: Camera): BBox => {
  const hw = c.width / 2 / c.zoom;
  const hh = c.height / 2 / c.zoom;
  return { minX: c.cx - hw, minY: c.cy - hh, maxX: c.cx + hw, maxY: c.cy + hh };
};

/** Choose a zoom and centre so that `box` fills the screen (minus `paddingPx` on every side). */
export const fitBounds = (c: Camera, box: BBox, paddingPx = 40): Camera => {
  const bw = box.maxX - box.minX;
  const bh = box.maxY - box.minY;
  const availW = Math.max(1, c.width - 2 * paddingPx);
  const availH = Math.max(1, c.height - 2 * paddingPx);
  // A single point or a perfectly horizontal/vertical line has zero width or height.
  const zx = bw > 0 ? availW / bw : Number.POSITIVE_INFINITY;
  const zy = bh > 0 ? availH / bh : Number.POSITIVE_INFINITY;
  const z = Math.min(zx, zy);
  return {
    ...c,
    zoom: Number.isFinite(z) ? clampZoom(z) : c.zoom,
    cx: (box.minX + box.maxX) / 2,
    cy: (box.minY + box.maxY) / 2,
  };
};
```

Read `zoomAt` slowly. `w` is the world point under the cursor _before_ zooming. After we change `zoom`, we need a new `cx` such that `worldToScreen(newCamera, w)` equals `screenPoint`. Solve `(w - cx) * zoom + width/2 = screenX` for `cx` and you get the line in the code. (For y it is the same with the sign flipped.)

`fitBounds` has one subtle case: a single point, or a perfectly horizontal line, has zero width or height. Dividing by zero would give `Infinity`, so those become `Infinity` _on purpose_ and the other axis decides (and if both are infinite we keep the current zoom).

## 8.3 The tests

**`packages/view/src/camera.test.ts`**

```ts
import { nearlyEqual, type Vec2 } from "@cadweb/geometry";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type Camera,
  clampZoom,
  createCamera,
  fitBounds,
  MAX_ZOOM,
  MIN_ZOOM,
  panByScreen,
  pixelSize,
  resizeCamera,
  screenToWorld,
  visibleBounds,
  worldToScreen,
  zoomAt,
} from "./camera";

const cam = (over: Partial<Camera> = {}): Camera => ({ ...createCamera(800, 600), ...over });

describe("camera: examples", () => {
  it("puts the camera centre in the middle of the screen", () => {
    expect(worldToScreen(cam({ cx: 10, cy: 20 }), [10, 20])).toEqual([400, 300]);
  });

  it("flips y: higher in the world means higher on screen (smaller screen y)", () => {
    const c = cam();
    expect(worldToScreen(c, [0, 100])[1]).toBeLessThan(worldToScreen(c, [0, 0])[1]);
    expect(worldToScreen(c, [0, 100])).toEqual([400, 200]);
  });

  it("scales by zoom", () => {
    expect(worldToScreen(cam({ zoom: 2 }), [10, 0])).toEqual([420, 300]);
  });

  it("converts screen pixels back to world units", () => {
    expect(screenToWorld(cam({ zoom: 2 }), [420, 300])).toEqual([10, 0]);
  });

  it("pixelSize is world units per pixel", () => {
    expect(pixelSize(cam({ zoom: 4 }))).toBe(0.25);
  });

  it("panning drags the drawing with the cursor", () => {
    const c = cam();
    const w = screenToWorld(c, [100, 100]);
    const panned = panByScreen(c, 50, 30);
    // the same world point is now 50px right and 30px lower on screen
    expect(worldToScreen(panned, w)).toEqual([150, 130]);
  });

  it("zooming in doubles pixels per world unit", () => {
    expect(zoomAt(cam(), [400, 300], 2).zoom).toBe(2);
  });

  it("clamps the zoom to sane limits", () => {
    expect(clampZoom(1e12)).toBe(MAX_ZOOM);
    expect(clampZoom(1e-12)).toBe(MIN_ZOOM);
    expect(zoomAt(cam({ zoom: MAX_ZOOM }), [0, 0], 10).zoom).toBe(MAX_ZOOM);
  });

  it("resizing keeps the same world point in the centre", () => {
    const c = resizeCamera(cam({ cx: 5, cy: 6 }), 1000, 500);
    expect(screenToWorld(c, [500, 250])).toEqual([5, 6]);
  });

  it("visibleBounds covers exactly what the screen shows", () => {
    expect(visibleBounds(cam({ zoom: 2 }))).toEqual({
      minX: -200,
      minY: -150,
      maxX: 200,
      maxY: 150,
    });
  });
});

describe("fitBounds", () => {
  it("centres and scales a box to fill the screen minus padding", () => {
    const c = fitBounds(cam(), { minX: 0, minY: 0, maxX: 100, maxY: 50 }, 50);
    expect([c.cx, c.cy]).toEqual([50, 25]);
    expect(c.zoom).toBe(7); // width limited: (800 - 100) / 100
  });

  it("copes with a zero-height box (a horizontal line)", () => {
    const c = fitBounds(cam(), { minX: 0, minY: 5, maxX: 100, maxY: 5 }, 50);
    expect(c.zoom).toBe(7);
    expect(c.cy).toBe(5);
  });

  it("copes with a single point: centres on it and keeps the zoom", () => {
    const c = fitBounds(cam({ zoom: 3 }), { minX: 7, minY: 8, maxX: 7, maxY: 8 });
    expect([c.cx, c.cy, c.zoom]).toEqual([7, 8, 3]);
  });
});

// Random but sane cameras and points. Coordinates stay moderate so float error stays tiny.
const arbCamera: fc.Arbitrary<Camera> = fc.record({
  cx: fc.double({ min: -1000, max: 1000, noNaN: true }),
  cy: fc.double({ min: -1000, max: 1000, noNaN: true }),
  zoom: fc.double({ min: 0.01, max: 100, noNaN: true }),
  width: fc.integer({ min: 100, max: 3000 }),
  height: fc.integer({ min: 100, max: 3000 }),
});
const arbWorld: fc.Arbitrary<Vec2> = fc.tuple(
  fc.double({ min: -1000, max: 1000, noNaN: true }),
  fc.double({ min: -1000, max: 1000, noNaN: true }),
);
const arbScreen: fc.Arbitrary<Vec2> = fc.tuple(
  fc.double({ min: 0, max: 3000, noNaN: true }),
  fc.double({ min: 0, max: 3000, noNaN: true }),
);
const close = (a: Vec2, b: Vec2) => nearlyEqual(a, b, 1e-6);

describe("camera: properties", () => {
  it("world -> screen -> world returns the original point", () => {
    fc.assert(
      fc.property(arbCamera, arbWorld, (c, p) => {
        expect(close(screenToWorld(c, worldToScreen(c, p)), p)).toBe(true);
      }),
    );
  });

  it("zoomAt keeps the world point under the cursor fixed", () => {
    fc.assert(
      fc.property(arbCamera, arbScreen, fc.double({ min: 0.5, max: 2, noNaN: true }), (c, s, f) => {
        const before = screenToWorld(c, s);
        const after = screenToWorld(zoomAt(c, s, f), s);
        expect(close(before, after)).toBe(true);
      }),
    );
  });

  it("panning moves every point by exactly the drag distance on screen", () => {
    fc.assert(
      fc.property(
        arbCamera,
        arbWorld,
        fc.integer({ min: -500, max: 500 }),
        fc.integer({ min: -500, max: 500 }),
        (c, p, dx, dy) => {
          const a = worldToScreen(c, p);
          const b = worldToScreen(panByScreen(c, dx, dy), p);
          expect(close([b[0] - a[0], b[1] - a[1]], [dx, dy])).toBe(true);
        },
      ),
    );
  });

  it("the visible bounds' corners land on the screen's corners", () => {
    fc.assert(
      fc.property(arbCamera, (c) => {
        const b = visibleBounds(c);
        expect(close(worldToScreen(c, [b.minX, b.maxY]), [0, 0])).toBe(true);
        expect(close(worldToScreen(c, [b.maxX, b.minY]), [c.width, c.height])).toBe(true);
      }),
    );
  });

  it("after fitBounds the whole box is on screen", () => {
    fc.assert(
      fc.property(arbCamera, arbWorld, arbWorld, (c, p, q) => {
        const box = {
          minX: Math.min(p[0], q[0]),
          minY: Math.min(p[1], q[1]),
          maxX: Math.max(p[0], q[0]),
          maxY: Math.max(p[1], q[1]),
        };
        fc.pre(box.maxX - box.minX > 1e-3 && box.maxY - box.minY > 1e-3);
        const fitted = fitBounds(c, box, 20);
        fc.pre(fitted.zoom > MIN_ZOOM && fitted.zoom < MAX_ZOOM); // not clamped
        const v = visibleBounds(fitted);
        expect(v.minX).toBeLessThanOrEqual(box.minX + 1e-6);
        expect(v.maxX).toBeGreaterThanOrEqual(box.maxX - 1e-6);
        expect(v.minY).toBeLessThanOrEqual(box.minY + 1e-6);
        expect(v.maxY).toBeGreaterThanOrEqual(box.maxY - 1e-6);
      }),
    );
  });
});
```

Notice the two kinds of test working together:

- **Examples** pin exact numbers you can verify by hand (a 200×100 screen, world origin lands at pixel (100, 50)).
- **Properties** (`fc.property`) say things that must hold for _every_ camera: converting world→screen→world gives the same point back; zooming never moves the point under the cursor; panning moves the picture by exactly the pixels you dragged; fitting always puts the box inside the screen.

## 8.4 The Viewport (an observable camera)

The UI needs to _hold_ one current camera and be told when it changes. That is a few lines:

**`packages/view/src/viewport.ts`**

```ts
import type { BBox, Vec2 } from "@cadweb/geometry";
import { type Camera, createCamera, fitBounds, panByScreen, resizeCamera, zoomAt } from "./camera";

/**
 * A tiny observable holder for the current camera. The UI owns ONE of these; the renderer and the
 * input handlers both read and update it. Keeping it outside React/Pixi means both can share it.
 */
export class Viewport {
  #camera: Camera;
  readonly #listeners = new Set<(c: Camera) => void>();

  constructor(camera: Camera = createCamera()) {
    this.#camera = camera;
  }

  get camera(): Camera {
    return this.#camera;
  }

  subscribe(listener: (c: Camera) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  setSize(width: number, height: number): void {
    this.#set(resizeCamera(this.#camera, width, height));
  }
  panBy(dx: number, dy: number): void {
    this.#set(panByScreen(this.#camera, dx, dy));
  }
  zoomAt(screenPoint: Vec2, factor: number): void {
    this.#set(zoomAt(this.#camera, screenPoint, factor));
  }
  fit(box: BBox, paddingPx?: number): void {
    this.#set(fitBounds(this.#camera, box, paddingPx));
  }

  #set(next: Camera): void {
    if (next === this.#camera) return;
    this.#camera = next;
    for (const l of this.#listeners) l(next);
  }
}
```

**`packages/view/src/viewport.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { Viewport } from "./viewport";

describe("Viewport", () => {
  it("notifies subscribers when the camera changes, until they unsubscribe", () => {
    const vp = new Viewport();
    const zooms: number[] = [];
    const off = vp.subscribe((c) => zooms.push(c.zoom));
    vp.zoomAt([400, 300], 2);
    vp.zoomAt([400, 300], 2);
    off();
    vp.zoomAt([400, 300], 2);
    expect(zooms).toEqual([2, 4]);
    expect(vp.camera.zoom).toBe(8);
  });

  it("pans, resizes and fits", () => {
    const vp = new Viewport();
    vp.setSize(1000, 500);
    expect([vp.camera.width, vp.camera.height]).toEqual([1000, 500]);
    vp.panBy(100, 0);
    expect(vp.camera.cx).toBe(-100);
    vp.fit({ minX: 0, minY: 0, maxX: 10, maxY: 10 }, 0);
    expect([vp.camera.cx, vp.camera.cy]).toEqual([5, 5]);
  });
});
```

**`packages/view/src/index.ts`**

```ts
export * from "./camera";
export * from "./viewport";
```

## 8.5 Run it

```text
$ pnpm vitest run packages/view
RUN  v5.1.0 /home/claude/cadweb


 Test Files  2 passed (2)
      Tests  20 passed (20)
   Start at  07:13:36
   Duration  283ms (tests 66%, import 21%, transform 9%, worker 4%)
```

## 8.6 Break it on purpose

Do the **y flip** wrong, the classic bug:

**Sabotage:** in `packages/view/src/camera.ts`, change

```ts
c.height / 2 - (p[1] - c.cy) * c.zoom,
```

to

```ts
c.height / 2 + (p[1] - c.cy) * c.zoom,
```

Run `pnpm vitest run packages/view`:

```text
  × flips y: higher in the world means higher on screen (smaller screen y)
  × panning drags the drawing with the cursor
  × world -> screen -> world returns the original point
  × panning moves every point by exactly the drag distance on screen
  × the visible bounds' corners land on the screen's corners
Tests  5 failed | 15 passed (20)
```

Restore the line and the tests are green again.

Now break **zoom around the cursor** (zoom around a fixed centre instead):

**Sabotage:** in `packages/view/src/camera.ts`, change

```ts
cx: w[0] - (screenPoint[0] - c.width / 2) / zoom,
```

to

```ts
cx: c.cx,
```

Run `pnpm vitest run packages/view`:

```text
  × zoomAt keeps the world point under the cursor fixed
Tests  1 failed | 19 passed (20)
```

Restore the line and the tests are green again.

Both are caught. If you want to see why the _property_ test matters, think about the second one: an example test with the cursor exactly at the screen centre would **pass** even with this bug, because zooming around the centre _is_ zooming around the cursor in that special case. Only random cursors expose it.

## 8.7 Teach the architecture test about the new packages

> **In this repo: nothing to do.** `view` is already in `LAYERS`, and since Step 6 the architecture test discovers every package itself. The listing below is the tutorial's original test.

In Step 6 we wrote a test that enforces which package may import which. `view` may only use `geometry`. Open `packages/testing/src/architecture.test.ts` and extend the `ALLOWED` table (the new lines are `view`, `editor` and `renderer`, which you will create in the next steps):

```text
$ grep -n -B1 -A16 "const ALLOWED" packages/testing/src/architecture.test.ts
12-// Which workspace packages each package's (non-test) source may import. Everything else is forbidden.
13:const ALLOWED: Record<string, string[]> = {
14-  geometry: [],
15-  "doc-model": ["geometry"],
16-  ops: ["doc-model", "geometry"],
17-  engine: ["ops", "doc-model", "geometry"],
18-  view: ["geometry"],
19-  editor: ["engine", "ops", "doc-model", "geometry"],
20-  renderer: ["editor", "doc-model", "geometry", "view"],
21-};
22-
23-// These layers must stay headless and deterministic.
24-const HEADLESS = Object.keys(ALLOWED);
25-const FORBIDDEN_EXTERNALS = [/^react/, /^pixi/, /^node:/];
26-const FORBIDDEN_GLOBALS = [
27-  /\bwindow\./,
28-  /\bdocument\./,
29-  /\bMath\.random\(/,
```

Also make the file scan skip test-kit folders (they are _test helpers_ shipped inside a package, and are allowed to depend on `fast-check`):

```text
$ grep -n "testkit" packages/testing/src/architecture.test.ts
40:      // The testkit is test support code (it may use fast-check and @cadweb/testing), not runtime code.
41:      .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.includes("testkit"))
```

## 8.8 Checkpoint

```text
$ pnpm test && pnpm typecheck && pnpm lint
```

```text
$ pnpm vitest run packages/view packages/testing
RUN  v5.1.0 /home/claude/cadweb


 Test Files  4 passed (4)
      Tests  46 passed (46)
   Start at  07:13:39
   Duration  665ms (tests 60%, import 25%, transform 10%, worker 5%)
```

```text
$ git add -A && git commit -m "feat(view): camera math and viewport"
```

**In the repo:** `pnpm check` green, **214 tests** (41 in `view`).

**What you have:** a tested camera, and the single place where world meets screen. **Next:** make "what is under this point?" fast with a spatial index.

[← Step 7](07-recap-and-testing-handbook.md) · [Step 9: spatial index and selection →](09-spatial-index-and-selection.md)
