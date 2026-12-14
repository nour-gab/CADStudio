import { currentLayerId, type Drawing, type Entity, layerByName } from "@cadweb/doc-model";
import type { Vec2 } from "@cadweb/geometry";
import { z } from "zod";
import { type CheckResult, type Shape, ShapeSchema } from "./task";

/** A checker looks only at the final drawing, so any correct way of drawing passes. Pure. */
export type Checker = (doc: Drawing, params: unknown, tolerance: number) => CheckResult;

const near = (p: Vec2, q: Vec2, tol: number) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= tol;
type Path = {
  readonly pts: readonly Vec2[];
  readonly bulges?: readonly number[];
  readonly widths?: readonly (readonly [number, number])[];
};

/**
 * Polylines: an open one may be drawn in either direction, a closed one from any vertex too.
 * Walking a piece backwards flips its bulge and swaps its start and end widths.
 */
const samePath = (e: Path, s: Path, closed: boolean, tol: number) => {
  const n = e.pts.length;
  if (n !== s.pts.length) return false;
  const pieces = closed ? n : n - 1;
  const eb = (i: number) => e.bulges?.[i] ?? 0;
  const ew = (i: number): readonly [number, number] => e.widths?.[i] ?? [0, 0];
  const sw = (k: number): readonly [number, number] => s.widths?.[k] ?? [0, 0];
  const tries = (start: number, dir: 1 | -1) => {
    const at = (k: number) => (((start + dir * k) % n) + n) % n;
    for (let k = 0; k < n; k++)
      if (!near(e.pts[at(k)] as Vec2, s.pts[k] as Vec2, tol)) return false;
    for (let k = 0; k < pieces; k++) {
      // the entity's piece between at(k) and at(k + 1), as seen walking this way
      const i = dir === 1 ? at(k) : at(k + 1);
      const b = dir * eb(i);
      const [w0, w1] = dir === 1 ? ew(i) : [ew(i)[1], ew(i)[0]];
      const [x0, x1] = sw(k);
      if (Math.abs(b - (s.bulges?.[k] ?? 0)) > tol) return false;
      if (Math.abs(w0 - x0) > tol || Math.abs(w1 - x1) > tol) return false;
    }
    return true;
  };
  const starts = closed ? [...Array(n).keys()] : [0, n - 1];
  return starts.some((k) => tries(k, 1) || tries(k, -1));
};

const matches = (e: Entity, s: Shape, tol: number): boolean => {
  if (e.type === "line" && s.type === "line")
    return (
      (near(e.a, s.a, tol) && near(e.b, s.b, tol)) || (near(e.a, s.b, tol) && near(e.b, s.a, tol))
    );
  if (e.type === "circle" && s.type === "circle")
    return near(e.c, s.c, tol) && Math.abs(e.r - s.r) <= tol;
  if (e.type === "arc" && s.type === "arc") {
    const at = (a: number): Vec2 => [e.c[0] + e.r * Math.cos(a), e.c[1] + e.r * Math.sin(a)];
    return (
      near(e.c, s.c, tol) &&
      Math.abs(e.r - s.r) <= tol &&
      near(at(e.start), s.from, tol) &&
      near(at(e.end), s.to, tol)
    );
  }
  if (e.type === "point" && s.type === "point") return near(e.p, s.p, tol);
  if ((e.type === "xline" && s.type === "xline") || (e.type === "ray" && s.type === "ray")) {
    const l = Math.hypot(s.dir[0], s.dir[1]);
    const u: Vec2 = [s.dir[0] / l, s.dir[1] / l];
    const across = (v: Vec2) => Math.abs(v[0] * e.dir[1] - v[1] * e.dir[0]); // |v × e.dir|
    if (across(u) > tol) return false; // not parallel
    if (e.type === "ray") return near(e.base, s.base, tol) && u[0] * e.dir[0] + u[1] * e.dir[1] > 0;
    return across([s.base[0] - e.base[0], s.base[1] - e.base[1]]) <= tol; // s.base on the line
  }
  if (e.type === "polyline" && s.type === "polyline")
    return e.closed === s.closed && samePath(e, s, s.closed, tol);
  if (e.type === "ellipse" && s.type === "ellipse") {
    const minor: Vec2 = [-e.major[1] * e.ratio, e.major[0] * e.ratio];
    const at = (t: number): Vec2 => [
      e.c[0] + e.major[0] * Math.cos(t) + minor[0] * Math.sin(t),
      e.c[1] + e.major[1] * Math.cos(t) + minor[1] * Math.sin(t),
    ];
    const neg: Vec2 = [-s.major[0], -s.major[1]];
    const axis = near(e.major, s.major, tol) || (!s.from && near(e.major, neg, tol));
    const whole = Math.abs(Math.abs(e.end - e.start) - 2 * Math.PI) < 1e-9 || e.end === e.start;
    const ends =
      s.from && s.to ? near(at(e.start), s.from, tol) && near(at(e.end), s.to, tol) : whole;
    return near(e.c, s.c, tol) && Math.abs(e.ratio - s.ratio) <= tol && axis && ends;
  }
  return false;
};

