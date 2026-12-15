import {
  type Drawing,
  type Entity,
  type EntityRegistry,
  layerShown,
  layerThawed,
} from "@cadweb/doc-model";
import type { Command, Engine } from "@cadweb/engine";
import { type BBox, bboxOfPoints, boxPolygon, distance, type Vec2 } from "@cadweb/geometry";
import { formatOpError, OpError, type Pick, type PickVia, type Run } from "@cadweb/ops";
import { formatNumber, formatPrompt, type Keyword, kw, matchKeyword } from "./prompt";
import { lastObject, type Query, runQuery } from "./select-query";
import { type Deferred, parseModifier, parseOverride, resolveDeferred } from "./snap/deferred";
import type { SnapKind } from "./snap/types";
import { parseTypedPoint } from "./typed-input";
import { type Vars, varDef } from "./vars";

// ---------- what a script asks for (ADR 0016) ----------

export type PointRequest = {
  readonly kind: "point";
  readonly prompt: string;
  readonly keywords?: readonly Keyword[];
  /** Enter (empty input) is an answer: the script gets `none` (LINE: continue from the last point). */
  readonly allowNone?: boolean;
  /** Shown as `<...>`: what Enter means here (MOVE: `<Displacement>`). Needs `allowNone`. */
  readonly defaultText?: string;
  /** Rubber band from here while the cursor moves. */
  readonly base?: Vec2;
  /** What a click at `p` would commit: dry-run for the ghost (Step 11). */
  readonly preview?: (p: Vec2) => Command | null;
  /** The outline of a selection too big to preview in full, at cursor `p`. */
  readonly outline?: (p: Vec2) => BBox | null;
  /**
   * The pick names an object (CIRCLE 3P with TAN on each point): a tangent or perpendicular pick
   * comes back as `on` instead of being resolved against the next point as a line.
   */
  readonly objects?: boolean;
  /**
   * The point picks an object (TRIM, EXTEND, OFFSET: `Select object to trim`): no object snap,
   * ortho, polar or grid move it, and a click says whether Shift was held. The script finds the
   * object with `ctx.pickAt`, and the point says which piece of it was meant.
   */
  readonly pick?: boolean;
  /** A crossing window from this corner follows the cursor (TRIM's second corner). */
  readonly window?: Vec2;
};
export type DistanceRequest = {
  readonly kind: "distance";
  readonly prompt: string;
  readonly keywords?: readonly Keyword[];
  /** A click or a typed point answers with its distance from here. */
  readonly base: Vec2;
  readonly default?: number;
  readonly allowNone?: boolean;
  /** What Enter means when there is no number default (XLINE Offset: `<Through>`). */
  readonly defaultText?: string;
  readonly preview?: (p: Vec2) => Command | null;
};
/** An angle: a typed number is degrees (counter-clockwise from +X), a point is the angle from base. */
export type AngleRequest = {
  readonly kind: "angle";
  readonly prompt: string;
  readonly keywords?: readonly Keyword[];
  readonly base: Vec2;
  readonly allowNone?: boolean;
  /** Shown as `<...>`: what Enter means (ROTATE: `<0>`). Needs `allowNone`. */
  readonly defaultText?: string;
  readonly preview?: (p: Vec2) => Command | null;
};
export type KeywordRequest = {
  readonly kind: "keyword";
  readonly prompt: string;
  readonly keywords: readonly Keyword[];
  readonly default?: string;
  /** Enter (empty input) answers `none`: leaves an option loop (`-LAYER`), no `<default>` shown. */
  readonly allowNone?: boolean;
};
export type SelectionRequest = {
  readonly kind: "selection";
  readonly prompt: string;
  /** The first pick answers, no Enter (MATCHPROP: `Select source object:`, each destination). */
  readonly single?: boolean;
  /** The command's own options, offered next to the selection options (`[SEttings]`). */
  readonly keywords?: readonly Keyword[];
};
export type TextRequest = {
  readonly kind: "text";
  readonly prompt: string;
  readonly default?: string;
};
export type Request =
  | PointRequest
  | DistanceRequest
  | AngleRequest
  | KeywordRequest
  | SelectionRequest
  | TextRequest;

export type Answer =
  | {
      readonly kind: "point";
      readonly p: Vec2;
      /**
       * The previous point, corrected: a deferred tangent or perpendicular first point is only
       * known once this one is (Step 24). LINE replaces its start with it.
       */
      readonly from?: Vec2;
      /** With `objects`: the point was a TAN or PER pick on this entity. */
      readonly on?: { readonly via: "tangent" | "perpendicular"; readonly ref: string };
      /** A `pick` request clicked with Shift held (TRIM: extend instead). */
      readonly shift?: boolean;
    }
  /** `at`: the point a distance or angle was given by (POLYGON's radius sets its rotation too). */
  | { readonly kind: "number"; readonly n: number; readonly at?: Vec2 }
  | { readonly kind: "keyword"; readonly name: string }
  /** `areas`: the crossing windows and polygons used, as corner points (STRETCH). */
  | {
      readonly kind: "selection";
      readonly ids: readonly string[];
      readonly areas?: readonly (readonly Vec2[])[];
    }
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "none" };

/**
 * What only the app around the runtime can do (Step 21): files, palettes, the view. The CLI and
 * the eval runner have no app, so these reply `ok: false` there and the script says so.
 */
export type ShellAction =
  | { readonly do: "new" | "open" | "close" }
  | { readonly do: "save"; readonly as: boolean }
  | { readonly do: "palette"; readonly name: "layers" | "properties"; readonly open?: boolean }
  | { readonly do: "zoom"; readonly to: "extents" | "previous" }
  | { readonly do: "zoom"; readonly window: BBox }
  | { readonly do: "zoom"; readonly scale: number };

