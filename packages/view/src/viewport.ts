import type { BBox, Vec2 } from "@cadweb/geometry";
import { type Camera, fitBounds, isValidCamera, panByScreen, resizeCamera, zoomAt } from "./camera";

export type ViewportOptions = {
  /**
   * Called when a subscriber throws. The camera has already changed and the other subscribers
   * still run (same rule as the engine). Default: rethrow asynchronously so the error stays visible.
   */
  onListenerError?: (error: unknown, camera: Camera) => void;
};

const rethrowLater = (error: unknown): void =>
  queueMicrotask(() => {
    throw error;
  });

/**
 * A tiny observable holder for the current camera. The UI owns ONE of these; the renderer and the
 * input handlers both read and update it. Keeping it outside React/WebGL means both can share it.
 * Subscribers are told only about real changes: a no-op (pan by 0, zoom by 1) notifies nobody.
 */
export class Viewport {
  #camera: Camera;
  readonly #listeners = new Set<(c: Camera) => void>();
  readonly #onListenerError: (error: unknown, camera: Camera) => void;

  constructor(camera: Camera, opts: ViewportOptions = {}) {
    if (!isValidCamera(camera)) throw new RangeError("Viewport: invalid camera");
    this.#camera = camera;
    this.#onListenerError = opts.onListenerError ?? rethrowLater;
  }

  get camera(): Camera {
    return this.#camera;
  }

  subscribe(listener: (c: Camera) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  setSize(width: number, height: number): void {
    this.#set(resizeCamera(this.#camera, width, height));
  }
  panBy(dx: number, dy: number): void {
    this.#set(panByScreen(this.#camera, dx, dy));
  }
  zoomAt(screenPoint: Vec2, factor: number): void {
    this.#set(zoomAt(this.#camera, screenPoint, factor));
  }
  /** Back to a view seen before (ZOOM Previous), at the canvas's current size. */
  setCamera(camera: Camera): void {
    this.#set(resizeCamera(camera, this.#camera.width, this.#camera.height));
  }
  fit(box: BBox, paddingPx?: number): void {
    this.#set(fitBounds(this.#camera, box, paddingPx));
  }

  #set(next: Camera): void {
    if (next === this.#camera) return;
    this.#camera = next;
    for (const l of this.#listeners) {
      try {
        l(next);
      } catch (error) {
        this.#onListenerError(error, next);
      }
    }
  }
}
