import type { Drawing } from "@cadweb/doc-model";

export type SelectionMode = "replace" | "add" | "toggle" | "remove";

/**
 * Pure selection arithmetic: current ids + incoming ids + a mode -> new ids.
 * Order is preserved (it is the order commands receive ids in, so it must be deterministic) and
 * duplicates never appear. Linear time: select-all on 100k entities must not be quadratic.
 */
export const applySelection = (
  current: readonly string[],
  incoming: readonly string[],
  mode: SelectionMode,
): string[] => {
  const unique = (ids: readonly string[]) => [...new Set(ids)];
  switch (mode) {
    case "replace":
      return unique(incoming);
    case "add":
      return unique([...current, ...incoming]);
    case "remove": {
      const drop = new Set(incoming);
      return current.filter((id) => !drop.has(id));
    }
    case "toggle": {
      const flip = new Set(incoming);
      const had = new Set(current);
      return [...current.filter((id) => !flip.has(id)), ...[...flip].filter((id) => !had.has(id))];
    }
  }
};

export type SelectionOptions = {
  /** Called when a subscriber throws; the others still run (same rule as the engine). */
  onListenerError?: (error: unknown, ids: readonly string[]) => void;
};

const rethrowLater = (error: unknown): void =>
  queueMicrotask(() => {
    throw error;
  });

/**
 * Observable holder for the selection. UI state, not drawing data: not logged, not undoable
 * (Ctrl+Z undoes your last EDIT, not your last click).
 */
export class Selection {
  #ids: readonly string[] = [];
  #set: ReadonlySet<string> = new Set();
  readonly #listeners = new Set<(ids: readonly string[]) => void>();
  readonly #onListenerError: (error: unknown, ids: readonly string[]) => void;

  constructor(opts: SelectionOptions = {}) {
    this.#onListenerError = opts.onListenerError ?? rethrowLater;
  }

  get ids(): readonly string[] {
    return this.#ids;
  }

  get size(): number {
    return this.#ids.length;
  }

  /** O(1): the renderer asks this for every visible entity, every frame. */
  has(id: string): boolean {
    return this.#set.has(id);
  }

  subscribe(listener: (ids: readonly string[]) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  set(ids: readonly string[], mode: SelectionMode = "replace"): void {
    this.#assign(applySelection(this.#ids, ids, mode));
  }

  clear(): void {
    this.#assign([]);
  }

  /**
   * Forget ids that no longer exist (deleted, creation undone) or can no longer be seen (layer
   * hidden): a "delete selection" must never remove something the user cannot see.
   */
  prune(doc: Drawing): void {
    this.#assign(
      this.#ids.filter((id) => {
        const e = doc.entities.get(id);
        return e !== undefined && doc.layers[e.layerId]?.visible !== false;
      }),
    );
  }

  #assign(next: readonly string[]): void {
    const same = next.length === this.#ids.length && next.every((id, i) => id === this.#ids[i]);
    if (same) return;
    this.#ids = next;
    this.#set = new Set(next);
    for (const l of this.#listeners) {
      try {
        l(next);
      } catch (error) {
        this.#onListenerError(error, next);
      }
    }
  }
}
