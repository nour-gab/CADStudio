import type { Vec2 } from "./vec2";

/**
 * The curve kernel's building blocks (ADR 0004). Every entity breaks down into primitives, and
 * everything geometric that pairs two entities (intersection snaps, trim, extend, fillet) is
 * written once per PAIR OF PRIMITIVES instead of once per pair of entity types. Per-kind functions
 * are in curve.ts, pairs in intersect.ts, offset.ts and fillet.ts. This file holds only the type,
 * so they can all import it without a cycle.
 *
 * Arcs and elliptical arcs run from `start` through a SIGNED `sweep` (radians, positive
 * counter-clockwise, |sweep| ≤ 2π), so "which way round" is never ambiguous. An ellipse's `major`
 * is the vector from its centre to the end of the major axis; `ratio` (0, 1] is minor / major;
 * its angles are eccentric angles, as in DXF. A full ellipse has |sweep| = 2π.
 */
export type Primitive =
  | { readonly kind: "segment"; readonly a: Vec2; readonly b: Vec2 }
  | { readonly kind: "circle"; readonly c: Vec2; readonly r: number }
  | {
      readonly kind: "arc";
      readonly c: Vec2;
      readonly r: number;
      readonly start: number;
      readonly sweep: number;
    }
  | {
      readonly kind: "ellipse";
      readonly c: Vec2;
      readonly major: Vec2;
      readonly ratio: number;
      readonly start: number;
      readonly sweep: number;
    };

/**
 * Relative tolerance for tangency: two curves that miss each other by less than this fraction of
 * their size count as touching once. Relative, like every tolerance here (see TOL).
 */
export const TANGENT_TOL = 1e-9;
