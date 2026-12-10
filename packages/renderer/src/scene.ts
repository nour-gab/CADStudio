import type { Drawing, Entity, EntityRegistry } from "@cadweb/doc-model";
import type { Editor, Preview, SnapKind, SnapResult, SpatialIndex } from "@cadweb/editor";
import { bboxExpand, type Primitive, type Vec2 } from "@cadweb/geometry";
import { type Camera, pixelSize, visibleBounds } from "@cadweb/view";
import { gridSpacing } from "./grid";

export const COLORS = {
  background: "#14161a",
  /** Used when neither the entity nor its layer has a usable colour. */
  fallback: "#ffffff",
  selected: "#4da3ff",
  ghost: "#ffd24a",
  crossing: "#6bd66b",
  grid: "#2a2e35",
  gridMajor: "#3a404a",
} as const;

/** One entity as a renderer should draw it: the decisions (colour, highlight, shape) already made. */
export type SceneEntity = {
  /** Stable identity across frames (the entity id), used to diff frames. */
  readonly key: string;
  readonly entity: Entity;
  /** Always `#rrggbb`, lower case: every adapter can parse it, and no user string reaches markup. */
  readonly color: string;
  readonly selected: boolean;
  /**
   * What to draw, in world units: the registry's curve primitives (ADR 0004). Renderers draw
   * primitives and never look at `entity.type`, so a new entity kind needs no renderer change.
   */
  readonly primitives: readonly Primitive[];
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
  readonly background: string;
  /** Real entities on visible layers, culled to the screen, bottom to top. */
  readonly entities: readonly SceneEntity[];
  /** The active tool's temporary shapes (world units). Redrawn every frame, never diffed. */
  readonly ghosts: readonly (readonly Primitive[])[];
  readonly box: Preview["box"] | undefined;
  readonly snap: { readonly point: Vec2; readonly kind: SnapKind } | undefined;
  /** World spacing between grid lines at this zoom, or null when the grid is off. */
  readonly gridSpacing: number | null;
};

export type SceneInput = {
  readonly doc: Drawing;
  readonly registry: EntityRegistry;
  readonly index: SpatialIndex;
  readonly selection: readonly string[];
  readonly preview: Preview;
  readonly snap: SnapResult | null;
  readonly camera: Camera;
  /** Base grid size in drawing units; 0 hides the grid. */
  readonly gridSize: number;
};

/** The scene input for an editor and a camera: what an app's frame loop passes every frame. */
export const sceneInput = (editor: Editor, camera: Camera): SceneInput => ({
  doc: editor.engine.doc,
  registry: editor.engine.registry,
  index: editor.index,
  selection: editor.selection.ids,
  preview: editor.preview,
  snap: editor.snap,
  camera,
  gridSize: editor.gridSize,
});

/** Pad the culling window by a few pixels so entities touching the screen edge are never dropped. */
export const CULL_MARGIN_PX = 4;

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/**
 * A colour every adapter can use, or null. Colours are user (and agent) data: `style.color` is any
 * string. Only `#rgb` and `#rrggbb` pass, as `#rrggbb` lower case; anything else falls back.
 */
export const normalizeColor = (c: string | undefined): string | null => {
  if (c === undefined || !HEX.test(c)) return null;
  const h = c.slice(1).toLowerCase();
  return h.length === 3 ? `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}` : `#${h}`;
};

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
      background: COLORS.background,
      entities: this.#entities(input),
      ghosts: this.#ghostShapes(input),
      box: input.preview.box,
      snap: input.snap ? { point: input.snap.point, kind: input.snap.kind } : undefined,
      gridSpacing: input.gridSize > 0 ? gridSpacing(camera, input.gridSize) : null,
    };
  }

  #entities(input: SceneInput): readonly SceneEntity[] {
    const { doc, registry, index, selection, camera } = input;
    const last = this.#last;
    if (
      last &&
      last.doc === doc &&
      last.registry === registry &&
      last.selection === selection &&
      last.camera === camera
    )
      return last.entities;

    if (registry !== this.#registry) {
      this.#registry = registry; // another registry may break entities into other primitives
      this.#made = new WeakMap();
    }
    const window = bboxExpand(visibleBounds(camera), CULL_MARGIN_PX * pixelSize(camera));
    const selected = new Set(selection);
    const entities: SceneEntity[] = [];
    for (const id of index.search(window)) {
      const entity = doc.entities[id];
      const layer = entity && doc.layers[entity.layerId];
      if (!entity || !layer?.visible) continue; // hidden layers are not drawn
      const color =
        normalizeColor(entity.style?.color) ?? normalizeColor(layer.color) ?? COLORS.fallback;
      const isSelected = selected.has(id);
      const old = this.#made.get(entity);
      if (old && old.color === color && old.selected === isSelected) {
        entities.push(old);
        continue;
      }
      const se: SceneEntity = {
        key: id,
        entity,
        color,
        selected: isSelected,
        primitives: old?.primitives ?? registry.primitives(entity),
      };
      this.#made.set(entity, se);
      entities.push(se);
    }
    this.#last = { doc, registry, selection, camera, entities };
    return entities;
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
export const buildScene = (input: SceneInput): Scene => new SceneBuilder().build(input);
