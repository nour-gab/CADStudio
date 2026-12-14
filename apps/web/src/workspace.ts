import type { Preferences } from "@cadweb/commands";

export type PaletteName = "layers" | "properties";
export type WorkspaceState = {
  readonly palettes: Readonly<Record<PaletteName, boolean>>;
  /** Which side the palette column docks to. shortcut: no floating palettes yet (Step 21 plan). */
  readonly dock: "right" | "left";
};
const KEY = "WORKSPACE";

/**
 * The person's workspace (Step 21): which palettes are open and where they dock. Saved with the
 * user preferences (the theme is COLORTHEME, a system variable), shared by every open drawing.
 * What comes back from storage is untrusted: anything unexpected falls back to the default.
 */
export class Workspace {
  #state: WorkspaceState;
  readonly #listeners = new Set<() => void>();

  constructor(private readonly prefs: Preferences) {
    const saved = prefs.load(KEY) as Partial<WorkspaceState> | undefined;
    const p = saved?.palettes;
    this.#state = {
      palettes: {
        layers: p?.layers === true,
        properties: p?.properties === true,
      },
      dock: saved?.dock === "left" ? "left" : "right",
    };
  }

  get state(): WorkspaceState {
    return this.#state;
  }
  subscribe(l: () => void): () => void {
    this.#listeners.add(l);
    return () => this.#listeners.delete(l);
  }

  /** Open, close (or flip, with no `open`) a palette. */
  palette(name: PaletteName, open = !this.#state.palettes[name]): void {
    this.#set({ ...this.#state, palettes: { ...this.#state.palettes, [name]: open } });
  }
  dock(side: WorkspaceState["dock"]): void {
    this.#set({ ...this.#state, dock: side });
  }

  #set(next: WorkspaceState): void {
    this.#state = next;
    this.prefs.save(KEY, next);
    for (const l of this.#listeners) l();
  }
}
