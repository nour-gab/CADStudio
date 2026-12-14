import { createPoint, createRay, createXline } from "@cadweb/engine";
import { sub, type Vec2 } from "@cadweb/geometry";
import { commandOrNull } from "../dry-run";
import { kw } from "../prompt";
import type { CommandDef, Reply, ScriptContext, Step } from "../runtime";
import { accepted, ask, commit, say } from "../script";

/*
 * Step 25 part 3: POINT and PTYPE, XLINE and RAY. Construction lines are infinite entities
 * (kernel kind "infinite"): they snap, cut and trim like lines but are left out of zoom extents.
 */

const fmt = (n: number) => n.toFixed(4);

/** POINT: one point object; PDMODE/PDSIZE decide how every point looks. */
export const POINT: CommandDef = {
  name: "POINT",
  aliases: ["PO"],
  summary: "Place a point object (a node to snap to), drawn in the PDMODE/PDSIZE style.",
  ribbon: { panel: "Draw", label: "Point" },
  *script(ctx) {
    yield* say(
      `Current point modes:  PDMODE=${ctx.vars.num("PDMODE")}  PDSIZE=${fmt(ctx.vars.num("PDSIZE"))}`,
    );
    const p = yield* ask({ kind: "point", prompt: "Specify a point" });
    if (p.kind !== "point") return;
    const cmd = accepted(ctx, commandOrNull(createPoint, { p: p.p, layerId: ctx.layerId() }));
    if (cmd) yield* commit(cmd);
  },
};

const MODE_HELP = "0 dot, 1 none, 2 +, 3 x, 4 tick; add 32 for a circle, 64 for a square";

/**
 * PTYPE: the reference's Point Style dialog as prompts: the style (PDMODE), then the size
 * relative to the screen (stored as a negative PDSIZE, a percentage) or in drawing units.
 */
export const PTYPE: CommandDef = {
  name: "PTYPE",
  aliases: ["DDPTYPE"],
  summary: `Set the point style (PDMODE: ${MODE_HELP}) and size (PDSIZE).`,
  ribbon: { panel: "Utilities", label: "Point Style" },
  *script(ctx) {
    let mode: number | null = null;
    while (mode === null) {
      const s = yield* ask({
        kind: "text",
        prompt: `Enter point style (${MODE_HELP})`,
        default: String(ctx.vars.num("PDMODE")),
      });
      if (s.kind !== "text") return;
      const m = Number(s.text);
      if (Number.isInteger(m) && m >= 0 && m < 128 && m % 32 <= 4) mode = m;
      else yield* say(`Requires ${MODE_HELP}.`);
    }
    const size = ctx.vars.num("PDSIZE");
    const how = yield* ask({
      kind: "keyword",
      prompt: "Set size",
      keywords: [kw("Relative to screen"), kw("Absolute units")],
      default: size > 0 ? "Absolute units" : "Relative to screen",
    });
    if (how.kind !== "keyword") return;
    const relative = how.name === "Relative to screen";
    const here = ctx.vars.get("LASTPOINT") as Vec2;
    const current = relative ? (size < 0 ? -size : 5) : size > 0 ? size : 1;
    const n = yield* ask({
      kind: "distance",
      prompt: relative ? "Specify point size in percent of the screen" : "Specify point size",
      base: here,
      default: current,
    });
    if (n.kind !== "number" || !(n.n > 0)) return;
    ctx.vars.set("PDMODE", mode);
    ctx.vars.set("PDSIZE", relative ? -n.n : n.n);
  },
};

type Line = { base: Vec2; dir: Vec2 };
const unit = (v: Vec2): Vec2 | null => {
  const l = Math.hypot(v[0], v[1]);
  return l > 0 ? [v[0] / l, v[1] / l] : null;
};
const xlineCmd = (ctx: ScriptContext, l: Line | null) =>
  l && commandOrNull(createXline, { ...l, layerId: ctx.layerId() });

/** Commit an xline per through point until Enter; `make` turns a picked point into the line. */
function* through(ctx: ScriptContext, make: (p: Vec2) => Line | null, base?: Vec2) {
  for (;;) {
    const p = yield* ask({
      kind: "point",
      prompt: "Specify through point",
      allowNone: true,
      ...(base && { base }),
      preview: (q) => xlineCmd(ctx, make(q)),
    });
    if (p.kind !== "point") return;
    const cmd = accepted(ctx, xlineCmd(ctx, make(p.p)));
    if (cmd) yield* commit(cmd);
  }
}

/** The direction of a line, xline or ray the user picks (Offset, Ang Reference). */
function* lineObject(ctx: ScriptContext): Generator<Step, Line | null, Reply> {
  for (;;) {
    const s = yield* ask({ kind: "selection", prompt: "Select a line object", single: true });
    if (s.kind !== "selection" || s.ids.length === 0) return null;
    const e = ctx.doc().entities.get(s.ids[0] as string);
    // shortcut: a polyline's straight piece is not accepted (single picks carry no pick point)
    const [p] = e ? ctx.registry.primitives(e) : [];
    if (p && (p.kind === "segment" || p.kind === "infinite")) {
      const dir = unit(sub(p.b, p.a));
      if (dir) return { base: p.a, dir };
    }
    yield* say("Object must be a line, xline or ray.");
  }
}

/** Signed distance of q from the line, positive on its left. */
const side = (l: Line, q: Vec2) => l.dir[0] * (q[1] - l.base[1]) - l.dir[1] * (q[0] - l.base[0]);
const shifted = (l: Line, d: number): Line => ({
  base: [l.base[0] - l.dir[1] * d, l.base[1] + l.dir[0] * d],
  dir: l.dir,
});

