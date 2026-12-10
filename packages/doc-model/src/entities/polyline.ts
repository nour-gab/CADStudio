import {
  bboxOfPoints,
  distancePointToSegment,
  lerp,
  type Primitive,
  segmentIntersectsBox,
  type Vec2,
} from "@cadweb/geometry";
import type { EntityKind, SnapPoint } from "../registry";
import type { Polyline } from "../schema";

/**
 * distance([x, y], p) <= r, exactly as `distance` decides it, but cheap for the many points that
 * are clearly out of reach: squared distances first (with slack), the exact hypot only near r.
 */
const within = (x: number, y: number, p: Vec2, r: number): boolean => {
  const dx = x - p[0];
  const dy = y - p[1];
  if (dx * dx + dy * dy > r * r * (1 + 1e-9) + Number.MIN_VALUE) return false;
  return Math.hypot(dx, dy) <= r;
};

/** Visit each segment in order (closing one last) without building an array. */
const forEachSegment = (e: Polyline, f: (a: Vec2, b: Vec2) => void): void => {
  for (let i = 0; i < e.pts.length - 1; i++) f(e.pts[i] as Vec2, e.pts[i + 1] as Vec2);
  if (e.closed) f(e.pts[e.pts.length - 1] as Vec2, e.pts[0] as Vec2);
};

const segments = (e: Polyline): Array<[Vec2, Vec2]> => {
  const out: Array<[Vec2, Vec2]> = [];
  for (let i = 0; i < e.pts.length - 1; i++) out.push([e.pts[i] as Vec2, e.pts[i + 1] as Vec2]);
  if (e.closed) out.push([e.pts[e.pts.length - 1] as Vec2, e.pts[0] as Vec2]);
  return out;
};

export const polylineKind: EntityKind<Polyline> = {
  type: "polyline",
  bounds: (e) => bboxOfPoints(e.pts),
  // A loop, not Math.min(...xs): an imported survey contour can have more vertices than the
  // engine allows function arguments.
  distance: (e, p) => {
    let best = Number.POSITIVE_INFINITY;
    forEachSegment(e, (a, b) => {
      best = Math.min(best, distancePointToSegment(p, a, b));
    });
    return best;
  },
  intersectsBox: (e, box) => segments(e).some(([a, b]) => segmentIntersectsBox(a, b, box)),
  mapPoints: (e, f) => ({ pts: e.pts.map((pt) => f(pt)) }),
  snapPoints: (e) => [
    ...e.pts.map((point) => ({ point, kind: "endpoint" as const })),
    ...segments(e).map(([a, b]) => ({ point: lerp(a, b, 0.5), kind: "midpoint" as const })),
  ],
  primitives: (e) => segments(e).map(([a, b]) => ({ kind: "segment" as const, a, b })),
  // Fast paths: one pass, no full lists. A 100k-vertex contour under the cursor stays interactive.
  snapPointsNear: (e, p, r) => {
    const out: SnapPoint[] = [];
    for (const point of e.pts)
      if (within(point[0], point[1], p, r)) out.push({ point, kind: "endpoint" });
    forEachSegment(e, (a, b) => {
      // lerp(a, b, 0.5) on plain numbers: allocate only for the few midpoints actually in reach
      const mx = a[0] + (b[0] - a[0]) * 0.5;
      const my = a[1] + (b[1] - a[1]) * 0.5;
      if (within(mx, my, p, r)) out.push({ point: [mx, my], kind: "midpoint" });
    });
    return out;
  },
  primitivesNear: (e, p, r) => {
    const out: Primitive[] = [];
    forEachSegment(e, (a, b) => {
      if (distancePointToSegment(p, a, b) <= r) out.push({ kind: "segment", a, b });
    });
    return out;
  },
};
