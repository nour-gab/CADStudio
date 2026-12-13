import type { Drawing, Entity } from "@cadweb/doc-model";
import type { Vec2 } from "@cadweb/geometry";
import { z } from "zod";
import { type CheckResult, type Shape, ShapeSchema } from "./task";

/** A checker looks only at the final drawing, so any correct way of drawing passes. Pure. */
export type Checker = (doc: Drawing, params: unknown, tolerance: number) => CheckResult;

const near = (p: Vec2, q: Vec2, tol: number) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= tol;
const samePts = (a: readonly Vec2[], b: readonly Vec2[], tol: number) =>
  a.length === b.length && a.every((p, i) => near(p, b[i] as Vec2, tol));

/** Polylines: an open one may be drawn in either direction, a closed one from any vertex too. */
const samePath = (a: readonly Vec2[], b: readonly Vec2[], closed: boolean, tol: number) => {
  const orders = [b, [...b].reverse()];
  if (!closed) return orders.some((o) => samePts(a, o, tol));
  return orders.some((o) => o.some((_, k) => samePts(a, [...o.slice(k), ...o.slice(0, k)], tol)));
};

const matches = (e: Entity, s: Shape, tol: number): boolean => {
  if (e.type === "line" && s.type === "line")
    return (
      (near(e.a, s.a, tol) && near(e.b, s.b, tol)) || (near(e.a, s.b, tol) && near(e.b, s.a, tol))
    );
  if (e.type === "circle" && s.type === "circle")
    return near(e.c, s.c, tol) && Math.abs(e.r - s.r) <= tol;
  if (e.type === "polyline" && s.type === "polyline")
    return e.closed === s.closed && samePath(e.pts, s.pts, s.closed, tol);
  return false;
};

const describe = (s: Shape) =>
  s.type === "line"
    ? `line ${s.a} to ${s.b}`
    : s.type === "circle"
      ? `circle at ${s.c} r=${s.r}`
      : `${s.closed ? "closed" : "open"} polyline ${s.pts.join(" ")}`;

/**
 * `shapes`: the drawing holds exactly these shapes, within the tolerance, nothing more. Score: the
 * share matched, so a nearly correct drawing scores high but does not pass.
 * shortcut: greedy matching and no equivalences (four lines are not a rectangle polyline); enough
 * for one-command tasks, upgrade to an assignment and a geometric normal form with Step 25's tasks.
 */
const shapes: Checker = (doc, params, tol) => {
  const expected = z.strictObject({ shapes: z.array(ShapeSchema) }).parse(params).shapes;
  const left = Object.values(doc.entities);
  const reasons: string[] = [];
  let matched = 0;
  for (const s of expected) {
    const i = left.findIndex((e) => matches(e, s, tol));
    if (i < 0) reasons.push(`missing: ${describe(s)}`);
    else {
      left.splice(i, 1);
      matched++;
    }
  }
  for (const e of left) reasons.push(`unexpected: ${e.type} ${e.id}`);
  const total = Math.max(expected.length, matched + left.length, 1);
  return { pass: reasons.length === 0, score: matched / total, reasons };
};

export const CHECKERS: Readonly<Record<string, Checker>> = { shapes };
