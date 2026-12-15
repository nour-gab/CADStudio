import { type Entity, layerShown } from "@cadweb/doc-model";
import { deleteEntities, replaceEntities, updateEntities } from "@cadweb/engine";
import {
  type BBox,
  bboxOfPoints,
  bulgeOf,
  type Primitive,
  pointAt,
  type Vec2,
} from "@cadweb/geometry";
import { commandOrNull } from "../dry-run";
import { editableIds } from "../editable";
import {
  crossesFence,
  curveOf,
  cutsOf,
  extendEnd,
  keptSpans,
  paramNear,
  type Shape,
  shapeOf,
  shapesOf,
  span,
  touchesBox,
} from "../modify/curves";
import { type Keyword, kw } from "../prompt";
import type { CommandDef, Reply, ScriptContext, Step } from "../runtime";
import { accepted, ask, commit, say } from "../script";

/*
 * Step 26: TRIM and EXTEND, one script. Quick mode (TRIMEXTENDMODE 1): every visible object is an
 * edge; Standard: the edges are selected first. Shift+pick swaps the two. Each pick (or fence, or
 * crossing window) is one undoable step, so `Undo` inside and `U` after both work.
 */

type Mode = "trim" | "extend";
/** Which pieces a pick, a fence or a crossing window removes (TRIM) or which ends it extends. */
type Pick =
  | { readonly kind: "point"; readonly p: Vec2 }
  | { readonly kind: "fence"; readonly pts: readonly Vec2[] }
  | { readonly kind: "box"; readonly box: BBox };

const UNDO = kw("Undo");
const FENCE = kw("Fence");
const CROSSING = kw("Crossing");
const MODE = kw("mOde");
const PROJECT = kw("Project");
const EDGE = kw("Edge");
const ERASE = kw("eRase");

/** The primitives of every visible object (or of the selected edges) near `near`, except `self`. */
const edgesFor = (
  ctx: ScriptContext,
  self: string,
  chosen: readonly string[] | null,
  near: BBox | null,
): Primitive[] => {
  const doc = ctx.doc();
  const ids = chosen ?? ctx.near(near);
  const out: Primitive[] = [];
  for (const id of ids) {
    if (id === self) continue;
    const e = doc.entities.get(id);
    if (!e || !layerShown(doc, e.layerId)) continue;
    if (near && chosen) {
      const b = ctx.registry.bounds(e);
      if (b.maxX < near.minX || b.minX > near.maxX || b.maxY < near.minY || b.minY > near.maxY)
        continue;
    }
    out.push(...ctx.registry.primitives(e));
  }
  return out;
};

/** The objects a fence or crossing window reaches (editable ones only). */
const reached = (ctx: ScriptContext, pick: Pick): string[] => {
  const doc = ctx.doc();
  const area =
    pick.kind === "box" ? pick.box : pick.kind === "fence" ? bboxOfPoints(pick.pts) : null;
  const ids = ctx.near(area).filter((id) => {
    const e = doc.entities.get(id) as Entity;
    const prims = ctx.registry.primitives(e);
    if (pick.kind === "box") return ctx.registry.intersectsBox(e, pick.box) && prims.length > 0;
    if (pick.kind === "fence") return crossesFence(prims, pick.pts);
    return false;
  });
  return editableIds(ids, doc);
};

type Change =
  | { readonly kind: "replace"; readonly id: string; readonly with: Shape[] }
  | { readonly kind: "update"; readonly id: string; readonly set: Record<string, unknown> };

/** TRIM one object: the pieces the pick reaches go. A message instead when it cannot. */
const trimOne = (
  ctx: ScriptContext,
  id: string,
  pick: Pick,
  chosen: readonly string[] | null,
  quick: boolean,
): Change | string | null => {
  const e = ctx.doc().entities.get(id) as Entity;
  const c = curveOf(ctx.registry, e);
  if (!c) return "Cannot TRIM this object.";
  const extendEdges = ctx.vars.num("EDGEMODE") === 1;
  // an extended edge reaches past its bounds, and so does an infinite object: then scan them all
  const finite = c.lo === 0 && c.hi < Number.POSITIVE_INFINITY && !extendEdges;
  const edges = edgesFor(ctx, id, chosen, finite ? ctx.registry.bounds(e) : null);
  const cuts = cutsOf(c, edges, extendEdges);
  // Standard mode trims only where an edge cuts; quick mode deletes an object nothing cuts.
  if (cuts.length === 0 && !quick) return "Object does not intersect an edge.";
  const u = pick.kind === "point" ? paramNear(c, pick.p) : 0;
  const kept = keptSpans(c, cuts, (u0, u1) => {
    if (pick.kind === "point") return (u >= u0 && u <= u1) || (c.closed && u + c.hi <= u1);
    const prims = span(c, u0, u1);
    return pick.kind === "fence" ? crossesFence(prims, pick.pts) : touchesBox(prims, pick.box);
  });
  if (kept === "one cut") return "Cannot TRIM a closed object with only one cutting edge.";
  if (kept === null) return null;
  return { kind: "replace", id, with: shapesOf(c, kept) };
};

