import { z } from "zod";

/**
 * Colour as DXF has it (ADR 0002): an AutoCAD Color Index (ACI 1–255), a true colour, or ByBlock.
 * An entity WITHOUT a colour is ByLayer: one way to say it, so equal drawings hash equal. A layer's
 * colour is always ACI or true colour.
 */
export const ColorSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("aci"), index: z.number().int().min(1).max(255) }),
  z.strictObject({
    kind: z.literal("rgb"),
    r: z.number().int().min(0).max(255),
    g: z.number().int().min(0).max(255),
    b: z.number().int().min(0).max(255),
  }),
  z.strictObject({ kind: z.literal("byblock") }),
]);
export type Color = z.infer<typeof ColorSchema>;
export const LayerColorSchema = z.discriminatedUnion("kind", [
  ColorSchema.options[0],
  ColorSchema.options[1],
]);
export type LayerColor = z.infer<typeof LayerColorSchema>;

export const aci = (index: number): LayerColor => ({ kind: "aci", index });
/** ACI 7: white on a dark background, black on a light one (the renderer draws it in `ink`). */
export const WHITE = aci(7);

/** DXF lineweights in 1/100 mm; -2 ByBlock, -3 Default. An entity without one is ByLayer. */
export const LINEWEIGHTS = [
  -3, -2, 0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158,
  200, 211,
] as const;
export const LineweightSchema = z
  .number()
  .refine((v) => (LINEWEIGHTS as readonly number[]).includes(v), "not a DXF lineweight");

const FIXED = [
  "",
  "#ff0000",
  "#ffff00",
  "#00ff00",
  "#00ffff",
  "#0000ff",
  "#ff00ff",
  "#ffffff",
  "#808080",
  "#c0c0c0",
];
const GREYS = [51, 80, 105, 130, 190, 255];
const LEVELS = [255, 204, 153, 127, 76];

const hex = (r: number, g: number, b: number): string =>
  `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;

/**
 * The ACI palette. 1–9 are fixed, 250–255 are greys, and 10–249 run through 24 hues in 15° steps,
 * each at five brightness levels, full or half saturation.
 * shortcut: computed from that pattern, not copied from the reference table (a few entries may be
 * off by one unit), replace with the exact 256-entry table when DXF round-trips must match colours.
 */
export const aciToHex = (index: number): string => {
  if (index < 10) return FIXED[index] ?? "#ffffff";
  if (index >= 250) {
    const g = GREYS[index - 250] as number;
    return hex(g, g, g);
  }
  const hue = (Math.floor(index / 10) - 1) * 15;
  const v = LEVELS[Math.floor((index % 10) / 2)] as number;
  const lo = index % 2 ? Math.floor(v / 2) : 0; // odd entries are the pale (half-saturated) ones
  const sector = Math.floor(hue / 60);
  const f = (hue % 60) / 60;
  const up = Math.floor(lo + (v - lo) * f + 1e-9);
  const down = Math.floor(v - (v - lo) * f + 1e-9);
  const [r, g, b] = [
    [v, up, lo],
    [down, v, lo],
    [lo, v, up],
    [lo, down, v],
    [up, lo, v],
    [v, lo, down],
  ][sector] as [number, number, number];
  return hex(r, g, b);
};

/** A colour's hex. ByBlock draws as 7 until blocks exist. shortcut: no blocks yet, resolve through the insert in Part 4. */
export const colorToHex = (c: Color): string =>
  c.kind === "rgb" ? hex(c.r, c.g, c.b) : aciToHex(c.kind === "aci" ? c.index : 7);

/** Does this colour draw in the theme's ink (ACI 7, or ByBlock for now)? */
export const isInk = (c: Color): boolean =>
  c.kind === "byblock" || (c.kind === "aci" && c.index === 7);

/** Parse "#rrggbb" into a true colour. */
export const rgbFromHex = (s: string): LayerColor | null => {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(s);
  return m
    ? {
        kind: "rgb",
        r: Number.parseInt(m[1] as string, 16),
        g: Number.parseInt(m[2] as string, 16),
        b: Number.parseInt(m[3] as string, 16),
      }
    : null;
};
