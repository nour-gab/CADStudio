import { createEllipse, createPolyline, createRectangle } from "@cadweb/engine";
import { distance, type Vec2 } from "@cadweb/geometry";
import { commandOrNull } from "../dry-run";
import { kw } from "../prompt";
import type { CommandDef, Reply, ScriptContext, Step } from "../runtime";
import { accepted, ask, commit, say } from "../script";

type Pl = {
  pts: Vec2[];
  bulges: number[];
  closed: boolean;
  widths?: [number, number][];
};
const polyCmd = (ctx: ScriptContext, p: Pl | null) =>
  p &&
  commandOrNull(createPolyline, {
    ...p,
    ...(p.widths && { widths: p.widths }),
    layerId: ctx.layerId(),
  });

// ---------- RECTANG ----------

export type RectOptions = {
  readonly chamfer: readonly [number, number];
  readonly fillet: number;
  readonly width: number;
  /** Radians, counter-clockwise. */
  readonly rotation: number;
};
export const PLAIN_RECT: RectOptions = { chamfer: [0, 0], fillet: 0, width: 0, rotation: 0 };

/**
 * The rectangle from corner `a`, `dx` along the rotated x axis and `dy` along its y axis, with
 * chamfered or filleted corners and a width. Corners too small for the fillet or chamfer are left
 * square, as in the reference. Null for a flat rectangle.
 */
export const rectangle = (a: Vec2, dx: number, dy: number, o: RectOptions): Pl | null => {
  if (dx === 0 || dy === 0) return null;
  const u: Vec2 = [Math.cos(o.rotation), Math.sin(o.rotation)];
  const v: Vec2 = [-u[1], u[0]];
  const at = (x: number, y: number): Vec2 =>
    o.rotation === 0
      ? [a[0] + x, a[1] + y]
      : [a[0] + x * u[0] + y * v[0], a[1] + x * u[1] + y * v[1]];
  const corners: [number, number][] = [
    [0, 0],
    [dx, 0],
    [dx, dy],
    [0, dy],
  ];
  const [c1, c2] = o.fillet > 0 ? [o.fillet, o.fillet] : o.chamfer;
  const room = Math.min(Math.abs(dx), Math.abs(dy));
  const cut = c1 > 0 && c2 > 0 && Math.max(c1, c2) <= room / (o.fillet > 0 ? 2 : 1) + 1e-12;
  const pts: Vec2[] = [];
  const bulges: number[] = [];
  // turning left at every corner when dx·dy > 0 (counter-clockwise), right otherwise
  const turn = Math.sign(dx * dy) * Math.tan(Math.PI / 8);
  corners.forEach(([x, y], i) => {
    if (!cut) {
      pts.push(at(x, y));
      bulges.push(0);
      return;
    }
    const [px, py] = corners[(i + 3) % 4] as [number, number];
    const [nx, ny] = corners[(i + 1) % 4] as [number, number];
    const back = (d: number): [number, number] => {
      const len = Math.hypot(px - x, py - y);
      return [x + ((px - x) / len) * d, y + ((py - y) / len) * d];
    };
    const ahead = (d: number): [number, number] => {
      const len = Math.hypot(nx - x, ny - y);
      return [x + ((nx - x) / len) * d, y + ((ny - y) / len) * d];
    };
    pts.push(at(...back(c1)), at(...ahead(c2)));
    bulges.push(o.fillet > 0 ? turn : 0, 0);
  });
  return {
    pts,
    bulges,
    closed: true,
    ...(o.width > 0 && { widths: pts.map((): [number, number] => [o.width, o.width]) }),
  };
};

/**
 * RECTANG: two corners, with `Chamfer`, `Fillet`, `Width` (`Elevation` and `Thickness` are
 * accepted and ignored: 2D only); the other corner may be given as `Area`, `Dimensions` or after a
 * `Rotation`. A plain rectangle is still `rectangle.create` (exact corners, ADR 0012).
 * shortcut: the options last for this rectangle only; the reference remembers them for the session.
 */
