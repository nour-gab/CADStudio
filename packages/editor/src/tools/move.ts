import type { Entity } from "@cadweb/doc-model";
import { type Command, moveEntities } from "@cadweb/engine";
import { anchoredTranslation, type BBox, bboxUnion, type Vec2 } from "@cadweb/geometry";
import { commandOrNull, ghostId, previewOf, runnable } from "./command-preview";
import { NO_PREVIEW, type Tool, type ToolContext } from "./types";

export type MoveState =
  | { readonly phase: "idle" }
  | {
      readonly phase: "based";
      readonly base: Vec2;
      readonly ids: readonly string[];
      /** Bounds of the captured entities, for the outline of a big selection. */
      readonly bounds: BBox;
    };
const IDLE: MoveState = { phase: "idle" };

/**
 * Previewing a select-all move of 100k entities in full costs ~75 ms per mouse move (five frames)
 * before the renderer even draws the ghosts. Past this many entities the preview shows the first
 * ones plus an outline of the whole selection. The click still dry-runs every entity.
 */
export const MAX_PREVIEW_ENTITIES = 2000;

/**
 * The ids a move may touch: those that still exist and are not on a locked layer. Locks are an
 * interaction rule, as in AutoCAD (the engine and scripts may still edit locked entities), so the
 * tool enforces them, not the engine.
 */
const movable = (ids: readonly string[], ctx: ToolContext): string[] =>
  ids.filter((id) => {
    const e = ctx.doc.entities[id];
    return e !== undefined && ctx.doc.layers[e.layerId]?.locked !== true;
  });

/** What a click at `to` would commit: the captured entities, base point landing exactly on `to`. */
const commandAt = (state: MoveState, to: Vec2, ctx: ToolContext): Command | null => {
  if (state.phase !== "based") return null;
  if (state.base[0] === to[0] && state.base[1] === to[1]) return null; // nothing would move
  const ids = movable(state.ids, ctx);
  return ids.length ? commandOrNull(moveEntities, { ids, from: state.base, to }) : null;
};

/**
 * Moves the selection: click a base point, then click where that point should land.
 * The entities are captured at the base click, so the gesture moves what the preview shows even
 * if the selection changes before the second click (an agent, a script, an undo).
 */
export const moveTool: Tool<MoveState> = {
  id: "move",
  label: "Move",
  snaps: true,
  initial: () => IDLE,
  reduce(state, input, ctx) {
    if (input.type === "key") {
      return { state: input.key === "Escape" ? IDLE : state };
    }
    if (input.type !== "down") return { state };
    if (state.phase === "idle") {
      // Nothing (movable) selected: do not start a gesture that cannot finish.
      const ids = movable(ctx.selection, ctx);
      if (ids.length === 0) return { state };
      const bounds = ids
        .map((id) => ctx.registry.bounds(ctx.doc.entities[id] as Entity))
        .reduce(bboxUnion);
      return { state: { phase: "based", base: input.point, ids, bounds } };
    }
    // Everything captured was deleted meanwhile (undo, another client): the gesture is over.
    if (movable(state.ids, ctx).length === 0) return { state: IDLE };
    // Click where the preview showed nothing (e.g. coordinates would overflow): ignored.
    const command = runnable(commandAt(state, input.point, ctx), ctx);
    return command ? { state: IDLE, commands: [command] } : { state };
  },
  preview(state, cursor, ctx) {
    if (state.phase !== "based") return NO_PREVIEW;
    if (state.ids.length <= MAX_PREVIEW_ENTITIES)
      return previewOf(commandAt(state, cursor, ctx), ctx);
    const head = { ...state, ids: state.ids.slice(0, MAX_PREVIEW_ENTITIES) };
    const { ghosts } = previewOf(commandAt(head, cursor, ctx), ctx);
    if (ghosts.length === 0) return NO_PREVIEW;
    const f = anchoredTranslation(state.base, cursor);
    const lo = f([state.bounds.minX, state.bounds.minY]);
    const hi = f([state.bounds.maxX, state.bounds.maxY]);
    const outline: Entity = {
      id: ghostId("outline"),
      type: "polyline",
      layerId: ctx.layerId,
      closed: true,
      pts: [lo, [hi[0], lo[1]], hi, [lo[0], hi[1]]],
    };
    return { ghosts: [...ghosts, outline] };
  },
  hint: (state, ctx) => {
    if (state.phase === "based") return "MOVE: click the destination (Esc cancels)";
    if (ctx.selection.length === 0) return "MOVE: select entities first (use the Select tool)";
    return movable(ctx.selection, ctx).length === 0
      ? "MOVE: the selected entities are on locked layers"
      : "MOVE: click a base point";
  },
};
