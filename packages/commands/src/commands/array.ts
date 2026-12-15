import type { Entity } from "@cadweb/doc-model";
import { arrayEntities } from "@cadweb/engine";
import { type BBox, bboxUnion, rotate, type Vec2 } from "@cadweb/geometry";
import { commandOrNull } from "../dry-run";
import { editableIds } from "../editable";
import { curveOf, walker } from "../modify/curves";
import { kw } from "../prompt";
import type { CommandDef, Reply, ScriptContext, Step } from "../runtime";
import { accepted, ask, commit, say } from "../script";
import { MAX_PREVIEW_ENTITIES, objects } from "./modify";

/*
 * Step 27: ARRAY, ARRAYRECT, ARRAYPOLAR, ARRAYPATH. Each edits its settings at one prompt with the
 * whole array previewed, and Enter (eXit) makes every copy in one engine `array` command: one
 * Undo. Arrays are not associative (ARRAYCLASSIC; associative arrays are blocks, Part 4).
 * shortcut: a click at "Select grip to edit array" does nothing (no array grips until arrays are
 * associative); the options are typed.
 */

type Item = { readonly to: Vec2; readonly angle: number };

const EXIT = kw("eXit");
const YES_NO = [kw("Yes"), kw("No")];
/** The engine's limit: more copies than this in one command are refused before anything runs. */
const MAX_ITEMS = 100_000;

/** The array's copies (not the original at item 0), the preview's capped to a few thousand entities. */
const arrayCmd = (
  ctx: ScriptContext,
  ids: readonly string[],
  base: Vec2,
  items: readonly Item[],
  preview: boolean,
) => {
  const which = editableIds(preview ? ids.slice(0, MAX_PREVIEW_ENTITIES) : ids, ctx.doc());
  const room = Math.max(1, Math.floor(MAX_PREVIEW_ENTITIES / Math.max(which.length, 1)));
  const list = preview ? items.slice(0, room) : items;
  if (which.length === 0 || list.length === 0) return null;
  return commandOrNull(arrayEntities, { ids: which, base, items: [...list] });
};

/** A whole number typed (or Enter for the default); null on Esc. */
function* count(prompt: string, def: number, base: Vec2): Generator<Step, number | null, Reply> {
  for (;;) {
    const a = yield* ask({
      kind: "distance",
      prompt,
      base,
      allowNone: true,
      defaultText: `${def}`,
    });
    if (a.kind === "none") return def;
    if (a.kind !== "number") return null;
    if (Number.isInteger(a.n) && a.n >= 1 && a.n <= MAX_ITEMS) return a.n;
    yield* say(`Requires an integer between 1 and ${MAX_ITEMS}.`);
  }
}

function* yesNo(prompt: string, yes: boolean): Generator<Step, boolean | null, Reply> {
  const a = yield* ask({ kind: "keyword", prompt, keywords: YES_NO, default: yes ? "Yes" : "No" });
  return a.kind === "keyword" ? a.name === "Yes" : null;
}

/**
 * The editing loop all three share: the options at "Select grip to edit array", the array
 * previewed, Enter or eXit commits. `option` handles one keyword; false ends the command (Esc).
 */
function* edit(
  ctx: ScriptContext,
  ids: readonly string[],
  base: Vec2,
  keywords: ReturnType<typeof kw>[],
  items: () => Item[],
  option: (name: string) => Generator<Step, boolean, Reply>,
): Generator<Step, void, Reply> {
  for (;;) {
    const a = yield* ask({
      kind: "point",
      prompt: "Select grip to edit array",
      keywords: [...keywords, EXIT],
      allowNone: true,
      defaultText: "eXit",
      preview: () => arrayCmd(ctx, ids, base, items(), true),
    });
    if (a.kind === "none" || (a.kind === "keyword" && a.name === EXIT.name)) {
      const all = items();
      if (all.length > MAX_ITEMS) {
        yield* say(`An array is limited to ${MAX_ITEMS} items.`);
        continue;
      }
      const c = accepted(ctx, arrayCmd(ctx, ids, base, all, false));
      if (c) yield* commit(c);
      return;
    }
    if (a.kind === "keyword") {
      if (!(yield* option(a.name))) return;
    } else if (a.kind !== "point") return;
  }
}

const boundsOf = (ctx: ScriptContext, ids: readonly string[]): BBox =>
  ids.map((id) => ctx.registry.bounds(ctx.doc().entities.get(id) as Entity)).reduce(bboxUnion);

/** 1.5 × the selection's size, as the reference's default spacing (1 for a point or an XLINE). */
const spacingOf = (lo: number, hi: number, other: number): number => {
  const size = Number.isFinite(hi - lo) && hi - lo > 0 ? hi - lo : other;
  return Number.isFinite(size) && size > 0 ? 1.5 * size : 1;
};

