import type { Entity } from "@cadweb/doc-model";
import { deriveEntities, replaceEntities, updateEntities } from "@cadweb/engine";
import {
  bulgeOf,
  chamferSolve,
  distance,
  distanceTo,
  dot,
  filletSolve,
  intersect,
  lerp,
  normalize,
  type Primitive,
  pointAt,
  reverse,
  sizeOf,
  sub,
  TOL,
  type Vec2,
  withEnd,
  withStart,
} from "@cadweb/geometry";
import { commandOrNull } from "../dry-run";
import { editableIds } from "../editable";
import { polylineOf, type Shape, shapeOf } from "../modify/curves";
import { formatNumber, type Keyword, kw } from "../prompt";
import type { CommandDef, Reply, ScriptContext, Step } from "../runtime";
import { accepted, ask, commit, say } from "../script";

/*
 * Step 26 part 2: FILLET and CHAMFER, one script. Two picks name the corner (the picked parts
 * stay); the kernel solves it (filletSolve, chamferSolve). With TRIMMODE 1 both objects are cut or
 * extended to the new arc or line in one `entity.replace`; with 0 the arc or line is added. Two
 * picks on adjacent segments of one polyline, or the Polyline option, round its vertices in place.
 */

type Mode = "fillet" | "chamfer";
/** Where a corner is cut: the kept part of each curve ends at pa / pb; `join` is the arc or line. */
type Corner = { readonly pa: Vec2; readonly pb: Vec2; readonly join: Primitive | null };
type Solve = (a: Primitive, b: Primitive, pickA: Vec2, pickB: Vec2) => Corner | string;

const UNDO = kw("Undo");
const POLYLINE = kw("Polyline");
const RADIUS = kw("Radius");
const TRIM = kw("Trim");
const MULTIPLE = kw("Multiple");
const DISTANCE = kw("Distance");
const ANGLE = kw("Angle");
const METHOD = kw("mEthod");

const len = (p: Primitive): number =>
  p.kind === "arc"
    ? Math.abs(p.sweep) * p.r
    : p.kind === "segment"
      ? distance(p.a, p.b)
      : sizeOf(p);

/**
 * The part of `p` that stays when it is cut (or extended) to `x`: the one the pick is on. An arc
 * extended backwards past its start also "contains" the pick going the long way round, so the
 * shorter of two candidates wins.
 */
const kept = (p: Primitive, x: Vec2, pick: Vec2): Primitive => {
  const tol = TOL.point * Math.max(1, sizeOf(p));
  const ranked = [withStart(p, x), withEnd(p, x)].map((q) => ({
    q,
    on: distanceTo(q, pick) <= tol,
    l: len(q),
  }));
  ranked.sort((a, b) => (a.on === b.on ? a.l - b.l : a.on ? -1 : 1));
  return (ranked[0] as { q: Primitive }).q;
};

/** The angle between the two lines at their corner, on the picked sides (CHAMFER Angle method). */
const cornerAngle = (a: Primitive, b: Primitive, pickA: Vec2, pickB: Vec2): number | null => {
  if (a.kind !== "segment" || b.kind !== "segment") return null;
  const [x] = intersect(a, b, { extendA: true, extendB: true }).filter((h) => h.kind !== "overlap");
  if (!x) return null;
  const towards = (s: typeof a, pick: Vec2) => {
    const d = normalize(sub(s.b, s.a));
    return dot(sub(pick, x.p), d) >= 0 ? d : ([-d[0], -d[1]] as Vec2);
  };
  return Math.acos(Math.max(-1, Math.min(1, dot(towards(a, pickA), towards(b, pickB)))));
};

const filletReasons = {
  parallel: "Lines are parallel.",
  "radius too large": "Radius is too large.",
} as const;

