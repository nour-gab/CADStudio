import { type Entity, layerShown, type SnapPoint, type SnapPointKind } from "@cadweb/doc-model";
import {
  bboxExpand,
  closestPoint,
  distance,
  distanceToPrimitive,
  intersect,
  intersectPrimitives,
  type Primitive,
  type Vec2,
} from "@cadweb/geometry";
import type { SnapCandidate, SnapContext, SnapProvider } from "./types";

/**
 * Pruning is a hair more generous than the final check: a computed point can sit a few ulps off its
 * curve, and pruning must never drop a candidate that the final `distance <= tolerance` would keep.
 */
const PRUNE_SLACK = 1 + 1e-6;

/** Entities near the cursor on layers that are on and thawed, in draw order. Locked layers still snap (as in AutoCAD). */
const nearby = (ctx: SnapContext, reach: number): Entity[] => {
  const [x, y] = ctx.cursor;
  const out: Entity[] = [];
  for (const id of ctx.search(bboxExpand({ minX: x, minY: y, maxX: x, maxY: y }, reach))) {
    const e = ctx.doc.entities.get(id);
    if (e && layerShown(ctx.doc, e.layerId)) out.push(e);
  }
  return out;
};

/** The entity's snap points within tolerance, once per snap call (shared through ctx.scratch). */
const pointsNear = (ctx: SnapContext, e: Entity): SnapPoint[] => {
  const cached = ctx.scratch?.points.get(e);
  if (cached) return cached;
  const pts = ctx.registry.snapPointsNear(e, ctx.cursor, ctx.tolerance);
  ctx.scratch?.points.set(e, pts);
  return pts;
};

/** "Special points of kind K" (endpoint, midpoint, centre, quadrant): one algorithm, four providers. */
const pointProvider = (kind: SnapPointKind, priority: number): SnapProvider => ({
  kind,
  priority,
  candidates(ctx) {
    const out: SnapCandidate[] = [];
    // A centre is inside its circle's bounds, so a bounds search finds every kind of point.
    for (const e of nearby(ctx, ctx.tolerance * PRUNE_SLACK)) {
      for (const sp of pointsNear(ctx, e)) {
        if (sp.kind === kind && distance(sp.point, ctx.cursor) <= ctx.tolerance)
          out.push({ point: sp.point, kind, refs: [e.id] });
      }
    }
    return out;
  },
});

export const endpointSnap = pointProvider("endpoint", 0);
export const midpointSnap = pointProvider("midpoint", 2);
export const centerSnap = pointProvider("center", 3);
export const quadrantSnap = pointProvider("quadrant", 4);
/** NODe: POINT objects (and later DIVIDE/MEASURE marks). */
export const nodeSnap = pointProvider("node", 3);

/** Bounds the pair loop in pathological spots (a hundred lines through one point). Nearest kept. */
export const MAX_INTERSECTION_PRIMITIVES = 64;

type Tagged = {
  readonly id: string;
  readonly i: number;
  readonly p: Primitive;
  readonly d: number;
};

const canonical = (x: Tagged, y: Tagged): [Tagged, Tagged] =>
  x.id < y.id || (x.id === y.id && x.i < y.i) ? [x, y] : [y, x];

/** Two segments of the SAME entity that share an endpoint meet at a vertex: that's an endpoint, not a crossing. */
const adjacent = (a: Tagged, b: Tagged): boolean => {
  if (a.id !== b.id || a.p.kind !== "segment" || b.p.kind !== "segment") return false;
  const same = (u: Vec2, v: Vec2) => u[0] === v[0] && u[1] === v[1];
  return same(a.p.a, b.p.a) || same(a.p.a, b.p.b) || same(a.p.b, b.p.a) || same(a.p.b, b.p.b);
};

/**
 * Where two curves cross: lines, circles, and a polyline crossing itself. Exact pruning first: a
 * crossing within `tolerance` of the cursor lies on both curves, so both pass within `tolerance` of
 * the cursor. Only those primitives are paired, nearest first.
 */
