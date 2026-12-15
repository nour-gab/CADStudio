import { NumSchema, Vec2Schema } from "@cadweb/doc-model";
import { type Engine, setVar } from "@cadweb/engine";
import { OpError } from "@cadweb/ops";
import { z } from "zod";

/**
 * System variables (ADR 0017): every setting has a name, a type, a default and a scope.
 * - drawing: travels with the drawing (units, precision, snap spacing);
 * - user: the person's preferences (running snaps, pickfirst), never changed by opening a file;
 * - session: forgotten on reload (last point, last radius).
 * `SETVAR`, typing a name at the command line, the status bar and the agent all use this one table.
 */
export type VarScope = "drawing" | "user" | "session";
export type VarDef = {
  readonly name: string;
  readonly scope: VarScope;
  readonly schema: z.ZodType;
  readonly default: unknown;
  readonly summary: string;
};

const flag = z.union([z.literal(0), z.literal(1)]);
const int = (min: number, max: number) => z.number().int().min(min).max(max);

/** Object snap bits, as `OSMODE` stores them. Only the kinds the snapper has today are listed. */
export const OSNAP_BITS = {
  endpoint: 1,
  midpoint: 2,
  center: 4,
  node: 8, // point objects (Part 4): no provider yet
  quadrant: 16,
  intersection: 32,
  insertion: 64, // blocks and text (Part 4): no provider yet
  perpendicular: 128,
  tangent: 256,
  nearest: 512,
  gcenter: 1024,
  apparent: 2048,
  extension: 4096,
  parallel: 8192,
} as const;
/** OSMODE bit that suspends running snaps without forgetting which are chosen (F3). */
export const OSNAP_OFF = 16384;

