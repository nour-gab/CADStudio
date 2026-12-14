import { curveLength, pointAt, sizeOf, TAU, tangentAt, withEnd, withStart } from "./curve";
import { intersect } from "./intersect";
import type { Primitive } from "./primitive";
import { TOL } from "./tolerance";
import { add, distance, dot, length, lerp, sub, type Vec2 } from "./vec2";

/**
 * The curve at distance `d` from `p`, to the LEFT of its direction of travel for d > 0 (right for
 * d < 0): for a counter-clockwise circle or arc, left is inward. Empty when it collapses (an arc
 * offset inward by its radius or more), as the reference refuses that offset.
 */
const normalOf = (p: { a: Vec2; b: Vec2 }, d: number): Vec2 => {
  const v = sub(p.b, p.a);
  const l = length(v);
  return [(-v[1] / l) * d, (v[0] / l) * d];
};

export const offset = (p: Primitive, d: number): Primitive[] => {
  switch (p.kind) {
    case "segment": {
      const v = sub(p.b, p.a);
      const l = length(v);
      if (l === 0) return [];
      const n: Vec2 = [(-v[1] / l) * d, (v[0] / l) * d];
      return [{ kind: "segment", a: add(p.a, n), b: add(p.b, n) }];
    }
    case "infinite":
      return [{ ...p, a: add(p.a, normalOf(p, d)), b: add(p.b, normalOf(p, d)) }];
    case "circle":
      return p.r - d > 0 ? [{ ...p, r: p.r - d }] : [];
    case "arc": {
      const r = p.sweep > 0 ? p.r - d : p.r + d;
      return r > 0 ? [{ ...p, r }] : [];
    }
    case "ellipse": {
      // shortcut: the offset of an ellipse is not an ellipse; a chain of chords stands in (error
      // ≤ |major|·(Δθ)²/8 ≈ 1e-4 of the size at 256 per turn) until splines arrive (the reference
      // makes a spline)
      const n = Math.max(8, Math.ceil((256 * Math.abs(p.sweep)) / TAU));
      const pts = Array.from({ length: n + 1 }, (_, i) => {
        const t = i / n;
        const v = tangentAt(p, t);
        const l = length(v);
        return add(pointAt(p, t), [(-v[1] / l) * d, (v[0] / l) * d]);
      });
      return pts.slice(1).map((b, i) => ({ kind: "segment" as const, a: pts[i] as Vec2, b }));
    }
  }
};

type Piece = { cur: Primitive; dir: Vec2; filler: boolean };

/** Does the piece still run the way its offset did (a concave corner can eat it whole)? */
const reversed = (p: Piece): boolean => {
  if (p.filler) return false;
  if (p.cur.kind === "segment") return dot(sub(p.cur.b, p.cur.a), p.dir) <= 0;
  if (p.cur.kind === "arc" || p.cur.kind === "ellipse")
    // dir = [direction, original |sweep|]: an eaten arc flips or wraps nearly a full turn
    return Math.sign(p.cur.sweep) !== p.dir[0] || Math.abs(p.cur.sweep) > p.dir[1] + Math.PI;
  return false;
};

/**
 * Join two neighbouring offset curves, as the reference's OFFSET does by default (OFFSETGAPTYPE
 * 0): extend or trim both to where they meet; if their extensions never meet, bridge the gap with a
 * segment.
 */
const join = (A: Piece, B: Piece, out: Piece[], tol: number): Piece => {
  const e = pointAt(A.cur, 1);
  const s = pointAt(B.cur, 0);
  if (distance(e, s) <= tol) {
    out.push(A);
    return B;
  }
  const mid = lerp(e, s, 0.5);
  const hits = intersect(A.cur, B.cur, { extendA: true, extendB: true }).filter(
    (h) => h.kind !== "overlap",
  );
  let best: Vec2 | null = null;
  for (const h of hits) if (!best || distance(h.p, mid) < distance(best, mid)) best = h.p;
  if (best) {
    out.push({ ...A, cur: withEnd(A.cur, best) });
    return { ...B, cur: withStart(B.cur, best) };
  }
  out.push(A, { cur: { kind: "segment", a: e, b: s }, dir: sub(s, e), filler: true });
  return B;
};

const joinAll = (list: Piece[], closed: boolean, tol: number): Piece[] => {
  if (list.length === 0) return [];
  const out: Piece[] = [];
  let cur = list[0] as Piece;
  for (let i = 1; i < list.length; i++) cur = join(cur, list[i] as Piece, out, tol);
  out.push(cur);
  if (closed && out.length > 1) {
    const first = out[0] as Piece;
    const tail: Piece[] = [];
    const last = out.pop() as Piece;
    out[0] = join(last, first, tail, tol);
    out.push(...tail);
  }
  return out;
};

/**
 * The offset of a chain of primitives (a polyline: segments and bulge arcs, end to start), with
 * joins. A piece that a concave corner eats (it ends up running backwards) is dropped and its
 * neighbours joined again.
 * shortcut: loops that cross non-neighbouring pieces (a deep U offset past its width) are not
 * removed; the reference removes them. Add a sweep over all pairs when OFFSET's parity sessions
 * show such shapes (Step 26).
 */
export const offsetChain = (
  chain: readonly Primitive[],
  d: number,
  closed = false,
): Primitive[] => {
  const tol = TOL.point * Math.max(...chain.map(sizeOf), Math.abs(d));
  let list: Piece[] = [];
  for (const p of chain)
    for (const q of offset(p, d)) {
      const dir: Vec2 =
        q.kind === "segment" || q.kind === "infinite"
          ? sub(q.b, q.a)
          : q.kind === "circle"
            ? [1, TAU]
            : [Math.sign(q.sweep), Math.abs(q.sweep)];
      list.push({ cur: q, dir, filler: false });
    }
  for (let guard = 0; guard <= chain.length; guard++) {
    const joined = joinAll(list, closed, tol);
    const bad = joined.findIndex(reversed);
    if (bad < 0) return joined.map((p) => p.cur).filter((p) => curveLength(p) > tol);
    const dropped = joined[bad] as Piece;
    list = list.filter((p) => p.dir !== dropped.dir);
  }
  return joinAll(list, closed, tol).map((p) => p.cur);
};
