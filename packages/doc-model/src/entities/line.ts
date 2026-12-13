import { bboxOfPoints, distancePointToSegment, lerp, segmentIntersectsBox } from "@cadweb/geometry";
import type { EntityKind } from "../registry";
import type { Line } from "../schema";
import { lineFields, setLine } from "./fields";

export const lineKind: EntityKind<Line> = {
  type: "line",
  bounds: (e) => bboxOfPoints([e.a, e.b]),
  distance: (e, p) => distancePointToSegment(p, e.a, e.b),
  intersectsBox: (e, box) => segmentIntersectsBox(e.a, e.b, box),
  transform: (e, t) => ({ a: t.point(e.a), b: t.point(e.b) }),
  snapPoints: (e) => [
    { point: e.a, kind: "endpoint" },
    { point: e.b, kind: "endpoint" },
    { point: lerp(e.a, e.b, 0.5), kind: "midpoint" },
  ],
  properties: lineFields,
  setProperty: setLine,
  primitives: (e) => [{ kind: "segment", a: e.a, b: e.b }],
};