/** What a script asks the runtime to DO. Scripts never touch the engine themselves. */
export type Effect =
  | { readonly kind: "shell"; readonly action: ShellAction }
  | { readonly kind: "select"; readonly ids: readonly string[] }
  /** Put text on the clipboard (COPYCLIP: `writeClip`'s DXF fragment). */
  | { readonly kind: "clipboard"; readonly text: string }
  | { readonly kind: "commit"; readonly command: Command }
  /** Take back this command's own last commit (`Undo` inside LINE). */
  | { readonly kind: "undoOwn" }
  | { readonly kind: "undo" | "redo" }
  | { readonly kind: "message"; readonly text: string }
  /** Remember a selection set as `Previous` (noun-verb picks never reach `Select objects:`). */
  | { readonly kind: "previous"; readonly ids: readonly string[] };

export type Reply = Answer | { readonly kind: "done"; readonly ok: boolean };
export type Step = Request | Effect;

/** Read-only facts a script may look at, live (they change as the script commits). */
export type ScriptContext = {
  readonly vars: Vars;
  readonly registry: EntityRegistry;
  doc(): Drawing;
  layerId(): string;
  /** The current selection (noun-verb: PICKFIRST). */
  selection(): readonly string[];
  /** One pick tolerance, in drawing units. */
  tolerance(): number;
  /** The object a pick at p names: the nearest pickable one within tolerance, topmost on ties. */
  pickAt(p: Vec2): string | null;
  /** Ids whose bounds may overlap `box` (every id for null), in draw order: a broad phase. */
  near(box: BBox | null): readonly string[];
  /** The clipboard's text (PASTECLIP), null when empty. */
  clipboard(): string | null;
};
export type Script = (ctx: ScriptContext) => Generator<Step, void, Reply>;

export type CommandDef = {
  readonly name: string;
  readonly aliases: readonly string[];
  readonly summary: string;
  /** May run in the middle of another command (`'SETVAR`). Must not change the drawing. */
  readonly transparent?: boolean;
  /** Where its ribbon button goes (ribbon.ts). No placement: command line only. */
  readonly ribbon?: RibbonPlacement;
  readonly script: Script;
};

export type RibbonPlacement = {
  readonly panel: "Draw" | "Modify" | "Layers" | "Properties" | "Utilities";
  readonly label: string;
  /** A split button's options: each is the command then these typed answers (`2P`). */
  readonly variants?: readonly { readonly label: string; readonly answers: readonly string[] }[];
};

/** Where a command finds its commands: name/alias lookup (registry.ts). */
export interface CommandLookup {
  find(name: string): CommandDef | undefined;
}

export interface RuntimeHost {
  readonly engine: Engine;
  readonly vars: Vars;
  layerId(): string;
  selection(): readonly string[];
  tolerance(): number;
  /** The app's files, palettes and view; absent when headless. True if it did it. */
  shell?(action: ShellAction): boolean;
  /** Replace the selection (QSELECT, SELECTSIMILAR). */
  select?(ids: readonly string[]): void;
  /**
   * A typed point with a one-off object snap (`END` then `5,0`): the snap of that kind nearest the
   * point. `from` is the rubber band's base (perpendicular, tangent). Null: none found.
   */
  snap?(
    p: Vec2,
    kind: SnapKind,
    from: Vec2 | undefined,
  ): { point: Vec2; refs: readonly string[]; deferred?: boolean } | null;
  /** What `pickAt` answers, from a spatial index (the editor). Absent: a scan. */
  pick?(p: Vec2, tol: number): string | null;
  /** What `near` answers, from a spatial index. Absent: a scan of the bounds. */
  search?(box: BBox): readonly string[];
  /** Direct distance entry: the direction the cursor (with ortho/polar) points from `base`. */
  direction?(base: Vec2): Vec2 | null;
  /**
   * The app's clipboard (the system's, kept in step by the browser's copy and paste events).
   * Absent (the CLI, the evals): the runtime keeps one of its own.
   */
  clipboard?: { write(text: string): void; read(): string | null };
}

// ---------- the runtime ----------

type Picked = { readonly point: Vec2; readonly via: PickVia; readonly refs: readonly string[] };
/** What a point prompt is waiting for before its point (Step 24): a one-off snap, FROM, M2P, TK. */
type PointMod =
  | { readonly kind: "osnap"; readonly snap: SnapKind | "none" }
  | { readonly kind: "from"; base?: Vec2 }
  | { readonly kind: "m2p"; first?: Vec2 }
  | { readonly kind: "tk"; readonly pts: Vec2[] };
type Frame = {
  readonly def: CommandDef;
  readonly gen: Generator<Step, void, Reply>;
  request: Request | null;
  readonly points: Picked[];
  /** Objects picked at `Select objects:` by typed input, until Enter ends the selection. */
  picked: string[];
  /** The options state of the `Select objects:` being answered (Step 23). */
  sel?: SelState;
  mods?: PointMod[];
  /** A tangent/perpendicular first point waiting for the next point. */
  deferred?: Deferred;
  commits: number;
  answers: number;
  /** This command run, once it has committed (logged in each record): U takes it back whole. */
  run?: Run;
  /** It took the objects to work on: they are not left selected when it ends (as in the reference). */
  consumed?: boolean;
};

/** A window, crossing, fence or polygon waiting for its points. */
type Pending = { readonly kind: "W" | "C" | "BOX" | "F" | "WP" | "CP"; readonly pts: Vec2[] };
type SelState = {
  remove: boolean;
  single: boolean;
  pending: Pending | null;
  removed: Set<string>;
  /** Each pick operation, for the `Undo` option. */
  ops: { added: string[]; removed: string[] }[];
  /** The crossing windows and polygons, typed or dragged (STRETCH stretches what is in them). */
  areas: Vec2[][];
};

/** `Select objects:` options, as the reference names them. */
export const SELECT_OPTIONS = [
  "Window",
  "Last",
  "Crossing",
  "BOX",
  "ALL",
  "Fence",
  "WPolygon",
  "CPolygon",
  "Add",
  "Remove",
  "Previous",
  "Undo",
  "AUto",
  "SIngle",
].map(kw);