/** XLINE: infinite construction lines through points, at angles, bisecting, or offset. */
export const XLINE: CommandDef = {
  name: "XLINE",
  aliases: ["XL"],
  summary:
    "Draw infinite construction lines: through two points, Hor, Ver, at an Angle, bisecting an angle, or Offset from a line.",
  ribbon: { panel: "Draw", label: "Construction Line" },
  *script(ctx) {
    const first = yield* ask({
      kind: "point",
      prompt: "Specify a point",
      keywords: [kw("Hor"), kw("Ver"), kw("Ang"), kw("Bisect"), kw("Offset")],
    });
    if (first.kind === "point") {
      const a = first.p;
      yield* through(ctx, (q) => dirLine(a, q), a);
      return;
    }
    if (first.kind !== "keyword") return;
    switch (first.name) {
      case "Hor":
      case "Ver": {
        const dir: Vec2 = first.name === "Hor" ? [1, 0] : [0, 1];
        yield* through(ctx, (q) => ({ base: q, dir }));
        return;
      }
      case "Ang": {
        let angle: number | null = null;
        while (angle === null) {
          const a = yield* ask({
            kind: "angle",
            prompt: "Enter angle of xline (0)",
            keywords: [kw("Reference")],
            base: ctx.vars.get("LASTPOINT") as Vec2,
          });
          if (a.kind === "number") angle = a.n;
          else if (a.kind === "keyword") {
            const ref = yield* lineObject(ctx);
            if (!ref) return;
            const b = yield* ask({
              kind: "angle",
              prompt: "Enter angle of xline",
              base: ref.base,
            });
            if (b.kind !== "number") return;
            angle = Math.atan2(ref.dir[1], ref.dir[0]) + b.n;
          } else return;
        }
        const dir: Vec2 = [Math.cos(angle), Math.sin(angle)];
        yield* through(ctx, (q) => ({ base: q, dir }));
        return;
      }
      case "Bisect": {
        const v = yield* ask({ kind: "point", prompt: "Specify angle vertex point" });
        if (v.kind !== "point") return;
        const s = yield* ask({ kind: "point", prompt: "Specify angle start point", base: v.p });
        if (s.kind !== "point") return;
        const u = unit(sub(s.p, v.p));
        if (!u) return;
        for (;;) {
          const bisect = (q: Vec2): Line | null => {
            const w = unit(sub(q, v.p));
            if (!w) return null;
            // opposite rays bisect at a right angle (to the left of the start direction)
            const d = unit([u[0] + w[0], u[1] + w[1]]) ?? ([-u[1], u[0]] as Vec2);
            return { base: v.p, dir: d };
          };
          const e = yield* ask({
            kind: "point",
            prompt: "Specify angle end point",
            allowNone: true,
            base: v.p,
            preview: (q) => xlineCmd(ctx, bisect(q)),
          });
          if (e.kind !== "point") return;
          const cmd = accepted(ctx, xlineCmd(ctx, bisect(e.p)));
          if (cmd) yield* commit(cmd);
        }
      }
      case "Offset": {
        const remembered = ctx.vars.num("OFFSETDIST");
        const d = yield* ask({
          kind: "distance",
          prompt: "Specify offset distance",
          keywords: [kw("Through")],
          base: ctx.vars.get("LASTPOINT") as Vec2,
          ...(remembered > 0
            ? { default: remembered }
            : { allowNone: true, defaultText: "Through" }),
        });
        const dist = d.kind === "number" && d.n > 0 ? d.n : null;
        if (d.kind === "number" && !dist) return;
        if (d.kind !== "number" && d.kind !== "keyword" && d.kind !== "none") return;
        if (dist) ctx.vars.set("OFFSETDIST", dist);
        for (;;) {
          const l = yield* lineObject(ctx);
          if (!l) return;
          const make = (q: Vec2): Line =>
            dist ? shifted(l, Math.sign(side(l, q)) * dist) : { base: q, dir: l.dir };
          const q = yield* ask({
            kind: "point",
            prompt: dist ? "Specify side to offset" : "Specify through point",
            preview: (p) => xlineCmd(ctx, make(p)),
          });
          if (q.kind !== "point") return;
          if (dist && side(l, q.p) === 0) continue;
          const cmd = accepted(ctx, xlineCmd(ctx, make(q.p)));
          if (cmd) yield* commit(cmd);
        }
      }
    }
  },
};

/** The line from a towards q, or null when q is a. */
const dirLine = (a: Vec2, q: Vec2): Line | null => {
  const dir = unit(sub(q, a));
  return dir && { base: a, dir };
};

/** RAY: half-lines from a start point through each point given, until Enter. */
export const RAY: CommandDef = {
  name: "RAY",
  aliases: [],
  summary: "Draw half-infinite construction lines from a start point through each point given.",
  ribbon: { panel: "Draw", label: "Ray" },
  *script(ctx) {
    const s = yield* ask({ kind: "point", prompt: "Specify start point" });
    if (s.kind !== "point") return;
    const cmd = (q: Vec2) => {
      const l = dirLine(s.p, q);
      return l && commandOrNull(createRay, { ...l, layerId: ctx.layerId() });
    };
    for (;;) {
      const q = yield* ask({
        kind: "point",
        prompt: "Specify through point",
        allowNone: true,
        base: s.p,
        preview: cmd,
      });
      if (q.kind !== "point") return;
      const c = accepted(ctx, cmd(q.p));
      if (c) yield* commit(c);
    }
  },
};
