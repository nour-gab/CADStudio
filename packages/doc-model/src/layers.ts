import type { Drawing } from "./drawing";
import { DEFAULT_LAYER_ID, type Entity } from "./schema";

/**
 * Is the layer drawn? On AND thawed. Off and frozen both hide; frozen also keeps its entities out
 * of selection and snapping (Step 22), which is the same rule today because hidden entities are
 * never pickable. One function, so the renderer, the spatial index, the snapper and `ALL` agree.
 */
export const layerShown = (doc: Drawing, layerId: string): boolean => {
  const l = doc.layers[layerId];
  return l?.visible === true && !l.frozen;
};
export const entityShown = (doc: Drawing, e: Entity): boolean => layerShown(doc, e.layerId);
/** What `ALL` selects: everything not frozen, off layers included (AutoCAD's well-known gotcha). */
export const layerThawed = (doc: Drawing, layerId: string): boolean =>
  doc.layers[layerId]?.frozen === false;
/** Editing commands skip entities on locked layers ("n were on a locked layer"). */
export const layerLocked = (doc: Drawing, layerId: string): boolean =>
  doc.layers[layerId]?.locked === true;

/** A layer by name, ignoring case (DXF layer names are unique without case). */
export const layerByName = (doc: Drawing, name: string) => {
  const n = name.trim().toLowerCase();
  return Object.values(doc.layers).find((l) => l.name.toLowerCase() === n);
};

/** The current layer (`CLAYER`, a layer NAME as in DXF); layer 0 if it is unset or gone. */
export const currentLayerId = (doc: Drawing): string => {
  const name = doc.vars.CLAYER;
  return (typeof name === "string" && layerByName(doc, name)?.id) || DEFAULT_LAYER_ID;
};