/** The solver for the current settings; `sharp` (Shift on the second pick) is a radius 0 corner. */
const solverFor = (ctx: ScriptContext, mode: Mode, sharp: boolean): Solve => {
  if (mode === "fillet") {
    const r = sharp ? 0 : ctx.vars.num("FILLETRAD");
    return (a, b, pa, pb) => {
      const s = filletSolve(a, b, r, pa, pb);
      if (!s.ok)
        return s.reason === "no solution"
          ? `No valid fillet with radius ${formatNumber(r, ctx.vars.num("LUPREC"))}.`
          : filletReasons[s.reason];
      return { pa: s.pa, pb: s.pb, join: s.arc };
    };
  }
  return (a, b, pa, pb) => {
    let d1 = 0;
    let d2 = 0;
    if (!sharp && ctx.vars.num("CHAMMODE") === 0) {
      d1 = ctx.vars.num("CHAMFERA");
      d2 = ctx.vars.num("CHAMFERB");
    } else if (!sharp) {
      // the line leaves a at CHAMFERD from it; the sine rule in the corner's triangle gives d2
      const phi = cornerAngle(a, b, pa, pb);
      if (phi === null) return "Lines are parallel.";
      const theta = (ctx.vars.num("CHAMFERD") * Math.PI) / 180;
      d1 = ctx.vars.num("CHAMFERC");
      const s = Math.sin(phi + theta);
      if (!(s > 1e-12)) return "Invalid chamfer angle.";
      d2 = (d1 * Math.sin(theta)) / s;
    }
    const s = chamferSolve(a, b, d1, d2, pa, pb);
    if (!s.ok)
      return s.reason === "parallel"
        ? "Lines are parallel."
        : s.reason === "distance too large"
          ? "Distance is too large."
          : "Cannot chamfer that object.";
    return { pa: s.pa, pb: s.pb, join: s.line };
  };
};

/** The primitive of `e` nearest the pick, with its index. */
const pickedPiece = (ctx: ScriptContext, e: Entity, p: Vec2) => {
  const prims = ctx.registry.primitives(e);
  let i = 0;
  prims.forEach((q, j) => {
    if (distanceTo(q, p) < distanceTo(prims[i] as Primitive, p)) i = j;
  });
  return { prims, i, prim: prims[i] as Primitive };
};

type Poly = Extract<Entity, { type: "polyline" }>;
type PolyFields = Pick<Poly, "pts" | "bulges" | "widths">;

const rot = <T>(xs: readonly T[] | undefined): T[] | undefined =>
  xs && [...xs.slice(1), ...xs.slice(0, 1)];

/**
 * Round (or cut) vertex k of a polyline in place. gap 0: the segments into and out of pts[k] meet
 * there, and pts[k] becomes the two ends of the new arc or line. gap 1: the segment from pts[k] to
 * pts[k+1] lies between them and is replaced (the reference's rule for segments one apart, which
 * is also how the Polyline option re-fillets an earlier fillet arc). The new piece takes the
 * incoming segment's end width. A message when it cannot, null when there is nothing to do.
 */
const cutVertex = (
  f: PolyFields,
  k: number,
  solve: Solve,
  gap: 0 | 1 = 0,
): PolyFields | "too short" | "arc" | "diverge" | null => {
  const n = f.pts.length;
  // a closed polyline's run past its last vertex: start it one vertex later (the same shape)
  if (k + gap >= n)
    return cutVertex(
      { pts: rot(f.pts) as Vec2[], bulges: rot(f.bulges), widths: rot(f.widths) },
      k - 1,
      solve,
      gap,
    );
  const prev = (k - 1 + n) % n;
  const next = (k + gap) % n;
  if ((f.bulges?.[prev] ?? 0) !== 0 || (f.bulges?.[next] ?? 0) !== 0) return "arc";
  const p0 = f.pts[prev] as Vec2;
  const p1 = f.pts[k] as Vec2;
  const p2 = f.pts[next] as Vec2;
  const p3 = f.pts[(next + 1) % n] as Vec2;
  if (gap === 1) {
    // the lines must close in on each other across the middle segment
    const [x] = intersect(
      { kind: "segment", a: p0, b: p1 },
      { kind: "segment", a: p2, b: p3 },
      { extendA: true, extendB: true },
    ).filter((h) => h.kind !== "overlap");
    if (!x || dot(sub(x.p, p1), sub(p1, p0)) <= 0 || dot(sub(p2, x.p), sub(p3, p2)) <= 0)
      return "diverge";
  }
  const a: Primitive = { kind: "segment", a: p0, b: p1 };
  const b: Primitive = { kind: "segment", a: p2, b: p3 };
  const s = solve(a, b, lerp(p0, p1, 0.5), lerp(p2, p3, 0.5));
  if (typeof s === "string") return "too short";
  if (!s.join) return gap === 0 ? null : "too short";
  const at = <T>(xs: readonly T[] | undefined, fill: (x: readonly T[]) => [T, T]) =>
    xs && [...xs.slice(0, k), ...fill(xs), ...xs.slice(k + gap + 1)];
  const w = f.widths?.[prev]?.[1] ?? 0;
  return {
    pts: at(f.pts, () => [s.pa, s.pb]) as Vec2[],
    bulges: at(f.bulges ?? f.pts.map(() => 0), () => [bulgeOf(s.join as Primitive), 0]),
    ...(f.widths && { widths: at(f.widths, (xs) => [[w, w], xs[next] as [number, number]]) }),
  };
};

