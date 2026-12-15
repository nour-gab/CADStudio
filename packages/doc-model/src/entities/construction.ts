import {
  add,
  applyLinear,
  bboxOf,
  distance,
  distanceTo,
  normalize,
  type Primitive,
  TAU,
} from "@cadweb/geometry";
import type { EntityKind, PropertyField } from "../registry";
import type { Point, Ray, Xline } from "../schema";
import { stretchAt } from "./grips";

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const coord = (key: string, label: string, value: number): PropertyField => ({
  key,
  label,
  kind: "coord",
  value,
});

export const pointKind: EntityKind<Point> = {
  type: "point",
  bounds: (e) => ({ minX: e.p[0], minY: e.p[1], maxX: e.p[0], maxY: e.p[1] }),
  distance: (e, p) => distance(e.p, p),
  intersectsBox: () => true, // the registry's exact bounds check already holds the point
  transform: (e, t) => ({ p: t.point(e.p) }),
  snapPoints: (e) => [{ point: e.p, kind: "node" }],
  // No curve: a point cuts, trims and offsets nothing. Its glyph is drawn by the scene (PDMODE).
  primitives: () => [],
  grips: (e) => [e.p],
  stretchGrip: (_e, i, to) => (i === 0 ? { p: to } : null),
  stretch: stretchAt("p"),
  properties: (e) => [
    coord("positionX", "Position X", e.p[0]),
    coord("positionY", "Position Y", e.p[1]),
  ],
  setProperty: (e, key, v) =>
    !finite(v)
      ? null
      : key === "positionX"
        ? { p: [v, e.p[1]] }
        : key === "positionY"
          ? { p: [e.p[0], v] }
          : null,
};

/** XLINE and RAY share everything but whether t < 0 is part of them. */
const infiniteKind = <T extends Xline | Ray>(type: T["type"]): EntityKind<T> => {
  const ray = type === "ray";
  const patch = (x: object) => x as Partial<T>;
  const prim = (e: T): Extract<Primitive, { kind: "infinite" }> => ({
    kind: "infinite",
    a: e.base,
    b: add(e.base, e.dir),
    ray,
  });
  return {
    type,
    bounds: (e) => bboxOf(prim(e)),
    distance: (e, p) => distanceTo(prim(e), p),
    // Liang–Barsky: clip the parameter range to each slab; unbounded box sides work as is
    intersectsBox: (e, box) => {
      let lo = ray ? 0 : -Infinity;
      let hi = Infinity;
      const slab = (o: number, d: number, min: number, max: number) => {
        if (d === 0) {
          if (o < min || o > max) hi = -Infinity;
          return;
        }
        const [t0, t1] = [(min - o) / d, (max - o) / d];
        lo = Math.max(lo, Math.min(t0, t1));
        hi = Math.min(hi, Math.max(t0, t1));
      };
      slab(e.base[0], e.dir[0], box.minX, box.maxX);
      slab(e.base[1], e.dir[1], box.minY, box.maxY);
      return lo <= hi;
    },
    // the direction goes through the linear part only: a huge move must not cancel it out
    transform: (e, t) => patch({ base: t.point(e.base), dir: normalize(applyLinear(t, e.dir)) }),
    // The reference snaps an xline's root as a midpoint and a ray's start as an endpoint.
    snapPoints: (e) => [{ point: e.base, kind: ray ? "endpoint" : "midpoint" }],
    primitives: (e) => [prim(e)],
    // shortcut: only the root grip (the reference adds two direction grips), until asked for
    grips: (e) => [e.base],
    stretchGrip: (_e, i, to) => (i === 0 ? patch({ base: to }) : null),
    stretch: (e, inside, move) => {
      const s = stretchAt("base")(e, inside, move);
      return s && patch(s);
    },
    properties: (e) => [
      coord("baseX", "Base point X", e.base[0]),
      coord("baseY", "Base point Y", e.base[1]),
      {
        key: "angle",
        label: "Angle",
        kind: "angle",
        value: (Math.atan2(e.dir[1], e.dir[0]) + TAU) % TAU,
      },
    ],
    setProperty: (e, key, v) => {
      if (!finite(v)) return null;
      if (key === "baseX") return patch({ base: [v, e.base[1]] });
      if (key === "baseY") return patch({ base: [e.base[0], v] });
      if (key === "angle") return patch({ dir: [Math.cos(v), Math.sin(v)] });
      return null;
    },
  };
};

export const xlineKind = infiniteKind<Xline>("xline");
export const rayKind = infiniteKind<Ray>("ray");
