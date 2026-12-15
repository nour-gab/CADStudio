import {
  type Acquired,
  type CommandRegistry,
  type Draft,
  defaultCommands,
  draft,
  dryRun,
  editableIds,
  ghostId,
  OSNAP_BITS,
  OSNAP_OFF,
  polarAngles,
  Runtime,
  type RuntimeHost,
  type ShellAction,
  type SnapKind,
  Snapper,
  snapTyped,
  Vars,
} from "@cadweb/commands";
import { currentLayerId, type Entity, type EntityRegistry } from "@cadweb/doc-model";
import { type Command, deleteEntities, type Engine, setCurrentLayer } from "@cadweb/engine";
import { type BBox, bboxOfPoints, distance, type Vec2 } from "@cadweb/geometry";
import { formatOpError, OpError } from "@cadweb/ops";
import { gripPoints } from "./grips";
import { Selection, type SelectionMode } from "./selection";
import { SpatialIndex } from "./spatial/spatial-index";
import { type SelectState, selectTool } from "./tools";
import {
  NO_PREVIEW,
  type Preview,
  type ToolContext,
  type ToolId,
  type ToolInput,
} from "./tools/types";

export type EditorOptions = {
  /**
   * Required, like the engine's own ports: the app passes one built with uuidV7Ids() and
   * systemClock, tests pass createTestEngine(). The editor never invents a clock or ids.
   */
  engine: Engine;
  snapper?: Snapper;
  /** System variables (ADR 0017). The app passes one backed by localStorage. */
  vars?: Vars;
  commands?: CommandRegistry;
  /** Snap and grid spacing in drawing units (SNAPUNIT and GRIDUNIT). 0 turns the grid snap off. */
  gridSize?: number;
  /** How close (in screen pixels) the cursor must be to snap to or select something (PICKBOX). */
  tolerancePx?: number;
  /** The app's clipboard (COPYCLIP, PASTECLIP); absent: the runtime keeps one of its own. */
  clipboard?: RuntimeHost["clipboard"];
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

/** The toolbar's buttons start these commands (the command line can start any command). */
const TOOL_COMMANDS: Readonly<Record<Exclude<ToolId, "select">, string>> = {
  line: "LINE",
  circle: "CIRCLE",
  rect: "RECTANG",
  polyline: "PLINE",
  move: "MOVE",
};
const TOOL_OF: Readonly<Record<string, ToolId>> = Object.fromEntries(
  Object.entries(TOOL_COMMANDS).map(([id, name]) => [name, id as ToolId]),
);

/**
 * The editor is the conductor. It owns the selection, the spatial index, the snapper and the
 * command runtime around ONE engine, and it is the only thing the UI talks to. Commands are
 * scripts run by the runtime (ADR 0016); at `Command:` and at `Select objects:` clicks select.
 * No drawing code and no DOM code: the whole interaction layer runs (and is tested) headlessly.
 */
export class Editor {
  readonly engine: Engine;
  readonly selection = new Selection();
  readonly index: SpatialIndex;
  readonly snapper: Snapper;
  readonly vars: Vars;
  readonly runtime: Runtime;
  readonly commands: CommandRegistry;
  readonly #registry: EntityRegistry;
  /** The app around the editor (files, palettes, view): ZOOM, QSAVE, LAYER... reach it here. */
  shell: ((action: ShellAction) => boolean) | null = null;

  #select: SelectState = selectTool.initial();
  #cursor: Vec2 | null = null;
  #snap: Draft | null = null;
  /** Points acquired for tracking (dwell on a snap point), newest last; at most 7. */
  #acquired: Acquired[] = [];
  /** Tab cycling through the object snaps at one cursor position. */
  #snapCycle: { at: Vec2; list: Draft[]; i: number } | null = null;
  #pixelSize = 1;
  #error: string | null = null;
  #version = 0;
  #depth = 0;
  #dirty = false;
  #memo: { preview?: Preview; hint?: string; grips?: readonly Vec2[] } = {};
  #hover: string | null = null;
  /** Grips made hot with Shift+click, waiting for a click on one of them. */
  #hot: Vec2[] = [];
  /** The grips the running GRIP edits (drawn hot). */
  #editing: Vec2[] = [];
  #hoverGrip: Vec2 | null = null;
  /** Shift+Space selection cycling: the objects under `at`, and which one a click picks. */
  #cycle: { at: Vec2; ids: string[]; i: number } | null = null;
  readonly #listeners = new Set<() => void>();

  constructor(opts: EditorOptions) {
    this.engine = opts.engine;
    // One registry for building, indexing and snapping: the engine's.
    this.#registry = opts.engine.registry;
    this.snapper = opts.snapper ?? new Snapper();
    this.vars = opts.vars ?? new Vars();
    if (opts.gridSize !== undefined) this.gridSize = opts.gridSize;
    if (opts.tolerancePx !== undefined) this.vars.set("PICKBOX", opts.tolerancePx);
    this.commands = opts.commands ?? defaultCommands;
    this.index = new SpatialIndex(this.#registry);
    this.index.rebuild(this.engine.doc);
    this.runtime = new Runtime(
      {
        engine: this.engine,
        vars: this.vars,
        layerId: () => this.layerId,
        selection: () => this.selection.ids,
        // QSELECT's result, and the end of a command that took the selection (nothing left gripped)
        select: (ids) => this.selection.set(ids),
        tolerance: () => this.#tolerance(),
        shell: (action) => this.shell?.(action) ?? false,
        ...(opts.clipboard && { clipboard: opts.clipboard }),
        snap: (p, kind, from) =>
          snapTyped(
            {
              doc: this.engine.doc,
              search: (box) => this.index.search(box),
              registry: this.#registry,
              ...(from && { from }),
            },
            p,
            kind,
          ),
        pick: (p, tol) => this.index.pick(this.engine.doc, p, tol),
        search: (box) => this.index.search(box),
        direction: (base) => {
          if (this.#snap?.dir) return this.#snap.dir;
          const p = this.#snap?.point ?? this.#cursor;
          const d = p && Math.hypot(p[0] - base[0], p[1] - base[1]);
          return p && d ? [(p[0] - base[0]) / d, (p[1] - base[1]) / d] : null;
        },
      },
      this.commands,
    );

    // Every commit (a command, undo, redo, the agent, code) keeps the read models in step.
    // Batched: a commit from outside (the agent, a layer panel) is still ONE notification.
    this.engine.subscribe(({ record, doc }) =>
      this.#batch(() => {
        this.index.applyCommit(record, doc);
        this.selection.prune(doc);
        this.#changed();
      }),
    );
    this.selection.subscribe(() => this.#changed());
    this.vars.subscribe(() => this.#changed());
    this.runtime.subscribe(() => this.#changed()); // input that bypasses the editor (dismiss, tests)
  }

  // ---- read side: what the UI draws and shows ----
  /** The toolbar button to highlight: the running command's, or select. */
  get toolId(): ToolId {
    return TOOL_OF[this.runtime.mainCommand ?? ""] ?? "select";
  }
  /** The running command, or null at `Command:`. */
  get command(): string | null {
    return this.runtime.mainCommand;
  }
  /**
   * Is a command running? The UI routes keys by it: Backspace takes back a vertex while busy and
   * deletes the selection when not.
   */
  get busy(): boolean {
    return this.runtime.running;
  }
  get gridSize(): number {
    return this.vars.num("GRIDUNIT");
  }
  set gridSize(size: number) {
    this.vars.set("GRIDUNIT", size);
    this.vars.set("SNAPUNIT", size);
  }
  get tolerancePx(): number {
    return this.vars.num("PICKBOX");
  }
  /** The layer new entities go on. Falls back to layer 0 if it disappears (undo, agent). */
  get layerId(): string {
    return currentLayerId(this.engine.doc); // CLAYER: saved with the drawing, undoable
  }
  /** The command line's prompt, or the select tool's hint at `Command:`. */
  get hint(): string {
    this.#memo.hint ??= this.runtime.running
      ? this.runtime.prompt.trimEnd()
      : selectTool.hint(this.#select, this.#context());
    return this.#memo.hint;
  }
  /** The prompt's `[options]`, for the command line to show as buttons. */
  get options(): readonly string[] {
    const r = this.runtime.request;
    return r && "keywords" in r && r.keywords ? r.keywords.map((k) => k.name) : [];
  }
  /** The command-line transcript (F2). */
  get history(): readonly string[] {
    return this.runtime.history;
  }
  get cursor(): Vec2 | null {
    return this.#cursor;
  }
  get snap(): Draft | null {
    return this.#snap;
  }
  /** A refused input or a failed command, until the next deliberate action. */
  get error(): string | null {
    return this.#error ?? this.runtime.message;
  }
  /** The engine refused something (never the user's mistake: a bug if a command caused it). */
  get failure(): string | null {
    return this.#error ?? this.runtime.failure;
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
    this.#memo.preview ??= this.#computePreview();
    return this.#memo.preview;
  }

  /**
   * Grips of the selected objects that can be edited (Step 23): at `Command:` and while GRIP runs.
   * None when GRIPS is 0 or more than GRIPOBJLIMIT objects are selected, as in the reference.
   */
  get grips(): readonly Vec2[] {
    this.#memo.grips ??= this.#computeGrips();
    return this.#memo.grips;
  }

  /** The object a click would pick now (selection preview), at `Command:` and `Select objects:`. */
  get hover(): string | null {
    return this.#hover;
  }

  /** Hot grips (GRIPHOT): Shift+clicked ones at rest, the edited ones while GRIP runs. */
  get hotGrips(): readonly Vec2[] {
    if (this.runtime.mainCommand === "GRIP") return this.#editing;
    return this.#hot.filter((h) => this.grips.some((g) => g[0] === h[0] && g[1] === h[1]));
  }

  /** The grip under the cursor (GRIPHOVER), at rest. */
  get hoverGrip(): Vec2 | null {
    return this.#hoverGrip;
  }

  /**
   * Selection cycling (Shift+Space, SELECTIONCYCLING): the next of the objects under the cursor
   * becomes the one a click picks, and is highlighted. False when there is nothing to cycle.
   */
  cycle(): boolean {
    const p = this.#cursor;
    if (!p || this.vars.num("SELECTIONCYCLING") === 0 || this.runtime.wantsPoint) return false;
    let done = false;
    this.#batch(() => {
      const doc = this.engine.doc;
      const tol = this.#tolerance();
      if (!this.#cycle || distance(this.#cycle.at, p) > tol) {
        const top = this.index.pick(doc, p, tol);
        const all = this.index.hitAll(doc, p, tol).reverse(); // top first
        if (!top || all.length < 2) return;
        this.#cycle = { at: p, ids: [top, ...all.filter((id) => id !== top)], i: 0 };
      }
      const c = this.#cycle;
      c.i = (c.i + 1) % c.ids.length;
      this.#hover = c.ids[c.i] ?? null;
      this.#changed();
      done = true;
    });
    return done;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  // ---- write side: what the UI tells us. Each call notifies at most ONCE. ----

  /** A toolbar button: stop what is running, start its command (select: just stop). */
  setTool(id: ToolId): void {
    this.#batch(() => {
      this.runtime.cancel();
      this.#select = selectTool.initial();
      this.#error = null;
      if (id !== "select") this.runtime.submit(TOOL_COMMANDS[id]);
      this.#changed();
    });
  }

  /** Make a layer current (sets CLAYER through the engine). False if it is missing or frozen. */
  setLayer(layerId: string): boolean {
    if (layerId === this.layerId) return !!this.engine.doc.layers[layerId];
    return this.apply(setCurrentLayer({ id: layerId }), "LAYER");
  }

  /**
   * A palette's change (Layer, Properties): an engine command, run without cancelling the command
   * in progress (palettes are modeless, as in the reference). Logged as a run named `name`, so U
   * takes it back and says so. An OpError becomes the status-bar message; false then.
   */
  apply(command: Command, name: string): boolean {
    let ok = false;
    this.#batch(() => {
      ok = this.#guard(() => this.engine.execute(command, { run: { name } }));
    });
    return ok;
  }

  pointer(input: PointerEventInput): void {
    this.#batch(() => {
      this.#pixelSize = input.pixelSize;
      if (this.runtime.wantsPoint) {
        this.#hover = null;
        const c = this.#snapCycle;
        const keep =
          c !== null &&
          input.type !== "down" &&
          distance(c.at, input.world) <= this.#snapTolerance();
        if (!keep) this.#snapCycle = null;
        const r = this.runtime.request;
        const picking = r?.kind === "point" && r.pick === true; // an object pick: no snap moves it
        const snap = picking
          ? null
          : keep && c
            ? (c.list[c.i] ?? null)
            : this.#snapAt(input.world, input.shift ?? false);
        const point = snap?.point ?? input.world;
        this.#snap = snap;
        this.#cursor = point;
        if (input.type === "down") {
          this.#error = null;
          this.runtime.point(
            point,
            snap?.kind ?? "free",
            snap?.refs ?? [],
            snap?.deferred === true,
            input.shift ?? false,
          );
        }
      } else {
        // `Command:` or `Select objects:`: a grip starts GRIP, else the select tool, raw pointer.
        this.#snap = null;
        this.#cursor = input.world;
        if (input.type === "down" && this.#startGrip(input.world, input.shift ?? false)) {
          this.#hover = null;
          this.#hoverGrip = null;
          this.#changed();
          return;
        }
        const cycled = this.#cycledAt(input.world);
        if (!cycled) this.#cycle = null;
        this.#selectInput({
          type: input.type,
          point: input.world,
          raw: input.world,
          shift: input.shift ?? false,
        });
        const idle = this.#select.phase === "idle" && !this.runtime.wantsPoint;
        this.#hover = !idle
          ? null
          : (this.#cycledAt(input.world) ??
            this.index.pick(this.engine.doc, input.world, this.#tolerance()));
        this.#hoverGrip = idle ? this.#gripAt(input.world) : null;
      }
      this.#changed();
    });
  }

  /** Escape, Enter and Backspace from the keyboard. Other keys go to the command line. */
  key(key: string): void {
    this.#batch(() => {
      this.#error = null;
      if (key === "Escape") {
        if (this.runtime.running) this.runtime.cancel();
        else if (this.hotGrips.length > 0)
          this.#hot = []; // Esc cools hot grips first
        else this.#selectInput({ type: "key", key });
      } else if (key === "Enter") this.runtime.submit("");
      else if (key === "Backspace" && this.runtime.running) this.undo();
      this.#changed();
    });
  }

  /**
   * Undo never reaches past an unfinished command: inside LINE or PLINE it is their `Undo` option
   * (the last segment or vertex), in a command that has started but has no Undo it cancels the
   * command, and only otherwise does it undo the drawing. A student drawing a polyline never
   * silently undoes the wall drawn before it.
   */
  undo(): "gesture" | "drawing" | "nothing" {
    let what: "gesture" | "drawing" | "nothing" = "nothing";
    this.#batch(() => {
      if (this.runtime.offers("Undo")) {
        this.runtime.submit("U");
        what = "gesture";
      } else if (this.runtime.started) {
        this.runtime.cancel();
        what = "gesture";
      } else if (this.engine.canUndo) {
        // Ctrl+Z is the reference's `^C^C_u`: cancel a command still at its first prompt, then U
        // (a whole command, echoed by name).
        this.runtime.cancel();
        this.runtime.submit("_U");
        what = "drawing";
      }
      this.#changed();
    });
    return what;
  }

  redo(): void {
    this.#batch(() => {
      if (this.engine.redoTop !== undefined) {
        this.runtime.cancel();
        this.runtime.submit("_REDO");
      }
      this.#changed();
    });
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

  /** The Delete key: erase the selection, with feedback ("deleted 3 (1 on locked layers kept)"). */
  eraseSelection(): string {
    const selected = this.selection.ids.length;
    if (selected === 0) return "nothing selected";
    const n = this.deleteSelection();
    const kept = selected - n;
    return `deleted ${n}${kept ? ` (${kept} on locked layers kept)` : ""}`;
  }

  /**
   * The command line: a command name or alias, a system variable, or an answer to the prompt
   * (a point "10,20", "@5,0", "@10<45", a number, an option letter). Empty is Enter.
   */
  /** `dynamic`: typed in the dynamic input tooltip at the cursor (DYNMODE): second points are relative. */
  typed(text: string, opts: { dynamic?: boolean } = {}): TypedResult {
    let ok = false;
    this.#batch(() => {
      this.#error = null;
      ok = this.runtime.submit(text, opts);
      this.#changed();
    });
    return { ok, message: this.runtime.message ?? this.hint };
  }

  // ---- internals ----

  #tolerance(): number {
    return this.tolerancePx * this.#pixelSize;
  }

  /** Points acquired for object snap tracking, extension and parallel (newest last). */
  get acquired(): readonly Acquired[] {
    return this.#acquired;
  }

  /**
   * The cursor rested on a snap point (the app calls this after a pause): acquire it for object
   * snap tracking, EXTension and PARallel, or release it if it was acquired. At most 7, as in the
   * reference. Only object snaps, so a point on a frozen or off layer is never acquired.
   */
  dwell(): void {
    const s = this.#snap;
    if (!s || !this.runtime.wantsPoint || s.refs.length === 0) return;
    this.#batch(() => {
      const same = (a: Acquired) => a.point[0] === s.point[0] && a.point[1] === s.point[1];
      this.#acquired = this.#acquired.some(same)
        ? this.#acquired.filter((a) => !same(a))
        : [...this.#acquired, { point: s.point, refs: s.refs }].slice(-7);
      this.#changed();
    });
  }

  /** Tab: the next object snap in the aperture at this cursor position (true if there is one). */
  cycleSnap(): boolean {
    const at = this.#cursor;
    if (!at || !this.runtime.wantsPoint) return false;
    let done = false;
    this.#batch(() => {
      if (!this.#snapCycle) {
        const list = this.snapper
          .snapAll(this.#snapContext(at))
          .map((r): Draft => ({ ...r, lines: [] }));
        if (list.length < 2) return;
        this.#snapCycle = { at, list, i: 0 };
      }
      const c = this.#snapCycle;
      c.i = (c.i + 1) % c.list.length;
      this.#snap = c.list[c.i] ?? null;
      this.#changed();
      done = true;
    });
    return done;
  }

  #snapTolerance(): number {
    return this.vars.num("APERTURE") * this.#pixelSize;
  }

  #snapContext(cursor: Vec2) {
    const from = this.runtime.deferred ? undefined : this.runtime.base;
    return {
      cursor,
      tolerance: this.#snapTolerance(),
      doc: this.engine.doc,
      search: (box: BBox) => this.index.search(box),
      registry: this.#registry,
      gridSize: 0,
      acquired: this.runtime.running ? this.#acquired : [],
      ...(from && { from }),
    };
  }

  /**
   * The drafting pipeline for one cursor position (Step 24): OSMODE (or a typed one-off override)
   * picks the object snaps; AUTOSNAP 8/16 polar and object snap tracking; ORTHOMODE (Shift flips
   * it); SNAPMODE the grid, or with SNAPTYPE 1 polar snap. Read on every move, so a SETVAR, the
   * status bar or the agent change them at once.
   */
  #snapAt(cursor: Vec2, shift = false): Draft | null {
    const override = this.runtime.override;
    const raw = this.vars.num("OSMODE");
    const osmode = raw & OSNAP_OFF ? 0 : raw;
    for (const [kind, bit] of Object.entries(OSNAP_BITS))
      this.snapper.toggle(kind as SnapKind, override ? kind === override : (osmode & bit) !== 0);
    if (override) {
      // a one-off snap is only that snap: no tracking, ortho or grid (NONe: nothing at all)
      const hit = override === "none" ? null : this.snapper.snap(this.#snapContext(cursor));
      return hit && { ...hit, lines: [] };
    }
    const snapOn = this.vars.num("SNAPMODE") === 1;
    const polarSnap = snapOn && this.vars.num("SNAPTYPE") === 1;
    const auto = this.vars.num("AUTOSNAP");
    const mode = this.vars.num("POLARMODE");
    const extra = String(this.vars.get("POLARADDANG") ?? "")
      .split(";")
      .filter((t) => t.trim() !== "")
      .map(Number);
    const angles = polarAngles(this.vars.num("POLARANG"), mode & 4 ? extra : []);
    return draft(
      this.snapper,
      {
        ...this.#snapContext(cursor),
        gridSize: snapOn && !polarSnap ? this.vars.num("SNAPUNIT") : 0,
      },
      {
        ortho: (this.vars.num("ORTHOMODE") === 1) !== shift,
        polar: auto & 8 ? angles : null,
        tracking: auto & 16 ? (mode & 2 ? angles : [0, 90, 180, 270]) : null,
        polarSnap: polarSnap ? this.vars.num("POLARDIST") || this.vars.num("SNAPUNIT") : 0,
      },
    );
  }

  #computeGrips(): readonly Vec2[] {
    if (this.vars.num("GRIPS") !== 1) return [];
    if (this.runtime.running && this.runtime.mainCommand !== "GRIP") return [];
    const ids = this.selection.ids;
    const limit = this.vars.num("GRIPOBJLIMIT");
    if (limit > 0 && ids.length > limit) return [];
    return gripPoints(this.engine.doc, this.#registry, ids);
  }

  #gripAt(p: Vec2): Vec2 | null {
    if (this.runtime.running) return null;
    const reach = Math.max(this.vars.num("GRIPSIZE") * this.#pixelSize, this.#tolerance());
    return this.grips.find((g) => distance(g, p) <= reach) ?? null;
  }

  /** The cycled object while the cursor stays where Shift+Space was pressed. */
  #cycledAt(p: Vec2): string | null {
    const c = this.#cycle;
    return c && distance(c.at, p) <= this.#tolerance() ? (c.ids[c.i] ?? null) : null;
  }

  /**
   * A press on a grip at `Command:` runs GRIP from it (the same command scripts and the agent
   * use). Shift+press makes a grip hot (or cold again); a press on one of several hot grips edits
   * them all (GRIP's Multiple, the pressed one last: it is the base point).
   */
  #startGrip(p: Vec2, shift: boolean): boolean {
    if (this.vars.num("PICKFIRST") !== 1) return false;
    const hit = this.#gripAt(p);
    if (!hit) return false;
    const same = (g: Vec2) => g[0] === hit[0] && g[1] === hit[1];
    if (shift) {
      this.#hot = this.#hot.some(same) ? this.#hot.filter((g) => !same(g)) : [...this.#hot, hit];
      return true;
    }
    const hot = this.hotGrips;
    this.#hot = [];
    this.#select = selectTool.initial();
    this.runtime.submit("_GRIP");
    if (hot.length > 1 && hot.some(same)) {
      this.#editing = [...hot.filter((g) => !same(g)), hit];
      this.runtime.submit("_M");
      for (const g of this.#editing) this.runtime.point(g);
      this.runtime.submit("");
    } else {
      this.#editing = [hit];
      this.runtime.point(hit);
    }
    return true;
  }

  /**
   * What a pick does to the selection. At `Select objects:` a pick adds and Shift (or the Remove
   * option) removes. At `Command:` PICKADD decides: 0 replaces (Shift adds), 1 and 2 add (Shift removes).
   */
  #pickMode(mode: SelectionMode, building: boolean): SelectionMode {
    const shift = mode !== "replace";
    if (building) return this.runtime.removing || shift ? "remove" : "add";
    if (this.vars.num("PICKADD") === 0) return mode;
    return shift ? "remove" : "add";
  }

  #computePreview(): Preview {
    const cursor = this.#cursor;
    // A typed W/C/F/WP/CP waiting for its points: its box or line follows the cursor.
    const pending = cursor && this.runtime.selectionPreview(cursor);
    if (pending?.box) return { ghosts: [], box: pending.box };
    if (pending?.pts)
      return {
        ghosts: [
          {
            id: ghostId("fence"),
            type: "polyline",
            layerId: this.layerId,
            closed: pending.closed === true,
            pts: pending.pts,
          },
        ],
      };
    if (!this.runtime.running || this.runtime.request?.kind === "selection") {
      return cursor ? selectTool.preview(this.#select, cursor, this.#context()) : NO_PREVIEW;
    }
    if (!cursor) return NO_PREVIEW;
    const r = this.runtime.request;
    if (r?.kind === "point" && r.window)
      return { ghosts: [], box: { ...bboxOfPoints([r.window, cursor]), mode: "crossing" } };
    const command = this.runtime.previewAt(cursor);
    const ghosts = command
      ? dryRun(command, { doc: this.engine.doc, registry: this.#registry })
      : null;
    if (!ghosts) return NO_PREVIEW;
    const box = this.runtime.outlineAt(cursor);
    if (!box) return { ghosts };
    const outline: Entity = {
      id: ghostId("outline"),
      type: "polyline",
      layerId: this.layerId,
      closed: true,
      pts: [
        [box.minX, box.minY],
        [box.maxX, box.minY],
        [box.maxX, box.maxY],
        [box.minX, box.maxY],
      ],
    };
    return { ghosts: [...ghosts, outline] };
  }

  #context(): ToolContext {
    const tolerance = this.#tolerance();
    const doc = this.engine.doc;
    return {
      doc,
      selection: this.selection.ids,
      registry: this.#registry,
      tolerance,
      layerId: this.layerId,
      pick: (p) => this.#cycledAt(p) ?? this.index.pick(doc, p, tolerance),
      boxSelect: (box, mode) => this.index.boxSelect(doc, box, mode),
      lasso: (this.vars.num("PICKAUTO") & 4) !== 0,
      polygonSelect: (pts, mode) =>
        this.index.query(doc, { kind: mode === "window" ? "wpolygon" : "cpolygon", pts }),
    };
  }

  #selectInput(input: ToolInput): void {
    // A message stays until the user's next deliberate action, not the next mouse move.
    if (input.type === "down" || input.type === "key") {
      this.#error = null;
      this.runtime.dismiss();
    }
    const result = selectTool.reduce(this.#select, input, this.#context());
    this.#select = result.state;
    // At `Select objects:` picks build up the set (Enter ends it): a click adds, a miss keeps it.
    const r = this.runtime.request;
    const building = r?.kind === "selection";
    if (r?.kind === "selection" && r.single) {
      // One pick (a click or a window) answers at once and is not left selected (MATCHPROP).
      if (result.select && result.select !== "clear" && result.select.ids.length > 0)
        this.runtime.select(result.select.ids);
      return;
    }
    if (result.select === "clear") {
      if (!building) this.selection.clear();
    } else if (result.select) {
      const { ids, mode, crossing } = result.select;
      if (building && crossing) this.runtime.noteCrossing(crossing);
      this.selection.set(ids, this.#pickMode(mode, building));
      // The tool may remember an id from the press; its layer may have been hidden since.
      this.selection.prune(this.engine.doc);
    }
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
