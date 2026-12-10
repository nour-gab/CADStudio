import {
  bboxOfPoints,
  distancePointToSegment,
  lerp,
  segmentIntersectsBox,
  type Vec2,
} from "@cadweb/geometry";
import type { EntityKind } from "../registry";
import type { Polyline } from "../schema";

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
    for (const [a, b] of segments(e)) best = Math.min(best, distancePointToSegment(p, a, b));
    return best;
  },
  intersectsBox: (e, box) => segments(e).some(([a, b]) => segmentIntersectsBox(a, b, box)),
  mapPoints: (e, f) => ({ pts: e.pts.map((pt) => f(pt)) }),
  snapPoints: (e) => [
    ...e.pts.map((point) => ({ point, kind: "endpoint" as const })),
    ...segments(e).map(([a, b]) => ({ point: lerp(a, b, 0.5), kind: "midpoint" as const })),
  ],
  primitives: (e) => segments(e).map(([a, b]) => ({ kind: "segment" as const, a, b })),
};