function* rectangular(ctx: ScriptContext, ids: readonly string[]): Generator<Step, void, Reply> {
  yield* say("Type = Rectangular  Associative = No");
  const b = boundsOf(ctx, ids);
  let [cols, rows] = [4, 3];
  let dx = spacingOf(b.minX, b.maxX, b.maxY - b.minY);
  let dy = spacingOf(b.minY, b.maxY, b.maxX - b.minX);
  const base: Vec2 = [0, 0];
  const items = () => {
    const out: Item[] = [];
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) if (r || c) out.push({ to: [c * dx, r * dy], angle: 0 });
    return out;
  };
  const corner: Vec2 = [b.minX, b.minY];
  /** A spacing, or with Total the distance between the first and last, divided out. */
  function* spacing(what: "columns" | "rows", n: number, d: number) {
    const a = yield* ask({
      kind: "distance",
      prompt: `Specify the distance between ${what}`,
      keywords: [kw("Total")],
      base: corner,
      default: d,
    });
    if (a.kind === "number") return a.n;
    if (a.kind !== "keyword") return null;
    const t = yield* ask({
      kind: "distance",
      prompt: `Specify the total distance between first and last ${what}`,
      base: corner,
      default: d * (n - 1),
    });
    return t.kind === "number" ? (n > 1 ? t.n / (n - 1) : d) : null;
  }
  yield* edit(
    ctx,
    ids,
    base,
    [kw("COUnt"), kw("Spacing"), kw("COLumns"), kw("Rows")],
    items,
    function* (name) {
      if (name === "COUnt") {
        const c = yield* count("Enter the number of columns", cols, corner);
        if (c === null) return false;
        const r = yield* count("Enter the number of rows", rows, corner);
        if (r === null) return false;
        [cols, rows] = [c, r];
      } else if (name === "Spacing") {
        const x = yield* ask({
          kind: "distance",
          prompt: "Specify the distance between columns",
          base: corner,
          default: dx,
        });
        if (x.kind !== "number") return false;
        const y = yield* ask({
          kind: "distance",
          prompt: "Specify the distance between rows",
          base: corner,
          default: dy,
        });
        if (y.kind !== "number") return false;
        [dx, dy] = [x.n, y.n];
      } else if (name === "COLumns") {
        const c = yield* count("Enter the number of columns", cols, corner);
        if (c === null) return false;
        cols = c;
        const d = yield* spacing("columns", cols, dx);
        if (d === null) return false;
        dx = d;
      } else {
        const r = yield* count("Enter the number of rows", rows, corner);
        if (r === null) return false;
        rows = r;
        const d = yield* spacing("rows", rows, dy);
        if (d === null) return false;
        dy = d;
      }
      return true;
    },
  );
}

const TURN = 2 * Math.PI;

function* polar(ctx: ScriptContext, ids: readonly string[]): Generator<Step, void, Reply> {
  yield* say("Type = Polar  Associative = No");
  const c = yield* ask({ kind: "point", prompt: "Specify center point of array" });
  if (c.kind !== "point") return;
  const center = c.p;
  let [n, fill, turn] = [6, TURN, true];
  const between = () => (Math.abs(fill) >= TURN ? fill / n : fill / Math.max(n - 1, 1));
  // shortcut: the items' reference point is the selection's centre (the reference uses the last
  // object's own base point), it only matters with ROTate items No
  const b = boundsOf(ctx, ids);
  const ref: Vec2 = Number.isFinite(b.maxX - b.minX + b.maxY - b.minY)
    ? [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2]
    : center;
  const items = () =>
    Array.from({ length: n - 1 }, (_, k): Item => {
      const a = (k + 1) * between();
      // turned: the same as turning about the centre, said as a turn about ref then a move
      return { to: rotate(ref, a, center), angle: turn ? a : 0 };
    });
  const deg = (r: number) => String(Math.round(((r * 180) / Math.PI) * 1e6) / 1e6);
  yield* edit(
    ctx,
    ids,
    ref,
    [kw("Items"), kw("Angle between"), kw("Fill angle"), kw("ROTate items")],
    items,
    function* (name) {
      if (name === "Items") {
        const k = yield* count("Enter number of items in array", n, center);
        if (k === null) return false;
        n = k;
      } else if (name === "Angle between") {
        const a = yield* ask({
          kind: "angle",
          prompt: "Specify angle between items",
          base: center,
          allowNone: true,
          defaultText: deg(between()),
        });
        if (a.kind === "number") fill = Math.max(-TURN, Math.min(TURN, a.n * (n - 1)));
        else if (a.kind !== "none") return false;
      } else if (name === "Fill angle") {
        const a = yield* ask({
          kind: "angle",
          prompt: "Specify the angle to fill (+=ccw, -=cw)",
          base: center,
          allowNone: true,
          defaultText: deg(fill),
        });
        if (a.kind === "number") {
          if (a.n === 0 || Math.abs(a.n) > TURN) yield* say("Requires a nonzero angle up to 360.");
          else fill = a.n;
        } else if (a.kind !== "none") return false;
      } else {
        const y = yield* yesNo("Rotate arrayed items?", turn);
        if (y === null) return false;
        turn = y;
      }
      return true;
    },
  );
}

