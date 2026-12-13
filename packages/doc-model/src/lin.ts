import type { Linetype } from "./schema";

/**
 * A `.lin` file: `*NAME,description` then `A,dash,gap,...` (positive dash, negative gap, 0 dot),
 * `;;` comments. Complex linetypes (text or shapes in `[...]`) are skipped: we draw simple ones.
 */
export const parseLin = (text: string): Linetype[] => {
  const out: Linetype[] = [];
  let head: { name: string; description: string } | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith(";;")) continue;
    if (line.startsWith("*")) {
      const comma = line.indexOf(",");
      head = {
        name: (comma < 0 ? line.slice(1) : line.slice(1, comma)).trim(),
        description: comma < 0 ? "" : line.slice(comma + 1).trim(),
      };
      continue;
    }
    if (head && /^A\s*,/i.test(line) && !line.includes("[")) {
      const pattern = line
        .replace(/^A\s*,/i, "")
        .split(",")
        .map((v) => Number(v.trim()));
      if (pattern.every(Number.isFinite)) out.push({ ...head, pattern });
    }
    head = null;
  }
  return out;
};

/**
 * Our bundled linetypes (Step 22): our own file, with the conventional names drafting teachers ask
 * for (ISO 128 line types: dashed, hidden, centre, phantom). Patterns are in drawing units for a
 * drawing in millimetres at LTSCALE 1; `X2` doubles and `2` halves, as students expect.
 */
const base: Array<[string, string, number[]]> = [
  ["DASHED", "Dashed __ __ __ __", [12, -6]],
  ["HIDDEN", "Hidden _ _ _ _ _", [6, -3]],
  ["CENTER", "Center ____ _ ____ _", [30, -6, 6, -6]],
  ["PHANTOM", "Phantom _____ _ _ _____", [30, -6, 6, -6, 6, -6]],
  ["DOT", "Dot . . . . .", [0, -6]],
  ["DASHDOT", "Dash dot __ . __ .", [12, -6, 0, -6]],
  ["DIVIDE", "Divide __ . . __ .", [12, -6, 0, -6, 0, -6]],
  ["BORDER", "Border __ __ . __ __", [12, -6, 12, -6, 0, -6]],
];
const fmt = (p: number[], k: number) => p.map((v) => String(v * k)).join(",");
export const CADWEB_LIN = [
  ";; cadweb.lin: simple linetypes for cadweb (our own file).",
  ...base.flatMap(([n, d, p]) => [
    `*${n},${d}`,
    `A,${fmt(p, 1)}`,
    `*${n}2,${d} (.5x)`,
    `A,${fmt(p, 0.5)}`,
    `*${n}X2,${d} (2x)`,
    `A,${fmt(p, 2)}`,
  ]),
  "",
].join("\n");
