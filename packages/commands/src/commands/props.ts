import { type Color, type Entity, layerByName } from "@cadweb/doc-model";
import { updateEntities } from "@cadweb/engine";
import { editableIds } from "../editable";
import { formatNumber, kw } from "../prompt";
import type { CommandDef, Reply, ScriptContext, Step } from "../runtime";
import { ask, commit, say, shell } from "../script";
import { colorName, lineweightName, parseLayerColor, parseLineweight } from "./layer";
import { objects } from "./modify";

/** The general properties every entity has (ByLayer = absent). Geometry is the registry's. */
export const GENERAL = ["layerId", "color", "linetype", "ltscale", "lineweight"] as const;
export type General = (typeof GENERAL)[number];

/** `BYLAYER` → null (remove), `BYBLOCK`, else a layer colour. Undefined: not a colour. */
export const parseEntityColor = (text: string): Color | null | undefined => {
  const t = text.trim().toUpperCase();
  if (t === "BYLAYER") return null;
  if (t === "BYBLOCK") return { kind: "byblock" };
  return parseLayerColor(text) ?? undefined;
};
export const entityColorName = (c: Color | undefined): string =>
  c === undefined ? "BYLAYER" : c.kind === "byblock" ? "BYBLOCK" : colorName(c);

/** The value all of `es` share for `key`, or VARIES (the Properties palette's `*VARIES*`). */
export const VARIES = Symbol("varies");
export const common = <K extends keyof Entity>(
  es: readonly Entity[],
  key: K,
): Entity[K] | typeof VARIES | undefined => {
  const first = JSON.stringify(es[0]?.[key]);
  return es.every((e) => JSON.stringify(e[key]) === first) ? es[0]?.[key] : VARIES;
};

function* change(
  ctx: ScriptContext,
  ids: readonly string[],
  set: Record<string, unknown>,
): Generator<Step, boolean, Reply> {
  const live = editableIds(ids, ctx.doc());
  if (live.length === 0) return false;
  return yield* commit(updateEntities({ changes: live.map((id) => ({ id, set })) }));
}

const CHPROP_OPTIONS = ["Color", "LAyer", "LType", "ltScale", "LWeight"].map(kw);

/** CHPROP: change general properties from the command line (the Properties palette types this). */
export const CHPROP: CommandDef = {
  name: "CHPROP",
  aliases: [],
  summary: "Change the colour, layer, linetype, linetype scale or lineweight of objects.",
  *script(ctx) {
    const ids = yield* objects(ctx);
    if (ids.length === 0) return;
    const prec = ctx.vars.num("LUPREC");
    for (;;) {
      const es = ids.map((id) => ctx.doc().entities.get(id)).filter((e): e is Entity => !!e);
      if (es.length === 0) return;
      const a = yield* ask({
        kind: "keyword",
        prompt: "Enter property to change",
        keywords: CHPROP_OPTIONS,
        allowNone: true,
      });
      if (a.kind !== "keyword") return;
      const cur = <K extends General>(k: K, show: (v: Entity[K]) => string) => {
        const v = common(es, k);
        return v === VARIES ? "*VARIES*" : show(v as Entity[K]);
      };
      const t = (prompt: string, def: string) =>
        ask({ kind: "text", prompt, default: def }) as Generator<
          Step,
          { kind: "text"; text: string },
          Reply
        >;
      switch (a.name) {
        case "Color": {
          const r = yield* t(
            "New color [BYLAYER/BYBLOCK] or number (1-255) or #rrggbb",
            cur("color", entityColorName),
          );
          const c = parseEntityColor(r.text);
          if (c === undefined) yield* say("Invalid color.");
          else yield* change(ctx, ids, { color: c });
          break;
        }
        case "LAyer": {
          const r = yield* t(
            "Enter new layer name",
            cur("layerId", (id) => ctx.doc().layers[id]?.name ?? ""),
          );
          const layer = layerByName(ctx.doc(), r.text);
          if (!layer) yield* say(`Cannot find layer "${r.text}".`);
          else yield* change(ctx, ids, { layerId: layer.id });
          break;
        }
        case "LType": {
          const r = yield* t(
            "Enter new linetype name",
            cur("linetype", (v) => v ?? "ByLayer"),
          );
          const name = r.text.toUpperCase();
          if (name === "BYLAYER") yield* change(ctx, ids, { linetype: null });
          else if (name === "BYBLOCK") yield* change(ctx, ids, { linetype: "BYBLOCK" });
          else {
            const lt = ctx.doc().linetypes[name];
            if (!lt) yield* say(`Linetype ${r.text} is not loaded.  Use LINETYPE to load it.`);
            else yield* change(ctx, ids, { linetype: lt.name });
          }
          break;
        }
        case "ltScale": {
          const r = yield* t(
            "Specify new linetype scale",
            cur("ltscale", (v) => formatNumber(v ?? 1, prec)),
          );
          const n = Number(r.text);
          if (!(n > 0) || !Number.isFinite(n)) yield* say("Requires a positive number.");
          else yield* change(ctx, ids, { ltscale: n === 1 ? null : n });
          break;
        }
        case "LWeight": {
          const r = yield* t(
            "Enter new lineweight",
            cur("lineweight", (v) => (v === undefined ? "ByLayer" : lineweightName(v))),
          );
          const up = r.text.toUpperCase();
          const lw = up === "BYLAYER" ? null : up === "BYBLOCK" ? -2 : parseLineweight(r.text);
          if (lw === null && up !== "BYLAYER") yield* say("Invalid lineweight.");
          else yield* change(ctx, ids, { lineweight: lw });
          break;
        }
      }
    }
  },
};

/** MATCHPROP: copy the source object's general properties onto destination objects. */
export const MATCHPROP: CommandDef = {
  name: "MATCHPROP",
  aliases: ["MA", "PAINTER"],
  summary: "Copy layer, colour, linetype, linetype scale and lineweight from one object to others.",
  ribbon: { panel: "Properties", label: "Match Properties" },
  *script(ctx) {
    const src = yield* ask({ kind: "selection", prompt: "Select source object", single: true });
    // shortcut: no [Settings] option (which properties to copy); all five always are.
    const source = src.kind === "selection" ? ctx.doc().entities.get(src.ids[0] ?? "") : undefined;
    if (!source) return;
    yield* say("Current active settings:  Color Layer Ltype Ltscale Lineweight");
    const set = Object.fromEntries(GENERAL.map((k) => [k, source[k] ?? null]));
    for (;;) {
      const a = yield* ask({
        kind: "selection",
        prompt: "Select destination object(s)",
        single: true,
      });
      if (a.kind !== "selection" || a.ids.length === 0) return;
      const ids = a.ids.filter((id) => id !== source.id);
      const live = editableIds(ids, ctx.doc());
      if (ids.length > live.length)
        yield* say(`${ids.length - live.length} were on a locked layer.`);
      if (live.length) yield* change(ctx, live, set);
    }
  },
};

/** PROPERTIES: the Properties palette; without an app, points to CHPROP. */
export const PROPERTIES: CommandDef = {
  name: "PROPERTIES",
  aliases: ["PR", "PROPS", "CH", "MO"],
  summary: "Open the Properties palette for the selected objects.",
  ribbon: { panel: "Properties", label: "Properties" },
  *script() {
    if (!(yield* shell({ do: "palette", name: "properties", open: true })))
      yield* say("The Properties palette needs the app. Use CHPROP at the command line.");
  },
};

export const PROPERTY_COMMANDS: readonly CommandDef[] = [CHPROP, MATCHPROP, PROPERTIES];
