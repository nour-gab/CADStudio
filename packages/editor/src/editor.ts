import { DEFAULT_LAYER_ID, type EntityRegistry } from "@cadweb/doc-model";
import { type Command, deleteEntities, type Engine } from "@cadweb/engine";
import type { Vec2 } from "@cadweb/geometry";
import { formatOpError, OpError, type Pick, type PickVia } from "@cadweb/ops";
import { resolveAlias } from "./aliases";
import { editableIds } from "./editable";
import { Selection } from "./selection";
import { Snapper } from "./snap/snapper";
import type { SnapResult } from "./snap/types";
import { SpatialIndex } from "./spatial/spatial-index";
import { type AnyTool, tools } from "./tools";
import {
  NO_PREVIEW,
  type Preview,
  type ToolContext,
  type ToolId,
  type ToolInput,
  type ToolResult,
} from "./tools/types";
import { parseTypedPoint } from "./typed-input";

export type EditorOptions = {
  /**
   * Required, like the engine's own ports: the app passes one built with uuidV7Ids() and
   * systemClock, tests pass createTestEngine(). The editor never invents a clock or ids.
   */
  engine: Engine;
  snapper?: Snapper;
  /** Grid spacing in drawing units. 0 turns the grid snap off. */
  gridSize?: number;
  /** How close (in screen pixels) the cursor must be to snap to or select something. */
  tolerancePx?: number;
};

export type PointerEventInput = {
  type: "down" | "move" | "up";
  /** Cursor position in WORLD units (the UI converts from screen using the camera). */
  world: Vec2;
  shift?: boolean;
  /** World units per screen pixel at the moment of the event (see `pixelSize(camera)`). */
  pixelSize: number;
};

export type TypedResult = { ok: boolean; message: string };

/** A point given to the active tool during the current gesture, and how it was obtained. */
type GesturePick = { point: Vec2; via: PickVia; refs: readonly string[] };

/** Every [x, y] inside command args, with its path: where picks can attach (ADR 0013). */
const pointPaths = (
  v: unknown,
  path: (string | number)[] = [],
): Array<[(string | number)[], Vec2]> => {
  if (Array.isArray(v)) {
    if (v.length === 2 && typeof v[0] === "number" && typeof v[1] === "number") {
      return [[path, v as unknown as Vec2]];
    }
    return v.flatMap((x, i) => pointPaths(x, [...path, i]));
  }
  if (v !== null && typeof v === "object") {
    return Object.entries(v).flatMap(([k, x]) => pointPaths(x, [...path, k]));
  }
  return [];
};

/**
 * The editor is the conductor. It owns the selection, the spatial index, the snapper and the active
 * tool around ONE engine, and it is the only thing the UI talks to. It contains no drawing code and
 * no DOM code, so the whole interaction layer runs (and is tested) headlessly.
 */
export class Editor {
  readonly engine: Engine;
  readonly selection = new Selection();
  readonly index: SpatialIndex;
  readonly snapper: Snapper;
  gridSize: number;
  readonly tolerancePx: number;
  readonly #registry: EntityRegistry;

  #tool: AnyTool = tools.select;
  #state: { phase: string } = tools.select.initial();
  #layerId: string = DEFAULT_LAYER_ID;
  #cursor: Vec2 | null = null;
  #snap: SnapResult | null = null;
  #pixelSize = 1;
  #lastPoint: Vec2 = [0, 0];
  #picks: GesturePick[] = [];
  #error: string | null = null;
  #version = 0;
  #depth = 0;
  #dirty = false;
  #memo: { preview?: Preview; hint?: string } = {};
  readonly #listeners = new Set<() => void>();

  constructor(opts: EditorOptions) {
    this.engine = opts.engine;
    // One registry for building, indexing and snapping: the engine's.
    this.#registry = opts.engine.registry;
    this.snapper = opts.snapper ?? new Snapper();
    this.gridSize = opts.gridSize ?? 10;
    this.tolerancePx = opts.tolerancePx ?? 8;
    this.index = new SpatialIndex(this.#registry);
    this.index.rebuild(this.engine.doc);

    // Every commit (a tool, undo, redo, the agent, code) keeps the read models in step.
    // Batched: a commit from outside (the agent, a layer panel) is still ONE notification.
    this.engine.subscribe(({ record, doc }) =>
      this.#batch(() => {
        this.index.applyCommit(record, doc);
        this.selection.prune(doc);
        this.#changed();
      }),
    );
    this.selection.subscribe(() => this.#changed());
  }

