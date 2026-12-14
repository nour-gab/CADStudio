import { arcParam, normAngle, pointAt, sizeOf, TAU, tangentAt } from "./curve";
import type { Primitive } from "./primitive";
import { TOL } from "./tolerance";
import { add, cross, distance, dot, length, lerp, scale, sub, type Vec2 } from "./vec2";

/**
 * Where two primitives meet. `ta`, `tb` are parameters on each (curve.ts conventions). A crossing
 * or a tangency is one point; an overlap (collinear segments, arcs on the same circle) is a range on
 * both, because TRIM against a collinear edge must not cut there. On a circle an overlap's range may
 * pass 1 (it wraps through angle 0).
 */
export type Hit =
  | {
      readonly kind: "cross" | "touch";
      readonly p: Vec2;
      readonly ta: number;
      readonly tb: number;
    }
  | {
      readonly kind: "overlap";
      readonly p: Vec2;
      readonly q: Vec2;
      readonly ta: readonly [number, number];
      readonly tb: readonly [number, number];
    };

/**
 * `extendA`/`extendB`: intersect with the curve's extension too (EXTEND, FILLET, apparent
 * corners): a segment becomes its infinite line (t outside [0, 1]), an arc its whole circle (t
 * above 1, counted forward from the start), an elliptical arc its whole ellipse.
 */
export type IntersectOptions = { readonly extendA?: boolean; readonly extendB?: boolean };

type Round = Extract<Primitive, { kind: "circle" | "arc" }>;
type Segment = Extract<Primitive, { kind: "segment" }>;

/** Every place `a` and `b` meet, ordered along `a`. Symmetric: swapping a and b swaps ta and tb. */
export const intersect = (a: Primitive, b: Primitive, opts: IntersectOptions = {}): Hit[] => {
  // XLINE/RAY: the segment a→b extended (same parameter), then a ray drops what is behind its base
  if (a.kind === "infinite" || b.kind === "infinite") {
    const seg = (p: Primitive): Primitive =>
      p.kind === "infinite" ? { kind: "segment", a: p.a, b: p.b } : p;
    const ahead = (p: Primitive, t: number) => p.kind !== "infinite" || !p.ray || t >= -TOL.param;
    return intersect(seg(a), seg(b), {
      extendA: opts.extendA || a.kind === "infinite",
      extendB: opts.extendB || b.kind === "infinite",
    }).filter((h) =>
      h.kind === "overlap"
        ? ahead(a, Math.max(...h.ta)) && ahead(b, Math.max(...h.tb))
        : ahead(a, h.ta) && ahead(b, h.tb),
    );
  }
  const ea = opts.extendA ?? false;
  const eb = opts.extendB ?? false;
  let hits: Hit[];
  if (a.kind === "segment" && b.kind === "ellipse") hits = lineEllipse(a, b, ea, eb);
  else if (b.kind === "segment" && a.kind === "ellipse") hits = lineEllipse(b, a, eb, ea).map(swap);
  else if (a.kind === "ellipse" || b.kind === "ellipse") hits = numeric(a, b, ea, eb);
  else if (a.kind === "segment" && b.kind === "segment") hits = lineLine(a, b, ea, eb);
  else if (a.kind === "segment") hits = lineRound(a, b as Round, ea, eb);
  else if (b.kind === "segment") hits = lineRound(b, a, eb, ea).map(swap);
  else hits = roundRound(a, b as Round, ea, eb);
  const key = (h: Hit) => (h.kind === "overlap" ? h.ta[0] : h.ta);
  return hits.sort((x, y) => key(x) - key(y));
};

const swap = (h: Hit): Hit =>
  h.kind === "overlap"
    ? { kind: "overlap", p: h.p, q: h.q, ta: h.tb, tb: h.ta }
    : { kind: h.kind, p: h.p, ta: h.tb, tb: h.ta };

/** A segment parameter, if it is on the segment (or its extension): snapped into [0, 1]. */
const lineT = (t: number, extend: boolean): number | null => {
  if (extend) return t;
  if (t < -TOL.param || t > 1 + TOL.param) return null;
  return Math.max(0, Math.min(1, t));
};

/** The parameter of angle `a` on a circle or arc, or null when the arc does not reach it. */
const roundT = (p: Round, a: number, extend: boolean): number | null => {
  if (p.kind === "circle") return normAngle(a) / TAU;
  const t = arcParam(p.start, p.sweep, a);
  if (extend || t <= 1) return t;
  if (t <= 1 + TOL.param) return 1;
  if (t >= TAU / Math.abs(p.sweep) - TOL.param) return 0; // a hair before the start
  return null;
};

