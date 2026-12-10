import { distancePointToSegment, PARAM_TOL, segmentIntersection } from "./segment";
import { add, distance, dot, scale, sub, type Vec2 } from "./vec2";

/**
 * The curve kernel's building blocks (ADR 0004). Every entity breaks down into primitives, and
 * everything geometric that pairs two entities (intersection snaps now, trim, extend and fillet in
 * M2) is written once per PAIR OF PRIMITIVES instead of once per pair of entity types.
 * M2 adds "arc" here; nothing that consumes primitives changes.
 */
export type Primitive =
  | { readonly kind: "segment"; readonly a: Vec2; readonly b: Vec2 }
  | { readonly kind: "circle"; readonly c: Vec2; readonly r: number };

/**
 * Relative tolerance for tangency: two curves that miss each other by less than this fraction of
 * their size count as touching once. Relative, like every tolerance here, so it works at any scale.
 */
export const TANGENT_TOL = 1e-9;

export const distanceToPrimitive = (p: Vec2, q: Primitive): number =>
  q.kind === "segment" ? distancePointToSegment(p, q.a, q.b) : Math.abs(distance(p, q.c) - q.r);

/** Points where a segment meets a circle: 0, 1 (tangent) or 2, ordered along the segment. */
export const segmentCircleIntersections = (a: Vec2, b: Vec2, c: Vec2, r: number): Vec2[] => {
  const d = sub(b, a);
  const lenSq = dot(d, d);
  if (lenSq === 0) return Math.abs(distance(a, c) - r) <= TANGENT_TOL * r ? [a] : [];
  // Foot of the perpendicular from the centre onto the infinite line, as a parameter t0.
  const t0 = dot(sub(c, a), d) / lenSq;
  const foot = add(a, scale(d, t0));
  const h = distance(c, foot);
  const inRange = (t: number) => t >= -PARAM_TOL && t <= 1 + PARAM_TOL;
  if (Math.abs(h - r) <= TANGENT_TOL * r) return inRange(t0) ? [foot] : [];
  if (h > r) return [];
  const half = Math.sqrt(r * r - h * h) / Math.sqrt(lenSq); // half-chord, in t units
  return [t0 - half, t0 + half].filter(inRange).map((t) => add(a, scale(d, t)));
};

/** Points where two circles meet: 0, 1 (tangent) or 2. Concentric circles share no isolated points. */
export const circleCircleIntersections = (c1: Vec2, r1: number, c2: Vec2, r2: number): Vec2[] => {
  const d = distance(c1, c2);
  const eps = TANGENT_TOL * Math.max(r1, r2, d);
  if (d === 0 || d > r1 + r2 + eps || d < Math.abs(r1 - r2) - eps) return [];
  const u = scale(sub(c2, c1), 1 / d); // unit vector from c1 to c2
  const along = (r1 * r1 - r2 * r2 + d * d) / (2 * d); // distance from c1 to the chord
  const mid = add(c1, scale(u, along));
  const hSq = r1 * r1 - along * along;
  if (hSq <= 0) return [mid]; // tangent (the range check above admits near-tangent pairs)
  const h = Math.sqrt(hSq);
  const perp: Vec2 = [-u[1], u[0]];
  return [add(mid, scale(perp, h)), add(mid, scale(perp, -h))];
};

/** All isolated points where two primitives meet. Overlaps (collinear, concentric) give none. */
export const intersectPrimitives = (p: Primitive, q: Primitive): Vec2[] => {
  if (p.kind === "segment" && q.kind === "segment") {
    const x = segmentIntersection(p.a, p.b, q.a, q.b);
    return x ? [x] : [];
  }
  if (p.kind === "segment" && q.kind === "circle")
    return segmentCircleIntersections(p.a, p.b, q.c, q.r);
  if (p.kind === "circle" && q.kind === "segment")
    return segmentCircleIntersections(q.a, q.b, p.c, p.r);
  if (p.kind === "circle" && q.kind === "circle")
    return circleCircleIntersections(p.c, p.r, q.c, q.r);
  return [];
};