  // ---- read side: what the UI draws and shows ----
  get toolId(): ToolId {
    return this.#tool.id;
  }
  get phase(): string {
    return this.#state.phase;
  }
  /**
   * Is a gesture in progress (a polyline's vertices, a line's first point)? The UI routes keys by
   * it: Backspace takes back a vertex while busy and deletes the selection when not.
   */
  get busy(): boolean {
    return this.#midGesture();
  }
  /** The layer new entities go on. Falls back to layer 0 if it disappears (undo, agent). */
  get layerId(): string {
    return this.engine.doc.layers[this.#layerId] ? this.#layerId : DEFAULT_LAYER_ID;
  }
  get hint(): string {
    this.#memo.hint ??= this.#tool.hint(this.#state, this.#context());
    return this.#memo.hint;
  }
  get cursor(): Vec2 | null {
    return this.#cursor;
  }
  get snap(): SnapResult | null {
    return this.#snap;
  }
  get error(): string | null {
    return this.#error;
  }
  /** Increases once per change. Cheap "did anything change?" token for UI frameworks. */
  get version(): number {
    return this.#version;
  }
  /**
   * Computed on demand and cached until the next change: the UI may read it several times per
   * frame (scene, status bar), and a big move preview is a dry run of thousands of entities.
   */
  get preview(): Preview {
    this.#memo.preview ??= this.#cursor
      ? this.#tool.preview(this.#state, this.#cursor, this.#context())
      : NO_PREVIEW;
    return this.#memo.preview;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  // ---- write side: what the UI tells us. Each call notifies at most ONCE. ----
  setTool(id: ToolId): void {
    this.#batch(() => {
      this.#tool = tools[id];
      this.#state = this.#tool.initial();
      this.#picks = [];
      this.#error = null;
      this.#changed();
    });
  }

