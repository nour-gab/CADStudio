import type { Entity, EntityRegistry } from "@cadweb/doc-model";
import {
  type BBox,
  bulgeOf,
  clipSegmentToBox,
  curveLength,
  distanceTo,
  intersect,
  type Primitive,
  paramOf,
  piece,
  pointAt,
  reverse,
  TAU,
  tangentAt,
  type Vec2,
  withEnd,
} from "@cadweb/geometry";

/*
 * Step 26: an entity as one curve for TRIM and EXTEND. Its primitives run end to start, so one
 * parameter u covers it: primitive i spans [i, i + 1]. An XLINE's u is unbounded, a RAY's starts
 * at 0. Pieces are chosen by parameter intervals between cuts, never by screen distance.
 */

/** Entity fields without id or general properties: what `entity.replace` and `entity.derive` take. */
export type Shape = { readonly type: string } & Record<string, unknown>;

export type Curve = {
  readonly prims: readonly Primitive[];
  /** A circle, a closed polyline, a full ellipse: a cut alone does not split it. */
  readonly closed: boolean;
  /** A polyline's pieces stay polylines (one primitive or many). */
  readonly polyline: boolean;
  /** A polyline's widths, one [start, end] per primitive. */
  readonly widths?: readonly (readonly [number, number])[];
  readonly lo: number;
  readonly hi: number;
};

const EPS = 1e-9;

export const curveOf = (registry: EntityRegistry, e: Entity): Curve | null => {
  const prims = registry.primitives(e);
  const first = prims[0];
  if (!first) return null;
  const closed =
    first.kind === "circle" ||
    (e.type === "polyline" && e.closed) ||
    (first.kind === "ellipse" && Math.abs(first.sweep) >= TAU - 1e-12);
  const infinite = first.kind === "infinite";
  return {
    prims,
    closed,
    polyline: e.type === "polyline",
    ...(e.type === "polyline" && e.widths && { widths: e.widths }),
    lo: infinite && !first.ray ? Number.NEGATIVE_INFINITY : 0,
    hi: infinite ? Number.POSITIVE_INFINITY : prims.length,
  };
};

/** The parameter of the point of the curve nearest p (the pick). */
export const paramNear = (c: Curve, p: Vec2): number => {
  let best = { u: 0, d: Number.POSITIVE_INFINITY };
  c.prims.forEach((q, i) => {
    const d = distanceTo(q, p);
    if (d < best.d) best = { u: i + paramOf(q, p), d };
  });
  return best.u;
};

/** Where the edges cut the curve (parameters, sorted, unique). Overlaps do not cut. */
export const cutsOf = (c: Curve, edges: readonly Primitive[], extendEdges: boolean): number[] => {
  const us: number[] = [];
  c.prims.forEach((p, i) => {
    for (const q of edges) {
      const extendB = extendEdges && q.kind !== "circle";
      for (const h of intersect(p, q, { extendB }))
        if (h.kind !== "overlap") us.push(c.closed ? (i + h.ta + c.hi) % c.hi : i + h.ta);
    }
  });
  us.sort((a, b) => a - b);
  return us.filter((u, k) => k === 0 || u - (us[k - 1] as number) > EPS);
};

/** The curve between u0 < u1 as primitives (a closed curve's interval may pass its end). */
export const span = (c: Curve, u0: number, u1: number): Primitive[] => {
  const first = c.prims[0] as Primitive;
  if (first.kind === "infinite") {
    const at = (u: number) => pointAt(first, u);
    if (u0 === Number.NEGATIVE_INFINITY && u1 === Number.POSITIVE_INFINITY) return [first];
    if (u0 === Number.NEGATIVE_INFINITY)
      return [{ kind: "infinite", a: at(u1), b: at(u1 - 1), ray: true }];
    if (u1 === Number.POSITIVE_INFINITY)
      return [{ kind: "infinite", a: at(u0), b: at(u0 + 1), ray: true }];
    return [{ kind: "segment", a: at(u0), b: at(u1) }];
  }
  if (!c.polyline) return [piece(first, u0, u1)]; // a circle's piece may wrap through angle 0
  return parts(c, u0, u1).map(({ i, t0, t1 }) => piece(c.prims[i] as Primitive, t0, t1));
};

