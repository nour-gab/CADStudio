import type { Entity } from "@cadweb/doc-model";
import { replaceEntities } from "@cadweb/engine";
import type { Primitive, Vec2 } from "@cadweb/geometry";
import { commandOrNull } from "../dry-run";
import { editableIds } from "../editable";
import {
  type Curve,
  curveOf,
  keptSpans,
  paramNear,
  type Shape,
  shapeOf,
  shapesOf,
} from "../modify/curves";
import { join } from "../modify/join";
import { kw } from "../prompt";
import type { CommandDef, Reply, ScriptContext, Step } from "../runtime";
import { accepted, ask, commit, say } from "../script";
import { objects } from "./modify";

/*
 * Step 27 part 3: BREAK, BREAKATPOINT, JOIN, EXPLODE. Each is one `entity.replace`: the piece
 * that stays (or the joined whole) keeps the source's id, layer and properties.
 */

const EPS = 1e-9;

/** `Select object:` as a pick (no snap): the object and where it was picked; null on Esc. */
function* pickObject(
  ctx: ScriptContext,
  prompt: string,
): Generator<Step, { id: string; p: Vec2 } | null, Reply> {
  for (;;) {
    const a = yield* ask({ kind: "point", prompt, pick: true });
    if (a.kind !== "point") return null;
    const id = ctx.pickAt(a.p);
    if (id && editableIds([id], ctx.doc()).length === 1) return { id, p: a.p };
  }
}

/**
 * The shapes left after breaking the curve between parameters a and b (the same: break at that
 * point). A closed curve loses the part from a forward to b (a circle: counter-clockwise), as in
 * the reference; an open one the part between them. A string: why not.
 */
const broken = (c: Curve, a: number, b: number): Shape[] | string => {
  if (Math.abs(a - b) <= EPS) {
    if (c.closed) return "Arc cannot be full 360 degrees.";
    if (a <= c.lo + EPS || a >= c.hi - EPS) return []; // at an end: nothing to break
    return shapesOf(c, [
      [c.lo, a],
      [a, c.hi],
    ]);
  }
  if (c.closed) {
    const kept = keptSpans(c, [Math.min(a, b), Math.max(a, b)], (u0) => Math.abs(u0 - a) <= EPS);
    return Array.isArray(kept) ? shapesOf(c, kept) : [];
  }
  const [lo, hi] = [Math.min(a, b), Math.max(a, b)];
  const kept = keptSpans(c, [lo, hi], (u0, u1) => u0 >= lo - EPS && u1 <= hi + EPS);
  return Array.isArray(kept) ? shapesOf(c, kept) : [];
};

function* breakAt(
  ctx: ScriptContext,
  id: string,
  p1: Vec2,
  p2: Vec2,
): Generator<Step, void, Reply> {
  const c = curveOf(ctx.registry, ctx.doc().entities.get(id) as Entity);
  if (!c) {
    yield* say("Cannot break that object.");
    return;
  }
  const shapes = broken(c, paramNear(c, p1), paramNear(c, p2));
  if (typeof shapes === "string") {
    yield* say(shapes);
    return;
  }
  if (shapes.length === 0 && Math.abs(paramNear(c, p1) - paramNear(c, p2)) <= EPS) return;
  const cmd = accepted(ctx, commandOrNull(replaceEntities, { changes: [{ id, with: shapes }] }));
  if (cmd) yield* commit(cmd);
}

export const BREAK: CommandDef = {
  name: "BREAK",
  aliases: ["BR"],
  summary: "Break an object between two points (the pick is the first unless First point is used).",
  ribbon: { panel: "Modify", label: "Break" },
  *script(ctx) {
    const o = yield* pickObject(ctx, "Select object");
    if (!o) return;
    let first = o.p;
    const a = yield* ask({
      kind: "point",
      prompt: "Specify second break point",
      keywords: [kw("First point")],
      base: first,
    });
    let second: Vec2;
    if (a.kind === "keyword") {
      const f = yield* ask({ kind: "point", prompt: "Specify first break point" });
      if (f.kind !== "point") return;
      first = f.p;
      const s = yield* ask({ kind: "point", prompt: "Specify second break point", base: first });
      if (s.kind !== "point") return;
      second = s.p;
    } else if (a.kind === "point") second = a.p;
    else return;
    yield* breakAt(ctx, o.id, first, second);
  },
};