const angleOf = (c: Vec2, p: Vec2): number => Math.atan2(p[1] - c[1], p[0] - c[0]);

const lineLine = (a: Segment, b: Segment, ea: boolean, eb: boolean): Hit[] => {
  const r = sub(a.b, a.a);
  const s = sub(b.b, b.a);
  const rr = dot(r, r);
  const ss = dot(s, s);
  if (rr === 0 || ss === 0) return []; // a point is not a curve
  const denom = cross(r, s);
  const qp = sub(b.a, a.a);
  if (Math.abs(denom) <= TOL.parallel * Math.sqrt(rr * ss)) {
    // parallel: only collinear segments meet, along a range
    const size = Math.max(sizeOf(a), sizeOf(b));
    if (Math.abs(cross(r, qp)) / Math.sqrt(rr) > TOL.point * size) return [];
    if (ea || eb) return []; // shortcut: overlaps with an infinite line are not reported (no caller needs them yet)
    const t0 = dot(qp, r) / rr;
    const t1 = dot(sub(b.b, a.a), r) / rr;
    const lo = Math.max(0, Math.min(t0, t1));
    const hi = Math.min(1, Math.max(t0, t1));
    if (hi < lo - TOL.param) return [];
    const tb = (t: number) => Math.max(0, Math.min(1, (t - t0) / (t1 - t0)));
    if (hi - lo <= TOL.param) return [{ kind: "touch", p: pointAt(a, lo), ta: lo, tb: tb(lo) }]; // end to end
    return [
      {
        kind: "overlap",
        p: pointAt(a, lo),
        q: pointAt(a, hi),
        ta: [lo, hi],
        tb: [tb(lo), tb(hi)],
      },
    ];
  }
  const t = lineT(cross(qp, s) / denom, ea);
  const u = lineT(cross(qp, r) / denom, eb);
  if (t === null || u === null) return [];
  return [{ kind: "cross", p: add(a.a, scale(r, t)), ta: t, tb: u }];
};

const lineRound = (seg: Segment, o: Round, ea: boolean, eb: boolean): Hit[] => {
  const d = sub(seg.b, seg.a);
  const lenSq = dot(d, d);
  if (lenSq === 0) return [];
  // the foot of the perpendicular from the centre onto the line, as a parameter t0
  const t0 = dot(sub(o.c, seg.a), d) / lenSq;
  const foot = add(seg.a, scale(d, t0));
  const h = distance(o.c, foot);
  const found: { t: number; kind: "cross" | "touch" }[] = [];
  if (Math.abs(h - o.r) <= TOL.tangent * o.r) found.push({ t: t0, kind: "touch" });
  else if (h < o.r) {
    const half = Math.sqrt(o.r * o.r - h * h) / Math.sqrt(lenSq); // half-chord, in t units
    found.push({ t: t0 - half, kind: "cross" }, { t: t0 + half, kind: "cross" });
  }
  const hits: Hit[] = [];
  for (const f of found) {
    const p = f.kind === "touch" ? foot : add(seg.a, scale(d, f.t));
    const ta = lineT(f.t, ea);
    const tb = roundT(o, angleOf(o.c, p), eb);
    if (ta !== null && tb !== null) hits.push({ kind: f.kind, p, ta, tb });
  }
  return hits;
};

/**
 * A line against an ellipse, exactly: the linear map that sends the ellipse to the unit circle
 * keeps both the eccentric angle and the line's parameter, so it is the line-circle case there.
 */
const lineEllipse = (
  seg: Segment,
  e: Extract<Primitive, { kind: "ellipse" }>,
  ea: boolean,
  eb: boolean,
): Hit[] => {
  const M = e.major;
  const m: Vec2 = [-M[1] * e.ratio, M[0] * e.ratio];
  const det = cross(M, m);
  const toUnit = (x: Vec2): Vec2 => {
    const d = sub(x, e.c);
    return [cross(d, m) / det, cross(M, d) / det];
  };
  const unit: Round = { kind: "arc", c: [0, 0], r: 1, start: e.start, sweep: e.sweep };
  return lineRound({ kind: "segment", a: toUnit(seg.a), b: toUnit(seg.b) }, unit, ea, eb).map(
    (h) => (h.kind === "overlap" ? h : { ...h, p: pointAt(seg, h.ta) }),
  );
};

