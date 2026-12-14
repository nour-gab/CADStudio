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
  // Step 24: the reference's shapes for the other snaps
  gcenter: (x, y) =>
    `M${n(x - 6)},${n(y)}a6,6 0 1,0 12,0a6,6 0 1,0 -12,0M${n(x - 2)},${n(y)}H${n(x + 2)}M${n(x)},${n(y - 2)}V${n(y + 2)}`, // circle with a dot cross
  node: (x, y) =>
    `M${n(x - 6)},${n(y)}a6,6 0 1,0 12,0a6,6 0 1,0 -12,0M${n(x - 4)},${n(y - 4)}L${n(x + 4)},${n(y + 4)}M${n(x + 4)},${n(y - 4)}L${n(x - 4)},${n(y + 4)}`, // circle with X
  insertion: (x, y) => `M${n(x - 6)},${n(y - 6)}h8v4h4v8h-8v-4h-4Z`, // two offset squares
  perpendicular: (x, y) =>
    `M${n(x - 6)},${n(y + 6)}H${n(x + 6)}M${n(x - 6)},${n(y + 6)}V${n(y - 6)}M${n(x - 6)},${n(y)}H${n(x)}V${n(y + 6)}`, // right angle
  tangent: (x, y) =>
    `M${n(x - 5)},${n(y + 1)}a5,5 0 1,0 10,0a5,5 0 1,0 -10,0M${n(x - 7)},${n(y - 4)}H${n(x + 7)}`, // circle and a line on top
  nearest: (x, y) => `M${n(x - 5)},${n(y - 5)}H${n(x + 5)}L${n(x - 5)},${n(y + 5)}H${n(x + 5)}Z`, // hourglass
  apparent: (x, y) =>
    `M${n(x - 5)},${n(y - 5)}h10v10h-10ZM${n(x - 5)},${n(y - 5)}L${n(x + 5)},${n(y + 5)}M${n(x + 5)},${n(y - 5)}L${n(x - 5)},${n(y + 5)}`, // square with X
  extension: (x, y) => `M${n(x - 6)},${n(y)}h1M${n(x - 1)},${n(y)}h2M${n(x + 5)},${n(y)}h1`, // dots
  parallel: (x, y) =>
    `M${n(x - 6)},${n(y + 4)}L${n(x)},${n(y - 4)}M${n(x)},${n(y + 4)}L${n(x + 6)},${n(y - 4)}`, // two slashes
  tracking: (x, y) =>
    `M${n(x - 3)},${n(y - 3)}L${n(x + 3)},${n(y + 3)}M${n(x + 3)},${n(y - 3)}L${n(x - 3)},${n(y + 3)}`, // small x
  polar: (x, y) =>
    `M${n(x - 3)},${n(y - 3)}L${n(x + 3)},${n(y + 3)}M${n(x + 3)},${n(y - 3)}L${n(x - 3)},${n(y + 3)}`,
  ortho: (x, y) =>
    `M${n(x - 3)},${n(y - 3)}L${n(x + 3)},${n(y + 3)}M${n(x + 3)},${n(y - 3)}L${n(x - 3)},${n(y + 3)}`,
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

/** Filled outlines (wide polylines, donuts), in the entity's colour, under its curves. */
const fillSvg = (
  camera: Camera,
  fills: readonly (readonly Vec2[])[],
  color: string,
  faded: boolean,
): string => {
  if (fills.length === 0) return "";
  const d = fills
    .map(
      (f) =>
        `M${f
          .map((p) => {
            const [x, y] = worldToScreen(camera, p);
            return `${n(x)},${n(y)}`;
          })
          .join("L")}Z`,
    )
    .join("");
  return `<path d="${d}" fill="${esc(color)}" stroke="none"${faded ? ' fill-opacity="0.5"' : ""}/>`;
};

/** The entities' markup: depends only on the entities and the camera (cached by SvgRenderer). */
export const entitiesSvg = (
  camera: Camera,
  entities: readonly SceneEntity[],
  palette: Palette = COLORS,
): string => {
  const box = screenBox(camera);
  return entities
    .map(
      (e) =>
        fillSvg(camera, e.fills, e.selected ? palette.selected : e.color, e.faded) +
        shapeSvg(
          pathData(toScreen(camera, e.primitives, box)),
          e.selected ? palette.selected : e.color,
          (e.dash ? ` stroke-dasharray="${e.dash}"` : "") +
            (e.faded ? ' stroke-opacity="0.5"' : ""),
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
  if (scene.snap) {
    // tracking lines dotted, across the screen box; the marker and its tooltip at the point
    for (const l of scene.snap.lines ?? []) {
      const [x1, y1] = worldToScreen(camera, l.a);
      const [x2, y2] = worldToScreen(camera, l.b);
      out.push(
        `<path d="M${n(x1)},${n(y1)}L${n(x2)},${n(y2)}" stroke="${esc(palette.ghost)}" stroke-width="1" stroke-dasharray="1 3" fill="none"/>`,
      );
    }
    out.push(marker(camera, scene.snap.kind, scene.snap.point, palette.ghost));
    const tip = scene.snap.tooltip;
    if (tip) {
      const [x, y] = worldToScreen(camera, scene.snap.point);
      out.push(
        `<text x="${n(x + 10)}" y="${n(y + 20)}" fill="${esc(palette.ghost)}" font-size="11" font-family="sans-serif">${esc(tip)}</text>`,
      );
    }
  }
  for (const a of scene.acquired) {
    const [x, y] = worldToScreen(camera, a);
    out.push(
      `<path d="M${n(x - 3)},${n(y)}H${n(x + 3)}M${n(x)},${n(y - 3)}V${n(y + 3)}" stroke="${esc(palette.ghost)}" stroke-width="1" fill="none"/>`,
    ); // acquired points: a small plus
  }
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