/** Every straight vertex of a polyline (the Polyline option): the new fields and the counts. */
const cutAll = (e: Poly, solve: Solve) => {
  let f: PolyFields = { pts: e.pts, bulges: e.bulges, widths: e.widths };
  let done = 0;
  let short = 0;
  for (let k = e.closed ? 0 : 1; k < (e.closed ? f.pts.length : f.pts.length - 1); k++) {
    let r = cutVertex(f, k, solve);
    // an arc between two lines (an earlier fillet) is replaced by the new one
    if (r === "arc" && (f.bulges?.[k] ?? 0) !== 0 && (e.closed || k + 1 < f.pts.length - 1))
      r = cutVertex(f, k, solve, 1);
    if (r === "too short") short++;
    else if (r && r !== "arc" && r !== "diverge") {
      f = r;
      done++;
      k++; // the new arc or line: the next vertex is one further on
    }
  }
  return { f, done, short };
};

const settings = (ctx: ScriptContext, mode: Mode): string => {
  const prec = ctx.vars.num("LUPREC");
  const f = (v: string) => formatNumber(ctx.vars.num(v), prec);
  const trim = ctx.vars.num("TRIMMODE") === 1 ? "TRIM" : "NOTRIM";
  if (mode === "fillet") return `Current settings: Mode = ${trim}, Radius = ${f("FILLETRAD")}`;
  return ctx.vars.num("CHAMMODE") === 0
    ? `(${trim} mode) Current chamfer Dist1 = ${f("CHAMFERA")}, Dist2 = ${f("CHAMFERB")}`
    : `(${trim} mode) Current chamfer Length = ${f("CHAMFERC")}, Angle = ${f("CHAMFERD")}`;
};

type Picked = ReturnType<typeof pickedPiece>;

/**
 * A polyline's end segment and a line or arc, trimmed: the fillet and the other object's kept part
 * join the polyline, as in the reference. Null when they cannot (a closed polyline, a middle or
 * curved segment, the cut at the inner end, a circle or another polyline).
 * shortcut: joined pieces take the polyline's end width, until an exercise mixes widths.
 */
