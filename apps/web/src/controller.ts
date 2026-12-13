import { completions, OSNAP_OFF } from "@cadweb/commands";
import type { Editor } from "@cadweb/editor";
import { type BBox, bboxUnion } from "@cadweb/geometry";
import { type Scene, SceneBuilder, SvgRenderer, sceneInput } from "@cadweb/renderer";
import { pixelSize, screenToWorld, type Viewport } from "@cadweb/view";

export type KeyInput = { key: string; ctrl?: boolean; shift?: boolean; alt?: boolean };

/** `button`: 0 = left (tool), 1 = middle (pan), 2 = right (Enter, like AutoCAD). */
export type Button = number;

/** What the status bar shows. Computed, so the React layer only prints it. */
export type Status = {
  /** What the active tool wants next ("pick the first point"). */
  readonly prompt: string;
  /** An error, or feedback from the last command ("deleted 3"); cleared by the next click or key. */
  readonly message: string | null;
  readonly cursor: string;
  readonly snap: string | null;
  readonly count: string;
  /** The prompt's `[options]`, clickable. */
  readonly options: readonly string[];
  /** The last lines of the command-line transcript (F2 shows all of `editor.history`). */
  readonly history: readonly string[];
  /** Status-bar toggles, read from their system variables (no second source of truth). */
  readonly toggles: Readonly<Record<Toggle, boolean>>;
  readonly theme: "dark" | "light";
};

/** The status-bar toggles and their function keys, in the reference's order. */
export const TOGGLES = [
  { id: "GRID", key: "F7", title: "Grid display (F7)" },
  { id: "SNAP", key: "F9", title: "Snap to the snap grid (F9)" },
  { id: "OSNAP", key: "F3", title: "Object snap (F3)" },
] as const;
export type Toggle = (typeof TOGGLES)[number]["id"];

/** How many transcript lines the command line shows above the prompt. */
export const HISTORY_LINES = 3;

/** Wheel deltas come in pixels, lines (Firefox with a mouse) or pages: convert to pixels. */
export const WHEEL_LINE_PX = 40;
export const WHEEL_PAGE_PX = 800;
/** One event never zooms by more than this many pixels' worth (a flung trackpad, a bad driver). */
export const WHEEL_MAX_PX = 500;
/** Zoom per wheel pixel: one 120 px notch zooms by e^0.18 = 1.2. */
export const ZOOM_PER_PX = 0.0015;

/**
 * The zoom factor for one wheel event. Multiplicative (exp), so in-then-out returns exactly to
 * the start. `deltaMode` is the DOM's: 0 pixels, 1 lines, 2 pages.
 */
export const wheelFactor = (deltaY: number, deltaMode = 0): number => {
  const unit = deltaMode === 1 ? WHEEL_LINE_PX : deltaMode === 2 ? WHEEL_PAGE_PX : 1;
  const px = Math.max(-WHEEL_MAX_PX, Math.min(WHEEL_MAX_PX, deltaY * unit));
  return Number.isFinite(px) ? Math.exp(-px * ZOOM_PER_PX) : 1;
};

/**
 * Does this key, pressed over the drawing, start typing a command? Printable characters do, as in
 * the reference: type `L` Enter without clicking the command bar first. Space doesn't (a tap is
 * Enter, a hold pans), and neither do shortcuts with Ctrl or Alt.
 */
export const opensCommandBar = (k: KeyInput): boolean =>
  k.key.length === 1 && k.key !== " " && !k.ctrl && !k.alt;

/**
 * Translates raw input (screen pixels, wheel deltas, key presses) into calls on the Editor and the
 * Viewport, and turns their state into what the screen shows (`frame`, `status`). It has NO
 * dependency on the DOM or React, so the whole input behaviour is unit-tested in plain Node.
 * The React layer only forwards events here and prints the results.
 */
export class Controller {
  /** A pan in progress: the last pointer position and the button that started it. */
  #pan: { x: number; y: number; button: Button } | null = null;
  #spaceHeld = false;
  /** Did the Space hold pan? Then its release is not Enter. */
  #spacePanned = false;
  #message: string | null = null;
  readonly #builder = new SceneBuilder();
  readonly #renderer = new SvgRenderer();

  constructor(
    readonly editor: Editor,
    readonly viewport: Viewport,
  ) {}

  // ---- pointer ----

