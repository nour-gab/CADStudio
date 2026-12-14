import {
  aciToHex,
  colorToHex,
  type Drawing,
  type Entity,
  type EntityRegistry,
  isInk,
  layerShown,
} from "@cadweb/doc-model";
import type { Editor, Preview, SnapKind, SnapResult, SpatialIndex } from "@cadweb/editor";
import { bboxExpand, type Primitive, type Vec2 } from "@cadweb/geometry";
import { type Camera, pixelSize, visibleBounds } from "@cadweb/view";
import { gridSpacing } from "./grid";

/**
 * The canvas colours. `ink` replaces white and black entities, as the reference's colour 7 does
 * ("white" on a dark canvas, black on a light one), so the default layer stays visible in both themes.
 */
export type Palette = {
  readonly background: string;
  readonly ink: string;
  readonly selected: string;
  readonly ghost: string;
  readonly crossing: string;
  readonly grid: string;
  readonly gridMajor: string;
};

/** Catppuccin Mocha (dark) and Latte (light), https://catppuccin.com/palette. ADR 0018. */
export const PALETTES = {
  dark: {
    background: "#1e1e2e", // base
    ink: "#cdd6f4", // text
    selected: "#89b4fa", // blue
    ghost: "#f9e2af", // yellow
    crossing: "#a6e3a1", // green
    grid: "#313244", // surface0
    gridMajor: "#45475a", // surface1
  },
  light: {
    background: "#eff1f5",
    ink: "#4c4f69",
    selected: "#1e66f5",
    ghost: "#df8e1d",
    crossing: "#40a02b",
    grid: "#dce0e8", // crust
    gridMajor: "#bcc0cc", // surface1
  },
  /** COLORTHEME 2: pure black and white, saturated accents (low vision, projectors). */
  contrast: {
    background: "#000000",
    ink: "#ffffff",
    selected: "#00ffff",
    ghost: "#ffff00",
    crossing: "#00ff00",
    grid: "#262626",
    gridMajor: "#4d4d4d",
  },
} as const satisfies Record<string, Palette>;

/** The default palette (dark, like the reference's model space). */
export const COLORS: Palette = PALETTES.dark;

/** One entity as a renderer should draw it: the decisions (colour, highlight, shape) already made. */
export type SceneEntity = {
  /** Stable identity across frames (the entity id), used to diff frames. */
  readonly key: string;
  readonly entity: Entity;
  /** Always `#rrggbb`, lower case: every adapter can parse it, and no user string reaches markup. */
  readonly color: string;
  readonly selected: boolean;
  /** SVG dash array in screen pixels ("12 6"); "" is a solid line. */
  readonly dash: string;
  /** On a locked layer: drawn at half strength (the reference's LAYLOCKFADECTL 50). */
  readonly faded: boolean;
  /**
   * What to draw, in world units: the registry's curve primitives (ADR 0004). Renderers draw
   * primitives and never look at `entity.type`, so a new entity kind needs no renderer change.
   */
  readonly primitives: readonly Primitive[];
  /** Filled outlines (world units) drawn under the curves: wide polylines, donuts. Usually empty. */
  readonly fills: readonly (readonly Vec2[])[];
  /** For POINT entities: the PDMODE/PDSIZE the glyph in `primitives` was drawn with; else "". */
  readonly glyph: string;
};

/**
 * Everything a renderer needs for ONE frame, as plain data. The scene decides WHAT is drawn; the
 * renderer decides HOW (SVG, WebGL, a test double). Because it is data, "what would be on screen?"
 * is an ordinary test.
 *
 * Identity is part of the contract: `entities` is the SAME array as last frame while the drawing,
 * selection and camera are unchanged (a mouse move), and each SceneEntity is the same object while
 * it looks the same. Renderers and `diffScene` skip unchanged work with `===`.
 */
export type Scene = {
  readonly camera: Camera;
  readonly palette: Palette;
  /** Real entities on visible layers, culled to the screen, bottom to top. */
  readonly entities: readonly SceneEntity[];
  /** The active tool's temporary shapes (world units). Redrawn every frame, never diffed. */
  readonly ghosts: readonly (readonly Primitive[])[];
  readonly box: Preview["box"] | undefined;
  /** Grips of the selected objects (world points, `#rrggbb` by state), drawn as GRIPSIZE squares. */
  readonly grips: readonly { readonly point: Vec2; readonly color: string }[];
  /** A lasso being drawn (world points). */
  readonly lasso: Preview["lasso"] | undefined;
  readonly gripSize: number;
  /** The hovered object's shape (selection preview), drawn thick. */
  readonly hover: readonly Primitive[] | undefined;
  readonly snap:
    | {
        readonly point: Vec2;
        readonly kind: SnapKind;
        /** Polar and tracking paths, dotted. */
        readonly lines?: readonly { readonly a: Vec2; readonly b: Vec2 }[];
        /** "Endpoint", "Polar: 12.0000 < 30°" … (AUTOSNAP 4 and 32). */
        readonly tooltip?: string;
      }
    | undefined;
  /** Points acquired for object snap tracking (small plus signs). */
  readonly acquired: readonly Vec2[];
  /** World spacing between grid lines at this zoom, or null when the grid is off. */
  readonly gridSpacing: number | null;
};

