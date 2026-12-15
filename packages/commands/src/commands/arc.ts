import { createArc, createLine } from "@cadweb/engine";
import { distance, type Vec2 } from "@cadweb/geometry";
import {
  type ArcDef,
  arc3P,
  arcStartCenterAngle,
  arcStartCenterEnd,
  arcStartCenterLength,
  arcStartEndAngle,
  arcStartEndDirection,
  arcStartEndRadius,
} from "../draw/solvers";
import { commandOrNull } from "../dry-run";
import { kw } from "../prompt";
import type { CommandDef, Reply, ScriptContext, Step } from "../runtime";
import { accepted, ask, commit, say } from "../script";

const arcCmd = (ctx: ScriptContext, a: ArcDef | null) =>
  a && commandOrNull(createArc, { ...a, layerId: ctx.layerId() });

/** ANGDIR 1: typed angles run clockwise, so an included angle changes sign; a picked one does not. */
const signed = (ctx: ScriptContext, a: { n: number; at?: Vec2 }) =>
  !a.at && ctx.vars.num("ANGDIR") === 1 ? -a.n : a.n;

/**
 * The end of the last line or arc drawn, and the direction leaving it: what LINE and ARC continue
 * from on Enter. The end nearest LASTPOINT is the one the user finished at (an arc drawn clockwise
 * is stored counter-clockwise, so its stored end may be where it began).
 * shortcut: scans back through the drawing; keep the last line/arc in the runtime if that gets slow.
 */
export const lastEnd = (ctx: ScriptContext): { point: Vec2; dir: number; arc: boolean } | null => {
  const doc = ctx.doc();
  const ids = doc.entities.ids();
  const last = ctx.vars.get("LASTPOINT") as Vec2;
  for (let i = ids.length - 1; i >= 0; i--) {
    const e = doc.entities.get(ids[i] as string);
    if (e?.type === "line") {
      const [p, q] = distance(e.b, last) <= distance(e.a, last) ? [e.b, e.a] : [e.a, e.b];
      return { point: p, dir: Math.atan2(p[1] - q[1], p[0] - q[0]), arc: false };
    }
    if (e?.type === "arc") {
      const at = (a: number): Vec2 => [e.c[0] + e.r * Math.cos(a), e.c[1] + e.r * Math.sin(a)];
      const atEnd = distance(at(e.end), last) <= distance(at(e.start), last);
      // leaving the end counter-clockwise, or the start clockwise
      const dir = atEnd ? e.end + Math.PI / 2 : e.start - Math.PI / 2;
      return { point: at(atEnd ? e.end : e.start), dir, arc: true };
    }
  }
  return null;
};

const NO_ARC = "Arc does not exist.";

/**
 * ARC, every construction of the reference: 3 points; start-center-end/angle/chord length;
 * start-end-angle/direction/radius (or center); center-start-end/angle/length; Enter at the first
 * prompt continues tangent from the last line or arc. Included angles follow ANGDIR.
 * shortcut: Ctrl to flip the direction while dragging (the reference's hold-Ctrl) is not offered.
 */
