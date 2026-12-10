import {
  type BBox,
  bboxContainsPoint,
  bboxExpand,
  bboxesIntersect,
  type Primitive,
  type Vec2,
} from "@cadweb/geometry";
import type { Entity, EntityType } from "./schema";

/** Points of an entity a cursor can lock onto. Quadrants are a circle's 0°, 90°, 180°, 270° points. */
export type SnapPointKind = "endpoint" | "midpoint" | "center" | "quadrant";
export type SnapPoint = { readonly point: Vec2; readonly kind: SnapPointKind };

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
   * Apply a RIGID point mapping (translate / rotate / mirror) and return the fields to patch.
   * Not valid for scaling: a circle's radius would need to change. Scale gets its own method later.
   */
  mapPoints(e: T, f: (p: Vec2) => Vec2): Partial<T>;
  /** Points a cursor can lock onto. Also the entity's "key points" in the agent's observation (M5). */
  snapPoints(e: T): SnapPoint[];
  /**
   * The entity as curve-kernel primitives (ADR 0004), in order along it. Intersections, and later
   * trim/extend/fillet, work on these, so a new entity type only has to describe its primitives.
   */
  primitives(e: T): Primitive[];
}

export interface EntityRegistry {
  get<K extends EntityType>(type: K): EntityKind<Extract<Entity, { type: K }>>;
  bounds(e: Entity): BBox;
  distance(e: Entity, p: Vec2): number;
  /** Is `p` close enough (within `tol`) to count as clicking on the entity? Always distance <= tol. */
  hitTest(e: Entity, p: Vec2, tol: number): boolean;
  intersectsBox(e: Entity, box: BBox): boolean;
  mapPoints(e: Entity, f: (p: Vec2) => Vec2): Partial<Entity>;
  snapPoints(e: Entity): SnapPoint[];
  primitives(e: Entity): Primitive[];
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
  return {
    get: get as EntityRegistry["get"],
    bounds: (e) => get(e.type).bounds(e),
    distance: (e, p) => get(e.type).distance(e, p),
    // Both start with an EXACT bounds check, so they can never contradict `bounds` through rounding:
    // the spatial index's broad phase (bounds) and narrow phase (geometry) agree by construction.
    hitTest: (e, p, tol) => {
      const k = get(e.type);
      return bboxContainsPoint(bboxExpand(k.bounds(e), tol), p) && k.distance(e, p) <= tol;
    },
    intersectsBox: (e, box) => {
      const k = get(e.type);
      return bboxesIntersect(k.bounds(e), box) && k.intersectsBox(e, box);
    },
    mapPoints: (e, f) => get(e.type).mapPoints(e, f),
    snapPoints: (e) => get(e.type).snapPoints(e),
    primitives: (e) => get(e.type).primitives(e),
  };
};