/** CCW angular interval of a circle or arc: [from, from + span]. */
const interval = (p: Round, extend: boolean): [number, number] =>
  p.kind === "circle" || extend
    ? [0, TAU]
    : [p.sweep > 0 ? p.start : p.start + p.sweep, Math.abs(p.sweep)];

const roundRound = (a: Round, b: Round, ea: boolean, eb: boolean): Hit[] => {
  const d = distance(a.c, b.c);
  const size = Math.max(a.r, b.r, d);
  const eps = TOL.tangent * size;
  if (d <= eps && Math.abs(a.r - b.r) <= eps) return sameCircle(a, b, ea, eb);
  if (d === 0 || d > a.r + b.r + eps || d < Math.abs(a.r - b.r) - eps) return [];
  const u = scale(sub(b.c, a.c), 1 / d);
  const along = (a.r * a.r - b.r * b.r + d * d) / (2 * d); // from a's centre to the chord
  const mid = add(a.c, scale(u, along));
  const hSq = a.r * a.r - along * along;
  // h² ≈ 2·r·(overlap depth): circles that overlap by less than eps touch once
  const touch = hSq <= 2 * size * eps;
  const h = touch ? 0 : Math.sqrt(hSq);
  const perp: Vec2 = [-u[1], u[0]];
  const pts = touch ? [mid] : [add(mid, scale(perp, h)), add(mid, scale(perp, -h))];
  const hits: Hit[] = [];
  for (const p of pts) {
    const ta = roundT(a, angleOf(a.c, p), ea);
    const tb = roundT(b, angleOf(b.c, p), eb);
    if (ta !== null && tb !== null) hits.push({ kind: touch ? "touch" : "cross", p, ta, tb });
  }
  return hits;
};

/** Two curves on the same circle: the angular ranges they share. */
const sameCircle = (a: Round, b: Round, ea: boolean, eb: boolean): Hit[] => {
  if ((a.kind === "circle" || ea) && (b.kind === "circle" || eb)) {
    const p = pointAt(a, 0);
    return [{ kind: "overlap", p, q: p, ta: [0, 1], tb: [roundT(b, 0, true) ?? 0, 1] }];
  }
  const [a0, la] = interval(a, ea);
  const [b0, lb] = interval(b, eb);
  const off = normAngle(b0 - a0);
  const angTol = TOL.param * Math.min(la, lb);
  const pieces: [number, number][] = [];
  for (const o of [off, off - TAU]) {
    const s = Math.max(0, o);
    const e = Math.min(la, o + lb);
    if (e >= s - angTol) pieces.push([a0 + s, Math.max(0, e - s)]);
  }
  const hits: Hit[] = [];
  for (const [from, span] of pieces) {
    if (span <= angTol) {
      // the ends meet on the circle: one point, unless a real overlap already covers it
      if (pieces.some(([f, sp]) => sp > angTol && normAngle(from - f) <= sp + angTol)) continue;
      const p: Vec2 = [a.c[0] + a.r * Math.cos(from), a.c[1] + a.r * Math.sin(from)];
      const ta = roundT(a, from, ea);
      const tb = roundT(b, from, eb);
      if (ta !== null && tb !== null) hits.push({ kind: "touch", p, ta, tb });
      continue;
    }
    // parameters from the middle of the piece, so an end exactly on angle 0 cannot wrap
    const m = from + span / 2;
    const range = (p: Round, ext: boolean): [number, number] => {
      const tm = roundT(p, m, true) as number;
      const half = span / 2 / (p.kind === "circle" || ext ? TAU : Math.abs(p.sweep));
      const lo = tm - half;
      const hi = tm + half;
      return p.kind === "circle"
        ? lo < 0
          ? [lo + 1, hi + 1]
          : [lo, hi]
        : [Math.max(0, lo), Math.min(1, hi)];
    };
    const ta = range(a, ea);
    const tb = range(b, eb);
    hits.push({
      kind: "overlap",
      p: [a.c[0] + a.r * Math.cos(from), a.c[1] + a.r * Math.sin(from)],
      q: [a.c[0] + a.r * Math.cos(from + span), a.c[1] + a.r * Math.sin(from + span)],
      ta: sortPair(ta),
      tb: sortPair(tb),
    });
  }
  return hits;
};

const sortPair = ([x, y]: [number, number]): [number, number] => (x <= y ? [x, y] : [y, x]);

