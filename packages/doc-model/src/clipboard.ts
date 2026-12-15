import { z } from "zod";
import { canonicalJson } from "./canonical";
import type { Drawing } from "./drawing";
import {
  type Entity,
  EntitySchema,
  type Layer,
  LayerSchema,
  LinetypeSchema,
  Vec2Schema,
} from "./schema";

/*
 * The clipboard (Step 27): what COPYCLIP puts there and PASTECLIP reads. As text it is a DXF
 * fragment (an ENTITIES section), so pasting into a text editor or another CAD program gives
 * something useful. Its first line is a DXF comment (group 999, which readers skip) holding the
 * canonical JSON of the objects, their layers and linetypes and the base point: cadweb pastes
 * from that, losslessly, in another tab or another drawing.
 */

const MARK = "cadweb-clipboard ";

export const ClipSchema = z.strictObject({
  version: z.literal(1),
  /** The drawing it was copied from (PASTEORIG pastes only into another one). */
  from: z.string(),
  /** The base point: PASTECLIP puts it at the insertion point (COPYCLIP: the lower-left corner). */
  base: Vec2Schema,
  layers: z.array(LayerSchema),
  linetypes: z.array(LinetypeSchema),
  entities: z.array(EntitySchema).min(1),
});
export type Clip = z.infer<typeof ClipSchema>;

/** The entities (in draw order), the layers they are on and the linetypes those use. */
export const clipOf = (
  doc: Drawing,
  ids: readonly string[],
  base: readonly [number, number],
): Clip => {
  const want = new Set(ids);
  const entities = doc.entities.values().filter((e) => want.has(e.id));
  const layers = [...new Set(entities.map((e) => e.layerId))].flatMap((id) => doc.layers[id] ?? []);
  const names = new Set(
    [...layers.map((l) => l.linetype), ...entities.flatMap((e) => e.linetype ?? [])].map((n) =>
      n.toUpperCase(),
    ),
  );
  const linetypes = Object.values(doc.linetypes).filter((t) => names.has(t.name.toUpperCase()));
  return { version: 1, from: doc.id, base: [base[0], base[1]], layers, linetypes, entities };
};

/** One DXF group: its code, then its value, each on a line. */
const g = (code: number, value: string | number) => `${code}\n${value}`;
const xy = (code: number, p: readonly [number, number]) =>
  [g(code, p[0]), g(code + 10, p[1]), g(code + 20, 0)].join("\n");
const deg = (r: number) => (r * 180) / Math.PI;

/** One entity as DXF groups (R2000 subset), on the layer named `layer`. */
export const dxfEntity = (e: Entity, layer: string): string => {
  const head = [
    g(8, layer),
    ...(e.color?.kind === "aci" ? [g(62, e.color.index)] : []),
    ...(e.linetype ? [g(6, e.linetype)] : []),
  ];
  const body = (type: string, ...groups: string[]) => [g(0, type), ...head, ...groups].join("\n");
  switch (e.type) {
    case "line":
      return body("LINE", xy(10, e.a), xy(11, e.b));
    case "circle":
      return body("CIRCLE", xy(10, e.c), g(40, e.r));
    case "arc":
      return body("ARC", xy(10, e.c), g(40, e.r), g(50, deg(e.start)), g(51, deg(e.end)));
    case "ellipse":
      return body(
        "ELLIPSE",
        xy(10, e.c),
        xy(11, e.major),
        g(40, e.ratio),
        g(41, e.start),
        g(42, e.end),
      );
    case "point":
      return body("POINT", xy(10, e.p));
    case "xline":
    case "ray":
      return body(e.type.toUpperCase(), xy(10, e.base), xy(11, e.dir));
    case "polyline":
      return body(
        "LWPOLYLINE",
        g(90, e.pts.length),
        g(70, e.closed ? 1 : 0),
        ...e.pts.flatMap((p, i) => {
          const [w0, w1] = e.widths?.[i] ?? [0, 0];
          const b = e.bulges?.[i] ?? 0;
          return [
            g(10, p[0]),
            g(20, p[1]),
            ...(w0 || w1 ? [g(40, w0), g(41, w1)] : []),
            ...(b ? [g(42, b)] : []),
          ];
        }),
      );
  }
};

/** The clipboard as text: the JSON comment line, then the DXF ENTITIES section. */
export const writeClip = (clip: Clip): string => {
  const name = new Map(clip.layers.map((l: Layer) => [l.id, l.name]));
  return `${[
    g(999, MARK + canonicalJson(clip)),
    g(0, "SECTION"),
    g(2, "ENTITIES"),
    ...clip.entities.map((e) => dxfEntity(e, name.get(e.layerId) ?? "0")),
    g(0, "ENDSEC"),
    g(0, "EOF"),
  ].join("\n")}\n`;
};

/**
 * The objects in clipboard text, or null when it holds none of ours (plain text, a foreign DXF).
 * The text comes from outside (another program may have put it there): it is validated in full.
 * shortcut: a foreign DXF fragment is not read; the DXF reader comes with Step 30.
 */
export const readClip = (text: string | null): Clip | null => {
  const at = text?.indexOf(`999\n${MARK}`) ?? -1;
  if (!text || at < 0) return null;
  const start = at + 4 + MARK.length;
  const end = text.indexOf("\n", start);
  try {
    const parsed = ClipSchema.safeParse(JSON.parse(text.slice(start, end < 0 ? undefined : end)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
};
