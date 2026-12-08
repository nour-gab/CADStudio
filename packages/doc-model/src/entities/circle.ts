import { distance } from "@cadweb/geometry";
import type { EntityKind } from "../registry";
import type { Circle } from "../schema";

export const circleKind: EntityKind<Circle> = {
  type: "circle",
  bounds: (e) => ({
    minX: e.c[0] - e.r,
    minY: e.c[1] - e.r,
    maxX: e.c[0] + e.r,
    maxY: e.c[1] + e.r,
  }),
  // You "hit" a circle outline when you're near the ring, not when you're inside it.
  hitTest: (e, p, tol) => Math.abs(distance(p, e.c) - e.r) <= tol,
  // Rigid motions move the centre and leave the radius alone.
  mapPoints: (e, f) => ({ c: f(e.c) }),
};
