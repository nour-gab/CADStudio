import type { Entity } from "@cadweb/doc-model";
import { kw } from "../prompt";
import type { CommandDef, ScriptContext } from "../runtime";
import { ask, say } from "../script";
import { pickable } from "../select-query";
import { lineweightName, matchNames, parseLineweight } from "./layer";
import { entityColorName, parseEntityColor } from "./props";

/** What the selection commands may select: on a shown, unlocked layer. */
const candidates = (ctx: ScriptContext): Entity[] =>
  ctx
    .doc()
    .entities.values()
    .filter((e) => pickable(ctx.doc(), e));

type Value = number | string;
/** A property QSELECT can test: its value on an entity, and how typed text becomes a value. */
type Prop = {
  readonly label: string;
  readonly get: (e: Entity) => Value | undefined;
  readonly parse: (text: string) => Value | null;
};
const text = (t: string): Value => t.trim();
const num = (t: string): Value | null => {
  const n = Number(t.trim());
  return t.trim() !== "" && Number.isFinite(n) ? n : null;
};

/** The general properties every object has (QSELECT's "Multiple" object type lists only these). */
const general = (ctx: ScriptContext): Prop[] => [
  {
    label: "Color",
    get: (e) => entityColorName(e.color),
    parse: (t) => {
      const c = parseEntityColor(t);
      return c === undefined ? null : entityColorName(c ?? undefined);
    },
  },
  { label: "Layer", get: (e) => ctx.doc().layers[e.layerId]?.name, parse: text },
  { label: "Linetype", get: (e) => e.linetype ?? "ByLayer", parse: text },
  {
    label: "Lineweight",
    get: (e) => e.lineweight ?? -1,
    parse: (t) => (t.trim().toLowerCase() === "bylayer" ? -1 : parseLineweight(t)),
  },
  { label: "Linetype scale", get: (e) => e.ltscale ?? 1, parse: num },
];

/** The geometry properties of one object type (the registry's fields: Radius, Length, Area…). */
const geometry = (ctx: ScriptContext, type: string): Prop[] => {
  const sample = ctx
    .doc()
    .entities.values()
    .find((e) => e.type === type);
  if (!sample) return [];
  return ctx.registry.properties(sample).map((f) => ({
    label: f.label,
    get: (e: Entity) => {
      const v = ctx.registry.properties(e).find((g) => g.key === f.key)?.value;
      return typeof v === "boolean" ? (v ? "Yes" : "No") : v;
    },
    // angles are radians in the drawing and degrees when typed, as in the Properties palette
    parse:
      f.kind === "angle"
        ? (t: string) => {
            const n = num(t);
            return n === null ? null : ((n as number) * Math.PI) / 180;
          }
        : typeof f.value === "boolean"
          ? text
          : num,
  }));
};

const squash = (s: string) => s.replace(/\s+/g, "").toLowerCase();
const same = (a: Value, b: Value) =>
  typeof a === "number" && typeof b === "number"
    ? Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b))
    : String(a).toLowerCase() === String(b).toLowerCase();

const TYPES = ["ANy", "Line", "Circle", "ARc", "Ellipse", "Polyline"].map(kw);
const OPERATORS = [
  "Equals",
  "Not equal",
  "Greater than",
  "Less than",
  "Wildcard",
  "Select all",
].map(kw);
const ENTIRE = kw("Entire drawing");
const CURRENT = kw("Current selection");
const INCLUDE = kw("Include");
const EXCLUDE = kw("Exclude");

/**
 * QSELECT (Step 23): the Quick Select dialog as prompts, so scripts and the agent can use it.
 * Apply to (when something is selected), object type, property, operator, value, Include or
 * Exclude, Append. The result replaces the selection (or adds to it with Append).
 */
