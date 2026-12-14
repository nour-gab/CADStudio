import { arcParam, paramOf, pointAt, sideOf, sizeOf } from "./curve";
import { intersect } from "./intersect";
import { offset } from "./offset";
import type { Primitive } from "./primitive";
import { TOL } from "./tolerance";
import { add, cross, distance, dot, lerp, normalize, scale, sub, type Vec2 } from "./vec2";

/**
 * FILLET's geometry: the arc of radius r tangent to `a` and `b` in the corner where the user picked
 * them (`pickA` on a, `pickB` on b: the parts that stay). `ta` and `tb` are where a and b are cut
 * or extended to, as parameters on their carriers (a segment's may lie outside [0, 1]). r = 0 is a
 * sharp corner and gives no arc. Failures carry the reference's reasons.
 */
export type FilletResult =
  | {
      readonly ok: true;
      readonly ta: number;
      readonly tb: number;
      readonly pa: Vec2;
      readonly pb: Vec2;
      readonly arc: Primitive | null;
    }
  | { readonly ok: false; readonly reason: "parallel" | "radius too large" | "no solution" };

type Fit = Extract<Primitive, { kind: "segment" | "arc" | "circle" }>;

/** Parameter of a point on a curve's carrier (a segment's line, an arc's circle), unclamped. */
const carrierParam = (p: Fit, x: Vec2): number => {
  if (p.kind === "segment") {
    const d = sub(p.b, p.a);
    return dot(sub(x, p.a), d) / dot(d, d);
  }
  if (p.kind === "circle") return paramOf(p, x);
  return arcParam(p.start, p.sweep, Math.atan2(x[1] - p.c[1], x[0] - p.c[0]));
};

/** The foot of the perpendicular from x onto the carrier. */
const foot = (p: Fit, x: Vec2): Vec2 =>
  p.kind === "segment"
    ? pointAt(p, carrierParam(p, x))
    : add(p.c, scale(normalize(sub(x, p.c)), p.r));

/** The corner (intersection of the carriers) nearest to the picks. */
const corner = (a: Primitive, b: Primitive, near: Vec2) => {
  let best: { p: Vec2; ta: number; tb: number } | null = null;
  for (const h of intersect(a, b, { extendA: true, extendB: true }))
    if (h.kind !== "overlap" && (!best || distance(h.p, near) < distance(best.p, near))) best = h;
  return best;
};

/**
 * For a segment: is the cut at t on the part that stays (between the corner and the far end on
 * the pick's side)? The reference says "Radius is too large" otherwise.
 */
const fits = (p: Fit, t: number, tCorner: number, pick: Vec2): boolean => {
  if (p.kind !== "segment") return true; // shortcut: arcs are not checked for running out
  const far = carrierParam(p, pick) >= tCorner ? 1 : 0;
  return (
    (t - tCorner) * (far - tCorner) >= -TOL.param &&
    Math.abs(t - tCorner) <= Math.abs(far - tCorner) + TOL.param
  );
};

export const filletSolve = (
  a: Primitive,
  b: Primitive,
  r: number,
  pickA: Vec2,
  pickB: Vec2,
): FilletResult => {
  // shortcut: no fillet on ellipses or XLINE/RAY, until a student exercise needs one
  if (
    a.kind === "ellipse" ||
    b.kind === "ellipse" ||
    a.kind === "infinite" ||
    b.kind === "infinite"
  )
    return { ok: false, reason: "no solution" };
  const near = lerp(pickA, pickB, 0.5);
  const x = corner(a, b, near);
  if (a.kind === "segment" && b.kind === "segment" && !x)
    return r === 0 ? { ok: false, reason: "parallel" } : parallelFillet(a, b, pickA);
  if (r === 0) {
    if (!x) return { ok: false, reason: "no solution" };
    return { ok: true, ta: x.ta, tb: x.tb, pa: x.p, pb: x.p, arc: null };
  }
  // the centre is on b's side of a and on a's side of b, at distance r from both
  const sa = sideOf(a, pickB);
  const sb = sideOf(b, pickA);
  if (sa === 0 || sb === 0) return { ok: false, reason: "no solution" };
  const [oa] = offset(a, sa * r);
  const [ob] = offset(b, sb * r);
  if (!oa || !ob) return { ok: false, reason: "radius too large" };
  let c: Vec2 | null = null;
  for (const h of intersect(oa, ob, { extendA: true, extendB: true }))
    if (h.kind !== "overlap" && (!c || distance(h.p, x?.p ?? near) < distance(c, x?.p ?? near)))
      c = h.p;
  if (!c) return { ok: false, reason: "radius too large" };
  const pa = foot(a, c);
  const pb = foot(b, c);
  const ta = carrierParam(a, pa);
  const tb = carrierParam(b, pb);
  if (x && !(fits(a, ta, x.ta, pickA) && fits(b, tb, x.tb, pickB)))
    return { ok: false, reason: "radius too large" };
  const start = Math.atan2(pa[1] - c[1], pa[0] - c[0]);
  let sweep = Math.atan2(pb[1] - c[1], pb[0] - c[0]) - start;
  if (sweep > Math.PI) sweep -= 2 * Math.PI;
  if (sweep <= -Math.PI) sweep += 2 * Math.PI;
  return { ok: true, ta, tb, pa, pb, arc: { kind: "arc", c, r, start, sweep } };
};

