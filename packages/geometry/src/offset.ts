import { curveLength, pointAt, sizeOf, TAU, tangentAt, withEnd, withStart } from "./curve";
import { intersect } from "./intersect";
import type { Primitive } from "./primitive";
import { TOL } from "./tolerance";
import { add, cross, distance, dot, length, lerp, scale, sub, type Vec2 } from "./vec2";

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

/** OFFSETGAPTYPE: an outside corner's gap is closed by extending (0), an arc (1) or a chamfer (2). */
export type GapType = 0 | 1 | 2;

/**
 * Join two neighbouring offset curves: extend or trim both to where they meet; if their
 * extensions never meet, bridge the gap with a segment. Where two straight pieces need extending
 * (an outside corner), gap type 1 fills it with an arc of radius |d| round the original vertex,
 * 2 with a line |d| from it (the reference's OFFSETGAPTYPE).
 */
const join = (A: Piece, B: Piece, out: Piece[], tol: number, d: number, gap: GapType): Piece => {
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
  const ta = tangentAt(A.cur, 1);
  const outside = best !== null && dot(sub(best, e), ta) > tol;
  if (best && outside && gap !== 0 && A.cur.kind === "segment" && B.cur.kind === "segment") {
    const tb = tangentAt(B.cur, 0);
    const ua = scale(ta, 1 / length(ta));
    const ub = scale(tb, 1 / length(tb));
    if (gap === 1) {
      const v = sub(e, scale([-ua[1], ua[0]], d)); // the original vertex
      const u = sub(e, v);
      const w = sub(s, v);
      const sweep = Math.atan2(cross(u, w), dot(u, w));
      out.push(A, {
        cur: { kind: "arc", c: v, r: Math.abs(d), start: Math.atan2(u[1], u[0]), sweep },
        dir: [Math.sign(sweep), Math.abs(sweep)],
        filler: true,
      });
      return B;
    }
    // the chamfer touches the arc at its middle: |d|·tan(α/4) past each end, α the turn
    const k = Math.abs(d) * Math.tan(Math.acos(Math.max(-1, Math.min(1, dot(ua, ub)))) / 4);
    const q = add(e, scale(ua, k));
    const r = sub(s, scale(ub, k));
    out.push(
      { ...A, cur: withEnd(A.cur, q) },
      { cur: { kind: "segment", a: q, b: r }, dir: sub(r, q), filler: true },
    );
    return { ...B, cur: withStart(B.cur, r) };
  }
  if (best) {
    out.push({ ...A, cur: withEnd(A.cur, best) });
    return { ...B, cur: withStart(B.cur, best) };
  }
  out.push(A, { cur: { kind: "segment", a: e, b: s }, dir: sub(s, e), filler: true });
  return B;
};

const joinAll = (list: Piece[], closed: boolean, tol: number, d: number, gap: GapType): Piece[] => {
  if (list.length === 0) return [];
  const out: Piece[] = [];
  let cur = list[0] as Piece;
  for (let i = 1; i < list.length; i++) cur = join(cur, list[i] as Piece, out, tol, d, gap);
  out.push(cur);
  if (closed && out.length > 1) {
    const first = out[0] as Piece;
    const tail: Piece[] = [];
    const last = out.pop() as Piece;
    out[0] = join(last, first, tail, tol, d, gap);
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
  gap: GapType = 0,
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
    const joined = joinAll(list, closed, tol, d, gap);
    const bad = joined.findIndex(reversed);
    if (bad < 0) return joined.map((p) => p.cur).filter((p) => curveLength(p) > tol);
    const dropped = joined[bad] as Piece;
    list = list.filter((p) => p.dir !== dropped.dir);
  }
  return joinAll(list, closed, tol, d, gap).map((p) => p.cur);
};
