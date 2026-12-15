/**
 * Keyboard shortcuts as data (Step 21), the reference's where a browser allows them. One table, so
 * the help, the tooltips and a test (no key bound twice, none the browser keeps) read the same thing.
 * Entries with `input` are typed into the command line (the transcript shows them); the rest are
 * handled by the Controller (F3, Ctrl+Z...) and listed here for the help and the test.
 */
export type KeyBinding = {
  /** `Ctrl+Shift+S`: modifiers in this order, then the key as `KeyboardEvent.key` (upper case). */
  readonly keys: string;
  readonly does: string;
  readonly input?: readonly string[];
};

export const KEYMAP: readonly KeyBinding[] = [
  { keys: "Alt+N", does: "New drawing (Ctrl+N belongs to the browser)", input: ["_NEW"] },
  { keys: "Ctrl+O", does: "Open a drawing", input: ["_OPEN"] },
  { keys: "Ctrl+S", does: "Save", input: ["_QSAVE"] },
  { keys: "Ctrl+Shift+S", does: "Save As", input: ["_SAVEAS"] },
  { keys: "Ctrl+1", does: "Properties palette", input: ["_PROPERTIES"] },
  { keys: "Ctrl+C", does: "Copy to the clipboard (COPYCLIP)" },
  { keys: "Ctrl+X", does: "Cut to the clipboard (CUTCLIP)" },
  { keys: "Ctrl+V", does: "Paste from the clipboard (PASTECLIP)" },
  { keys: "Ctrl+Shift+C", does: "Copy with a base point", input: ["_COPYBASE"] },
  { keys: "Ctrl+Z", does: "Undo (U)" },
  { keys: "Ctrl+Y", does: "Redo" },
  { keys: "Ctrl+Shift+Z", does: "Redo" },
  { keys: "F2", does: "Command history" },
  { keys: "F3", does: "Object snap on/off" },
  { keys: "F7", does: "Grid on/off" },
  { keys: "F9", does: "Snap on/off" },
  { keys: "Escape", does: "Cancel" },
  { keys: "Enter", does: "Enter; repeats the last command at Command:" },
  { keys: "Delete", does: "Erase the selection" },
];

/**
 * Keys a page cannot have: the browser acts before the page sees them (new window, close tab,
 * new tab, reopen tab, next tab, quit) in at least one of Firefox, Chrome, Safari.
 */
export const BROWSER_RESERVED: readonly string[] = [
  "Ctrl+N",
  "Ctrl+Shift+N",
  "Ctrl+W",
  "Ctrl+Shift+W",
  "Ctrl+T",
  "Ctrl+Shift+T",
  "Ctrl+Tab",
  "Ctrl+Q",
  "Ctrl+F4",
  "Alt+F4",
];

/** The `keys` string of a key event, in KEYMAP's form. */
export const keysOf = (e: { key: string; ctrl?: boolean; shift?: boolean; alt?: boolean }) =>
  [
    e.ctrl && "Ctrl",
    e.alt && "Alt",
    e.shift && "Shift",
    e.key.length === 1 ? e.key.toUpperCase() : e.key,
  ]
    .filter(Boolean)
    .join("+");

/** The typed input bound to this key event, if any. */
export const typedFor = (e: Parameters<typeof keysOf>[0]): readonly string[] | undefined =>
  KEYMAP.find((b) => b.keys === keysOf(e))?.input;