const joinedCorner = (
  P: Poly,
  A: Picked,
  pickA: Vec2,
  idO: string,
  B: Picked,
  pickB: Vec2,
  s: Corner,
) => {
  const last = A.prims.length - 1;
  const other = B.prim.kind === "segment" || B.prim.kind === "arc";
  if (P.closed || (A.i !== 0 && A.i !== last) || A.prim.kind !== "segment" || !other) return null;
  if (B.prims.length !== 1) return null; // another polyline
  const tol = TOL.point * Math.max(1, sizeOf(A.prim), sizeOf(B.prim));
  const from = (p: Primitive, q: Vec2) => (distance(pointAt(p, 0), q) <= tol ? p : reverse(p));
  // walk the polyline so the picked segment is last, its free end at the corner
  const flip =
    A.i === 0 &&
    (last > 0 || distance(pointAt(A.prim, 0), s.pa) < distance(pointAt(A.prim, 1), s.pa));
  const chain = flip ? A.prims.map(reverse).reverse() : [...A.prims];
  const end = chain.at(-1) as Primitive;
  const ka = kept(end, s.pa, pickA);
  if (distance(pointAt(ka, 0), pointAt(end, 0)) > tol) return null; // cut at the inner end
  const ws = P.widths?.slice(0, chain.length).map((w) => [w[0], w[1]] as [number, number]);
  const turn = (xs: [number, number][] | undefined) => {
    if (xs && flip) for (const x of xs.reverse()) x.reverse();
  };
  turn(ws);
  const pieces = [
    ...chain.slice(0, -1),
    ka,
    ...(s.join ? [from(s.join, s.pa)] : []),
    from(kept(B.prim, s.pb, pickB), s.pb),
  ];
  const w = ws?.at(-1)?.[1] ?? 0;
  const widths = ws && [...ws, ...pieces.slice(ws.length).map(() => [w, w] as [number, number])];
  turn(widths);
  const shape = polylineOf(flip ? pieces.map(reverse).reverse() : pieces, false, widths);
  return commandOrNull(replaceEntities, {
    changes: [
      { id: P.id, with: [shape] },
      { id: idO, with: [] },
    ],
  });
};

/** The command for a corner between two objects (or two segments of one polyline). */
const cornerCommand = (
  ctx: ScriptContext,
  ida: string,
  pickA: Vec2,
  idb: string,
  pickB: Vec2,
  solve: Solve,
) => {
  const doc = ctx.doc();
  const ea = doc.entities.get(ida) as Entity;
  const eb = doc.entities.get(idb) as Entity;
  const A = pickedPiece(ctx, ea, pickA);
  const B = pickedPiece(ctx, eb, pickB);
  if (A.prims.length === 0 || B.prims.length === 0) return "Cannot fillet that object.";
  if (ida === idb) {
    if (ea.type !== "polyline") return "Cannot fillet an object with itself.";
    const n = ea.pts.length;
    // the vertex the run between the picked segments starts at, and the segments in between
    let k = -1;
    let gap: 0 | 1 = 0;
    for (const g of [0, 1] as const)
      for (const [x, y] of [
        [A.i, B.i],
        [B.i, A.i],
      ] as const)
        if (k < 0 && (ea.closed ? (x + g + 1) % n === y : x + g + 1 === y)) {
          k = (x + 1) % n;
          gap = g;
        }
    // shortcut: segments two or more apart are not joined, until an exercise needs it
    if (k < 0) return "Cannot fillet segments that are not adjacent.";
    const onPrev = A.i === (k - 1 + n) % n; // is the first pick on the segment into vertex k?
    const f = cutVertex(
      ea,
      k,
      (a, b) => solve(a, b, onPrev ? pickA : pickB, onPrev ? pickB : pickA),
      gap,
    );
    if (f === "diverge") return "Cannot fillet segments that are not adjacent.";
    if (f === "arc") return "Cannot fillet an arc segment of a polyline.";
    if (f === "too short") return "Segment is too short.";
    if (!f) return null;
    return commandOrNull(updateEntities, { changes: [{ id: ida, set: f }] });
  }
  const s = solve(A.prim, B.prim, pickA, pickB);
  if (typeof s === "string") return s;
  const trim = ctx.vars.num("TRIMMODE") === 1;
  if (trim && (ea.type === "polyline" || eb.type === "polyline")) {
    const joined =
      ea.type === "polyline"
        ? joinedCorner(ea, A, pickA, idb, B, pickB, s)
        : joinedCorner(eb as Poly, B, pickB, ida, A, pickA, { ...s, pa: s.pb, pb: s.pa });
    return joined ?? "Cannot fillet a polyline with another object.";
  }
  // the new arc or line: on the objects' layer, or the current one when they differ
  const join: Shape[] = s.join
    ? [{ ...shapeOf(s.join), ...(ea.layerId !== eb.layerId && { layerId: ctx.layerId() }) }]
    : [];
  if (!trim) return join.length ? commandOrNull(deriveEntities, { from: ida, shapes: join }) : null;
  // a circle stays whole (the reference never trims one)
  const cutA = A.prim.kind === "circle" ? null : shapeOf(kept(A.prim, s.pa, pickA));
  const cutB = B.prim.kind === "circle" ? null : shapeOf(kept(B.prim, s.pb, pickB));
  if (!cutA && !cutB)
    return join.length ? commandOrNull(deriveEntities, { from: ida, shapes: join }) : null;
  const changes = cutA
    ? [{ id: ida, with: [cutA, ...join] }, ...(cutB ? [{ id: idb, with: [cutB] }] : [])]
    : [{ id: idb, with: [cutB as Shape, ...join] }];
  return commandOrNull(replaceEntities, { changes });
};

