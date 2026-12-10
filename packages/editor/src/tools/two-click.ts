import type { Command } from "@cadweb/engine";
import { createCircle, createLine, createRectangle } from "@cadweb/engine";
import { distance, type Vec2 } from "@cadweb/geometry";
import { commandOrNull, previewOf, runnable } from "./command-preview";
import { NO_PREVIEW, type Tool, type ToolContext, type ToolId } from "./types";

export type TwoClickState =
  | { readonly phase: "idle" }
  | { readonly phase: "armed"; readonly first: Vec2 };
const IDLE: TwoClickState = { phase: "idle" };

/**
 * Line, circle and rectangle all follow the same gesture: click, click, done.
 * One factory builds all three; each supplies only the command its two points make. The preview
 * is that same command, previewed: what you see while moving is what the click will commit.
 */
const twoClickTool = (opts: {
  id: ToolId;
  label: string;
  firstPrompt: string;
  secondPrompt: string;
  /** The command two points make, or null when the command rejects them (degenerate gesture). */
  command(first: Vec2, second: Vec2, ctx: ToolContext): Command | null;
}): Tool<TwoClickState> => ({
  id: opts.id,
  label: opts.label,
  snaps: true,
  initial: () => IDLE,
  reduce(state, input, ctx) {
    if (input.type === "key") {
      // Escape always backs out to the start of the gesture.
      return { state: input.key === "Escape" ? IDLE : state };
    }
    if (input.type !== "down") return { state };
    if (state.phase === "idle") return { state: { phase: "armed", first: input.point } };
    const command = runnable(opts.command(state.first, input.point, ctx), ctx);
    // A degenerate second click (same spot, flat rectangle) is ignored: stay armed for a better one.
    if (!command) return { state };
    return { state: IDLE, commands: [command] };
  },
  preview: (state, cursor, ctx) =>
    state.phase === "armed" ? previewOf(opts.command(state.first, cursor, ctx), ctx) : NO_PREVIEW,
  hint: (state) => (state.phase === "idle" ? opts.firstPrompt : opts.secondPrompt),
});

// Each tool prompt is one command argument (ADR 0005, ADR 0012): the clicks go into the command
// unchanged, so a human's gesture and an agent's call log the same thing.
export const lineTool = twoClickTool({
  id: "line",
  label: "Line",
  firstPrompt: "LINE: click the start point (or type x,y)",
  secondPrompt: "LINE: click the end point (Esc cancels)",
  command: (a, b, ctx) => commandOrNull(createLine, { a, b, layerId: ctx.layerId }),
});

export const circleTool = twoClickTool({
  id: "circle",
  label: "Circle",
  firstPrompt: "CIRCLE: click the centre (or type x,y)",
  secondPrompt: "CIRCLE: click a point on the circle (Esc cancels)",
  command: (c, p, ctx) =>
    commandOrNull(createCircle, { c, r: distance(c, p), layerId: ctx.layerId }),
});

export const rectTool = twoClickTool({
  id: "rect",
  label: "Rectangle",
  firstPrompt: "RECTANGLE: click the first corner (or type x,y)",
  secondPrompt: "RECTANGLE: click the opposite corner (Esc cancels)",
  command: (a, b, ctx) => commandOrNull(createRectangle, { a, b, layerId: ctx.layerId }),
});
