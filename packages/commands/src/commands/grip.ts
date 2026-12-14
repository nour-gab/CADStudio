import type { Command } from "@cadweb/engine";
import {
  copyEntities,
  mirrorEntities,
  moveEntities,
  rotateEntities,
  scaleEntities,
  stretchGrips,
} from "@cadweb/engine";
import { distance, type Vec2 } from "@cadweb/geometry";
import { commandOrNull } from "../dry-run";
import { editableIds } from "../editable";
import { kw } from "../prompt";
import type { Answer, CommandDef, ScriptContext } from "../runtime";
import { accepted, ask, commit, say } from "../script";
import { objects } from "./modify";

const BASE = kw("Base point");
const COPY = kw("Copy");
const UNDO = kw("Undo");
const EXIT = kw("eXit");
const MODES = ["STRETCH", "MOVE", "ROTATE", "SCALE", "MIRROR"] as const;
type Mode = (typeof MODES)[number];

/** Every grip of the selected entities that sits on `p` (two lines meeting: both ends). */
export const gripsAt = (ctx: ScriptContext, ids: readonly string[], p: Vec2) => {
  const tol = Math.max(ctx.tolerance(), 1e-9);
  const out: { id: string; index: number }[] = [];
  for (const id of ids) {
    const e = ctx.doc().entities.get(id);
    if (!e) continue;
    ctx.registry.grips(e).forEach((g, index) => {
      if (distance(g, p) <= tol) out.push({ id, index });
    });
  }
  return out;
};

/**
 * Grip editing (Step 23), as a command so the agent, scripts and the mouse share it: the editor
 * starts GRIP with the clicked grip as the first answer. Enter (or Space) cycles
 * STRETCH → MOVE → ROTATE → SCALE → MIRROR; Copy keeps the mode open for more copies; Undo takes
 * back the last copy; eXit (or Esc) ends. Only grips of editable entities: never locked layers.
 */
export const GRIP: CommandDef = {
  name: "GRIP",
  aliases: [],
  summary: "Edit the selection by a grip: stretch, move, rotate, scale or mirror (Enter cycles).",
  *script(ctx) {
    const ids = yield* objects(ctx);
    if (ids.length === 0) return;
    const g = yield* ask({ kind: "point", prompt: "Specify grip" });
    if (g.kind !== "point") return;
    const hot = g.p;
    const grips = gripsAt(ctx, ids, hot);
    if (grips.length === 0) {
      yield* say("No grip there.");
      return;
    }
    let base = hot;
    let copy = false;
    let copies = 0;
    let m = 0;
    const live = () => editableIds(ids, ctx.doc());
    const build = (mode: Mode, a: Answer): Command | null => {
      const all = live();
      if (all.length === 0) return null;
      if (mode === "ROTATE" || mode === "SCALE") {
        if (a.kind !== "number") return null;
        return mode === "ROTATE"
          ? commandOrNull(rotateEntities, { ids: all, angle: a.n, about: base, copy })
          : commandOrNull(scaleEntities, { ids: all, factor: a.n, about: base, copy });
      }
      if (a.kind !== "point") return null;
      const p = a.p;
      if (mode === "STRETCH") {
        const to: Vec2 = [hot[0] + p[0] - base[0], hot[1] + p[1] - base[1]];
        return commandOrNull(stretchGrips, { grips, to, copy });
      }
      if (mode === "MOVE")
        return commandOrNull(copy ? copyEntities : moveEntities, { ids: all, from: base, to: p });
      return commandOrNull(mirrorEntities, { ids: all, lineA: base, lineB: p, copy });
    };
    for (;;) {
      const mode = MODES[m] as Mode;
      yield* say(`** ${mode}${copy ? " (multiple)" : ""} **`);
      const keywords = [BASE, COPY, UNDO, EXIT];
      // The ghost: a cursor point read the way a click would answer this prompt.
      const preview = (p: Vec2) =>
        build(
          mode,
          mode === "ROTATE"
            ? { kind: "number", n: Math.atan2(p[1] - base[1], p[0] - base[0]) }
            : mode === "SCALE"
              ? { kind: "number", n: distance(base, p) }
              : { kind: "point", p },
        );
      const a =
        mode === "ROTATE"
          ? yield* ask({
              kind: "angle",
              prompt: "Specify rotation angle",
              keywords,
              base,
              allowNone: true,
              preview,
            })
          : mode === "SCALE"
            ? yield* ask({
                kind: "distance",
                prompt: "Specify scale factor",
                keywords,
                base,
                allowNone: true,
                preview,
              })
            : yield* ask({
                kind: "point",
                prompt:
                  mode === "MIRROR"
                    ? "Specify second point"
                    : `Specify ${mode === "STRETCH" ? "stretch" : "move"} point`,
                keywords,
                allowNone: true,
                base,
                preview,
              });
      if (a.kind === "none") {
        m = (m + 1) % MODES.length;
        continue;
      }
      if (a.kind === "keyword") {
        if (a.name === EXIT.name) return;
        if (a.name === COPY.name) copy = true;
        if (a.name === UNDO.name) {
          if (copies === 0) return; // nothing of ours to take back: the editor's next Undo reaches the drawing
          yield { kind: "undoOwn" };
          copies--;
        }
        if (a.name === BASE.name) {
          const b = yield* ask({ kind: "point", prompt: "Specify base point" });
          if (b.kind === "point") base = b.p;
        }
        continue;
      }
      const cmd = accepted(ctx, build(mode, a));
      if (!cmd) continue;
      if (!(yield* commit(cmd))) continue;
      if (!copy) return;
      copies++;
    }
  },
};
