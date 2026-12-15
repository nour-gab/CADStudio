import {
  add,
  arcParam,
  circumcircle,
  distance,
  fromBulge,
  normAngle,
  pointAt,
  sub,
  TAU,
  type Vec2,
} from "@cadweb/geometry";
import type { Arc, Circle, Ellipse, Line, Polyline } from "../schema";

/*
 * Grips per entity kind (Step 23): where they are, and what dragging grip `i` to `to` changes.
 * The registry exposes both, so the grip script never switches on the entity type. A null patch
 * means "not possible" (a zero radius, an ellipse whose minor axis would become the major one).
 */

const mid = (a: Vec2, b: Vec2): Vec2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const shift = (p: Vec2, d: Vec2): Vec2 => add(p, d);
const angle = (c: Vec2, p: Vec2) => normAngle(Math.atan2(p[1] - c[1], p[0] - c[0]));

export const lineGrips = (e: Line): Vec2[] => [e.a, mid(e.a, e.b), e.b];
export const stretchLine = (e: Line, i: number, to: Vec2): Partial<Line> | null => {
  const next =
    i === 0
      ? { a: to, b: e.b }
      : i === 2
        ? { a: e.a, b: to }
        : i === 1
          ? { a: shift(e.a, sub(to, mid(e.a, e.b))), b: shift(e.b, sub(to, mid(e.a, e.b))) }
          : null;
  return next && distance(next.a, next.b) > 0 ? next : null;
};

const quadrants = (c: Vec2, r: number): Vec2[] => [
  [c[0] + r, c[1]],
  [c[0], c[1] + r],
  [c[0] - r, c[1]],
  [c[0], c[1] - r],
];
export const circleGrips = (e: Circle): Vec2[] => [e.c, ...quadrants(e.c, e.r)];
export const stretchCircle = (e: Circle, i: number, to: Vec2): Partial<Circle> | null => {
  if (i === 0) return { c: to };
  const r = distance(e.c, to);
  return i >= 1 && i <= 4 && r > 0 ? { r } : null;
};

/** The arc from p0 through pm to p1 (either way round), as counter-clockwise start/end. */
export const arcThrough = (
  p0: Vec2,
  pm: Vec2,
  p1: Vec2,
): Pick<Arc, "c" | "r" | "start" | "end"> | null => {
  const cc = circumcircle(p0, pm, p1);
  // Nearly coincident or collinear points give a circle the three points are not really on.
  const on = (p: Vec2) => cc && Math.abs(distance(cc.c, p) - cc.r) <= 1e-9 * cc.r;
  if (!cc || !on(p0) || !on(pm) || !on(p1) || distance(p0, p1) <= 1e-9 * cc.r) return null;
  const a0 = angle(cc.c, p0);
  const a1 = angle(cc.c, p1);
  const sweep = normAngle(a1 - a0) || TAU;
  const ccw = arcParam(a0, sweep, angle(cc.c, pm)) <= 1;
  return ccw ? { c: cc.c, r: cc.r, start: a0, end: a1 } : { c: cc.c, r: cc.r, start: a1, end: a0 };
};
const arcPrim = (e: Arc) => ({
  kind: "arc" as const,
  c: e.c,
  r: e.r,
  start: e.start,
  sweep: normAngle(e.end - e.start) || TAU,
});
export const arcGrips = (e: Arc): Vec2[] => {
  const p = arcPrim(e);
  return [e.c, pointAt(p, 0), pointAt(p, 0.5), pointAt(p, 1)];
};
export const stretchArc = (e: Arc, i: number, to: Vec2): Partial<Arc> | null => {
  if (i === 0) return { c: to };
  const [, s, m, t] = arcGrips(e) as [Vec2, Vec2, Vec2, Vec2];
  if (i === 1) return arcThrough(to, m, t);
  if (i === 2) return arcThrough(s, to, t);
  if (i === 3) return arcThrough(s, m, to);
  return null;
};

