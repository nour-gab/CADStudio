import { type Camera, visibleBounds, worldToScreen } from "@cadweb/view";

/** Grid lines closer than this on screen turn into a grey smear; farther apart they stop helping. */
export const GRID_MIN_PX = 12;
export const GRID_MAX_PX = 120;
/** Every 10th line is a major line: students read the scale from it (10, 100, 1000 mm...). */
export const GRID_MAJOR_EVERY = 10;

/**
 * The grid spacing that looks right at this zoom: the user's grid size times a power of ten, with
 * neighbouring lines between GRID_MIN_PX and GRID_MAX_PX apart on screen. Zoom out and the grid
 * coarsens (10, 100, 1000...), zoom in and it refines (1, 0.1...). Never a smear.
 *
 * Closed form (a logarithm), not a loop: any zoom the camera allows (1e-9 to 1e9) and any grid size
 * give an answer in O(1). Null when there is no sensible grid (size <= 0, or out of float range).
 */
export const gridSpacing = (camera: Camera, base: number): number | null => {
  if (!(base > 0 && Number.isFinite(base) && camera.zoom > 0)) return null;
  // spacing = base * 10^k. Multiplying by 10^k for k >= 0 and dividing by 10^-k for k < 0 keeps
  // the common cases exact (10 / 10 = 1, 10 / 100 = 0.1 as a literal), which tests and users see.
  const at = (k: number) => (k >= 0 ? base * 10 ** k : base / 10 ** -k);
  // The smallest power that reaches GRID_MIN_PX. Where log10 rounds (12 / 0.0012 is 9999.99...),
  // the answer lands on the window's edge within 1e-15: no correction loop is needed.
  const s = at(Math.ceil(Math.log10(GRID_MIN_PX / (base * camera.zoom))));
  return Number.isFinite(s) && s > 0 ? s : null;
};

export type GridLine = {
  /** Screen position: x for a vertical line, y for a horizontal one. */
  readonly at: number;
  readonly major: boolean;
};

/**
 * The grid lines on screen for a spacing, shared by every renderer adapter. Each line is at world
 * coordinate i * spacing for an INTEGER i, so lines never drift (adding `spacing` 100 times does),
 * and their number is bounded by the screen size, not the drawing.
 */
export const gridLines = (
  camera: Camera,
  spacing: number,
): { readonly vertical: GridLine[]; readonly horizontal: GridLine[] } => {
  const view = visibleBounds(camera);
  const lines = (min: number, max: number, axis: 0 | 1): GridLine[] => {
    const first = Math.ceil(min / spacing);
    const last = Math.floor(max / spacing);
    // A valid spacing fits at most size / GRID_MIN_PX lines; anything more is a caller bug.
    if (!(last - first <= 1 + Math.max(camera.width, camera.height) / (GRID_MIN_PX / 2))) return [];
    const out: GridLine[] = [];
    for (let i = first; i <= last; i++) {
      const world = i * spacing;
      const s = worldToScreen(camera, axis === 0 ? [world, 0] : [0, world]);
      out.push({ at: s[axis], major: i % GRID_MAJOR_EVERY === 0 });
    }
    return out;
  };
  return {
    vertical: lines(view.minX, view.maxX, 0),
    horizontal: lines(view.minY, view.maxY, 1),
  };
};
