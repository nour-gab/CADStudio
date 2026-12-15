import type { Entity, Polyline } from "@cadweb/doc-model";
import { createPoints, updateEntities } from "@cadweb/engine";
import { curveLength, distance, normAngle, type Primitive, TAU, type Vec2 } from "@cadweb/geometry";
import { commandOrNull } from "../dry-run";
import { editableIds } from "../editable";
import { curveOf, paramNear, walker } from "../modify/curves";
import { formatNumber, kw } from "../prompt";
import type { CommandDef, Reply, ScriptContext, Step } from "../runtime";
import { accepted, ask, commit, say } from "../script";

/*
 * Step 27 part 4: LENGTHEN, DIVIDE, MEASURE. LENGTHEN changes the end nearer the pick (one
 * `entity.update`); DIVIDE and MEASURE place points along the object (one `points.create`).
 */

const RAD = 180 / Math.PI;
type Set = Record<string, unknown>;

/** A pick: the object and where it was picked; null on Esc, a keyword's name for an option. */
function* pick(
  ctx: ScriptContext,
  prompt: string,
  keywords: ReturnType<typeof kw>[] = [],
  /** What Enter answers (shown as `<...>` when it is an option); none: Enter is not allowed. */
  enter?: { readonly answer: string; readonly shown: boolean },
): Generator<Step, { id: string; p: Vec2 } | string | null, Reply> {
  for (;;) {
    const a = yield* ask({
      kind: "point",
      prompt,
      pick: true,
      keywords,
      ...(enter && { allowNone: true }),
      ...(enter?.shown && { defaultText: enter.answer }),
    });
    if (a.kind === "keyword") return a.name;
    if (a.kind === "none") return enter?.answer ?? null;
    if (a.kind !== "point") return null;
    const id = ctx.pickAt(a.p);
    if (id && editableIds([id], ctx.doc()).length === 1) return { id, p: a.p };
  }
}

const lengthOf = (ctx: ScriptContext, e: Entity): number =>
  ctx.registry.primitives(e).reduce((s, p) => s + curveLength(p), 0);

/** The end piece of an open curve, and whether it is the start. */
const endPiece = (prims: readonly Primitive[], atStart: boolean) =>
  (atStart ? prims[0] : prims.at(-1)) as Primitive;

/**
 * The fields that lengthen (d > 0) or shorten (d < 0) the curve by d at one end: a line along its
 * direction, an arc round its circle, a polyline's end piece (straight or bent). Null: not
 * possible (it would vanish or close on itself) or not a curve LENGTHEN changes.
 */
export const lengthened = (
  ctx: ScriptContext,
  e: Entity,
  atStart: boolean,
  d: number,
): Set | null => {
  if (e.type === "line") {
    const len = distance(e.a, e.b);
    if (!(len + d > 0)) return null;
    const [from, to] = atStart ? [e.b, e.a] : [e.a, e.b];
    const k = (len + d) / len;
    const p: Vec2 = [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k];
    return atStart ? { a: p } : { b: p };
  }
  if (e.type === "arc") {
    const sweep = (normAngle(e.end - e.start) || TAU) + d / e.r;
    if (!(sweep > 0 && sweep < TAU)) return null;
    return atStart ? { start: normAngle(e.end - sweep) } : { end: normAngle(e.start + sweep) };
  }
  if (e.type !== "polyline" || e.closed) return null;
  return polylineEnd(e, ctx.registry.primitives(e), atStart, d);
};

const polylineEnd = (e: Polyline, prims: readonly Primitive[], atStart: boolean, d: number) => {
  const q = endPiece(prims, atStart);
  const n = e.pts.length;
  const [k, b] = atStart ? [0, 0] : [n - 1, n - 2]; // the moved vertex and the piece's bulge index
  const pts = [...e.pts];
  if (q.kind === "segment") {
    const len = distance(q.a, q.b);
    if (!(len + d > 0)) return null;
    const [from, to] = atStart ? [q.b, q.a] : [q.a, q.b];
    const t = (len + d) / len;
    pts[k] = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
    return { pts };
  }
  if (q.kind !== "arc") return null;
  const sweep = Math.abs(q.sweep) + d / q.r;
  if (!(sweep > 0 && sweep < TAU)) return null;
  const s = Math.sign(q.sweep) * sweep;
  const angle = atStart ? q.start + q.sweep - s : q.start + s;
  pts[k] = [q.c[0] + q.r * Math.cos(angle), q.c[1] + q.r * Math.sin(angle)];
  const bulges = [...(e.bulges ?? e.pts.map(() => 0))];
  bulges[b] = Math.tan(s / 4);
  return { pts, bulges };
};