const describe = (s: Shape) =>
  s.type === "line"
    ? `line ${s.a} to ${s.b}`
    : s.type === "circle"
      ? `circle at ${s.c} r=${s.r}`
      : s.type === "arc"
        ? `arc at ${s.c} r=${s.r} from ${s.from} to ${s.to}`
        : s.type === "ellipse"
          ? `ellipse at ${s.c} major ${s.major} ratio ${s.ratio}`
          : s.type === "point"
            ? `point at ${s.p}`
            : s.type === "xline" || s.type === "ray"
              ? `${s.type} through ${s.base} along ${s.dir}`
              : `${s.closed ? "closed" : "open"} polyline ${s.pts.join(" ")}`;

/**
 * `shapes`: the drawing holds exactly these shapes, within the tolerance, nothing more. Score: the
 * share matched, so a nearly correct drawing scores high but does not pass.
 * shortcut: greedy matching and no equivalences (four lines are not a rectangle polyline); enough
 * for one-command tasks, upgrade to an assignment and a geometric normal form with Step 25's tasks.
 */
const shapes: Checker = (doc, params, tol) => {
  const expected = z.strictObject({ shapes: z.array(ShapeSchema) }).parse(params).shapes;
  const left = doc.entities.values();
  const reasons: string[] = [];
  let matched = 0;
  for (const s of expected) {
    const i = left.findIndex((e) => matches(e, s, tol));
    if (i < 0) reasons.push(`missing: ${describe(s)}`);
    else {
      left.splice(i, 1);
      matched++;
    }
  }
  for (const e of left) reasons.push(`unexpected: ${e.type} ${e.id}`);
  const total = Math.max(expected.length, matched + left.length, 1);
  return { pass: reasons.length === 0, score: matched / total, reasons };
};

/** A colour as tasks write it: ACI number, `#rrggbb`, or ByLayer/ByBlock for entities. */
const ColorParam = z.union([z.number().int(), z.string()]);
const colorMatches = (c: Entity["color"], want: number | string): boolean => {
  if (typeof want === "number") return c?.kind === "aci" && c.index === want;
  const w = want.toLowerCase();
  if (w === "bylayer") return c === undefined;
  if (w === "byblock") return c?.kind === "byblock";
  return (
    c?.kind === "rgb" &&
    `#${[c.r, c.g, c.b].map((v) => v.toString(16).padStart(2, "0")).join("")}` === w
  );
};