/** A polyline's interval as (primitive, sub-range) parts: what pieces and widths come from. */
const parts = (c: Curve, u0: number, u1: number) => {
  const n = c.prims.length;
  const out: { i: number; t0: number; t1: number }[] = [];
  for (let k = Math.floor(u0); k < u1; k++) {
    const t0 = Math.max(u0 - k, 0);
    const t1 = Math.min(u1 - k, 1);
    if (t1 - t0 > EPS) out.push({ i: ((k % n) + n) % n, t0, t1 });
  }
  return out;
};

/**
 * The intervals that stay after removing every interval between neighbouring cuts that `remove`
 * picks. Kept neighbours merge (an untouched entity stays whole). Null: nothing removed. A closed
 * curve needs two cuts ("one cut" refuses, as the reference does).
 */
export const keptSpans = (
  c: Curve,
  cuts: readonly number[],
  remove: (u0: number, u1: number) => boolean,
): [number, number][] | null | "one cut" => {
  let intervals: [number, number][];
  if (c.closed) {
    if (cuts.length === 0) return remove(0, c.hi) ? [] : null;
    if (cuts.length === 1) return "one cut";
    intervals = cuts.map((u, k) => [
      u,
      k + 1 < cuts.length ? (cuts[k + 1] as number) : (cuts[0] as number) + c.hi,
    ]);
  } else {
    const inside = cuts.filter((u) => u > c.lo + EPS && u < c.hi - EPS);
    const b = [c.lo, ...inside, c.hi];
    intervals = b.slice(1).map((u1, k) => [b[k] as number, u1]);
  }
  const removed = intervals.map(([u0, u1]) => remove(u0, u1));
  if (!removed.includes(true)) return null;
  const kept: [number, number][] = [];
  intervals.forEach(([u0, u1], k) => {
    if (removed[k]) return;
    const last = kept.at(-1);
    if (last && Math.abs(last[1] - u0) <= EPS && !removed[k - 1]) last[1] = u1;
    else kept.push([u0, u1]);
  });
  // closed: the last kept interval runs on into the first one across the start
  if (c.closed && kept.length > 1 && !removed[0] && !removed.at(-1)) {
    const tail = kept.pop() as [number, number];
    (kept[0] as [number, number])[0] = tail[0] - c.hi;
  }
  return kept;
};

const unit = (v: Vec2): Vec2 => {
  const l = Math.hypot(v[0], v[1]);
  return [v[0] / l, v[1] / l];
};

/** One primitive as entity fields; arcs run counter-clockwise, as entities store them. */
export const shapeOf = (p: Primitive): Shape => {
  switch (p.kind) {
    case "segment":
      return { type: "line", a: p.a, b: p.b };
    case "infinite":
      return {
        type: p.ray ? "ray" : "xline",
        base: p.a,
        dir: unit([p.b[0] - p.a[0], p.b[1] - p.a[1]]),
      };
    case "circle":
      return { type: "circle", c: p.c, r: p.r };
    case "arc":
    case "ellipse": {
      const [start, end] =
        p.sweep >= 0 ? [p.start, p.start + p.sweep] : [p.start + p.sweep, p.start];
      return p.kind === "arc"
        ? { type: "arc", c: p.c, r: p.r, start, end }
        : { type: "ellipse", c: p.c, major: p.major, ratio: p.ratio, start, end };
    }
  }
};

/** A chain of primitives (end to start) as polyline fields. */
export const polylineOf = (
  chain: readonly Primitive[],
  closed: boolean,
  /** One [start, end] per piece; a wide polyline keeps them. */
  pieceWidths?: readonly (readonly [number, number])[],
): Shape => {
  const pts = chain.map((p) => pointAt(p, 0));
  const bulges = chain.map(bulgeOf);
  const widths = pieceWidths && [...pieceWidths];
  if (!closed) {
    pts.push(pointAt(chain.at(-1) as Primitive, 1));
    bulges.push(0);
    widths?.push([0, 0]);
  }
  return {
    type: "polyline",
    pts,
    closed,
    ...(bulges.some((b) => b !== 0) && { bulges }),
    ...(widths?.some(([a, b]) => a > 0 || b > 0) && { widths }),
  };
};

/** The shapes the kept intervals become. */
export const shapesOf = (c: Curve, kept: readonly (readonly [number, number])[]): Shape[] =>
  kept.flatMap(([u0, u1]) => {
    const prims = span(c, u0, u1);
    if (prims.length === 0) return []; // a sliver shorter than EPS: nothing left to keep
    if (!c.polyline) return [shapeOf(prims[0] as Primitive)];
    // a cut piece's width is the source segment's, interpolated where it is cut
    const w = c.widths;
    const lerpW = (i: number, t: number) => {
      const [a, b] = w?.[i] ?? [0, 0];
      return a + (b - a) * t;
    };
    const ws = w && parts(c, u0, u1).map(({ i, t0, t1 }) => [lerpW(i, t0), lerpW(i, t1)] as const);
    return [polylineOf(prims, false, ws)];
  });

