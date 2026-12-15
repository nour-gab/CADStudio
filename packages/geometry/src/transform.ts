import { anchoredTranslation, mirror, rotate, sub, type Vec2 } from "./vec2";

/**
 * A plane transformation as the entity registry needs it (registry v2): `point` maps a point, and
 * `linear` is its 2x2 linear part [a, b, c, d] (x' = a·x + c·y, y' = b·x + d·y) that radii, angles,
 * axes and bulges follow. `point` is a function, not the matrix, so a MOVE still lands its base
 * point EXACTLY on the target (anchoredTranslation, ADR 0012).
 */
export type Transform = {
  readonly point: (p: Vec2) => Vec2;
  readonly linear: readonly [number, number, number, number];
};

export const applyLinear = (t: Transform, v: Vec2): Vec2 => [
  t.linear[0] * v[0] + t.linear[2] * v[1],
  t.linear[1] * v[0] + t.linear[3] * v[1],
];
export const linearDet = (t: Transform): number =>
  t.linear[0] * t.linear[3] - t.linear[1] * t.linear[2];

/** Is the linear part a rotation, reflection or uniform scale (circles stay circles)? */
export const isConformal = (t: Transform): boolean => {
  const [a, b, c, d] = t.linear;
  const tol = 1e-12 * Math.max(Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(d), 1e-300);
  return (
    (Math.abs(a - d) <= tol && Math.abs(b + c) <= tol) ||
    (Math.abs(a + d) <= tol && Math.abs(b - c) <= tol)
  );
};

export const translation = (from: Vec2, to: Vec2): Transform => ({
  point: anchoredTranslation(from, to),
  linear: [1, 0, 0, 1],
});

export const rotation = (angle: number, about: Vec2 = [0, 0]): Transform => {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  return { point: (p) => rotate(p, angle, about), linear: [c, s, -s, c] };
};

export const reflection = (a: Vec2, b: Vec2): Transform => {
  const d = sub(b, a);
  // reflection across a line with unit direction u: 2·u·uᵀ - I (hypot: no overflow or underflow)
  const l = Math.hypot(d[0], d[1]);
  const u = [d[0] / l, d[1] / l] as const;
  const [xx, xy, yy] = [u[0] * u[0], u[0] * u[1], u[1] * u[1]];
  return { point: (p) => mirror(p, a, b), linear: [2 * xx - 1, 2 * xy, 2 * xy, 2 * yy - 1] };
};

export const scaling = (k: number, about: Vec2 = [0, 0]): Transform => ({
  point: (p) => [about[0] + (p[0] - about[0]) * k, about[1] + (p[1] - about[1]) * k],
  linear: [k, 0, 0, k],
});
