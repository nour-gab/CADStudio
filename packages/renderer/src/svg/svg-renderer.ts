import type { SnapKind } from "@cadweb/editor";
import type { Vec2 } from "@cadweb/geometry";
import { type Camera, worldToScreen } from "@cadweb/view";
import { gridLines } from "../grid";
import type { Renderer } from "../renderer";
import { COLORS, type Palette, type Scene, type SceneEntity } from "../scene";
import { type ScreenShape, screenBox, toScreen } from "../screen";

/**
 * Round to 2 decimals: stable, compact output that tests can assert on. Coordinates are clipped to
 * the screen first, so they are small and never print in exponent form.
 */
const n = (v: number): string => String(Number(v.toFixed(2)) || 0); // `|| 0`: no "-0"

/**
 * Escape text for an attribute. Scene colours are already `#rrggbb` (normalizeColor), so this is
 * defence in depth: no string from user data reaches the markup unescaped.
 */
const esc = (s: string): string =>
  s
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

const pathData = (shapes: readonly ScreenShape[]): string =>
  shapes
    .map((s) =>
      s.kind === "path"
        ? `M${s.pts.map(([x, y]) => `${n(x)},${n(y)}`).join("L")}${s.closed ? "Z" : ""}`
        : // a circle as two half arcs, so one entity is always ONE <path>
          `M${n(s.c[0] - s.r)},${n(s.c[1])}a${n(s.r)},${n(s.r)} 0 1,0 ${n(2 * s.r)},0a${n(s.r)},${n(s.r)} 0 1,0 ${n(-2 * s.r)},0`,
    )
    .join("");

/** One `<path>` per drawn shape set, or nothing when the clipped shape is empty. */
const shapeSvg = (d: string, stroke: string, extra = ""): string =>
  d ? `<path d="${d}" stroke="${esc(stroke)}" stroke-width="1" fill="none"${extra}/>` : "";

/** Every snap kind has a marker: a new SnapKind without one is a compile error, not a silent plus. */
const MARKERS: Record<SnapKind, (x: number, y: number) => string> = {
  endpoint: (x, y) => `M${n(x - 5)},${n(y - 5)}h10v10h-10Z`, // square
  midpoint: (x, y) => `M${n(x)},${n(y - 6)}L${n(x - 6)},${n(y + 5)}L${n(x + 6)},${n(y + 5)}Z`, // triangle
  center: (x, y) => `M${n(x - 6)},${n(y)}a6,6 0 1,0 12,0a6,6 0 1,0 -12,0`, // circle
  quadrant: (x, y) =>
    `M${n(x)},${n(y - 6)}L${n(x + 6)},${n(y)}L${n(x)},${n(y + 6)}L${n(x - 6)},${n(y)}Z`, // diamond
  intersection: (x, y) =>
    `M${n(x - 5)},${n(y - 5)}L${n(x + 5)},${n(y + 5)}M${n(x + 5)},${n(y - 5)}L${n(x - 5)},${n(y + 5)}`, // X
  grid: (x, y) => `M${n(x - 4)},${n(y)}H${n(x + 4)}M${n(x)},${n(y - 4)}V${n(y + 4)}`, // plus
};

const marker = (camera: Camera, kind: SnapKind, p: Vec2, color: string): string => {
  const [x, y] = worldToScreen(camera, p);
  return `<path d="${MARKERS[kind](x, y)}" stroke="${color}" stroke-width="1.5" fill="none"/>`;
};

const gridSvg = (camera: Camera, spacing: number, palette: Palette): string => {
  const { vertical, horizontal } = gridLines(camera, spacing);
  const d = (major: boolean) =>
    [
      ...vertical.filter((l) => l.major === major).map((l) => `M${n(l.at)},0V${camera.height}`),
      ...horizontal.filter((l) => l.major === major).map((l) => `M0,${n(l.at)}H${camera.width}`),
    ].join("");
  return [
    [d(false), palette.grid],
    [d(true), palette.gridMajor],
  ]
    .filter(([path]) => path)
    .map(([path, color]) => `<path d="${path}" stroke="${color}" stroke-width="1" fill="none"/>`)
    .join("\n");
};

/** The entities' markup: depends only on the entities and the camera (cached by SvgRenderer). */
export const entitiesSvg = (
  camera: Camera,
  entities: readonly SceneEntity[],
  palette: Palette = COLORS,
): string => {
  const box = screenBox(camera);
  return entities
    .map((e) =>
      shapeSvg(
        pathData(toScreen(camera, e.primitives, box)),
        e.selected ? palette.selected : e.color,
        (e.dash ? ` stroke-dasharray="${e.dash}"` : "") + (e.faded ? ' stroke-opacity="0.5"' : ""),
      ),
    )
    .filter(Boolean)
    .join("\n");
};

