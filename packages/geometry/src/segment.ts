import type { BBox } from "./bbox";
import { add, cross, dot, scale, sub, type Vec2 } from "./vec2";

/**
 * Tolerances in this file are RELATIVE (dimensionless), never absolute lengths, so the same code
 * works for a 0.01 mm detail and for survey coordinates in the millions (ADR 0004).
 */

/** Two directions count as parallel when the sine of the angle between them is below this. */
export const PARALLEL_TOL = 1e-10;
/** Slack on the segment parameter t in [0, 1], so a hit exactly at an endpoint is not lost to rounding. */
export const PARAM_TOL = 1e-9;

/** Closest point to `p` on the finite segment a-b. */
export const closestPointOnSegment = (p: Vec2, a: Vec2, b: Vec2): Vec2 => {
  const ab = sub(b, a);
  const lenSq = dot(ab, ab);
  if (lenSq === 0) return a; // degenerate segment: a point
  // t is how far along a->b the projection of p lands; clamp to stay on the segment
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / lenSq));
  return add(a, scale(ab, t));
};

/**
 * Same arithmetic as distance(p, closestPointOnSegment(p, a, b)), bit for bit, but on plain numbers:
 * it runs for every segment of every polyline under the cursor, so it must not allocate.
 */
export const distancePointToSegment = (p: Vec2, a: Vec2, b: Vec2): number => {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const lenSq = abx * abx + aby * aby;
  if (lenSq === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby) / lenSq));
  return Math.hypot(p[0] - (a[0] + abx * t), p[1] - (a[1] + aby * t));
};

/**
 * Intersection point of two finite segments, or null if they don't cross.
 * Parallel and collinear segments return null (overlap handling comes with trim/extend later).
 */
export const segmentIntersection = (a1: Vec2, a2: Vec2, b1: Vec2, b2: Vec2): Vec2 | null => {
  const r = sub(a2, a1);
  const s = sub(b2, b1);
  const denom = cross(r, s); // = |r| |s| sin(angle)
  const scaleRS = Math.sqrt(dot(r, r) * dot(s, s));
  if (scaleRS === 0 || Math.abs(denom) <= PARALLEL_TOL * scaleRS) return null; // parallel or a point
  const qp = sub(b1, a1);
  const t = cross(qp, s) / denom; // position along segment a
  const u = cross(qp, r) / denom; // position along segment b
  if (t < -PARAM_TOL || t > 1 + PARAM_TOL || u < -PARAM_TOL || u > 1 + PARAM_TOL) return null;
  return add(a1, scale(r, t));
};

/**
 * The part of segment ab inside the box (edges included), or null when it misses. Liang–Barsky:
 * shrink the parameter range [t0, t1] against each of the four edges; empty range = no touch.
 * An end that is inside comes back as the SAME numbers (t = 0 or 1 is not recomputed), so clipped
 * pieces of a chain still meet exactly (the renderer joins them with `===`).
 *
 * The renderer clips in screen space with it, so no coordinate it hands to a float32 rasterizer is
 * far outside the screen; crossing selection asks it whether a segment touches a box.
 */
export const clipSegmentToBox = (a: Vec2, b: Vec2, box: BBox): [Vec2, Vec2] | null => {
  // Exact pre-check: no touch without bounding-box overlap. Without it, rounding near an endpoint
  // (1 + 1e-17 === 1) let a segment ending at y = 0 "touch" a box starting at y = 1e-17.
  if (
    Math.max(a[0], b[0]) < box.minX ||
    Math.min(a[0], b[0]) > box.maxX ||
    Math.max(a[1], b[1]) < box.minY ||
    Math.min(a[1], b[1]) > box.maxY
  )
    return null;
  let t0 = 0;
  let t1 = 1;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  // p * t <= q must hold for t in [t0, t1]
  const clip = (p: number, q: number): boolean => {
    if (p === 0) return q >= 0; // parallel to this edge: inside its half-plane or not at all
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };
  if (
    !(
      clip(-dx, a[0] - box.minX) &&
      clip(dx, box.maxX - a[0]) &&
      clip(-dy, a[1] - box.minY) &&
      clip(dy, box.maxY - a[1])
    )
  )
    return null;
  // Clamp: a + t*d can land a hair outside the box through rounding; the box is the contract.
  const at = (t: number): Vec2 => [
    Math.min(box.maxX, Math.max(box.minX, a[0] + dx * t)),
    Math.min(box.maxY, Math.max(box.minY, a[1] + dy * t)),
  ];
  return [t0 === 0 ? a : at(t0), t1 === 1 ? b : at(t1)];
};

/**
 * Does segment ab touch the box (edges included)? Exact for crossing selection, unlike comparing
 * bounding boxes (a diagonal can miss a box its own bounding box overlaps). The same clipping the
 * renderer draws with, so what you can select and what you see agree.
 */
export const segmentIntersectsBox = (a: Vec2, b: Vec2, box: BBox): boolean =>
  clipSegmentToBox(a, b, box) !== null;