export type SceneInput = {
  readonly doc: Drawing;
  readonly registry: EntityRegistry;
  readonly index: SpatialIndex;
  readonly selection: readonly string[];
  readonly preview: Preview;
  readonly snap: (SnapResult & { readonly lines?: readonly { a: Vec2; b: Vec2 }[] }) | null;
  /** The snap tooltip text (the app formats it from the snap and the base point). */
  readonly snapTooltip?: string;
  readonly acquired?: readonly Vec2[];
  readonly camera: Camera;
  /** Base grid size in drawing units; 0 hides the grid. */
  readonly gridSize: number;
  /** Defaults to COLORS (dark). */
  readonly palette?: Palette;
  readonly grips?: readonly Vec2[];
  readonly hotGrips?: readonly Vec2[];
  readonly hoverGrip?: Vec2 | null;
  /** Colour numbers (ACI) of cold, hover and hot grips: GRIPCOLOR, GRIPHOVER, GRIPHOT. */
  readonly gripColors?: { readonly cold: number; readonly hover: number; readonly hot: number };
  readonly gripSize?: number;
  readonly hover?: string | null;
};

const NAMES: Partial<Record<SnapKind, string>> = {
  endpoint: "Endpoint",
  midpoint: "Midpoint",
  center: "Center",
  quadrant: "Quadrant",
  intersection: "Intersection",
  gcenter: "Geometric Center",
  node: "Node",
  insertion: "Insertion",
  perpendicular: "Perpendicular",
  tangent: "Tangent",
  nearest: "Nearest",
  apparent: "Extended Intersection",
  extension: "Extension",
  parallel: "Parallel",
};

/**
 * The tooltip at the snap marker: the snap's name (AUTOSNAP 4), or for polar, tracking and ortho
 * the distance and angle from the base point (AUTOSNAP 32), as the reference shows them.
 */
export const snapTooltip = (editor: Editor): string | undefined => {
  const s = editor.snap;
  if (!s) return undefined;
  const auto = editor.vars.num("AUTOSNAP");
  const name = NAMES[s.kind];
  if (name) return auto & 4 ? (s.deferred ? `Deferred ${name}` : name) : undefined;
  const base = editor.runtime.base;
  if (!(auto & 32) || !base || (s.kind !== "polar" && s.kind !== "ortho" && s.kind !== "tracking"))
    return undefined;
  const d = Math.hypot(s.point[0] - base[0], s.point[1] - base[1]);
  const deg =
    ((Math.atan2(s.point[1] - base[1], s.point[0] - base[0]) * 180) / Math.PI + 360) % 360;
  const label = s.kind === "polar" ? "Polar" : s.kind === "ortho" ? "Ortho" : "Tracking";
  const shown = deg.toFixed(editor.vars.num("AUPREC"));
  const angle = Number(shown) === 360 ? (0).toFixed(editor.vars.num("AUPREC")) : shown;
  return `${label}: ${d.toFixed(editor.vars.num("LUPREC"))} < ${angle}°`;
};

/** The scene input for an editor and a camera: what an app's frame loop passes every frame. */
export const sceneInput = (editor: Editor, camera: Camera): SceneInput => ({
  doc: editor.engine.doc,
  registry: editor.engine.registry,
  index: editor.index,
  selection: editor.selection.ids,
  preview: editor.preview,
  grips: editor.grips,
  hotGrips: editor.hotGrips,
  hoverGrip: editor.hoverGrip,
  gripColors: {
    cold: editor.vars.num("GRIPCOLOR"),
    hover: editor.vars.num("GRIPHOVER"),
    hot: editor.vars.num("GRIPHOT"),
  },
  gripSize: editor.vars.num("GRIPSIZE"),
  hover: editor.hover,
  snap: editor.snap,
  acquired: editor.acquired.map((a) => a.point),
  snapTooltip: snapTooltip(editor),
  camera,
  // GRIDMODE (F7) shows the grid; GRIDUNIT is its spacing. COLORTHEME 1 is the light theme.
  gridSize: editor.vars.num("GRIDMODE") === 1 ? editor.gridSize : 0,
  palette:
    [PALETTES.dark, PALETTES.light, PALETTES.contrast][editor.vars.num("COLORTHEME")] ??
    PALETTES.dark,
});