const LayerParam = z.strictObject({
  name: z.string(),
  color: ColorParam.optional(),
  linetype: z.string().optional(),
  lineweight: z.number().optional(),
  visible: z.boolean().optional(),
  frozen: z.boolean().optional(),
  locked: z.boolean().optional(),
  plot: z.boolean().optional(),
});
const PropsParams = z.strictObject({
  layers: z.array(LayerParam).optional(),
  current: z.string().optional(),
  linetypes: z.array(z.string()).optional(),
  /** System variables that travel with the drawing (PDMODE, PDSIZE, LTSCALE...). */
  vars: z.record(z.string(), z.union([z.number(), z.string()])).optional(),
  entities: z
    .array(
      z.strictObject({
        shape: ShapeSchema,
        layer: z.string().optional(),
        color: ColorParam.optional(),
        /** "BYLAYER" = no own linetype. */
        linetype: z.string().optional(),
        ltscale: z.number().optional(),
        lineweight: z.union([z.number(), z.literal("bylayer")]).optional(),
      }),
    )
    .optional(),
});

/**
 * `props`: layer settings, the current layer, loaded linetypes, and entities' general properties
 * (layer, colour, linetype, lineweight), and drawing variables. Each expectation is one point; the score is the share met.
 * Unlike `shapes` it does not mind extra entities: these tasks are about properties, not drawing.
 */
const props: Checker = (doc, params, tol) => {
  const p = PropsParams.parse(params);
  const reasons: string[] = [];
  let met = 0;
  let total = 0;
  const expect = (ok: boolean, why: string) => {
    total++;
    if (ok) met++;
    else reasons.push(why);
  };
  for (const want of p.layers ?? []) {
    const l = layerByName(doc, want.name);
    expect(!!l, `missing layer ${want.name}`);
    if (!l) continue;
    if (want.color !== undefined)
      expect(colorMatches(l.color, want.color), `layer ${want.name}: colour`);
    for (const k of ["linetype", "lineweight", "visible", "frozen", "locked", "plot"] as const) {
      const v = want[k];
      if (v === undefined) continue;
      const got = k === "linetype" ? l.linetype.toUpperCase() : l[k];
      expect(
        got === (typeof v === "string" ? v.toUpperCase() : v),
        `layer ${want.name}: ${k} is ${got}, expected ${v}`,
      );
    }
  }
  if (p.current !== undefined) {
    const cur = doc.layers[currentLayerId(doc)]?.name ?? "";
    expect(
      cur.toLowerCase() === p.current.toLowerCase(),
      `current layer is ${cur}, expected ${p.current}`,
    );
  }
  for (const [name, want] of Object.entries(p.vars ?? {})) {
    const got = doc.vars[name.toUpperCase()];
    expect(
      typeof want === "number" && typeof got === "number"
        ? Math.abs(got - want) <= tol
        : got === want,
      `${name.toUpperCase()} is ${got ?? "unset"}, expected ${want}`,
    );
  }
  for (const name of p.linetypes ?? [])
    expect(!!doc.linetypes[name.toUpperCase()], `linetype ${name} not loaded`);
  for (const want of p.entities ?? []) {
    const e = doc.entities.values().find((x) => matches(x, want.shape, tol));
    expect(!!e, `missing: ${describe(want.shape)}`);
    if (!e) continue;
    const label = describe(want.shape);
    if (want.layer !== undefined)
      expect(
        doc.layers[e.layerId]?.name.toLowerCase() === want.layer.toLowerCase(),
        `${label}: on layer ${doc.layers[e.layerId]?.name}, expected ${want.layer}`,
      );
    if (want.color !== undefined) expect(colorMatches(e.color, want.color), `${label}: colour`);
    if (want.linetype !== undefined)
      expect(
        (e.linetype ?? "BYLAYER").toUpperCase() === want.linetype.toUpperCase(),
        `${label}: linetype ${e.linetype ?? "BYLAYER"}, expected ${want.linetype}`,
      );
    if (want.ltscale !== undefined)
      expect(Math.abs((e.ltscale ?? 1) - want.ltscale) <= tol, `${label}: ltscale`);
    if (want.lineweight !== undefined)
      expect(
        (e.lineweight ?? "bylayer") === want.lineweight,
        `${label}: lineweight ${e.lineweight ?? "bylayer"}, expected ${want.lineweight}`,
      );
  }
  return { pass: reasons.length === 0, score: total ? met / total : 1, reasons };
};

export const CHECKERS: Readonly<Record<string, Checker>> = { shapes, props };