function* filletChamfer(ctx: ScriptContext, mode: Mode): Generator<Step, void, Reply> {
  const NAME = mode === "fillet" ? "FILLET" : "CHAMFER";
  const object = mode === "fillet" ? "object" : "line";
  let multiple = false;
  let done = 0;
  for (;;) {
    yield* say(settings(ctx, mode));
    const options: Keyword[] =
      mode === "fillet"
        ? [UNDO, POLYLINE, RADIUS, TRIM, MULTIPLE]
        : [UNDO, POLYLINE, DISTANCE, ANGLE, TRIM, METHOD, MULTIPLE];
    const a = yield* ask({
      kind: "point",
      prompt: `Select first ${object}`,
      keywords: options,
      allowNone: true,
      pick: true,
    });
    if (a.kind === "none") return;
    if (a.kind === "keyword") {
      if (a.name === UNDO.name) {
        if (done === 0) yield* say("Command has been completely undone.");
        else {
          yield { kind: "undoOwn" };
          done--;
        }
      } else if (a.name === MULTIPLE.name) multiple = true;
      else if (a.name === POLYLINE.name) {
        if (yield* polylineOption(ctx, mode)) done++;
        if (!multiple) return;
      } else if (!(yield* setting(ctx, a.name))) return;
      continue;
    }
    if (a.kind !== "point") return;
    const ida = ctx.pickAt(a.p);
    if (!ida || editableIds([ida], ctx.doc()).length === 0) {
      if (ida) yield* say(`Cannot ${NAME} that object.`);
      continue;
    }
    let b: Reply | null = null;
    for (;;) {
      b = yield* ask({
        kind: "point",
        prompt: `Select second ${object} or shift-select to apply corner`,
        keywords: mode === "fillet" ? [RADIUS] : [DISTANCE, ANGLE, METHOD],
        pick: true,
        preview: (q) => {
          const idb = ctx.pickAt(q);
          const c = idb && cornerCommand(ctx, ida, a.p, idb, q, solverFor(ctx, mode, false));
          return c && typeof c !== "string" ? c : null;
        },
      });
      if (b.kind !== "keyword") break;
      if (!(yield* setting(ctx, b.name))) return;
    }
    if (b.kind !== "point") return;
    const idb = ctx.pickAt(b.p);
    if (!idb || editableIds([idb], ctx.doc()).length === 0) {
      if (idb) yield* say(`Cannot ${NAME} that object.`);
      continue;
    }
    const c = cornerCommand(ctx, ida, a.p, idb, b.p, solverFor(ctx, mode, b.shift === true));
    if (typeof c === "string") yield* say(c.replace("fillet", mode));
    else if (c) {
      const cmd = accepted(ctx, c);
      if (cmd && (yield* commit(cmd))) done++;
    }
    if (!multiple) return;
  }
}

