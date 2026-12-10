# Step 14: The web app: controller, React shell and the first real screen (`apps/web`)

**Goal:** a working CAD editor in the browser. Toolbar, drawing canvas, command bar, status bar, wheel zoom around the cursor, middle-button pan, keyboard shortcuts. You will write very little new logic, because the hard parts already exist and are tested. This step is mostly _wiring_, and the design goal is to keep the wiring so thin that it needs almost no testing.

> **Roadmap note (M2).** After this step the drawing still lives only in memory. M2 adds local-first saving in IndexedDB (no server or account needed), DXF import and export, and layer and properties panels ([roadmap](design/roadmap.md#m2-drafting-mvp)).

> **In this repo (after [Step 5½](05b-hardening.md#api-changes-for-steps-6-and-later)).** This step's code was written for the original engine API. Adapt it with the API changes table: tests use `createTestEngine`, app code passes real ids and a clock. The session must create its engine with `uuidV7Ids()` and `systemClock`, and pass it: `new Editor({ engine })`. Controller: Backspace goes to `editor.key("Backspace")` while a gesture is in progress (it takes back a polyline vertex), otherwise it deletes the selection. See [Step 12 API notes](12-editor-facade.md#api-notes-for-later-steps). Scene: keep one `SceneBuilder` in the session and build each frame with `builder.build(sceneInput(editor, viewport.camera))`; render through one `SvgRenderer` and use `renderer.last` (a mouse move then re-renders only the overlay). See [Step 13 API notes](13-scene-and-renderer.md#api-notes-for-later-steps).

## The ideas

**A thin UI, a thick core.** The React component does three things: forward DOM events to a plain object, ask that object for the current `Scene`, and display it. No geometry, no tool logic, no undo logic. If the UI is thin, bugs have nowhere to hide in it.

**The Controller: the last pure layer.** Between raw DOM events and the `Editor` sits a `Controller`. It translates _screen pixels, wheel deltas and key presses_ into `Editor` and `Viewport` calls: convert the mouse position to world units with the camera, pass `pixelSize`, treat the middle button as pan, wheel as zoom-at-cursor, Ctrl+Z as undo. It imports no DOM and no React, so the _entire input behaviour_ is unit-tested in plain Node by calling methods with numbers.

**Where each piece of state lives.**

| State                          | Owner            | Why                                                                 |
| ------------------------------ | ---------------- | ------------------------------------------------------------------- |
| the drawing                    | `Engine`         | the one source of truth, event-sourced                              |
| selection, tool, snap, preview | `Editor`         | derived interaction state                                           |
| camera (pan and zoom)          | `Viewport`       | UI state, **never** logged as an operation (panning is not an edit) |
| text in the command bar        | React `useState` | purely local to one input                                           |

This last row matters for the long-term plan: the operation log only contains _edits_. Camera moves would be noise in the data you later train on.

**`useSyncExternalStore`.** The editor and viewport live outside React and notify subscribers. React 18+ has a hook made for exactly this: you give it `subscribe` and `getSnapshot`, and it re-renders safely when the snapshot changes (without tearing during concurrent rendering). Our snapshot is just a counter that we bump on every notification, the same "cheap version token" idea as `editor.version`.

**First renderer: SVG in the DOM.** The app injects the string from `renderSvg(scene)` into a container. For a few thousand entities that is fine and has no moving parts. When a drawing grows large, you swap in a GPU adapter behind the same `Renderer` port (Step 13) without touching the editor or the controller. Because the SVG string is built by our escaping renderer, injecting it with `dangerouslySetInnerHTML` is safe here, and the code says why in a comment.

## 14.1 The Controller

**`apps/web/src/controller.ts`**

```ts
import type { Editor } from "@cadweb/editor";
import { type BBox, bboxUnion } from "@cadweb/geometry";
import { buildScene, type Scene } from "@cadweb/renderer";
import { pixelSize, screenToWorld, type Viewport } from "@cadweb/view";

export type KeyInput = { key: string; ctrl?: boolean; shift?: boolean };

/**
 * Translates raw input (screen pixels, wheel deltas, key presses) into calls on the Editor and
 * the Viewport. It has NO dependency on the DOM or React, so it is unit-tested in plain Node.
 * The React layer is just: forward events here, draw `scene()`.
 */
export class Controller {
  #panning: { x: number; y: number } | null = null;

  constructor(
    readonly editor: Editor,
    readonly viewport: Viewport,
  ) {}

  /** `button`: 0 = left (tool), 1 = middle (pan). */
  pointerDown(x: number, y: number, button = 0, shift = false): void {
    if (button === 1) {
      this.#panning = { x, y };
      return;
    }
    if (button === 0) this.#send("down", x, y, shift);
  }

  pointerMove(x: number, y: number, shift = false): void {
    if (this.#panning) {
      this.viewport.panBy(x - this.#panning.x, y - this.#panning.y);
      this.#panning = { x, y };
      return;
    }
    this.#send("move", x, y, shift);
  }

  pointerUp(x: number, y: number, button = 0, shift = false): void {
    if (button === 1) {
      this.#panning = null;
      return;
    }
    if (button === 0) this.#send("up", x, y, shift);
  }

  /** Wheel up (negative delta) zooms in, around the cursor. */
  wheel(x: number, y: number, deltaY: number): void {
    this.viewport.zoomAt([x, y], Math.exp(-deltaY * 0.0015));
  }

  /** Returns true when the key was handled (so the UI can `preventDefault`). */
  key(k: KeyInput): boolean {
    const lower = k.key.toLowerCase();
    if (k.ctrl && lower === "z") {
      if (k.shift) this.editor.redo();
      else this.editor.undo();
      return true;
    }
    if (k.ctrl && lower === "y") {
      this.editor.redo();
      return true;
    }
    if (k.key === "Delete" || k.key === "Backspace") {
      this.editor.deleteSelection();
      return true;
    }
    if (k.key === "Escape" || k.key === "Enter") {
      this.editor.key(k.key);
      return true;
    }
    return false;
  }

  /** Zoom to show every entity ("zoom extents"). Does nothing for an empty drawing. */
  fitAll(): void {
    let box: BBox | undefined;
    for (const id of Object.keys(this.editor.engine.doc.entities)) {
      const b = this.editor.index.boundsOf(id);
      if (b) box = box ? bboxUnion(box, b) : b;
    }
    if (box) this.viewport.fit(box);
  }

  scene(): Scene {
    const e = this.editor;
    return buildScene({
      doc: e.engine.doc,
      index: e.index,
      selection: e.selection.ids,
      preview: e.preview,
      snap: e.snap,
      camera: this.viewport.camera,
      gridSize: e.gridSize,
    });
  }

  #send(type: "down" | "move" | "up", x: number, y: number, shift: boolean): void {
    const camera = this.viewport.camera;
    this.editor.pointer({
      type,
      world: screenToWorld(camera, [x, y]),
      shift,
      pixelSize: pixelSize(camera),
    });
  }
}
```

Read the methods as a table of "what the user did, what we call":

| Input                        | Call                                                                                      |
| ---------------------------- | ----------------------------------------------------------------------------------------- |
| left button down, move, up   | `editor.pointer({ type, world, pixelSize })` with `world = screenToWorld(camera, [x, y])` |
| middle button drag           | `viewport.panBy(dx, dy)`                                                                  |
| wheel                        | `viewport.zoomAt(cursor, Math.exp(-deltaY * 0.0015))`                                     |
| Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y | `editor.undo()`, `editor.redo()`                                                          |
| Delete / Backspace           | `editor.deleteSelection()`                                                                |
| Escape / Enter               | `editor.key(...)`                                                                         |
| "Fit" button                 | `fitAll()`: union of every entity's bounds, then `viewport.fit(box)`                      |

Why `Math.exp` for zoom? Zooming should be **multiplicative**: each wheel notch multiplies the scale by a constant, so zooming in then out by the same amount returns exactly where you started (exp(a) * exp(-a) = 1). Adding a fixed amount would feel fast when zoomed out and glacial when zoomed in.

`key` returns `true` when it handled the key, so the UI knows when to call `preventDefault()` (stopping the browser's own Ctrl+Z) and when to leave the key alone (F5 still reloads).

## 14.2 One session

**`apps/web/src/session.ts`**

```ts
import { Editor } from "@cadweb/editor";
import { createCamera, Viewport } from "@cadweb/view";
import { Controller } from "./controller";

/** One drawing session = one editor + one viewport + the controller that connects input to them. */
export const createSession = (): Controller => {
  const editor = new Editor();
  const viewport = new Viewport(createCamera(800, 600));
  return new Controller(editor, viewport);
};
```

An `Editor`, a `Viewport` and the `Controller` joining them. That is the whole application state.

## 14.3 Tests for the Controller

**`apps/web/src/controller.test.ts`**

```ts
import { Editor } from "@cadweb/editor";
import { createCamera, screenToWorld, Viewport } from "@cadweb/view";
import { describe, expect, it } from "vitest";
import { Controller } from "./controller";

// 800 x 600 screen, zoom 1, world origin at pixel (400, 300). One pixel = one world unit.
const make = () => {
  const editor = new Editor({ gridSize: 0 });
  const viewport = new Viewport(createCamera(800, 600));
  return { editor, viewport, c: new Controller(editor, viewport) };
};
const click = (c: Controller, x: number, y: number) => {
  c.pointerMove(x, y);
  c.pointerDown(x, y);
  c.pointerUp(x, y);
};
const count = (e: Editor) => Object.keys(e.engine.doc.entities).length;

describe("Controller", () => {
  it("two clicks with the line tool draw a line in WORLD coordinates (y flipped)", () => {
    const { editor, c } = make();
    editor.setTool("line");
    click(c, 400, 300); // world (0, 0)
    click(c, 500, 200); // world (100, 100): up on screen is up in the world
    const [line] = Object.values(editor.engine.doc.entities);
    expect(line).toMatchObject({ type: "line", a: [0, 0], b: [100, 100] });
  });

  it("the middle button pans instead of drawing", () => {
    const { editor, viewport, c } = make();
    editor.setTool("line");
    c.pointerDown(100, 100, 1);
    c.pointerMove(150, 130);
    c.pointerUp(150, 130, 1);
    expect(count(editor)).toBe(0);
    // dragging right/down moved the picture right/down: the camera centre moved left/up in the world
    expect(viewport.camera.cx).toBe(-50);
    expect(viewport.camera.cy).toBe(30);
  });

  it("the wheel zooms around the cursor: the world point under it does not move", () => {
    const { viewport, c } = make();
    const cursor: [number, number] = [650, 120];
    const before = screenToWorld(viewport.camera, cursor);
    c.wheel(cursor[0], cursor[1], -300);
    expect(viewport.camera.zoom).toBeGreaterThan(1);
    const after = screenToWorld(viewport.camera, cursor);
    expect(after[0]).toBeCloseTo(before[0], 9);
    expect(after[1]).toBeCloseTo(before[1], 9);
  });

  it("keyboard shortcuts: Ctrl+Z undoes, Ctrl+Shift+Z redoes, Delete erases the selection", () => {
    const { editor, c } = make();
    editor.setTool("line");
    click(c, 400, 300);
    click(c, 500, 300);
    expect(count(editor)).toBe(1);

    expect(c.key({ key: "z", ctrl: true })).toBe(true);
    expect(count(editor)).toBe(0);
    expect(c.key({ key: "Z", ctrl: true, shift: true })).toBe(true);
    expect(count(editor)).toBe(1);

    editor.setTool("select");
    click(c, 450, 300); // click on the line
    expect(editor.selection.ids).toHaveLength(1);
    c.key({ key: "Delete" });
    expect(count(editor)).toBe(0);
  });

  it("unknown keys are not handled (so the browser keeps its own shortcuts)", () => {
    expect(make().c.key({ key: "F5" })).toBe(false);
  });

  it("fitAll frames the drawing; an empty drawing leaves the camera alone", () => {
    const { editor, viewport, c } = make();
    const start = viewport.camera;
    c.fitAll();
    expect(viewport.camera).toBe(start);

    editor.setTool("rect");
    click(c, 400, 300);
    click(c, 440, 330);
    c.fitAll();
    expect(viewport.camera.zoom).toBeGreaterThan(5);
  });

  it("scene() contains what was drawn, plus the live preview while a tool is mid-gesture", () => {
    const { editor, c } = make();
    editor.setTool("line");
    c.pointerMove(400, 300);
    c.pointerDown(400, 300);
    c.pointerMove(480, 300);
    expect(c.scene().entities).toHaveLength(0);
    expect(c.scene().ghosts).toHaveLength(1);
    c.pointerDown(480, 300);
    expect(c.scene().entities).toHaveLength(1);
    expect(c.scene().ghosts).toHaveLength(0);
  });
});
```

Look at the first test. A 800 by 600 screen at zoom 1 means the world origin is at pixel `(400, 300)`. Clicking `(400, 300)` then `(500, 200)` must draw a line from world `(0,0)` to `(100,100)`: **up on screen is up in the world**. That single assertion protects the y-flip across camera, controller, editor and tools. The others check that the middle button pans instead of drawing, that the wheel zoom keeps the world point under the cursor fixed, the keyboard shortcuts, that unknown keys are not swallowed, that "fit" does nothing for an empty drawing, and that `scene()` shows a ghost mid-gesture and a real entity after the second click.

```text
$ pnpm vitest run apps/web/src/controller.test.ts
RUN  v5.1.0 ~/cadweb

 Test Files  1 passed (1)
      Tests  7 passed (7)
```

## 14.4 Set up the app package

```text
$ mkdir -p apps/web/src apps/web/e2e
$ pnpm --filter @cadweb/web add react react-dom @cadweb/doc-model@workspace:* @cadweb/editor@workspace:* @cadweb/engine@workspace:* @cadweb/geometry@workspace:* @cadweb/renderer@workspace:* @cadweb/view@workspace:*
$ pnpm --filter @cadweb/web add -D vite @vitejs/plugin-react @types/react @types/react-dom
```

> **In this repo.** `apps/web` already exists: `package.json` (plus `test` and `typecheck` scripts), `vite.config.ts`, `index.html`, `src/main.tsx`, `tsconfig.json` (it extends `tsconfig.base.json`) and a placeholder `App.tsx` and `style.css`. Compare them with the files below and replace only `App.tsx` and `style.css`.

**`apps/web/package.json`** (the result)

**`apps/web/package.json`**

```json
{
  "name": "@cadweb/web",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "preview": "vite preview"
  },
  "dependencies": {
    "@cadweb/doc-model": "workspace:*",
    "@cadweb/editor": "workspace:*",
    "@cadweb/engine": "workspace:*",
    "@cadweb/geometry": "workspace:*",
    "@cadweb/renderer": "workspace:*",
    "@cadweb/view": "workspace:*",
    "react": "^19.3.1",
    "react-dom": "^19.3.1"
  },
  "devDependencies": {
    "@types/react": "^19.3.3",
    "@types/react-dom": "^19.3.0",
    "@vitejs/plugin-react": "^6.3.0",
    "vite": "^8.4.0"
  }
}
```

**`apps/web/vite.config.ts`**

**`apps/web/vite.config.ts`**

```ts
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [react()] });
```

**`apps/web/index.html`**

**`apps/web/index.html`**

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>cadweb</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

**`apps/web/src/main.tsx`**

**`apps/web/src/main.tsx`**

```tsx
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./style.css";

const root = document.getElementById("root");
if (!root) throw new Error("missing #root");
createRoot(root).render(<App />);
```

> **In this repo.** Skip the two root-level changes below: Turbo already typechecks `apps/web` with its own `tsconfig.json`, `pnpm dev` already starts the app, and the root `vitest.config.ts` already includes every workspace.

Two root-level changes keep everything checked together. In the root `package.json`, make `typecheck` also check the app (it has its own `tsconfig.json` with the DOM and JSX settings the headless packages deliberately lack):

```json
"typecheck": "tsc --noEmit && tsc --noEmit -p apps/web",
"dev": "pnpm --filter @cadweb/web dev",
"build": "pnpm --filter @cadweb/web build"
```

and let Vitest find the app's tests: in `vitest.config.ts` add `"apps/*/src/**/*.test.ts"` and `"apps/*/e2e/**/*.test.ts"` to `include`.

**`apps/web/tsconfig.json`**

**`apps/web/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.json",
  "compilerOptions": {
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "jsx": "react-jsx",
    "types": ["node", "vite/client"]
  },
  "include": ["src", "e2e", "vite.config.ts"]
}
```

## 14.5 The React component

**`apps/web/src/App.tsx`**

```tsx
import type { ToolId } from "@cadweb/editor";
import { renderSvg } from "@cadweb/renderer";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Controller } from "./controller";
import { createSession } from "./session";

const TOOLS: ReadonlyArray<{ id: ToolId; label: string; key: string }> = [
  { id: "select", label: "Select", key: "S" },
  { id: "line", label: "Line", key: "L" },
  { id: "circle", label: "Circle", key: "C" },
  { id: "rect", label: "Rect", key: "REC" },
  { id: "polyline", label: "Polyline", key: "PL" },
  { id: "move", label: "Move", key: "M" },
];

/** Re-render whenever the editor or the viewport changes. A counter is the cheap "version" token. */
const useSession = (session: Controller): number => {
  const store = useMemo(() => {
    let version = 0;
    return {
      subscribe: (notify: () => void) => {
        const bump = () => {
          version++;
          notify();
        };
        const offEditor = session.editor.subscribe(bump);
        const offView = session.viewport.subscribe(bump);
        return () => {
          offEditor();
          offView();
        };
      },
      snapshot: () => version,
    };
  }, [session]);
  return useSyncExternalStore(store.subscribe, store.snapshot);
};

export function App() {
  const session = useMemo(createSession, []);
  useSession(session);
  const canvas = useRef<HTMLDivElement>(null);
  const [message, setMessage] = useState("");
  const [command, setCommand] = useState("");
  const { editor, viewport } = session;

  // Keep the camera the same size as the canvas element.
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const resize = () => viewport.setSize(el.clientWidth, el.clientHeight);
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [viewport]);

  // Global keyboard shortcuts (but never steal keys from the command bar).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      const handled = session.key({ key: e.key, ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey });
      if (handled) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [session]);

  const local = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = canvas.current?.getBoundingClientRect();
    return [e.clientX - (r?.left ?? 0), e.clientY - (r?.top ?? 0)];
  };

  const scene = session.scene();
  const svg = renderSvg(scene);
  const cursor = editor.cursor;

  const submit = () => {
    const result = editor.typed(command);
    setMessage(result.message);
    setCommand("");
  };

  return (
    <div className="app">
      <div className="toolbar" role="toolbar">
        {TOOLS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={editor.toolId === t.id ? "active" : ""}
            onClick={() => editor.setTool(t.id)}
            title={`${t.label} (${t.key})`}
          >
            {t.label}
          </button>
        ))}
        <span className="spacer" />
        <button type="button" onClick={() => editor.undo()}>
          Undo
        </button>
        <button type="button" onClick={() => editor.redo()}>
          Redo
        </button>
        <button type="button" onClick={() => session.fitAll()}>
          Fit
        </button>
      </div>

      <div
        ref={canvas}
        className="canvas"
        data-testid="canvas"
        role="application"
        aria-label="drawing canvas"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          const [x, y] = local(e);
          session.pointerDown(x, y, e.button, e.shiftKey);
        }}
        onPointerMove={(e) => {
          const [x, y] = local(e);
          session.pointerMove(x, y, e.shiftKey);
        }}
        onPointerUp={(e) => {
          const [x, y] = local(e);
          session.pointerUp(x, y, e.button, e.shiftKey);
        }}
        onWheel={(e) => {
          const [x, y] = local(e);
          session.wheel(x, y, e.deltaY);
        }}
        onContextMenu={(e) => e.preventDefault()}
        // Safe: renderSvg escapes every user-supplied string (see the SVG renderer tests).
        // biome-ignore lint/security/noDangerouslySetInnerHtml: output of our own escaping renderer
        dangerouslySetInnerHTML={{ __html: svg }}
      />

      <form
        className="commandbar"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <input
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          placeholder="Command or point: L, C, REC, U, 10,20, @5,0, @10<45"
          aria-label="command bar"
        />
      </form>

      <div className="statusbar">
        <span data-testid="hint">{editor.error ?? message ?? editor.hint}</span>
        <span>{editor.hint}</span>
        <span className="spacer" />
        <span>{cursor ? `${cursor[0].toFixed(2)}, ${cursor[1].toFixed(2)}` : "-"}</span>
        <span>{editor.snap ? `snap: ${editor.snap.kind}` : ""}</span>
        <span data-testid="count">{Object.keys(editor.engine.doc.entities).length} entities</span>
      </div>
    </div>
  );
}
```

Walk through it:

1. **`useSession`** builds a tiny store whose `subscribe` listens to _both_ the editor and the viewport and bumps a counter. `useSyncExternalStore` re-renders the component when the counter changes.
2. **`useEffect` + `ResizeObserver`** keeps the camera the same size as the canvas element, so the screen-to-world math always matches what the user sees.
3. **Global shortcuts** go through the controller, but never steal keys while the command bar has focus (`e.target instanceof HTMLInputElement`).
4. **`local(e)`** converts a browser mouse event to pixels relative to the canvas (subtracting its position on the page). That is the one DOM-specific conversion; everything after it is pure.
5. The render builds the `scene`, turns it into an SVG string and injects it. The toolbar buttons call `editor.setTool`; the command bar submits to `editor.typed(...)` and shows the returned message; the status bar shows the hint, cursor coordinates, active snap kind and entity count.

**`apps/web/src/style.css`**

**`apps/web/src/style.css`**

```css
* {
  box-sizing: border-box;
}
html,
body,
#root {
  height: 100%;
  margin: 0;
}
body {
  background: #14161a;
  color: #d7dae0;
  font:
    13px system-ui,
    sans-serif;
}
.app {
  display: grid;
  grid-template-rows: auto 1fr auto auto;
  height: 100%;
}
.toolbar,
.statusbar {
  display: flex;
  gap: 6px;
  align-items: center;
  padding: 6px 8px;
  background: #1b1e24;
}
.statusbar {
  gap: 16px;
  color: #9aa1ad;
  font-variant-numeric: tabular-nums;
}
.spacer {
  flex: 1;
}
button {
  background: #262a32;
  color: inherit;
  border: 1px solid #343a45;
  border-radius: 4px;
  padding: 4px 10px;
  cursor: pointer;
}
button.active {
  background: #2f6fb5;
  border-color: #4da3ff;
}
.canvas {
  position: relative;
  overflow: hidden;
  cursor: crosshair;
  touch-action: none;
  user-select: none;
}
.canvas svg {
  display: block;
  width: 100%;
  height: 100%;
}
.commandbar {
  padding: 6px 8px;
  background: #1b1e24;
}
.commandbar input {
  width: 100%;
  background: #101216;
  color: inherit;
  border: 1px solid #343a45;
  border-radius: 4px;
  padding: 6px 8px;
  font:
    13px ui-monospace,
    monospace;
}
```

## 14.6 Run it

```text
$ pnpm dev
```

Open the printed URL (normally `http://localhost:5173`). Try this exact sequence:

1. Type `L` in the command bar, press Enter. The status bar says what the Line tool wants.
2. Click twice on the canvas. A line appears; the status bar says `1 entities`.
3. Click `Circle`, click a centre, move the mouse (a dashed yellow ghost follows), click again.
4. Move the cursor near the end of your line: a snap marker appears and the coordinates jump onto the endpoint.
5. Click `Select`, click the line (it turns blue), press Delete, then Ctrl+Z (it returns).
6. Scroll the wheel (zoom around the cursor), drag with the middle button (pan), zoom far out and watch the grid coarsen instead of smearing.
7. Type `0,0`, Enter with the Line tool, then `@10<45`, Enter: a line of length 10 at 45 degrees.

Build for production to be sure it compiles to static files:

```text
$ pnpm build
```

## 14.7 Break it on purpose

Reverse the wheel direction:

**Sabotage:** in `apps/web/src/controller.ts`, change

```ts
Math.exp(-deltaY * 0.0015);
```

to

```ts
Math.exp(deltaY * 0.0015);
```

Run `pnpm vitest run apps/web/src`:

```text
  × the wheel zooms around the cursor: the world point under it does not move
Tests  1 failed | 6 passed (7)
```

Restore the line and the tests are green again.

Flip the pan direction:

**Sabotage:** in `apps/web/src/controller.ts`, change

```ts
this.viewport.panBy(x - this.#panning.x, y - this.#panning.y);
```

to

```ts
this.viewport.panBy(this.#panning.x - x, this.#panning.y - y);
```

Run `pnpm vitest run apps/web/src`:

```text
  × the middle button pans instead of drawing
Tests  1 failed | 6 passed (7)
```

Restore the line and the tests are green again.

Make Ctrl+Z ignore Shift (so redo never works):

**Sabotage:** in `apps/web/src/controller.ts`, change

```ts
if (k.shift) this.editor.redo();
```

to

```ts
if (false) this.editor.redo();
```

Run `pnpm vitest run apps/web/src`:

```text
  × keyboard shortcuts: Ctrl+Z undoes, Ctrl+Shift+Z redoes, Delete erases the selection
Tests  1 failed | 6 passed (7)
```

Restore the line and the tests are green again.

## 14.8 Checkpoint

```text
$ pnpm test && pnpm typecheck && pnpm lint
$ git add -A && git commit -m "feat(web): controller and React app"
```

**What you have:** a real, interactive 2D CAD editor in the browser, with every behaviour of the input layer covered by Node-only tests. **Next:** the one kind of test Node cannot do: opening the real app in a real browser.

[← Step 13](13-scene-and-renderer.md) · [Step 15: browser smoke test →](15-browser-test.md)