export const BREAKATPOINT: CommandDef = {
  name: "BREAKATPOINT",
  aliases: [],
  summary: "Break an object into two at a point.",
  ribbon: { panel: "Modify", label: "Break at Point" },
  *script(ctx) {
    const o = yield* pickObject(ctx, "Select object");
    if (!o) return;
    const b = yield* ask({ kind: "point", prompt: "Specify break point" });
    if (b.kind === "point") yield* breakAt(ctx, o.id, b.p, b.p);
  },
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export const JOIN: CommandDef = {
  name: "JOIN",
  aliases: ["J"],
  summary:
    "Join lines, arcs and polylines end to end into one object (collinear lines and arcs on one circle even with gaps).",
  ribbon: { panel: "Modify", label: "Join" },
  *script(ctx) {
    let ids = ctx.vars.num("PICKFIRST") === 1 ? [...ctx.selection()] : [];
    if (ids.length > 0) yield { kind: "previous", ids };
    else {
      const a = yield* ask({
        kind: "selection",
        prompt: "Select source object or multiple objects to join at once",
      });
      if (a.kind !== "selection" || a.ids.length === 0) return;
      ids = [...a.ids];
    }
    const doc = () => ctx.doc();
    if (ids.length === 1) {
      const src = doc().entities.get(ids[0] as string);
      const arc = src?.type === "arc";
      const b = yield* ask({
        kind: "selection",
        prompt: arc ? "Select arcs to join to source" : "Select objects to join",
        ...(arc && { keywords: [kw("cLose")] }),
      });
      if (b.kind === "keyword" && src?.type === "arc") {
        const cmd = accepted(
          ctx,
          commandOrNull(replaceEntities, {
            changes: [{ id: src.id, with: [{ type: "circle", c: src.c, r: src.r }] }],
          }),
        );
        if (cmd && (yield* commit(cmd))) yield* say("Arc converted to a circle.");
        return;
      }
      if (b.kind !== "selection") return;
      ids = [...ids, ...b.ids.filter((id) => id !== ids[0])];
    }
    const editable = editableIds(ids, doc());
    const r = join(
      ctx.registry,
      editable.map((id) => doc().entities.get(id) as Entity),
    );
    const joined = r.changes.length;
    if (joined === 0) {
      yield* say("0 objects joined.");
      return;
    }
    const cmd = accepted(ctx, commandOrNull(replaceEntities, { changes: r.changes }));
    if (!cmd || !(yield* commit(cmd))) return;
    const { lines, arcs, polylines } = r.into;
    if (arcs + polylines === 0)
      yield* say(`${plural(joined, "line")} joined into ${plural(lines, "line")}`);
    else if (lines + polylines === 0)
      yield* say(`${plural(joined, "arc")} joined into ${plural(arcs, "arc")}`);
    else if (lines + arcs === 0)
      yield* say(`${plural(joined, "object")} converted to ${plural(polylines, "polyline")}`);
    else
      yield* say(
        `${plural(joined, "object")} joined into ${plural(lines + arcs + polylines, "object")}`,
      );
    const left = ids.length - joined;
    if (left > 0) yield* say(`${plural(left, "object")} discarded from the operation`);
  },
};

export const EXPLODE: CommandDef = {
  name: "EXPLODE",
  aliases: ["X"],
  summary: "Break polylines into their lines and arcs (widths are lost).",
  ribbon: { panel: "Modify", label: "Explode" },
  *script(ctx) {
    const ids = yield* objects(ctx);
    if (ids.length === 0) return;
    const changes: { id: string; with: Shape[] }[] = [];
    let wide = false;
    for (const id of ids) {
      const e = ctx.doc().entities.get(id) as Entity;
      // shortcut: polylines only; blocks, dimensions and hatches explode when they exist (Part 4)
      if (e.type !== "polyline") continue;
      wide ||= e.widths?.some(([a, b]) => a > 0 || b > 0) ?? false;
      changes.push({ id, with: ctx.registry.primitives(e).map((p: Primitive) => shapeOf(p)) });
    }
    const left = ids.length - changes.length;
    if (changes.length > 0) {
      const cmd = accepted(ctx, commandOrNull(replaceEntities, { changes }));
      if (cmd && (yield* commit(cmd)) && wide) {
        yield* say("Exploding this polyline has lost width information.");
        yield* say("The UNDO command will restore it.");
      }
    }
    if (left > 0) yield* say(`${left} ${left === 1 ? "was" : "were"} not able to be exploded.`);
  },
};
