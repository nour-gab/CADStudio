import type { Drawing, Entity, EntityRegistry } from "@cadweb/doc-model";
import type { Command } from "@cadweb/engine";
import type { BBox, Vec2 } from "@cadweb/geometry";
import type { SelectionMode } from "../selection";
import type { BoxMode } from "../spatial/spatial-index";

/** The toolbar's buttons: select, or one of the commands it starts. */
export type ToolId = "select" | "line" | "circle" | "rect" | "polyline" | "move";

/** What the editor tells a tool. `point` is already snapped (when the tool wants snapping); `raw` is not. */
export type PointerInput = {
  readonly type: "down" | "move" | "up";
  readonly point: Vec2;
  readonly raw: Vec2;
  readonly shift: boolean;
};
export type KeyInput = { readonly type: "key"; readonly key: string };
export type ToolInput = PointerInput | KeyInput;

export type SelectAction =
  | {
      readonly ids: string[];
      readonly mode: SelectionMode;
      /** A crossing box or lasso's outline: STRETCH stretches what lies inside it. */
      readonly crossing?: readonly Vec2[];
    }
  | "clear";

/** Read-only facts about the editor a tool may need. Tools never touch the engine directly. */
export type ToolContext = {
  readonly doc: Drawing;
  readonly selection: readonly string[];
  readonly registry: EntityRegistry;
  /** One selection-click tolerance, in world units (pixels × pixel size, Step 9). */
  readonly tolerance: number;
  /** The layer new entities go on. The editor guarantees it exists. */
  readonly layerId: string;
  /** The topmost selectable entity under the point (Step 9's `index.pick`), or null. */
  pick(point: Vec2): string | null;
  boxSelect(box: BBox, mode: BoxMode): string[];
  /** Press and drag draws a lasso (PICKAUTO bit 4) instead of a box. */
  readonly lasso?: boolean;
  /** A lasso: the polygon the drag drew, window or crossing. */
  polygonSelect?(pts: readonly Vec2[], mode: BoxMode): string[];
};

/** What a tool asks the editor to do. The tool itself never changes anything. */
export type ToolResult<S> = {
  readonly state: S;
  readonly commands?: Command[];
  readonly select?: SelectAction;
};

/** Temporary visuals while a tool is mid-gesture: ghost entities and a rubber-band box. Not in the log. */
export type Preview = {
  readonly ghosts: readonly Entity[];
  readonly box?: BBox & { readonly mode: BoxMode };
  /** A lasso being drawn: the drag's path, window (left to right) or crossing. */
  readonly lasso?: { readonly pts: readonly Vec2[]; readonly mode: BoxMode };
};
export const NO_PREVIEW: Preview = { ghosts: [] };

/**
 * Drawing and editing tools are command scripts since Step 17 (@cadweb/commands, ADR 0016). The one
 * reducer left is the select tool: what clicks do at `Command:` and at `Select objects:`.
 *
 * STATE pattern, in its purest form: a tool is a function (state, input) -> (new state, requests).
 * No hidden fields, no side effects. To test a tool you feed it inputs and look at what comes out.
 * Every state is an object with a `phase` so the UI and the tests can name where the tool is.
 *
 * Contract (property-tested for every tool in tools.prop.test.ts):
 * - `reduce`, `preview` and `hint` never throw and never mutate their arguments;
 * - every command a tool returns is valid and runs on the engine without error;
 * - Escape returns any state to `initial()`;
 * - the preview shows exactly what the next click would commit.
 */
export interface Tool<S extends { phase: string } = { phase: string }> {
  readonly id: ToolId;
  readonly label: string;
  /** Should the editor snap the pointer for this tool? (Select works on the raw pointer.) */
  readonly snaps: boolean;
  initial(): S;
  reduce(state: S, input: ToolInput, ctx: ToolContext): ToolResult<S>;
  preview(state: S, cursor: Vec2, ctx: ToolContext): Preview;
  /** The prompt shown in the status bar, like AutoCAD's command line prompt. */
  hint(state: S, ctx: ToolContext): string;
}