/** EXTEND one object's end nearest `p` (a fence or window: the end nearest where it was reached). */
const extendOne = (
  ctx: ScriptContext,
  id: string,
  p: Vec2,
  chosen: readonly string[] | null,
): Change | string => {
  const e = ctx.doc().entities.get(id) as Entity;
  const c = curveOf(ctx.registry, e);
  if (!c || c.closed || c.lo !== 0 || c.hi === Infinity) return "Cannot EXTEND this object.";
  const prims = extendEnd(c, p, edgesFor(ctx, id, chosen, null), ctx.vars.num("EDGEMODE") === 1);
  if (!prims) return "No edge in that direction.";
  if (e.type !== "polyline") return { kind: "replace", id, with: [shapeOf(prims[0] as Primitive)] };
  // a polyline keeps its vertices, widths and id: only an end point and its bulge move
  const n = e.pts.length;
  const first = prims[0] as Primitive;
  const last = prims.at(-1) as Primitive;
  const pts = [...e.pts];
  pts[0] = pointAt(first, 0);
  pts[n - 1] = pointAt(last, 1);
  const bulges = e.bulges && [...e.bulges];
  if (bulges) {
    bulges[0] = bulgeOf(first);
    bulges[n - 2] = bulgeOf(last);
  }
  return { kind: "update", id, set: { pts, ...(bulges && { bulges }) } };
};

/** For EXTEND, which end a pick means: the click, or the middle of a fence or window. */
const reachPoint = (pick: Pick): Vec2 => {
  if (pick.kind === "point") return pick.p;
  const b = pick.kind === "box" ? pick.box : bboxOfPoints(pick.pts);
  return [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2];
};

/** One step: the changes of every reached object as one command (one Undo). */
const commandFor = (changes: readonly Change[]) => {
  const replace = changes.filter((c) => c.kind === "replace");
  const update = changes.filter((c) => c.kind === "update");
  if (replace.length && update.length) return null; // never both: TRIM replaces, EXTEND updates
  if (update.length)
    return commandOrNull(updateEntities, {
      changes: update.map((c) => ({ id: c.id, set: c.set })),
    });
  if (replace.every((c) => c.with.length === 0))
    return commandOrNull(deleteEntities, { ids: replace.map((c) => c.id) });
  return commandOrNull(replaceEntities, {
    changes: replace.map((c) => ({ id: c.id, with: c.with })),
  });
};

const settings = (ctx: ScriptContext, quick: boolean) =>
  `Current settings: Projection=${["None", "UCS", "View"][ctx.vars.num("PROJMODE")]}, Edge=${ctx.vars.num("EDGEMODE") === 1 ? "Extend" : "None"}, Mode=${quick ? "Quick" : "Standard"}`;

