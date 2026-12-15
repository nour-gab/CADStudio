import {
  type BBox,
  bboxContainsPoint,
  bboxExpand,
  bboxesIntersect,
  distance,
  distanceToPrimitive,
  type Primitive,
  type Transform,
  type Vec2,
} from "@cadweb/geometry";
import type { Entity, EntityType } from "./schema";

/** Points of an entity a cursor can lock onto. Quadrants are a circle's 0°, 90°, 180°, 270° points. */
export type SnapPointKind = "endpoint" | "midpoint" | "center" | "quadrant" | "node";
export type SnapPoint = { readonly point: Vec2; readonly kind: SnapPointKind };

/** One geometry field of an entity (Properties palette, the agent's inspect observation). */
export type PropertyField = {
  readonly key: string;
  readonly label: string;
  readonly kind: "coord" | "length" | "angle" | "area" | "number" | "count" | "bool";
  readonly value: number | boolean;
  /** Derived (length, area): shown, not edited. */
  readonly readonly?: true;
};

/**
 * Everything the rest of the system needs to know about ONE entity type.
 * Tools, the renderer, snapping and exporters ask the registry; they never `switch (entity.type)`.
 * That is the Open/Closed principle: adding "arc" later means adding a kind, not editing callers.
 */
export interface EntityKind<T extends Entity = Entity> {
  readonly type: T["type"];
  /** The TIGHT bounding box. Window selection relies on it: "box inside" must mean "entity inside". */
  bounds(e: T): BBox;
  /** Shortest distance from `p` to the entity's geometry (its outline: a circle is its ring). */
  distance(e: T, p: Vec2): number;
  /** Does the geometry touch the box (edges included)? Exact crossing selection uses this. */
  intersectsBox(e: T, box: BBox): boolean;
  /**
   * Apply a plane transformation (move, rotate, mirror, scale) and return the fields to patch.
   * Radii scale with it; a mirror keeps arcs counter-clockwise by swapping their ends. Throws for a
   * non-uniform scale of a round shape (registry v2, Step 19).
   */
  transform(e: T, t: Transform): Partial<T>;
  /** Points a cursor can lock onto. Also the entity's "key points" in the agent's observation (M5). */
  snapPoints(e: T): SnapPoint[];
  /**
   * The entity as curve-kernel primitives (ADR 0004), in order along it. Intersections, and later
   * trim/extend/fillet, work on these, so a new entity type only has to describe its primitives.
   */
  primitives(e: T): Primitive[];
  /** Grip positions (Step 23), in a fixed order: `stretchGrip` takes an index into it. */
  grips(e: T): Vec2[];
  /** The patch that drags grip `i` to `to`; null if that is not possible. */
  stretchGrip(e: T, i: number, to: Vec2): Partial<T> | null;
  /**
   * STRETCH (Step 27): move the entity's points that are `inside` the crossing window to
   * `move(p)`, keep the others; the patch, or null when no point is inside. Each type decides its
   * points: line ends, polyline vertices, arc ends (keeping the arc's height), a circle's centre.
   */
  stretch(e: T, inside: (p: Vec2) => boolean, move: (p: Vec2) => Vec2): Partial<T> | null;
  /** Geometry fields, in palette order (Step 22). */
  properties(e: T): PropertyField[];
  /** The patch that sets one editable field to `value`; null if the key or value is not allowed. */
  setProperty(e: T, key: string, value: number | boolean): Partial<T> | null;
  /**
   * Optional fast paths for entities with many vertices (an imported 100k-vertex contour): the same
   * answer as filtering snapPoints / primitives to those within `r` of `p`, in the same order, but
   * without building the full lists on every mouse move. Omit them and the registry filters.
   */
  snapPointsNear?(e: T, p: Vec2, r: number): SnapPoint[];
  primitivesNear?(e: T, p: Vec2, r: number): Primitive[];
  /** Filled areas to draw under the curves (a wide polyline, a donut), as closed outlines. */
  fills?(e: T): Vec2[][];
}

