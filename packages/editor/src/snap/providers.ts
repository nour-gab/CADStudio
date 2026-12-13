import { type Entity, layerShown, type SnapPoint, type SnapPointKind } from "@cadweb/doc-model";
import {
  bboxExpand,
  distance,
  distanceToPrimitive,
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
  for (const id of ctx.index.search(bboxExpand({ minX: x, minY: y, maxX: x, maxY: y }, reach))) {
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

export const defaultProviders: readonly SnapProvider[] = [
  endpointSnap,
  intersectionSnap,
  midpointSnap,
  centerSnap,
  quadrantSnap,
  gridSnap,
];
