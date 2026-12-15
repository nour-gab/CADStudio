import {
  arcParam,
  bboxOf,
  distanceTo,
  linearDet,
  normAngle,
  type Primitive,
  pointAt,
  TAU,
  type Vec2,
} from "@cadweb/geometry";
import type { EntityKind, SnapPoint } from "../registry";
import type { Arc } from "../schema";
import { curveTouchesBox, flips, requireConformal } from "./curves";
import { arcFields, setArc } from "./fields";
import { arcGrips, stretchArc, stretchArcIn } from "./grips";

/** Counter-clockwise sweep from start to end, in (0, 2π] (equal angles: a full turn, as DXF). */
export const ccwSweep = (start: number, end: number): number => normAngle(end - start) || TAU;

const prim = (e: Arc): Extract<Primitive, { kind: "arc" }> => ({
  kind: "arc",
  c: e.c,
  r: e.r,
  start: e.start,
  sweep: ccwSweep(e.start, e.end),
});

const angleOf = (c: Vec2, p: Vec2): number => normAngle(Math.atan2(p[1] - c[1], p[0] - c[0]));

export const arcKind: EntityKind<Arc> = {
  type: "arc",
  bounds: (e) => bboxOf(prim(e)),
  distance: (e, p) => distanceTo(prim(e), p),
  intersectsBox: (e, box) => curveTouchesBox(prim(e), box),
  // Angles come from the mapped end points, so a rotated or mirrored arc ends exactly where its
  // mapped ends are; a mirror swaps which end is the start (it still runs counter-clockwise).
  transform: (e, t) => {
    requireConformal(t, "an arc");
    const p = prim(e);
    const c = t.point(e.c);
    const a = angleOf(c, t.point(pointAt(p, 0)));
    const b = angleOf(c, t.point(pointAt(p, 1)));
    const r = e.r * Math.sqrt(Math.abs(linearDet(t)));
    return flips(t) ? { c, r, start: b, end: a } : { c, r, start: a, end: b };
  },
  snapPoints: (e) => {
    const p = prim(e);
    const out: SnapPoint[] = [
      { point: pointAt(p, 0), kind: "endpoint" },
      { point: pointAt(p, 1), kind: "endpoint" },
      { point: pointAt(p, 0.5), kind: "midpoint" },
      { point: e.c, kind: "center" },
    ];
    for (let q = 0; q < 4; q++) {
      const a = (q * Math.PI) / 2;
      if (arcParam(p.start, p.sweep, a) <= 1)
        out.push({
          point: [e.c[0] + e.r * Math.cos(a), e.c[1] + e.r * Math.sin(a)],
          kind: "quadrant",
        });
    }
    return out;
  },
  grips: arcGrips,
  stretchGrip: stretchArc,
  stretch: stretchArcIn,
  properties: arcFields,
  setProperty: setArc,
  primitives: (e) => [prim(e)],
};