/**
 * The dash array of an entity in screen pixels: its linetype (own, else its layer's) times
 * LTSCALE times its own ltscale. Dots (0) draw as 1 px; a pattern denser than 2 px a repeat is
 * drawn solid, as the reference does, so a zoomed-out hidden line doesn't turn to grey mush.
 */
export const dashArray = (doc: Drawing, e: Entity, px: number): string => {
  const name = (e.linetype ?? doc.layers[e.layerId]?.linetype ?? "CONTINUOUS").toUpperCase();
  const pattern = doc.linetypes[name]?.pattern;
  if (!pattern?.length) return "";
  const ltscale = typeof doc.vars.LTSCALE === "number" ? doc.vars.LTSCALE : 1;
  const k = (ltscale * (e.ltscale ?? 1)) / px;
  const dashes = pattern.map((v) => Math.max(Math.abs(v) * k, 1));
  if (dashes.reduce((a, b) => a + b, 0) < 2 * dashes.length) return "";
  return (dashes.length % 2 ? [...dashes, ...dashes] : dashes).map((d) => +d.toFixed(2)).join(" ");
};

/**
 * A POINT's glyph (PDMODE) of size `s` at p, in world units: 0 a dot, 1 nothing, 2 a plus, 3 an x,
 * 4 a tick upwards; +32 adds a circle, +64 a square. `px` is one pixel, the dot's radius.
 */
export const pointGlyph = (p: Vec2, mode: number, s: number, px: number): Primitive[] => {
  const h = s / 2;
  const at = (dx: number, dy: number): Vec2 => [p[0] + dx, p[1] + dy];
  const seg = (a: Vec2, b: Vec2): Primitive => ({ kind: "segment", a, b });
  const base: Primitive[][] = [
    [{ kind: "circle", c: p, r: px / 2 }],
    [],
    [seg(at(-h, 0), at(h, 0)), seg(at(0, -h), at(0, h))],
    [seg(at(-h, -h), at(h, h)), seg(at(-h, h), at(h, -h))],
    [seg(p, at(0, h))],
  ];
  const out = [...(base[mode % 32] ?? [])];
  if (mode & 32) out.push({ kind: "circle", c: p, r: h });
  if (mode & 64) {
    const sq = [at(-h, -h), at(h, -h), at(h, h), at(-h, h)];
    out.push(...sq.map((a, i) => seg(a, sq[(i + 1) % 4] as Vec2)));
  }
  return out;
};

/** PDMODE and PDSIZE as a glyph key: PDSIZE ≤ 0 is relative to the view height, so zoom changes it. */
const glyphOf = (
  doc: Drawing,
  camera: Camera,
  px: number,
): { key: string; mode: number; s: number } => {
  const mode = typeof doc.vars.PDMODE === "number" ? doc.vars.PDMODE : 0;
  const size = typeof doc.vars.PDSIZE === "number" ? doc.vars.PDSIZE : 0;
  const s = size > 0 ? size : ((size === 0 ? 5 : -size) / 100) * camera.height * px;
  return { key: `${mode}:${s}`, mode, s };
};

/** The PDMODE glyphs of an entity's nodes (POINT objects); empty for everything else. */
const glyphs = (
  registry: EntityRegistry,
  e: Entity,
  g: { mode: number; s: number },
  px: number,
): Primitive[] =>
  registry
    .snapPoints(e)
    .filter((n) => n.kind === "node")
    .flatMap((n) => pointGlyph(n.point, g.mode, g.s, px));

/** Pad the culling window by a few pixels so entities touching the screen edge are never dropped. */
export const CULL_MARGIN_PX = 4;

/**
 * Builds scenes frame after frame, reusing everything that did not change. Same answers as building
 * from scratch (property-tested): the cache is only ever visible through `===`.
 *
 * At 100k visible entities a mouse move (only the cursor and the ghosts change) cost 81.7 ms when
 * every frame rebuilt the entity list; reusing it makes the entity part free.
 */
