import { type Preferences, Vars } from "@cadweb/commands";
import { createDrawing } from "@cadweb/doc-model";
import { Editor } from "@cadweb/editor";
import { Engine, systemClock, uuidV7Ids } from "@cadweb/engine";
import { createCamera, Viewport } from "@cadweb/view";
import { Controller } from "./controller";

const PREFIX = "cadweb.var.";

/**
 * User-scope system variables (OSMODE, PICKBOX...) survive a reload, like the reference's registry.
 * Storage can be missing or full (private mode, quota): then the settings just don't persist.
 * What is read back is untrusted, and Vars validates it by schema before using it.
 */
export const storagePreferences = (storage: Storage | undefined): Preferences => ({
  load: (name) => {
    try {
      const raw = storage?.getItem(PREFIX + name);
      return raw == null ? undefined : JSON.parse(raw);
    } catch {
      return undefined;
    }
  },
  save: (name, value) => {
    try {
      storage?.setItem(PREFIX + name, JSON.stringify(value));
    } catch {
      // not persisted; the session still has the value
    }
  },
});

/**
 * One drawing session = one engine + one editor + one viewport + the controller between input and
 * them. The app passes the real ports (time-ordered UUIDv7 ids, the system clock); tests pass
 * createTestEngine(). Nothing else in the app holds state about the drawing.
 */
export const createSession = (): Controller => {
  const engine = new Engine({
    drawing: createDrawing("untitled"),
    ids: uuidV7Ids(),
    clock: systemClock,
  });
  const storage = typeof localStorage === "undefined" ? undefined : localStorage;
  const prefs = storagePreferences(storage);
  const editor = new Editor({ engine, vars: new Vars(prefs) });
  // First visit: follow the system's light or dark setting; after that the student's choice.
  if (
    prefs.load("COLORTHEME") === undefined &&
    globalThis.matchMedia?.("(prefers-color-scheme: light)").matches
  )
    editor.vars.set("COLORTHEME", 1);
  // A placeholder size: the canvas reports its real size before the first paint (ResizeObserver).
  const viewport = new Viewport(createCamera(800, 600));
  return new Controller(editor, viewport);
};
