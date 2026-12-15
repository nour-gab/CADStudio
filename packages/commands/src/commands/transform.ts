import type { Entity } from "@cadweb/doc-model";
import type { Command } from "@cadweb/engine";
import {
  copyEntities,
  mirrorEntities,
  rotateEntities,
  scaleEntities,
  stretchEntities,
} from "@cadweb/engine";
import { distance, type Vec2 } from "@cadweb/geometry";
import { commandOrNull } from "../dry-run";
import { editableIds } from "../editable";
import { kw } from "../prompt";
import type { CommandDef, Reply, ScriptContext, Step } from "../runtime";
import { accepted, ask, commit, say } from "../script";
import { matchesQuery } from "../select-query";
import { MAX_PREVIEW_ENTITIES, objects } from "./modify";

/*
 * Step 27 part 1: COPY, ROTATE, SCALE, MIRROR. Each is the selection, a base point and one engine
 * command (copy, rotate, scale, mirror), previewed by dry run like MOVE.
 */

const COPY_KW = kw("Copy");
const REFERENCE = kw("Reference");
const POINTS = kw("Points");

/** The ids still there (undo or the agent may have deleted some meanwhile), the preview's first. */
const live = (ctx: ScriptContext, ids: readonly string[], preview: boolean) =>
  editableIds(preview ? ids.slice(0, MAX_PREVIEW_ENTITIES) : ids, ctx.doc());

function* run(ctx: ScriptContext, cmd: Command | null): Generator<Step, boolean, Reply> {
  const c = accepted(ctx, cmd);
  return c ? yield* commit(c) : false;
}

/** A length typed, or measured between two picked points (Reference, Points). */
function* length(prompt: string, base: Vec2, def: number): Generator<Step, number | null, Reply> {
  const a = yield* ask({ kind: "distance", prompt, base, default: def });
  if (a.kind !== "number") return null;
  if (!a.at) return a.n;
  const b = yield* ask({ kind: "point", prompt: "Specify second point", base: a.at });
  return b.kind === "point" ? distance(a.at, b.p) : null;
}

/** The direction of the line between two picked points (ROTATE Points). */
function* twoPointAngle(): Generator<Step, number | null, Reply> {
  const a = yield* ask({ kind: "point", prompt: "Specify first point" });
  if (a.kind !== "point") return null;
  const b = yield* ask({ kind: "point", prompt: "Specify second point", base: a.p });
  return b.kind === "point" ? Math.atan2(b.p[1] - a.p[1], b.p[0] - a.p[0]) : null;
}

const COPY_MODE = kw("mOde");
const ARRAY = kw("Array");
const EXIT = kw("Exit");
const UNDO = kw("Undo");
const FIT = kw("Fit");
const DISPLACEMENT = kw("Displacement");