// Defaults keep Part 2's behaviour where it differs from the reference (listed in the parity
// report): OSMODE also snaps midpoints and quadrants, SNAPMODE is on, PICKBOX is 8 px.
export const VARS: readonly VarDef[] = [
  {
    name: "OSMODE",
    scope: "user",
    schema: int(0, 32767),
    default: 55,
    summary:
      "running object snaps, as bits: 1 end, 2 mid, 4 center, 16 quadrant, 32 intersection; 16384 all off (F3)",
  },
  {
    name: "GRIDMODE",
    scope: "drawing",
    schema: flag,
    default: 1,
    summary: "show the grid (F7)",
  },
  {
    name: "ORTHOMODE",
    scope: "drawing",
    schema: flag,
    default: 0,
    summary:
      "ortho (F8): points only horizontal or vertical from the last point; Shift held flips it",
  },
  {
    name: "AUTOSNAP",
    scope: "user",
    schema: int(0, 63),
    default: 63,
    summary:
      "1 marker, 2 magnet, 4 snap tooltip, 8 polar tracking (F10), 16 object snap tracking (F11), 32 tracking tooltip",
  },
  {
    name: "POLARANG",
    scope: "user",
    schema: NumSchema.pipe(z.number().positive().max(360)),
    default: 90,
    summary: "polar tracking increment angle, in degrees",
  },
  {
    name: "POLARADDANG",
    scope: "user",
    schema: z.string(),
    default: "",
    summary: "additional polar tracking angles, separated by ; (used when POLARMODE has 4)",
  },
  {
    name: "POLARMODE",
    scope: "user",
    schema: int(0, 15),
    default: 0,
    summary:
      "2: object snap tracking uses the polar angles (else only orthogonal); 4: use POLARADDANG",
  },
  {
    name: "SNAPTYPE",
    scope: "user",
    schema: flag,
    default: 0,
    summary: "0 grid snap, 1 polar snap (lengths along polar tracking lines in POLARDIST steps)",
  },
  {
    name: "POLARDIST",
    scope: "user",
    schema: NumSchema.pipe(z.number().nonnegative()),
    default: 0,
    summary: "polar snap increment (0: SNAPUNIT)",
  },
  {
    name: "APERTURE",
    scope: "user",
    schema: int(1, 50),
    default: 10,
    summary: "object snap target size, in pixels",
  },
  {
    name: "DYNMODE",
    scope: "user",
    schema: int(0, 3),
    default: 3,
    summary: "dynamic input (F12): 1 pointer input, 2 dimension input, 3 both; 0 off",
  },
  {
    name: "DYNPICOORDS",
    scope: "user",
    schema: flag,
    default: 0,
    summary: "dynamic input: 0 a second point is relative (# for absolute), 1 absolute",
  },
  {
    name: "COLORTHEME",
    scope: "user",
    schema: int(0, 2),
    default: 0,
    summary:
      "interface and canvas theme: 0 dark (Catppuccin Mocha), 1 light (Catppuccin Latte), 2 high contrast",
  },
  {
    name: "SNAPMODE",
    scope: "drawing",
    schema: flag,
    default: 1,
    summary: "snap to the snap grid (F9)",
  },
  {
    name: "SNAPUNIT",
    scope: "drawing",
    schema: NumSchema.pipe(z.number().nonnegative()),
    default: 10,
    summary: "snap grid spacing",
  },
  {
    name: "GRIDUNIT",
    scope: "drawing",
    schema: NumSchema.pipe(z.number().nonnegative()),
    default: 10,
    summary: "displayed grid spacing (0: adaptive)",
  },
  {
    name: "PICKFIRST",
    scope: "user",
    schema: flag,
    default: 1,
    summary: "select first, then the command",
  },
  {
    name: "PICKADD",
    scope: "user",
    schema: int(0, 2),
    default: 2,
    summary: "0: a pick replaces the selection, Shift adds; 1 or 2: a pick adds, Shift removes",
  },
  {
    name: "GRIPS",
    scope: "user",
    schema: flag,
    default: 1,
    summary: "show grips on selected objects",
  },
  {
    name: "GRIPSIZE",
    scope: "user",
    schema: int(1, 255),
    default: 5,
    summary: "grip box half-size, in pixels",
  },
  {
    name: "GRIPOBJLIMIT",
    scope: "user",
    schema: int(0, 32767),
    default: 100,
    summary: "no grips when more objects than this are selected (0: no limit)",
  },
  {
    name: "PICKAUTO",
    scope: "user",
    schema: int(0, 7),
    default: 1,
    summary:
      "1: implied windowing; 4: press and drag draws a lasso instead of a box (the reference's default is 5)",
  },
  {
    name: "SELECTIONCYCLING",
    scope: "user",
    schema: int(0, 2),
    default: 2,
    summary: "Shift+Space cycles through overlapping objects under the cursor (0: off)",
  },
  {
    name: "SELECTSIMILARMODE",
    scope: "user",
    schema: int(0, 255),
    default: 130,
    summary:
      "what SELECTSIMILAR matches besides type: 1 color, 2 layer, 4 linetype, 8 ltscale, 16 lineweight",
  },
  {
    name: "GRIPCOLOR",
    scope: "user",
    schema: int(1, 255),
    default: 150,
    summary: "colour number of unselected (cold) grips",
  },
  {
    name: "GRIPHOVER",
    scope: "user",
    schema: int(1, 255),
    default: 11,
    summary: "colour number of the grip under the cursor",
  },
  {
    name: "GRIPHOT",
    scope: "user",
    schema: int(1, 255),
    default: 12,
    summary: "colour number of hot (selected) grips",
  },
  {
    name: "PICKBOX",
    scope: "user",
    schema: int(0, 50),
    default: 8,
    summary: "pick and snap distance, in pixels",
  },
  {
    name: "LUPREC",
    scope: "drawing",
    schema: int(0, 8),
    default: 4,
    summary: "decimal places shown for lengths",
  },
  {
    name: "ANGDIR",
    scope: "drawing",
    schema: flag,
    default: 0,
    summary: "1: typed angles are clockwise (included angles of ARC); 0: counter-clockwise",
  },
  {
    name: "AUPREC",
    scope: "drawing",
    schema: int(0, 8),
    default: 0,
    summary: "decimal places shown for angles",
  },
  {
    name: "CLAYER",
    scope: "drawing",
    schema: z.string().min(1),
    default: "0",
    summary: "the current layer, by name: new objects are drawn on it",
  },
  {
    name: "PDMODE",
    scope: "drawing",
    schema: int(0, 100).refine(
      (v) => v % 32 <= 4 && v < 128,
      "0-4, plus 32 (circle) and/or 64 (square)",
    ),
    default: 0,
    summary: "how points are drawn: 0 dot, 1 nothing, 2 +, 3 x, 4 tick; +32 circle, +64 square",
  },
  {
    name: "PDSIZE",
    scope: "drawing",
    schema: NumSchema,
    default: 0,
    summary: "point size: > 0 drawing units, 0 is 5% of the view height, < 0 percent of it",
  },
  {
    name: "LTSCALE",
    scope: "drawing",
    schema: NumSchema.pipe(z.number().positive()),
    default: 1,
    summary: "global linetype scale: every dash pattern is multiplied by it",
  },
  {
    name: "QPMODE",
    scope: "user",
    schema: flag,
    default: 0,
    summary: "Quick Properties: show a small properties panel when objects are selected",
  },
  {
    name: "LASTPOINT",
    scope: "session",
    schema: Vec2Schema,
    default: [0, 0],
    summary: "the last point entered",
  },
  {
    name: "PLINEWID",
    scope: "drawing",
    schema: NumSchema.pipe(z.number().nonnegative()),
    default: 0,
    summary: "default width of new polyline segments (PLINE Width)",
  },
  {
    name: "POLYSIDES",
    scope: "session",
    schema: int(3, 1024),
    default: 4,
    summary: "default number of sides for POLYGON",
  },
  {
    name: "DONUTID",
    scope: "session",
    schema: NumSchema.pipe(z.number().nonnegative()),
    default: 0.5,
    summary: "default inside diameter for DONUT",
  },
  {
    name: "DONUTOD",
    scope: "session",
    schema: NumSchema.pipe(z.number().positive()),
    default: 1,
    summary: "default outside diameter for DONUT",
  },
  {
    name: "OFFSETDIST",
    scope: "session",
    schema: NumSchema,
    default: -1,
    summary: "default offset distance (XLINE Offset; < 0 means Through)",
  },
  {
    name: "COPYMODE",
    scope: "user",
    schema: int(0, 1),
    default: 0,
    summary: "COPY makes several copies (0) or one (1)",
  },
  {
    name: "SPLINESEGS",
    scope: "drawing",
    schema: int(-32768, 32767),
    default: 8,
    summary: "PEDIT Spline: line segments per span of the spline (negative: arcs in the reference)",
  },
  {
    name: "SPLINETYPE",
    scope: "drawing",
    schema: int(5, 6),
    default: 6,
    summary: "PEDIT Spline: quadratic (5) or cubic (6) B-spline",
  },
  {
    name: "PEDITACCEPT",
    scope: "user",
    schema: int(0, 1),
    default: 0,
    summary: "PEDIT turns a picked line or arc into a polyline without asking (1)",
  },
  {
    name: "FILLETRAD",
    scope: "drawing",
    schema: NumSchema.pipe(z.number().min(0)),
    default: 0,
    summary: "FILLET radius (0: a sharp corner)",
  },
  {
    name: "TRIMMODE",
    scope: "user",
    schema: int(0, 1),
    default: 1,
    summary: "FILLET and CHAMFER trim (1) or keep (0) the selected objects",
  },
  {
    name: "CHAMFERA",
    scope: "drawing",
    schema: NumSchema.pipe(z.number().min(0)),
    default: 0,
    summary: "CHAMFER first distance (Distance method)",
  },
  {
    name: "CHAMFERB",
    scope: "drawing",
    schema: NumSchema.pipe(z.number().min(0)),
    default: 0,
    summary: "CHAMFER second distance (Distance method)",
  },
  {
    name: "CHAMFERC",
    scope: "drawing",
    schema: NumSchema.pipe(z.number().min(0)),
    default: 0,
    summary: "CHAMFER length on the first line (Angle method)",
  },
  {
    name: "CHAMFERD",
    scope: "drawing",
    schema: NumSchema,
    default: 0,
    summary: "CHAMFER angle from the first line, degrees (Angle method)",
  },
  {
    name: "CHAMMODE",
    scope: "session",
    schema: int(0, 1),
    default: 0,
    summary: "CHAMFER method: 0 two distances, 1 a length and an angle",
  },
  {
    name: "OFFSETERASE",
    scope: "user",
    schema: int(0, 1),
    default: 0,
    summary: "OFFSET erases the source object (1) or keeps it (0)",
  },
  {
    name: "OFFSETGAPTYPE",
    scope: "user",
    schema: int(0, 2),
    default: 0,
    summary:
      "OFFSET of polylines: an outside corner's gap is extended (0), rounded with an arc (1) or chamfered (2)",
  },
  {
    name: "OFFSETLAYER",
    scope: "session",
    schema: int(0, 1),
    default: 0,
    summary: "cadweb: OFFSET's Layer option, 0 Source, 1 Current (the reference keeps it unnamed)",
  },
  {
    name: "TRIMEXTENDMODE",
    scope: "user",
    schema: int(0, 1),
    default: 1,
    summary: "TRIM and EXTEND: 1 Quick (every object is an edge), 0 Standard (select edges)",
  },
  {
    name: "EDGEMODE",
    scope: "user",
    schema: int(0, 1),
    default: 0,
    summary: "TRIM and EXTEND: 1 extends cutting edges to their implied lines/circles, 0 not",
  },
  {
    name: "PROJMODE",
    scope: "user",
    schema: int(0, 2),
    default: 1,
    summary: "TRIM and EXTEND projection (0 None, 1 UCS, 2 View); no effect in 2D",
  },
  {
    name: "CIRCLERAD",
    scope: "session",
    schema: NumSchema.pipe(z.number().nonnegative()),
    default: 0,
    summary: "default radius for CIRCLE (0: none)",
  },
];

