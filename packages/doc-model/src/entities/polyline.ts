import { bboxOfPoints, distancePointToSegment, type Vec2 } from "@cadweb/geometry";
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
  hitTest: (e, p, tol) => segments(e).some(([a, b]) => distancePointToSegment(p, a, b) <= tol),
  mapPoints: (e, f) => ({ pts: e.pts.map((pt) => f(pt)) }),
};
