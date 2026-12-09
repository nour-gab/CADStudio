import type { BBox, Vec2 } from "@cadweb/geometry";

/**
 * A camera maps WORLD coordinates (drawing units, y points UP like on paper) to SCREEN
 * coordinates (CSS pixels, y points DOWN like in a browser):
 *
 *   screenX = (worldX - cx) * zoom + width / 2
 *   screenY = height / 2 - (worldY - cy) * zoom      <- the minus sign flips y
 *
 * (cx, cy) is the world point shown at the centre of the screen; zoom is pixels per world unit.
 * The camera is immutable data: every function returns a NEW camera, or the SAME one when nothing
 * changes (so "did the camera change?" is `===`). Invalid input (NaN from a wheel event, a
 * negative size) is ignored: a camera is always valid. Device pixel ratio is the renderer's job.
 */
export type Camera = {
  readonly cx: number;
  readonly cy: number;
  readonly zoom: number;
  readonly width: number;
  readonly height: number;
};

/** Sanity bounds, wide enough for any unit (mm to km): 1 px = 1e9 units ... 1 px = 1e-9 units. */
export const MIN_ZOOM = 1e-9;
export const MAX_ZOOM = 1e9;

/**
 * One pixel must cover at least this fraction of the coordinates' magnitude. A float64 has about
 * 2e-16 relative precision, so this leaves ~45,000 distinct values per pixel: sub-pixel snapping
 * still works near survey coordinates (5e8 mm), where a fixed zoom limit would not.
 */
export const MIN_PIXEL_RELATIVE = 1e-11;

/** Larger than any real screen (16K is 15,360 px). Bigger sizes are junk input. */
export const MAX_SCREEN_PX = 1e5;

const finite = (...xs: number[]) => xs.every(Number.isFinite);
const validSize = (w: number, h: number) =>
  finite(w, h) && w >= 0 && h >= 0 && w <= MAX_SCREEN_PX && h <= MAX_SCREEN_PX;

/** The largest zoom that keeps sub-pixel precision around world point `p`. */
export const maxZoomAt = (p: Vec2): number =>
  Math.min(MAX_ZOOM, 1 / (MIN_PIXEL_RELATIVE * Math.max(1, Math.abs(p[0]), Math.abs(p[1]))));

export const clampZoom = (z: number, around: Vec2 = [0, 0]): number =>
  Math.min(maxZoomAt(around), Math.max(MIN_ZOOM, z));

export const isValidCamera = (c: Camera): boolean =>
  finite(c.cx, c.cy, c.zoom, c.width, c.height) &&
  c.zoom >= MIN_ZOOM &&
  c.zoom <= maxZoomAt([c.cx, c.cy]) * (1 + 1e-6) && // the limit is a soft margin, not exact
  validSize(c.width, c.height);

/**
 * Every transform ends here: a result that is not a valid camera (e.g. centred beyond ~1e20, where
 * no zoom is both >= MIN_ZOOM and precise enough) is refused, and the old camera is kept.
 */
const keepValid = (old: Camera, next: Camera): Camera => (isValidCamera(next) ? next : old);

/** Sizes are required: a made-up default hides "forgot to call setSize" bugs. */
export const createCamera = (width: number, height: number): Camera => {
  if (!validSize(width, height)) throw new RangeError(`invalid screen size ${width}x${height}`);
  return { cx: 0, cy: 0, zoom: 1, width, height };
};

export const worldToScreen = (c: Camera, p: Vec2): Vec2 => [
  (p[0] - c.cx) * c.zoom + c.width / 2,
  c.height / 2 - (p[1] - c.cy) * c.zoom,
];

export const screenToWorld = (c: Camera, s: Vec2): Vec2 => [
  (s[0] - c.width / 2) / c.zoom + c.cx,
  c.cy - (s[1] - c.height / 2) / c.zoom,
];

/** How many world units one screen pixel covers. Tolerances ("within 8 px") convert with this. */
export const pixelSize = (c: Camera): number => 1 / c.zoom;