export const RECTANG: CommandDef = {
  name: "RECTANG",
  aliases: ["REC", "RECTANGLE"],
  summary:
    "Draw a rectangle from two opposite corners, optionally chamfered, filleted, wide, rotated, or from its area or dimensions.",
  ribbon: { panel: "Draw", label: "Rectangle" },
  *script(ctx) {
    let o: RectOptions = PLAIN_RECT;
    const plain = () =>
      o === PLAIN_RECT ||
      (o.fillet === 0 && o.chamfer[0] === 0 && o.width === 0 && o.rotation === 0);
    const make = (a: Vec2, dx: number, dy: number) =>
      plain()
        ? commandOrNull(createRectangle, {
            a,
            b: [a[0] + dx, a[1] + dy],
            layerId: ctx.layerId(),
          })
        : polyCmd(ctx, rectangle(a, dx, dy, o));
    /** The other corner in the rectangle's own axes. */
    const local = (a: Vec2, b: Vec2): [number, number] => {
      if (o.rotation === 0) return [b[0] - a[0], b[1] - a[1]];
      const [c, s] = [Math.cos(o.rotation), Math.sin(o.rotation)];
      const d: Vec2 = [b[0] - a[0], b[1] - a[1]];
      return [d[0] * c + d[1] * s, -d[0] * s + d[1] * c];
    };
    const dist = function* (
      prompt: string,
      def: number,
      base: Vec2,
    ): Generator<Step, number | null, Reply> {
      const r = yield* ask({ kind: "distance", prompt, base, default: def });
      return r.kind === "number" && r.n >= 0 ? r.n : null;
    };

    let a: Vec2 | null = null;
    while (!a) {
      const q = yield* ask({
        kind: "point",
        prompt: "Specify first corner point",
        keywords: [kw("Chamfer"), kw("Elevation"), kw("Fillet"), kw("Thickness"), kw("Width")],
      });
      if (q.kind === "point") a = q.p;
      if (q.kind !== "keyword") continue;
      const here = ctx.vars.get("LASTPOINT") as Vec2;
      if (q.name === "Chamfer") {
        const c1 = yield* dist("Specify first chamfer distance for rectangles", o.chamfer[0], here);
        if (c1 === null) continue;
        const c2 = yield* dist("Specify second chamfer distance for rectangles", c1, here);
        if (c2 !== null) o = { ...o, chamfer: [c1, c2], fillet: 0 };
      } else if (q.name === "Fillet") {
        const f = yield* dist("Specify fillet radius for rectangles", o.fillet, here);
        if (f !== null) o = { ...o, fillet: f, chamfer: [0, 0] };
      } else if (q.name === "Width") {
        const w = yield* dist("Specify line width for rectangles", o.width, here);
        if (w !== null) o = { ...o, width: w };
      } else {
        const which = q.name === "Elevation" ? "the elevation" : "thickness";
        yield* dist(`Specify ${which} for rectangles`, 0, here); // 2D: accepted, ignored
      }
    }
    const first = a;
    let dims: [number, number] | null = null;
    /** The rectangle to this other corner; with Dimensions the point only picks the quadrant. */
    const toPoint = (p: Vec2) => {
      const [dx, dy] = local(first, p);
      if (dims) return make(first, Math.sign(dx || 1) * dims[0], Math.sign(dy || 1) * dims[1]);
      // plain: the click itself is the corner, unchanged (ADR 0012)
      if (plain())
        return commandOrNull(createRectangle, { a: first, b: p, layerId: ctx.layerId() });
      return make(first, dx, dy);
    };
    for (;;) {
      const b = yield* ask({
        kind: "point",
        prompt: "Specify other corner point",
        keywords: [kw("Area"), kw("Dimensions"), kw("Rotation")],
        base: first,
        preview: (p) => toPoint(p),
      });
      if (b.kind === "point") {
        const cmd = accepted(ctx, toPoint(b.p));
        if (cmd && (yield* commit(cmd))) return;
        continue; // a flat rectangle is ignored
      }
      if (b.kind !== "keyword") continue;
      if (b.name === "Rotation") {
        const r = yield* ask({
          kind: "angle",
          prompt: "Specify rotation angle",
          keywords: [kw("Pick points")],
          base: first,
        });
        if (r.kind === "number") o = { ...o, rotation: r.n };
        else if (r.kind === "keyword") {
          const p1 = yield* ask({ kind: "point", prompt: "Specify first point" });
          if (p1.kind !== "point") continue;
          const p2 = yield* ask({ kind: "point", prompt: "Specify second point", base: p1.p });
          if (p2.kind === "point")
            o = { ...o, rotation: Math.atan2(p2.p[1] - p1.p[1], p2.p[0] - p1.p[0]) };
        }
      } else if (b.name === "Dimensions") {
        const l: number | null = yield* dist(
          "Specify length for rectangles",
          dims?.[0] ?? 10,
          first,
        );
        const w: number | null =
          l === null ? null : yield* dist("Specify width for rectangles", dims?.[1] ?? 10, first);
        if (l !== null && w !== null && l > 0 && w > 0) dims = [l, w];
      } else {
        const area = yield* dist("Enter area of rectangle in current units", 100, first);
        if (area === null || area <= 0) continue;
        const by = yield* ask({
          kind: "keyword",
          prompt: "Calculate rectangle dimensions based on",
          keywords: [kw("Length"), kw("Width")],
          default: "Length",
        });
        if (by.kind !== "keyword") continue;
        const side = yield* dist(
          `Enter rectangle ${by.name === "Length" ? "length" : "width"}`,
          10,
          first,
        );
        if (side === null || side <= 0) continue;
        const [dx, dy] = by.name === "Length" ? [side, area / side] : [area / side, side];
        const cmd = accepted(ctx, make(first, dx, dy));
        if (cmd && (yield* commit(cmd))) return;
      }
    }
  },
};