// ---------- numeric: any pair with an ellipse (later splines) ----------

/** Samples per curve: a chord strays at most |P''| (sweep / N)² / 8 from the curve. */
const N = 96;
const CHUNK = 8;

const closed = (p: Primitive): boolean =>
  p.kind === "circle" ||
  ((p.kind === "arc" || p.kind === "ellipse") && Math.abs(p.sweep) >= TAU - 1e-12);

/** The curve that `extend` means, and how to map its parameters back to the original's. */
const extended = (
  p: Primitive,
  other: Primitive,
  extend: boolean,
): { curve: Primitive; back: (t: number) => number } => {
  if (!extend || p.kind === "circle") return { curve: p, back: (t) => t };
  if (p.kind === "segment" || p.kind === "infinite") {
    // the part of the infinite line near the other curve: project its bounding points
    const d = sub(p.b, p.a);
    const l2 = dot(d, d);
    const pts = Array.from({ length: 9 }, (_, i) => pointAt(other, i / 8));
    const reach = sizeOf(other) * 4;
    const ts = pts.map((x) => dot(sub(x, p.a), d) / l2);
    const pad = reach / Math.sqrt(l2);
    const lo = Math.min(0, ...ts) - pad;
    const hi = Math.max(1, ...ts) + pad;
    return {
      curve: { kind: "segment", a: pointAt(p, lo), b: pointAt(p, hi) },
      back: (t) => lo + t * (hi - lo),
    };
  }
  const k = TAU / Math.abs(p.sweep);
  return { curve: { ...p, sweep: Math.sign(p.sweep) * TAU }, back: (t) => t * k };
};

const deviation = (p: Primitive): number => {
  switch (p.kind) {
    case "segment":
    case "infinite":
      return 0;
    case "circle":
      return (p.r * (TAU / N) ** 2) / 8;
    case "arc":
      return (p.r * (p.sweep / N) ** 2) / 8;
    case "ellipse":
      return (length(p.major) * (p.sweep / N) ** 2) / 8;
  }
};

/** Closest parameters (s on p1-p2, t on q1-q2) of two segments, and their distance (Ericson). */
const closestOnSegments = (p1: Vec2, p2: Vec2, q1: Vec2, q2: Vec2): [number, number, number] => {
  const d1 = sub(p2, p1);
  const d2 = sub(q2, q1);
  const r = sub(p1, q1);
  const a = dot(d1, d1);
  const e = dot(d2, d2);
  const f = dot(d2, r);
  const c = dot(d1, r);
  const b = dot(d1, d2);
  const den = a * e - b * b;
  const clamp = (x: number) => Math.max(0, Math.min(1, x));
  let s = den > 0 ? clamp((b * f - c * e) / den) : 0;
  let t = e > 0 ? (b * s + f) / e : 0;
  if (t < 0) {
    t = 0;
    s = a > 0 ? clamp(-c / a) : 0;
  } else if (t > 1) {
    t = 1;
    s = a > 0 ? clamp((b - c) / a) : 0;
  }
  return [s, t, distance(lerp(p1, p2, s), lerp(q1, q2, t))];
};

const wrap = (p: Primitive, t: number) =>
  closed(p) ? ((t % 1) + 1) % 1 : Math.max(0, Math.min(1, t));

/** Newton on A(s) = B(t); near tangency (singular Jacobian) alternating projections instead. */
const refine = (A: Primitive, B: Primitive, s0: number, t0: number, tol: number) => {
  let s = s0;
  let t = t0;
  for (let k = 0; k < 60; k++) {
    const F = sub(pointAt(A, s), pointAt(B, t));
    if (length(F) <= tol * 1e-3) break;
    const da = tangentAt(A, s);
    const db = tangentAt(B, t);
    const det = -cross(da, db);
    if (Math.abs(det) > 1e-8 * length(da) * length(db)) {
      // da·ds - db·dt = -F
      const ds = cross(scale(F, -1), scale(db, -1)) / det;
      const dt = cross(da, scale(F, -1)) / det;
      s = wrap(A, s + ds);
      t = wrap(B, t + dt);
    } else {
      s = wrap(A, s - dot(F, da) / dot(da, da));
      const G = sub(pointAt(A, s), pointAt(B, t));
      t = wrap(B, t + dot(G, db) / dot(db, db));
    }
  }
  return { s, t, gap: distance(pointAt(A, s), pointAt(B, t)) };
};

