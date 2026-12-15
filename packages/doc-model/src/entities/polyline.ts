import {
  bboxOf,
  bboxOfPoints,
  bboxUnion,
  distancePointToSegment,
  distanceTo,
  distanceToPrimitive,
  fromBulge,
  lerp,
  linearDet,
  type Primitive,
  pointAt,
  segmentIntersectsBox,
  tangentAt,
  type Vec2,
} from "@cadweb/geometry";
import type { EntityKind, SnapPoint } from "../registry";
import type { Polyline } from "../schema";
import { curveTouchesBox, flips, requireConformal } from "./curves";
import { polylineFields, setPolyline } from "./fields";
import { polylineGrips, stretchPolyline, stretchPolylineIn } from "./grips";

const bulged = (e: Polyline): boolean => e.bulges?.some((b) => b !== 0) ?? false;
const wide = (e: Polyline): boolean => e.widths?.some(([a, b]) => a > 0 || b > 0) ?? false;
const maxHalfWidth = (e: Polyline): number =>
  (e.widths ?? []).reduce((m, [a, b]) => Math.max(m, a, b), 0) / 2;

/**
 * One filled outline per wide piece: the centreline offset by ± half the width, the width
 * changing linearly along the piece (a tapered segment). Arcs are sampled every π/32.
 * shortcut: pieces are not mitred at the joints (they overlap); join them for DXF export (Step 30).
 */
const outlines = (e: Polyline): Vec2[][] => {
  const out: Vec2[][] = [];
  pieces(e).forEach((q, i) => {
    const [w0, w1] = e.widths?.[i] ?? [0, 0];
    if (w0 <= 0 && w1 <= 0) return;
    const n = q.kind === "arc" ? Math.max(2, Math.ceil(Math.abs(q.sweep) / (Math.PI / 32))) : 1;
    const left: Vec2[] = [];
    const right: Vec2[] = [];
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const p = pointAt(q, t);
      const d = tangentAt(q, t);
      const len = Math.hypot(d[0], d[1]) || 1;
      const h = (w0 + (w1 - w0) * t) / 2;
      left.push([p[0] - (d[1] / len) * h, p[1] + (d[0] / len) * h]);
      right.push([p[0] + (d[1] / len) * h, p[1] - (d[0] / len) * h]);
    }
    out.push([...left, ...right.reverse()]);
  });
  return out;
};

/** The pieces in order (closing one last): segments and, where a bulge bends one, arcs. */
const pieces = (e: Polyline): Primitive[] => {
  const n = e.pts.length;
  const out: Primitive[] = [];
  for (let i = 0; i < (e.closed ? n : n - 1); i++)
    out.push(fromBulge(e.pts[i] as Vec2, e.pts[(i + 1) % n] as Vec2, e.bulges?.[i] ?? 0));
  return out;
};

/**
 * distance([x, y], p) <= r, exactly as `distance` decides it, but cheap for the many points that
 * are clearly out of reach: squared distances first (with slack), the exact hypot only near r.
 */
const within = (x: number, y: number, p: Vec2, r: number): boolean => {
  const dx = x - p[0];
  const dy = y - p[1];
  if (dx * dx + dy * dy > r * r * (1 + 1e-9) + Number.MIN_VALUE) return false;
  return Math.hypot(dx, dy) <= r;
};

/** Visit each segment in order (closing one last) without building an array. */
const forEachSegment = (e: Polyline, f: (a: Vec2, b: Vec2) => void): void => {
  for (let i = 0; i < e.pts.length - 1; i++) f(e.pts[i] as Vec2, e.pts[i + 1] as Vec2);
  if (e.closed) f(e.pts[e.pts.length - 1] as Vec2, e.pts[0] as Vec2);
};

const segments = (e: Polyline): Array<[Vec2, Vec2]> => {
  const out: Array<[Vec2, Vec2]> = [];
  for (let i = 0; i < e.pts.length - 1; i++) out.push([e.pts[i] as Vec2, e.pts[i + 1] as Vec2]);
  if (e.closed) out.push([e.pts[e.pts.length - 1] as Vec2, e.pts[0] as Vec2]);
  return out;
};

