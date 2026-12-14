import { completions, OSNAP_OFF, type ShellAction } from "@cadweb/commands";
import { layerThawed } from "@cadweb/doc-model";
import type { Editor } from "@cadweb/editor";
import { type BBox, bboxUnion } from "@cadweb/geometry";
import { type Scene, SceneBuilder, SvgRenderer, sceneInput } from "@cadweb/renderer";
import { type Camera, pixelSize, screenToWorld, type Viewport, worldToScreen } from "@cadweb/view";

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
  readonly theme: Theme;
  /** Dynamic input (DYNMODE): the prompt at the cursor, in screen pixels; null when off or idle. */
  readonly tooltip: { readonly x: number; readonly y: number; readonly text: string } | null;
};

/** COLORTHEME 0, 1, 2. */
export const THEMES = ["dark", "light", "contrast"] as const;
export type Theme = (typeof THEMES)[number];

/** One right-click menu entry: typed input (so the transcript shows it), or a view action. */
export type MenuItem = {
  readonly label: string;
  readonly input: readonly string[];
  /** Typed into the running command (a one-off snap), instead of cancelling it first. */
  readonly within?: boolean;
};

/** ZOOM Previous remembers this many views, as the reference does. */
export const ZOOM_HISTORY = 10;

/** The status-bar toggles and their function keys, in the reference's order. */
export const TOGGLES = [
  { id: "GRID", key: "F7", title: "Grid display (F7)" },
  { id: "SNAP", key: "F9", title: "Snap to the snap grid (F9)" },
  { id: "ORTHO", key: "F8", title: "Ortho mode (F8)" },
  { id: "POLAR", key: "F10", title: "Polar tracking (F10)" },
  { id: "OSNAP", key: "F3", title: "Object snap (F3)" },
  { id: "OTRACK", key: "F11", title: "Object snap tracking (F11)" },
  { id: "DYN", key: "F12", title: "Dynamic input (F12)" },
] as const;

/** The cursor rests this long on a snap point to acquire it for tracking, as in the reference. */
export const DWELL_MS = 400;

/** Shift + right click while picking a point: the one-off object snaps and point modifiers. */
export const OSNAP_MENU: readonly MenuItem[] = [
  ["Temporary track point", "_TK"],
  ["From", "_FROM"],
  ["Mid Between 2 Points", "_M2P"],
  ["Endpoint", "_END"],
  ["Midpoint", "_MID"],
  ["Intersection", "_INT"],
  ["Apparent Intersect", "_APP"],
  ["Extension", "_EXT"],
  ["Center", "_CEN"],
  ["Geometric Center", "_GCE"],
  ["Quadrant", "_QUA"],
  ["Tangent", "_TAN"],
  ["Perpendicular", "_PER"],
  ["Parallel", "_PAR"],
  ["Node", "_NOD"],
  ["Insert", "_INS"],
  ["Nearest", "_NEA"],
  ["None", "_NON"],
].map(([label, input]) => ({ label: label as string, input: [input as string], within: true }));
export type Toggle = (typeof TOGGLES)[number]["id"];

