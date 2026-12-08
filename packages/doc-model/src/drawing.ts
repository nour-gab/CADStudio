import { DEFAULT_LAYER_ID, type Drawing, SCHEMA_VERSION } from "./schema";

/** A fresh, valid, empty drawing with the default layer. */
export const createDrawing = (id: string, units: Drawing["units"] = "mm"): Drawing => ({
  id,
  units,
  schemaVersion: SCHEMA_VERSION,
  entities: {},
  layers: {
    [DEFAULT_LAYER_ID]: {
      id: DEFAULT_LAYER_ID,
      name: "0",
      color: "#ffffff",
      visible: true,
      locked: false,
    },
  },
  layerOrder: [DEFAULT_LAYER_ID],
});