/** How much longer (DYnamic) the end nearer `p` gets when it is dragged to `p`. */
const dragDelta = (ctx: ScriptContext, e: Entity, atStart: boolean, p: Vec2): number | null => {
  const prims = ctx.registry.primitives(e);
  const q = endPiece(prims, atStart);
  if (q.kind === "segment") {
    const [from, to] = atStart ? [q.b, q.a] : [q.a, q.b];
    const len = distance(from, to);
    const along =
      ((p[0] - from[0]) * (to[0] - from[0]) + (p[1] - from[1]) * (to[1] - from[1])) / len;
    return along - len;
  }
  if (q.kind !== "arc") return null;
  const ccw = q.sweep > 0 !== atStart; // running away from the fixed end is counter-clockwise
  const fixed = atStart ? q.start + q.sweep : q.start;
  const a = Math.atan2(p[1] - q.c[1], p[0] - q.c[0]);
  const sweep = normAngle(ccw ? a - fixed : fixed - a) || TAU;
  return (sweep - Math.abs(q.sweep)) * q.r;
};

type Mode =
  | { kind: "DElta"; d: number; angle: boolean }
  | { kind: "Percent"; pct: number }
  | { kind: "Total"; total: number; angle: boolean }
  | { kind: "DYnamic" };

const MODES = [kw("DElta"), kw("Percent"), kw("Total"), kw("DYnamic")];

/** How much a mode lengthens this object; null when the mode does not apply to it. */
const deltaFor = (ctx: ScriptContext, e: Entity, m: Mode): number | null => {
  const len = lengthOf(ctx, e);
  switch (m.kind) {
    case "DElta":
      if (!m.angle) return m.d;
      return e.type === "arc" ? m.d * e.r : null;
    case "Percent":
      return (len * m.pct) / 100 - len;
    case "Total":
      if (!m.angle) return m.total - len;
      return e.type === "arc" ? (m.total - (normAngle(e.end - e.start) || TAU)) * e.r : null;
    default:
      return null;
  }
};

export const LENGTHEN: CommandDef = {
  name: "LENGTHEN",
  aliases: ["LEN"],
  summary: "Change the length of a line, an arc or an open polyline at the end you pick.",
  ribbon: { panel: "Modify", label: "Lengthen" },
  *script(ctx) {
    const prec = ctx.vars.num("LUPREC");
    const f = (n: number) => formatNumber(n, prec);
    let mode: Mode | null = null;
    while (!mode) {
      const a = yield* pick(ctx, "Select an object to measure", MODES, {
        answer: "DElta",
        shown: true,
      });
      if (a === null) return;
      if (typeof a === "object") {
        const e = ctx.doc().entities.get(a.id) as Entity;
        const len = f(lengthOf(ctx, e));
        if (e.type === "arc")
          yield* say(
            `Current length: ${len}, included angle: ${f((normAngle(e.end - e.start) || TAU) * RAD)}`,
          );
        else yield* say(`Current length: ${len}`);
        continue;
      }
      if (a === "DElta" || a === "Total") {
        const angle = kw("Angle");
        const n = yield* ask({
          kind: "distance",
          prompt: a === "DElta" ? "Enter delta length" : "Specify total length",
          keywords: [angle],
          base: [0, 0],
          default: a === "DElta" ? 0 : 1,
        });
        if (n.kind === "number")
          mode =
            a === "DElta"
              ? { kind: a, d: n.n, angle: false }
              : { kind: a, total: n.n, angle: false };
        else if (n.kind === "keyword") {
          const g = yield* ask({
            kind: "angle",
            prompt: a === "DElta" ? "Enter delta angle" : "Specify total angle",
            base: [0, 0],
          });
          if (g.kind !== "number") return;
          mode =
            a === "DElta" ? { kind: a, d: g.n, angle: true } : { kind: a, total: g.n, angle: true };
        } else return;
      } else if (a === "Percent") {
        const n = yield* ask({
          kind: "distance",
          prompt: "Enter percentage length",
          base: [0, 0],
          default: 100,
        });
        if (n.kind !== "number") return;
        if (!(n.n > 0)) {
          yield* say("Value must be positive and nonzero.");
          continue;
        }
        mode = { kind: a, pct: n.n };
      } else mode = { kind: "DYnamic" };
    }
    const m = mode;
    let done = 0;
    for (;;) {
      const a = yield* pick(ctx, "Select an object to change", [kw("Undo")], {
        answer: "exit",
        shown: false,
      });
      if (a === null || a === "exit") return;
      if (a === "Undo") {
        if (done > 0) {
          yield { kind: "undoOwn" };
          done--;
        }
        continue;
      }
      if (typeof a !== "object") return;
      const e = ctx.doc().entities.get(a.id) as Entity;
      const c = curveOf(ctx.registry, e);
      if (!c || c.closed || c.hi === Number.POSITIVE_INFINITY) {
        yield* say("Cannot lengthen this object.");
        continue;
      }
      const atStart = paramNear(c, a.p) < c.hi / 2;
      const change = (d: number | null) => {
        const set = d === null ? null : lengthened(ctx, e, atStart, d);
        return set && commandOrNull(updateEntities, { changes: [{ id: a.id, set }] });
      };
      let cmd = null;
      if (m.kind === "DYnamic") {
        const p = yield* ask({
          kind: "point",
          prompt: "Specify new end point",
          preview: (q) => change(dragDelta(ctx, e, atStart, q)),
        });
        if (p.kind !== "point") return;
        cmd = change(dragDelta(ctx, e, atStart, p.p));
      } else {
        const d = deltaFor(ctx, e, m);
        if (d === null) {
          yield* say("Select an arc.");
          continue;
        }
        cmd = change(d);
      }
      const c2 = accepted(ctx, cmd);
      if (c2 && (yield* commit(c2))) done++;
    }
  },
};

