import { bboxOfPoints, distancePointToSegment, segmentIntersectsBox } from "@cadweb/geometry";
import type { EntityKind } from "../registry";
import type { Line } from "../schema";

export const lineKind: EntityKind<Line> = {
  type: "line",
  bounds: (e) => bboxOfPoints([e.a, e.b]),
  distance: (e, p) => distancePointToSegment(p, e.a, e.b),
  intersectsBox: (e, box) => segmentIntersectsBox(e.a, e.b, box),
  mapPoints: (e, f) => ({ a: f(e.a), b: f(e.b) }),
};
