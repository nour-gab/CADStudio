import { clampToBox, distance, linearDet } from "@cadweb/geometry";
import type { EntityKind } from "../registry";
import type { Circle } from "../schema";
import { requireConformal } from "./curves";
import { circleFields, setCircle } from "./fields";
import { circleGrips, stretchAt, stretchCircle } from "./grips";

export const circleKind: EntityKind<Circle> = {
  type: "circle",
  bounds: (e) => ({
    minX: e.c[0] - e.r,
    minY: e.c[1] - e.r,
    maxX: e.c[0] + e.r,
    maxY: e.c[1] + e.r,
  }),
  // A circle is its ring: clicking the empty middle is not clicking the circle.
  distance: (e, p) => Math.abs(distance(p, e.c) - e.r),
  // The ring touches the box iff the box's nearest point is inside the circle (or on it) and its
  // farthest corner is outside (or on it). A box entirely inside the ring does not touch it.
  intersectsBox: (e, box) => {
    const near = distance(clampToBox(box, e.c), e.c);
    const far = Math.max(
      ...[
        [box.minX, box.minY],
        [box.minX, box.maxY],
        [box.maxX, box.minY],
        [box.maxX, box.maxY],
      ].map((q) => distance(q as [number, number], e.c)),
    );
    return near <= e.r && far >= e.r;
  },
  transform: (e, t) => {
    requireConformal(t, "a circle");
    return { c: t.point(e.c), r: e.r * Math.sqrt(Math.abs(linearDet(t))) };
  },
  snapPoints: (e) => [
    { point: e.c, kind: "center" },
    { point: [e.c[0] + e.r, e.c[1]], kind: "quadrant" },
    { point: [e.c[0], e.c[1] + e.r], kind: "quadrant" },
    { point: [e.c[0] - e.r, e.c[1]], kind: "quadrant" },
    { point: [e.c[0], e.c[1] - e.r], kind: "quadrant" },
  ],
  grips: circleGrips,
  stretchGrip: stretchCircle,
  stretch: stretchAt("c"),
  properties: circleFields,
  setProperty: setCircle,
  primitives: (e) => [{ kind: "circle", c: e.c, r: e.r }],
};