export class SceneBuilder {
  #last: {
    doc: Drawing;
    registry: EntityRegistry;
    selection: readonly string[];
    camera: Camera;
    palette: Palette;
    entities: readonly SceneEntity[];
  } | null = null;
  #ghosts: { preview: Preview; registry: EntityRegistry; ghosts: Primitive[][] } | null = null;
  /**
   * The last SceneEntity made for each entity OBJECT. Entities are immutable, so the same object
   * has the same primitives forever; it is reused as is while its colour and highlight hold.
   * A WeakMap, not a per-frame Map by id: a pan reuses objects without building anything, and
   * entities that leave the drawing are garbage collected with their scene objects.
   */
  #made = new WeakMap<Entity, SceneEntity>();
  #registry: EntityRegistry | null = null;

  build(input: SceneInput): Scene {
    const { camera } = input;
    return {
      camera,
      palette: input.palette ?? COLORS,
      entities: this.#entities(input),
      ghosts: this.#ghostShapes(input),
      box: input.preview.box,
      grips: gripShapes(input),
      lasso: input.preview.lasso,
      gripSize: input.gripSize ?? 5,
      hover: this.#hoverShape(input),
      snap: input.snap
        ? {
            point: input.snap.point,
            kind: input.snap.kind,
            ...(input.snap.lines?.length && { lines: input.snap.lines }),
            ...(input.snapTooltip && { tooltip: input.snapTooltip }),
          }
        : undefined,
      acquired: input.acquired ?? [],
      gridSpacing: input.gridSize > 0 ? gridSpacing(camera, input.gridSize) : null,
    };
  }

  #entities(input: SceneInput): readonly SceneEntity[] {
    const { doc, registry, index, selection, camera } = input;
    const palette = input.palette ?? COLORS;
    const last = this.#last;
    if (
      last &&
      last.doc === doc &&
      last.registry === registry &&
      last.selection === selection &&
      last.camera === camera &&
      last.palette === palette
    )
      return last.entities;

    if (registry !== this.#registry) {
      this.#registry = registry; // another registry may break entities into other primitives
      this.#made = new WeakMap();
    }
    const window = bboxExpand(visibleBounds(camera), CULL_MARGIN_PX * pixelSize(camera));
    const selected = new Set(selection);
    const px = pixelSize(camera);
    const glyph = glyphOf(doc, camera, px);
    const entities: SceneEntity[] = [];
    for (const id of index.search(window)) {
      const entity = doc.entities.get(id);
      const layer = entity && doc.layers[entity.layerId];
      if (!entity || !layer || !layerShown(doc, entity.layerId)) continue; // off or frozen
      // ByLayer is resolved HERE, at draw time, so a later layer colour change shows (Step 19).
      // ACI 7 (white/black) draws in the theme's ink.
      const c = entity.color ?? layer.color;
      const color = isInk(c) ? palette.ink : colorToHex(c);
      const isSelected = selected.has(id);
      const dash = dashArray(doc, entity, px);
      const faded = layer.locked;
      const old = this.#made.get(entity);
      if (
        old &&
        old.color === color &&
        old.selected === isSelected &&
        old.dash === dash &&
        old.faded === faded &&
        (old.glyph === "" || old.glyph === glyph.key)
      ) {
        entities.push(old);
        continue;
      }
      const se: { -readonly [K in keyof SceneEntity]: SceneEntity[K] } = {
        key: id,
        entity,
        color,
        selected: isSelected,
        dash,
        faded,
        primitives: old?.primitives ?? registry.primitives(entity),
        fills: old?.fills ?? registry.fills(entity),
        glyph: "",
      };
      const marks = old?.glyph === "" ? [] : glyphs(registry, entity, glyph, px);
      if (marks.length > 0) {
        se.primitives = [...registry.primitives(entity), ...marks];
        se.glyph = glyph.key;
      }
      this.#made.set(entity, se);
      entities.push(se);
    }
    this.#last = { doc, registry, selection, camera, palette, entities };
    return entities;
  }

  #hoverShape(input: SceneInput): readonly Primitive[] | undefined {
    const { doc, registry, hover, selection, camera } = input;
    const e = hover ? doc.entities.get(hover) : undefined;
    // A selected object is already highlighted; hovering it adds nothing.
    if (!e || selection.includes(e.id)) return undefined;
    const px = pixelSize(camera);
    return [...registry.primitives(e), ...glyphs(registry, e, glyphOf(doc, camera, px), px)];
  }

  #ghostShapes({ preview, registry }: SceneInput): Primitive[][] {
    const g = this.#ghosts;
    if (g && g.preview === preview && g.registry === registry) return g.ghosts;
    const ghosts = preview.ghosts.map((e) => registry.primitives(e));
    this.#ghosts = { preview, registry, ghosts };
    return ghosts;
  }
}

/** One scene from scratch. Frame loops keep a SceneBuilder instead, to reuse unchanged parts. */
const same = (a: Vec2, b: Vec2) => a[0] === b[0] && a[1] === b[1];
/** Grip squares with the reference's colours: hot beats hover beats cold. */
const gripShapes = (input: SceneInput): Scene["grips"] => {
  const c = input.gripColors ?? { cold: 150, hover: 11, hot: 12 };
  const hot = input.hotGrips ?? [];
  const hover = input.hoverGrip;
  return (input.grips ?? []).map((point) => ({
    point,
    color: aciToHex(
      hot.some((h) => same(h, point)) ? c.hot : hover && same(hover, point) ? c.hover : c.cold,
    ),
  }));
};

export const buildScene = (input: SceneInput): Scene => new SceneBuilder().build(input);
