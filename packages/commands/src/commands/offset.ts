import type { Entity, EntityRegistry } from "@cadweb/doc-model";
import { deriveEntities, replaceEntities } from "@cadweb/engine";
import {
  distanceTo,
  type GapType,
  offset,
  offsetChain,
  type Primitive,
  sideOf,
  type Vec2,
} from "@cadweb/geometry";
import { commandOrNull } from "../dry-run";
import { editableIds } from "../editable";
import { curveOf, polylineOf, type Shape, shapeOf } from "../modify/curves";
import { kw } from "../prompt";
import type { CommandDef, Reply, ScriptContext, Step } from "../runtime";
import { accepted, ask, commit, say } from "../script";

/*
 * Step 26: OFFSET. The copy goes to the side the point is on, at OFFSETDIST or through the point.
 * Polylines offset as one chain with joined corners (kernel offsetChain); an ellipse becomes a
 * polyline of chords (the reference makes a spline).
 */

/** The offset copy of e, `d` away on the side of `side` (d null: through `side`). Null: none. */
export const offsetShapes = (
  registry: EntityRegistry,
  e: Entity,
  side: Vec2,
  d: number | null,
  /** OFFSETGAPTYPE: a polyline's outside corners extended (0), rounded (1) or chamfered (2). */
  gap: GapType = 0,
): Shape[] | null => {
  const c = curveOf(registry, e);
  if (!c) return null;
  let near = c.prims[0] as Primitive;
  for (const p of c.prims) if (distanceTo(p, side) < distanceTo(near, side)) near = p;
  const s = sideOf(near, side);
  const dist = d ?? distanceTo(near, side);
  if (s === 0 || !(dist > 0)) return null;
  if (c.polyline) {
    const out = offsetChain(c.prims, s * dist, c.closed, gap);
    return out.length ? [polylineOf(out, c.closed)] : null;
  }
  const out = offset(near, s * dist);
  if (out.length === 0) return null;
  return near.kind === "ellipse" ? [polylineOf(out, c.closed)] : [shapeOf(out[0] as Primitive)];
};

const EXIT = kw("Exit");
const UNDO = kw("Undo");
const MULTIPLE = kw("Multiple");

export const OFFSET: CommandDef = {
  name: "OFFSET",
  aliases: ["O"],
  summary:
    "Make a parallel copy of a line, arc, circle, polyline or construction line at a distance (OFFSETDIST) or through a point.",
  ribbon: { panel: "Modify", label: "Offset" },
  *script(ctx) {
    let dist: number | null = null; // null: Through
    for (;;) {
      const erase = ctx.vars.num("OFFSETERASE") === 1;
      const current = ctx.vars.num("OFFSETLAYER") === 1;
      yield* say(
        `Current settings: Erase source=${erase ? "Yes" : "No"}  Layer=${current ? "Current" : "Source"}  OFFSETGAPTYPE=${ctx.vars.num("OFFSETGAPTYPE")}`,
      );
      const last = ctx.vars.num("OFFSETDIST");
      const a = yield* ask({
        kind: "distance",
        prompt: "Specify offset distance",
        keywords: [kw("Through"), kw("Erase"), kw("Layer")],
        base: ctx.vars.get("LASTPOINT") as Vec2,
        ...(last >= 0 ? { default: last } : { defaultText: "Through" }),
      });
      if (a.kind === "number") {
        if (!(a.n > 0)) {
          yield* say("Value must be positive and nonzero.");
          continue;
        }
        dist = a.n;
        ctx.vars.set("OFFSETDIST", a.n);
        break;
      }
      if (a.kind === "none" || (a.kind === "keyword" && a.name === "Through")) {
        dist = null;
        ctx.vars.set("OFFSETDIST", -1);
        break;
      }
      if (a.kind !== "keyword") return;
      if (a.name === "Erase") {
        const e = yield* ask({
          kind: "keyword",
          prompt: "Erase source object after offsetting?",
          keywords: [kw("Yes"), kw("No")],
          default: erase ? "Yes" : "No",
        });
        if (e.kind === "keyword") ctx.vars.set("OFFSETERASE", e.name === "Yes" ? 1 : 0);
      } else {
        const l = yield* ask({
          kind: "keyword",
          prompt: "Enter layer option for offset objects",
          keywords: [kw("Current"), kw("Source")],
          default: current ? "Current" : "Source",
        });
        if (l.kind === "keyword") ctx.vars.set("OFFSETLAYER", l.name === "Current" ? 1 : 0);
      }
    }
    yield* offsetLoop(ctx, dist);
  },
};

function* offsetLoop(ctx: ScriptContext, dist: number | null): Generator<Step, void, Reply> {
  const sideText = dist === null ? "Specify through point" : "Specify point on side to offset";
  /** The command for an offset of `id` towards `p`, or null. */
  const make = (id: string, p: Vec2) => {
    const e = ctx.doc().entities.get(id);
    const shapes =
      e && offsetShapes(ctx.registry, e, p, dist, ctx.vars.num("OFFSETGAPTYPE") as GapType);
    if (!shapes) return null;
    const layered =
      ctx.vars.num("OFFSETLAYER") === 1
        ? shapes.map((s) => ({ ...s, layerId: ctx.layerId() }))
        : shapes;
    return ctx.vars.num("OFFSETERASE") === 1
      ? commandOrNull(replaceEntities, { changes: [{ id, with: layered }] })
      : commandOrNull(deriveEntities, { from: id, shapes: layered });
  };
  let done = 0;
  for (;;) {
    const a = yield* ask({
      kind: "point",
      prompt: "Select object to offset",
      keywords: [EXIT, UNDO],
      allowNone: true,
      defaultText: "Exit",
      pick: true,
    });
    if (a.kind === "none" || (a.kind === "keyword" && a.name === EXIT.name)) return;
    if (a.kind === "keyword") {
      if (done === 0) yield* say("Command has been completely undone.");
      else {
        yield { kind: "undoOwn" };
        done--;
      }
      continue;
    }
    if (a.kind !== "point") return;
    let id = ctx.pickAt(a.p);
    if (!id) continue;
    if (
      editableIds([id], ctx.doc()).length === 0 ||
      !curveOf(ctx.registry, ctx.doc().entities.get(id) as Entity)
    ) {
      yield* say("Cannot offset that object.");
      continue;
    }
    let multiple = false;
    for (;;) {
      const from: string = id;
      const s = yield* ask({
        kind: "point",
        prompt: sideText,
        keywords: multiple ? [EXIT, UNDO] : [EXIT, MULTIPLE, UNDO],
        allowNone: true,
        defaultText: multiple ? "next object" : "Exit",
        preview: (q) => make(from, q),
      });
      if (s.kind === "none") {
        if (multiple) break; // <next object>
        return;
      }
      if (s.kind === "keyword") {
        if (s.name === EXIT.name) return;
        if (s.name === MULTIPLE.name) {
          multiple = true;
          continue;
        }
        if (done > 0) {
          yield { kind: "undoOwn" };
          done--;
        }
        if (!multiple) break;
        continue;
      }
      if (s.kind !== "point") return;
      const before = new Set(ctx.doc().entities.ids());
      const cmd = accepted(ctx, make(from, s.p));
      if (!cmd) {
        yield* say("Cannot offset that object.");
        if (!multiple) break;
        continue;
      }
      if (yield* commit(cmd)) done++;
      if (!multiple) break;
      // Multiple: the next offset is of the copy just made
      id =
        ctx
          .doc()
          .entities.ids()
          .find((x) => !before.has(x)) ?? from;
    }
  }
}