export const COPY: CommandDef = {
  name: "COPY",
  aliases: ["CO", "CP"],
  summary: "Copy objects by a base point and second points (several copies unless COPYMODE is 1).",
  ribbon: { panel: "Modify", label: "Copy" },
  *script(ctx) {
    const ids = yield* objects(ctx);
    if (ids.length === 0) return;
    const make = (from: Vec2, to: Vec2, count = 1, preview = false) => {
      const which = live(ctx, ids, preview);
      if (which.length === 0 || (from[0] === to[0] && from[1] === to[1])) return null;
      return commandOrNull(copyEntities, { ids: which, from, to, count });
    };
    let base: Vec2 | null = null;
    while (!base) {
      const single = ctx.vars.num("COPYMODE") === 1;
      yield* say(`Current settings:  Copy mode = ${single ? "Single" : "Multiple"}`);
      const a = yield* ask({
        kind: "point",
        prompt: "Specify base point",
        keywords: [DISPLACEMENT, COPY_MODE],
        allowNone: true,
        defaultText: "Displacement",
      });
      if (a.kind === "point") base = a.p;
      else if (a.kind === "keyword" && a.name === COPY_MODE.name) {
        const m = yield* ask({
          kind: "keyword",
          prompt: "Enter a copy mode option",
          keywords: [kw("Single"), kw("Multiple")],
          default: single ? "Single" : "Multiple",
        });
        if (m.kind === "keyword") ctx.vars.set("COPYMODE", m.name === "Single" ? 1 : 0);
      } else if (a.kind === "none" || a.kind === "keyword") {
        const d = yield* ask({
          kind: "point",
          prompt: "Specify displacement",
          allowNone: true,
          defaultText: "0.0000,0.0000",
          base: [0, 0],
          preview: (p) => make([0, 0], p, 1, true),
        });
        if (d.kind === "point") yield* run(ctx, make([0, 0], d.p));
        return;
      } else return;
    }
    const from = base;
    let done = 0;
    for (;;) {
      const keywords = done === 0 ? [ARRAY] : [ARRAY, EXIT, UNDO];
      const a = yield* ask({
        kind: "point",
        prompt: "Specify second point",
        keywords,
        allowNone: true,
        defaultText: done === 0 ? "use first point as displacement" : "Exit",
        base: from,
        preview: (p) => make(from, p, 1, true),
      });
      if (a.kind === "none") {
        if (done === 0) yield* run(ctx, make([0, 0], from));
        return;
      }
      if (a.kind === "keyword" && a.name === EXIT.name) return;
      if (a.kind === "keyword" && a.name === UNDO.name) {
        yield { kind: "undoOwn" };
        done--;
        continue;
      }
      if (a.kind === "keyword") {
        // Array: n items counting the original, one step apart, or Fit them between the points
        const n = yield* ask({
          kind: "distance",
          prompt: "Enter number of items to array",
          base: from,
        });
        if (n.kind !== "number" || !Number.isInteger(n.n) || n.n < 2) {
          yield* say("Requires an integer between 2 and 32767.");
          continue;
        }
        let fit = false;
        const k = n.n - 1; // copies besides the original
        const arrayCmd = (q: Vec2, preview: boolean) =>
          make(
            from,
            fit ? [from[0] + (q[0] - from[0]) / k, from[1] + (q[1] - from[1]) / k] : q,
            k,
            preview,
          );
        for (;;) {
          const p = yield* ask({
            kind: "point",
            prompt: "Specify second point",
            keywords: fit ? [] : [FIT],
            base: from,
            preview: (q) => arrayCmd(q, true),
          });
          if (p.kind === "keyword") {
            fit = true;
            continue;
          }
          if (p.kind === "point" && (yield* run(ctx, arrayCmd(p.p, false)))) done++;
          break;
        }
        if (ctx.vars.num("COPYMODE") === 1) return;
        continue;
      }
      if (a.kind !== "point") return;
      if (yield* run(ctx, make(from, a.p))) done++;
      if (ctx.vars.num("COPYMODE") === 1) return;
    }
  },
};

