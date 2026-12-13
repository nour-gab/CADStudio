import { NumSchema } from "@cadweb/doc-model";
import { kw } from "../prompt";
import type { CommandDef, ShellAction } from "../runtime";
import { ask, say, shell } from "../script";

const NO_APP = "This command needs the app (files and views are not available here).";

const app = (
  name: string,
  aliases: string[],
  summary: string,
  action: ShellAction,
): CommandDef => ({
  name,
  aliases,
  summary,
  *script() {
    if (!(yield* shell(action))) yield* say(NO_APP);
  },
});

// Files (Step 21): the app's Documents does the work; the transcript shows the command, as typed.
export const NEW = app("NEW", ["QNEW"], "Start a new drawing in a new tab.", { do: "new" });
export const OPEN = app("OPEN", [], "Open a drawing (.cadweb) in a new tab.", { do: "open" });
export const QSAVE = app("QSAVE", ["SAVE"], "Save the drawing (asks for a file the first time).", {
  do: "save",
  as: false,
});
export const SAVEAS = app("SAVEAS", [], "Save the drawing to a new file.", {
  do: "save",
  as: true,
});
export const CLOSE = app("CLOSE", [], "Close the current drawing.", { do: "close" });

const ZOOM_OPTIONS = ["All", "Extents", "Previous", "Scale", "Window"].map(kw);
const SCALE = /^([-+]?(?:\d+(?:\.\d*)?|\.\d+))\s*X?$/i;

/**
 * ZOOM, transparent (`'Z` inside LINE). A point starts a window; Scale then `2` or `2X` zooms by 2
 * around the centre (no paper space, so `nX` and `n` mean the same).
 * shortcut: All = Extents (no drawing limits yet); no Center/Dynamic/Object, named views, or a
 * scale typed straight at the first prompt (the point request takes points and keywords only).
 */
export const ZOOM: CommandDef = {
  name: "ZOOM",
  aliases: ["Z"],
  summary: "Zoom: All, Extents, Previous, a scale factor, or a window by two corners.",
  transparent: true,
  *script() {
    const a = yield* ask({
      kind: "point",
      prompt: "Specify corner of window or",
      keywords: ZOOM_OPTIONS,
    });
    let action: ShellAction | null = null;
    if (a.kind === "point") {
      const b = yield* ask({ kind: "point", prompt: "Specify opposite corner", base: a.p });
      if (b.kind !== "point") return;
      action = { do: "zoom", window: box(a.p, b.p) };
    } else if (a.kind === "keyword") {
      if (a.name === "All" || a.name === "Extents") action = { do: "zoom", to: "extents" };
      else if (a.name === "Previous") action = { do: "zoom", to: "previous" };
      else if (a.name === "Window") {
        const p = yield* ask({ kind: "point", prompt: "Specify first corner" });
        if (p.kind !== "point") return;
        const q = yield* ask({ kind: "point", prompt: "Specify opposite corner", base: p.p });
        if (q.kind !== "point") return;
        action = { do: "zoom", window: box(p.p, q.p) };
      } else {
        for (;;) {
          const s = yield* ask({ kind: "text", prompt: "Enter a scale factor (nX)" });
          const n = s.kind === "text" ? Number(SCALE.exec(s.text.trim())?.[1]) : Number.NaN;
          if (NumSchema.safeParse(n).success && n > 0) {
            action = { do: "zoom", scale: n };
            break;
          }
          yield* say("Requires a positive number, optionally followed by X.");
        }
      }
    }
    if (action && !(yield* shell(action))) yield* say(NO_APP);
  },
};

const box = (p: readonly [number, number], q: readonly [number, number]) => ({
  minX: Math.min(p[0], q[0]),
  minY: Math.min(p[1], q[1]),
  maxX: Math.max(p[0], q[0]),
  maxY: Math.max(p[1], q[1]),
});

export const APP_COMMANDS: readonly CommandDef[] = [NEW, OPEN, QSAVE, SAVEAS, CLOSE, ZOOM];
