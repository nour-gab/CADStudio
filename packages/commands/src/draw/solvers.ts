import {
  circumcircle,
  distance,
  intersect,
  normAngle,
  type Primitive,
  TAU,
  type Vec2,
} from "@cadweb/geometry";

/**
 * Pure constructions for the draw commands (Step 25): every way the reference defines an arc or a
 * circle, unit-tested without prompts. Angles are radians, counter-clockwise from +X; an included
 * angle is positive counter-clockwise (the scripts flip it for ANGDIR 1).
 */

/** An arc as the entity stores it: counter-clockwise from `start` to `end`. */
export type ArcDef = {
  readonly c: Vec2;
  readonly r: number;
  readonly start: number;
  readonly end: number;
};
export type CircleDef = { readonly c: Vec2; readonly r: number };

const angleOf = (c: Vec2, p: Vec2): number => normAngle(Math.atan2(p[1] - c[1], p[0] - c[0]));
const cross = (u: Vec2, v: Vec2) => u[0] * v[1] - u[1] * v[0];
const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
const valid = (a: ArcDef): ArcDef | null =>
  Number.isFinite(a.r) && a.r > 0 && Number.isFinite(a.c[0]) && Number.isFinite(a.c[1]) ? a : null;

/** From `s`, turning by the included angle `sweep` (negative: clockwise), around `c`. */
const turn = (c: Vec2, s: Vec2, sweep: number): ArcDef | null => {
  if (sweep === 0 || Math.abs(sweep) >= TAU) return null;
  const a = angleOf(c, s);
  const r = distance(c, s);
  return valid(sweep > 0 ? { c, r, start: a, end: a + sweep } : { c, r, start: a + sweep, end: a });
};

/** Start to end, counter-clockwise or not, around `c`; the radius is |c s|. */
const between = (c: Vec2, s: Vec2, e: Vec2, ccw: boolean): ArcDef | null => {
  const r = distance(c, s);
  return valid(
    ccw
      ? { c, r, start: angleOf(c, s), end: angleOf(c, e) }
      : { c, r, start: angleOf(c, e), end: angleOf(c, s) },
  );
};

/** Three points: from s through m to e. Null when they are collinear ("Arc does not exist"). */
export const arc3P = (s: Vec2, m: Vec2, e: Vec2): ArcDef | null => {
  const cc = circumcircle(s, m, e);
  if (!cc) return null;
  return between(cc.c, s, e, cross(sub(m, s), sub(e, m)) > 0);
};

/** Start, center, end: counter-clockwise from the start; the end point only gives the angle. */
export const arcStartCenterEnd = (s: Vec2, c: Vec2, e: Vec2): ArcDef | null =>
  distance(c, s) === 0 || distance(c, e) === 0 ? null : between(c, s, e, true);

/** Start, center, included angle (negative: clockwise). */
export const arcStartCenterAngle = (s: Vec2, c: Vec2, angle: number): ArcDef | null =>
  turn(c, s, angle);

/**
 * Start, center, chord length: positive gives the minor arc counter-clockwise from the start,
 * negative the major arc. Null when the chord is longer than the diameter.
 */
export const arcStartCenterLength = (s: Vec2, c: Vec2, chord: number): ArcDef | null => {
  const r = distance(c, s);
  if (chord === 0 || Math.abs(chord) > 2 * r) return null;
  const minor = 2 * Math.asin(Math.abs(chord) / (2 * r));
  return turn(c, s, chord > 0 ? minor : TAU - minor);
};

/** The centre of the arc from s to e that turns counter-clockwise by `sweep` in (0, 2π). */
const centreFor = (s: Vec2, e: Vec2, sweep: number): Vec2 | null => {
  const d = distance(s, e);
  if (d === 0) return null;
  const m: Vec2 = [(s[0] + e[0]) / 2, (s[1] + e[1]) / 2];
  const n: Vec2 = [-(e[1] - s[1]) / d, (e[0] - s[0]) / d]; // left of s→e
  const h = d / 2 / Math.tan(sweep / 2); // signed: past π the centre is on the right
  return [m[0] + h * n[0], m[1] + h * n[1]];
};

