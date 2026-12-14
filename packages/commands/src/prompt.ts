/**
 * Command-line keywords, as desktop CAD writes them: `[Undo/Close]`, `[3P/2P/Ttr]`, `[eRase]`.
 * The capital letters (and digits) of the display name are what the user may type; typing the
 * whole word, or any prefix of it, works too. Case never matters.
 */
export type Keyword = { readonly name: string; readonly letters: string };

export const kw = (name: string): Keyword => {
  const letters = [...name].filter((c) => /[A-Z0-9]/.test(c)).join("");
  return { name, letters: letters || name.toUpperCase() };
};

export type KeywordMatch =
  | { readonly ok: true; readonly keyword: Keyword }
  | { readonly ok: false; readonly reason: "none" | "ambiguous" };

/**
 * Which keyword the user meant: its letters exactly, else the one keyword whose name starts so.
 * A leading `_` is the global (language-independent) form menus and scripts use: `_E` is `E`.
 */
export const matchKeyword = (text: string, keywords: readonly Keyword[]): KeywordMatch => {
  const t = text.trim().replace(/^_/, "").toUpperCase();
  if (!t) return { ok: false, reason: "none" };
  const exact = keywords.find((k) => k.letters === t || k.name.toUpperCase() === t);
  if (exact) return { ok: true, keyword: exact };
  const prefixed = keywords.filter((k) => k.name.toUpperCase().startsWith(t));
  if (prefixed.length === 1) return { ok: true, keyword: prefixed[0] as Keyword };
  return { ok: false, reason: prefixed.length > 1 ? "ambiguous" : "none" };
};

/**
 * `Specify next point or [Undo/Close] <10.0000>: `. Generated, never hand-typed, so every command
 * prints options and defaults the same way. A keyword-only prompt has no "or".
 */
export const formatPrompt = (p: {
  readonly prompt: string;
  readonly keywords?: readonly Keyword[];
  readonly defaultText?: string;
  readonly keywordOnly?: boolean;
}): string => {
  const names = p.keywords?.length ? `[${p.keywords.map((k) => k.name).join("/")}]` : "";
  const options = names ? (p.keywordOnly ? ` ${names}` : ` or ${names}`) : "";
  const def = p.defaultText !== undefined ? ` <${p.defaultText}>` : "";
  return `${p.prompt}${options}${def}: `;
};

/** Decimal lengths with `LUPREC` places, as the reference prints them: 10 → "10.0000". */
export const formatNumber = (n: number, precision: number): string => {
  const s = n.toFixed(precision);
  return s === `-${(0).toFixed(precision)}` ? s.slice(1) : s; // never "-0.0000"
};