export const intersectionSnap: SnapProvider = {
  kind: "intersection",
  priority: 1,
  candidates(ctx) {
    const reach = ctx.tolerance * PRUNE_SLACK;
    const prims: Tagged[] = [];
    for (const e of nearby(ctx, reach)) {
      if (!ctx.registry.hitTest(e, ctx.cursor, reach)) continue;
      ctx.registry.primitivesNear(e, ctx.cursor, reach).forEach((p, i) => {
        prims.push({ id: e.id, i, p, d: distanceToPrimitive(ctx.cursor, p) });
      });
    }
    // Deterministic order (distance, then draw order, then position along the entity) before capping.
    prims.sort((a, b) => a.d - b.d || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) || a.i - b.i);
    const near = prims.slice(0, MAX_INTERSECTION_PRIMITIVES);

    const out: SnapCandidate[] = [];
    for (let i = 0; i < near.length; i++) {
      for (let j = i + 1; j < near.length; j++) {
        // Canonical order (draw order, then position along the entity): float results depend on
        // argument order, and the same crossing must come out bit-identical wherever the cursor is.
        const [a, b] = canonical(near[i] as Tagged, near[j] as Tagged);
        if (adjacent(a, b)) continue;
        const refs = a.id === b.id ? [a.id] : [a.id, b.id];
        for (const x of intersectPrimitives(a.p, b.p))
          if (distance(x, ctx.cursor) <= ctx.tolerance)
            out.push({ point: x, kind: "intersection", refs });
      }
    }
    return out;
  },
};

const roundToGrid = (v: number, size: number): number => Math.round(v / size) * size;

/** The nearest grid point: the fallback when no object snap is in range (gridSize 0 = off). */
export const gridSnap: SnapProvider = {
  kind: "grid",
  priority: 9,
  fallback: true,
  candidates(ctx) {
    if (!(ctx.gridSize > 0)) return [];
    const p: Vec2 = [
      roundToGrid(ctx.cursor[0], ctx.gridSize),
      roundToGrid(ctx.cursor[1], ctx.gridSize),
    ];
    return [{ point: p, kind: "grid", refs: [] }];
  },
};

// ---------- Step 24: the other object snaps ----------

/** Each nearby entity's primitives that pass within `tolerance` of the cursor. */
const nearPrims = (ctx: SnapContext): { e: Entity; p: Primitive }[] => {
  const reach = ctx.tolerance * PRUNE_SLACK;
  const out: { e: Entity; p: Primitive }[] = [];
  for (const e of nearby(ctx, reach))
    for (const p of ctx.registry.primitivesNear(e, ctx.cursor, reach))
      if (distanceToPrimitive(ctx.cursor, p) <= ctx.tolerance) out.push({ e, p });
  return out;
};

const TAU = 2 * Math.PI;
/** Is a point of the circle at angle `a` on the arc (sweeps of either sign)? */
const onArc = (p: Extract<Primitive, { kind: "arc" }>, x: Vec2): boolean => {
  const a = Math.atan2(x[1] - p.c[1], x[0] - p.c[0]);
  const rel = p.sweep >= 0 ? a - p.start : p.start - a;
  const t = ((rel % TAU) + TAU) % TAU;
  return t <= Math.abs(p.sweep) + 1e-12 || t >= TAU - 1e-12;
};
const onRound = (p: Primitive, x: Vec2): boolean => p.kind !== "arc" || onArc(p, x);

/** NEArest: the closest point of any curve under the cursor. */
export const nearestSnap: SnapProvider = {
  kind: "nearest",
  priority: 8,
  candidates(ctx) {
    return nearPrims(ctx).map(({ e, p }) => ({
      point: closestPoint(p, ctx.cursor),
      kind: "nearest" as const,
      refs: [e.id],
    }));
  },
};

/** Foot of the perpendicular from `from` to a segment (on it) or a circle/arc (both sides). */
export const perpendicularPoints = (p: Primitive, from: Vec2): Vec2[] => {
  if (p.kind === "segment") {
    const d: Vec2 = [p.b[0] - p.a[0], p.b[1] - p.a[1]];
    const len2 = d[0] * d[0] + d[1] * d[1];
    if (len2 === 0) return [];
    const t = ((from[0] - p.a[0]) * d[0] + (from[1] - p.a[1]) * d[1]) / len2;
    return t >= 0 && t <= 1 ? [[p.a[0] + t * d[0], p.a[1] + t * d[1]]] : [];
  }
  if (p.kind === "circle" || p.kind === "arc") {
    const v: Vec2 = [from[0] - p.c[0], from[1] - p.c[1]];
    const n = Math.hypot(v[0], v[1]);
    if (n === 0) return [];
    const u: Vec2 = [v[0] / n, v[1] / n];
    const pts: Vec2[] = [
      [p.c[0] + p.r * u[0], p.c[1] + p.r * u[1]],
      [p.c[0] - p.r * u[0], p.c[1] - p.r * u[1]],
    ];
    return pts.filter((x) => onRound(p, x));
  }
  return []; // shortcut: ellipses have no perpendicular snap yet (needs a numeric foot)
};

