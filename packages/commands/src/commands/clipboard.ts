import { clipOf, type Entity, readClip, writeClip } from "@cadweb/doc-model";
import { deleteEntities, pasteClip } from "@cadweb/engine";
import { bboxUnion, type Vec2 } from "@cadweb/geometry";
import { commandOrNull } from "../dry-run";
import type { CommandDef, Reply, ScriptContext, Step } from "../runtime";
import { accepted, ask, commit, say } from "../script";
import { MAX_PREVIEW_ENTITIES, objects } from "./modify";

/*
 * Step 27 part 5: the clipboard. COPYCLIP, CUTCLIP and COPYBASE write `writeClip`'s text (a DXF
 * fragment with the objects' canonical JSON in a comment); PASTECLIP and PASTEORIG read it back
 * through the engine's `paste`, which gives every object a new id and creates missing layers.
 */

/** COPYCLIP's base point: the lower-left corner of the objects' extents (0,0 if unbounded). */
const lowerLeft = (ctx: ScriptContext, ids: readonly string[]): Vec2 => {
  const b = ids
    .map((id) => ctx.registry.bounds(ctx.doc().entities.get(id) as Entity))
    .reduce(bboxUnion);
  return Number.isFinite(b.minX) && Number.isFinite(b.minY) ? [b.minX, b.minY] : [0, 0];
};

function* copy(
  ctx: ScriptContext,
  ids: readonly string[],
  base: Vec2,
): Generator<Step, void, Reply> {
  yield { kind: "clipboard", text: writeClip(clipOf(ctx.doc(), ids, base)) };
}

export const COPYCLIP: CommandDef = {
  name: "COPYCLIP",
  aliases: [],
  summary: "Copy objects to the clipboard (Ctrl+C).",
  ribbon: { panel: "Utilities", label: "Copy Clip" },
  *script(ctx) {
    const ids = yield* objects(ctx);
    if (ids.length > 0) yield* copy(ctx, ids, lowerLeft(ctx, ids));
  },
};

export const CUTCLIP: CommandDef = {
  name: "CUTCLIP",
  aliases: [],
  summary: "Move objects to the clipboard: copied, then erased (Ctrl+X).",
  ribbon: { panel: "Utilities", label: "Cut" },
  *script(ctx) {
    const ids = yield* objects(ctx);
    if (ids.length === 0) return;
    yield* copy(ctx, ids, lowerLeft(ctx, ids));
    const cmd = accepted(ctx, commandOrNull(deleteEntities, { ids }));
    if (cmd) yield* commit(cmd);
  },
};

export const COPYBASE: CommandDef = {
  name: "COPYBASE",
  aliases: [],
  summary: "Copy objects to the clipboard with a base point you pick (Ctrl+Shift+C).",
  ribbon: { panel: "Utilities", label: "Copy with Base Point" },
  *script(ctx) {
    const b = yield* ask({ kind: "point", prompt: "Specify base point" });
    if (b.kind !== "point") return;
    const ids = yield* objects(ctx);
    if (ids.length > 0) yield* copy(ctx, ids, b.p);
  },
};

/** The clipboard's objects, or null after saying why there are none. */
function* clip(ctx: ScriptContext) {
  const c = readClip(ctx.clipboard());
  if (!c) yield* say("The clipboard holds no drawing objects.");
  return c;
}

export const PASTECLIP: CommandDef = {
  name: "PASTECLIP",
  aliases: [],
  summary: "Paste the clipboard's objects at an insertion point (Ctrl+V).",
  ribbon: { panel: "Utilities", label: "Paste" },
  *script(ctx) {
    const c = yield* clip(ctx);
    if (!c) return;
    const few = { ...c, entities: c.entities.slice(0, MAX_PREVIEW_ENTITIES) };
    const p = yield* ask({
      kind: "point",
      prompt: "Specify insertion point",
      preview: (to) => commandOrNull(pasteClip, { clip: few, to }),
    });
    if (p.kind !== "point") return;
    const cmd = accepted(ctx, commandOrNull(pasteClip, { clip: c, to: p.p }));
    if (cmd) yield* commit(cmd);
  },
};

export const PASTEORIG: CommandDef = {
  name: "PASTEORIG",
  aliases: [],
  summary:
    "Paste the clipboard's objects at the coordinates they had in the drawing they came from.",
  ribbon: { panel: "Utilities", label: "Paste to Original Coordinates" },
  *script(ctx) {
    const c = yield* clip(ctx);
    if (!c) return;
    // as the reference: only into another drawing (here it would land on the originals)
    if (c.from === ctx.doc().id) {
      yield* say("PASTEORIG pastes into a drawing other than the one the objects came from.");
      return;
    }
    const cmd = accepted(ctx, commandOrNull(pasteClip, { clip: c, to: c.base }));
    if (cmd) yield* commit(cmd);
  },
};
