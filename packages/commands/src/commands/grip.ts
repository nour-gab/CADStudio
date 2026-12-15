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
import type { Answer, CommandDef, Reply, ScriptContext, Step } from "../runtime";
import { accepted, ask, commit, say } from "../script";
import { objects } from "./modify";

const BASE = kw("Base point");
const COPY = kw("Copy");
const UNDO = kw("Undo");
const EXIT = kw("eXit");
const REFERENCE = kw("Reference");
const MULTIPLE = kw("Multiple");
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
 * ROTATE's and SCALE's Reference option: the angle (or length) the selection has now, then the one
 * it should have; the answer is the rotation (new − reference) or the factor (new / reference).
 * shortcut: the reference's Points sub-option (two picked points) is not offered.
 */
function* reference(
  mode: Mode,
  base: Vec2,
  build: (n: number) => Command | null,
): Generator<Step, number | null, Reply> {
  if (mode === "ROTATE") {
    const r = yield* ask({
      kind: "angle",
      prompt: "Specify reference angle",
      base,
      allowNone: true,
    });
    const from = r.kind === "number" ? r.n : 0;
    const n = yield* ask({
      kind: "angle",
      prompt: "Specify new angle",
      base,
      preview: (p) => build(Math.atan2(p[1] - base[1], p[0] - base[0]) - from),
    });
    return n.kind === "number" ? n.n - from : null;
  }
  const r = yield* ask({ kind: "distance", prompt: "Specify reference length", base, default: 1 });
  const from = r.kind === "number" && r.n > 0 ? r.n : 1;
  const n = yield* ask({
    kind: "distance",
    prompt: "Specify new length",
    base,
    default: 1,
    preview: (p) => build(distance(base, p) / from),
  });
  return n.kind === "number" ? n.n / from : null;
}

/**
 * Grip editing (Step 23), as a command so the agent, scripts and the mouse share it: the editor
 * starts GRIP with the clicked grip as the first answer. Enter (or Space) cycles
 * STRETCH → MOVE → ROTATE → SCALE → MIRROR; Copy keeps the mode open for more copies; Undo takes
 * back the last copy; eXit (or Esc) ends. Only grips of editable entities: never locked layers.
 * Multiple: several hot grips (Shift+click in the editor), the last one is the base; in STRETCH
 * they all move by the same displacement. ROTATE and SCALE take a Reference angle or length.
 */
export const GRIP: CommandDef = {
  name: "GRIP",
  aliases: [],
  summary: "Edit the selection by a grip: stretch, move, rotate, scale or mirror (Enter cycles).",
  *script(ctx) {
    const ids = yield* objects(ctx);
    if (ids.length === 0) return;
    yield { kind: "select", ids }; // a grip edit leaves its objects selected, as in the reference
    const g = yield* ask({ kind: "point", prompt: "Specify grip", keywords: [MULTIPLE] });
    const hots: Vec2[] = [];
    if (g.kind === "point") hots.push(g.p);
    else if (g.kind === "keyword")
      for (;;) {
        const h = yield* ask({ kind: "point", prompt: "Specify hot grip", allowNone: true });
        if (h.kind !== "point") break;
        hots.push(h.p);
      }
    const hot = hots.at(-1);
    if (!hot) return;
    const grips = hots.flatMap((h) => gripsAt(ctx, ids, h));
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
        // Several hot grips: each moves by the displacement. One: it lands exactly on the point.
        if (hots.length > 1) return commandOrNull(stretchGrips, { grips, from: base, to: p, copy });
        const to: Vec2 = base === hot ? p : [hot[0] + p[0] - base[0], hot[1] + p[1] - base[1]];
        return commandOrNull(stretchGrips, { grips, to, copy });
      }
      if (mode === "MOVE")
        return commandOrNull(copy ? copyEntities : moveEntities, { ids: all, from: base, to: p });
      return commandOrNull(mirrorEntities, { ids: all, lineA: base, lineB: p, copy });
    };
    for (;;) {
      const mode = MODES[m] as Mode;
      yield* say(`** ${mode}${copy ? " (multiple)" : ""} **`);
      const keywords =
        mode === "ROTATE" || mode === "SCALE"
          ? [BASE, COPY, UNDO, REFERENCE, EXIT]
          : [BASE, COPY, UNDO, EXIT];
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
      let a =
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
        if (a.name !== REFERENCE.name) continue;
        const ref = yield* reference(mode, base, (n) => build(mode, { kind: "number", n }));
        if (ref === null) continue;
        a = { kind: "number", n: ref };
      }
      const cmd = accepted(ctx, build(mode, a));
      if (!cmd) continue;
      if (!(yield* commit(cmd))) continue;
      if (!copy) return;
      copies++;
    }
  },
};