/** Start, end, included angle (negative: clockwise from the start). */
export const arcStartEndAngle = (s: Vec2, e: Vec2, angle: number): ArcDef | null => {
  const a = Math.abs(angle);
  if (a === 0 || a >= TAU) return null;
  // clockwise from s to e is counter-clockwise from e to s
  const [from, to] = angle > 0 ? [s, e] : [e, s];
  const c = centreFor(from, to, a);
  return c && between(c, from, to, true);
};

/** Start, end, tangent direction at the start (an absolute angle). */
export const arcStartEndDirection = (s: Vec2, e: Vec2, dir: number): ArcDef | null => {
  const u: Vec2 = [Math.cos(dir), Math.sin(dir)];
  const v = sub(e, s);
  const k = cross(u, v);
  if (distance(s, e) === 0 || Math.abs(k) < 1e-12 * Math.hypot(v[0], v[1])) return null;
  // the centre is on the normal at s, at r = |v|² / (2 |u × v|); left of u when turning left
  const t = (v[0] * v[0] + v[1] * v[1]) / (2 * k);
  const c: Vec2 = [s[0] - t * u[1], s[1] + t * u[0]];
  return between(c, s, e, k > 0);
};

/**
 * Start, end, radius: positive gives the minor arc counter-clockwise from the start, negative the
 * major one. Null when the radius is shorter than half the chord.
 */
export const arcStartEndRadius = (s: Vec2, e: Vec2, radius: number): ArcDef | null => {
  const d = distance(s, e);
  const r = Math.abs(radius);
  if (d === 0 || r === 0 || d > 2 * r) return null;
  const minor = 2 * Math.asin(Math.min(1, d / (2 * r)));
  const c = centreFor(s, e, radius > 0 ? minor : TAU - minor);
  return c && valid({ c, r, start: angleOf(c, s), end: angleOf(c, e) });
};

/** A line, or the whole circle of a circle or arc: what "tangent to" means for an object. */
export type Tangent =
  | { readonly kind: "line"; readonly a: Vec2; readonly b: Vec2 }
  | (CircleDef & { readonly kind: "circle" });

export const tangentObject = (p: Primitive): Tangent | null =>
  p.kind === "segment"
    ? { kind: "line", a: p.a, b: p.b }
    : p.kind === "circle" || p.kind === "arc"
      ? { kind: "circle", c: p.c, r: p.r }
      : null;

/** Where a circle centred at `c` touches the object. */
export const touchPoint = (t: Tangent, c: Vec2): Vec2 => {
  if (t.kind === "line") return foot(t, c);
  const d = distance(c, t.c);
  if (d === 0) return [t.c[0] + t.r, t.c[1]];
  return [t.c[0] + (t.r * (c[0] - t.c[0])) / d, t.c[1] + (t.r * (c[1] - t.c[1])) / d];
};
const foot = (t: { a: Vec2; b: Vec2 }, p: Vec2): Vec2 => {
  const u = sub(t.b, t.a);
  const k = ((p[0] - t.a[0]) * u[0] + (p[1] - t.a[1]) * u[1]) / (u[0] * u[0] + u[1] * u[1]);
  return [t.a[0] + k * u[0], t.a[1] + k * u[1]];
};

/** Unsigned distance from p to the object, lines infinite and arcs as whole circles. */
const distTo = (t: Tangent, p: Vec2): number =>
  t.kind === "line" ? distance(p, foot(t, p)) : Math.abs(distance(p, t.c) - t.r);

