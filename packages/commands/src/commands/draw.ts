import { createCircle, createLine, createPolyline, createRectangle } from "@cadweb/engine";
import { circumcircle, distance, distanceToPrimitive, type Vec2 } from "@cadweb/geometry";
import { circleTtr, circleTtt, type Tangent, tangentObject } from "../draw/solvers";
import { commandOrNull } from "../dry-run";
import { kw } from "../prompt";
import type { Answer, CommandDef, ScriptContext } from "../runtime";
import { accepted, ask, commit, say } from "../script";
import { lastEnd, tangentLine } from "./arc";

const UNDO = kw("Undo");
const CLOSE = kw("Close");

const lineCmd = (ctx: ScriptContext, a: Vec2, b: Vec2) =>
  commandOrNull(createLine, { a, b, layerId: ctx.layerId() });

/**
 * LINE: one line per segment, each committed as it is drawn (so `Undo` inside the command is an
 * ordinary undo), until Enter. `Close` after two segments, `Undo` takes the last one back, and
 * Undo before any segment drops the first point.
 */
export const LINE: CommandDef = {
  name: "LINE",
  aliases: ["L"],
  summary: "Draw straight line segments, each one a separate line.",
  ribbon: { panel: "Draw", label: "Line" },
  *script(ctx) {
    const pts: Vec2[] = [];
    for (;;) {
      if (pts.length === 0) {
        const a = yield* ask({ kind: "point", prompt: "Specify first point", allowNone: true });
        if (a.kind === "point") pts.push(a.p);
        if (a.kind !== "none") continue;
        // Enter: continue from the last line or arc; after an arc, tangent to it
        const last = lastEnd(ctx);
        if (!last) {
          yield* say("No line or arc to continue.");
          return;
        }
        pts.push(last.point);
        if (!last.arc) continue;
        const len = yield* ask({
          kind: "distance",
          prompt: "Specify length of line",
          base: last.point,
          preview: (p) => tangentLine(ctx, last.point, last.dir, distance(last.point, p)),
        });
        if (len.kind !== "number") return;
        const cmd = accepted(ctx, tangentLine(ctx, last.point, last.dir, len.n));
        if (!cmd || !(yield* commit(cmd))) return;
        const b = last.point;
        pts.push([b[0] + len.n * Math.cos(last.dir), b[1] + len.n * Math.sin(last.dir)]);
        continue;
      }
      const from = pts.at(-1) as Vec2;
      const segments = pts.length - 1;
      const a = yield* ask({
        kind: "point",
        prompt: "Specify next point",
        keywords: segments >= 2 ? [CLOSE, UNDO] : [UNDO],
        allowNone: true,
        base: from,
        preview: (p) => lineCmd(ctx, from, p),
      });
      if (a.kind === "none") return;
      if (a.kind === "keyword" && a.name === "Undo") {
        if (segments > 0) yield { kind: "undoOwn" };
        pts.pop();
        continue;
      }
      if (a.kind === "keyword" && a.name === "Close") {
        const cmd = accepted(ctx, lineCmd(ctx, from, pts[0] as Vec2));
        if (cmd) yield* commit(cmd);
        return;
      }
      if (a.kind !== "point") continue;
      // A deferred tangent/perpendicular start is known only now (Step 24).
      if (a.from && segments === 0) pts[0] = a.from;
      const start = pts.at(-1) as Vec2;
      const cmd = accepted(ctx, lineCmd(ctx, start, a.p));
      if (cmd && (yield* commit(cmd))) pts.push(a.p); // a zero-length segment is ignored
    }
  },
};

const circleCmd = (ctx: ScriptContext, c: Vec2, r: number) =>
  commandOrNull(createCircle, { c, r, layerId: ctx.layerId() });

const mid = (a: Vec2, b: Vec2): Vec2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

/**
 * The object a pick names, as "tangent to" sees it: the TAN snap's entity if there was one, else
 * the nearest object within the pick tolerance (any distance headless, where there is no cursor).
 * shortcut: scans every entity; move onto the spatial index if picks at 100k get slow.
 */
const objectAt = (ctx: ScriptContext, a: Extract<Answer, { kind: "point" }>): Tangent | null => {
  const doc = ctx.doc();
  const tol = ctx.tolerance() > 0 ? ctx.tolerance() : Number.POSITIVE_INFINITY;
  const only = a.on && doc.entities.get(a.on.ref);
  let best: Tangent | null = null;
  let bd = Number.POSITIVE_INFINITY;
  for (const e of only ? [only] : doc.entities.values())
    for (const p of ctx.registry.primitives(e)) {
      const t = tangentObject(p);
      const d = distanceToPrimitive(a.p, p);
      if (t && d <= tol && d < bd) {
        bd = d;
        best = t;
      }
    }
  return best;
};