export const ellipseGrips = (e: Ellipse): Vec2[] => {
  const minor: Vec2 = [-e.major[1] * e.ratio, e.major[0] * e.ratio];
  return [e.c, add(e.c, e.major), add(e.c, minor), sub(e.c, e.major), sub(e.c, minor)];
};
export const stretchEllipse = (e: Ellipse, i: number, to: Vec2): Partial<Ellipse> | null => {
  if (i === 0) return { c: to };
  const majorLen = Math.hypot(e.major[0], e.major[1]);
  const d = distance(e.c, to);
  if (i === 1 || i === 3) {
    const ratio = (majorLen * e.ratio) / d;
    const v = sub(to, e.c);
    return d > 0 && ratio <= 1 ? { major: i === 1 ? v : [-v[0], -v[1]], ratio } : null;
  }
  if (i === 2 || i === 4) {
    const ratio = d / majorLen;
    return ratio > 0 && ratio <= 1 ? { ratio } : null;
  }
  return null;
};

/** Vertices, then the midpoint of each segment (dragging it moves the segment, bulge kept). */
export const polylineGrips = (e: Polyline): Vec2[] => {
  const n = e.pts.length;
  const mids: Vec2[] = [];
  for (let k = 0; k < (e.closed ? n : n - 1); k++)
    mids.push(
      pointAt(fromBulge(e.pts[k] as Vec2, e.pts[(k + 1) % n] as Vec2, e.bulges?.[k] ?? 0), 0.5),
    );
  return [...e.pts, ...mids];
};
export const stretchPolyline = (e: Polyline, i: number, to: Vec2): Partial<Polyline> | null => {
  const n = e.pts.length;
  const pts = [...e.pts];
  if (i >= 0 && i < n) pts[i] = to;
  else {
    const k = i - n;
    if (k < 0 || k >= (e.closed ? n : n - 1)) return null;
    const d = sub(to, polylineGrips(e)[i] as Vec2);
    pts[k] = shift(pts[k] as Vec2, d);
    pts[(k + 1) % n] = shift(pts[(k + 1) % n] as Vec2, d);
  }
  return { pts };
};

/*
 * STRETCH (Step 27): the points of an entity inside the crossing window move, the rest stay.
 * `inside` says whether a point is in the window, `move` where a moved point lands. Null: no
 * point of it is inside (the entity stays as it is).
 */
type Inside = (p: Vec2) => boolean;
type Move = (p: Vec2) => Vec2;

export const stretchLineIn = (e: Line, inside: Inside, move: Move): Partial<Line> | null => {
  const [ia, ib] = [inside(e.a), inside(e.b)];
  if (!ia && !ib) return null;
  const a = ia ? move(e.a) : e.a;
  const b = ib ? move(e.b) : e.b;
  return distance(a, b) > 0 ? { a, b } : null;
};

/** Circles, ellipses, points, xlines: they move whole when their defining point is inside. */
export const stretchAt =
  <K extends string>(key: K) =>
  (e: { readonly [k in K]: Vec2 }, inside: Inside, move: Move) =>
    inside(e[key]) ? ({ [key]: move(e[key]) } as { [k in K]: Vec2 }) : null;

/** An arc keeps its height over the chord (its sagitta) when one end moves, as the reference. */
export const stretchArcIn = (e: Arc, inside: Inside, move: Move): Partial<Arc> | null => {
  const p = arcPrim(e);
  const [s, t] = [pointAt(p, 0), pointAt(p, 1)];
  const [is, it] = [inside(s), inside(t)];
  if (!is && !it) return null;
  if (is && it) return { c: move(e.c) };
  const height = (Math.tan(p.sweep / 4) * distance(s, t)) / 2;
  const [s2, t2] = [is ? move(s) : s, it ? move(t) : t];
  const chord = distance(s2, t2);
  if (!(chord > 0)) return null;
  const q = fromBulge(s2, t2, (2 * height) / chord);
  if (q.kind !== "arc") return null;
  return { c: q.c, r: q.r, start: normAngle(q.start), end: normAngle(q.start + q.sweep) };
};

/** A polyline's vertices inside move; bulges stay (each arc piece keeps its included angle). */
export const stretchPolylineIn = (
  e: Polyline,
  inside: Inside,
  move: Move,
): Partial<Polyline> | null => {
  if (!e.pts.some(inside)) return null;
  return { pts: e.pts.map((p) => (inside(p) ? move(p) : p)) };
};
