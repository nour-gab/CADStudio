import { add, cross, distance, dot, EPS, scale, sub, type Vec2 } from "./vec2";

/** Closest point to `p` on the finite segment a-b. */
export const closestPointOnSegment = (p: Vec2, a: Vec2, b: Vec2): Vec2 => {
  const ab = sub(b, a);
  const lenSq = dot(ab, ab);
  if (lenSq < EPS * EPS) return a; // degenerate segment: a point
  // t is how far along a->b the projection of p lands; clamp to stay on the segment
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / lenSq));
  return add(a, scale(ab, t));
};

export const distancePointToSegment = (p: Vec2, a: Vec2, b: Vec2): number =>
  distance(p, closestPointOnSegment(p, a, b));

/**
 * Intersection point of two finite segments, or null if they don't cross.
 * Parallel and collinear segments return null (overlap handling comes with trim/extend later).
 */
export const segmentIntersection = (a1: Vec2, a2: Vec2, b1: Vec2, b2: Vec2): Vec2 | null => {
  const r = sub(a2, a1);
  const s = sub(b2, b1);
  const denom = cross(r, s);
  if (Math.abs(denom) < EPS) return null; // parallel
  const qp = sub(b1, a1);
  const t = cross(qp, s) / denom; // position along segment a
  const u = cross(qp, r) / denom; // position along segment b
  if (t < -EPS || t > 1 + EPS || u < -EPS || u > 1 + EPS) return null;
  return add(a1, scale(r, t));
};