  pointerDown(x: number, y: number, button: Button = 0, shift = false): void {
    // Middle button, or Space + left (trackpads have no middle button): pan, never draw.
    if (button === 1 || (button === 0 && this.#spaceHeld)) {
      this.#pan = { x, y, button };
      if (button === 0) this.#spacePanned = true;
      return;
    }
    this.#message = null;
    if (button === 2)
      this.editor.key("Enter"); // finish a polyline without the keyboard
    else if (button === 0) this.#send("down", x, y, shift);
  }

  pointerMove(x: number, y: number, shift = false): void {
    if (this.#pan) {
      this.viewport.panBy(x - this.#pan.x, y - this.#pan.y);
      this.#pan = { ...this.#pan, x, y };
      return;
    }
    this.#send("move", x, y, shift);
  }

  pointerUp(x: number, y: number, button: Button = 0, shift = false): void {
    if (this.#pan) {
      if (button === this.#pan.button) this.#pan = null;
      return;
    }
    if (button === 0) this.#send("up", x, y, shift);
  }

  /** The browser took the pointer away (alt-tab, touch scroll): never leave a pan stuck on. */
  pointerCancel(): void {
    this.#pan = null;
    this.#spaceHeld = false;
  }

  /** Wheel up (negative delta) zooms in, around the cursor. */
  wheel(x: number, y: number, deltaY: number, deltaMode = 0): void {
    this.viewport.zoomAt([x, y], wheelFactor(deltaY, deltaMode));
  }

  // ---- keyboard ----

  /** Returns true when the key was handled, so the UI can `preventDefault`. */
  key(k: KeyInput): boolean {
    const lower = k.key.toLowerCase();
    const toggle = TOGGLES.find((t) => t.key === k.key);
    if (toggle && !k.ctrl && !k.alt) {
      this.toggle(toggle.id);
      return true;
    }
    if (k.key === " ") {
      // held: left-drag pans (and the page must not scroll); a tap is Enter, on release
      if (!this.#spaceHeld) this.#spacePanned = false;
      this.#spaceHeld = true;
      return true;
    }
    if (k.ctrl && lower === "z") {
      this.#message = null;
      if (k.shift) this.editor.redo();
      else this.editor.undo();
      return true;
    }
    if (k.ctrl && lower === "y") {
      this.#message = null;
      this.editor.redo();
      return true;
    }
    if (k.key === "Delete" || (k.key === "Backspace" && !this.editor.busy)) {
      // Feedback for the student: "deleted 3 (1 on locked layers kept)".
      this.#message = this.editor.eraseSelection();
      return true;
    }
    if (k.key === "Escape" || k.key === "Enter" || k.key === "Backspace") {
      // Backspace while busy: the command's Undo (the last segment or vertex), not delete walls.
      this.#message = null;
      this.editor.key(k.key);
      return true;
    }
    return false;
  }

  keyUp(k: KeyInput): void {
    if (k.key !== " " || !this.#spaceHeld) return;
    this.#spaceHeld = false;
    // Space is Enter, as in the reference: finish, accept the default, repeat the last command.
    if (!this.#spacePanned) this.submit("");
  }

  /**
   * The command line, and a click on one of its `[options]`. Empty is Enter (finish, accept the
   * default, or repeat the last command); anything else is a command, a point, a value or an
   * option, and its answer is shown until the next click or key.
   */
  submit(text: string): void {
    this.#message = this.editor.typed(text).message;
  }

  /**
   * A ribbon or toolbar button: cancel what is running (the reference's `^C^C`), then type the
   * button's input. A click is typing, so the transcript and the agent see the same thing.
   */
  run(input: readonly string[]): void {
    if (this.editor.busy) this.editor.key("Escape");
    for (const t of input) this.submit(t);
  }

  /** Autocomplete for the command line: the commands and variables `text` is the start of. */
  complete(text: string): string[] {
    return this.editor.busy ? [] : completions(this.editor.commands, text);
  }

  // ---- settings ----

  /** Flip a status-bar toggle. OSNAP keeps the chosen snaps and flips the reference's "off" bit. */
  toggle(id: Toggle): void {
    const v = this.editor.vars;
    if (id === "OSNAP") v.set("OSMODE", v.num("OSMODE") ^ OSNAP_OFF);
    else {
      const name = id === "GRID" ? "GRIDMODE" : "SNAPMODE";
      v.set(name, 1 - v.num(name));
    }
  }

  toggleTheme(): void {
    this.editor.vars.set("COLORTHEME", 1 - this.editor.vars.num("COLORTHEME"));
  }

  // ---- view ----

  /** Zoom to show every entity ("zoom extents"). Does nothing for an empty drawing. */
  fitAll(): void {
    let box: BBox | undefined;
    for (const id of Object.keys(this.editor.engine.doc.entities)) {
      const b = this.editor.index.boundsOf(id);
      if (b) box = box ? bboxUnion(box, b) : b;
    }
    if (box) this.viewport.fit(box);
  }

  /**
   * This frame's scene and SVG. One SceneBuilder and one SvgRenderer for the whole session: a
   * mouse move reuses the entity list and its markup, and only the overlay is redrawn (Step 13).
   */
  frame(): { scene: Scene; svg: string } {
    const scene = this.#builder.build(sceneInput(this.editor, this.viewport.camera));
    this.#renderer.render(scene);
    return { scene, svg: this.#renderer.last };
  }

  status(): Status {
    const e = this.editor;
    const prompt = e.hint;
    const message = e.error ?? (this.#message !== prompt ? this.#message : null);
    const n = e.index.size; // O(1); Object.keys(doc.entities) was 15.6 ms at 100k, every frame
    return {
      prompt,
      message,
      cursor: e.cursor ? `${e.cursor[0].toFixed(2)}, ${e.cursor[1].toFixed(2)}` : "-",
      snap: e.snap ? `snap: ${e.snap.kind}` : null,
      count: `${n} ${n === 1 ? "entity" : "entities"}`,
      options: e.options,
      history: e.history.slice(-HISTORY_LINES),
      toggles: {
        GRID: e.vars.num("GRIDMODE") === 1,
        SNAP: e.vars.num("SNAPMODE") === 1,
        OSNAP: (e.vars.num("OSMODE") & OSNAP_OFF) === 0 && e.vars.num("OSMODE") !== 0,
      },
      theme: e.vars.num("COLORTHEME") === 1 ? "light" : "dark",
    };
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
