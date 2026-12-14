import { arcKind } from "./entities/arc";
import { circleKind } from "./entities/circle";
import { pointKind, rayKind, xlineKind } from "./entities/construction";
import { ellipseKind } from "./entities/ellipse";
import { lineKind } from "./entities/line";
import { polylineKind } from "./entities/polyline";
import { createRegistry } from "./registry";

/** The registry with every built-in entity type. Pass your own to `createRegistry` to extend it. */
export const defaultRegistry = createRegistry([
  lineKind,
  circleKind,
  arcKind,
  ellipseKind,
  polylineKind,
  pointKind,
  xlineKind,
  rayKind,
]);
