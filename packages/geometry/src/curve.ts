import { type BBox, bboxOfPoints } from "./bbox";
import type { Primitive } from "./primitive";
import { orient2d } from "./tolerance";
import { add, cross, distance, dot, length as len, lerp, scale, sub, type Vec2 } from "./vec2";

/**
 * Per-kind functions of the curve kernel (ADR 0004). Every primitive has a parameter t in [0, 1]
 * from its start to its end: a segment from a to b, a circle counter-clockwise from angle 0, an arc
 * or an elliptical arc from `start` through its signed `sweep`. One parameter convention for every
 * kind means split, trim and extend never ask what kind they hold.
 */

export const TAU = 2 * Math.PI;
/** An angle in [0, 2π). */
export const normAngle = (a: number): number => {
  const r = a % TAU;
  return r < 0 ? r + TAU : r;
};

type Arc = Extract<Primitive, { kind: "arc" }>;
type Ellipse = Extract<Primitive, { kind: "ellipse" }>;

/** The ellipse's minor semi-axis vector: the major one turned +90° and scaled by the ratio. */
export const minorAxis = (e: Ellipse): Vec2 => [-e.major[1] * e.ratio, e.major[0] * e.ratio];

/** Angle (arcs: on the circle; ellipses: eccentric) at parameter t. */
const angleAt = (p: Arc | Ellipse, t: number): number => p.start + t * p.sweep;

export const pointAt = (p: Primitive, t: number): Vec2 => {
  switch (p.kind) {
    case "segment":
    case "infinite":
      return lerp(p.a, p.b, t);
    case "circle":
      return [p.c[0] + p.r * Math.cos(TAU * t), p.c[1] + p.r * Math.sin(TAU * t)];
    case "arc": {
      const a = angleAt(p, t);
      return [p.c[0] + p.r * Math.cos(a), p.c[1] + p.r * Math.sin(a)];
    }
    case "ellipse": {
      const a = angleAt(p, t);
      const m = minorAxis(p);
      const [c, s] = [Math.cos(a), Math.sin(a)];
      return [p.c[0] + p.major[0] * c + m[0] * s, p.c[1] + p.major[1] * c + m[1] * s];
    }
  }
};

/** The derivative d(pointAt)/dt: the direction of travel, scaled by the speed along t. */
export const tangentAt = (p: Primitive, t: number): Vec2 => {
  switch (p.kind) {
    case "segment":
    case "infinite":
      return sub(p.b, p.a);
    case "circle":
      return [-TAU * p.r * Math.sin(TAU * t), TAU * p.r * Math.cos(TAU * t)];
    case "arc": {
      const a = angleAt(p, t);
      return [-p.sweep * p.r * Math.sin(a), p.sweep * p.r * Math.cos(a)];
    }
    case "ellipse": {
      const a = angleAt(p, t);
      const m = minorAxis(p);
      const [c, s] = [Math.cos(a), Math.sin(a)];
      return [p.sweep * (-p.major[0] * s + m[0] * c), p.sweep * (-p.major[1] * s + m[1] * c)];
    }
  }
};

/** A length that sets the scale of the primitive, for relative tolerances. */
export const sizeOf = (p: Primitive): number => {
  switch (p.kind) {
    case "segment":
    case "infinite":
      return Math.max(distance(p.a, p.b), Math.abs(p.a[0]), Math.abs(p.a[1]), Number.MIN_VALUE);
    case "circle":
    case "arc":
      return Math.max(p.r, Math.abs(p.c[0]), Math.abs(p.c[1]));
    case "ellipse":
      return Math.max(len(p.major), Math.abs(p.c[0]), Math.abs(p.c[1]));
  }
};

/**
 * Where on a circle the angle `a` lies, as the parameter of an arc (start, signed sweep), counted
 * forward from the start: in [0, 1] on the arc, above 1 on its extension (up to 2π / |sweep|).
 */
export const arcParam = (start: number, sweep: number, a: number): number =>
  normAngle(Math.sign(sweep) * (a - start)) / Math.abs(sweep);