export const ROTATE: CommandDef = {
  name: "ROTATE",
  aliases: ["RO"],
  summary: "Rotate objects around a base point by an angle or to a reference.",
  ribbon: { panel: "Modify", label: "Rotate" },
  *script(ctx) {
    yield* say(
      `Current positive angle in UCS:  ANGDIR=${ctx.vars.num("ANGDIR") === 1 ? "clockwise" : "counterclockwise"}  ANGBASE=0`,
    );
    const ids = yield* objects(ctx);
    if (ids.length === 0) return;
    const b = yield* ask({ kind: "point", prompt: "Specify base point" });
    if (b.kind !== "point") return;
    const about = b.p;
    let copy = false;
    const make = (angle: number, preview = false) => {
      const which = live(ctx, ids, preview);
      if (which.length === 0 || angle === 0) return null;
      return commandOrNull(rotateEntities, { ids: which, angle, about, copy });
    };
    const towards = (p: Vec2) => Math.atan2(p[1] - about[1], p[0] - about[0]);
    for (;;) {
      // shortcut: ANGDIR is shown but a typed angle always turns counter-clockwise, until a
      // student exercise sets ANGDIR (the answer does not say whether it was typed or clicked)
      const a = yield* ask({
        kind: "angle",
        prompt: "Specify rotation angle",
        defaultText: "0",
        keywords: [COPY_KW, REFERENCE],
        base: about,
        allowNone: true,
        preview: (p) => make(towards(p), true),
      });
      if (a.kind === "none") return;
      if (a.kind === "number") {
        yield* run(ctx, make(a.n));
        return;
      }
      if (a.kind !== "keyword") return;
      if (a.name === COPY_KW.name) {
        copy = true;
        yield* say("Rotating a copy of the selected objects.");
        continue;
      }
      // shortcut: a click gives the angle from the base point, not a two-point pick as in the
      // reference, until a parity session shows students pick reference angles off-base
      const r = yield* ask({
        kind: "angle",
        prompt: "Specify the reference angle",
        defaultText: "0",
        base: about,
        allowNone: true,
      });
      if (r.kind !== "number" && r.kind !== "none") return;
      const ref = r.kind === "number" ? r.n : 0;
      for (;;) {
        const n = yield* ask({
          kind: "angle",
          prompt: "Specify the new angle",
          defaultText: "0",
          keywords: [POINTS],
          base: about,
          allowNone: true,
          preview: (p) => make(towards(p) - ref, true),
        });
        if (n.kind === "number") yield* run(ctx, make(n.n - ref));
        else if (n.kind === "none") yield* run(ctx, make(-ref));
        else if (n.kind === "keyword") {
          const to = yield* twoPointAngle();
          if (to === null) return;
          yield* run(ctx, make(to - ref));
        }
        return;
      }
    }
  },
};

export const SCALE: CommandDef = {
  name: "SCALE",
  aliases: ["SC"],
  summary: "Scale objects around a base point by a factor or to a reference length.",
  ribbon: { panel: "Modify", label: "Scale" },
  *script(ctx) {
    const ids = yield* objects(ctx);
    if (ids.length === 0) return;
    const b = yield* ask({ kind: "point", prompt: "Specify base point" });
    if (b.kind !== "point") return;
    const about = b.p;
    let copy = false;
    const make = (factor: number, preview = false) => {
      const which = live(ctx, ids, preview);
      if (which.length === 0 || !(factor > 0) || factor === 1) return null;
      return commandOrNull(scaleEntities, { ids: which, factor, about, copy });
    };
    for (;;) {
      const a = yield* ask({
        kind: "distance",
        prompt: "Specify scale factor",
        keywords: [COPY_KW, REFERENCE],
        base: about,
        preview: (p) => make(distance(about, p), true),
      });
      if (a.kind === "number") {
        if (!(a.n > 0)) {
          yield* say("Value must be positive and nonzero.");
          continue;
        }
        yield* run(ctx, make(a.n));
        return;
      }
      if (a.kind !== "keyword") return;
      if (a.name === COPY_KW.name) {
        copy = true;
        yield* say("Scaling a copy of the selected objects.");
        continue;
      }
      const ref = yield* length("Specify reference length", about, 1);
      if (ref === null) return;
      if (!(ref > 0)) {
        yield* say("Value must be positive and nonzero.");
        continue;
      }
      for (;;) {
        const n = yield* ask({
          kind: "distance",
          prompt: "Specify new length",
          default: 1,
          keywords: [POINTS],
          base: about,
          allowNone: true,
          preview: (p) => make(distance(about, p) / ref, true),
        });
        let to: number | null = null;
        if (n.kind === "number") to = n.n;
        else if (n.kind === "keyword") to = yield* length("Specify first point", about, 1);
        if (to === null) return;
        yield* run(ctx, make(to / ref));
        return;
      }
    }
  },
};

