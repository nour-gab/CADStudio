import { circleKind } from "./entities/circle";
import { lineKind } from "./entities/line";
import { polylineKind } from "./entities/polyline";
import { createRegistry } from "./registry";

/** The registry with every built-in entity type. Pass your own to `createRegistry` to extend it. */
export const defaultRegistry = createRegistry([lineKind, circleKind, polylineKind]);