/*
 * Straight polylines (the common case, and 100k-vertex imported contours) keep their fast paths;
 * a polyline with bulges goes through its pieces.
 */
export const polylineKind: EntityKind<Polyline> = {
  type: "polyline",
  bounds: (e) => {
    const b = bulged(e) ? pieces(e).map(bboxOf).reduce(bboxUnion) : bboxOfPoints(e.pts);
    const h = wide(e) ? maxHalfWidth(e) : 0; // the fill shows past the centreline
    return h > 0 ? { minX: b.minX - h, minY: b.minY - h, maxX: b.maxX + h, maxY: b.maxY + h } : b;
  },
  // A loop, not Math.min(...xs): an imported survey contour can have more vertices than the
  // engine allows function arguments.
  distance: (e, p) => {
    if (bulged(e)) return pieces(e).reduce((m, q) => Math.min(m, distanceTo(q, p)), Infinity);
    let best = Number.POSITIVE_INFINITY;
    forEachSegment(e, (a, b) => {
      best = Math.min(best, distancePointToSegment(p, a, b));
    });
    return best;
  },
  intersectsBox: (e, box) =>
    bulged(e)
      ? pieces(e).some((q) => curveTouchesBox(q, box))
      : segments(e).some(([a, b]) => segmentIntersectsBox(a, b, box)),
  // A mirror turns every arc piece the other way round: bulges change sign.
  // Widths scale with the drawing (a uniform scale only, like arcs).
  transform: (e, t) => {
    const pts = e.pts.map((pt) => t.point(pt));
    if (!e.bulges && !wide(e)) return { pts };
    if (bulged(e) || wide(e)) requireConformal(t, "a polyline's arcs and widths");
    const k = Math.sqrt(Math.abs(linearDet(t)));
    return {
      pts,
      ...(e.bulges && { bulges: flips(t) ? e.bulges.map((b) => (b === 0 ? 0 : -b)) : e.bulges }),
      ...(e.widths && { widths: e.widths.map(([a, b]): [number, number] => [a * k, b * k]) }),
    };
  },
  fills: (e) => (wide(e) ? outlines(e) : []),
  snapPoints: (e) => [
    ...e.pts.map((point) => ({ point, kind: "endpoint" as const })),
    ...(bulged(e)
      ? pieces(e).map((q) => ({ point: pointAt(q, 0.5), kind: "midpoint" as const }))
      : segments(e).map(([a, b]) => ({ point: lerp(a, b, 0.5), kind: "midpoint" as const }))),
  ],
  grips: polylineGrips,
  stretchGrip: stretchPolyline,
  stretch: stretchPolylineIn,
  properties: polylineFields,
  setProperty: setPolyline,
  primitives: (e) =>
    bulged(e) ? pieces(e) : segments(e).map(([a, b]) => ({ kind: "segment" as const, a, b })),
  // Fast paths: one pass, no full lists. A 100k-vertex contour under the cursor stays interactive.
  snapPointsNear: (e, p, r) => {
    if (bulged(e))
      return polylineKind
        .snapPoints(e)
        .filter((s) => Math.hypot(s.point[0] - p[0], s.point[1] - p[1]) <= r);
    const out: SnapPoint[] = [];
    for (const point of e.pts)
      if (within(point[0], point[1], p, r)) out.push({ point, kind: "endpoint" });
    forEachSegment(e, (a, b) => {
      // lerp(a, b, 0.5) on plain numbers: allocate only for the few midpoints actually in reach
      const mx = a[0] + (b[0] - a[0]) * 0.5;
      const my = a[1] + (b[1] - a[1]) * 0.5;
      if (within(mx, my, p, r)) out.push({ point: [mx, my], kind: "midpoint" });
    });
    return out;
  },
  primitivesNear: (e, p, r) => {
    if (bulged(e)) return pieces(e).filter((q) => distanceToPrimitive(p, q) <= r);
    const out: Primitive[] = [];
    forEachSegment(e, (a, b) => {
      if (distancePointToSegment(p, a, b) <= r) out.push({ kind: "segment", a, b });
    });
    return out;
  },
};