/** Parameter of the point of `p` closest to `x` (on the curve, so in [0, 1]). */
export const paramOf = (p: Primitive, x: Vec2): number => {
  switch (p.kind) {
    case "segment": {
      const d = sub(p.b, p.a);
      const l2 = dot(d, d);
      return l2 === 0 ? 0 : Math.max(0, Math.min(1, dot(sub(x, p.a), d) / l2));
    }
    case "infinite": {
      const d = sub(p.b, p.a);
      const t = dot(sub(x, p.a), d) / dot(d, d);
      return p.ray ? Math.max(0, t) : t;
    }
    case "circle":
      return normAngle(Math.atan2(x[1] - p.c[1], x[0] - p.c[0])) / TAU;
    case "arc": {
      const t = arcParam(p.start, p.sweep, Math.atan2(x[1] - p.c[1], x[0] - p.c[0]));
      if (t <= 1) return t;
      // outside the arc: the nearer end
      return distance(x, pointAt(p, 0)) <= distance(x, pointAt(p, 1)) ? 0 : 1;
    }
    case "ellipse":
      return ellipseParamOf(p, x);
  }
};

/** Closest point on an ellipse: the best of 64 samples, then Newton on (P(t) - x) · P'(t) = 0. */
const ellipseParamOf = (e: Ellipse, x: Vec2): number => {
  const full = Math.abs(e.sweep) >= TAU;
  const N = 64;
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i <= N; i++) {
    const d = distance(pointAt(e, i / N), x);
    if (d < bestD) [best, bestD] = [i / N, d];
  }
  let t = best;
  for (let k = 0; k < 20; k++) {
    const d = sub(pointAt(e, t), x);
    const d1 = tangentAt(e, t);
    // P'' = -sweep² (P - c)
    const d2 = scale(sub(pointAt(e, t), e.c), -e.sweep * e.sweep);
    const g = dot(d, d1);
    const g1 = dot(d1, d1) + dot(d, d2);
    if (g1 <= 0) break;
    const step = g / g1;
    t -= step;
    if (full) t = ((t % 1) + 1) % 1;
    else t = Math.max(0, Math.min(1, t));
    if (Math.abs(step) < 1e-15) break;
  }
  return t;
};

export const closestPoint = (p: Primitive, x: Vec2): Vec2 => pointAt(p, paramOf(p, x));
export const distanceTo = (p: Primitive, x: Vec2): number => distance(closestPoint(p, x), x);
/** Part 1's name, argument order kept (point first). */
export const distanceToPrimitive = (x: Vec2, p: Primitive): number => distanceTo(p, x);

// 5-point Gauss-Legendre nodes and weights on [-1, 1]
const GL_X = [0, -0.5384693101056831, 0.5384693101056831, -0.906179845938664, 0.906179845938664];
const GL_W = [
  0.5688888888888889, 0.4786286704993665, 0.4786286704993665, 0.2369268853848654,
  0.2369268853848654,
];

export const curveLength = (p: Primitive): number => {
  switch (p.kind) {
    case "segment":
      return distance(p.a, p.b);
    case "infinite":
      return Infinity;
    case "circle":
      return TAU * p.r;
    case "arc":
      return p.r * Math.abs(p.sweep);
    case "ellipse": {
      // ∫|P'(t)| dt, Gauss-Legendre on 32 pieces: below 1e-12 relative for ratios down to 0.01
      const n = 32;
      let sum = 0;
      for (let i = 0; i < n; i++)
        for (let k = 0; k < 5; k++)
          sum +=
            ((GL_W[k] as number) / (2 * n)) *
            len(tangentAt(p, (i + 0.5 + (GL_X[k] as number) / 2) / n));
      return sum;
    }
  }
};

/** The angles in [start, start + sweep] where x or y of a circle/ellipse peaks, plus both ends. */
const extremeParams = (start: number, sweep: number, axisAngles: number[]): number[] => {
  const ts = [0, 1];
  for (const a of axisAngles)
    for (const k of [0, Math.PI]) {
      const t = arcParam(start, sweep, a + k);
      if (t <= 1) ts.push(t);
    }
  return ts;
};