// ---------- POLYGON ----------

/**
 * A regular polygon's vertices, counter-clockwise. `vertexAt`: the angle of the first vertex.
 * Exact vertex angles where they are axis-aligned would need a table; the drift is below 1e-15.
 */
export const polygonPoints = (c: Vec2, rho: number, n: number, vertexAt: number): Vec2[] =>
  Array.from({ length: n }, (_, k): Vec2 => {
    const t = vertexAt + (2 * Math.PI * k) / n;
    return [c[0] + rho * Math.cos(t), c[1] + rho * Math.sin(t)];
  });

/** From an edge: counter-clockwise from e1 to e2, the polygon on the left of the edge. */
export const polygonFromEdge = (e1: Vec2, e2: Vec2, n: number): Vec2[] => {
  const len = distance(e1, e2);
  const pts: Vec2[] = [e1];
  let ang = Math.atan2(e2[1] - e1[1], e2[0] - e1[0]);
  let p: Vec2 = e2;
  for (let k = 1; k < n; k++) {
    pts.push(p);
    ang += (2 * Math.PI) / n;
    p = [p[0] + len * Math.cos(ang), p[1] + len * Math.sin(ang)];
  }
  return pts;
};

/**
 * POLYGON: sides (POLYSIDES), then a centre and Inscribed/Circumscribed with a radius, or `Edge`.
 * A radius given by a point also sets the rotation (a vertex, or an edge's midpoint, there); a
 * typed radius puts the bottom edge horizontal, as in the reference.
 */
export const POLYGON: CommandDef = {
  name: "POLYGON",
  aliases: ["POL"],
  summary:
    "Draw a regular polygon (a closed polyline) inscribed in or circumscribed about a circle, or from one edge.",
  ribbon: { panel: "Draw", label: "Polygon" },
  *script(ctx) {
    const closed = (pts: Vec2[]) => polyCmd(ctx, { pts, closed: true, bulges: pts.map(() => 0) });
    let n = 0;
    while (!n) {
      const s = yield* ask({
        kind: "text",
        prompt: "Enter number of sides",
        default: String(ctx.vars.num("POLYSIDES")),
      });
      const k = s.kind === "text" ? Number(s.text) : Number.NaN;
      if (Number.isInteger(k) && k >= 3 && k <= 1024) n = k;
      else yield* say("Requires an integer between 3 and 1024.");
    }
    ctx.vars.set("POLYSIDES", n);
    const c = yield* ask({
      kind: "point",
      prompt: "Specify center of polygon",
      keywords: [kw("Edge")],
    });
    if (c.kind === "keyword") {
      const e1 = yield* ask({ kind: "point", prompt: "Specify first endpoint of edge" });
      if (e1.kind !== "point") return;
      for (;;) {
        const e2 = yield* ask({
          kind: "point",
          prompt: "Specify second endpoint of edge",
          base: e1.p,
          preview: (p) => (distance(e1.p, p) > 0 ? closed(polygonFromEdge(e1.p, p, n)) : null),
        });
        if (e2.kind !== "point" || distance(e1.p, e2.p) === 0) continue;
        const cmd = accepted(ctx, closed(polygonFromEdge(e1.p, e2.p, n)));
        if (cmd && (yield* commit(cmd))) return;
      }
    }
    if (c.kind !== "point") return;
    const how = yield* ask({
      kind: "keyword",
      prompt: "Enter an option",
      keywords: [kw("Inscribed in circle"), kw("Circumscribed about circle")],
      default: "I",
    });
    if (how.kind !== "keyword") return;
    const inscribed = how.name.startsWith("I"); // Enter answers the default's letter
    const shape = (r: number, at?: Vec2) => {
      const rho = inscribed ? r : r / Math.cos(Math.PI / n);
      const towards = at ? Math.atan2(at[1] - c.p[1], at[0] - c.p[0]) : null;
      const first =
        towards === null
          ? -Math.PI / 2 + Math.PI / n // bottom edge horizontal
          : inscribed
            ? towards
            : towards - Math.PI / n;
      return closed(polygonPoints(c.p, rho, n, first));
    };
    for (;;) {
      const r = yield* ask({
        kind: "distance",
        prompt: "Specify radius of circle",
        base: c.p,
        preview: (p) => (distance(c.p, p) > 0 ? shape(distance(c.p, p), p) : null),
      });
      if (r.kind !== "number" || r.n <= 0) continue;
      const cmd = accepted(ctx, shape(r.n, r.at));
      if (cmd && (yield* commit(cmd))) return;
    }
  },
};

