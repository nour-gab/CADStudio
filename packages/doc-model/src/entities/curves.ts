import {
  type BBox,
  bboxContainsPoint,
  intersect,
  isConformal,
  linearDet,
  type Primitive,
  pointAt,
  type Transform,
  type Vec2,
} from "@cadweb/geometry";

/** Does the curve touch the box (edges included)? Inside it, or crossing one of its edges. */
export const curveTouchesBox = (p: Primitive, box: BBox): boolean => {
  if (bboxContainsPoint(box, pointAt(p, 0))) return true;
  const c: Vec2[] = [
    [box.minX, box.minY],
    [box.maxX, box.minY],
    [box.maxX, box.maxY],
    [box.minX, box.maxY],
  ];
  return c.some(
    (a, i) => intersect(p, { kind: "segment", a, b: c[(i + 1) % 4] as Vec2 }).length > 0,
  );
};

/** Radii and angles follow only conformal maps (move, rotate, mirror, uniform scale). */
export const requireConformal = (t: Transform, what: string): void => {
  // shortcut: non-uniform scale of a round shape throws, make it an ellipse (or spline) when a
  // command needs non-uniform scale (Part 4 block inserts with unequal X/Y scale).
  if (!isConformal(t)) throw new Error(`a non-uniform scale cannot keep ${what} round`);
};

/** Does the map flip orientation (a mirror)? Then counter-clockwise runs become clockwise. */
export const flips = (t: Transform): boolean => linearDet(t) < 0;
