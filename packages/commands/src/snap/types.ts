import type { Drawing, Entity, EntityRegistry, SnapPoint, SnapPointKind } from "@cadweb/doc-model";
import type { BBox, Vec2 } from "@cadweb/geometry";

export type SnapKind =
  | SnapPointKind
  | "intersection"
  | "grid"
  | "gcenter"
  | "node"
  | "insertion"
  | "perpendicular"
  | "tangent"
  | "nearest"
  | "apparent"
  | "extension"
  | "parallel"
  // not object snaps: the drafting pipeline's own results (Step 24)
  | "tracking"
  | "polar"
  | "ortho";

/** A point acquired for tracking, extension and parallel (hover and pause on a snap point). */
export type Acquired = { readonly point: Vec2; readonly refs: readonly string[] };

export type SnapCandidate = {
  readonly point: Vec2;
  readonly kind: SnapKind;
  /**
   * The entities the point came from, in draw order (empty for the grid). Associative dimensions
   * (M3) attach to these, and tools can log them so a session records HOW something was drawn.
   */
  readonly refs: readonly string[];
  /**
   * How near the cursor is to what triggers this snap, when that is not the point itself: a
   * circle's centre snaps when the cursor is on the circle (rank = the distance to the curve).
   */
  readonly rank?: number;
  /**
   * Perpendicular or tangent with no point to measure from yet (the first point of a line): the
   * point is provisional and the runtime resolves it when the next point is known.
   */
  readonly deferred?: boolean;
};
export type SnapResult = SnapCandidate & { readonly distance: number };

/** Everything a provider may look at. `tolerance` is in WORLD units (pixels * pixelSize). */
export type SnapContext = {
  readonly cursor: Vec2;
  readonly tolerance: number;
  readonly doc: Drawing;
  /** Entity ids whose bounds overlap the box, in draw order (the editor's spatial index, or a scan). */
  search(box: BBox): readonly string[];
  readonly registry: EntityRegistry;
  readonly gridSize: number;
  /** The rubber band's base point (the last point): perpendicular, tangent and parallel need it. */
  readonly from?: Vec2;
  /** Points acquired for extension, parallel and apparent intersection (and tracking). */
  readonly acquired?: readonly Acquired[];
  /**
   * Filled by the Snapper for ONE snap call: each entity's snap points near the cursor, computed
   * once and shared by the endpoint, midpoint, centre and quadrant providers. Leave it out.
   */
  readonly scratch?: { readonly points: Map<Entity, SnapPoint[]> };
};

/**
 * STRATEGY pattern: each way of snapping is one small object with the same shape. The Snapper
 * doesn't know what an "endpoint" is; it asks every enabled provider for candidates.
 * A new snap (perpendicular, tangent, nearest...) is a new provider, with no edits elsewhere.
 */
export interface SnapProvider {
  readonly kind: SnapKind;
  /** Breaks ties between candidates at the same distance: lower wins (endpoint over intersection...). */
  readonly priority: number;
  /** A fallback (the grid) is only used when no object snap is in range. */
  readonly fallback?: boolean;
  candidates(ctx: SnapContext): SnapCandidate[];
}