export const MIRROR: CommandDef = {
  name: "MIRROR",
  aliases: ["MI"],
  summary: "Mirror objects across a line, keeping or erasing the originals.",
  ribbon: { panel: "Modify", label: "Mirror" },
  *script(ctx) {
    const ids = yield* objects(ctx);
    if (ids.length === 0) return;
    const a = yield* ask({ kind: "point", prompt: "Specify first point of mirror line" });
    if (a.kind !== "point") return;
    const lineA = a.p;
    const make = (lineB: Vec2, copy: boolean, preview = false) => {
      const which = live(ctx, ids, preview);
      if (which.length === 0 || distance(lineA, lineB) === 0) return null;
      return commandOrNull(mirrorEntities, { ids: which, lineA, lineB, copy });
    };
    const b = yield* ask({
      kind: "point",
      prompt: "Specify second point of mirror line",
      base: lineA,
      preview: (p) => make(p, true, true),
    });
    if (b.kind !== "point") return;
    const e = yield* ask({
      kind: "keyword",
      prompt: "Erase source objects?",
      keywords: [kw("Yes"), kw("No")],
      default: "No",
    });
    if (e.kind !== "keyword" && e.kind !== "none") return;
    yield* run(ctx, make(b.p, !(e.kind === "keyword" && e.name === "Yes")));
  },
};

/**
 * STRETCH: the points inside the crossing windows and polygons move, the rest stay (the registry's
 * per-type rule); objects picked one by one, outside every window, move whole, as the reference.
 */
export const STRETCH: CommandDef = {
  name: "STRETCH",
  aliases: ["S"],
  summary: "Stretch objects: points inside a crossing window or polygon move, the rest stay.",
  ribbon: { panel: "Modify", label: "Stretch" },
  *script(ctx) {
    // shortcut: a noun-verb set is cleared and asked again (the editor does not keep the window
    // it was made with), until students preselect before STRETCH
    if (ctx.selection().length > 0) yield { kind: "select", ids: [] };
    yield* say("Select objects to stretch by crossing-window or crossing-polygon...");
    const a = yield* ask({ kind: "selection", prompt: "Select objects" });
    if (a.kind !== "selection") return;
    const areas = (a.areas ?? []).map((pts) => [...pts]);
    const doc = ctx.doc();
    const ids = editableIds(a.ids, doc);
    if (ids.length === 0) return;
    const inArea = (id: string) =>
      areas.some((pts) =>
        matchesQuery(ctx.registry, doc.entities.get(id) as Entity, { kind: "cpolygon", pts }),
      );
    const stretch = ids.filter(inArea);
    const whole = ids.filter((id) => !stretch.includes(id));
    const make = (from: Vec2, to: Vec2, preview = false) => {
      const s = live(ctx, stretch, preview);
      const m = live(ctx, whole, preview);
      if (s.length + m.length === 0 || (from[0] === to[0] && from[1] === to[1])) return null;
      return commandOrNull(stretchEntities, { stretch: s, move: m, areas, from, to });
    };
    const b = yield* ask({
      kind: "point",
      prompt: "Specify base point",
      keywords: [kw("Displacement")],
      allowNone: true,
      defaultText: "Displacement",
    });
    if (b.kind === "none" || b.kind === "keyword") {
      const d = yield* ask({
        kind: "point",
        prompt: "Specify displacement",
        allowNone: true,
        defaultText: "0.0000,0.0000",
        base: [0, 0],
        preview: (p) => make([0, 0], p, true),
      });
      if (d.kind === "point") yield* run(ctx, make([0, 0], d.p));
      return;
    }
    if (b.kind !== "point") return;
    const from = b.p;
    const c = yield* ask({
      kind: "point",
      prompt: "Specify second point or <use first point as displacement>",
      allowNone: true,
      base: from,
      preview: (p) => make(from, p, true),
    });
    if (c.kind === "point") yield* run(ctx, make(from, c.p));
    else if (c.kind === "none") yield* run(ctx, make([0, 0], from));
  },
};
