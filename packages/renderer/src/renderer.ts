import type { Scene } from "./scene";

/**
 * The renderer PORT. The editor and the app never import a graphics library; they hand a Scene to
 * whatever implements this. Adapters: SVG (headless, here), WebGL (M2, ADR 0006), later PDF.
 * Adapters draw the scene's primitives through the shared screen helpers (screen.ts), so they
 * agree on clipping, arcs and grid lines.
 */
export interface Renderer {
  render(scene: Scene): void;
  dispose(): void;
}