/** Where user-scope values are kept between sessions: localStorage in the app, memory in tests. */
export interface Preferences {
  load(name: string): unknown;
  save(name: string, value: unknown): void;
}
export const memoryPreferences = (): Preferences => {
  const m = new Map<string, unknown>();
  return { load: (n) => m.get(n), save: (n, v) => void m.set(n, v) };
};

const BY_NAME = new Map(VARS.map((v) => [v.name, v]));
export const varDef = (name: string): VarDef | undefined => BY_NAME.get(name.trim().toUpperCase());

/**
 * Drawing-scope values live IN the drawing once `attach`ed to an engine (Step 19): reading one reads
 * `doc.vars`, setting one commits a `var.set` op, so it undoes, is logged and is saved with the file.
 * Until then (and for a variable the drawing does not set) the value kept here applies: the default,
 * or what the host configured before attaching (an editor's grid size).
 */
export class Vars {
  readonly #values = new Map<string, unknown>();
  readonly #prefs: Preferences;
  readonly #listeners = new Set<() => void>();
  #engine: Engine | null = null;

  constructor(prefs: Preferences = memoryPreferences(), initial: Record<string, unknown> = {}) {
    this.#prefs = prefs;
    for (const def of VARS) {
      const saved = def.scope === "user" ? def.schema.safeParse(prefs.load(def.name)) : null;
      this.#values.set(def.name, saved?.success ? saved.data : def.default);
    }
    for (const [name, value] of Object.entries(initial)) this.set(name, value);
  }

