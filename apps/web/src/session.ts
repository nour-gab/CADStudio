import { createDrawing } from "@cadweb/doc-model";
import { Editor } from "@cadweb/editor";
import { Engine, systemClock, uuidV7Ids } from "@cadweb/engine";
import { createCamera, Viewport } from "@cadweb/view";
import { Controller } from "./controller";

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
  const editor = new Editor({ engine });
  // A placeholder size: the canvas reports its real size before the first paint (ResizeObserver).
  const viewport = new Viewport(createCamera(800, 600));
  return new Controller(editor, viewport);
};
