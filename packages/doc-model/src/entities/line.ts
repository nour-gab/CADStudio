import { bboxOfPoints, distancePointToSegment } from "@cadweb/geometry";
import type { EntityKind } from "../registry";
import type { Line } from "../schema";

export const lineKind: EntityKind<Line> = {
  type: "line",
  bounds: (e) => bboxOfPoints([e.a, e.b]),
  hitTest: (e, p, tol) => distancePointToSegment(p, e.a, e.b) <= tol,
  mapPoints: (e, f) => ({ a: f(e.a), b: f(e.b) }),
};