// ---------- ELLIPSE ----------

export type EllipseDef = { c: Vec2; major: Vec2; ratio: number };

/**
 * From the centre, one half axis `h` (from centre to its end) and the other half axis length: the
 * longer one is the major axis, whichever was given first. Null when degenerate.
 */
export const ellipseFrom = (c: Vec2, h: Vec2, other: number): EllipseDef | null => {
  const a = Math.hypot(h[0], h[1]);
  if (a === 0 || !(other > 0)) return null;
  if (other <= a) return { c, major: h, ratio: other / a };
  return { c, major: [(-h[1] * other) / a, (h[0] * other) / a], ratio: a / other };
};

/** A polar angle around the centre, from the major axis, as the eccentric angle the entity stores. */
export const eccentric = (ratio: number, polar: number): number =>
  Math.atan2(Math.sin(polar) / ratio, Math.cos(polar));

/**
 * ELLIPSE: axis endpoints then the other half axis (or `Rotation` around the first axis), or
 * `Center`; `Arc` then start and end angles (`Parameter` for eccentric angles, `Included angle`).
 * Angles are measured from the first axis, as in the reference.
 */
export const ELLIPSE: CommandDef = {
  name: "ELLIPSE",
  aliases: ["EL"],
  summary: "Draw an ellipse or elliptical arc from its axes or its centre.",
  ribbon: {
    panel: "Draw",
    label: "Ellipse",
    variants: [
      { label: "Center", answers: ["C"] },
      { label: "Axis, End", answers: [] },
      { label: "Elliptical Arc", answers: ["A"] },
    ],
  },
  *script(ctx) {
    const cmd = (e: EllipseDef | null, start = 0, end = 2 * Math.PI) =>
      e && commandOrNull(createEllipse, { ...e, start, end, layerId: ctx.layerId() });
    let arc = false;
    let first = yield* ask({
      kind: "point",
      prompt: "Specify axis endpoint of ellipse",
      keywords: [kw("Arc"), kw("Center")],
    });
    if (first.kind === "keyword" && first.name === "Arc") {
      arc = true;
      first = yield* ask({
        kind: "point",
        prompt: "Specify axis endpoint of elliptical arc",
        keywords: [kw("Center")],
      });
    }
    let c: Vec2;
    let h: Vec2;
    if (first.kind === "keyword") {
      const cc = yield* ask({
        kind: "point",
        prompt: arc ? "Specify center of elliptical arc" : "Specify center of ellipse",
      });
      if (cc.kind !== "point") return;
      const e = yield* ask({ kind: "point", prompt: "Specify endpoint of axis", base: cc.p });
      if (e.kind !== "point") return;
      c = cc.p;
      h = [e.p[0] - c[0], e.p[1] - c[1]];
    } else if (first.kind === "point") {
      const a1 = first.p;
      const a2 = yield* ask({ kind: "point", prompt: "Specify other endpoint of axis", base: a1 });
      if (a2.kind !== "point") return;
      c = [(a1[0] + a2.p[0]) / 2, (a1[1] + a2.p[1]) / 2];
      h = [(a2.p[0] - a1[0]) / 2, (a2.p[1] - a1[1]) / 2];
    } else return;
    if (h[0] === 0 && h[1] === 0) {
      yield* say("Invalid axis: its endpoints are the same point.");
      return;
    }
    let e: EllipseDef | null = null;
    while (!e) {
      const d = yield* ask({
        kind: "distance",
        prompt: "Specify distance to other axis",
        keywords: [kw("Rotation")],
        base: c,
        preview: (p) => cmd(ellipseFrom(c, h, distance(c, p))),
      });
      if (d.kind === "number") e = ellipseFrom(c, h, d.n);
      else if (d.kind === "keyword") {
        const r = yield* ask({
          kind: "angle",
          prompt: "Specify rotation around major axis",
          base: c,
        });
        // 0 to 89.4°, as in the reference: past that the ellipse is too flat
        if (r.kind === "number" && Math.abs(r.n) <= (89.4 * Math.PI) / 180)
          e = { c, major: h, ratio: Math.max(Math.cos(r.n), 1e-6) };
        else yield* say("Invalid rotation: from 0 to 89.4 degrees.");
      }
      if (!e && d.kind === "number") yield* say("Invalid distance to the other axis.");
    }
    if (!arc) {
      const made = accepted(ctx, cmd(e));
      if (made) yield* commit(made);
      return;
    }
    const ell = e;
    // angles from the first axis; the major axis is it, or it turned a quarter left
    const offset = ell.major === h ? 0 : -Math.PI / 2;
    const ecc = (polar: number) => eccentric(ell.ratio, polar + offset);
    const s = yield* ask({
      kind: "angle",
      prompt: "Specify start angle",
      keywords: [kw("Parameter")],
      base: c,
    });
    let start: number;
    if (s.kind === "number") start = ecc(s.n);
    else if (s.kind === "keyword") {
      const p = yield* ask({ kind: "angle", prompt: "Specify start parameter", base: c });
      if (p.kind !== "number") return;
      start = p.n;
    } else return;
    for (;;) {
      const t = yield* ask({
        kind: "angle",
        prompt: "Specify end angle",
        keywords: [kw("Parameter"), kw("Included angle")],
        base: c,
        preview: (p) => cmd(ell, start, ecc(Math.atan2(p[1] - c[1], p[0] - c[0]))),
      });
      let end: number | null = null;
      if (t.kind === "number") end = ecc(t.n);
      else if (t.kind === "keyword" && t.name === "Parameter") {
        const p = yield* ask({ kind: "angle", prompt: "Specify end parameter", base: c });
        end = p.kind === "number" ? p.n : null;
      } else if (t.kind === "keyword") {
        const g = yield* ask({ kind: "angle", prompt: "Specify included angle for arc", base: c });
        // an included angle is measured around the centre: from the start's polar angle
        end = g.kind === "number" && s.kind === "number" ? ecc(s.n + g.n) : null;
      }
      if (end === null) continue;
      const made = accepted(ctx, cmd(ell, start, end));
      if (made && (yield* commit(made))) return;
    }
  },
};

