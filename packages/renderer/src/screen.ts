import {
  type BBox,
  clipSegmentToBox,
  length,
  type Primitive,
  pointAt,
  type Vec2,
} from "@cadweb/geometry";
import { type Camera, worldToScreen } from "@cadweb/view";

/**
 * Screen-space geometry, shared by every renderer adapter (SVG now, WebGL in M2).
 *
 * Why clip at all? Browsers and GPUs rasterize in float32 (24-bit mantissa). A 50 m wall in mm seen
 * at 1000 px/mm has its far end at x = 2.5e7 px, where float32 steps are 2 px: the visible part
 * of the line jitters by up to 1 px while panning. Clipped to the screen (plus a margin), every
 * coordinate handed over is small, so float32 is exact to 1e-4 px whatever the drawing's scale.
 */

/** Pixels drawn beyond the screen edge, so line caps and wide strokes are never cut visibly. */
export const CLIP_MARGIN_PX = 8;
/** Largest radius drawn as a native circle; bigger ones become their visible arc (see below). */
export const MAX_NATIVE_RADIUS_PX = 4096;
/** How far a tessellated arc may stray from the true circle (its sagitta), in pixels. */
export const ARC_TOLERANCE_PX = 0.1;

/** What an adapter draws: polylines (open or closed) and small circles, in screen pixels. */
export type ScreenShape =
  | { readonly kind: "path"; readonly pts: readonly Vec2[]; readonly closed: boolean }
  | { readonly kind: "circle"; readonly c: Vec2; readonly r: number };

/** The screen rectangle grown by `margin` pixels: everything handed to a rasterizer lies inside. */
export const screenBox = (camera: Camera, margin = CLIP_MARGIN_PX): BBox => ({
  minX: -margin,
  minY: -margin,
  maxX: camera.width + margin,
  maxY: camera.height + margin,
});

/**
 * Collects clipped segments into as few polylines as possible: a segment whose start is exactly
 * (===) the previous end extends the current run. Unclipped neighbours always join, because both
 * ends come from the same worldToScreen call on the same world point.
 */
class Runs {
  readonly shapes: ScreenShape[] = [];
  #run: Vec2[] | null = null;

