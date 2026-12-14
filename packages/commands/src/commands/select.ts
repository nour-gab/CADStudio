import type { Entity } from "@cadweb/doc-model";
import { kw } from "../prompt";
import type { CommandDef, ScriptContext } from "../runtime";
import { ask, say } from "../script";
import { pickable } from "../select-query";
import { matchNames } from "./layer";
import { objects } from "./modify";
import { entityColorName, parseEntityColor } from "./props";

/** What the selection commands may select: on a shown, unlocked layer. */
const candidates = (ctx: ScriptContext): Entity[] =>
  ctx
    .doc()
    .entities.values()
    .filter((e) => pickable(ctx.doc(), e));

const TYPES = ["ANy", "Line", "Circle", "ARc", "Ellipse", "Polyline"].map(kw);
const PROPS = ["None", "LAyer", "Color"].map(kw);

/**
 * QSELECT (Step 23), the Quick Select dialog as prompts: an object type, then optionally one
 * property equal to a value. The match replaces the selection.
 * shortcut: type, layer and colour with "=" only; the dialog's other properties, operators,
 * Exclude and Append come with the palette UI.
 */
export const QSELECT: CommandDef = {
  name: "QSELECT",
  aliases: [],
  summary: "Select every object of a type, optionally with a given layer or colour.",
  *script(ctx) {
    const t = yield* ask({
      kind: "keyword",
      prompt: "Object type",
      keywords: TYPES,
      default: "ANy",
    });
    if (t.kind !== "keyword") return;
    const type = t.name === "ANy" ? null : t.name.toLowerCase();
    const p = yield* ask({ kind: "keyword", prompt: "Property", keywords: PROPS, default: "None" });
    if (p.kind !== "keyword") return;
    let test = (_: Entity) => true;
    if (p.name !== "None") {
      const v = yield* ask({ kind: "text", prompt: "Value" });
      if (v.kind !== "text") return;
      if (p.name === "LAyer") {
        const doc = ctx.doc();
        const names = new Set(
          matchNames(
            Object.values(doc.layers).map((l) => l.name),
            v.text,
          ),
        );
        test = (e) => names.has(doc.layers[e.layerId]?.name ?? "");
      } else {
        const c = parseEntityColor(v.text);
        if (c === undefined) {
          yield* say("Invalid color.");
          return;
        }
        const want = entityColorName(c ?? undefined);
        test = (e) => entityColorName(e.color) === want;
      }
    }
    const ids = candidates(ctx)
      .filter((e) => (type === null || e.type === type) && test(e))
      .map((e) => e.id);
    yield { kind: "select", ids };
    yield* say(`${ids.length} item(s) selected.`);
  },
};

/**
 * SELECTSIMILAR (Step 23): everything of the same type on the same layer as the chosen objects
 * (the reference's default SELECTSIMILARMODE). shortcut: no SEttings option, type + layer only.
 */
export const SELECTSIMILAR: CommandDef = {
  name: "SELECTSIMILAR",
  aliases: [],
  summary: "Select every object of the same type on the same layer as the chosen ones.",
  *script(ctx) {
    const chosen = yield* objects(ctx);
    if (chosen.length === 0) return;
    const doc = ctx.doc();
    const keys = new Set(
      chosen.map((id) => {
        const e = doc.entities.get(id) as Entity;
        return `${e.type}\u0000${e.layerId}`;
      }),
    );
    const ids = candidates(ctx)
      .filter((e) => keys.has(`${e.type}\u0000${e.layerId}`))
      .map((e) => e.id);
    yield { kind: "select", ids };
    yield* say(`${ids.length} found`);
  },
};