export const bboxOf = (p: Primitive): BBox => {
  switch (p.kind) {
    case "segment":
      return bboxOfPoints([p.a, p.b]);
    case "infinite": {
      // unbounded along each axis the line runs on; a horizontal line keeps its y
      const [dx, dy] = sub(p.b, p.a);
      const lo = (v: number, d: number) => (d === 0 ? v : p.ray && d > 0 ? v : -Infinity);
      const hi = (v: number, d: number) => (d === 0 ? v : p.ray && d < 0 ? v : Infinity);
      return {
        minX: lo(p.a[0], dx),
        minY: lo(p.a[1], dy),
        maxX: hi(p.a[0], dx),
        maxY: hi(p.a[1], dy),
      };
    }
    case "circle":
      return { minX: p.c[0] - p.r, minY: p.c[1] - p.r, maxX: p.c[0] + p.r, maxY: p.c[1] + p.r };
    case "arc":
      return bboxOfPoints(
        extremeParams(p.start, p.sweep, [0, Math.PI / 2]).map((t) => pointAt(p, t)),
      );
    case "ellipse": {
      const m = minorAxis(p);
      // x(θ) = cx + Mx cosθ + mx sinθ peaks at θ = atan2(mx, Mx); y likewise
      const ax = [Math.atan2(m[0], p.major[0]), Math.atan2(m[1], p.major[1])];
      return bboxOfPoints(extremeParams(p.start, p.sweep, ax).map((t) => pointAt(p, t)));
    }
  }
};

/** The piece of `p` between parameters t0 < t1 (a circle's piece is an arc). */
export const piece = (p: Primitive, t0: number, t1: number): Primitive => {
  switch (p.kind) {
    case "segment":
    case "infinite": // shortcut: a piece is finite; an unbounded end (t = ±Infinity) is not cut here
      return { kind: "segment", a: pointAt(p, t0), b: pointAt(p, t1) };
    case "circle":
      return { kind: "arc", c: p.c, r: p.r, start: TAU * t0, sweep: TAU * (t1 - t0) };
    case "arc":
    case "ellipse":
      return { ...p, start: angleAt(p, t0), sweep: (t1 - t0) * p.sweep };
  }
};

/**
 * `p` cut at the parameters `ts` (any order; ends and duplicates ignored). A circle cut at one
 * point is one full arc starting there; at n > 1 points, n arcs.
 */
export const split = (p: Primitive, ts: readonly number[]): Primitive[] => {
  const cuts = [...new Set(ts.filter((t) => t > 0 && t < 1))].sort((a, b) => a - b);
  if (p.kind === "circle") {
    if (cuts.length === 0) return [p];
    const pieces: Primitive[] = [];
    for (let i = 0; i < cuts.length; i++) {
      const t0 = cuts[i] as number;
      const t1 = i + 1 < cuts.length ? (cuts[i + 1] as number) : (cuts[0] as number) + 1;
      pieces.push(piece(p, t0, t1));
    }
    return pieces;
  }
  const bounds = [0, ...cuts, 1];
  return bounds.slice(1).map((t1, i) => piece(p, bounds[i] as number, t1));
};

/** The same curve, run the other way (a circle has no direction and comes back as is). */
export const reverse = (p: Primitive): Primitive => {
  switch (p.kind) {
    case "segment":
      return { kind: "segment", a: p.b, b: p.a };
    case "infinite": // a ray cannot run back to its base; it stays as is, like a circle
      return p.ray ? p : { ...p, a: p.b, b: p.a };
    case "circle":
      return p;
    case "arc":
    case "ellipse":
      return { ...p, start: p.start + p.sweep, sweep: -p.sweep };
  }
};

/**
 * A polyline vertex's bulge (DXF: tan(sweep / 4), positive counter-clockwise) as the primitive
 * from a to b: a segment for 0, otherwise the arc. Round-trips with `bulgeOf`.
 */
export const fromBulge = (a: Vec2, b: Vec2, bulge: number): Primitive => {
  // Below 1e-6 the arc bows out by under 5e-7 of the chord (50 nm on 100 mm), while its centre
  // would sit over 1e6 chords away and lose more than that to rounding, or be infinite for a
  // denormal bulge (found by the registry property test): it is a segment.
  if (Math.abs(bulge) < 1e-6 || (a[0] === b[0] && a[1] === b[1])) return { kind: "segment", a, b };
  const sweep = 4 * Math.atan(bulge);
  const chord = sub(b, a);
  const d = len(chord);
  // centre: from the chord's midpoint along its left normal by (d/2) / tan(sweep/2)
  const h = d / 2 / Math.tan(sweep / 2);
  const left: Vec2 = [-chord[1] / d, chord[0] / d];
  const c = add(lerp(a, b, 0.5), scale(left, h));
  const r = d / 2 / Math.abs(Math.sin(sweep / 2));
  return { kind: "arc", c, r, start: Math.atan2(a[1] - c[1], a[0] - c[0]), sweep };
};

