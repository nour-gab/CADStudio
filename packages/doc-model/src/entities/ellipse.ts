import {
  add,
  applyLinear,
  arcParam,
  bboxOf,
  distanceTo,
  minorAxis,
  type Primitive,
  pointAt,
  scale,
  sub,
} from "@cadweb/geometry";
import type { EntityKind, SnapPoint } from "../registry";
import type { Ellipse } from "../schema";
import { ccwSweep } from "./arc";
import { curveTouchesBox, flips, requireConformal } from "./curves";
import { ellipseFields, setEllipse } from "./fields";
import { ellipseGrips, stretchAt, stretchEllipse } from "./grips";

const prim = (e: Ellipse): Extract<Primitive, { kind: "ellipse" }> => ({
  kind: "ellipse",
  c: e.c,
  major: e.major,
  ratio: e.ratio,
  start: e.start,
  sweep: ccwSweep(e.start, e.end),
});

export const ellipseKind: EntityKind<Ellipse> = {
  type: "ellipse",
  bounds: (e) => bboxOf(prim(e)),
  distance: (e, p) => distanceTo(prim(e), p),
  intersectsBox: (e, box) => curveTouchesBox(prim(e), box),
  // Eccentric angles survive rotation and uniform scale. A mirror turns the minor axis around:
  // the point at angle θ comes back at -θ, so the run from start to end becomes -end to -start.
  transform: (e, t) => {
    requireConformal(t, "an ellipse");
    const c = t.point(e.c);
    const major = applyLinear(t, e.major);
    return flips(t) ? { c, major, start: -e.end, end: -e.start } : { c, major };
  },
  snapPoints: (e) => {
    const p = prim(e);
    const full = p.sweep >= 2 * Math.PI;
    const minor = minorAxis(p);
    const out: SnapPoint[] = [{ point: e.c, kind: "center" }];
    if (!full)
      out.push(
        { point: pointAt(p, 0), kind: "endpoint" },
        { point: pointAt(p, 1), kind: "endpoint" },
        { point: pointAt(p, 0.5), kind: "midpoint" },
      );
    // The axis ends are the ellipse's quadrants (eccentric angles 0, 90°, 180°, 270°).
    const ends = [
      add(e.c, e.major),
      add(e.c, minor),
      sub(e.c, e.major),
      add(e.c, scale(minor, -1)),
    ];
    ends.forEach((point, q) => {
      if (full || arcParam(p.start, p.sweep, (q * Math.PI) / 2) <= 1)
        out.push({ point, kind: "quadrant" });
    });
    return out;
  },
  grips: ellipseGrips,
  stretchGrip: stretchEllipse,
  // shortcut: an elliptical arc moves whole by its centre (the reference moves its ends), until asked for
  stretch: stretchAt("c"),
  properties: ellipseFields,
  setProperty: setEllipse,
  primitives: (e) => [prim(e)],
};
