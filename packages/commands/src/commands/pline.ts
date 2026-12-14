import { createPolyline } from "@cadweb/engine";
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
import { formatNumber, kw } from "../prompt";
import type { Answer, CommandDef, Reply, Step } from "../runtime";
import { accepted, ask, commit, say } from "../script";

/** One drawn piece: from pts[i] to the next point, bent by `bulge`, `w` its start and end width. */
type Seg = { readonly bulge: number; readonly w: readonly [number, number] };
/** An arc piece's bulge and the direction leaving its end. */
type Bent = { readonly end: Vec2; readonly bulge: number; readonly dir: number };

const at = (a: ArcDef, t: number): Vec2 => [a.c[0] + a.r * Math.cos(t), a.c[1] + a.r * Math.sin(t)];

/**
 * An arc from `s` (the solvers store it counter-clockwise) as a polyline piece: the bulge is
 * tan(sweep / 4), negative when it runs clockwise from s, and the direction leaving its far end.
 */
export const bend = (a: ArcDef | null, s: Vec2): Bent | null => {
  if (!a) return null;
  const sweep = (((a.end - a.start) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) || 2 * Math.PI;
  const ccw = distance(at(a, a.start), s) <= distance(at(a, a.end), s);
  return ccw
    ? { end: at(a, a.end), bulge: Math.tan(sweep / 4), dir: a.end + Math.PI / 2 }
    : { end: at(a, a.start), bulge: -Math.tan(sweep / 4), dir: a.start - Math.PI / 2 };
};

const UNDO = kw("Undo");
const WIDTH = kw("Width");
const HALF = kw("Halfwidth");

/**
 * PLINE: one polyline of straight and arc pieces, each with a start and end width; `Arc` mode
 * with Angle, CEnter, CLose, Direction, Line, Radius, Second pt; `Halfwidth`, `Width` (the end
 * width carries on, PLINEWID remembers it), `Length` (along the last direction), `Undo`, `Close`.
 * A click back on the start point closes it in line mode (kept from Part 2).
 * shortcut: a first arc piece starts along +X; the reference uses the last object's direction.
 */
export const PLINE: CommandDef = {
  name: "PLINE",
  aliases: ["PL", "POLYLINE"],
  summary:
    "Draw a polyline: one entity of connected straight and arc segments, optionally wide or tapered.",
  ribbon: { panel: "Draw", label: "Polyline" },
  *script(ctx) {
    const pts: Vec2[] = [];
    const segs: Seg[] = [];
    let w: [number, number] = [ctx.vars.num("PLINEWID"), ctx.vars.num("PLINEWID")];
    let arcMode = false;
    // unit direction leaving each point (after the segment that ends there): vectors, so a
    // straight Length lands exactly (cos(π/2) is not 0)
    const dirs: Vec2[] = [];
    const prec = ctx.vars.num("LUPREC");

    const build = (extra: Seg[], more: Vec2[], closed: boolean) => {
      const all = [...pts, ...more];
      const s = [...segs, ...extra];
      const pad = (k: number): Seg => s[k] ?? { bulge: 0, w: [0, 0] };
      return commandOrNull(createPolyline, {
        pts: all,
        closed,
        bulges: all.map((_, k) => pad(k).bulge),
        widths: all.map((_, k): [number, number] => [pad(k).w[0], pad(k).w[1]]),
        layerId: ctx.layerId(),
      });
    };
    const last = () => pts.at(-1) as Vec2;
    const unit = (): Vec2 => dirs.at(-1) ?? [1, 0];
    const dir = () => Math.atan2(unit()[1], unit()[0]);
    const add = (p: Vec2, bulge: number, d: Vec2) => {
      segs.push({ bulge, w });
      pts.push(p);
      dirs.push(d);
      w = [w[1], w[1]]; // the end width carries on
    };
    const addArc = (b: Bent | null) => {
      if (b) add(b.end, b.bulge, [Math.cos(b.dir), Math.sin(b.dir)]);
      return b !== null;
    };
    const finish = function* (closed: boolean): Generator<Step, boolean, Reply> {
      const cmd = pts.length >= 2 ? accepted(ctx, build([], [], closed)) : null;
      if (!cmd) return false;
      return yield* commit(cmd);
    };
    /** A closing piece keeps the current width (the sabotage "loses width on Close"). */
    const close = function* (b: number): Generator<Step, boolean, Reply> {
      segs.push({ bulge: b, w });
      if (yield* finish(true)) return true;
      segs.pop();
      return false;
    };
    const widthAsk = function* (half: boolean): Generator<Step, void, Reply> {
      const name = half ? "half-width" : "width";
      const k = half ? 2 : 1;
      const a = yield* ask({
        kind: "distance",
        prompt: `Specify starting ${name}`,
        base: last(),
        default: w[0] / k,
      });
      if (a.kind !== "number" || a.n < 0) return;
      const b = yield* ask({
        kind: "distance",
        prompt: `Specify ending ${name}`,
        base: last(),
        default: a.n,
      });
      if (b.kind !== "number" || b.n < 0) return;
      w = [a.n * k, b.n * k];
      ctx.vars.set("PLINEWID", b.n * k);
    };
    const angleOf = (a: Answer) => (a.kind === "number" ? a.n : null);

    for (;;) {
      if (pts.length === 0) {
        const s = yield* ask({ kind: "point", prompt: "Specify start point" });
        if (s.kind !== "point") continue;
        pts.push(s.p);
        yield* say(`Current line-width is ${formatNumber(w[0], prec)}`);
        continue;
      }
      const n = segs.length;
      if (!arcMode) {
        const a = yield* ask({
          kind: "point",
          prompt: "Specify next point",
          keywords: [kw("Arc"), ...(n >= 2 ? [kw("Close")] : []), HALF, kw("Length"), UNDO, WIDTH],
          allowNone: true,
          base: last(),
          preview: (p) =>
            n >= 2 && distance(p, pts[0] as Vec2) <= ctx.tolerance()
              ? build([{ bulge: 0, w }], [], true)
              : build([{ bulge: 0, w }], [p], false),
        });
        if (a.kind === "none") {
          yield* finish(false);
          return;
        }
        if (a.kind === "point") {
          if (n >= 2 && distance(a.p, pts[0] as Vec2) <= ctx.tolerance()) {
            if (yield* close(0)) return;
            continue;
          }
          const p = last();
          const len = distance(p, a.p);
          if (len > 0) add(a.p, 0, [(a.p[0] - p[0]) / len, (a.p[1] - p[1]) / len]); // a double click adds nothing
          continue;
        }
        if (a.kind !== "keyword") continue;
        if (a.name === "Arc") arcMode = true;
        else if (a.name === "Close") {
          if (yield* close(0)) return;
        } else if (a.name === "Length") {
          const l = yield* ask({
            kind: "distance",
            prompt: "Specify length of line",
            base: last(),
          });
          if (l.kind === "number" && l.n > 0) {
            const p = last();
            const u = unit();
            add([p[0] + l.n * u[0], p[1] + l.n * u[1]], 0, u);
          }
        } else if (a.name === "Undo") undo();
        else yield* widthAsk(a.name === "Halfwidth");
        continue;
      }

      // arc mode
      const p0 = last();
      const tangent = (p: Vec2) => bend(arcStartEndDirection(p0, p, dir()), p0);
      const a = yield* ask({
        kind: "point",
        prompt: "Specify endpoint of arc (hold Ctrl to switch direction)",
        keywords: [
          kw("Angle"),
          kw("CEnter"),
          ...(n >= 1 ? [kw("CLose")] : []),
          kw("Direction"),
          HALF,
          kw("Line"),
          kw("Radius"),
          kw("Second pt"),
          UNDO,
          WIDTH,
        ],
        allowNone: true,
        base: p0,
        preview: (p) => {
          const b = tangent(p);
          return b && build([{ bulge: b.bulge, w }], [b.end], false);
        },
      });
      if (a.kind === "none") {
        yield* finish(false);
        return;
      }
      if (a.kind === "point") {
        if (!addArc(tangent(a.p))) yield* say("Arc does not exist.");
        continue;
      }
      if (a.kind !== "keyword") continue;
      const fail = () => say("Arc does not exist.");
      switch (a.name) {
        case "Line":
          arcMode = false;
          break;
        case "CLose": {
          const b = bend(arcStartEndDirection(p0, pts[0] as Vec2, dir()), p0);
          if (b && (yield* close(b.bulge))) return;
          if (!b) yield* fail();
          break;
        }
        case "Undo":
          undo();
          arcMode = arcMode && pts.length > 0;
          break;
        case "Width":
        case "Halfwidth":
          yield* widthAsk(a.name === "Halfwidth");
          break;
        case "Second pt": {
          const m = yield* ask({ kind: "point", prompt: "Specify second point on arc", base: p0 });
          if (m.kind !== "point") break;
          const e = yield* ask({
            kind: "point",
            prompt: "Specify end point of arc",
            base: m.p,
            preview: (p) => {
              const b = bend(arc3P(p0, m.p, p), p0);
              return b && build([{ bulge: b.bulge, w }], [b.end], false);
            },
          });
          if (e.kind === "point" && !addArc(bend(arc3P(p0, m.p, e.p), p0))) yield* fail();
          break;
        }
        case "Direction": {
          const d = yield* ask({
            kind: "angle",
            prompt: "Specify the tangent direction for the start point of arc",
            base: p0,
          });
          if (d.kind !== "number") break;
          const e = yield* ask({
            kind: "point",
            prompt: "Specify endpoint of the arc (hold Ctrl to switch direction)",
            base: p0,
          });
          if (e.kind === "point" && !addArc(bend(arcStartEndDirection(p0, e.p, d.n), p0)))
            yield* fail();
          break;
        }
        case "CEnter": {
          const c = yield* ask({ kind: "point", prompt: "Specify center point of arc", base: p0 });
          if (c.kind !== "point") break;
          const e = yield* ask({
            kind: "point",
            prompt: "Specify endpoint of arc (hold Ctrl to switch direction)",
            keywords: [kw("Angle"), kw("Length")],
            base: c.p,
          });
          let def: ArcDef | null = null;
          if (e.kind === "point") def = arcStartCenterEnd(p0, c.p, e.p);
          else if (e.kind === "keyword" && e.name === "Angle") {
            const g = angleOf(
              yield* ask({ kind: "angle", prompt: "Specify included angle", base: c.p }),
            );
            def = g === null ? null : arcStartCenterAngle(p0, c.p, g);
          } else if (e.kind === "keyword") {
            const l = yield* ask({ kind: "distance", prompt: "Specify length of chord", base: p0 });
            def = l.kind === "number" ? arcStartCenterLength(p0, c.p, l.n) : null;
          }
          if (!addArc(bend(def, p0))) yield* fail();
          break;
        }
        case "Angle": {
          const g = angleOf(
            yield* ask({ kind: "angle", prompt: "Specify included angle", base: p0 }),
          );
          if (g === null) break;
          const e = yield* ask({
            kind: "point",
            prompt: "Specify endpoint of arc (hold Ctrl to switch direction)",
            keywords: [kw("CEnter"), kw("Radius")],
            base: p0,
            preview: (p) => {
              const b = bend(arcStartEndAngle(p0, p, g), p0);
              return b && build([{ bulge: b.bulge, w }], [b.end], false);
            },
          });
          let def: ArcDef | null = null;
          if (e.kind === "point") def = arcStartEndAngle(p0, e.p, g);
          else if (e.kind === "keyword" && e.name === "CEnter") {
            const c = yield* ask({
              kind: "point",
              prompt: "Specify center point of arc",
              base: p0,
            });
            def = c.kind === "point" ? arcStartCenterAngle(p0, c.p, g) : null;
          } else if (e.kind === "keyword") {
            const r = yield* ask({ kind: "distance", prompt: "Specify radius of arc", base: p0 });
            const chord = yield* ask({
              kind: "angle",
              prompt: "Specify direction of chord for arc",
              base: p0,
            });
            if (r.kind === "number" && chord.kind === "number") {
              const len = 2 * r.n * Math.sin(Math.abs(g) / 2);
              const end: Vec2 = [p0[0] + len * Math.cos(chord.n), p0[1] + len * Math.sin(chord.n)];
              def = arcStartEndAngle(p0, end, g);
            }
          }
          if (!addArc(bend(def, p0))) yield* fail();
          break;
        }
        case "Radius": {
          const r = yield* ask({ kind: "distance", prompt: "Specify radius of arc", base: p0 });
          if (r.kind !== "number") break;
          const e = yield* ask({
            kind: "point",
            prompt: "Specify endpoint of arc (hold Ctrl to switch direction)",
            keywords: [kw("Angle")],
            base: p0,
          });
          let def: ArcDef | null = null;
          if (e.kind === "point") def = arcStartEndRadius(p0, e.p, r.n);
          else if (e.kind === "keyword") {
            const g = angleOf(
              yield* ask({ kind: "angle", prompt: "Specify included angle", base: p0 }),
            );
            const chord = yield* ask({
              kind: "angle",
              prompt: "Specify direction of chord for arc",
              base: p0,
            });
            if (g !== null && chord.kind === "number") {
              const len = 2 * r.n * Math.sin(Math.abs(g) / 2);
              const end: Vec2 = [p0[0] + len * Math.cos(chord.n), p0[1] + len * Math.sin(chord.n)];
              def = arcStartEndAngle(p0, end, g);
            }
          }
          if (!addArc(bend(def, p0))) yield* fail();
          break;
        }
      }
    }

    /**
     * Takes back the last segment; with none left, the start point (so the toolbar's undo, which
     * sends this option, never loops on a do-nothing Undo: found by the editor fuzz test).
     */
    function undo(): void {
      if (segs.length > 0) {
        segs.pop();
        dirs.pop();
      }
      pts.pop();
    }
  },
};
