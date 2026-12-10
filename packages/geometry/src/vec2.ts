/** A 2D point or vector. Readonly tuple: cheap, serializable, and can't be mutated by accident. */
export type Vec2 = readonly [x: number, y: number];

export const EPS = 1e-9;

export const vec = (x: number, y: number): Vec2 => [x, y];

export const add = (a: Vec2, b: Vec2): Vec2 => [a[0] + b[0], a[1] + b[1]];
export const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
export const scale = (a: Vec2, k: number): Vec2 => [a[0] * k, a[1] * k];
export const dot = (a: Vec2, b: Vec2): number => a[0] * b[0] + a[1] * b[1];

/** 2D cross product (the z-component of the 3D one). Sign tells which side b is on relative to a. */
export const cross = (a: Vec2, b: Vec2): number => a[0] * b[1] - a[1] * b[0];

export const length = (a: Vec2): number => Math.hypot(a[0], a[1]);
export const distance = (a: Vec2, b: Vec2): number => length(sub(a, b));
export const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
];

/** Unit vector in the same direction. Returns [0, 0] for a zero vector instead of NaN. */
export const normalize = (a: Vec2): Vec2 => {
  const len = length(a);
  return len < EPS ? [0, 0] : [a[0] / len, a[1] / len];
};

/**
 * The translation that carries `from` onto `to`, with `from` landing EXACTLY on `to`.
 * `p + (to - from)` misses `to` by one rounding step for about a third of all point pairs, so a
 * corner snapped onto an endpoint would leave a hairline gap (hatch boundaries, joins and eval
 * checkers then see two different points). Each coordinate equal to the anchor's lands exactly on
 * the target's; every other one moves by `to - from` as usual. With `from` = [0, 0] this is
 * exactly `p + to`, a plain displacement.
 */
export const anchoredTranslation = (from: Vec2, to: Vec2): ((p: Vec2) => Vec2) => {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  return (p) => [p[0] === from[0] ? to[0] : p[0] + dx, p[1] === from[1] ? to[1] : p[1] + dy];
};

/** Rotate `p` by `angle` radians (counter-clockwise) around `about` (default: the origin). */
export const rotate = (p: Vec2, angle: number, about: Vec2 = [0, 0]): Vec2 => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const d = sub(p, about);
  return [about[0] + d[0] * c - d[1] * s, about[1] + d[0] * s + d[1] * c];
};

/** Mirror `p` across the infinite line through `a` and `b`. */
export const mirror = (p: Vec2, a: Vec2, b: Vec2): Vec2 => {
  const dir = normalize(sub(b, a));
  const rel = sub(p, a);
  const along = scale(dir, dot(rel, dir)); // component of rel parallel to the line
  const reflected = sub(scale(along, 2), rel); // 2*along - rel
  return add(a, reflected);
};

/** Are two points equal within a tolerance? Never compare floats with `===` in geometry. */
export const nearlyEqual = (a: Vec2, b: Vec2, eps = 1e-7): boolean => distance(a, b) <= eps;
