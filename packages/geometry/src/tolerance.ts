import { PARALLEL_TOL, PARAM_TOL } from "./segment";
import type { Vec2 } from "./vec2";

/**
 * Every tolerance of the kernel in one place (ADR 0004). All are RELATIVE: multiplied by the size
 * of what is compared, so a 0.01 mm hole and a 50 km road behave the same.
 */
export const TOL = {
  /** Slack on a curve parameter t in [0, 1]. */
  param: PARAM_TOL,
  /** Two curves closer than this (times their size) touch. */
  tangent: 1e-9,
  /** Sine of the angle under which two directions are parallel. */
  parallel: PARALLEL_TOL,
  /** A point is on a curve when this close (times the curve's size). */
  point: 1e-9,
} as const;

// Shewchuk's error bound for the floating-point orient2d: (3 + 16 eps) eps.
const CCW_BOUND = 3.3306690738754716e-16;
const view = new DataView(new ArrayBuffer(8));

/** A finite double times 2^1074, exactly, as a BigInt (every double is an integer at that scale). */
const exact = (x: number): bigint => {
  view.setFloat64(0, x);
  const hi = view.getUint32(0);
  const lo = view.getUint32(4);
  const exp = (hi >>> 20) & 0x7ff;
  let m = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  if (exp !== 0) m = (m | (1n << 52n)) << BigInt(exp - 1);
  return hi >>> 31 ? -m : m;
};

/**
 * Which side of the line a→b the point c is on: > 0 left, < 0 right, 0 exactly on it. The sign is
 * exact (floating point when it is safe, BigInt otherwise), because offset sides, fillet corners
 * and trimming decide topology by it. The magnitude is only an estimate.
 */
export const orient2d = (a: Vec2, b: Vec2, c: Vec2): number => {
  const l = (a[0] - c[0]) * (b[1] - c[1]);
  const r = (a[1] - c[1]) * (b[0] - c[0]);
  const det = l - r;
  if (Math.abs(det) > CCW_BOUND * (Math.abs(l) + Math.abs(r))) return det;
  const [ax, ay, bx, by, cx, cy] = [a[0], a[1], b[0], b[1], c[0], c[1]].map(exact) as [
    bigint,
    bigint,
    bigint,
    bigint,
    bigint,
    bigint,
  ];
  const e = (ax - cx) * (by - cy) - (ay - cy) * (bx - cx);
  return e > 0n ? Number.MIN_VALUE : e < 0n ? -Number.MIN_VALUE : 0;
};