/** A setting keyword: asks for it and stores it. False when the user cancelled. */
function* setting(ctx: ScriptContext, name: string): Generator<Step, boolean, Reply> {
  const base = ctx.vars.get("LASTPOINT") as Vec2;
  const dist = function* (prompt: string, v: string, fallback?: string) {
    const d = yield* ask({
      kind: "distance",
      prompt,
      base,
      default: ctx.vars.num(fallback ?? v),
    });
    if (d.kind !== "number") return false;
    if (d.n < 0) {
      yield* say("Value must be positive.");
      return true;
    }
    ctx.vars.set(v, d.n);
    return true;
  };
  switch (name) {
    case RADIUS.name:
      return yield* dist("Specify fillet radius", "FILLETRAD");
    case DISTANCE.name:
      ctx.vars.set("CHAMMODE", 0);
      return (
        (yield* dist("Specify first chamfer distance", "CHAMFERA")) &&
        (yield* dist("Specify second chamfer distance", "CHAMFERB", "CHAMFERA"))
      );
    case ANGLE.name: {
      ctx.vars.set("CHAMMODE", 1);
      if (!(yield* dist("Specify chamfer length on the first line", "CHAMFERC"))) return false;
      const t = yield* ask({
        kind: "angle",
        prompt: `Specify chamfer angle from the first line <${formatNumber(ctx.vars.num("CHAMFERD"), ctx.vars.num("LUPREC"))}>`,
        base,
        allowNone: true,
      });
      if (t.kind === "number") ctx.vars.set("CHAMFERD", (t.n * 180) / Math.PI);
      return t.kind !== "keyword";
    }
    case METHOD.name: {
      const m = yield* ask({
        kind: "keyword",
        prompt: "Enter trim method",
        keywords: [DISTANCE, ANGLE],
        default: ctx.vars.num("CHAMMODE") === 0 ? "Distance" : "Angle",
      });
      if (m.kind === "keyword") ctx.vars.set("CHAMMODE", m.name === ANGLE.name ? 1 : 0);
      return true;
    }
    case TRIM.name: {
      const m = yield* ask({
        kind: "keyword",
        prompt: "Enter Trim mode option",
        keywords: [kw("Trim"), kw("No trim")],
        default: ctx.vars.num("TRIMMODE") === 1 ? "Trim" : "No trim",
      });
      if (m.kind === "keyword") ctx.vars.set("TRIMMODE", m.name === "Trim" ? 1 : 0);
      return true;
    }
  }
  return true;
}

/** The Polyline option: every straight vertex of one polyline. True when it committed. */
function* polylineOption(ctx: ScriptContext, mode: Mode): Generator<Step, boolean, Reply> {
  for (;;) {
    const p = yield* ask({
      kind: "point",
      prompt: "Select 2D polyline",
      keywords: mode === "fillet" ? [RADIUS] : [DISTANCE, ANGLE, METHOD],
      pick: true,
    });
    if (p.kind === "keyword") {
      if (!(yield* setting(ctx, p.name))) return false;
      continue;
    }
    if (p.kind !== "point") return false;
    const id = ctx.pickAt(p.p);
    const e = id ? ctx.doc().entities.get(id) : undefined;
    if (!id || e?.type !== "polyline" || editableIds([id], ctx.doc()).length === 0) {
      yield* say("Object is not a polyline.");
      continue;
    }
    const { f, done, short } = cutAll(e, solverFor(ctx, mode, false));
    const verb = mode === "fillet" ? "filleted" : "chamfered";
    yield* say(`${done} ${done === 1 ? "line was" : "lines were"} ${verb}`);
    if (short > 0) yield* say(`${short} ${short === 1 ? "was" : "were"} too short`);
    if (done === 0) return false;
    const cmd = accepted(ctx, commandOrNull(updateEntities, { changes: [{ id, set: f }] }));
    return cmd ? yield* commit(cmd) : false;
  }
}

export const FILLET: CommandDef = {
  name: "FILLET",
  aliases: ["F"],
  summary:
    "Round the corner between two objects with an arc of FILLETRAD (Shift+second pick: a sharp corner). Polyline rounds every vertex.",
  ribbon: { panel: "Modify", label: "Fillet" },
  script: (ctx) => filletChamfer(ctx, "fillet"),
};

export const CHAMFER: CommandDef = {
  name: "CHAMFER",
  aliases: ["CHA"],
  summary:
    "Bevel the corner between two lines by two distances or a length and an angle (Shift+second pick: a sharp corner).",
  ribbon: { panel: "Modify", label: "Chamfer" },
  script: (ctx) => filletChamfer(ctx, "chamfer"),
};
