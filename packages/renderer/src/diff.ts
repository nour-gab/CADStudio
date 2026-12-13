import type { Scene, SceneEntity } from "./scene";

export type SceneDiff = {
  readonly added: readonly SceneEntity[];
  readonly updated: readonly SceneEntity[];
  readonly removed: readonly string[];
  readonly cameraChanged: boolean;
};

/**
 * Does `b` look like `a`? `===` on entities is enough: the document is immutable with structural
 * sharing, so an entity that did not change is literally the SAME object (50,000 entities cost
 * 50,000 pointer checks, not 50,000 deep comparisons). Colour and highlight can change without the
 * entity changing (a layer's colour, a click), so they are compared too.
 */
const sameLook = (a: SceneEntity, b: SceneEntity): boolean =>
  a === b ||
  (a.entity === b.entity &&
    a.color === b.color &&
    a.selected === b.selected &&
    a.dash === b.dash &&
    a.faded === b.faded);

const NOTHING: readonly never[] = [];

/**
 * What changed between two frames? A GPU renderer keeps one display object per entity and touches
 * only the ones listed here instead of rebuilding everything on every mouse move.
 */
export const diffScene = (prev: Scene | null, next: Scene): SceneDiff => {
  if (!prev) {
    return { added: [...next.entities], updated: NOTHING, removed: NOTHING, cameraChanged: true };
  }
  const cameraChanged = prev.camera !== next.camera;
  // A SceneBuilder hands back the same array when nothing about the entities changed: O(1).
  if (prev.entities === next.entities)
    return { added: NOTHING, updated: NOTHING, removed: NOTHING, cameraChanged };

  const before = new Map(prev.entities.map((e) => [e.key, e]));
  const added: SceneEntity[] = [];
  const updated: SceneEntity[] = [];
  for (const e of next.entities) {
    const old = before.get(e.key);
    if (!old) added.push(e);
    else {
      if (!sameLook(old, e)) updated.push(e);
      before.delete(e.key); // what is left at the end was removed
    }
  }
  return { added, updated, removed: [...before.keys()], cameraChanged };
};
