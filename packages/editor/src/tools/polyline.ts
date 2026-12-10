import { type Command, createPolyline } from "@cadweb/engine";
import { distance, type Vec2 } from "@cadweb/geometry";
import { commandOrNull, previewOf, runnable } from "./command-preview";
import { NO_PREVIEW, type Tool, type ToolContext, type ToolResult } from "./types";

export type PolylineState =
  | { readonly phase: "idle" }
  | { readonly phase: "drawing"; readonly pts: readonly Vec2[] };
const IDLE: PolylineState = { phase: "idle" };

const command = (pts: readonly Vec2[], closed: boolean, ctx: ToolContext): Command | null =>
  commandOrNull(createPolyline, { pts: [...pts], closed, layerId: ctx.layerId });

/** Clicking back on the start point (within the click tolerance) closes the shape. */
const closesAt = (pts: readonly Vec2[], p: Vec2, ctx: ToolContext): boolean =>
  pts.length >= 3 && distance(p, pts[0] as Vec2) <= ctx.tolerance;

const finish = (
  state: PolylineState,
  pts: readonly Vec2[],
  closed: boolean,
  ctx: ToolContext,
): ToolResult<PolylineState> => {
  const cmd = runnable(command(pts, closed, ctx), ctx);
  return cmd ? { state: IDLE, commands: [cmd] } : { state };
};

/**
 * Click to add vertices. Enter finishes an open polyline; C, or a click on the start point,
 * closes it; Backspace takes back the last vertex; Escape throws the whole thing away.
 */
export const polylineTool: Tool<PolylineState> = {
  id: "polyline",
  label: "Polyline",
  snaps: true,
  initial: () => IDLE,
  reduce(state, input, ctx) {
    if (input.type === "key") {
      if (input.key === "Escape") return { state: IDLE };
      if (state.phase !== "drawing") return { state };
      const { pts } = state;
      if (input.key === "Backspace") {
        return { state: pts.length > 1 ? { phase: "drawing", pts: pts.slice(0, -1) } : IDLE };
      }
      if (input.key === "Enter" && pts.length >= 2) return finish(state, pts, false, ctx);
      if (input.key.toLowerCase() === "c" && pts.length >= 3) return finish(state, pts, true, ctx);
      return { state };
    }
    if (input.type !== "down") return { state };
    const pts = state.phase === "drawing" ? state.pts : [];
    // Closing by clicking the start point, instead of adding a duplicate of it: a closed polyline
    // whose last vertex repeats the first has a zero-length closing edge.
    if (closesAt(pts, input.point, ctx)) return finish(state, pts, true, ctx);
    const last = pts.at(-1);
    if (last && last[0] === input.point[0] && last[1] === input.point[1]) return { state }; // a double click
    return { state: { phase: "drawing", pts: [...pts, input.point] } };
  },
  preview(state, cursor, ctx) {
    if (state.phase !== "drawing") return NO_PREVIEW;
    if (closesAt(state.pts, cursor, ctx)) return previewOf(command(state.pts, true, ctx), ctx);
    return previewOf(command([...state.pts, cursor], false, ctx), ctx);
  },
  hint: (state) => {
    if (state.phase === "idle") return "POLYLINE: click the first point (or type x,y)";
    const n = state.pts.length;
    const close = n >= 3 ? ", C or a click on the start closes" : "";
    return `POLYLINE: click the next point (${n} so far). Enter finishes${close}, Backspace takes one back, Esc cancels`;
  },
};
