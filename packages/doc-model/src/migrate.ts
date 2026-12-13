import { aci, type LayerColor, LINEWEIGHTS, rgbFromHex } from "./color";
import { type Drawing, DrawingSchema, newLayer } from "./drawing";
import { SCHEMA_VERSION } from "./schema";

/*
 * Schema migration (Step 19). Pure functions from one version's JSON to the next; a file or log of
 * any older version is upgraded on load, one version at a time. v1 → v2:
 *   - an entity's `style: {color: "#rrggbb", lineweight: mm}` becomes `color` (true colour) and
 *     `lineweight` (nearest DXF value), absent = ByLayer;
 *   - a layer's colour string becomes ACI 7 for white (it showed as the theme's ink) or a true
 *     colour; layers gain linetype, lineweight, frozen and plot with the reference's defaults;
 *   - the drawing gains the linetype table and the variables record.
 * Geometry is untouched. Ops are migrated the same way so a v1 log replays (see migrateOpV1).
 */

type Json = Record<string, unknown>;

const layerColor = (hex: unknown): LayerColor =>
  typeof hex === "string" && hex.toLowerCase() !== "#ffffff" ? (rgbFromHex(hex) ?? aci(7)) : aci(7);

const nearestLineweight = (mm: number): number =>
  LINEWEIGHTS.filter((w) => w >= 0).reduce((a, b) =>
    Math.abs(b - mm * 100) < Math.abs(a - mm * 100) ? b : a,
  );

/** v1 `style` → v2 fields. `null` values (a patch removing the style) stay null. */
const styleFields = (style: unknown): Json => {
  if (style === null) return { color: null, lineweight: null };
  const s = (style ?? {}) as { color?: string; lineweight?: number };
  const out: Json = {};
  const rgb = s.color === undefined ? null : rgbFromHex(s.color);
  if (rgb) out.color = rgb;
  if (s.lineweight !== undefined) out.lineweight = nearestLineweight(s.lineweight);
  return out;
};

const entityV1 = (e: Json): Json => {
  const { style, ...rest } = e;
  return { ...rest, ...(style === undefined ? {} : styleFields(style)) };
};

const layerV1 = (l: Json): Json =>
  newLayer(l.id as string, l.name as string, {
    color: layerColor(l.color),
    visible: l.visible as boolean,
    locked: l.locked as boolean,
  });

/** A v1 drawing (parsed JSON) as a v2 drawing. Throws if the result is not a valid v2 drawing. */
export const migrateDrawingV1 = (v1: Json): Drawing => {
  const map = (r: unknown, f: (x: Json) => Json) =>
    Object.fromEntries(Object.entries(r as Record<string, Json>).map(([k, v]) => [k, f(v)]));
  return DrawingSchema.parse({
    ...v1,
    schemaVersion: SCHEMA_VERSION,
    entities: map(v1.entities, entityV1),
    layers: map(v1.layers, layerV1),
    linetypes: { CONTINUOUS: { name: "Continuous", description: "Solid line", pattern: [] } },
    vars: {},
  });
};

/** A v1 op (parsed JSON) in v2 form. Ops that did not change shape come back as they are. */
export const migrateOpV1 = (op: Json): Json => {
  switch (op.t) {
    case "entity.create":
      return { ...op, entity: entityV1(op.entity as Json) };
    case "entity.patch": {
      const { style, ...set } = op.set as Json;
      return { ...op, set: { ...set, ...(style === undefined ? {} : styleFields(style)) } };
    }
    case "layer.create":
      return { ...op, layer: layerV1(op.layer as Json) };
    case "layer.patch": {
      const set = op.set as Json;
      return "color" in set ? { ...op, set: { ...set, color: layerColor(set.color) } } : op;
    }
    default:
      return op;
  }
};

/** Upgrade a drawing of any known version to the current one. */
export const migrateDrawing = (json: Json): Drawing => {
  if (json.schemaVersion === 1) return migrateDrawingV1(json);
  return DrawingSchema.parse(json);
};