/** The loci of centres at distance r from the object: two parallels, or one or two circles. */
const offsets = (t: Tangent, r: number): Primitive[] => {
  if (t.kind === "circle")
    return [
      { kind: "circle", c: t.c, r: t.r + r },
      ...(t.r - r > 0 ? [{ kind: "circle" as const, c: t.c, r: t.r - r }] : []),
      ...(r - t.r > 0 ? [{ kind: "circle" as const, c: t.c, r: r - t.r }] : []),
    ];
  const u = sub(t.b, t.a);
  const len = Math.hypot(u[0], u[1]);
  const n: Vec2 = [(-u[1] / len) * r, (u[0] / len) * r];
  return [1, -1].map((k) => ({
    kind: "segment" as const,
    a: [t.a[0] + k * n[0], t.a[1] + k * n[1]] as Vec2,
    b: [t.b[0] + k * n[0], t.b[1] + k * n[1]] as Vec2,
  }));
};

/**
 * Tangent, tangent, radius: of the (up to 8) circles of radius r touching both objects, the one
 * whose touch points are nearest the picks, as the reference chooses. Null: "Circle does not exist."
 */
export const circleTtr = (
  t1: Tangent,
  pick1: Vec2,
  t2: Tangent,
  pick2: Vec2,
  r: number,
): CircleDef | null => {
  if (!(r > 0)) return null;
  let best: CircleDef | null = null;
  let bd = Number.POSITIVE_INFINITY;
  for (const a of offsets(t1, r))
    for (const b of offsets(t2, r))
      for (const h of intersect(a, b, { extendA: true, extendB: true })) {
        if (h.kind === "overlap") continue;
        const d = distance(touchPoint(t1, h.p), pick1) + distance(touchPoint(t2, h.p), pick2);
        if (d < bd) {
          bd = d;
          best = { c: h.p, r };
        }
      }
  return best;
};

type Row = readonly [number, number, number];
type M3 = readonly [Row, Row, Row];
const det3 = ([[a, b, c], [d, e, f], [g, h, i]]: M3): number =>
  a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);

/**
 * Tangent to three objects (the ribbon's Tan, Tan, Tan): Gauss-Newton on distance(c, object) = r
 * from the circle through the three picks, so it converges to the solution the picks point at.
 * Null when it does not converge ("Circle does not exist.").
 * shortcut: a local solve, not all eight Apollonius solutions; enough while picks are near the touch points.
 */
export const circleTtt = (
  ts: readonly [Tangent, Tangent, Tangent],
  picks: readonly [Vec2, Vec2, Vec2],
): CircleDef | null => {
  const start = circumcircle(...picks);
  if (!start) return null;
  let [x, y, r] = [start.c[0], start.c[1], start.r];
  const scale = Math.max(r, 1);
  for (let it = 0; it < 100; it++) {
    // residuals f_i = d_i(x, y) - r and their gradients, by central differences
    const h = 1e-7 * scale;
    const f = (cx: number, cy: number) => ts.map((t) => distTo(t, [cx, cy]));
    const d0 = f(x, y);
    const dx = f(x + h, y).map((v, i) => (v - (f(x - h, y)[i] as number)) / (2 * h));
    const dy = f(x, y + h).map((v, i) => (v - (f(x, y - h)[i] as number)) / (2 * h));
    const res = d0.map((v) => v - r);
    // solve J [δx δy δr] = -res, J rows [dx_i, dy_i, -1] (Cramer's rule)
    const J: M3 = [0, 1, 2].map((i) => [dx[i] ?? 0, dy[i] ?? 0, -1]) as unknown as M3;
    const D = det3(J);
    if (Math.abs(D) < 1e-14) return null;
    const col = (k: number) =>
      J.map((row, i) => row.map((v, j) => (j === k ? -(res[i] ?? 0) : v))) as unknown as M3;
    const [sx, sy, sr] = [det3(col(0)) / D, det3(col(1)) / D, det3(col(2)) / D];
    x += sx;
    y += sy;
    r += sr;
    if (Math.abs(sx) + Math.abs(sy) + Math.abs(sr) < 1e-12 * scale) break;
  }
  const ok = r > 0 && ts.every((t) => Math.abs(distTo(t, [x, y]) - r) < 1e-9 * scale);
  return ok ? { c: [x, y], r } : null;
};
