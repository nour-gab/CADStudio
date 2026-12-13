import {
  curveLength,
  fromBulge,
  normAngle,
  type Primitive,
  sub,
  TAU,
  type Vec2,
} from "@cadweb/geometry";
import type { PropertyField } from "../registry";
import type { Arc, Circle, Ellipse, Line, Polyline } from "../schema";

/*
 * Geometry fields per entity type (registry v2, Step 22): what the Properties palette lists and
 * the agent's "inspect entity" observation reports. Angles are radians here; the UI shows degrees.
 */
const f = (
  key: string,
  label: string,
  kind: PropertyField["kind"],
  value: number | boolean,
  readonly = false,
): PropertyField => ({
  key,
  label,
  kind,
  value,
  ...(readonly && { readonly: true }),
});
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const positive = (v: unknown): v is number => finite(v) && v > 0;

export const lineFields = (e: Line): PropertyField[] => {
  const d = sub(e.b, e.a);
  return [
    f("startX", "Start X", "coord", e.a[0]),
    f("startY", "Start Y", "coord", e.a[1]),
    f("endX", "End X", "coord", e.b[0]),
    f("endY", "End Y", "coord", e.b[1]),
    f("length", "Length", "length", Math.hypot(d[0], d[1]), true),
    f("angle", "Angle", "angle", (Math.atan2(d[1], d[0]) + TAU) % TAU, true),
  ];
};
export const setLine = (e: Line, key: string, v: number | boolean): Partial<Line> | null => {
  if (!finite(v)) return null;
  if (key === "startX") return { a: [v, e.a[1]] };
  if (key === "startY") return { a: [e.a[0], v] };
  if (key === "endX") return { b: [v, e.b[1]] };
  if (key === "endY") return { b: [e.b[0], v] };
  return null;
};

const centre = (c: Vec2): PropertyField[] => [
  f("centerX", "Center X", "coord", c[0]),
  f("centerY", "Center Y", "coord", c[1]),
];
const setCentre = (c: Vec2, key: string, v: number): { c: Vec2 } | null =>
  key === "centerX" ? { c: [v, c[1]] } : key === "centerY" ? { c: [c[0], v] } : null;

export const circleFields = (e: Circle): PropertyField[] => [
  ...centre(e.c),
  f("radius", "Radius", "length", e.r),
  f("diameter", "Diameter", "length", 2 * e.r),
  f("circumference", "Circumference", "length", TAU * e.r, true),
  f("area", "Area", "area", Math.PI * e.r * e.r, true),
];
export const setCircle = (e: Circle, key: string, v: number | boolean): Partial<Circle> | null => {
  if (!finite(v)) return null;
  if (key === "radius") return positive(v) ? { r: v } : null;
  if (key === "diameter") return positive(v) ? { r: v / 2 } : null;
  return setCentre(e.c, key, v);
};

export const arcFields = (e: Arc): PropertyField[] => {
  const sweep = normAngle(e.end - e.start) || TAU; // as arc.ts ccwSweep (importing it would cycle)
  return [
    ...centre(e.c),
    f("radius", "Radius", "length", e.r),
    f("startAngle", "Start angle", "angle", e.start),
    f("endAngle", "End angle", "angle", e.end),
    f("totalAngle", "Total angle", "angle", sweep, true),
    f("arcLength", "Arc length", "length", e.r * sweep, true),
  ];
};
export const setArc = (e: Arc, key: string, v: number | boolean): Partial<Arc> | null => {
  if (!finite(v)) return null;
  if (key === "radius") return positive(v) ? { r: v } : null;
  if (key === "startAngle") return { start: v };
  if (key === "endAngle") return { end: v };
  return setCentre(e.c, key, v);
};

export const ellipseFields = (e: Ellipse): PropertyField[] => {
  const major = Math.hypot(e.major[0], e.major[1]);
  return [
    ...centre(e.c),
    f("majorRadius", "Major radius", "length", major),
    f("minorRadius", "Minor radius", "length", major * e.ratio, true),
    f("ratio", "Radius ratio", "number", e.ratio),
    f("startAngle", "Start angle", "angle", e.start),
    f("endAngle", "End angle", "angle", e.end),
  ];
};
export const setEllipse = (
  e: Ellipse,
  key: string,
  v: number | boolean,
): Partial<Ellipse> | null => {
  if (!finite(v)) return null;
  if (key === "majorRadius") {
    if (!positive(v)) return null;
    const k = v / Math.hypot(e.major[0], e.major[1]);
    return { major: [e.major[0] * k, e.major[1] * k] };
  }
  if (key === "ratio") return positive(v) && v <= 1 ? { ratio: v } : null;
  if (key === "startAngle") return { start: v };
  if (key === "endAngle") return { end: v };
  return setCentre(e.c, key, v);
};

const pieces = (e: Polyline): Primitive[] => {
  const n = e.pts.length;
  const out: Primitive[] = [];
  for (let i = 0; i < (e.closed ? n : n - 1); i++)
    out.push(fromBulge(e.pts[i] as Vec2, e.pts[(i + 1) % n] as Vec2, e.bulges?.[i] ?? 0));
  return out;
};
/** Shoelace over the vertices, plus each bulge's circular segment (signed by its sweep). */
const area = (e: Polyline): number => {
  let a = 0;
  const n = e.pts.length;
  for (let i = 0; i < n; i++) {
    const p = e.pts[i] as Vec2;
    const q = e.pts[(i + 1) % n] as Vec2;
    a += p[0] * q[1] - q[0] * p[1];
  }
  a /= 2;
  for (const q of pieces(e))
    if (q.kind === "arc")
      a +=
        (Math.sign(q.sweep) * (q.r * q.r * (Math.abs(q.sweep) - Math.sin(Math.abs(q.sweep))))) / 2;
  return Math.abs(a);
};
export const polylineFields = (e: Polyline): PropertyField[] => [
  f("closed", "Closed", "bool", e.closed),
  f("vertices", "Vertices", "count", e.pts.length, true),
  f(
    "length",
    "Length",
    "length",
    pieces(e).reduce((s, q) => s + curveLength(q), 0),
    true,
  ),
  ...(e.closed ? [f("area", "Area", "area", area(e), true)] : []),
];
export const setPolyline = (
  _e: Polyline,
  key: string,
  v: number | boolean,
): Partial<Polyline> | null => (key === "closed" && typeof v === "boolean" ? { closed: v } : null);