const numeric = (a: Primitive, b: Primitive, ea: boolean, eb: boolean): Hit[] => {
  const xa = extended(a, b, ea);
  const xb = extended(b, a, eb);
  const A = xa.curve;
  const B = xb.curve;
  const size = Math.max(sizeOf(A), sizeOf(B));
  const tol = TOL.point * size;
  const PA = Array.from({ length: N + 1 }, (_, i) => pointAt(A, i / N));
  const PB = Array.from({ length: N + 1 }, (_, i) => pointAt(B, i / N));
  const gap = deviation(A) + deviation(B) + tol;
  const hits: Hit[] = [];
  // coarse pass: bounding boxes of runs of CHUNK samples, so most sample pairs are never looked at
  const boxes = (P: Vec2[]) =>
    Array.from({ length: N / CHUNK }, (_, k) => {
      const run = P.slice(k * CHUNK, k * CHUNK + CHUNK + 1);
      const xs = run.map((q) => q[0]);
      const ys = run.map((q) => q[1]);
      return [
        Math.min(...xs) - gap,
        Math.min(...ys) - gap,
        Math.max(...xs) + gap,
        Math.max(...ys) + gap,
      ];
    });
  const BA = boxes(PA);
  const BB = boxes(PB);
  for (let i = 0; i < N; i++) {
    const [p1, p2] = [PA[i] as Vec2, PA[i + 1] as Vec2];
    const ba = BA[Math.floor(i / CHUNK)] as number[];
    for (let j = 0; j < N; j++) {
      const bb = BB[Math.floor(j / CHUNK)] as number[];
      if (
        (ba[0] as number) > (bb[2] as number) ||
        (bb[0] as number) > (ba[2] as number) ||
        (ba[1] as number) > (bb[3] as number) ||
        (bb[1] as number) > (ba[3] as number)
      ) {
        j = (Math.floor(j / CHUNK) + 1) * CHUNK - 1; // skip the rest of this chunk
        continue;
      }
      const [q1, q2] = [PB[j] as Vec2, PB[j + 1] as Vec2];
      if (
        Math.max(p1[0], p2[0]) + gap < Math.min(q1[0], q2[0]) ||
        Math.max(q1[0], q2[0]) + gap < Math.min(p1[0], p2[0]) ||
        Math.max(p1[1], p2[1]) + gap < Math.min(q1[1], q2[1]) ||
        Math.max(q1[1], q2[1]) + gap < Math.min(p1[1], p2[1])
      )
        continue;
      const [s, t, d] = closestOnSegments(p1, p2, q1, q2);
      if (d > gap) continue;
      const r = refine(A, B, (i + s) / N, (j + t) / N, tol);
      // shortcut: a tangency converges only linearly, so it is accepted at 1e-7 (not 1e-9) of the size
      if (r.gap > Math.max(tol, 1e-7 * size)) continue;
      const p = lerp(pointAt(A, r.s), pointAt(B, r.t), 0.5);
      if (hits.some((h) => distance(h.p, p) <= Math.max(tol, 1e-7 * size) * 10)) continue;
      const ta = xa.back(r.s);
      const tb = xb.back(r.t);
      const da = tangentAt(A, r.s);
      const db = tangentAt(B, r.t);
      const sin = Math.abs(cross(da, db)) / (length(da) * length(db));
      hits.push({ kind: sin < 1e-6 ? "touch" : "cross", p, ta, tb });
    }
  }
  return hits;
};

// Part 1's functions, kept as wrappers so their tests keep checking the kernel.

/** All isolated points where two primitives meet, ordered along `p`. Overlaps give none. */
export const intersectPrimitives = (p: Primitive, q: Primitive): Vec2[] =>
  intersect(p, q).flatMap((h) => (h.kind === "overlap" ? [] : [h.p]));

/** Points where a segment meets a circle: 0, 1 (tangent) or 2, ordered along the segment. */
export const segmentCircleIntersections = (a: Vec2, b: Vec2, c: Vec2, r: number): Vec2[] =>
  intersectPrimitives({ kind: "segment", a, b }, { kind: "circle", c, r });

/** Points where two circles meet: 0, 1 (tangent) or 2. Concentric circles share no isolated points. */
export const circleCircleIntersections = (c1: Vec2, r1: number, c2: Vec2, r2: number): Vec2[] =>
  intersectPrimitives({ kind: "circle", c: c1, r: r1 }, { kind: "circle", c: c2, r: r2 });
