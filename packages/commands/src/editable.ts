import type { Drawing } from "@cadweb/doc-model";

/**
 * The ids an editing gesture may touch: those that still exist and are not on a locked layer.
 * Locks are an INTERACTION rule, as in AutoCAD (the engine, scripts and the agent's commands may
 * still edit locked entities), so the Move tool and the Editor's delete both apply it, here.
 */
export const editableIds = (ids: readonly string[], doc: Drawing): string[] =>
  ids.filter((id) => {
    const e = doc.entities.get(id);
    return e !== undefined && doc.layers[e.layerId]?.locked !== true;
  });
