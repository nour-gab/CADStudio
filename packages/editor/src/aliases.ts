import type { ToolId } from "./tools/types";

export type EditorAction =
  | { readonly kind: "tool"; readonly id: ToolId }
  | { readonly kind: "undo" | "redo" | "delete" | "escape" };

/**
 * AutoCAD-style command aliases. Experts type `L` and Enter; they never touch a menu.
 * Data, not functions: trivially testable, and the seed of the M2 command registry (ADR 0005).
 */
const ALIASES: Readonly<Record<string, EditorAction>> = {
  s: { kind: "tool", id: "select" },
  select: { kind: "tool", id: "select" },
  l: { kind: "tool", id: "line" },
  line: { kind: "tool", id: "line" },
  c: { kind: "tool", id: "circle" },
  circle: { kind: "tool", id: "circle" },
  rec: { kind: "tool", id: "rect" },
  rect: { kind: "tool", id: "rect" },
  rectangle: { kind: "tool", id: "rect" },
  pl: { kind: "tool", id: "polyline" },
  pline: { kind: "tool", id: "polyline" },
  polyline: { kind: "tool", id: "polyline" },
  m: { kind: "tool", id: "move" },
  move: { kind: "tool", id: "move" },
  u: { kind: "undo" },
  undo: { kind: "undo" },
  redo: { kind: "redo" },
  e: { kind: "delete" },
  erase: { kind: "delete" },
  del: { kind: "delete" },
  delete: { kind: "delete" },
  esc: { kind: "escape" },
  escape: { kind: "escape" },
};

/** Own keys only: a plain object also "has" `constructor` and `toString`, typed into the bar by someone. */
export const resolveAlias = (text: string): EditorAction | null => {
  const key = text.trim().toLowerCase();
  return Object.hasOwn(ALIASES, key) ? (ALIASES[key] as EditorAction) : null;
};
