import type { Vec2 } from "@cadweb/geometry";

/**
 * Keyboard-first point entry, like AutoCAD's command line:
 *   "10,20"    absolute point
 *   "@5,-3"    relative to the last point
 *   "@10<45"   relative polar: distance 10 at 45 degrees (counter-clockwise from +x)
 *   "@"        the last point itself
 * Numbers may have a sign, a leading dot and an exponent ("+5", ".5", "4.2e9").
 */
const NUM = "[-+]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][-+]?\\d+)?";
const ABSOLUTE = new RegExp(`^(${NUM})\\s*,\\s*(${NUM})$`);
const RELATIVE = new RegExp(`^@\\s*(${NUM})\\s*,\\s*(${NUM})$`);
const POLAR = new RegExp(`^@\\s*(${NUM})\\s*<\\s*(${NUM})$`);

export type TypedPoint =
  | { readonly ok: true; readonly point: Vec2 }
  | { readonly ok: false; readonly message: string };

const SQRT3_2 = Math.sqrt(3) / 2;
const R = Math.SQRT1_2;
/**
 * Unit direction for an angle in degrees. Multiples of 30° and 45° use exact values: `Math.cos(π/2)` is
 * 6e-17, so "@10<90" would land 6e-16 off the vertical, and Step 11's exactness would be lost at
 * the keyboard. Students type 0, 90, 180, 270, 30, 45, 60 all day.
 */
const EXACT: Readonly<Record<number, Vec2>> = {
  0: [1, 0],
  30: [SQRT3_2, 0.5],
  45: [R, R],
  60: [0.5, SQRT3_2],
  90: [0, 1],
  120: [-0.5, SQRT3_2],
  135: [-R, R],
  150: [-SQRT3_2, 0.5],
  180: [-1, 0],
  210: [-SQRT3_2, -0.5],
  225: [-R, -R],
  240: [-0.5, -SQRT3_2],
  270: [0, -1],
  300: [0.5, -SQRT3_2],
  315: [R, -R],
  330: [SQRT3_2, -0.5],
};
export const directionDeg = (deg: number): Vec2 => {
  const exact = EXACT[((deg % 360) + 360) % 360];
  if (exact) return exact;
  const rad = (deg * Math.PI) / 180;
  return [Math.cos(rad), Math.sin(rad)];
};

/** A point, an error for point-shaped text that can't be used, or null when it isn't a point at all. */
export const parseTypedPoint = (text: string, last: Vec2): TypedPoint | null => {
  const t = text.trim();
  let p: Vec2 | null = null;
  const abs = ABSOLUTE.exec(t);
  const rel = RELATIVE.exec(t);
  const polar = POLAR.exec(t);
  if (t === "@") p = last;
  else if (abs) p = [Number(abs[1]), Number(abs[2])];
  else if (rel) p = [last[0] + Number(rel[1]), last[1] + Number(rel[2])];
  else if (polar) {
    const dist = Number(polar[1]);
    const angle = Number(polar[2]);
    if (!Number.isFinite(dist) || !Number.isFinite(angle)) return outOfRange;
    const [dx, dy] = directionDeg(angle);
    p = [last[0] + dist * dx, last[1] + dist * dy];
  }
  if (!p) return null;
  return Number.isFinite(p[0]) && Number.isFinite(p[1]) ? { ok: true, point: p } : outOfRange;
};

const outOfRange: TypedPoint = { ok: false, message: "coordinates out of range" };