/** The points where lines from `from` touch a circle or arc (none from inside). */
export const tangentPoints = (p: Primitive, from: Vec2): Vec2[] => {
  if (p.kind !== "circle" && p.kind !== "arc") return []; // shortcut: ellipse tangents
  const v: Vec2 = [from[0] - p.c[0], from[1] - p.c[1]];
  const d = Math.hypot(v[0], v[1]);
  if (d <= p.r) return [];
  const base = Math.atan2(v[1], v[0]);
  const off = Math.acos(p.r / d);
  return [base + off, base - off]
    .map((a): Vec2 => [p.c[0] + p.r * Math.cos(a), p.c[1] + p.r * Math.sin(a)])
    .filter((x) => onRound(p, x));
};

/**
 * PERpendicular and TANgent: measured from the rubber band's base. With no base yet (a line's
 * first point) the snap is DEFERRED: the nearest point is provisional, and the runtime resolves
 * both points once the next one is picked (tangent to two circles, Step 24).
 */
const fromProvider = (
  kind: "perpendicular" | "tangent",
  priority: number,
  points: (p: Primitive, from: Vec2) => Vec2[],
): SnapProvider => ({
  kind,
  priority,
  candidates(ctx) {
    const out: SnapCandidate[] = [];
    for (const { e, p } of nearPrims(ctx)) {
      if (!ctx.from) {
        // a line too: CIRCLE's Tan, Tan, Tan touches a triangle's sides (LINE finds no tangent)
        if (kind === "tangent" && p.kind === "ellipse") continue;
        out.push({ point: closestPoint(p, ctx.cursor), kind, refs: [e.id], deferred: true });
        continue;
      }
      for (const x of points(p, ctx.from)) out.push({ point: x, kind, refs: [e.id] });
    }
    return out;
  },
});
export const perpendicularSnap = fromProvider("perpendicular", 5, perpendicularPoints);
export const tangentSnap = fromProvider("tangent", 5, tangentPoints);

/** Area centroid of a closed polyline's vertices (shoelace). shortcut: bulges are ignored. */
const centroid = (pts: readonly Vec2[]): Vec2 | null => {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i] as Vec2;
    const q = pts[(i + 1) % pts.length] as Vec2;
    const k = p[0] * q[1] - q[0] * p[1];
    a += k;
    cx += (p[0] + q[0]) * k;
    cy += (p[1] + q[1]) * k;
  }
  return a === 0 ? null : [cx / (3 * a), cy / (3 * a)];
};

/**
 * CENter and GCEnter found from the curve, as in the reference: hovering a circle's edge snaps to
 * its centre. Ranked just inside the aperture, so a real point snap under the cursor wins.
 */
const centreFromEdge = (
  kind: "center" | "gcenter",
  priority: number,
  centre: (e: Entity) => Vec2 | null,
): SnapProvider => ({
  kind,
  priority,
  candidates(ctx) {
    const out: SnapCandidate[] = [];
    const seen = new Set<string>();
    for (const { e } of nearPrims(ctx)) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      const c = centre(e);
      if (c) out.push({ point: c, kind, refs: [e.id], rank: ctx.tolerance * (1 - 1e-3) });
    }
    return out;
  },
});
export const centerEdgeSnap = centreFromEdge("center", 3, (e) =>
  e.type === "circle" || e.type === "arc" || e.type === "ellipse" ? e.c : null,
);
export const gcenterSnap = centreFromEdge("gcenter", 3, (e) =>
  e.type === "polyline" && e.closed ? centroid(e.pts) : null,
);

/** The primitives of the entities named by acquired points (EXT, PAR, APP use them). */
const acquiredPrims = (ctx: SnapContext): { a: Vec2; id: string; p: Primitive }[] => {
  const out: { a: Vec2; id: string; p: Primitive }[] = [];
  for (const acq of ctx.acquired ?? [])
    for (const id of acq.refs) {
      const e = ctx.doc.entities.get(id);
      if (!e || !layerShown(ctx.doc, e.layerId)) continue; // frozen since: never tracked
      for (const p of ctx.registry.primitivesNear(e, acq.point, ctx.tolerance))
        out.push({ a: acq.point, id, p });
    }
  return out;
};