const POLAR_BIT = 8;
const OTRACK_BIT = 16;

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
  /** The last pointer position in screen pixels, for the dynamic input tooltip. */
  #at: [number, number] | null = null;
  #dwell: ReturnType<typeof setTimeout> | null = null;
  /** A ribbon macro waiting at a `\\` for the user's answer, and the transcript length then. */
  #macro: string[] = [];
  #macroAt = 0;
  readonly #builder = new SceneBuilder();
  readonly #renderer = new SvgRenderer();
  readonly #views: Camera[] = [];
  /** What the app does for files and palettes (Documents and the workspace set it). */
  app: ((action: ShellAction) => boolean) | null = null;

  constructor(
    readonly editor: Editor,
    readonly viewport: Viewport,
  ) {
    editor.shell = (action) => this.#shell(action);
  }

  /** ZOOM is the view's own; files and palettes go to the app. */
  #shell(action: ShellAction): boolean {
    if (action.do !== "zoom") return this.app?.(action) ?? false;
    if ("to" in action && action.to === "previous") {
      const prev = this.#views.pop();
      if (!prev) return false;
      this.viewport.setCamera(prev);
      return true;
    }
    const before = this.viewport.camera;
    if ("to" in action) this.fitAll();
    else if ("window" in action) this.viewport.fit(action.window, 0);
    else this.viewport.zoomAt([before.width / 2, before.height / 2], action.scale);
    if (this.viewport.camera !== before) {
      this.#views.push(before);
      if (this.#views.length > ZOOM_HISTORY) this.#views.shift();
    }
    return true;
  }

  /**
   * The right-click menu. Null while a command runs: then right click is Enter, as before.
   * Idle it offers what students reach for, as the reference's default shortcut menu does.
   */
  contextMenu(shift = false): MenuItem[] | null {
    const e = this.editor;
    if (shift && e.runtime.wantsPoint) return [...OSNAP_MENU];
    if (e.busy) return null;
    const items: MenuItem[] = [];
    const last = e.runtime.lastCommand;
    if (last) items.push({ label: `Repeat ${last}`, input: [""] });
    if (e.selection.ids.length > 0)
      items.push(
        { label: "Erase", input: ["_ERASE"] },
        { label: "Move", input: ["_MOVE"] },
        { label: "Match Properties", input: ["_MATCHPROP"] },
        { label: "Properties", input: ["_PROPERTIES"] },
        { label: "Deselect All", input: [] },
      );
    if (e.engine.canUndo) items.push({ label: "Undo", input: ["_U"] });
    items.push({ label: "Zoom Extents", input: ["_ZOOM", "_E"] });
    return items;
  }

  /** A context-menu choice. Deselect has no command: it is the selection's own. */
  choose(item: MenuItem): void {
    if (item.input.length === 0) this.editor.selection.clear();
    else if (item.within) for (const t of item.input) this.submit(t);
    else this.run(item.input);
  }

  // ---- pointer ----

  pointerDown(x: number, y: number, button: Button = 0, shift = false): void {
    // Middle button, or Space + left (trackpads have no middle button): pan, never draw.
    if (button === 1 || (button === 0 && this.#spaceHeld)) {
      this.#pan = { x, y, button };
      if (button === 0) this.#spacePanned = true;
      return;
    }
    this.#message = null;
    // Right click finishes a command (a polyline) without the keyboard; idle it opens the menu.
    // Shift + right click while picking a point opens the object snap menu instead.
    if (button === 2) {
      if (this.editor.busy && !(shift && this.editor.runtime.wantsPoint)) this.editor.key("Enter");
    } else if (button === 0) this.#send("down", x, y, shift);
    this.#resume();
  }

  pointerMove(x: number, y: number, shift = false): void {
    if (this.#pan) {
      this.viewport.panBy(x - this.#pan.x, y - this.#pan.y);
      this.#pan = { ...this.#pan, x, y };
      return;
    }
    this.#at = [x, y];
    this.#send("move", x, y, shift);
    // Resting on a snap point acquires it for tracking. The timer is the app's clock, not the core's.
    if (this.#dwell) clearTimeout(this.#dwell);
    this.#dwell = this.editor.snap ? setTimeout(() => this.editor.dwell(), DWELL_MS) : null;
  }

  /** Shift pressed or released with the cursor still: redraw so the preview shows the ortho flip now. */
  shift(held: boolean): void {
    if (this.#at && !this.#pan) this.#send("move", this.#at[0], this.#at[1], held);
  }

  pointerUp(x: number, y: number, button: Button = 0, shift = false): void {
    if (this.#pan) {
      if (button === this.#pan.button) this.#pan = null;
      return;
    }
    if (button === 0) this.#send("up", x, y, shift);
    this.#resume();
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
    if (k.key === " " && k.shift && this.editor.cycle()) return true; // selection cycling
    if (k.key === "Tab" && !k.ctrl && !k.alt && this.editor.cycleSnap()) return true;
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
      if (k.key === "Escape") this.#macro = [];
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
  /** `atCursor`: typed over the drawing, in the dynamic input tooltip (relative second points). */
  submit(text: string, atCursor = false): void {
    const dynamic = atCursor && (this.editor.vars.num("DYNMODE") & 1) === 1;
    this.#message = this.editor.typed(text, { dynamic }).message;
    this.#resume();
  }

  /**
   * A ribbon or toolbar button: cancel what is running (the reference's `^C^C`), then type the
   * button's input. A click is typing, so the transcript and the agent see the same thing.
   */
  run(input: readonly string[]): void {
    if (this.editor.busy) this.editor.key("Escape");
    this.#feed([...input]);
  }

  /** Type a macro's items; at `\\` wait for the user's answer (the reference's menu macros). */
  #feed(items: string[]): void {
    this.#macro = [];
    for (let t = items.shift(); t !== undefined; t = items.shift()) {
      if (t === "\\") {
        this.#macro = items;
        this.#macroAt = this.editor.history.length;
        return;
      }
      this.#message = this.editor.typed(t).message;
    }
  }

  /** The user answered (a new transcript line): the waiting macro goes on; a finished command drops it. */
  #resume(): void {
    if (this.#macro.length === 0) return;
    if (!this.editor.busy) this.#macro = [];
    else if (this.editor.history.length > this.#macroAt) this.#feed(this.#macro);
  }

  /** Autocomplete for the command line: the commands and variables `text` is the start of. */
  complete(text: string): string[] {
    return this.editor.busy ? [] : completions(this.editor.commands, text);
  }

  // ---- settings ----

  /**
   * Flip a status-bar toggle. OSNAP keeps the chosen snaps and flips the reference's "off" bit.
   * Ortho and polar exclude each other, as in the reference: turning one on turns the other off.
   */
  toggle(id: Toggle): void {
    const v = this.editor.vars;
    const autosnap = (bit: number, on: boolean) =>
      v.set("AUTOSNAP", on ? v.num("AUTOSNAP") | bit : v.num("AUTOSNAP") & ~bit);
    if (id === "OSNAP") v.set("OSMODE", v.num("OSMODE") ^ OSNAP_OFF);
    else if (id === "ORTHO") {
      const on = v.num("ORTHOMODE") === 0;
      v.set("ORTHOMODE", on ? 1 : 0);
      if (on) autosnap(POLAR_BIT, false);
    } else if (id === "POLAR") {
      const on = (v.num("AUTOSNAP") & POLAR_BIT) === 0;
      autosnap(POLAR_BIT, on);
      if (on) v.set("ORTHOMODE", 0);
    } else if (id === "OTRACK") autosnap(OTRACK_BIT, (v.num("AUTOSNAP") & OTRACK_BIT) === 0);
    else if (id === "DYN") v.set("DYNMODE", v.num("DYNMODE") === 0 ? 3 : 0);
    else {
      const name = id === "GRID" ? "GRIDMODE" : "SNAPMODE";
      v.set(name, 1 - v.num(name));
    }
  }

  /** Dark ↔ light; from high contrast back to dark. */
  toggleTheme(): void {
    this.editor.vars.set("COLORTHEME", this.editor.vars.num("COLORTHEME") === 0 ? 1 : 0);
  }
  setTheme(theme: Theme): void {
    this.editor.vars.set("COLORTHEME", THEMES.indexOf(theme));
  }

  // ---- view ----

  /** Zoom to show every entity not frozen, construction lines aside ("zoom extents"). Does nothing for an empty drawing. */
  fitAll(): void {
    let box: BBox | undefined;
    const doc = this.editor.engine.doc;
    for (const id of doc.entities.ids()) {
      if (!layerThawed(doc, doc.entities.get(id)?.layerId ?? "")) continue;
      const b = this.editor.index.boundsOf(id);
      // XLINE and RAY are left out of the extents, as in the reference
      if (
        b &&
        Math.max(Math.abs(b.minX), Math.abs(b.maxX), Math.abs(b.minY), Math.abs(b.maxY)) < 1e99
      )
        box = box ? bboxUnion(box, b) : b;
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
        ORTHO: e.vars.num("ORTHOMODE") === 1,
        POLAR: (e.vars.num("AUTOSNAP") & POLAR_BIT) !== 0,
        OSNAP: (e.vars.num("OSMODE") & OSNAP_OFF) === 0 && e.vars.num("OSMODE") !== 0,
        OTRACK: (e.vars.num("AUTOSNAP") & OTRACK_BIT) !== 0,
        DYN: e.vars.num("DYNMODE") !== 0,
      },
      theme: THEMES[e.vars.num("COLORTHEME")] ?? "dark",
      tooltip: e.busy && this.#at && e.vars.num("DYNMODE") !== 0 ? this.#tooltipAt(e.hint) : null,
    };
  }

  /** At the snapped point when there is one: the snap's own label hangs there, and they must not overlap. */
  #tooltipAt(text: string): { x: number; y: number; text: string } | null {
    const snap = this.editor.snap;
    const [x, y] = snap ? worldToScreen(this.viewport.camera, snap.point) : (this.#at ?? [0, 0]);
    return { x, y, text };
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
