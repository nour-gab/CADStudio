import type { Entity } from "@cadweb/doc-model";
import { deleteEntities, moveEntities } from "@cadweb/engine";
import { anchoredTranslation, type BBox, bboxUnion, type Vec2 } from "@cadweb/geometry";
import { commandOrNull } from "../dry-run";
import { editableIds } from "../editable";
import { kw } from "../prompt";
import type { CommandDef, Reply, ScriptContext, Step } from "../runtime";
import { accepted, ask, commit, say } from "../script";

/**
 * Previewing a select-all move of 100k entities in full costs ~75 ms per mouse move. Past this
 * many entities the ghost shows the first ones plus an outline of the whole selection; the click
 * still moves them all.
 */
export const MAX_PREVIEW_ENTITIES = 2000;

/**
 * The objects a modify command works on: the current selection when PICKFIRST is on and something
 * is selected (noun-verb), otherwise `Select objects:` (verb-noun). Entities on locked layers are
 * left out, as in the reference, and the user is told.
 */
export function* objects(ctx: ScriptContext): Generator<Step, string[], Reply> {
  let ids = ctx.vars.num("PICKFIRST") === 1 ? [...ctx.selection()] : [];
  if (ids.length === 0) {
    const a = yield* ask({ kind: "selection", prompt: "Select objects" });
    if (a.kind !== "selection") return [];
    ids = [...a.ids];
  } else yield { kind: "previous", ids }; // noun-verb sets are Previous too
  const editable = editableIds(ids, ctx.doc());
  const locked = ids.filter((id) => ctx.doc().entities.get(id)).length - editable.length;
  if (locked > 0) yield* say(`${locked} ${locked === 1 ? "was" : "were"} on a locked layer.`);
  return editable;
}

const DISPLACEMENT = kw("Displacement");

/** MOVE: base point, then where it lands. Enter at the second point uses the base as a displacement. */
export const MOVE: CommandDef = {
  name: "MOVE",
  aliases: ["M"],
  summary: "Move objects by a base point and a second point.",
  ribbon: { panel: "Modify", label: "Move" },
  *script(ctx) {
    const ids = yield* objects(ctx);
    if (ids.length === 0) return;
    const bounds: BBox = ids
      .map((id) => ctx.registry.bounds(ctx.doc().entities.get(id) as Entity))
      .reduce(bboxUnion);
    const moveCmd = (from: Vec2, to: Vec2, which = ids) => {
      const live = editableIds(which, ctx.doc()); // deleted meanwhile (undo, the agent): left out
      if (live.length === 0 || (from[0] === to[0] && from[1] === to[1])) return null;
      return commandOrNull(moveEntities, { ids: live, from, to });
    };
    let base: Vec2 | null = null;
    while (!base) {
      const a = yield* ask({
        kind: "point",
        prompt: "Specify base point",
        keywords: [DISPLACEMENT],
        allowNone: true,
        defaultText: "Displacement",
      });
      if (a.kind === "point") base = a.p;
      else if (a.kind === "none" || a.kind === "keyword") {
        // Displacement: the typed point is the offset itself, from 0,0 (Enter: no move).
        const d = yield* ask({
          kind: "point",
          prompt: "Specify displacement",
          allowNone: true,
          defaultText: "0.0000,0.0000",
          base: [0, 0],
          preview: (p) => moveCmd([0, 0], p, ids.slice(0, MAX_PREVIEW_ENTITIES)),
        });
        if (d.kind !== "point") return;
        const cmd = accepted(ctx, moveCmd([0, 0], d.p));
        if (cmd) yield* commit(cmd);
        return;
      }
    }
    const from = base;
    for (;;) {
      const a = yield* ask({
        kind: "point",
        prompt: "Specify second point or <use first point as displacement>",
        allowNone: true,
        base: from,
        preview: (p) => moveCmd(from, p, ids.slice(0, MAX_PREVIEW_ENTITIES)),
        ...(ids.length > MAX_PREVIEW_ENTITIES && {
          outline: (p: Vec2) => {
            const f = anchoredTranslation(from, p);
            const lo = f([bounds.minX, bounds.minY]);
            const hi = f([bounds.maxX, bounds.maxY]);
            return { minX: lo[0], minY: lo[1], maxX: hi[0], maxY: hi[1] };
          },
        }),
      });
      if (a.kind !== "point" && a.kind !== "none") continue;
      const [f, t]: [Vec2, Vec2] = a.kind === "none" ? [[0, 0], from] : [from, a.p];
      if (editableIds(ids, ctx.doc()).length === 0) return; // everything captured is gone
      const cmd = accepted(ctx, moveCmd(f, t));
      if (cmd && (yield* commit(cmd))) return; // an overflowing destination is ignored
    }
  },
};

/** ERASE: the selection (or `Select objects:`), in one undoable step. */
export const ERASE: CommandDef = {
  name: "ERASE",
  aliases: ["E", "DELETE", "DEL"],
  summary: "Remove objects from the drawing.",
  ribbon: { panel: "Modify", label: "Erase" },
  *script(ctx) {
    const ids = yield* objects(ctx);
    if (ids.length === 0) return;
    const cmd = accepted(ctx, commandOrNull(deleteEntities, { ids }));
    if (cmd) yield* commit(cmd);
  },
};