const modPrompt = (m: PointMod): string => {
  switch (m.kind) {
    case "osnap": // the reference asks "to" for snaps that reach a curve, "of" for its points
      return ["perpendicular", "tangent", "nearest", "parallel"].includes(m.snap) ? "to " : "of ";
    case "from":
      return m.base ? "<Offset>: " : "Base point: ";
    case "m2p":
      return m.first ? "Second point of mid: " : "First point of mid: ";
    case "tk":
      return m.pts.length > 0
        ? "Next point (Press ENTER to end tracking): "
        : "First tracking point: ";
  }
};

const angleFrom = (base: Vec2, p: Vec2): number => Math.atan2(p[1] - base[1], p[0] - base[0]);

const NUMBER = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/;

/** Every [x, y] inside command args, with its path: where picks attach (ADR 0013). */
const pointPaths = (
  v: unknown,
  path: (string | number)[] = [],
): Array<[(string | number)[], Vec2]> => {
  if (Array.isArray(v)) {
    if (v.length === 2 && typeof v[0] === "number" && typeof v[1] === "number")
      return [[path, v as unknown as Vec2]];
    return v.flatMap((x, i) => pointPaths(x, [...path, i]));
  }
  if (v !== null && typeof v === "object")
    return Object.entries(v).flatMap(([k, x]) => pointPaths(x, [...path, k]));
  return [];
};

/**
 * Runs command scripts (ADR 0016). Input comes from any source (command line text, clicks, a
 * `.scr` file, the agent) and is turned into answers to the current request; the script commits
 * through `commit` effects. The command line's whole behaviour lives here, once: prompts with
 * options and defaults, Enter and Space, Esc, repeat-last, transparent commands, the transcript.
 */
export class Runtime {
  readonly #host: RuntimeHost;
  readonly #commands: CommandLookup;
  readonly #ctx: ScriptContext;
  readonly #stack: Frame[] = [];
  readonly #history: string[] = [];
  readonly #listeners = new Set<() => void>();
  #message: string | null = null;
  #failure: string | null = null;
  #last: string | null = null;
  #previous: string[] = [];
  /** The clipboard when the host has none. */
  #clip: string | null = null;
  /** The text being submitted came from the dynamic input tooltip (Step 24). */
  #dynamic = false;

  constructor(host: RuntimeHost, commands: CommandLookup) {
    this.#host = host;
    host.vars.attach(host.engine);
    this.#commands = commands;
    this.#ctx = {
      vars: host.vars,
      registry: host.engine.registry,
      doc: () => host.engine.doc,
      layerId: () => host.layerId(),
      selection: () => host.selection(),
      clipboard: () => (host.clipboard ? host.clipboard.read() : this.#clip),
      tolerance: () => host.tolerance(),
      pickAt: (p) => this.#pickAt(p),
      near: (box) => {
        if (!box) return host.engine.doc.entities.ids();
        if (host.search) return host.search(box);
        const ids = host.engine.doc.entities.ids();
        const reg = host.engine.registry;
        return ids.filter((id) => {
          const b = reg.bounds(host.engine.doc.entities.get(id) as Entity);
          return !(
            b.maxX < box.minX ||
            b.minX > box.maxX ||
            b.maxY < box.minY ||
            b.minY > box.maxY
          );
        });
      },
    };
  }