function* trimExtend(ctx: ScriptContext, mode: Mode): Generator<Step, void, Reply> {
  const name = mode === "trim" ? "TRIM" : "EXTEND";
  let chosen: string[] | null = null; // Standard mode's edges (null: every object)
  let done = 0; // this command's own commits, for Undo
  for (;;) {
    const quick = ctx.vars.num("TRIMEXTENDMODE") === 1;
    yield* say(settings(ctx, quick));
    if (!quick && chosen === null) {
      yield* say(mode === "trim" ? "Select cutting edges ..." : "Select boundary edges ...");
      const s = yield* ask({ kind: "selection", prompt: "Select objects or <select all>" });
      if (s.kind !== "selection") return;
      chosen = s.ids.length > 0 ? [...s.ids] : [...ctx.doc().entities.ids()];
    }
    const other = mode === "trim" ? "extend" : "trim";
    const edgesKw = mode === "trim" ? kw("cuTting edges") : kw("Boundary edges");
    const keywords: Keyword[] = quick
      ? [edgesKw, CROSSING, MODE, PROJECT, ...(mode === "trim" ? [ERASE] : [])]
      : [FENCE, CROSSING, MODE, PROJECT, EDGE, ...(mode === "trim" ? [ERASE] : [])];
    if (done > 0) keywords.push(UNDO);
    let again = false; // settings changed: show them again
    while (!again) {
      const a = yield* ask({
        kind: "point",
        prompt: `Select object to ${mode} or shift-select to ${other}`,
        keywords,
        allowNone: true,
        pick: true,
      });
      if (a.kind === "none") return;
      let pick: Pick | null = null;
      let as: Mode = mode;
      let ids: string[] = [];
      if (a.kind === "point") {
        const id = ctx.pickAt(a.p);
        if (id) {
          if (a.shift) as = other;
          pick = { kind: "point", p: a.p };
          ids = [id];
        } else {
          // a miss starts a crossing window, as in the reference
          const q = yield* ask({ kind: "point", prompt: "Specify opposite corner", window: a.p });
          if (q.kind !== "point") continue;
          pick = { kind: "box", box: bboxOfPoints([a.p, q.p]) };
          ids = reached(ctx, pick);
        }
      } else if (a.kind === "keyword") {
        switch (a.name) {
          case UNDO.name: {
            if (done === 0) {
              yield* say("Command has been completely undone.");
              continue;
            }
            yield { kind: "undoOwn" };
            done--;
            if (done === 0) again = true; // the prompt loses Undo
            continue;
          }
          case MODE.name: {
            const m = yield* ask({
              kind: "keyword",
              prompt: "Enter a trim mode option",
              keywords: [kw("Quick"), kw("Standard")],
              default: quick ? "Quick" : "Standard",
            });
            if (m.kind === "keyword") ctx.vars.set("TRIMEXTENDMODE", m.name === "Quick" ? 1 : 0);
            chosen = null;
            again = true;
            continue;
          }
          case PROJECT.name: {
            const m = yield* ask({
              kind: "keyword",
              prompt: "Enter a projection option",
              keywords: [kw("None"), kw("Ucs"), kw("View")],
              default: ["None", "Ucs", "View"][ctx.vars.num("PROJMODE")] as string,
            });
            if (m.kind === "keyword")
              ctx.vars.set("PROJMODE", ["None", "Ucs", "View"].indexOf(m.name));
            continue;
          }
          case EDGE.name: {
            const m = yield* ask({
              kind: "keyword",
              prompt: "Enter an implied edge extension mode",
              keywords: [kw("Extend"), kw("No extend")],
              default: ctx.vars.num("EDGEMODE") === 1 ? "Extend" : "No extend",
            });
            if (m.kind === "keyword") ctx.vars.set("EDGEMODE", m.name === "Extend" ? 1 : 0);
            continue;
          }
          case edgesKw.name:
            ctx.vars.set("TRIMEXTENDMODE", 0);
            chosen = null;
            again = true;
            continue;
          case ERASE.name: {
            const s = yield* ask({
              kind: "selection",
              prompt: "Select objects to erase or <exit>",
            });
            if (s.kind !== "selection" || s.ids.length === 0) continue;
            const cmd = accepted(
              ctx,
              commandOrNull(deleteEntities, { ids: editableIds(s.ids, ctx.doc()) }),
            );
            if (cmd && (yield* commit(cmd))) done++;
            continue;
          }
          case FENCE.name: {
            const pts: Vec2[] = [];
            for (;;) {
              const p = yield* ask({
                kind: "point",
                prompt: pts.length === 0 ? "Specify first fence point" : "Specify next fence point",
                ...(pts.length > 0 && {
                  keywords: [UNDO],
                  allowNone: true,
                  base: pts.at(-1) as Vec2,
                }),
              });
              if (p.kind === "point") pts.push(p.p);
              else if (p.kind === "keyword") pts.pop();
              else break;
            }
            if (pts.length < 2) continue;
            pick = { kind: "fence", pts };
            break;
          }
          case CROSSING.name: {
            const p = yield* ask({ kind: "point", prompt: "Specify first corner" });
            if (p.kind !== "point") continue;
            const q = yield* ask({ kind: "point", prompt: "Specify opposite corner", window: p.p });
            if (q.kind !== "point") continue;
            pick = { kind: "box", box: bboxOfPoints([p.p, q.p]) };
            break;
          }
        }
        if (!pick) continue;
        ids = reached(ctx, pick);
      }
      if (!pick || ids.length === 0) continue;
      const changes: Change[] = [];
      let message: string | null = null;
      for (const id of ids) {
        if (editableIds([id], ctx.doc()).length === 0) continue;
        const r =
          as === "trim"
            ? trimOne(ctx, id, pick, chosen, quick)
            : extendOne(ctx, id, reachPoint(pick), chosen);
        if (typeof r === "string") message = r;
        else if (r) changes.push(r);
      }
      if (changes.length === 0) {
        if (message && pick.kind === "point") yield* say(message);
        continue;
      }
      const cmd = accepted(ctx, commandFor(changes));
      if (cmd && (yield* commit(cmd))) {
        done++;
        if (done === 1) keywords.push(UNDO);
      } else yield* say(`Cannot ${name} that object.`);
    }
  }
}

export const TRIM: CommandDef = {
  name: "TRIM",
  aliases: ["TR"],
  summary:
    "Trim objects at their cutting edges: pick the piece to remove (Shift+pick extends). Quick mode uses every object as an edge.",
  ribbon: { panel: "Modify", label: "Trim" },
  script: (ctx) => trimExtend(ctx, "trim"),
};

export const EXTEND: CommandDef = {
  name: "EXTEND",
  aliases: ["EX"],
  summary:
    "Extend objects to meet boundary edges: pick near the end to extend (Shift+pick trims). Quick mode uses every object as a boundary.",
  ribbon: { panel: "Modify", label: "Extend" },
  script: (ctx) => trimExtend(ctx, "extend"),
};
