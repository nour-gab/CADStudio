import type { Entity, Polyline } from "@cadweb/doc-model";
import { replaceEntities, updateEntities } from "@cadweb/engine";
import type { Vec2 } from "@cadweb/geometry";
import { commandOrNull } from "../dry-run";
import { editableIds } from "../editable";
import { polylineOf, type Shape } from "../modify/curves";
import { chainShape, chains, joinTol, type Piece, pieceOf } from "../modify/join";
import { decurved, fitted, reversed, splined, withWidth } from "../modify/pline-edit";
import { kw } from "../prompt";
import type { CommandDef, Reply, ScriptContext, Step } from "../runtime";
import { accepted, ask, commit, say } from "../script";

/*
 * Step 27 part 3: PEDIT. One polyline (a picked line or arc is turned into one first) or Multiple;
 * every option is one commit, and Undo takes back the last one.
 * shortcut: no Ltype gen, and Edit vertex offers Next/Previous/Insert/Move/Width without the
 * reference's X marker on the current vertex; the prompt says which vertex is current instead.
 */

const OPEN = kw("Open");
const CLOSE = kw("Close");
const JOIN = kw("Join");
const WIDTH = kw("Width");
const EDIT_VERTEX = kw("Edit vertex");
const FIT = kw("Fit");
const SPLINE = kw("Spline curve");
const DECURVE = kw("Decurve");
const REVERSE = kw("Reverse");
const UNDO = kw("Undo");
const MULTIPLE = kw("Multiple");
const YES_NO = [kw("Yes"), kw("No")];

type Set = Record<string, unknown>;

const polyline = (ctx: ScriptContext, id: string): Polyline | null => {
  const e = ctx.doc().entities.get(id);
  return e?.type === "polyline" ? e : null;
};

function* run(ctx: ScriptContext, cmd: ReturnType<typeof commandOrNull>) {
  const c = accepted(ctx, cmd);
  return c ? yield* commit(c) : false;
}

/** The fields each polyline gets for one whole-polyline option; null: unchanged. */
const optionFields = (ctx: ScriptContext, name: string, e: Polyline): Set | null => {
  switch (name) {
    case OPEN.name:
      return e.closed ? { closed: false } : null;
    case CLOSE.name:
      return e.closed ? null : { closed: true };
    case FIT.name:
      return fitted(e);
    case SPLINE.name:
      return splined(e, ctx.vars.num("SPLINETYPE") === 5 ? 2 : 3, ctx.vars.num("SPLINESEGS"));
    case DECURVE.name:
      return decurved(e);
    case REVERSE.name:
      return reversed(e);
    default:
      return null;
  }
};

/** Lines and arcs as polylines, in one commit (the polyline keeps the id). */
function* convert(ctx: ScriptContext, ids: readonly string[]) {
  const changes = ids.flatMap((id) => {
    const e = ctx.doc().entities.get(id) as Entity;
    if (e.type !== "line" && e.type !== "arc") return [];
    return [{ id, with: [polylineOf(ctx.registry.primitives(e), false)] }];
  });
  return changes.length === 0 || (yield* run(ctx, commandOrNull(replaceEntities, { changes })));
}

/**
 * Join: the open polylines, lines and arcs whose ends meet (within `fuzz`, bridged by a straight
 * piece) chained onto each source; one commit. The number of pieces added, or a refusal.
 */
function* joinOnto(
  ctx: ScriptContext,
  sources: readonly string[],
  others: readonly string[],
  fuzz: number,
): Generator<Step, number, Reply> {
  const doc = ctx.doc();
  const pieces = [...sources, ...others.filter((id) => !sources.includes(id))].flatMap((id) => {
    const p = pieceOf(ctx.registry, doc.entities.get(id) as Entity);
    return p ? [p] : [];
  });
  const changes: { id: string; with: Shape[] }[] = [];
  let added = 0;
  for (const c of chains(pieces, joinTol(pieces), fuzz)) {
    const keep = c.seed;
    const rest = c.ids.filter((id) => id !== keep);
    if (!sources.includes(keep) || c.count < 2) continue;
    changes.push({ id: keep, with: [chainShape(c)] }, ...rest.map((id) => ({ id, with: [] })));
    const own = pieces.find((p: Piece) => p.ids[0] === keep)?.prims.length ?? 0;
    added += c.prims.length - own;
  }
  if (changes.length === 0) return 0;
  return (yield* run(ctx, commandOrNull(replaceEntities, { changes }))) ? added : 0;
}