const NO_CIRCLE = "Circle does not exist.";

/**
 * CIRCLE: centre and radius (or `Diameter`), `2P`, `3P`, `Ttr`. A 3P point picked with TAN is
 * tangent to its object (the ribbon's Tan, Tan, Tan). Remembers the radius in CIRCLERAD.
 */
export const CIRCLE: CommandDef = {
  name: "CIRCLE",
  aliases: ["C"],
  summary: "Draw a circle by centre and radius or diameter, two points or three points.",
  ribbon: {
    panel: "Draw",
    label: "Circle",
    variants: [
      { label: "Center, Radius", answers: [] },
      { label: "2-Point", answers: ["2P"] },
      { label: "3-Point", answers: ["3P"] },
      { label: "Tan, Tan, Radius", answers: ["T"] },
      // `\\` waits for the user's pick, as a menu macro does
      { label: "Tan, Tan, Tan", answers: ["3P", "_TAN", "\\", "_TAN", "\\", "_TAN"] },
    ],
  },
  *script(ctx) {
    for (;;) {
      const first = yield* ask({
        kind: "point",
        prompt: "Specify center point for circle",
        keywords: [kw("3P"), kw("2P"), kw("Ttr (tan tan radius)")],
      });
      if (first.kind === "keyword" && first.name.startsWith("Ttr")) {
        const picks: { t: Tangent; p: Vec2 }[] = [];
        for (const nth of ["first", "second"]) {
          for (;;) {
            const q = yield* ask({
              kind: "point",
              prompt: `Specify point on object for ${nth} tangent of circle`,
              objects: true,
            });
            if (q.kind !== "point") continue;
            const t = objectAt(ctx, q);
            if (t) {
              picks.push({ t, p: q.p });
              break;
            }
            yield* say("No object found there: pick a line, circle or arc.");
          }
        }
        const remembered = ctx.vars.num("CIRCLERAD");
        const [p1, p2] = picks as [{ t: Tangent; p: Vec2 }, { t: Tangent; p: Vec2 }];
        const r = yield* ask({
          kind: "distance",
          prompt: "Specify radius of circle",
          base: p2.p,
          ...(remembered > 0 && { default: remembered }),
        });
        if (r.kind !== "number") return;
        const c = circleTtr(p1.t, p1.p, p2.t, p2.p, r.n);
        const cmd = c && accepted(ctx, circleCmd(ctx, c.c, c.r));
        if (cmd && (yield* commit(cmd))) ctx.vars.set("CIRCLERAD", r.n);
        else yield* say(NO_CIRCLE);
        return;
      }
      if (first.kind === "keyword" && first.name === "2P") {
        const p = yield* ask({
          kind: "point",
          prompt: "Specify first end point of circle's diameter",
        });
        if (p.kind !== "point") continue;
        for (;;) {
          const q = yield* ask({
            kind: "point",
            prompt: "Specify second end point of circle's diameter",
            base: p.p,
            preview: (x) => circleCmd(ctx, mid(p.p, x), distance(p.p, x) / 2),
          });
          if (q.kind !== "point") continue;
          const cmd = accepted(ctx, circleCmd(ctx, mid(p.p, q.p), distance(p.p, q.p) / 2));
          if (cmd && (yield* commit(cmd))) return;
        }
      }
      if (first.kind === "keyword" && first.name === "3P") {
        const pts: Vec2[] = [];
        // a TAN pick: tangent to its object; a plain point is a circle of radius 0 through it
        const objs: Tangent[] = [];
        const names = ["first", "second", "third"];
        while (pts.length < 3) {
          const [a, b] = pts;
          const q = yield* ask({
            kind: "point",
            prompt: `Specify ${names[pts.length]} point on circle`,
            objects: true,
            ...(a &&
              b &&
              objs.every((o) => o.kind === "circle" && o.r === 0) && {
                preview: (x: Vec2) => {
                  const cc = circumcircle(a, b, x);
                  return cc && circleCmd(ctx, cc.c, cc.r);
                },
              }),
          });
          if (q.kind !== "point") continue;
          const t = q.on ? objectAt(ctx, q) : null;
          objs.push(t ?? { kind: "circle", c: q.p, r: 0 });
          if (pts.length < 2) {
            pts.push(q.p);
            continue;
          }
          const cc = objs.some((o) => o.kind === "line" || o.r > 0)
            ? circleTtt(objs as [Tangent, Tangent, Tangent], [pts[0] as Vec2, pts[1] as Vec2, q.p])
            : circumcircle(pts[0] as Vec2, pts[1] as Vec2, q.p);
          const cmd = cc && accepted(ctx, circleCmd(ctx, cc.c, cc.r));
          if (cmd && (yield* commit(cmd))) return;
          objs.pop(); // the third pick again
          yield* say(NO_CIRCLE);
        }
        return;
      }
      if (first.kind !== "point") continue;
      const c = first.p;
      const remembered = ctx.vars.num("CIRCLERAD");
      let diameter = false;
      for (;;) {
        const def = remembered > 0 ? (diameter ? 2 * remembered : remembered) : undefined;
        const a = yield* ask({
          kind: "distance",
          prompt: diameter ? "Specify diameter of circle" : "Specify radius of circle",
          keywords: diameter ? [] : [kw("Diameter")],
          base: c,
          ...(def !== undefined && { default: def }),
          preview: (x) => circleCmd(ctx, c, diameter ? distance(c, x) / 2 : distance(c, x)),
        });
        if (a.kind === "keyword") {
          diameter = true;
          continue;
        }
        if (a.kind !== "number") continue;
        const r = diameter ? a.n / 2 : a.n;
        const cmd = accepted(ctx, circleCmd(ctx, c, r));
        if (!cmd) {
          yield* say("Value must be positive and nonzero.");
          continue;
        }
        if (yield* commit(cmd)) {
          ctx.vars.set("CIRCLERAD", r);
          return;
        }
      }
    }
  },
};

