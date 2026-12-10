import { moveTool } from "./move";
import { polylineTool } from "./polyline";
import { selectTool } from "./select";
import { circleTool, lineTool, rectTool } from "./two-click";
import type { Tool, ToolId } from "./types";

// biome-ignore lint/suspicious/noExplicitAny: each tool has its own state type; the editor treats them uniformly
export type AnyTool = Tool<any>;

export const tools: Readonly<Record<ToolId, AnyTool>> = {
  select: selectTool,
  line: lineTool,
  circle: circleTool,
  rect: rectTool,
  polyline: polylineTool,
  move: moveTool,
};

export * from "./command-preview";
export { MAX_PREVIEW_ENTITIES } from "./move";
export * from "./types";
export { circleTool, lineTool, moveTool, polylineTool, rectTool, selectTool };