function* path(ctx: ScriptContext, ids: readonly string[]): Generator<Step, void, Reply> {
  yield* say("Type = Path  Associative = No");
  let curve: ReturnType<typeof walker> | null = null;
  while (!curve) {
    const a = yield* ask({ kind: "selection", prompt: "Select path curve", single: true });
    if (a.kind !== "selection") return;
    const e = ctx.doc().entities.get(a.ids[0] ?? "");
    const c = e && curveOf(ctx.registry, e);
    const w = c && walker(c);
    if (w && Number.isFinite(w.total) && w.total > 0) curve = w;
    else yield* say("Path curve must be a line, arc, circle, ellipse or polyline.");
  }
  const w = curve;
  const b = boundsOf(ctx, ids);
  let measure = true;
  let gap = spacingOf(b.minX, b.maxX, b.maxY - b.minY);
  let n = Math.min(Math.floor(w.total / gap) + 1, MAX_ITEMS);
  let align = true;
  const start = w.point(0);
  const a0 = w.angle(0);
  // The originals stand at the path's start (the default base point); each copy is the same
  // placement further along, turned with the path when Align items is on.
  const items = () =>
    Array.from({ length: Math.max(n - 1, 0) }, (_, k): Item => {
      const s = measure ? (k + 1) * gap : ((k + 1) * w.total) / Math.max(n - 1, 1);
      return { to: w.point(s), angle: align ? w.angle(s) - a0 : 0 };
    }).filter((_, k) => !measure || (k + 1) * gap <= w.total * (1 + 1e-12));
  yield* edit(
    ctx,
    ids,
    start,
    [kw("Method"), kw("Items"), kw("Align items")],
    items,
    function* (name) {
      if (name === "Method") {
        const m = yield* ask({
          kind: "keyword",
          prompt: "Enter path method",
          keywords: [kw("Divide"), kw("Measure")],
          default: measure ? "Measure" : "Divide",
        });
        if (m.kind !== "keyword") return false;
        measure = m.name === "Measure";
      } else if (name === "Items") {
        if (measure) {
          const d = yield* ask({
            kind: "distance",
            prompt: "Specify the distance between items along path",
            base: start,
            default: gap,
          });
          if (d.kind !== "number") return false;
          if (!(d.n > 0)) {
            yield* say("Value must be positive and nonzero.");
            return true;
          }
          gap = d.n;
          const most = Math.min(Math.floor(w.total / gap + 1e-9) + 1, MAX_ITEMS);
          const k = yield* count("Specify number of items", most, start);
          if (k === null) return false;
          n = Math.min(k, most);
        } else {
          const k = yield* count("Enter number of items along path", n, start);
          if (k === null) return false;
          n = k;
        }
      } else {
        const y = yield* yesNo("Align arrayed items to the path?", align);
        if (y === null) return false;
        align = y;
      }
      return true;
    },
  );
}

const TYPES = [kw("Rectangular"), kw("PAth"), kw("POlar")];

export const ARRAY: CommandDef = {
  name: "ARRAY",
  aliases: ["AR"],
  summary: "Copy objects in a rectangular, polar or path array (not associative).",
  ribbon: { panel: "Modify", label: "Array" },
  *script(ctx) {
    const ids = yield* objects(ctx);
    if (ids.length === 0) return;
    const t = yield* ask({
      kind: "keyword",
      prompt: "Enter array type",
      keywords: TYPES,
      default: "Rectangular",
    });
    if (t.kind !== "keyword") return;
    if (t.name === "PAth") yield* path(ctx, ids);
    else if (t.name === "POlar") yield* polar(ctx, ids);
    else yield* rectangular(ctx, ids);
  },
};

const typed = (
  name: string,
  summary: string,
  body: (ctx: ScriptContext, ids: readonly string[]) => Generator<Step, void, Reply>,
): CommandDef => ({
  name,
  aliases: [],
  summary,
  *script(ctx) {
    const ids = yield* objects(ctx);
    if (ids.length > 0) yield* body(ctx, ids);
  },
});

export const ARRAYRECT = typed("ARRAYRECT", "Copy objects in rows and columns.", rectangular);
export const ARRAYPOLAR = typed("ARRAYPOLAR", "Copy objects around a centre point.", polar);
export const ARRAYPATH = typed("ARRAYPATH", "Copy objects along a path curve.", path);