/** RECTANG: two opposite corners, sent unchanged as the command's arguments. */
export const RECTANG: CommandDef = {
  name: "RECTANG",
  aliases: ["REC", "RECTANGLE"],
  summary: "Draw a rectangle from two opposite corners.",
  ribbon: { panel: "Draw", label: "Rectangle" },
  *script(ctx) {
    const rect = (a: Vec2, b: Vec2) =>
      commandOrNull(createRectangle, { a, b, layerId: ctx.layerId() });
    for (;;) {
      const a = yield* ask({ kind: "point", prompt: "Specify first corner point" });
      if (a.kind !== "point") continue;
      for (;;) {
        const b = yield* ask({
          kind: "point",
          prompt: "Specify other corner point",
          base: a.p,
          preview: (p) => rect(a.p, p),
        });
        if (b.kind !== "point") continue;
        const cmd = accepted(ctx, rect(a.p, b.p));
        if (cmd && (yield* commit(cmd))) return; // a flat rectangle is ignored
      }
    }
  },
};

/**
 * PLINE: vertices until Enter (open) or `Close`. One polyline, committed at the end. A click back
 * on the start point also closes it (instead of a zero-length closing edge): kept from Part 2, a
 * difference from the reference listed in the parity report.
 */
export const PLINE: CommandDef = {
  name: "PLINE",
  aliases: ["PL", "POLYLINE"],
  summary: "Draw a polyline: one entity made of connected segments.",
  ribbon: { panel: "Draw", label: "Polyline" },
  *script(ctx) {
    const pl = (pts: Vec2[], closed: boolean) =>
      commandOrNull(createPolyline, { pts, closed, layerId: ctx.layerId() });
    const closesAt = (pts: Vec2[], p: Vec2) =>
      pts.length >= 3 && distance(p, pts[0] as Vec2) <= ctx.tolerance();
    const pts: Vec2[] = [];
    for (;;) {
      if (pts.length === 0) {
        const a = yield* ask({ kind: "point", prompt: "Specify start point" });
        if (a.kind === "point") pts.push(a.p);
        continue;
      }
      const a = yield* ask({
        kind: "point",
        prompt: "Specify next point",
        keywords: pts.length >= 3 ? [CLOSE, UNDO] : [UNDO],
        allowNone: true,
        base: pts.at(-1),
        preview: (p) => (closesAt(pts, p) ? pl(pts, true) : pl([...pts, p], false)),
      });
      const finish = (closed: boolean) => accepted(ctx, pl([...pts], closed));
      if (a.kind === "none") {
        const cmd = pts.length >= 2 ? finish(false) : null;
        if (cmd) yield* commit(cmd);
        return;
      }
      if (a.kind === "keyword" && a.name === "Undo") {
        pts.pop();
        continue;
      }
      if (a.kind === "keyword" && a.name === "Close") {
        const cmd = finish(true);
        if (cmd && (yield* commit(cmd))) return;
        continue;
      }
      if (a.kind !== "point") continue;
      if (closesAt(pts, a.p)) {
        const cmd = finish(true);
        if (cmd && (yield* commit(cmd))) return;
        continue;
      }
      const last = pts.at(-1) as Vec2;
      if (last[0] !== a.p[0] || last[1] !== a.p[1]) pts.push(a.p); // a double click adds nothing
    }
  },
};