  add(a: Vec2, b: Vec2, box: BBox): void {
    const piece = clipSegmentToBox(a, b, box);
    if (!piece) {
      this.#run = null;
      return;
    }
    const [p, q] = piece;
    const last = this.#run?.at(-1);
    if (this.#run && last && last[0] === p[0] && last[1] === p[1]) this.#run.push(q);
    else {
      this.#run = [p, q];
      this.shapes.push({ kind: "path", pts: this.#run, closed: false });
    }
  }

  /** A run that ends where the first one starts is ONE closed shape (a rectangle, a polygon). */
  close(): void {
    const [first] = this.shapes;
    if (this.shapes.length !== 1 || first?.kind !== "path") return;
    const pts = first.pts;
    const [s, e] = [pts[0] as Vec2, pts.at(-1) as Vec2];
    if (pts.length > 3 && s[0] === e[0] && s[1] === e[1])
      this.shapes[0] = { kind: "path", pts: pts.slice(0, -1), closed: true };
  }

  break(): void {
    this.#run = null;
  }
}

/**
 * The visible part of a circle too big to hand over whole (centre at 1e12 px, say).
 * Points of the circle within distance D of the screen centre v satisfy |θ - φ| <= α, where φ is
 * the direction from the centre to v and, with d = |v - c| and r the radius,
 *   cos α = (r² + d² - D²) / (2 r d).
 * That form loses everything to cancellation when r and d are 1e12 and D is 1e3, so we use the
 * equivalent 1 - cos α = (D² - (d - r)²) / (2 r d), i.e. α = 2 asin(√((D² - (d - r)²) / (4 r d))).
 * The arc is then cut into chords whose sagitta is at most ARC_TOLERANCE_PX:
 *   sagitta = r (1 - cos(step / 2)) = 2 r sin²(step / 4)  ⇒  step = 4 asin(√(tol / (2 r))).
 * For huge circles the visible arc is nearly straight, so this is a handful of points.
 */
const visibleArc = (c: Vec2, r: number, box: BBox): Vec2[] => {
  const v: Vec2 = [(box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2];
  const D = Math.hypot(box.maxX - box.minX, box.maxY - box.minY) / 2;
  const dx = v[0] - c[0];
  const dy = v[1] - c[1];
  const d = Math.hypot(dx, dy);
  // The screen is entirely inside the circle, or the circle passes far from it: no outline visible.
  if (Math.abs(d - r) > D) return [];
  const phi = Math.atan2(dy, dx);
  const alpha =
    d === 0
      ? Math.PI
      : 2 * Math.asin(Math.min(1, Math.sqrt(Math.max(0, D * D - (d - r) ** 2) / (4 * r * d))));
  const step = 4 * Math.asin(Math.min(1, Math.sqrt(ARC_TOLERANCE_PX / (2 * r))));
  const n = Math.min(4096, Math.max(2, Math.ceil((2 * alpha) / step)));
  const pts: Vec2[] = [];
  for (let i = 0; i <= n; i++) {
    const t = phi - alpha + (2 * alpha * i) / n;
    pts.push([c[0] + r * Math.cos(t), c[1] + r * Math.sin(t)]);
  }
  return pts;
};

/** Neighbouring world points that are the same joint (exactly, or within rounding of a bulge arc). */
const sameJoint = (p: Vec2 | null, q: Vec2): boolean =>
  p !== null &&
  ((p[0] === q[0] && p[1] === q[1]) ||
    Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) <=
      1e-12 * Math.max(1, Math.abs(q[0]), Math.abs(q[1])));

/**
 * Chords for an arc or elliptical arc whose sagitta stays under ARC_TOLERANCE_PX (as visibleArc).
 * shortcut: at most 4096 chords, and the whole arc is tessellated, not only its visible part;
 * a huge zoomed-in arc gets coarse. Clip to the screen first when Step 29's renderer needs it.
 */
const arcChords = (camera: Camera, p: Extract<Primitive, { kind: "arc" | "ellipse" }>): number => {
  const r = (p.kind === "arc" ? p.r : length(p.major)) * camera.zoom;
  const step = 4 * Math.asin(Math.min(1, Math.sqrt(ARC_TOLERANCE_PX / (2 * Math.max(r, 1e-9)))));
  return Math.min(4096, Math.max(1, Math.ceil(Math.abs(p.sweep) / step)));
};

/** The part of the line a→b (t unbounded, or t ≥ 0 for a ray) inside the box (Liang–Barsky). */
const clipInfinite = (a: Vec2, b: Vec2, ray: boolean, box: BBox): [Vec2, Vec2] | null => {
  const d: Vec2 = [b[0] - a[0], b[1] - a[1]];
  let lo = ray ? 0 : -Infinity;
  let hi = Infinity;
  for (const [o, v, min, max] of [
    [a[0], d[0], box.minX, box.maxX],
    [a[1], d[1], box.minY, box.maxY],
  ] as const) {
    if (v === 0) {
      if (o < min || o > max) return null;
      continue;
    }
    const [t0, t1] = [(min - o) / v, (max - o) / v];
    lo = Math.max(lo, Math.min(t0, t1));
    hi = Math.min(hi, Math.max(t0, t1));
  }
  if (!(lo <= hi) || !Number.isFinite(lo) || !Number.isFinite(hi)) return null;
  return [
    [a[0] + lo * d[0], a[1] + lo * d[1]],
    [a[0] + hi * d[0], a[1] + hi * d[1]],
  ];
};

/**
 * An entity's primitives (world units) as shapes in screen pixels, clipped to `box`. Primitives that
 * follow each other end to start (a polyline's segments) become one path; a closed outline that is
 * fully visible stays one closed path.
 */
export const toScreen = (
  camera: Camera,
  primitives: readonly Primitive[],
  box: BBox = screenBox(camera),
): ScreenShape[] => {
  const runs = new Runs();
  let prevWorldEnd: Vec2 | null = null;
  let prevScreenEnd: Vec2 | null = null;
  for (const p of primitives) {
    switch (p.kind) {
      case "segment": {
        // Neighbouring segments share their joint: map it once, so the run joins with ===.
        const a =
          prevScreenEnd && sameJoint(prevWorldEnd, p.a)
            ? prevScreenEnd
            : worldToScreen(camera, p.a);
        const b = worldToScreen(camera, p.b);
        runs.add(a, b, box);
        prevWorldEnd = p.b;
        prevScreenEnd = b;
        break;
      }
      case "infinite": {
        runs.break();
        prevWorldEnd = null;
        const piece = clipInfinite(
          worldToScreen(camera, p.a),
          worldToScreen(camera, p.b),
          p.ray,
          box,
        );
        if (piece) runs.add(piece[0], piece[1], box);
        runs.break();
        break;
      }
      case "circle": {
        runs.break();
        prevWorldEnd = null;
        const c = worldToScreen(camera, p.c);
        const r = p.r * camera.zoom;
        if (r <= MAX_NATIVE_RADIUS_PX) {
          // Culling already decided it is near the screen; drop it only if it can't touch the box.
          if (
            c[0] + r >= box.minX &&
            c[0] - r <= box.maxX &&
            c[1] + r >= box.minY &&
            c[1] - r <= box.maxY
          )
            runs.shapes.push({ kind: "circle", c, r });
        } else {
          const arc = visibleArc(c, r, box);
          for (let i = 1; i < arc.length; i++) runs.add(arc[i - 1] as Vec2, arc[i] as Vec2, box);
          runs.break();
        }
        break;
      }
      case "arc":
      case "ellipse": {
        // a bulge polyline's arcs and segments stay one path: joints are shared screen points
        const n = arcChords(camera, p);
        const start = pointAt(p, 0);
        let prev: Vec2 =
          prevScreenEnd && sameJoint(prevWorldEnd, start)
            ? prevScreenEnd
            : worldToScreen(camera, start);
        for (let i = 1; i <= n; i++) {
          const next = worldToScreen(camera, pointAt(p, i / n));
          runs.add(prev, next, box);
          prev = next;
        }
        prevWorldEnd = pointAt(p, 1);
        prevScreenEnd = prev;
        break;
      }
    }
  }
  runs.close();
  return runs.shapes;
};
