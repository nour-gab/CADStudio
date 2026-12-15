import { APP_COMMANDS } from "./commands/app";
import { ARC } from "./commands/arc";
import { ARRAY, ARRAYPATH, ARRAYPOLAR, ARRAYRECT } from "./commands/array";
import { COPYBASE, COPYCLIP, CUTCLIP, PASTECLIP, PASTEORIG } from "./commands/clipboard";
import { POINT, PTYPE, RAY, XLINE } from "./commands/construct";
import { CIRCLE, LINE } from "./commands/draw";
import { BREAK, BREAKATPOINT, EXPLODE, JOIN } from "./commands/edit";
import { CHAMFER, FILLET } from "./commands/fillet";
import { GRIP } from "./commands/grip";
import { LAYER_COMMANDS } from "./commands/layer";
import { DIVIDE, LENGTHEN, MEASURE } from "./commands/lengthen";
import { ERASE, MOVE } from "./commands/modify";
import { OFFSET } from "./commands/offset";
import { OVERKILL } from "./commands/overkill";
import { PEDIT } from "./commands/pedit";
import { PLINE } from "./commands/pline";
import { PROPERTY_COMMANDS } from "./commands/props";
import { QSELECT, SELECTSIMILAR } from "./commands/select";
import { DONUT, ELLIPSE, POLYGON, RECTANG } from "./commands/shapes";
import { ALIGN, COPY, MIRROR, ROTATE, SCALE, STRETCH } from "./commands/transform";
import { EXTEND, TRIM } from "./commands/trim";
import { REDO, SETVAR, U, UNDO } from "./commands/utility";
import type { CommandDef, CommandLookup } from "./runtime";
import { VARS } from "./vars";

/** Every command, declared once (ADR 0005). The command line, the ribbon (Step 21), help and the agent read this. */
export const COMMANDS: readonly CommandDef[] = [
  LINE,
  CIRCLE,
  ARC,
  RECTANG,
  PLINE,
  POLYGON,
  ELLIPSE,
  DONUT,
  POINT,
  XLINE,
  RAY,
  MOVE,
  COPY,
  ROTATE,
  SCALE,
  MIRROR,
  STRETCH,
  ARRAY,
  ARRAYRECT,
  ARRAYPOLAR,
  ARRAYPATH,
  BREAK,
  BREAKATPOINT,
  JOIN,
  EXPLODE,
  PEDIT,
  LENGTHEN,
  ALIGN,
  DIVIDE,
  MEASURE,
  OVERKILL,
  COPYCLIP,
  CUTCLIP,
  COPYBASE,
  PASTECLIP,
  PASTEORIG,
  ERASE,
  OFFSET,
  TRIM,
  EXTEND,
  FILLET,
  CHAMFER,
  GRIP,
  QSELECT,
  SELECTSIMILAR,
  U,
  UNDO,
  REDO,
  SETVAR,
  PTYPE,
  ...LAYER_COMMANDS,
  ...PROPERTY_COMMANDS,
  ...APP_COMMANDS,
];

export type CommandRegistry = CommandLookup & { readonly all: readonly CommandDef[] };

/**
 * Lookup by name or alias, any case. A leading `_` (the global, language-independent name, as
 * ribbon buttons and scripts use) or `.` (the built-in, never redefined) is accepted and ignored.
 */
export const createRegistry = (defs: readonly CommandDef[] = COMMANDS): CommandRegistry => {
  const byName = new Map<string, CommandDef>();
  const add = (key: string, def: CommandDef) => {
    const k = key.toUpperCase();
    if (byName.has(k)) throw new Error(`command name or alias used twice: ${k}`);
    byName.set(k, def);
  };
  for (const d of defs) add(d.name, d);
  for (const d of defs) for (const a of d.aliases) add(a, d);
  return {
    all: defs,
    find: (name) =>
      byName.get(
        name
          .trim()
          .replace(/^[_.]+/, "")
          .toUpperCase(),
      ),
  };
};

export const defaultCommands = createRegistry();

/**
 * Command-line autocomplete: commands whose name or an alias starts with `prefix`, then system
 * variables, each listed by its full name once. Empty prefix: nothing (the list would be noise).
 */
export const completions = (registry: CommandRegistry, prefix: string, limit = 8): string[] => {
  const p = prefix
    .trim()
    .replace(/^['_.]+/, "")
    .toUpperCase();
  if (!p) return [];
  const out = new Set<string>();
  for (const d of registry.all)
    if ([d.name, ...d.aliases].some((n) => n.startsWith(p))) out.add(d.name);
  for (const v of VARS) if (v.name.startsWith(p)) out.add(v.name);
  return [...out].slice(0, limit);
};