/** What changes on every mouse move: hover, grips, ghosts, the selection box, the snap marker. */
export const overlaySvg = (scene: Scene): string => {
  const { camera, palette } = scene;
  const box = screenBox(camera);
  const out: string[] = [];
  const hover = scene.hover && pathData(toScreen(camera, scene.hover, box));
  if (hover)
    out.push(
      `<path d="${hover}" stroke="${esc(palette.selected)}" stroke-width="3" stroke-opacity="0.5" fill="none"/>`,
    );
  const g = scene.gripSize;
  for (const { point, color } of scene.grips) {
    const [x, y] = worldToScreen(camera, point);
    if (x < box.minX || x > box.maxX || y < box.minY || y > box.maxY) continue;
    out.push(
      `<rect x="${n(x - g)}" y="${n(y - g)}" width="${2 * g}" height="${2 * g}" fill="${esc(color)}" stroke="${esc(palette.ink)}" stroke-width="1"/>`,
    );
  }
  for (const g of scene.ghosts)
    out.push(
      shapeSvg(pathData(toScreen(camera, g, box)), palette.ghost, ' stroke-dasharray="4 3"'),
    );
  if (scene.box) {
    const clamp = ([x, y]: Vec2): Vec2 => [
      Math.min(box.maxX, Math.max(box.minX, x)),
      Math.min(box.maxY, Math.max(box.minY, y)),
    ];
    const [x1, y1] = clamp(worldToScreen(camera, [scene.box.minX, scene.box.maxY]));
    const [x2, y2] = clamp(worldToScreen(camera, [scene.box.maxX, scene.box.minY]));
    const window = scene.box.mode === "window";
    const color = window ? palette.selected : palette.crossing; // AutoCAD: window blue, crossing green dashed
    out.push(
      `<rect x="${n(x1)}" y="${n(y1)}" width="${n(x2 - x1)}" height="${n(y2 - y1)}" stroke="${color}" stroke-width="1"${window ? "" : ' stroke-dasharray="5 3"'} fill="${color}" fill-opacity="0.08"/>`,
    );
  }
  if (scene.lasso) {
    const window = scene.lasso.mode === "window";
    const color = window ? palette.selected : palette.crossing;
    const pts = scene.lasso.pts
      .map((p) => worldToScreen(camera, p))
      .map(([x, y]) => `${n(x)},${n(y)}`)
      .join(" ");
    out.push(
      `<polygon points="${pts}" stroke="${esc(color)}" stroke-width="1"${window ? "" : ' stroke-dasharray="5 3"'} fill="${esc(color)}" fill-opacity="0.08"/>`,
    );
  }
  if (scene.snap) out.push(marker(camera, scene.snap.kind, scene.snap.point, palette.ghost));
  return out.filter(Boolean).join("\n");
};

const frame = (scene: Scene, grid: string, entities: string): string => {
  const { camera } = scene;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${camera.width}" height="${camera.height}" viewBox="0 0 ${camera.width} ${camera.height}">`,
    `<rect width="${camera.width}" height="${camera.height}" fill="${esc(scene.palette.background)}"/>`,
    grid,
    entities,
    overlaySvg(scene),
    "</svg>",
  ]
    .filter(Boolean)
    .join("\n");
};

/**
 * A pure function from Scene to SVG text. No DOM, so it runs in tests, on a server and for the
 * agent (a deterministic picture of the state: same scene, same bytes).
 */
export const renderSvg = (scene: Scene): string =>
  frame(
    scene,
    scene.gridSpacing ? gridSvg(scene.camera, scene.gridSpacing, scene.palette) : "",
    entitiesSvg(scene.camera, scene.entities, scene.palette),
  );

/**
 * The SVG adapter for the Renderer port. It keeps the latest frame as text, and reuses the entity
 * and grid markup while the scene's entities and camera are the same objects: a mouse move only
 * re-renders the overlay. Output is identical to renderSvg (tested).
 */
export class SvgRenderer implements Renderer {
  last = "";
  #cache: {
    camera: Camera;
    palette: Palette;
    entities: readonly SceneEntity[];
    spacing: number | null;
    grid: string;
    markup: string;
  } | null = null;

  render(scene: Scene): void {
    const c = this.#cache;
    const sameView = c?.camera === scene.camera && c.palette === scene.palette;
    const grid =
      c && sameView && c.spacing === scene.gridSpacing
        ? c.grid
        : scene.gridSpacing
          ? gridSvg(scene.camera, scene.gridSpacing, scene.palette)
          : "";
    const markup =
      c && sameView && c.entities === scene.entities
        ? c.markup
        : entitiesSvg(scene.camera, scene.entities, scene.palette);
    this.#cache = {
      camera: scene.camera,
      palette: scene.palette,
      entities: scene.entities,
      spacing: scene.gridSpacing,
      grid,
      markup,
    };
    this.last = frame(scene, grid, markup);
  }

  dispose(): void {
    this.last = "";
    this.#cache = null;
  }
}