  setLayer(layerId: string): boolean {
    if (!this.engine.doc.layers[layerId]) return false;
    this.#batch(() => {
      this.#layerId = layerId;
      this.#changed();
    });
    return true;
  }

  pointer(input: PointerEventInput): void {
    this.#batch(() => {
      this.#pixelSize = input.pixelSize;
      const snap = this.#tool.snaps
        ? this.snapper.snap({
            cursor: input.world,
            tolerance: this.tolerancePx * input.pixelSize,
            doc: this.engine.doc,
            index: this.index,
            registry: this.#registry,
            gridSize: this.gridSize,
          })
        : null;
      const point = snap?.point ?? input.world;
      this.#snap = snap;
      this.#cursor = point;
      if (input.type === "down") {
        this.#lastPoint = point;
        this.#picks.push({ point, via: snap?.kind ?? "free", refs: snap?.refs ?? [] });
      }
      this.#dispatch({ type: input.type, point, raw: input.world, shift: input.shift ?? false });
    });
  }

  key(key: string): void {
    this.#batch(() => this.#dispatch({ type: "key", key }));
  }

  /**
   * Undo never reaches past an unfinished gesture: mid-polyline it takes back the last vertex,
   * mid-line it drops the first point (AutoCAD's "U" inside a command). Only an idle tool undoes
   * the drawing, so a student drawing a polyline never silently undoes the wall drawn before it.
   */
  undo(): "gesture" | "drawing" | "nothing" {
    let what: "gesture" | "drawing" | "nothing" = "nothing";
    this.#batch(() => {
      if (this.#midGesture()) {
        const back = this.#tool.reduce(
          this.#state,
          { type: "key", key: "Backspace" },
          this.#context(),
        );
        this.#dispatch({ type: "key", key: back.state === this.#state ? "Escape" : "Backspace" });
        what = "gesture";
      } else if (this.engine.canUndo && this.#guard(() => this.engine.undo())) {
        what = "drawing";
      }
    });
    return what;
  }

  redo(): void {
    this.#batch(() => this.#guard(() => this.engine.redo()));
  }

  /** Deletes the selected entities that may be edited (not on locked layers). Returns how many. */
  deleteSelection(): number {
    let n = 0;
    this.#batch(() => {
      const ids = editableIds(this.selection.ids, this.engine.doc);
      if (ids.length && this.#guard(() => this.engine.execute(deleteEntities({ ids }))))
        n = ids.length;
    });
    return n;
  }

  /** The command bar: a typed point ("10,20", "@5,0", "@10<45", "@") or a command alias ("L", "undo"). */
  typed(text: string): TypedResult {
    const raw = text.trim();
    if (!raw) return { ok: false, message: "type a command or a point" };
    let result: TypedResult = { ok: false, message: "" };
    this.#batch(() => {
      result = this.#typed(raw);
    });
    return result;
  }

  // ---- internals ----
  #typed(raw: string): TypedResult {
    const typed = parseTypedPoint(raw, this.#lastPoint);
    if (typed) {
      if (!typed.ok) return typed;
      if (this.#tool.id === "select") {
        return { ok: false, message: "pick a drawing tool first (L, C, REC, PL, M)" };
      }
      const point = typed.point;
      this.#cursor = point;
      this.#snap = null;
      this.#lastPoint = point;
      this.#picks.push({ point, via: "typed", refs: [] });
      this.#dispatch({ type: "down", point, raw: point, shift: false });
      return { ok: this.#error === null, message: this.#error ?? this.hint };
    }

    const action = resolveAlias(raw);
    if (!action) return { ok: false, message: `unknown command "${raw}"` };
    switch (action.kind) {
      case "tool":
        this.setTool(action.id);
        return { ok: true, message: this.hint };
      case "undo": {
        const what = this.undo();
        const message = { gesture: "stepped back", drawing: "undone", nothing: "nothing to undo" }[
          what
        ];
        return { ok: what !== "nothing", message };
      }
      case "redo":
        if (!this.engine.canRedo) return { ok: false, message: "nothing to redo" };
        this.redo();
        return { ok: true, message: "redone" };
      case "delete": {
        const selected = this.selection.ids.length;
        const n = this.deleteSelection();
        if (selected === 0) return { ok: false, message: "nothing selected" };
        const kept = selected - n;
        return {
          ok: n > 0,
          message: `deleted ${n}${kept ? ` (${kept} on locked layers kept)` : ""}`,
        };
      }
      case "escape":
        this.key("Escape");
        return { ok: true, message: this.hint };
    }
  }

  #midGesture(): boolean {
    return this.#state.phase !== this.#tool.initial().phase;
  }

  #context(): ToolContext {
    const tolerance = this.tolerancePx * this.#pixelSize;
    const doc = this.engine.doc;
    return {
      doc,
      selection: this.selection.ids,
      registry: this.#registry,
      tolerance,
      layerId: this.layerId,
      pick: (p) => this.index.pick(doc, p, tolerance),
      boxSelect: (box, mode) => this.index.boxSelect(doc, box, mode),
    };
  }

  /** The picks of this gesture that fill a point argument of `command`, by exact equality. */
  #picksFor(command: Command): Pick[] {
    const out: Pick[] = [];
    for (const [path, p] of pointPaths(command.args)) {
      let pick: GesturePick | undefined;
      for (const g of this.#picks) if (g.point[0] === p[0] && g.point[1] === p[1]) pick = g; // last wins
      if (pick) out.push({ path, via: pick.via, refs: [...pick.refs] });
    }
    return out;
  }

  #dispatch(input: ToolInput): void {
    // A message stays until the user's next deliberate action: clearing it on every mouse move
    // (the tutorial) erased it before anyone could read it.
    if (input.type === "down" || input.type === "key") this.#error = null;
    const result: ToolResult<{ phase: string }> = this.#tool.reduce(
      this.#state,
      input,
      this.#context(),
    );
    this.#state = result.state;
    if (result.select === "clear") this.selection.clear();
    else if (result.select) {
      this.selection.set(result.select.ids, result.select.mode);
      // The tool may remember an id from the press; its layer may have been hidden since.
      this.selection.prune(this.engine.doc);
    }
    for (const command of result.commands ?? []) {
      const picks = this.#picksFor(command);
      if (!this.#guard(() => this.engine.execute(command, { picks }))) {
        this.#state = this.#tool.initial(); // a failed command ends the gesture cleanly
        break;
      }
    }
    if (!this.#midGesture()) this.#picks = []; // the gesture is over, committed or not
    this.#changed();
  }

  /**
   * Run an engine action. An OpError (bad input, a rule) becomes a message for the status bar,
   * formatted like the CLI's. Anything else is a BUG and is not swallowed.
   */
  #guard(fn: () => unknown): boolean {
    try {
      fn();
      return true;
    } catch (e) {
      if (!(e instanceof OpError)) throw e;
      this.#error = formatOpError(e);
      this.#changed();
      return false;
    }
  }

  /** Coalesce every change inside `fn` into one version bump and one notification. */
  #batch(fn: () => void): void {
    this.#depth++;
    try {
      fn();
    } finally {
      this.#depth--;
      if (this.#depth === 0 && this.#dirty) {
        this.#dirty = false;
        this.#version++;
        for (const l of this.#listeners) l();
      }
    }
  }

  #changed(): void {
    this.#memo = {};
    this.#dirty = true;
    if (this.#depth === 0) this.#batch(() => {}); // a change from outside (the agent, code)
  }
}