// ---------- DONUT ----------

/** A donut: a closed polyline of two half circles at the mid radius, as wide as the ring. */
export const donut = (c: Vec2, inside: number, outside: number): Pl | null => {
  if (!(outside > inside) || inside < 0) return null;
  const rm = (inside + outside) / 4;
  const w = (outside - inside) / 2;
  return {
    pts: [
      [c[0] - rm, c[1]],
      [c[0] + rm, c[1]],
    ],
    bulges: [1, 1],
    closed: true,
    widths: [
      [w, w],
      [w, w],
    ],
  };
};

/** DONUT: inside and outside diameters (DONUTID, DONUTOD), then centres until Enter. */
export const DONUT: CommandDef = {
  name: "DONUT",
  aliases: ["DO", "DOUGHNUT"],
  summary: "Draw filled rings or solid disks (wide closed polylines) at the points given.",
  ribbon: { panel: "Draw", label: "Donut" },
  *script(ctx) {
    const here = ctx.vars.get("LASTPOINT") as Vec2;
    const id = yield* ask({
      kind: "distance",
      prompt: "Specify inside diameter of donut",
      base: here,
      default: ctx.vars.num("DONUTID"),
    });
    if (id.kind !== "number" || id.n < 0) return;
    const od = yield* ask({
      kind: "distance",
      prompt: "Specify outside diameter of donut",
      base: here,
      default: Math.max(ctx.vars.num("DONUTOD"), id.n + 1e-9),
    });
    if (od.kind !== "number") return;
    if (!(od.n > id.n)) {
      yield* say("The outside diameter must be larger than the inside diameter.");
      return;
    }
    ctx.vars.set("DONUTID", id.n);
    ctx.vars.set("DONUTOD", od.n);
    for (;;) {
      const c = yield* ask({
        kind: "point",
        prompt: "Specify center of donut or", // the reference's "or <exit>", with no options
        allowNone: true,
        defaultText: "exit",
        preview: (p) => polyCmd(ctx, donut(p, id.n, od.n)),
      });
      if (c.kind === "none") return;
      if (c.kind !== "point") continue;
      const cmd = accepted(ctx, polyCmd(ctx, donut(c.p, id.n, od.n)));
      if (cmd) yield* commit(cmd);
    }
  },
};