export interface EntityRegistry {
  get<K extends EntityType>(type: K): EntityKind<Extract<Entity, { type: K }>>;
  bounds(e: Entity): BBox;
  distance(e: Entity, p: Vec2): number;
  /** Is `p` close enough (within `tol`) to count as clicking on the entity? Always distance <= tol. */
  hitTest(e: Entity, p: Vec2, tol: number): boolean;
  intersectsBox(e: Entity, box: BBox): boolean;
  transform(e: Entity, t: Transform): Partial<Entity>;
  snapPoints(e: Entity): SnapPoint[];
  primitives(e: Entity): Primitive[];
  grips(e: Entity): Vec2[];
  stretchGrip(e: Entity, i: number, to: Vec2): Partial<Entity> | null;
  stretch(e: Entity, inside: (p: Vec2) => boolean, move: (p: Vec2) => Vec2): Partial<Entity> | null;
  properties(e: Entity): PropertyField[];
  setProperty(e: Entity, key: string, value: number | boolean): Partial<Entity> | null;
  /** snapPoints within `r` of `p`, in snapPoints order. */
  snapPointsNear(e: Entity, p: Vec2, r: number): SnapPoint[];
  /** primitives within `r` of `p`, in primitives order. */
  primitivesNear(e: Entity, p: Vec2, r: number): Primitive[];
  /** Filled outlines (world units); empty for most entities. */
  fills(e: Entity): Vec2[][];
}

// biome-ignore lint/suspicious/noExplicitAny: the registry erases per-type generics at its boundary
type AnyKind = EntityKind<any>;

export const createRegistry = (kinds: readonly AnyKind[]): EntityRegistry => {
  const byType = new Map<string, AnyKind>();
  for (const k of kinds) {
    if (byType.has(k.type)) throw new Error(`Entity kind already registered: ${k.type}`);
    byType.set(k.type, k);
  }
  const get = (type: string): AnyKind => {
    const k = byType.get(type);
    if (!k) throw new Error(`Unknown entity type: ${type}`);
    return k;
  };
  // Entities are immutable (a change makes a new object), so bounds can be cached per object.
  // A 100k-vertex contour costs ~1.4 ms to bound; hit tests ask for its bounds on every mouse move.
  const boundsCache = new WeakMap<Entity, BBox>();
  const bounds = (e: Entity): BBox => {
    let b = boundsCache.get(e);
    if (!b) {
      b = get(e.type).bounds(e);
      boundsCache.set(e, b);
    }
    return b;
  };
  return {
    get: get as EntityRegistry["get"],
    bounds,
    distance: (e, p) => get(e.type).distance(e, p),
    // Both start with an EXACT bounds check, so they can never contradict `bounds` through rounding:
    // the spatial index's broad phase (bounds) and narrow phase (geometry) agree by construction.
    hitTest: (e, p, tol) => {
      const k = get(e.type);
      return bboxContainsPoint(bboxExpand(bounds(e), tol), p) && k.distance(e, p) <= tol;
    },
    intersectsBox: (e, box) => {
      const k = get(e.type);
      return bboxesIntersect(bounds(e), box) && k.intersectsBox(e, box);
    },
    transform: (e, t) => get(e.type).transform(e, t),
    snapPoints: (e) => get(e.type).snapPoints(e),
    primitives: (e) => get(e.type).primitives(e),
    grips: (e) => get(e.type).grips(e),
    stretchGrip: (e, i, to) => get(e.type).stretchGrip(e, i, to),
    stretch: (e, inside, move) => get(e.type).stretch(e, inside, move),
    properties: (e) => get(e.type).properties(e),
    setProperty: (e, key, value) => get(e.type).setProperty(e, key, value),
    snapPointsNear: (e, p, r) => {
      const k = get(e.type);
      return k.snapPointsNear
        ? k.snapPointsNear(e, p, r)
        : k.snapPoints(e).filter((s: SnapPoint) => distance(s.point, p) <= r);
    },
    fills: (e) => get(e.type).fills?.(e) ?? [],
    primitivesNear: (e, p, r) => {
      const k = get(e.type);
      return k.primitivesNear
        ? k.primitivesNear(e, p, r)
        : k.primitives(e).filter((q: Primitive) => distanceToPrimitive(p, q) <= r);
    },
  };
};