/** Does a piece touch the fence (an open polyline of points)? */
export const crossesFence = (prims: readonly Primitive[], fence: readonly Vec2[]): boolean =>
  fence.slice(1).some((b, i) => {
    const s: Primitive = { kind: "segment", a: fence[i] as Vec2, b };
    return prims.some((p) => intersect(p, s).length > 0);
  });

/** Does a piece touch the box (cross an edge, or lie inside)? */
export const touchesBox = (prims: readonly Primitive[], box: BBox): boolean => {
  const corners: Vec2[] = [
    [box.minX, box.minY],
    [box.maxX, box.minY],
    [box.maxX, box.maxY],
    [box.minX, box.maxY],
    [box.minX, box.minY],
  ];
  return prims.some((p) => {
    if (p.kind === "segment") return clipSegmentToBox(p.a, p.b, box) !== null;
    const m = pointAt(p, p.kind === "infinite" ? 0 : 0.5);
    const inside = m[0] >= box.minX && m[0] <= box.maxX && m[1] >= box.minY && m[1] <= box.maxY;
    return inside || crossesFence([p], corners);
  });
};

/**
 * EXTEND: the curve's end nearer the pick, moved to the nearest place the edges meet its
 * extension. Null when nothing lies in that direction. Lines, arcs, elliptical arcs and the end
 * pieces of open polylines extend; closed curves and construction lines do not.
 */
export const extendEnd = (
  c: Curve,
  pick: Vec2,
  edges: readonly Primitive[],
  extendEdges: boolean,
): Primitive[] | null => {
  const first = c.prims[0] as Primitive;
  if (c.closed || first.kind === "infinite") return null;
  const atStart = paramNear(c, pick) < c.hi / 2;
  const i = atStart ? 0 : c.prims.length - 1;
  const p = c.prims[i] as Primitive;
  const e = atStart ? reverse(p) : p; // extend e's end
  let best: { t: number; x: Vec2 } | null = null;
  for (const q of edges)
    for (const h of intersect(e, q, { extendA: true, extendB: extendEdges && q.kind !== "circle" }))
      if (h.kind !== "overlap" && h.ta > 1 + EPS && (!best || h.ta < best.t))
        best = { t: h.ta, x: h.p };
  if (!best) return null;
  const moved = withEnd(e, best.x);
  const prims = [...c.prims];
  prims[i] = atStart ? reverse(moved) : moved;
  return prims;
};

/**
 * A finite curve walked by length (ARRAY Path, DIVIDE, MEASURE, LENGTHEN): its total length, and
 * the point and direction at a distance s from its start (s clamped to [0, total]).
 */
export const walker = (c: Curve) => {
  const lens = c.prims.map(curveLength);
  const total = lens.reduce((a, b) => a + b, 0);
  /** The primitive and its parameter t at length s (an ellipse's t by bisection: not linear). */
  const at = (s: number): { p: Primitive; t: number } => {
    let rest = Math.min(Math.max(s, 0), total);
    for (let i = 0; i < c.prims.length; i++) {
      const p = c.prims[i] as Primitive;
      const l = lens[i] as number;
      if (rest > l && i < c.prims.length - 1) {
        rest -= l;
        continue;
      }
      if (!(l > 0)) return { p, t: 0 };
      if (p.kind !== "ellipse") return { p, t: Math.min(rest / l, 1) };
      let [lo, hi] = [0, 1];
      for (let k = 0; k < 60; k++) {
        const mid = (lo + hi) / 2;
        if (curveLength(piece(p, 0, mid)) < rest) lo = mid;
        else hi = mid;
      }
      return { p, t: (lo + hi) / 2 };
    }
    return { p: c.prims[0] as Primitive, t: 0 };
  };
  return {
    total,
    point: (s: number): Vec2 => {
      const { p, t } = at(s);
      return pointAt(p, t);
    },
    /** The direction of travel at s, as an angle. */
    angle: (s: number): number => {
      const { p, t } = at(s);
      const d = tangentAt(p, t);
      return Math.atan2(d[1], d[0]);
    },
  };
};
