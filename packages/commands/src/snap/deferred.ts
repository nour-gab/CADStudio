import type { Drawing, EntityRegistry } from "@cadweb/doc-model";
import { distanceToPrimitive, type Primitive, type Vec2 } from "@cadweb/geometry";
import { perpendicularPoints, tangentPoints } from "./providers";
import type { SnapKind } from "./types";

/**
 * One-off object snap overrides typed at a point prompt (`END`, `_tan`…): at least the first three
 * letters of the reference's names (GCEnter four). `NONe` turns object snaps off for one point.
 */
const OVERRIDES: readonly [string, SnapKind | "none", number][] = [
  ["ENDPOINT", "endpoint", 3],
  ["MIDPOINT", "midpoint", 3],
  ["CENTER", "center", 3],
  ["GCENTER", "gcenter", 3],
  ["NODE", "node", 3],
  ["QUADRANT", "quadrant", 3],
  ["INTERSECTION", "intersection", 3],
  ["INSERTION", "insertion", 3],
  ["PERPENDICULAR", "perpendicular", 3],
  ["TANGENT", "tangent", 3],
  ["NEAREST", "nearest", 3],
  ["APPARENT", "apparent", 3],
  ["APPINT", "apparent", 4],
  ["EXTENSION", "extension", 3],
  ["PARALLEL", "parallel", 3],
  ["NONE", "none", 3],
];
export const parseOverride = (raw: string): SnapKind | "none" | null => {
  const t = raw.trim().replace(/^_+/, "").toUpperCase();
  const hit = OVERRIDES.find(([name, , min]) => t.length >= min && name.startsWith(t));
  return hit ? hit[1] : null;
};

/** The point modifiers typed at a point prompt: FROM, M2P (or MTP), TK. */
export const parseModifier = (raw: string): "from" | "m2p" | "tk" | null => {
  const t = raw.trim().replace(/^_+/, "").toUpperCase();
  if (t === "FROM" || t === "FRO") return "from";
  if (t === "M2P" || t === "MTP") return "m2p";
  if (t === "TK" || t === "TRACK" || t === "TRACKING") return "tk";
  return null;
};

/** The ref entity's primitive nearest the pick. */
const primitiveAt = (
  doc: Drawing,
  registry: EntityRegistry,
  id: string,
  pick: Vec2,
): Primitive | null => {
  const e = doc.entities.get(id);
  if (!e) return null;
  let best: Primitive | null = null;
  let bd = Number.POSITIVE_INFINITY;
  for (const p of registry.primitives(e)) {
    const d = distanceToPrimitive(pick, p);
    if (d < bd) {
      bd = d;
      best = p;
    }
  }
  return best;
};

const nearestTo = (pts: readonly Vec2[], q: Vec2): Vec2 | null => {
  let best: Vec2 | null = null;
  let bd = Number.POSITIVE_INFINITY;
  for (const p of pts) {
    const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (d < bd) {
      bd = d;
      best = p;
    }
  }
  return best;
};

/**
 * The four lines touching two circles (two outer, two crossing): each as its tangent points
 * [on the first, on the second]. Concentric or nested circles have fewer.
 */
export const commonTangents = (c1: Vec2, r1: number, c2: Vec2, r2: number): [Vec2, Vec2][] => {
  const c: Vec2 = [c2[0] - c1[0], c2[1] - c1[1]];
  const z = c[0] * c[0] + c[1] * c[1];
  if (z === 0) return [];
  const out: [Vec2, Vec2][] = [];
  for (const i of [1, -1])
    for (const j of [1, -1]) {
      const ra = r1 * i;
      const r = r2 * j - ra;
      const d2 = z - r * r;
      if (d2 < -1e-12 * z) continue;
      const d = Math.sqrt(Math.max(0, d2));
      // the line n·x + ra = 0 (circle 1 at the origin), n a unit normal
      const n: Vec2 = [(c[0] * r + c[1] * d) / z, (c[1] * r - c[0] * d) / z];
      const p1: Vec2 = [c1[0] - ra * n[0], c1[1] - ra * n[1]];
      const k = n[0] * c[0] + n[1] * c[1] + ra;
      const p2: Vec2 = [c2[0] - k * n[0], c2[1] - k * n[1]];
      out.push([p1, p2]);
    }
  return out;
};

export type Deferred = {
  readonly kind: "tangent" | "perpendicular";
  readonly ref: string;
  readonly pick: Vec2;
};

/**
 * Resolve a deferred first point once the second is known: tangent from a point, perpendicular
 * from a point, or the line tangent to two circles (both deferred). Returns [first, second], or
 * null when there is no such line (the picks stay as they were).
 */
export const resolveDeferred = (
  doc: Drawing,
  registry: EntityRegistry,
  first: Deferred,
  second: { point: Vec2; deferred?: Deferred },
): [Vec2, Vec2] | null => {
  const a = primitiveAt(doc, registry, first.ref, first.pick);
  if (!a) return null;
  const s = second.deferred;
  if (s && s.kind === "tangent" && first.kind === "tangent") {
    const b = primitiveAt(doc, registry, s.ref, s.pick);
    if (
      !b ||
      (a.kind !== "circle" && a.kind !== "arc") ||
      (b.kind !== "circle" && b.kind !== "arc")
    )
      return null;
    let best: [Vec2, Vec2] | null = null;
    let bd = Number.POSITIVE_INFINITY;
    for (const [p, q] of commonTangents(a.c, a.r, b.c, b.r)) {
      // shortcut: tangent points are not checked against an arc's sweep
      const d =
        Math.hypot(p[0] - first.pick[0], p[1] - first.pick[1]) +
        Math.hypot(q[0] - s.pick[0], q[1] - s.pick[1]);
      if (d < bd) {
        bd = d;
        best = [p, q];
      }
    }
    return best;
  }
  const q = second.point; // shortcut: a deferred second point with a non-tangent first is taken as picked
  const firsts = first.kind === "tangent" ? tangentPoints(a, q) : perpendicularPoints(a, q);
  const p = nearestTo(firsts, first.pick);
  return p ? [p, q] : null;
};