  // ---- read side ----
  get running(): boolean {
    return this.#stack.length > 0;
  }
  /** The command waiting for input (the innermost one, when a transparent command runs). */
  get command(): string | null {
    return this.#stack.at(-1)?.def.name ?? null;
  }
  /** The command the user started (not a transparent one on top of it). */
  get mainCommand(): string | null {
    return this.#stack[0]?.def.name ?? null;
  }
  /** Has the running command been given any input yet? (Ctrl+Z then cancels it instead of undoing.) */
  get started(): boolean {
    return this.#stack.some((f) => f.answers > 0);
  }
  get request(): Request | null {
    return this.#stack.at(-1)?.request ?? null;
  }
  /** The one-off object snap the next point uses (`END` typed), or null. */
  get override(): SnapKind | "none" | null {
    const m = this.#stack.at(-1)?.mods?.at(-1);
    return m?.kind === "osnap" ? m.snap : null;
  }
  /** A deferred tangent/perpendicular waits: the next snap has no base point to measure from. */
  get deferred(): boolean {
    return this.#stack.at(-1)?.deferred !== undefined;
  }
  /** Where the rubber band starts: FROM's base, M2P's first point, TK's last, else the request's. */
  get base(): Vec2 | undefined {
    const f = this.#stack.at(-1);
    for (const m of [...(f?.mods ?? [])].reverse()) {
      if (m.kind === "from" && m.base) return m.base;
      if (m.kind === "m2p" && m.first) return m.first;
      if (m.kind === "tk" && m.pts.length > 0) return m.pts.at(-1);
    }
    const r = f?.request;
    return r && "base" in r ? r.base : undefined;
  }
  get prompt(): string {
    const r = this.request;
    if (!r) return "Command: ";
    const mod = this.#stack.at(-1)?.mods?.at(-1);
    if (mod) return modPrompt(mod);
    const prec = this.#host.vars.num("LUPREC");
    switch (r.kind) {
      case "distance":
        return formatPrompt({
          ...r,
          defaultText: r.default !== undefined ? formatNumber(r.default, prec) : r.defaultText,
        });
      case "keyword":
        return formatPrompt({ ...r, defaultText: r.default, keywordOnly: true });
      case "text":
        return formatPrompt({ prompt: r.prompt, defaultText: r.default });
      case "selection": {
        const p = this.#stack.at(-1)?.sel;
        const pend = p?.pending;
        if (pend) {
          const n = pend.pts.length;
          if (pend.kind === "F")
            return n ? "Specify next fence point or [Undo]: " : "Specify first fence point: ";
          if (pend.kind === "WP" || pend.kind === "CP")
            return n ? "Specify endpoint of line or [Undo]: " : "First polygon point: ";
          return n ? "Specify opposite corner: " : "Specify first corner: ";
        }
        return p?.remove ? "Remove objects: " : formatPrompt(r);
      }
      default:
        return formatPrompt(r);
    }
  }
  /** The command-line transcript: what the user would read in the history window (F2). */
  get history(): readonly string[] {
    return this.#history;
  }
  /** The last complaint ("Point or option keyword required."), until the next input. */
  get message(): string | null {
    return this.#message;
  }
  /**
   * The engine refused a command (an OpError), until the next input. Unlike `message` this is
   * never the user's mistake: a script that commits something the engine rejects is a bug.
   */
  get failure(): string | null {
    return this.#failure;
  }
  /** The UI showed `message`/`failure` and the user moved on (a click, a key): forget them. */
  dismiss(): void {
    if (this.#message === null && this.#failure === null) return;
    this.#message = null;
    this.#failure = null;
    this.#notify();
  }
  get lastCommand(): string | null {
    return this.#last;
  }
  /** Does the current request accept this keyword? (The UI maps Backspace to `Undo`.) */
  offers(keyword: string): boolean {
    const r = this.request;
    return (
      !!r &&
      "keywords" in r &&
      !!r.keywords?.some((k) => k.name.toUpperCase() === keyword.toUpperCase())
    );
  }

  /** What the current request would commit if the cursor were clicked at `p` (for the ghost). */
  previewAt(p: Vec2): Command | null {
    const r = this.request;
    return r && (r.kind === "point" || r.kind === "distance" || r.kind === "angle") && r.preview
      ? r.preview(p)
      : null;
  }
  outlineAt(p: Vec2): BBox | null {
    const r = this.request;
    return r?.kind === "point" && r.outline ? r.outline(p) : null;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  // ---- write side ----

  /**
   * One line of command-line input, ended by Enter or Space. Idle: a command name, alias or
   * system variable; empty repeats the last command. Running: an answer to the current request,
   * or `'NAME` for a transparent command. Returns false when the input was refused.
   */
  submit(
    text: string,
    /** `dynamic`: typed in the dynamic input tooltip (DYNMODE): a second point is relative. */
    opts: { readonly dynamic?: boolean } = {},
  ): boolean {
    const raw = text.trim();
    this.#message = null;
    this.#failure = null;
    this.#dynamic = opts.dynamic === true;
    try {
      if (!this.running) {
        if (!raw) return this.#last ? this.#start(this.#last, "") : true;
        return this.#start(raw, raw);
      }
      if (raw.startsWith("'")) return this.#start(raw.slice(1), raw);
      return this.#answerText(raw);
    } finally {
      this.#dynamic = false;
      this.#notify();
    }
  }

  /** A click (or a snapped point) at a point or distance request. */
  point(
    p: Vec2,
    via: PickVia = "free",
    refs: readonly string[] = [],
    /** A tangent/perpendicular snap with no base yet (Step 24): resolved by the next point. */
    deferred = false,
    /** Shift held: only a `pick` request uses it. */
    shift = false,
  ): boolean {
    const frame = this.#stack.at(-1);
    const r = frame?.request;
    this.#message = null;
    this.#failure = null;
    try {
      if (!frame || !r) return false;
      // A snap point of a huge entity can overflow (the midpoint of ±1e308): refused like typed input.
      if (!Number.isFinite(p[0]) || !Number.isFinite(p[1]))
        return this.#refuse("coordinates out of range");
      if (r.kind === "point" && r.pick)
        return this.#answer(frame, { kind: "point", p, ...(shift && { shift: true }) }, "");
      if (r.kind === "point") {
        const top = frame.mods?.at(-1);
        if (top?.kind === "osnap" && top.snap !== "none" && via !== top.snap)
          return this.#refuse(`No ${top.snap} found for specified point.`);
        this.#history.push(this.prompt);
        return this.#feedPoint(frame, p, via, refs, deferred);
      }
      if (r.kind === "distance")
        return this.#answer(frame, { kind: "number", n: distance(r.base, p), at: p }, "");
      if (r.kind === "angle")
        return this.#answer(frame, { kind: "number", n: angleFrom(r.base, p), at: p }, "", {
          point: p,
          via,
          refs,
        });
      if (r.kind === "selection" && frame.sel?.pending) {
        this.#history.push(this.prompt);
        return this.#pendingPoint(frame, frame.sel, p);
      }
      return false;
    } finally {
      this.#notify();
    }
  }

  /** The end of an object selection (Enter at `Select objects:`), with what was selected. */
  select(ids: readonly string[]): boolean {
    const frame = this.#stack.at(-1);
    this.#message = null;
    this.#failure = null;
    try {
      if (frame?.request?.kind !== "selection") return false;
      frame.consumed = true;
      return this.#answer(frame, { kind: "selection", ids: [...ids] }, "");
    } finally {
      this.#notify();
    }
  }

  /** Esc: every running command stops; what they already committed stays (as in the reference). */
  cancel(): void {
    if (!this.running) return;
    while (this.#stack.length) {
      const f = this.#stack.pop();
      f?.gen.return();
      if (f?.consumed) this.#host.select?.([]);
    }
    this.#history.push("*Cancel*");
    this.#message = null;
    this.#failure = null;
    this.#notify();
  }

  // ---- internals ----

