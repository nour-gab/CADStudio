import type { Vec2 } from "./vec2";

/** Axis-aligned bounding box. Used by the spatial index, culling, and box-select later. */
export type BBox = { minX: number; minY: number; maxX: number; maxY: number };

export const bboxOfPoints = (pts: readonly Vec2[]): BBox => {
  if (pts.length === 0) throw new Error("bboxOfPoints: need at least one point");
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
};

export const bboxUnion = (a: BBox, b: BBox): BBox => ({
  minX: Math.min(a.minX, b.minX),
  minY: Math.min(a.minY, b.minY),
  maxX: Math.max(a.maxX, b.maxX),
  maxY: Math.max(a.maxY, b.maxY),
});

export const bboxExpand = (b: BBox, margin: number): BBox => ({
  minX: b.minX - margin,
  minY: b.minY - margin,
  maxX: b.maxX + margin,
  maxY: b.maxY + margin,
});

export const bboxContainsPoint = (b: BBox, p: Vec2): boolean =>
  p[0] >= b.minX && p[0] <= b.maxX && p[1] >= b.minY && p[1] <= b.maxY;

export const bboxesIntersect = (a: BBox, b: BBox): boolean =>
  a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;

/** Is `inner` entirely inside `outer` (edges included)? Window selection uses this. */
export const bboxContainsBox = (outer: BBox, inner: BBox): boolean =>
  inner.minX >= outer.minX &&
  inner.maxX <= outer.maxX &&
  inner.minY >= outer.minY &&
  inner.maxY <= outer.maxY;

/** The point of `b` closest to `p` (p itself when inside). */
export const clampToBox = (b: BBox, p: Vec2): Vec2 => [
  Math.min(b.maxX, Math.max(b.minX, p[0])),
  Math.min(b.maxY, Math.max(b.minY, p[1])),
];