/** The object picked for DIVIDE or MEASURE, as a curve walked from its start (or its other end). */
function* along(ctx: ScriptContext, prompt: string) {
  for (;;) {
    const a = yield* pick(ctx, prompt);
    if (a === null || typeof a !== "object") return null;
    const c = curveOf(ctx.registry, ctx.doc().entities.get(a.id) as Entity);
    const w = c && walker(c);
    if (c && w && Number.isFinite(w.total) && w.total > 0) return { c, w, p: a.p };
    yield* say("Cannot divide that object.");
  }
}

function* place(ctx: ScriptContext, pts: readonly Vec2[]) {
  if (pts.length === 0) return;
  const cmd = accepted(ctx, commandOrNull(createPoints, { pts: [...pts] }));
  if (cmd) yield* commit(cmd);
}

const BLOCK = kw("Block");

export const DIVIDE: CommandDef = {
  name: "DIVIDE",
  aliases: ["DIV"],
  summary: "Place points that divide an object into equal parts.",
  ribbon: { panel: "Draw", label: "Divide" },
  *script(ctx) {
    const o = yield* along(ctx, "Select object to divide");
    if (!o) return;
    for (;;) {
      const n = yield* ask({
        kind: "distance",
        prompt: "Enter the number of segments",
        keywords: [BLOCK],
        base: o.p,
      });
      if (n.kind === "keyword") {
        // shortcut: no blocks until Part 4
        yield* say("Blocks come with Part 4; points are placed.");
        continue;
      }
      if (n.kind !== "number") return;
      if (!Number.isInteger(n.n) || n.n < 2 || n.n > 32767) {
        yield* say("Requires an integer between 2 and 32767.");
        continue;
      }
      const k = n.n;
      // a closed curve: k points from its start; an open one: the k - 1 between its ends
      const at = Array.from({ length: o.c.closed ? k : k - 1 }, (_, i) =>
        o.w.point(((o.c.closed ? i : i + 1) * o.w.total) / k),
      );
      return yield* place(ctx, at);
    }
  },
};

export const MEASURE: CommandDef = {
  name: "MEASURE",
  aliases: ["ME"],
  summary: "Place points along an object at a set distance, from the end nearer the pick.",
  ribbon: { panel: "Draw", label: "Measure" },
  *script(ctx) {
    const o = yield* along(ctx, "Select object to measure");
    if (!o) return;
    for (;;) {
      const n = yield* ask({
        kind: "distance",
        prompt: "Specify length of segment",
        keywords: [BLOCK],
        base: o.p,
      });
      if (n.kind === "keyword") {
        yield* say("Blocks come with Part 4; points are placed.");
        continue;
      }
      if (n.kind !== "number") return;
      if (!(n.n > 0)) {
        yield* say("Value must be positive and nonzero.");
        continue;
      }
      const L = o.w.total;
      const count = Math.floor(L / n.n + 1e-9);
      if (count > 100_000) {
        yield* say("Too many points: use a longer segment.");
        continue;
      }
      // from the end nearer the pick; a closed curve from its start, as the reference
      const fromEnd = !o.c.closed && paramNear(o.c, o.p) > o.c.hi / 2;
      const at: Vec2[] = [];
      for (let i = 1; i <= count; i++) {
        const s = i * n.n;
        if (s >= L - 1e-9 * L) break; // not on the far end itself
        at.push(o.w.point(fromEnd ? L - s : s));
      }
      return yield* place(ctx, at);
    }
  },
};