function* editVertex(ctx: ScriptContext, id: string): Generator<Step, number, Reply> {
  let i = 0;
  let done = 0;
  for (;;) {
    const e = polyline(ctx, id);
    if (!e) return done;
    const n = e.pts.length;
    i = Math.min(i, n - 1);
    const a = yield* ask({
      kind: "keyword",
      prompt: `Vertex ${i + 1} of ${n}. Enter a vertex editing option`,
      keywords: [kw("Next"), kw("Previous"), kw("Insert"), kw("Move"), WIDTH, kw("eXit")],
      default: "Next",
    });
    if (a.kind !== "keyword" || a.name === "eXit") return done;
    const here = e.pts[i] as Vec2;
    let set: Set | null = null;
    if (a.name === "Next") i = e.closed ? (i + 1) % n : Math.min(i + 1, n - 1);
    else if (a.name === "Previous") i = e.closed ? (i - 1 + n) % n : Math.max(i - 1, 0);
    else if (a.name === "Move") {
      const move = (p: Vec2) => e.pts.map((q, k) => (k === i ? p : q));
      const p = yield* ask({
        kind: "point",
        prompt: "Specify new location for marked vertex",
        base: here,
        preview: (q) => commandOrNull(updateEntities, { changes: [{ id, set: { pts: move(q) } }] }),
      });
      if (p.kind !== "point") return done;
      set = { pts: move(p.p) };
    } else if (a.name === "Insert") {
      const insert = (p: Vec2): Set => {
        const at = <T>(xs: readonly T[], x: T) => [...xs.slice(0, i + 1), x, ...xs.slice(i + 1)];
        // the segment the new vertex splits becomes two straight ones
        const bulges = e.bulges && at(e.bulges, 0).map((b, k) => (k === i ? 0 : b));
        return {
          pts: at(e.pts, p),
          ...(bulges && { bulges }),
          ...(e.widths && { widths: at(e.widths, e.widths[i] as readonly [number, number]) }),
        };
      };
      const p = yield* ask({
        kind: "point",
        prompt: "Specify location for new vertex",
        base: here,
        preview: (q) => commandOrNull(updateEntities, { changes: [{ id, set: insert(q) }] }),
      });
      if (p.kind !== "point") return done;
      set = insert(p.p);
    } else {
      const [w0, w1] = (e.widths?.[i] ?? [0, 0]) as readonly [number, number];
      const s = yield* ask({
        kind: "distance",
        prompt: "Specify starting width for next segment",
        base: here,
        default: w0,
      });
      if (s.kind !== "number") return done;
      const t = yield* ask({
        kind: "distance",
        prompt: "Specify ending width for next segment",
        base: here,
        default: w0 === w1 ? s.n : w1,
      });
      if (t.kind !== "number") return done;
      if (s.n < 0 || t.n < 0) {
        yield* say("Value must be positive.");
        continue;
      }
      set = { widths: e.pts.map((_, k) => (k === i ? [s.n, t.n] : (e.widths?.[k] ?? [0, 0]))) };
    }
    if (set && (yield* run(ctx, commandOrNull(updateEntities, { changes: [{ id, set }] })))) done++;
  }
}

/** The option loop for one polyline. */
function* single(ctx: ScriptContext, id: string): Generator<Step, void, Reply> {
  let done = 0;
  for (;;) {
    const e = polyline(ctx, id);
    if (!e) return;
    const keywords = [
      e.closed ? OPEN : CLOSE,
      JOIN,
      WIDTH,
      EDIT_VERTEX,
      FIT,
      SPLINE,
      DECURVE,
      REVERSE,
      UNDO,
    ];
    const a = yield* ask({ kind: "keyword", prompt: "Enter an option", keywords, allowNone: true });
    if (a.kind !== "keyword") return;
    if (a.name === UNDO.name) {
      if (done > 0) {
        yield { kind: "undoOwn" };
        done--;
      } else yield* say("All PEDIT operations have been undone.");
      continue;
    }
    if (a.name === JOIN.name) {
      if (e.closed) {
        yield* say("Cannot join to a closed polyline.");
        continue;
      }
      const s = yield* ask({ kind: "selection", prompt: "Select objects" });
      if (s.kind !== "selection") return;
      const added = yield* joinOnto(ctx, [id], editableIds(s.ids, ctx.doc()), 0);
      yield* say(`${added} segment${added === 1 ? "" : "s"} added to polyline`);
      if (added > 0) done++;
      continue;
    }
    if (a.name === EDIT_VERTEX.name) {
      done += yield* editVertex(ctx, id);
      continue;
    }
    let set: Set | null;
    if (a.name === WIDTH.name) {
      const w = yield* ask({
        kind: "distance",
        prompt: "Specify new width for all segments",
        base: e.pts[0] as Vec2,
      });
      if (w.kind !== "number") return;
      if (w.n < 0) {
        yield* say("Value must be positive.");
        continue;
      }
      set = withWidth(e, w.n);
    } else set = optionFields(ctx, a.name, e);
    if (set && (yield* run(ctx, commandOrNull(updateEntities, { changes: [{ id, set }] })))) done++;
  }
}