/** Drag the drawing by (dx, dy) screen pixels: the world point under the finger stays under it. */
export const panByScreen = (c: Camera, dx: number, dy: number): Camera => {
  if (!finite(dx, dy) || (dx === 0 && dy === 0)) return c;
  const cx = c.cx - dx / c.zoom;
  const cy = c.cy + dy / c.zoom;
  // Panning far away can make the current zoom too fine for the new coordinates.
  return keepValid(c, { ...c, cx, cy, zoom: clampZoom(c.zoom, [cx, cy]) });
};

/**
 * Zoom by `factor` (2 = twice as big) while keeping the world point under `screenPoint` fixed.
 * That is what makes mouse-wheel zoom feel natural: you zoom INTO the thing you point at.
 */
export const zoomAt = (c: Camera, screenPoint: Vec2, factor: number): Camera => {
  if (!finite(factor, screenPoint[0], screenPoint[1]) || factor <= 0) return c;
  const w = screenToWorld(c, screenPoint); // the world point to keep fixed
  // Solve for the centre that puts w back under screenPoint at a given zoom.
  const centreFor = (zoom: number): Vec2 => [
    w[0] - (screenPoint[0] - c.width / 2) / zoom,
    w[1] + (screenPoint[1] - c.height / 2) / zoom,
  ];
  // The precision limit depends on the NEW centre, which depends on the zoom: lower the zoom until
  // it fits. w stays fixed whatever zoom we settle on, because the centre is always solved last.
  let zoom = clampZoom(c.zoom * factor, w);
  for (let i = 0; i < 4; i++) {
    const limit = maxZoomAt(centreFor(zoom));
    if (zoom <= limit) break;
    zoom = Math.max(MIN_ZOOM, limit);
  }
  if (zoom === c.zoom) return c;
  const [cx, cy] = centreFor(zoom);
  return keepValid(c, { ...c, zoom, cx, cy });
};

/** The window was resized: keep the same world point in the centre. */
export const resizeCamera = (c: Camera, width: number, height: number): Camera => {
  if (!validSize(width, height)) return c;
  if (width === c.width && height === c.height) return c;
  return { ...c, width, height };
};

/** The rectangle of the world currently on screen. Used for culling (skip what you cannot see). */
export const visibleBounds = (c: Camera): BBox => {
  const hw = c.width / 2 / c.zoom;
  const hh = c.height / 2 / c.zoom;
  return { minX: c.cx - hw, minY: c.cy - hh, maxX: c.cx + hw, maxY: c.cy + hh };
};

/**
 * Choose a zoom and centre so that `box` fills the screen (minus `paddingPx` on every side).
 * An empty or non-finite box (an empty drawing) leaves the camera unchanged.
 */
export const fitBounds = (c: Camera, box: BBox, paddingPx = 40): Camera => {
  if (!finite(box.minX, box.minY, box.maxX, box.maxY) || box.minX > box.maxX || box.minY > box.maxY)
    return c;
  const bw = box.maxX - box.minX;
  const bh = box.maxY - box.minY;
  const pad = Number.isFinite(paddingPx) ? Math.max(0, paddingPx) : 0;
  const availW = Math.max(1, c.width - 2 * pad);
  const availH = Math.max(1, c.height - 2 * pad);
  // A single point or a perfectly horizontal/vertical line has zero width or height.
  const zx = bw > 0 ? availW / bw : Number.POSITIVE_INFINITY;
  const zy = bh > 0 ? availH / bh : Number.POSITIVE_INFINITY;
  const z = Math.min(zx, zy);
  const cx = (box.minX + box.maxX) / 2;
  const cy = (box.minY + box.maxY) / 2;
  const zoom = clampZoom(Number.isFinite(z) ? z : c.zoom, [cx, cy]);
  if (cx === c.cx && cy === c.cy && zoom === c.zoom) return c;
  return keepValid(c, { ...c, zoom, cx, cy });
};
