import { type Drawing, type Entity, type EntityRegistry, layerShown } from "@cadweb/doc-model";
import {
  type BBox,
  bboxContainsBox,
  bboxOfPoints,
  intersect,
  type Primitive,
  pointAt,
  type Vec2,
} from "@cadweb/geometry";

/*
 * `Select objects:` queries (Step 23), as pure functions of the drawing: the runtime answers typed
 * options with them, the differential test checks them, the editor's spatial index answers
 * clicks and drags. Pickable = on a layer that is on, thawed and unlocked (the reference lets you
 * pick locked objects and then filters them; we never pick them, see editable.ts).
 * shortcut: they scan every entity (with a bounds check first); the index is used for mouse
 * selection only. Upgrade when a typed window on 100k entities is measured too slow.
 */

export type Query =
  | { readonly kind: "window" | "crossing"; readonly box: BBox }
  | { readonly kind: "fence"; readonly pts: readonly Vec2[] }
  | { readonly kind: "wpolygon" | "cpolygon"; readonly pts: readonly Vec2[] };

export type QueryContext = { readonly doc: Drawing; readonly registry: EntityRegistry };

export const pickable = (doc: Drawing, e: Entity): boolean =>
  layerShown(doc, e.layerId) && doc.layers[e.layerId]?.locked !== true;

/** Even-odd rule; a point exactly on an edge counts as inside. */
export const insidePolygon = (p: Vec2, poly: readonly Vec2[]): boolean => {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i] as Vec2;
    const b = poly[j] as Vec2;
    if (a[1] > p[1] !== b[1] > p[1]) {
      const x = a[0] + ((p[1] - a[1]) * (b[0] - a[0])) / (b[1] - a[1]);
      if (p[0] < x) inside = !inside;
    }
  }
  return inside;
};

const segments = (pts: readonly Vec2[], closed: boolean): Primitive[] => {
  const out: Primitive[] = [];
  const n = pts.length;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = pts[i] as Vec2;
    const b = pts[(i + 1) % n] as Vec2;
    if (a[0] !== b[0] || a[1] !== b[1]) out.push({ kind: "segment", a, b });
  }
  return out;
};

const crosses = (prims: readonly Primitive[], edges: readonly Primitive[]): boolean =>
  prims.some((p) => edges.some((q) => intersect(p, q).length > 0));

/** The area a query can reach: what an index narrows candidates by. */
export const queryArea = (q: Query): BBox => ("box" in q ? q.box : bboxOfPoints(q.pts));

/** Does the query select this (pickable) entity? The one rule typed options and the mouse share. */
export const matchesQuery = (registry: EntityRegistry, e: Entity, q: Query): boolean => {
  switch (q.kind) {
    case "window":
      return bboxContainsBox(q.box, registry.bounds(e));
    case "crossing":
      return registry.intersectsBox(e, q.box);
    case "fence":
      return crosses(registry.primitives(e), segments(q.pts, false));
    default: {
      // No crossing of the boundary and one point inside: the (connected) piece is inside.
      const prims = registry.primitives(e);
      const cut = crosses(prims, segments(q.pts, true));
      const inside = !cut && prims.every((p) => insidePolygon(pointAt(p, 0.5), q.pts));
      return q.kind === "wpolygon" ? inside : cut || inside;
    }
  }
};

/** The ids a query selects, in draw order. */
export const runQuery = ({ doc, registry }: QueryContext, q: Query): string[] => {
  const out: string[] = [];
  const area = queryArea(q);
  for (const id of doc.entities.ids()) {
    const e = doc.entities.get(id) as Entity;
    if (!pickable(doc, e)) continue;
    const b = registry.bounds(e);
    if (b.maxX < area.minX || b.minX > area.maxX || b.maxY < area.minY || b.minY > area.maxY)
      continue;
    if (matchesQuery(registry, e, q)) out.push(id);
  }
  return out;
};

/** `L`: the most recently drawn object you can see (last in draw order). */
export const lastObject = ({ doc }: QueryContext): string | null => {
  const ids = doc.entities.ids();
  for (let i = ids.length - 1; i >= 0; i--) {
    const e = doc.entities.get(ids[i] as string);
    if (e && pickable(doc, e)) return e.id;
  }
  return null;
};