/** Multiple: the same options for every selected polyline, each one commit. */
function* multiple(ctx: ScriptContext): Generator<Step, void, Reply> {
  const s = yield* ask({ kind: "selection", prompt: "Select objects" });
  if (s.kind !== "selection") return;
  const ids = editableIds(s.ids, ctx.doc());
  const doc = () => ctx.doc();
  const curves = ids.filter((id) => ["line", "arc"].includes(doc().entities.get(id)?.type ?? ""));
  if (curves.length > 0) {
    let yes = ctx.vars.num("PEDITACCEPT") === 1;
    if (!yes) {
      const y = yield* ask({
        kind: "keyword",
        prompt: "Convert Lines, Arcs and Splines to polylines",
        keywords: YES_NO,
        default: "Yes",
      });
      if (y.kind !== "keyword") return;
      yes = y.name === "Yes";
    }
    if (yes && !(yield* convert(ctx, curves))) return;
  }
  let done = 0;
  for (;;) {
    const lines = ids.flatMap((id) => polyline(ctx, id) ?? []);
    if (lines.length === 0) return;
    const keywords = [CLOSE, OPEN, JOIN, WIDTH, FIT, SPLINE, DECURVE, REVERSE, UNDO];
    const a = yield* ask({ kind: "keyword", prompt: "Enter an option", keywords, allowNone: true });
    if (a.kind !== "keyword") return;
    if (a.name === UNDO.name) {
      if (done > 0) {
        yield { kind: "undoOwn" };
        done--;
      }
      continue;
    }
    if (a.name === JOIN.name) {
      // shortcut: a gap within the fuzz distance is bridged by a straight piece (the reference's
      // Add join type); Extend and Both are not offered
      yield* say("Join Type = Add");
      const f = yield* ask({
        kind: "distance",
        prompt: "Enter fuzz distance",
        base: lines[0]?.pts[0] as Vec2,
        default: 0,
      });
      if (f.kind !== "number") return;
      const open = lines.filter((e) => !e.closed).map((e) => e.id);
      const added = yield* joinOnto(ctx, open, [], Math.max(f.n, 0));
      yield* say(`${added} segment${added === 1 ? "" : "s"} added to polyline`);
      if (added > 0) done++;
      continue;
    }
    let width: number | null = null;
    if (a.name === WIDTH.name) {
      const w = yield* ask({
        kind: "distance",
        prompt: "Specify new width for all segments",
        base: lines[0]?.pts[0] as Vec2,
      });
      if (w.kind !== "number") return;
      width = Math.max(w.n, 0);
    }
    const changes = lines.flatMap((e) => {
      const set = width !== null ? withWidth(e, width) : optionFields(ctx, a.name, e);
      return set ? [{ id: e.id, set }] : [];
    });
    if (changes.length && (yield* run(ctx, commandOrNull(updateEntities, { changes })))) done++;
  }
}

export const PEDIT: CommandDef = {
  name: "PEDIT",
  aliases: ["PE"],
  summary: "Edit polylines: close or open, join, width, vertices, fit, spline, decurve, reverse.",
  ribbon: { panel: "Modify", label: "Edit Polyline" },
  *script(ctx) {
    for (;;) {
      const a = yield* ask({
        kind: "point",
        prompt: "Select polyline",
        keywords: [MULTIPLE],
        pick: true,
      });
      if (a.kind === "keyword") return yield* multiple(ctx);
      if (a.kind !== "point") return;
      const id = ctx.pickAt(a.p);
      if (!id || editableIds([id], ctx.doc()).length === 0) continue;
      const e = ctx.doc().entities.get(id) as Entity;
      if (e.type === "line" || e.type === "arc") {
        yield* say("Object selected is not a polyline");
        if (ctx.vars.num("PEDITACCEPT") !== 1) {
          const y = yield* ask({
            kind: "keyword",
            prompt: "Do you want to turn it into one?",
            keywords: YES_NO,
            default: "Yes",
          });
          if (y.kind !== "keyword") return;
          if (y.name === "No") continue;
        }
        if (!(yield* convert(ctx, [id]))) return;
      } else if (e.type !== "polyline") {
        yield* say("Object selected is not a polyline");
        continue;
      }
      return yield* single(ctx, id);
    }
  },
};