/**
 * Parallel lines: the reference ignores the radius and joins them with a half circle at the end of
 * the first line nearest its pick.
 */
const parallelFillet = (
  a: Extract<Primitive, { kind: "segment" }>,
  b: Extract<Primitive, { kind: "segment" }>,
  pickA: Vec2,
): FilletResult => {
  const atB = distance(pickA, a.b) < distance(pickA, a.a);
  const e = atB ? a.b : a.a;
  const f = foot(b, e);
  const r = distance(e, f) / 2;
  if (r <= TOL.point * Math.max(sizeOf(a), sizeOf(b))) return { ok: false, reason: "no solution" };
  const c = lerp(e, f, 0.5);
  // the half circle bulges away from the lines: past e, along a's direction out of the segment
  const out = normalize(atB ? sub(a.b, a.a) : sub(a.a, a.b));
  const start = Math.atan2(e[1] - c[1], e[0] - c[0]);
  const sweep = cross(sub(e, c), out) > 0 ? Math.PI : -Math.PI;
  return {
    ok: true,
    ta: atB ? 1 : 0,
    tb: carrierParam(b, f),
    pa: e,
    pb: f,
    arc: { kind: "arc", c, r, start, sweep },
  };
};

export type ChamferResult =
  | {
      readonly ok: true;
      readonly ta: number;
      readonly tb: number;
      readonly pa: Vec2;
      readonly pb: Vec2;
      readonly line: Primitive | null;
    }
  | { readonly ok: false; readonly reason: "parallel" | "distance too large" | "no solution" };

/**
 * CHAMFER's geometry between two segments: cut `d1` from the corner along a (towards pickA) and
 * `d2` along b, and join the cuts with a line. Both 0 is a sharp corner.
 */
export const chamferSolve = (
  a: Primitive,
  b: Primitive,
  d1: number,
  d2: number,
  pickA: Vec2,
  pickB: Vec2,
): ChamferResult => {
  if (a.kind !== "segment" || b.kind !== "segment") return { ok: false, reason: "no solution" };
  const x = corner(a, b, lerp(pickA, pickB, 0.5));
  if (!x) return { ok: false, reason: "parallel" };
  const cut = (p: typeof a, t: number, d: number, pick: Vec2): number | null => {
    const far = carrierParam(p, pick) >= t ? 1 : 0;
    const len = distance(p.a, p.b);
    const tt = t + (far > t ? 1 : -1) * (d / len);
    return Math.abs(tt - t) <= Math.abs(far - t) + TOL.param ? tt : null;
  };
  const ta = cut(a, x.ta, d1, pickA);
  const tb = cut(b, x.tb, d2, pickB);
  if (ta === null || tb === null) return { ok: false, reason: "distance too large" };
  const pa = pointAt(a, ta);
  const pb = pointAt(b, tb);
  return {
    ok: true,
    ta,
    tb,
    pa,
    pb,
    line: d1 === 0 && d2 === 0 ? null : { kind: "segment", a: pa, b: pb },
  };
};