export const QSELECT: CommandDef = {
  name: "QSELECT",
  aliases: [],
  summary:
    "Select objects by type and one property compared to a value (=, <>, >, <, wildcard), including or excluding them.",
  ribbon: { panel: "Utilities", label: "Quick Select" },
  *script(ctx) {
    const current = [...ctx.selection()];
    let scope = candidates(ctx);
    if (current.length > 0) {
      const s = yield* ask({
        kind: "keyword",
        prompt: "Apply to",
        keywords: [ENTIRE, CURRENT],
        default: ENTIRE.name,
      });
      if (s.kind !== "keyword") return;
      if (s.name === CURRENT.name) {
        const keep = new Set(current);
        scope = scope.filter((e) => keep.has(e.id));
      }
    }
    const t = yield* ask({
      kind: "keyword",
      prompt: "Object type",
      keywords: TYPES,
      default: "ANy",
    });
    if (t.kind !== "keyword") return;
    const type = t.name === "ANy" ? null : t.name.toLowerCase();
    const props = [...general(ctx), ...(type ? geometry(ctx, type) : [])];
    yield* say(`Properties: ${props.map((p) => p.label).join(", ")}`);
    const pa = yield* ask({ kind: "text", prompt: "Property", default: "Color" });
    if (pa.kind !== "text") return;
    const want = squash(pa.text || "Color");
    const prefixed = props.filter((p) => squash(p.label).startsWith(want));
    const prop =
      props.find((p) => squash(p.label) === want) ??
      (prefixed.length === 1 ? prefixed[0] : undefined);
    if (!prop) {
      yield* say(`No property ${pa.text} for this object type.`);
      return;
    }
    const o = yield* ask({
      kind: "keyword",
      prompt: "Operator",
      keywords: OPERATORS,
      default: "Equals",
    });
    if (o.kind !== "keyword") return;
    let test = (_: Entity) => true;
    if (o.name !== "Select all") {
      const v = yield* ask({ kind: "text", prompt: "Value" });
      if (v.kind !== "text") return;
      if (o.name === "Wildcard") {
        test = (e) => {
          const x = prop.get(e);
          return x !== undefined && matchNames([String(x)], v.text).length > 0;
        };
      } else {
        const want = prop.parse(v.text);
        if (want === null) {
          yield* say("Invalid value.");
          return;
        }
        const order = o.name === "Greater than" ? 1 : o.name === "Less than" ? -1 : 0;
        if (order !== 0 && typeof want !== "number") {
          yield* say(`${o.name} needs a numeric property.`);
          return;
        }
        test = (e) => {
          const x = prop.get(e);
          if (x === undefined) return false;
          if (order === 0) return same(x, want) === (o.name === "Equals");
          return typeof x === "number" && !same(x, want) && (x - (want as number)) * order > 0;
        };
      }
    }
    const h = yield* ask({
      kind: "keyword",
      prompt: "How to apply",
      keywords: [INCLUDE, EXCLUDE],
      default: INCLUDE.name,
    });
    if (h.kind !== "keyword") return;
    const exclude = h.name === EXCLUDE.name;
    const ap = yield* ask({
      kind: "keyword",
      prompt: "Append to current selection set?",
      keywords: [kw("Yes"), kw("No")],
      default: "No",
    });
    if (ap.kind !== "keyword") return;
    const found = scope
      .filter((e) => (type === null || e.type === type) && test(e) !== exclude)
      .map((e) => e.id);
    const ids = ap.name === "Yes" ? [...new Set([...current, ...found])] : found;
    yield { kind: "select", ids };
    yield* say(`${found.length} item(s) selected.`);
  },
};

const SETTINGS = kw("SEttings");
/** SELECTSIMILARMODE bits we have properties for (plot style, object style and name: none yet). */
const SIMILAR: readonly [number, (ctx: ScriptContext, e: Entity) => unknown][] = [
  [1, (_, e) => entityColorName(e.color)],
  [2, (_, e) => e.layerId],
  [4, (_, e) => (e.linetype ?? "ByLayer").toUpperCase()],
  [8, (_, e) => e.ltscale ?? 1],
  [16, (_, e) => lineweightName(e.lineweight ?? -1)],
];

/**
 * SELECTSIMILAR (Step 23): every object of the same type that also shares the properties chosen
 * by SELECTSIMILARMODE (default 130: layer, and name for named objects). SEttings changes the mode.
 */
export const SELECTSIMILAR: CommandDef = {
  name: "SELECTSIMILAR",
  aliases: [],
  summary:
    "Select every object of the same type as the chosen ones that also matches the properties SELECTSIMILARMODE names (default: layer).",
  ribbon: { panel: "Utilities", label: "Select Similar" },
  *script(ctx) {
    let chosen = ctx.vars.num("PICKFIRST") === 1 ? [...ctx.selection()] : [];
    while (chosen.length === 0) {
      const a = yield* ask({ kind: "selection", prompt: "Select objects", keywords: [SETTINGS] });
      if (a.kind === "selection") {
        if (a.ids.length === 0) return;
        chosen = [...a.ids];
      } else if (a.kind === "keyword") {
        const cur = ctx.vars.num("SELECTSIMILARMODE");
        const v = yield* ask({
          kind: "text",
          prompt: `Enter new value for SELECTSIMILARMODE (1 color, 2 layer, 4 linetype, 8 linetype scale, 16 lineweight)`,
          default: String(cur),
        });
        if (v.kind !== "text") return;
        const n = Number(v.text || cur);
        if (!Number.isInteger(n) || n < 0 || n > 255)
          yield* say("Requires an integer between 0 and 255.");
        else ctx.vars.set("SELECTSIMILARMODE", n);
      } else return;
    }
    const doc = ctx.doc();
    const mode = ctx.vars.num("SELECTSIMILARMODE");
    const tests = SIMILAR.filter(([bit]) => (mode & bit) !== 0).map(([, get]) => get);
    const key = (e: Entity) => JSON.stringify([e.type, ...tests.map((get) => get(ctx, e))]);
    const keys = new Set(
      chosen.flatMap((id) => {
        const e = doc.entities.get(id);
        return e ? [key(e)] : [];
      }),
    );
    const ids = candidates(ctx)
      .filter((e) => keys.has(key(e)))
      .map((e) => e.id);
    yield { kind: "select", ids };
    yield* say(`${ids.length} found`);
  },
};
