import { type BBox, bboxOfPoints, boxPolygon, distance, type Vec2 } from "@cadweb/geometry";
import type { BoxMode } from "../spatial/spatial-index";
import { NO_PREVIEW, type Tool, type ToolContext, type ToolResult } from "./types";

export type SelectState =
  | { readonly phase: "idle" }
  | {
      readonly phase: "pressed";
      readonly start: Vec2;
      readonly hitId: string | null;
      readonly shift: boolean;
    }
  | {
      readonly phase: "dragging";
      readonly start: Vec2;
      readonly shift: boolean;
      /** The pointer's path, kept when the drag is a lasso. */
      readonly path: readonly Vec2[];
    }
  /** A click on empty space: the box's first corner; the next click is the opposite one. */
  | { readonly phase: "corner"; readonly start: Vec2; readonly shift: boolean };
const IDLE: SelectState = { phase: "idle" };

const boxOf = (a: Vec2, b: Vec2): BBox => bboxOfPoints([a, b]);
const modeOf = (start: Vec2, end: Vec2): BoxMode => (end[0] >= start[0] ? "window" : "crossing");
/** Only a real move makes a drag, so shaky clicks stay clicks. */
const isDrag = (start: Vec2, p: Vec2, ctx: ToolContext) => distance(start, p) > ctx.tolerance;

/** A lasso is a window if it first heads right, crossing if it first heads left (as a box). */
const lassoMode = (path: readonly Vec2[]): BoxMode => {
  const start = path[0] as Vec2;
  const first = path.find((p) => p[0] !== start[0]);
  return !first || first[0] > start[0] ? "window" : "crossing";
};

const finishDrag = (
  state: { start: Vec2; shift: boolean; path: readonly Vec2[] },
  end: Vec2,
  ctx: ToolContext,
): ToolResult<SelectState> => {
  if (!ctx.lasso || !ctx.polygonSelect || state.path.length < 3)
    return finishBox(state.start, end, state.shift, ctx);
  const pts = [...state.path, end];
  const mode = lassoMode(pts);
  return {
    state: IDLE,
    select: {
      ids: ctx.polygonSelect(pts, mode),
      mode: state.shift ? "add" : "replace",
      ...(mode === "crossing" && { crossing: pts }),
    },
  };
};

const finishBox = (
  start: Vec2,
  end: Vec2,
  shift: boolean,
  ctx: ToolContext,
): ToolResult<SelectState> => {
  const box = boxOf(start, end);
  const mode = modeOf(start, end);
  return {
    state: IDLE,
    select: {
      ids: ctx.boxSelect(box, mode),
      mode: shift ? "add" : "replace",
      ...(mode === "crossing" && { crossing: boxPolygon(box) }),
    },
  };
};

/**
 * Click picks the entity under the cursor; shift-click toggles it; clicking empty space starts a
 * window whose opposite corner is the next click (Esc clears the selection).
 * Press and DRAG draws a selection box, AutoCAD style:
 *   left -> right  = "window":   only entities fully inside the box
 *   right -> left  = "crossing": every entity the box touches
 * Click or drag is decided by WHERE the pointer is released, not by which move events arrived:
 * a touch screen, a slow machine or the agent may send down then up with nothing between.
 */
export const selectTool: Tool<SelectState> = {
  id: "select",
  label: "Select",
  snaps: false,
  initial: () => IDLE,
  reduce(state, input, ctx) {
    if (input.type === "key") {
      if (input.key !== "Escape") return { state };
      // Esc clears an idle selection, but mid-gesture it only cancels the gesture.
      return state.phase === "idle" ? { state, select: "clear" } : { state: IDLE };
    }

    // A press always starts a fresh gesture, even mid-gesture: browsers lose the release when it
    // happens outside the window, and the next click must still work.
    if (input.type === "down") {
      if (state.phase === "corner") return finishBox(state.start, input.point, state.shift, ctx);
      return {
        state: {
          phase: "pressed",
          start: input.point,
          hitId: ctx.pick(input.point),
          shift: input.shift,
        },
      };
    }

    if (input.type === "move" && state.phase === "pressed") {
      return isDrag(state.start, input.point, ctx)
        ? {
            state: {
              phase: "dragging",
              start: state.start,
              shift: state.shift,
              path: [state.start, input.point],
            },
          }
        : { state };
    }

    if (input.type === "move" && state.phase === "dragging" && ctx.lasso) {
      const last = state.path.at(-1) as Vec2;
      return distance(last, input.point) > ctx.tolerance
        ? { state: { ...state, path: [...state.path, input.point] } }
        : { state };
    }

    if (input.type === "up" && state.phase === "pressed") {
      if (isDrag(state.start, input.point, ctx)) {
        return finishBox(state.start, input.point, state.shift, ctx);
      }
      if (state.hitId) {
        return {
          state: IDLE,
          select: { ids: [state.hitId], mode: state.shift ? "toggle" : "replace" },
        };
      }
      // Empty space starts a window, as in the reference (Esc clears the selection).
      return { state: { phase: "corner", start: state.start, shift: state.shift } };
    }

    if (input.type === "up" && state.phase === "dragging")
      return finishDrag(state, input.point, ctx);

    return { state };
  },
  preview(state, cursor, ctx) {
    if (state.phase === "dragging" && ctx?.lasso && state.path.length >= 3) {
      const pts = [...state.path, cursor];
      return { ghosts: [], lasso: { pts, mode: lassoMode(pts) } };
    }
    if (state.phase !== "dragging" && state.phase !== "corner") return NO_PREVIEW;
    return {
      ghosts: [],
      box: { ...boxOf(state.start, cursor), mode: modeOf(state.start, cursor) },
    };
  },
  // The reference's prompts: `Command:` at rest, `Specify opposite corner:` while a box is dragged.
  hint: (state) => (state.phase === "idle" ? "Command:" : "Specify opposite corner:"),
};
