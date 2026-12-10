import { distance } from "@cadweb/geometry";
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

export const ALL_SNAP_KINDS: readonly SnapKind[] = [
  "endpoint",
  "intersection",
  "midpoint",
  "center",
  "quadrant",
  "grid",
];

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
          distance: distance(c.point, ctx.cursor),
          priority: provider.priority,
        };
        if (provider.fallback) fallbacks.push(ranked);
        // Enforced here too: a buggy provider can't snap the cursor to something far away.
        else if (ranked.distance <= ctx.tolerance) objects.push(ranked);
      }
    }
    return chooseSnap(objects, ctx.tolerance) ?? chooseSnap(fallbacks, ctx.tolerance);
  }
}