export const ARC: CommandDef = {
  name: "ARC",
  aliases: ["A"],
  summary:
    "Draw an arc by three points, or from its start, center, end, angle, length, direction or radius.",
  ribbon: {
    panel: "Draw",
    label: "Arc",
    variants: [
      { label: "3-Point", answers: [] },
      { label: "Start, Center, End", answers: [] },
      { label: "Center, Start, End", answers: ["C"] },
    ],
  },
  *script(ctx) {
    const make = function* (a: ArcDef | null) {
      const cmd = a && accepted(ctx, arcCmd(ctx, a));
      if (cmd && (yield* commit(cmd))) return true;
      yield* say(NO_ARC);
      return false;
    };
    const first = yield* ask({
      kind: "point",
      prompt: "Specify start point of arc",
      keywords: [kw("Center")],
      allowNone: true,
    });
    if (first.kind === "none") {
      const from = lastEnd(ctx);
      if (!from) {
        yield* say("No line or arc to continue.");
        return;
      }
      for (;;) {
        const e = yield* ask({
          kind: "point",
          prompt: "Specify end point of arc (hold Ctrl to switch direction)",
          base: from.point,
          preview: (p) => arcCmd(ctx, arcStartEndDirection(from.point, p, from.dir)),
        });
        if (e.kind === "point" && (yield* make(arcStartEndDirection(from.point, e.p, from.dir))))
          return;
      }
    }
    if (first.kind === "keyword") {
      const c = yield* ask({ kind: "point", prompt: "Specify center point of arc" });
      if (c.kind !== "point") return;
      const s = yield* ask({ kind: "point", prompt: "Specify start point of arc", base: c.p });
      if (s.kind !== "point") return;
      yield* fromStartCenter(ctx, s.p, c.p, make);
      return;
    }
    if (first.kind !== "point") return;
    const s = first.p;
    const second = yield* ask({
      kind: "point",
      prompt: "Specify second point of arc",
      keywords: [kw("Center"), kw("End")],
      base: s,
    });
    if (second.kind === "point") {
      for (;;) {
        const e = yield* ask({
          kind: "point",
          prompt: "Specify end point of arc",
          base: second.p,
          preview: (p) => arcCmd(ctx, arc3P(s, second.p, p)),
        });
        if (e.kind === "point" && (yield* make(arc3P(s, second.p, e.p)))) return;
      }
    }
    if (second.kind !== "keyword") return;
    if (second.name === "Center") {
      const c = yield* ask({ kind: "point", prompt: "Specify center point of arc", base: s });
      if (c.kind !== "point") return;
      yield* fromStartCenter(ctx, s, c.p, make);
      return;
    }
    // End
    const e = yield* ask({ kind: "point", prompt: "Specify end point of arc", base: s });
    if (e.kind !== "point") return;
    for (;;) {
      const how = yield* ask({
        kind: "point",
        prompt: "Specify center point of arc (hold Ctrl to switch direction)",
        keywords: [kw("Angle"), kw("Direction"), kw("Radius")],
        base: e.p,
        // start, end, center: counter-clockwise from the start; the radius is |center start|
        preview: (p) => arcCmd(ctx, arcStartCenterEnd(s, p, e.p)),
      });
      if (how.kind === "point") {
        if (yield* make(arcStartCenterEnd(s, how.p, e.p))) return;
        continue;
      }
      if (how.kind !== "keyword") continue;
      if (how.name === "Angle") {
        const a = yield* ask({ kind: "angle", prompt: "Specify included angle", base: s });
        if (a.kind === "number" && (yield* make(arcStartEndAngle(s, e.p, signed(ctx, a))))) return;
      } else if (how.name === "Direction") {
        const a = yield* ask({
          kind: "angle",
          prompt: "Specify tangent direction for the start point of arc",
          base: s,
          preview: (p) =>
            arcCmd(ctx, arcStartEndDirection(s, e.p, Math.atan2(p[1] - s[1], p[0] - s[0]))),
        });
        if (a.kind === "number" && (yield* make(arcStartEndDirection(s, e.p, signed(ctx, a)))))
          return;
      } else {
        const r = yield* ask({ kind: "distance", prompt: "Specify radius of arc", base: e.p });
        if (r.kind === "number" && (yield* make(arcStartEndRadius(s, e.p, r.n)))) return;
      }
    }
  },
};

/** Start and center known: end point, included `Angle` or chord `Length`. */
function* fromStartCenter(
  ctx: ScriptContext,
  s: Vec2,
  c: Vec2,
  make: (a: ArcDef | null) => Generator<Step, boolean, Reply>,
) {
  for (;;) {
    const e = yield* ask({
      kind: "point",
      prompt: "Specify end point of arc (hold Ctrl to switch direction)",
      keywords: [kw("Angle"), kw("chord Length")],
      base: c,
      preview: (p) => arcCmd(ctx, arcStartCenterEnd(s, c, p)),
    });
    if (e.kind === "point") {
      if (yield* make(arcStartCenterEnd(s, c, e.p))) return;
      continue;
    }
    if (e.kind !== "keyword") continue;
    if (e.name === "Angle") {
      const a = yield* ask({
        kind: "angle",
        prompt: "Specify included angle",
        base: c,
        preview: (p) => {
          const from = Math.atan2(s[1] - c[1], s[0] - c[0]);
          return arcCmd(
            ctx,
            arcStartCenterAngle(s, c, Math.atan2(p[1] - c[1], p[0] - c[0]) - from),
          );
        },
      });
      if (a.kind === "number" && (yield* make(arcStartCenterAngle(s, c, signed(ctx, a))))) return;
    } else {
      const l = yield* ask({ kind: "distance", prompt: "Specify length of chord", base: s });
      if (l.kind === "number" && (yield* make(arcStartCenterLength(s, c, l.n)))) return;
    }
  }
}

/** LINE's Enter after an arc: a line tangent to it, of this length. */
export const tangentLine = (ctx: ScriptContext, from: Vec2, dir: number, len: number) =>
  commandOrNull(createLine, {
    a: from,
    b: [from[0] + len * Math.cos(dir), from[1] + len * Math.sin(dir)],
    layerId: ctx.layerId(),
  });