  /** Read and write drawing-scope variables through this engine's drawing. Once per Vars. */
  attach(engine: Engine): void {
    if (this.#engine === engine) return;
    if (this.#engine) throw new Error("Vars is already attached to another engine");
    this.#engine = engine;
    // An undo or redo of a var.set changes values without going through set(): tell listeners.
    engine.subscribe(({ record }) => {
      if (record.ops.some((o) => o.op.t === "var.set")) for (const l of this.#listeners) l();
    });
  }

  get(name: string): unknown {
    const def = varDef(name);
    if (!def) throw new OpError("NOT_FOUND", `system variable ${name}`, { path: [name] });
    const inDrawing = def.scope === "drawing" ? this.#engine?.doc.vars[def.name] : undefined;
    return inDrawing ?? this.#values.get(def.name);
  }
  num(name: string): number {
    return this.get(name) as number;
  }

  /** Validates by the variable's schema; an invalid value is an OpError and changes nothing. */
  set(name: string, value: unknown): void {
    const def = varDef(name);
    if (!def) throw new OpError("NOT_FOUND", `system variable ${name}`, { path: [name] });
    const parsed = def.schema.safeParse(value);
    if (!parsed.success)
      throw new OpError(
        "INVALID",
        `${def.name}: ${parsed.error.issues[0]?.message ?? "invalid value"}`,
        {
          path: [def.name],
        },
      );
    if (def.scope === "drawing" && this.#engine) {
      if (this.get(def.name) !== parsed.data)
        this.#engine.execute(setVar({ name: def.name, value: parsed.data as number | string }));
      return; // the commit notifies listeners
    }
    this.#values.set(def.name, parsed.data);
    if (def.scope === "user") this.#prefs.save(def.name, parsed.data);
    for (const l of this.#listeners) l();
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
}