  #start(name: string, echo: string): boolean {
    const def = this.#commands.find(name);
    if (!def) {
      const v = varDef(name);
      const setvar = v && this.#commands.find("SETVAR");
      if (!setvar) {
        this.#say(`Unknown command "${name.toUpperCase()}". Type HELP for a list of commands.`);
        return false;
      }
      return this.#push(setvar, `${this.prompt}${echo}`, { kind: "text", text: v.name });
    }
    if (this.running && !def.transparent) {
      this.#say("** That command may not be invoked transparently **");
      return false;
    }
    if (!this.running) this.#last = def.name;
    return this.#push(def, `${this.prompt}${echo || def.name}`);
  }

  #push(def: CommandDef, echoLine: string, firstAnswer?: Answer): boolean {
    this.#history.push(echoLine);
    const frame: Frame = {
      def,
      gen: def.script(this.#ctx),
      request: null,
      points: [],
      picked: [],
      commits: 0,
      answers: 0,
    };
    this.#stack.push(frame);
    this.#advance(frame, undefined);
    if (firstAnswer && frame.request && this.#stack.at(-1) === frame)
      this.#advance(frame, firstAnswer);
    return true;
  }

  #answerText(raw: string): boolean {
    const frame = this.#stack.at(-1) as Frame;
    const r = frame.request as Request;
    const keyword = (): Answer | null => {
      if (!("keywords" in r) || !r.keywords) return null;
      const m = matchKeyword(raw, r.keywords);
      if (m.ok) return { kind: "keyword", name: m.keyword.name };
      if (m.reason === "ambiguous") this.#say("Ambiguous response, please clarify...");
      return null;
    };
    const last = this.#host.vars.get("LASTPOINT") as Vec2;
    switch (r.kind) {
      case "point": {
        frame.mods ??= [];
        const mods = frame.mods;
        const top = mods.at(-1);
        if (!raw) {
          if (top?.kind === "tk") {
            // Enter ends tracking: the last tracking point is the point
            this.#history.push(this.prompt);
            mods.pop();
            const end = top.pts.at(-1);
            return end ? this.#feedPoint(frame, end, "typed", [], false) : true;
          }
          if (top) return this.#refuse("Point required.");
          return r.allowNone
            ? this.#answer(frame, { kind: "none" }, raw)
            : this.#refuse("Point or option keyword required.");
        }
        const typed = this.#parsePoint(frame, raw, last);
        if (typed?.ok) {
          let p = typed.point;
          let via: PickVia = "typed";
          let refs: readonly string[] = [];
          let deferred = false;
          if (top?.kind === "osnap" && top.snap !== "none") {
            const from = frame.deferred ? undefined : this.base;
            const hit = this.#host.snap?.(p, top.snap, from) ?? null;
            if (!hit) return this.#refuse(`No ${top.snap} found for specified point.`);
            ({ point: p, refs } = hit);
            via = top.snap;
            deferred = hit.deferred === true;
          }
          this.#history.push(`${this.prompt}${raw}`);
          return this.#feedPoint(frame, p, via, refs, deferred);
        }
        if (typed) return this.#refuse(typed.message);
        const base = this.base;
        if (NUMBER.test(raw) && Number.isFinite(Number(raw)) && base && top?.kind !== "osnap") {
          // direct distance entry: that far along where the cursor (with ortho/polar) points
          const dir = this.#host.direction?.(base) ?? null;
          if (!dir)
            return this.#refuse(
              "Direct distance entry needs a direction: move the cursor, or type @distance<angle.",
            );
          const n = Number(raw);
          this.#history.push(`${this.prompt}${raw}`);
          return this.#feedPoint(
            frame,
            [base[0] + n * dir[0], base[1] + n * dir[1]],
            "typed",
            [],
            false,
          );
        }
        const k = keyword();
        if (k) return this.#answer(frame, k, raw);
        const snap = parseOverride(raw);
        const mod = snap ? null : parseModifier(raw);
        if (snap || mod) {
          this.#history.push(`${this.prompt}${raw}`);
          mods.push(
            snap
              ? { kind: "osnap", snap }
              : mod === "from"
                ? { kind: "from" }
                : mod === "m2p"
                  ? { kind: "m2p" }
                  : { kind: "tk", pts: [] },
          );
          return true;
        }
        return this.#refuse(this.#message ?? "Point or option keyword required.");
      }
      case "distance": {
        if (!raw)
          return r.default !== undefined
            ? this.#answer(frame, { kind: "number", n: r.default }, raw)
            : r.allowNone
              ? this.#answer(frame, { kind: "none" }, raw)
              : this.#refuse("Requires numeric distance, second point, or option keyword.");
        if (NUMBER.test(raw) && Number.isFinite(Number(raw)))
          return this.#answer(frame, { kind: "number", n: Number(raw) }, raw);
        const typed = parseTypedPoint(raw, last);
        if (typed?.ok)
          return this.#answer(
            frame,
            { kind: "number", n: distance(r.base, typed.point), at: typed.point },
            raw,
          );
        const k = keyword();
        return k
          ? this.#answer(frame, k, raw)
          : this.#refuse(
              this.#message ?? "Requires numeric distance, second point, or option keyword.",
            );
      }
      case "keyword": {
        if (!raw)
          return r.default !== undefined
            ? this.#answer(frame, { kind: "keyword", name: r.default }, raw)
            : r.allowNone
              ? this.#answer(frame, { kind: "none" }, raw)
              : this.#refuse("Invalid option keyword.");
        const k = keyword();
        return k
          ? this.#answer(frame, k, raw)
          : this.#refuse(this.#message ?? "Invalid option keyword.");
      }
      case "selection":
        return this.#selectionInput(frame, raw);
      case "angle": {
        if (!raw)
          return r.allowNone
            ? this.#answer(frame, { kind: "none" }, raw)
            : this.#refuse("Requires valid numeric angle or second point.");
        if (NUMBER.test(raw) && Number.isFinite(Number(raw)))
          return this.#answer(frame, { kind: "number", n: (Number(raw) * Math.PI) / 180 }, raw);
        const typed = parseTypedPoint(raw, last);
        if (typed?.ok)
          return this.#answer(
            frame,
            { kind: "number", n: angleFrom(r.base, typed.point), at: typed.point },
            raw,
          );
        const k = keyword();
        return k
          ? this.#answer(frame, k, raw)
          : this.#refuse(this.#message ?? "Requires valid numeric angle or second point.");
      }
      case "text":
        return this.#answer(frame, { kind: "text", text: raw || (r.default ?? "") }, raw);
    }
  }

  /**
   * `Select objects:` from the keyboard, as in the reference (Step 23): a point picks the nearest
   * topmost object there, or starts a window when it hits nothing; the options W, C, BOX, F, WP,
   * CP, ALL, L, P, R, A, U, AU, SI; each pick says "n found"; Enter ends the selection.
   * Scripts, the CLI and the agent select this way; a mouse adds through the host's selection.
   */
  #selectionInput(frame: Frame, raw: string): boolean {
    const r = frame.request as SelectionRequest;
    const sel = this.#selState(frame);
    const echo = () => this.#history.push(`${this.prompt}${raw}`);
    const last = this.#host.vars.get("LASTPOINT") as Vec2;
    const p = sel.pending;
    if (p) {
      if (!raw) {
        const min =
          p.kind === "F" ? 2 : p.kind === "WP" || p.kind === "CP" ? 3 : Number.POSITIVE_INFINITY;
        if (p.pts.length < min) return this.#refuse("Point or option keyword required.");
        echo();
        sel.pending = null;
        return this.#finishPending(frame, sel, p);
      }
      if (p.kind === "F" || p.kind === "WP" || p.kind === "CP") {
        const k = matchKeyword(raw, [kw("Undo")]);
        if (k.ok) {
          echo();
          p.pts.pop();
          return true;
        }
      }
      const typed = parseTypedPoint(raw, last);
      if (!typed?.ok) return this.#refuse(typed?.message ?? "Point or option keyword required.");
      echo();
      return this.#pendingPoint(frame, sel, typed.point);
    }
    if (!raw) {
      const ids = this.#currentSet(frame, sel);
      frame.picked = [];
      frame.sel = undefined;
      if (ids.length) this.#previous = ids;
      frame.consumed = true;
      const areas = sel.areas.length ? { areas: sel.areas } : {};
      return this.#answer(frame, { kind: "selection", ids, ...areas }, raw);
    }
    const typed = parseTypedPoint(raw, last);
    if (typed?.ok) {
      echo();
      this.#host.vars.set("LASTPOINT", typed.point);
      const hit = this.#pickAt(typed.point);
      if (hit) return this.#applyPick(frame, sel, [hit]);
      sel.pending = { kind: "BOX", pts: [typed.point] }; // implied windowing
      return true;
    }
    // The command's own options (SELECTSIMILAR's SEttings) come before the selection options.
    const own = r.keywords ? matchKeyword(raw, r.keywords) : null;
    if (own?.ok) {
      frame.picked = [];
      frame.sel = undefined;
      return this.#answer(frame, { kind: "keyword", name: own.keyword.name }, raw);
    }
    const m = matchKeyword(raw, SELECT_OPTIONS);
    if (!m.ok) {
      echo();
      this.#history.push("*Invalid selection*");
      return this.#refuse(
        "Expects a point or Window/Last/Crossing/BOX/ALL/Fence/WPolygon/CPolygon/Add/Remove/Previous/Undo/AUto/SIngle",
      );
    }
    echo();
    const ctx = { doc: this.#host.engine.doc, registry: this.#host.engine.registry };
    switch (m.keyword.name) {
      case "Window":
      case "Crossing":
      case "BOX":
        sel.pending = {
          kind: m.keyword.name === "BOX" ? "BOX" : m.keyword.name === "Window" ? "W" : "C",
          pts: [],
        };
        return true;
      case "Fence":
        sel.pending = { kind: "F", pts: [] };
        return true;
      case "WPolygon":
        sel.pending = { kind: "WP", pts: [] };
        return true;
      case "CPolygon":
        sel.pending = { kind: "CP", pts: [] };
        return true;
      case "ALL": {
        const doc = ctx.doc;
        return this.#applyPick(
          frame,
          sel,
          doc.entities.ids().filter((id) => layerThawed(doc, doc.entities.get(id)?.layerId ?? "")),
        );
      }
      case "Last": {
        const id = lastObject(ctx);
        return this.#applyPick(frame, sel, id ? [id] : []);
      }
      case "Previous":
        return this.#applyPick(
          frame,
          sel,
          this.#previous.filter((id) => ctx.doc.entities.has(id)),
        );
      case "Remove":
        sel.remove = true;
        return true;
      case "Add":
        sel.remove = false;
        return true;
      case "SIngle":
        sel.single = true;
        return true;
      case "Undo": {
        const op = sel.ops.pop();
        if (!op) return true;
        frame.picked = frame.picked.filter((id) => !op.added.includes(id));
        for (const id of op.removed) sel.removed.delete(id);
        return true;
      }
      default:
        return true; // AUto: what a point already does
    }
  }

  #selState(frame: Frame): SelState {
    frame.sel ??= {
      remove: false,
      single: (frame.request as SelectionRequest).single === true,
      pending: null,
      removed: new Set(),
      ops: [],
      areas: [],
    };
    return frame.sel;
  }

  /**
   * A crossing window or polygon dragged with the mouse at `Select objects:` (the editor tells):
   * remembered with the selection, as a typed C or CP is.
   */
  noteCrossing(pts: readonly Vec2[]): void {
    const frame = this.#stack.at(-1);
    if (frame?.request?.kind === "selection" && pts.length >= 3)
      this.#selState(frame).areas.push([...pts]);
  }

  /** The set being built: the host's (mouse) selection, plus typed picks, minus removals. */
  #currentSet(frame: Frame, sel: SelState): string[] {
    return [...new Set([...this.#host.selection(), ...frame.picked])].filter(
      (id) => !sel.removed.has(id),
    );
  }

  /** One pick operation's result, reported as the reference does; SIngle ends at the first find. */
  #applyPick(frame: Frame, sel: SelState, found: readonly string[]): boolean {
    const current = new Set(this.#currentSet(frame, sel));
    const first = sel.ops.length === 0;
    let text: string;
    if (sel.remove) {
      const removed = found.filter((id) => current.has(id));
      for (const id of removed) sel.removed.add(id);
      sel.ops.push({ added: [], removed });
      text = `${found.length} found, ${removed.length} removed, ${current.size - removed.length} total`;
    } else {
      const added = found.filter((id) => !current.has(id));
      for (const id of found) sel.removed.delete(id);
      frame.picked.push(...added.filter((id) => !frame.picked.includes(id)));
      sel.ops.push({ added, removed: [] });
      const dup = found.length - added.length;
      text = `${found.length} found${dup ? ` (${dup} duplicate)` : ""}${first ? "" : `, ${current.size + added.length} total`}`;
    }
    // A one-pick prompt (Select source object:) answers without a count, as in the reference.
    if (!(frame.request as SelectionRequest).single) this.#say(text);
    if (sel.single && found.length > 0) {
      const ids = this.#currentSet(frame, sel);
      frame.picked = [];
      frame.sel = undefined;
      if (ids.length) this.#previous = ids;
      this.#advance(frame, { kind: "selection", ids });
      frame.answers++;
    }
    return true;
  }

  #pendingPoint(frame: Frame, sel: SelState, pt: Vec2): boolean {
    const p = sel.pending as Pending;
    p.pts.push(pt);
    this.#host.vars.set("LASTPOINT", pt);
    if ((p.kind === "W" || p.kind === "C" || p.kind === "BOX") && p.pts.length === 2) {
      sel.pending = null;
      return this.#finishPending(frame, sel, p);
    }
    return true;
  }

  #finishPending(frame: Frame, sel: SelState, p: Pending): boolean {
    const ctx = { doc: this.#host.engine.doc, registry: this.#host.engine.registry };
    const [a, b] = p.pts as [Vec2, Vec2];
    let q: Query;
    if (p.kind === "F") q = { kind: "fence", pts: p.pts };
    else if (p.kind === "WP") q = { kind: "wpolygon", pts: p.pts };
    else if (p.kind === "CP") q = { kind: "cpolygon", pts: p.pts };
    else {
      const crossing = p.kind === "C" || (p.kind === "BOX" && b[0] < a[0]);
      q = { kind: crossing ? "crossing" : "window", box: bboxOfPoints([a, b]) };
      if (crossing) sel.areas.push(boxPolygon(q.box));
    }
    if (p.kind === "CP") sel.areas.push([...p.pts]);
    return this.#applyPick(frame, sel, runQuery(ctx, q));
  }

  /** The object a typed point picks: the nearest within tolerance, topmost on ties. */
  #pickAt(pt: Vec2): string | null {
    if (this.#host.pick) return this.#host.pick(pt, this.#host.tolerance());
    const doc = this.#host.engine.doc;
    const reg = this.#host.engine.registry;
    const tol = this.#host.tolerance();
    let best: { id: string; d: number } | null = null;
    for (const id of doc.entities.ids()) {
      const e = doc.entities.get(id) as Entity;
      if (!layerShown(doc, e.layerId) || doc.layers[e.layerId]?.locked) continue;
      const d = reg.distance(e, pt);
      if (d <= tol && (!best || d <= best.d)) best = { id, d };
    }
    return best?.id ?? null;
  }

  /** While a window, fence or polygon waits for points, what the cursor would add (the ghost). */
  selectionPreview(
    cursor: Vec2,
  ): { box?: BBox & { mode: "window" | "crossing" }; pts?: Vec2[]; closed?: boolean } | null {
    const p = this.#stack.at(-1)?.sel?.pending;
    if (!p || p.pts.length === 0) return null;
    if (p.kind === "F") return { pts: [...p.pts, cursor], closed: false };
    if (p.kind === "WP" || p.kind === "CP") return { pts: [...p.pts, cursor], closed: true };
    const a = p.pts[0] as Vec2;
    const crossing = p.kind === "C" || (p.kind === "BOX" && cursor[0] < a[0]);
    return { box: { ...bboxOfPoints([a, cursor]), mode: crossing ? "crossing" : "window" } };
  }

  /** Is the runtime waiting for a point (a click should be a point, not a pick)? */
  get wantsPoint(): boolean {
    const f = this.#stack.at(-1);
    const r = f?.request;
    return (
      !!r &&
      (r.kind === "point" || r.kind === "distance" || r.kind === "angle" || !!f?.sel?.pending)
    );
  }

  /** At `Remove objects:` a click removes from the set. */
  get removing(): boolean {
    return this.#stack.at(-1)?.sel?.remove === true;
  }

  /** The last selection set a command used (`P`). */
  get previous(): readonly string[] {
    return this.#previous;
  }

  #refuse(message: string): false {
    this.#say(message);
    return false;
  }

  /**
   * A typed point: `#x,y` is absolute; with dynamic input on, a second point without `@` is
   * relative (DYNPICOORDS 0); inside FROM and TK, relative input is from their point.
   */
  #parsePoint(frame: Frame, raw: string, last: Vec2) {
    let from = last;
    for (const m of [...(frame.mods ?? [])].reverse()) {
      if (m.kind === "from" && m.base) {
        from = m.base;
        break;
      }
      if (m.kind === "tk" && m.pts.length > 0) {
        from = m.pts.at(-1) as Vec2;
        break;
      }
    }
    let t = raw.trim();
    if (t.startsWith("#")) t = t.slice(1);
    else if (
      this.#dynamic &&
      this.#host.vars.num("DYNPICOORDS") === 0 &&
      this.base &&
      !t.startsWith("@") &&
      parseTypedPoint(t, from)?.ok
    )
      t = `@${t}`;
    return parseTypedPoint(t, from);
  }

  /**
   * A point reaches the prompt (typed or clicked, already snapped and echoed): the point modifiers
   * take it first (FROM's base, M2P's halves, TK's path), then a deferred tangent/perpendicular is
   * resolved, then the script gets it.
   */
  #feedPoint(
    frame: Frame,
    point: Vec2,
    via: PickVia,
    refs: readonly string[],
    deferred: boolean,
  ): boolean {
    let p = point;
    let v = via;
    let rf = refs;
    const mods = frame.mods ?? [];
    if (mods.at(-1)?.kind === "osnap") mods.pop();
    for (let top = mods.at(-1); top; top = mods.at(-1)) {
      if (top.kind === "from") {
        if (!top.base) {
          top.base = p;
          return true;
        }
        mods.pop(); // the offset point is the point
      } else if (top.kind === "m2p") {
        if (!top.first) {
          top.first = p;
          return true;
        }
        mods.pop();
        p = [(top.first[0] + p[0]) / 2, (top.first[1] + p[1]) / 2];
        v = "typed";
        rf = [];
      } else if (top.kind === "tk") {
        const last = top.pts.at(-1);
        top.pts.push(
          last
            ? Math.abs(p[0] - last[0]) >= Math.abs(p[1] - last[1])
              ? [p[0], last[1]]
              : [last[0], p[1]]
            : p,
        );
        return true;
      } else mods.pop();
    }
    const tanper = v === "tangent" || v === "perpendicular";
    if (tanper && rf[0] && frame.request?.kind === "point" && frame.request.objects)
      return this.#finishPoint(
        frame,
        { kind: "point", p, on: { via: v as "tangent" | "perpendicular", ref: rf[0] } },
        p,
        v,
        rf,
      );
    const first = frame.deferred;
    frame.deferred = undefined;
    if (first) {
      const second =
        tanper && deferred && rf[0]
          ? { point: p, deferred: { kind: v as Deferred["kind"], ref: rf[0], pick: p } }
          : { point: p };
      const ends = resolveDeferred(
        this.#host.engine.doc,
        this.#host.engine.registry,
        first,
        second,
      );
      if (ends)
        return this.#finishPoint(
          frame,
          { kind: "point", p: ends[1], from: ends[0] },
          ends[1],
          v,
          rf,
        );
    } else if (tanper && deferred && rf[0])
      frame.deferred = { kind: v as Deferred["kind"], ref: rf[0], pick: p };
    return this.#finishPoint(frame, { kind: "point", p }, p, v, rf);
  }

  #finishPoint(
    frame: Frame,
    answer: Answer,
    p: Vec2,
    via: PickVia,
    refs: readonly string[],
  ): boolean {
    frame.answers++;
    frame.points.push({ point: p, via, refs });
    this.#host.vars.set("LASTPOINT", p);
    this.#advance(frame, answer);
    return true;
  }

  #answer(frame: Frame, answer: Answer, echo: string, picked?: Picked): boolean {
    this.#history.push(`${this.prompt}${echo}`);
    frame.answers++;
    frame.mods = undefined;
    frame.deferred = undefined;
    if (picked) {
      frame.points.push(picked);
      this.#host.vars.set("LASTPOINT", picked.point);
    }
    this.#advance(frame, answer);
    return true;
  }

  #advance(frame: Frame, first: Reply | undefined): void {
    let reply = first;
    for (;;) {
      let step: IteratorResult<Step, void>;
      try {
        step = reply === undefined ? frame.gen.next() : frame.gen.next(reply);
      } catch (e) {
        if (!(e instanceof OpError)) throw e;
        this.#fail(e);
        this.#pop(frame);
        return;
      }
      if (step.done) {
        this.#pop(frame);
        return;
      }
      const v = step.value;
      if ("prompt" in v) {
        frame.request = v;
        return;
      }
      reply = { kind: "done", ok: this.#effect(frame, v) };
    }
  }

  #pop(frame: Frame): void {
    const i = this.#stack.indexOf(frame);
    if (i >= 0) this.#stack.splice(i, 1);
    if (frame.consumed) this.#host.select?.([]);
    const outer = this.#stack.at(-1);
    if (outer) this.#history.push(`Resuming ${outer.def.name} command.`);
  }

  #effect(frame: Frame, e: Effect): boolean {
    const { engine } = this.#host;
    switch (e.kind) {
      case "commit":
        try {
          const record = engine.execute(e.command, {
            picks: this.#picksFor(frame, e.command),
            run: frame.run ?? { name: frame.def.name },
          });
          frame.run = record.run;
          frame.commits++;
          return true;
        } catch (err) {
          if (!(err instanceof OpError)) throw err;
          this.#fail(err);
          return false;
        }
      case "undoOwn":
        if (frame.commits === 0 || !engine.canUndo) return false;
        engine.undo();
        frame.commits--;
        return true;
      case "undo":
        return this.#group("undo");
      case "redo":
        return this.#group("redo");
      case "message":
        this.#say(e.text);
        return true;
      case "previous":
        if (e.ids.length) this.#previous = [...e.ids];
        frame.consumed = true;
        return true;
      case "shell":
        return this.#host.shell?.(e.action) ?? false;
      case "clipboard":
        this.#clip = e.text;
        this.#host.clipboard?.write(e.text);
        return true;
      case "select":
        this.#host.select?.(e.ids);
        frame.consumed = false; // a command that selects (QSELECT, SELECTSIMILAR) leaves its result
        return true;
    }
  }

  /**
   * U and REDO work per command, as in the reference: a LINE of three segments is three
   * transactions and one U. U then prints the name of the command it took back.
   */
  #group(kind: "undo" | "redo"): boolean {
    const { engine } = this.#host;
    const top = () => (kind === "undo" ? engine.undoTop : engine.redoTop);
    const first = top();
    if (first === undefined) return false;
    const run = first.run;
    do engine[kind]();
    while (run && top()?.run?.id === run.id);
    if (run && kind === "undo") this.#say(run.name);
    return true;
  }

  /** The picks of this command run that fill a point argument, by exact equality (last wins). */
  #picksFor(frame: Frame, command: Command): Pick[] {
    const out: Pick[] = [];
    for (const [path, p] of pointPaths(command.args)) {
      let pick: Picked | undefined;
      for (const g of frame.points) if (g.point[0] === p[0] && g.point[1] === p[1]) pick = g;
      if (pick) out.push({ path, via: pick.via, refs: [...pick.refs] });
    }
    return out;
  }

  #fail(e: OpError): void {
    this.#say(formatOpError(e));
    this.#failure = this.#message;
  }

  #say(text: string): void {
    this.#message = text;
    this.#history.push(text);
  }

  #notify(): void {
    for (const l of this.#listeners) l();
  }
}
