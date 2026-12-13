import { WHITE } from "./color";
import {
  DEFAULT_LAYER_ID,
  type DrawingJson,
  DrawingJsonSchema,
  type Layer,
  SCHEMA_VERSION,
} from "./schema";
import { EntityStore } from "./store";

/** The in-memory drawing: like its JSON, but entities live in an EntityStore (ADR 0019). */
export type Drawing = Omit<DrawingJson, "entities"> & { readonly entities: EntityStore };

/** Parses the file form into the in-memory form. */
export const DrawingSchema = DrawingJsonSchema.transform(
  (d): Drawing => ({ ...d, entities: EntityStore.from(d.entities) }),
);

export const CONTINUOUS = "CONTINUOUS";

/** A layer with the reference's defaults: white, Continuous, default lineweight, on, plotted. */
export const newLayer = (id: string, name: string, over: Partial<Layer> = {}): Layer => ({
  id,
  name,
  color: WHITE,
  linetype: "Continuous",
  lineweight: -3,
  visible: true,
  frozen: false,
  locked: false,
  plot: true,
  ...over,
});

/** A fresh, valid, empty drawing with layer 0 and the Continuous linetype. */
export const createDrawing = (id: string, units: Drawing["units"] = "mm"): Drawing => ({
  id,
  units,
  schemaVersion: SCHEMA_VERSION,
  entities: EntityStore.EMPTY,
  layers: { [DEFAULT_LAYER_ID]: newLayer(DEFAULT_LAYER_ID, "0") },
  layerOrder: [DEFAULT_LAYER_ID],
  linetypes: { [CONTINUOUS]: { name: "Continuous", description: "Solid line", pattern: [] } },
  vars: {},
});

/** The file form of a drawing (what JSON.stringify writes, as a value). */
export const drawingToJson = (doc: Drawing): DrawingJson => ({
  ...doc,
  entities: doc.entities.toJSON(),
});
