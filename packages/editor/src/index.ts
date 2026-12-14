// Public API of @cadweb/editor. Editor facade: the command runtime's host, snapping, selection,
// spatial index. Commands themselves live in @cadweb/commands.

// Snapping moved to @cadweb/commands in Step 24 (the headless runtime snaps typed overrides too);
// re-exported so the renderer and apps keep reading it from the editor.
export {
  ALL_SNAP_KINDS,
  centerSnap,
  chooseSnap,
  defaultProviders,
  endpointSnap,
  gridSnap,
  intersectionSnap,
  MAX_INTERSECTION_PRIMITIVES,
  midpointSnap,
  quadrantSnap,
  SNAP_TIE,
  type SnapCandidate,
  type SnapContext,
  type SnapKind,
  type SnapProvider,
  Snapper,
  type SnapResult,
} from "@cadweb/commands";
export * from "./editor";
export * from "./selection";
export * from "./spatial/spatial-index";
export * from "./tools";
