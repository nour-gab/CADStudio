import type { Vec2 } from "@cadweb/geometry";
import { directionDeg } from "../typed-input";
import type { Snapper } from "./snapper";
import type { SnapContext, SnapKind, SnapResult } from "./types";

/** A dotted line the overlay draws: a polar or tracking path, or the ortho direction. */
export type TrackLine = { readonly a: Vec2; readonly b: Vec2 };
/** The final point of one cursor position, and what produced it. */
export type Draft = SnapResult & {
  readonly lines: readonly TrackLine[];
  /** The exact unit direction of a polar, tracking or ortho result (direct distance entry). */
  readonly dir?: Vec2;
};

export type DraftSettings = {
  /** ORTHOMODE (Shift held flips it): only horizontal or vertical from the base point. */
  readonly ortho: boolean;
  /** Polar tracking angles in degrees (POLARANG multiples and POLARADDANG), or null when off. */
  readonly polar: readonly number[] | null;
  /** Object snap tracking (AUTOSNAP 16): lines from the acquired points along these angles. */
  readonly tracking: readonly number[] | null;
  /** Polar snap (SNAPTYPE 1 with SNAPMODE): lengths along a polar line round to this. 0: off. */
  readonly polarSnap: number;
};

/** The angles 0, inc, 2·inc… below 360, plus the additional ones, each once, in order. */
export const polarAngles = (inc: number, additional: readonly number[] = []): number[] => {
  const out = new Set<number>();
  if (inc > 0) for (let k = 0; k * inc < 360 - 1e-9; k++) out.add(k * inc);
  for (const a of additional) if (Number.isFinite(a)) out.add(((a % 360) + 360) % 360);
  return [...out].sort((a, b) => a - b);
};

type Ray = { readonly o: Vec2; readonly u: Vec2; readonly kind: "polar" | "tracking" };
type Hit = {
  readonly point: Vec2;
  readonly d: number;
  readonly lines: TrackLine[];
  kind: SnapKind;
  readonly u?: Vec2;
};

const hypot = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Where the cursor projects onto a ray (forward only), if within tolerance. */
const onRay = (r: Ray, c: Vec2, tol: number, round: number): Hit | null => {
  let t = (c[0] - r.o[0]) * r.u[0] + (c[1] - r.o[1]) * r.u[1];
  if (t <= 0) return null;
  const foot: Vec2 = [r.o[0] + t * r.u[0], r.o[1] + t * r.u[1]];
  const d = hypot(foot, c);
  if (d > tol) return null;
  if (round > 0 && r.kind === "polar") t = Math.max(round, Math.round(t / round) * round);
  const point: Vec2 = [r.o[0] + t * r.u[0], r.o[1] + t * r.u[1]];
  return { point, d, lines: [{ a: r.o, b: point }], kind: r.kind, u: r.u };
};

/** Where two rays from different points cross (both forward), if within tolerance. */
const crossing = (r: Ray, s: Ray, c: Vec2, tol: number): Hit | null => {
  const den = r.u[0] * s.u[1] - r.u[1] * s.u[0];
  if (Math.abs(den) < 1e-12) return null;
  const w: Vec2 = [s.o[0] - r.o[0], s.o[1] - r.o[1]];
  const t = (w[0] * s.u[1] - w[1] * s.u[0]) / den;
  const v = (w[0] * r.u[1] - w[1] * r.u[0]) / den;
  if (t <= 0 || v <= 0) return null;
  // Axis-aligned rays give exact coordinates: an x from one origin, a y from the other.
  const point: Vec2 =
    r.u[1] === 0 && s.u[0] === 0
      ? [s.o[0], r.o[1]]
      : r.u[0] === 0 && s.u[1] === 0
        ? [r.o[0], s.o[1]]
        : [r.o[0] + t * r.u[0], r.o[1] + t * r.u[1]];
  const d = hypot(point, c);
  return d <= tol
    ? {
        point,
        d,
        lines: [
          { a: r.o, b: point },
          { a: s.o, b: point },
        ],
        kind: "tracking",
      }
    : null;
};

const better = (a: Hit, b: Hit) => a.d - b.d || a.point[0] - b.point[0] || a.point[1] - b.point[1];

/**
 * The drafting pipeline (Step 24), one function for every point request. Precedence, as in the
 * reference:
 *  1. an object snap in the aperture wins outright (ortho and polar do not move it);
 *  2. where two tracking lines cross, then a polar or tracking line (the cursor projected on it);
 *  3. ortho: horizontal or vertical from the base point (after the grid snap, if on);
 *  4. the grid snap, only when nothing above applied.
 * Returns null for the free cursor. Pure and deterministic.
 */
export const draft = (snapper: Snapper, ctx: SnapContext, s: DraftSettings): Draft | null => {
  const object = snapper.snap({ ...ctx, gridSize: 0 });
  if (object) return { ...object, lines: [] };
  const c = ctx.cursor;
  const tol = ctx.tolerance;
  const from = ctx.from;
  const rays: Ray[] = [];
  if (from && s.polar && !s.ortho)
    for (const a of s.polar) rays.push({ o: from, u: directionDeg(a), kind: "polar" });
  if (s.tracking)
    for (const acq of ctx.acquired ?? [])
      for (const a of s.tracking) rays.push({ o: acq.point, u: directionDeg(a), kind: "tracking" });
  let best: Hit | null = null;
  for (let i = 0; i < rays.length; i++)
    for (let j = i + 1; j < rays.length; j++) {
      const r = rays[i] as Ray;
      const q = rays[j] as Ray;
      if (r.o[0] === q.o[0] && r.o[1] === q.o[1]) continue;
      const h = crossing(r, q, c, tol);
      if (h && (!best || better(h, best) < 0)) best = h;
    }
  if (!best)
    for (const r of rays) {
      const h = onRay(r, c, tol, s.polarSnap);
      if (h && (!best || better(h, best) < 0)) best = h;
    }
  if (best)
    return {
      point: best.point,
      kind: best.kind,
      refs: [],
      distance: best.d,
      lines: best.lines,
      ...(best.u && { dir: best.u }),
    };
  const g = ctx.gridSize > 0;
  const grid: Vec2 = g
    ? [
        Math.round(c[0] / ctx.gridSize) * ctx.gridSize,
        Math.round(c[1] / ctx.gridSize) * ctx.gridSize,
      ]
    : c;
  if (s.ortho && from) {
    const across = Math.abs(c[0] - from[0]) >= Math.abs(c[1] - from[1]);
    const p: Vec2 = across ? [grid[0], from[1]] : [from[0], grid[1]];
    const dir: Vec2 = across ? [p[0] >= from[0] ? 1 : -1, 0] : [0, p[1] >= from[1] ? 1 : -1];
    return {
      point: p,
      kind: "ortho",
      refs: [],
      distance: hypot(p, c),
      lines: [{ a: from, b: p }],
      dir,
    };
  }
  return g ? { point: grid, kind: "grid", refs: [], distance: hypot(grid, c), lines: [] } : null;
};
