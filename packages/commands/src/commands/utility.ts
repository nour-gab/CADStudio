import { OpError } from "@cadweb/ops";
import { formatNumber } from "../prompt";
import type { CommandDef } from "../runtime";
import { ask, say } from "../script";
import { parseTypedPoint } from "../typed-input";
import { VARS, varDef } from "../vars";

/** U: undo the last command. */
export const U: CommandDef = {
  name: "U",
  aliases: [],
  summary: "Undo the most recent command.",
  *script() {
    const r = yield { kind: "undo" };
    if (r.kind === "done" && !r.ok) yield* say("Everything has been undone");
  },
};

/** UNDO: a number of commands. shortcut: Mark/Back/BEgin/End options come with Step 21's history UI. */
export const UNDO: CommandDef = {
  name: "UNDO",
  aliases: [],
  summary: "Undo several commands at once.",
  *script() {
    for (;;) {
      const a = yield* ask({
        kind: "text",
        prompt: "Enter the number of operations to undo",
        default: "1",
      });
      const n = a.kind === "text" ? Number(a.text) : Number.NaN;
      if (!Number.isInteger(n) || n < 1) {
        yield* say("Requires a positive integer.");
        continue;
      }
      for (let i = 0; i < n; i++) {
        const r = yield { kind: "undo" };
        if (r.kind === "done" && !r.ok) {
          yield* say("Everything has been undone");
          return;
        }
      }
      return;
    }
  },
};

export const REDO: CommandDef = {
  name: "REDO",
  aliases: [],
  summary: "Redo what U or UNDO took back.",
  *script() {
    const r = yield { kind: "redo" };
    if (r.kind === "done" && !r.ok) yield* say("Everything has been redone");
  },
};

const show = (value: unknown, precision: number): string => {
  if (typeof value === "number")
    return Number.isInteger(value) ? String(value) : formatNumber(value, precision);
  if (Array.isArray(value)) return value.map((v) => formatNumber(v as number, precision)).join(",");
  return String(value);
};

/** SETVAR: list (`?`) or set a system variable. Transparent: `'SETVAR` works mid-command. */
export const SETVAR: CommandDef = {
  name: "SETVAR",
  aliases: ["SET"],
  summary: "List or change a system variable.",
  transparent: true,
  *script(ctx) {
    const a = yield* ask({ kind: "text", prompt: "Enter variable name or [?]" });
    const name = a.kind === "text" ? a.text.trim() : "";
    const prec = ctx.vars.num("LUPREC");
    if (name === "?") {
      for (const v of VARS) yield* say(`${v.name.padEnd(12)}${show(ctx.vars.get(v.name), prec)}`);
      return;
    }
    const def = varDef(name);
    if (!def) {
      yield* say(`Unknown variable name.  Type SETVAR ? for a list of variables.`);
      return;
    }
    const current = show(ctx.vars.get(def.name), prec);
    // A bad value is the user's mistake, not a failure: say why and ask again, as the reference does.
    for (;;) {
      const v = yield* ask({
        kind: "text",
        prompt: `Enter new value for ${def.name}`,
        default: current,
      });
      const text = v.kind === "text" ? v.text.trim() : current;
      let value: unknown = text;
      if (typeof def.default === "number") value = Number(text);
      else if (Array.isArray(def.default)) {
        const p = parseTypedPoint(text, [0, 0]);
        value = p?.ok ? p.point : null;
      }
      if (typeof def.default === "number" && (text === "" || !Number.isFinite(value))) {
        yield* say("Requires numeric value.");
        continue;
      }
      if (value === null) {
        yield* say("Requires a point like 10,20.");
        continue;
      }
      try {
        ctx.vars.set(def.name, value);
        return;
      } catch (e) {
        if (!(e instanceof OpError)) throw e;
        yield* say(`Invalid value for ${def.name}.`);
      }
    }
  },
};
