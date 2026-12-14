import { distance, type Vec2 } from "@cadweb/geometry";
import { defaultProviders } from "./providers";
import type { SnapContext, SnapKind, SnapProvider, SnapResult } from "./types";

/** Candidates closer than this fraction of the tolerance count as "equally near" (coincident points). */
export const SNAP_TIE = 1e-6;

type Ranked = SnapResult & { readonly priority: number };

/**
 * Picks the snap, in this order:
 *  1. object snaps within tolerance, NEAREST first (a midpoint under the cursor beats an endpoint
 *     5 px away: with a strict kind priority, short segments' midpoints could never be snapped);
 *  2. among equally near ones (the same point found twice: a corner that is also a crossing) the
 *     kind priority decides, then lowest x, then lowest y, so the answer never depends on order;
 *  3. only if no object snap is in range, a fallback (the grid).
 */
export const chooseSnap = (candidates: readonly Ranked[], tolerance: number): SnapResult | null => {
  if (candidates.length === 0) return null;
  const nearest = Math.min(...candidates.map((c) => c.distance));
  const tied = candidates.filter((c) => c.distance <= nearest + tolerance * SNAP_TIE);
  tied.sort(
    (a, b) =>
      a.priority - b.priority ||
      a.distance - b.distance ||
      a.point[0] - b.point[0] ||
      a.point[1] - b.point[1],
  );
  const { priority: _, ...best } = tied[0] as Ranked;
  return best;
};

/** The kinds a Snapper runs by default (the original five and the grid; OSMODE picks the rest). */
export const ALL_SNAP_KINDS: readonly SnapKind[] = [
  "endpoint",
  "intersection",
  "midpoint",
  "center",
  "quadrant",
  "grid",
];

/**
 * A typed point after a one-off snap (`END 4.9,0`) takes the nearest snap of that kind, however
 * far: an agent types coordinates, it cannot hover. Finite so the snapper's tie window still works.
 */
export const TYPED_REACH = 1e15;

/** The typed-override snap both hosts use (the editor with its index, the CLI with a scan). */
export const snapTyped = (
  ctx: Omit<SnapContext, "cursor" | "tolerance" | "gridSize">,
  p: Vec2,
  kind: SnapKind,
): { point: Vec2; refs: readonly string[]; deferred?: boolean } | null => {
  const hit = new Snapper([kind]).snap({ ...ctx, cursor: p, tolerance: TYPED_REACH, gridSize: 0 });
  return hit && { point: hit.point, refs: hit.refs, ...(hit.deferred && { deferred: true }) };
};

export class Snapper {
  readonly enabled: Set<SnapKind>;
  readonly #providers: readonly SnapProvider[];

  constructor(
    enabled: Iterable<SnapKind> = ALL_SNAP_KINDS,
    providers: readonly SnapProvider[] = defaultProviders,
  ) {
    this.enabled = new Set(enabled);
    this.#providers = providers;
  }

  toggle(kind: SnapKind, on = !this.enabled.has(kind)): void {
    if (on) this.enabled.add(kind);
    else this.enabled.delete(kind);
  }

  snap(input: SnapContext): SnapResult | null {
    const ctx: SnapContext = { ...input, scratch: { points: new Map() } };
    const objects: Ranked[] = [];
    const fallbacks: Ranked[] = [];
    for (const provider of this.#providers) {
      if (!this.enabled.has(provider.kind)) continue;
      for (const c of provider.candidates(ctx)) {
        const ranked = {
          ...c,
          distance: c.rank ?? distance(c.point, ctx.cursor),
          priority: provider.priority,
        };
        if (provider.fallback) fallbacks.push(ranked);
        // Enforced here too: a buggy provider can't snap the cursor to something far away.
        else if (ranked.distance <= ctx.tolerance) objects.push(ranked);
      }
    }
    return chooseSnap(objects, ctx.tolerance) ?? chooseSnap(fallbacks, ctx.tolerance);
  }

  /**
   * Every object snap in range, the chosen one first, then by distance: what Tab cycles through.
   * Same point and kind only once. The grid is not listed.
   */
  snapAll(input: SnapContext): SnapResult[] {
    const ctx: SnapContext = { ...input, scratch: { points: new Map() } };
    const objects: Ranked[] = [];
    for (const provider of this.#providers) {
      if (!this.enabled.has(provider.kind) || provider.fallback) continue;
      for (const c of provider.candidates(ctx)) {
        const d = c.rank ?? distance(c.point, ctx.cursor);
        if (d <= ctx.tolerance) objects.push({ ...c, distance: d, priority: provider.priority });
      }
    }
    const best = chooseSnap(objects, ctx.tolerance);
    if (!best) return [];
    const key = (r: SnapResult) => `${r.kind}:${r.point[0]},${r.point[1]}`;
    const seen = new Set([key(best)]);
    const rest = objects
      .sort((a, b) => a.distance - b.distance || a.priority - b.priority)
      .filter((r) => !seen.has(key(r)) && seen.add(key(r)))
      .map(({ priority: _, ...r }) => r);
    return [best, ...rest];
  }
}