export const bulgeOf = (p: Primitive): number => (p.kind === "arc" ? Math.tan(p.sweep / 4) : 0);

/**
 * Which side of `p` the point x lies on, seen along the direction of travel: 1 left, -1 right,
 * 0 on it. For circles and arcs, left of a counter-clockwise run is the inside.
 */
export const sideOf = (p: Primitive, x: Vec2): -1 | 0 | 1 => {
  if (p.kind === "segment" || p.kind === "infinite")
    return Math.sign(orient2d(p.a, p.b, x)) as -1 | 0 | 1;
  if (p.kind !== "ellipse") {
    const inside = Math.sign(p.r - distance(x, p.c));
    return (p.kind === "arc" && p.sweep < 0 ? -inside : inside) as -1 | 0 | 1;
  }
  const t = paramOf(p, x);
  const s = cross(tangentAt(p, t), sub(x, pointAt(p, t)));
  return s > 0 ? 1 : s < 0 ? -1 : 0;
};

/** Signed angle in (-π, π]. */
const signedAngle = (a: number): number => {
  const r = normAngle(a);
  return r > Math.PI ? r - TAU : r;
};

/**
 * `p` with its end moved to `x` (a point on its carrier: the line, circle or ellipse), keeping its
 * start and direction. Trim and extend in one: OFFSET joins, FILLET and EXTEND use it.
 */
export const withEnd = (p: Primitive, x: Vec2): Primitive => {
  switch (p.kind) {
    case "segment":
      return { kind: "segment", a: p.a, b: x };
    case "infinite":
      return p;
    case "circle":
      return p;
    case "arc": {
      const sweep =
        Math.sign(p.sweep) *
        normAngle(Math.sign(p.sweep) * (Math.atan2(x[1] - p.c[1], x[0] - p.c[0]) - p.start));
      return { ...p, sweep: sweep === 0 ? p.sweep : sweep };
    }
    case "ellipse": {
      const t = ellipseAngle(p, x);
      const sweep = Math.sign(p.sweep) * normAngle(Math.sign(p.sweep) * (t - p.start));
      return { ...p, sweep: sweep === 0 ? p.sweep : sweep };
    }
  }
};

/** `p` with its start moved to `x` on its carrier, keeping its end. */
export const withStart = (p: Primitive, x: Vec2): Primitive => {
  switch (p.kind) {
    case "segment":
      return { kind: "segment", a: x, b: p.b };
    case "infinite":
      return p;
    case "circle":
      return p;
    case "arc":
    case "ellipse": {
      const a = p.kind === "arc" ? Math.atan2(x[1] - p.c[1], x[0] - p.c[0]) : ellipseAngle(p, x);
      const delta = signedAngle(a - p.start);
      return { ...p, start: p.start + delta, sweep: p.sweep - delta };
    }
  }
};

/** The eccentric angle of a point on an ellipse's carrier. */
const ellipseAngle = (e: Ellipse, x: Vec2): number => {
  const d = sub(x, e.c);
  const m = minorAxis(e);
  return Math.atan2(dot(d, m) / dot(m, m), dot(d, e.major) / dot(e.major, e.major));
};

/** The circle through three points, or null when they are collinear. */
export const circumcircle = (a: Vec2, b: Vec2, c: Vec2): { c: Vec2; r: number } | null => {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (d === 0) return null;
  const sa = a[0] * a[0] + a[1] * a[1];
  const sb = b[0] * b[0] + b[1] * b[1];
  const sc = c[0] * c[0] + c[1] * c[1];
  const center: Vec2 = [
    (sa * (b[1] - c[1]) + sb * (c[1] - a[1]) + sc * (a[1] - b[1])) / d,
    (sa * (c[0] - b[0]) + sb * (a[0] - c[0]) + sc * (b[0] - a[0])) / d,
  ];
  return Number.isFinite(center[0]) && Number.isFinite(center[1])
    ? { c: center, r: Math.hypot(center[0] - a[0], center[1] - a[1]) }
    : null;
};