/** EXTension: past an acquired endpoint, along the segment's line (or the arc's circle). */
export const extensionSnap: SnapProvider = {
  kind: "extension",
  priority: 7,
  candidates(ctx) {
    const out: SnapCandidate[] = [];
    for (const { a, id, p } of acquiredPrims(ctx)) {
      if (p.kind === "segment") {
        const end = distance(a, p.a) <= distance(a, p.b) ? p.a : p.b;
        const other = end === p.a ? p.b : p.a;
        const d: Vec2 = [end[0] - other[0], end[1] - other[1]];
        const len = Math.hypot(d[0], d[1]);
        if (len === 0) continue;
        const u: Vec2 = [d[0] / len, d[1] / len];
        const t = (ctx.cursor[0] - end[0]) * u[0] + (ctx.cursor[1] - end[1]) * u[1];
        if (t <= 0) continue;
        out.push({ point: [end[0] + t * u[0], end[1] + t * u[1]], kind: "extension", refs: [id] });
      } else if (p.kind === "arc") {
        const v: Vec2 = [ctx.cursor[0] - p.c[0], ctx.cursor[1] - p.c[1]];
        const n = Math.hypot(v[0], v[1]);
        const x: Vec2 = [p.c[0] + (p.r * v[0]) / n, p.c[1] + (p.r * v[1]) / n];
        if (n > 0 && !onArc(p, x)) out.push({ point: x, kind: "extension", refs: [id] });
      }
    }
    return out;
  },
};

/** PARallel: from the base point along an acquired line's direction. */
export const parallelSnap: SnapProvider = {
  kind: "parallel",
  priority: 7,
  candidates(ctx) {
    const from = ctx.from;
    if (!from) return [];
    const out: SnapCandidate[] = [];
    for (const { id, p } of acquiredPrims(ctx)) {
      if (p.kind !== "segment") continue;
      const d: Vec2 = [p.b[0] - p.a[0], p.b[1] - p.a[1]];
      const len = Math.hypot(d[0], d[1]);
      if (len === 0) continue;
      const u: Vec2 = [d[0] / len, d[1] / len];
      const t = (ctx.cursor[0] - from[0]) * u[0] + (ctx.cursor[1] - from[1]) * u[1];
      out.push({ point: [from[0] + t * u[0], from[1] + t * u[1]], kind: "parallel", refs: [id] });
    }
    return out;
  },
};

/**
 * APParent intersection (extended): where two curves WOULD meet if extended, for curves under the
 * cursor or acquired. Real crossings are found too (INT has the higher priority for those).
 */
export const apparentSnap: SnapProvider = {
  kind: "apparent",
  priority: 6,
  candidates(ctx) {
    const prims: { id: string; p: Primitive }[] = [
      ...nearPrims(ctx).map(({ e, p }) => ({ id: e.id, p })),
      ...acquiredPrims(ctx).map(({ id, p }) => ({ id, p })),
    ].slice(0, MAX_INTERSECTION_PRIMITIVES);
    const out: SnapCandidate[] = [];
    for (let i = 0; i < prims.length; i++)
      for (let j = i + 1; j < prims.length; j++) {
        const a = prims[i] as { id: string; p: Primitive };
        const b = prims[j] as { id: string; p: Primitive };
        if (a.id === b.id) continue;
        const [x, y] = a.id < b.id ? [a, b] : [b, a];
        for (const h of intersect(x.p, y.p, { extendA: true, extendB: true }))
          if (h.kind !== "overlap") out.push({ point: h.p, kind: "apparent", refs: [x.id, y.id] });
      }
    return out;
  },
};

export const defaultProviders: readonly SnapProvider[] = [
  endpointSnap,
  intersectionSnap,
  midpointSnap,
  centerSnap,
  centerEdgeSnap,
  gcenterSnap,
  quadrantSnap,
  nodeSnap,
  perpendicularSnap,
  tangentSnap,
  apparentSnap,
  extensionSnap,
  parallelSnap,
  nearestSnap,
  gridSnap,
];
