import type { Polyline } from "@cadweb/doc-model";
import { fromBulge, type Primitive, reverse, type Vec2 } from "@cadweb/geometry";
import { polylineOf } from "./curves";

/*
 * Step 27: PEDIT's whole-polyline edits, as pure functions of the polyline's fields. Each returns
 * the fields to patch (null removes one), so PEDIT is one `entity.update` per change.
 */

type Fields = Partial<Record<"pts" | "bulges" | "widths" | "closed", unknown>>;
type W = readonly [number, number];

const pieces = (e: Polyline): Primitive[] => {
  const n = e.pts.length;
  const out: Primitive[] = [];
  for (let i = 0; i < (e.closed ? n : n - 1); i++)
    out.push(fromBulge(e.pts[i] as Vec2, e.pts[(i + 1) % n] as Vec2, e.bulges?.[i] ?? 0));
  return out;
};

/** The fields as a full patch: absent bulges or widths are removed (null), not left behind. */
const patch = (s: Record<string, unknown>): Fields => ({
  pts: s.pts,
  closed: s.closed,
  bulges: s.bulges ?? null,
  widths: s.widths ?? null,
});

/** Reverse: the same curve run the other way (bulges turn sign, widths swap ends). */
export const reversed = (e: Polyline): Fields => {
  const prims = pieces(e).map(reverse).reverse();
  const n = prims.length;
  const widths =
    e.widths &&
    Array.from({ length: n }, (_, j) => {
      const [a, b] = (e.widths?.[n - 1 - j] ?? [0, 0]) as W;
      return [b, a] as W;
    });
  return patch(polylineOf(prims, e.closed, widths));
};

const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
const dot = (a: Vec2, b: Vec2) => a[0] * b[0] + a[1] * b[1];
const cross = (a: Vec2, b: Vec2) => a[0] * b[1] - a[1] * b[0];
const unit = (v: Vec2): Vec2 => {
  const l = Math.hypot(v[0], v[1]);
  return l > 0 ? [v[0] / l, v[1] / l] : [0, 0];
};

/** The bulge of the arc from a to b that leaves a along t (the arc turns by twice the angle). */
const bulgeLeaving = (a: Vec2, b: Vec2, t: Vec2): number => {
  const c = sub(b, a);
  return Math.tan(Math.atan2(cross(t, c), dot(t, c)) / 2);
};
/** The bulge of the arc from a to b that arrives at b along t. */
const bulgeArriving = (a: Vec2, b: Vec2, t: Vec2): number => {
  const c = sub(b, a);
  return Math.tan(Math.atan2(cross(c, t), dot(c, t)) / 2);
};

/**
 * Fit: a smooth curve through every vertex, two arcs per segment meeting tangentially (a biarc),
 * as the reference. The direction at a vertex is from its neighbour before to its neighbour after;
 * an open end's mirrors the next one about the first segment.
 * shortcut: the reference's Tangent option (a direction per vertex) is not offered.
 */
export const fitted = (e: Polyline): Fields | null => {
  const pts = e.pts;
  const n = pts.length;
  if (n < 3 && !e.closed) return null;
  const at = (i: number) => pts[(i + n) % n] as Vec2;
  const tangent = (i: number): Vec2 => {
    if (e.closed || (i > 0 && i < n - 1)) return unit(sub(at(i + 1), at(i - 1)));
    const [a, b, t] =
      i === 0
        ? [at(0), at(1), unit(sub(at(2), at(0)))]
        : [at(n - 2), at(n - 1), unit(sub(at(n - 1), at(n - 3)))];
    const d = unit(sub(b, a));
    return unit([2 * dot(t, d) * d[0] - t[0], 2 * dot(t, d) * d[1] - t[1]]);
  };
  const out: Vec2[] = [];
  const bulges: number[] = [];
  const segs = e.closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const [p0, p1] = [at(i), at(i + 1)];
    const [t0, t1] = [tangent(i), tangent(i + 1)];
    const v = sub(p1, p0);
    const t = [t0[0] + t1[0], t0[1] + t1[1]] as Vec2;
    const denom = 2 * (1 - dot(t0, t1));
    const d =
      Math.abs(denom) < 1e-12
        ? dot(v, v) / (4 * dot(v, t1))
        : (-dot(v, t) + Math.sqrt(dot(v, t) ** 2 + denom * dot(v, v))) / denom;
    out.push(p0);
    if (!(d > 0) || !Number.isFinite(d)) {
      bulges.push(0); // no biarc fits: the segment stays straight
      continue;
    }
    const m: Vec2 = [
      (p0[0] + d * t0[0] + p1[0] - d * t1[0]) / 2,
      (p0[1] + d * t0[1] + p1[1] - d * t1[1]) / 2,
    ];
    out.push(m);
    bulges.push(bulgeLeaving(p0, m, t0), bulgeArriving(m, p1, t1));
  }
  if (!e.closed) {
    out.push(at(n - 1));
    bulges.push(0);
  }
  return { pts: out, bulges, closed: e.closed, widths: null };
};

/**
 * Spline curve: a B-spline (quadratic or cubic, SPLINETYPE 5 or 6) with the vertices as its
 * frame, drawn as `segs` straight pieces per span (SPLINESEGS). An open one starts and ends on
 * the first and last vertices (clamped), a closed one is periodic.
 * shortcut: a negative SPLINESEGS (arcs in the reference) draws straight pieces as well.
 */
export const splined = (e: Polyline, degree: 2 | 3, segs: number): Fields | null => {
  const ctrl = e.closed ? [...e.pts, ...e.pts.slice(0, degree)] : [...e.pts];
  const k = Math.min(degree, e.pts.length - 1);
  if (k < 2) return null;
  const m = ctrl.length;
  // knots: clamped uniform (open) or uniform (closed, wrapped control points)
  const knots: number[] = [];
  for (let i = 0; i <= m + k; i++) knots.push(e.closed ? i : Math.min(Math.max(i - k, 0), m - k));
  const [lo, hi] = [knots[k] as number, knots[m] as number];
  const point = (u: number): Vec2 => {
    let s = k;
    while (s < m - 1 && u >= (knots[s + 1] as number)) s++;
    const d = Array.from({ length: k + 1 }, (_, j) => [...(ctrl[s - k + j] as Vec2)] as Vec2);
    for (let r = 1; r <= k; r++)
      for (let j = k; j >= r; j--) {
        const i = s - k + j;
        const a =
          (u - (knots[i] as number)) / ((knots[i + k - r + 1] as number) - (knots[i] as number));
        const p = d[j] as Vec2;
        const q = d[j - 1] as Vec2;
        d[j] = [(1 - a) * q[0] + a * p[0], (1 - a) * q[1] + a * p[1]];
      }
    return d[k] as Vec2;
  };
  // SPLINESEGS pieces per segment of the frame, as the reference
  const count = Math.max(1, Math.abs(segs)) * (e.closed ? e.pts.length : e.pts.length - 1);
  const pts = Array.from({ length: count + (e.closed ? 0 : 1) }, (_, i) =>
    point(lo + ((hi - lo) * i) / count),
  );
  if (!e.closed) pts[pts.length - 1] = e.pts.at(-1) as Vec2;
  return { pts, closed: e.closed, bulges: null, widths: null };
};

/** Decurve: every arc piece straightened. shortcut: vertices Fit or Spline added stay. */
export const decurved = (e: Polyline): Fields | null => (e.bulges ? { bulges: null } : null);

/** Width: one width for every segment (0 removes the widths). */
export const withWidth = (e: Polyline, w: number): Fields => ({
  widths: w > 0 ? e.pts.map(() => [w, w] as W) : null,
});
