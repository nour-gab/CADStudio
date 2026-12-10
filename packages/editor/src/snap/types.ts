import type { Drawing, Entity, EntityRegistry, SnapPoint, SnapPointKind } from "@cadweb/doc-model";
import type { Vec2 } from "@cadweb/geometry";
import type { SpatialIndex } from "../spatial/spatial-index";

export type SnapKind = SnapPointKind | "intersection" | "grid";

export type SnapCandidate = {
  readonly point: Vec2;
  readonly kind: SnapKind;
  /**
   * The entities the point came from, in draw order (empty for the grid). Associative dimensions
   * (M3) attach to these, and tools can log them so a session records HOW something was drawn.
   */
  readonly refs: readonly string[];
};
export type SnapResult = SnapCandidate & { readonly distance: number };

/** Everything a provider may look at. `tolerance` is in WORLD units (pixels * pixelSize). */
export type SnapContext = {
  readonly cursor: Vec2;
  readonly tolerance: number;
  readonly doc: Drawing;
  readonly index: SpatialIndex;
  readonly registry: EntityRegistry;
  readonly gridSize: number;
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
