import { editableIds } from "@cadweb/commands";
import type { Drawing, Entity, EntityRegistry } from "@cadweb/doc-model";
import type { Vec2 } from "@cadweb/geometry";

/**
 * The grips the editor shows (Step 23): every grip of the selected objects that can be edited.
 * Objects on locked layers show none, so there is nothing to drag.
 */
export const gripPoints = (
  doc: Drawing,
  registry: EntityRegistry,
  ids: readonly string[],
): Vec2[] => editableIds(ids, doc).flatMap((id) => registry.grips(doc.entities.get(id) as Entity));
