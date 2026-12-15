import type { Entity } from "@cadweb/doc-model";
import type { Vec2 } from "@cadweb/geometry";
import { GENERAL } from "../commands/props";
import type { Shape } from "./curves";

/*
 * Step 27: OVERKILL. Objects with the same general properties (layer, colour, linetype, scale,
 * lineweight) that duplicate each other within the tolerance are deleted, the first in draw order
 * kept; collinear lines that overlap (parTial overlap) or meet end to end (Endtoend) become one.
 * shortcut: only lines are merged; other types are only checked for exact duplicates, until a
 * student drawing needs arcs merged.
 */

export type OverkillOptions = {
  readonly tol: number;
  readonly partial: boolean;
  readonly endToEnd: boolean;
};

export type OverkillResult = {
  readonly changes: { readonly id: string; readonly with: Shape[] }[];
  readonly duplicates: number;
  readonly overlaps: number;
};

const general = (e: Entity) => JSON.stringify(GENERAL.map((k) => e[k] ?? null));

/** Every number of the geometry (no id, no general fields), in a fixed order. */
const numbers = (e: Entity): number[] => {
  const out: number[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "number") out.push(v);
    else if (typeof v === "boolean")
      out.push(v ? 1 : 0); // an open polyline is not a closed one
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object")
      for (const k of Object.keys(v).sort()) walk((v as Record<string, unknown>)[k]);
  };
  const { id: _id, ...rest } = e;
  for (const k of GENERAL) delete (rest as Record<string, unknown>)[k];
  walk(rest);
  return out;
};

const sameShape = (a: Entity, b: Entity, tol: number): boolean => {
  if (a.type !== b.type) return false;
  if (a.type === "line" && b.type === "line") {
    // a line drawn the other way is the same line
    const near = (p: Vec2, q: Vec2) => Math.abs(p[0] - q[0]) <= tol && Math.abs(p[1] - q[1]) <= tol;
    return (near(a.a, b.a) && near(a.b, b.b)) || (near(a.a, b.b) && near(a.b, b.a));
  }
  const [x, y] = [numbers(a), numbers(b)];
  return x.length === y.length && x.every((v, i) => Math.abs(v - (y[i] as number)) <= tol);
};

type Line = Extract<Entity, { type: "line" }>;

export const overkill = (entities: readonly Entity[], o: OverkillOptions): OverkillResult => {
  const order = new Map(entities.map((e, i) => [e.id, i]));
  const changes: { id: string; with: Shape[] }[] = [];
  const gone = new Set<string>();
  let duplicates = 0;
  let overlaps = 0;
  // 1. duplicates: a sweep in x over the bounds' first coordinate keeps this near-linear
  const groups = new Map<string, Entity[]>();
  for (const e of entities) {
    const key = `${e.type}|${general(e)}`;
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  for (const list of groups.values()) {
    // sorted by the smallest x (a line either way round), so the scan stops past the tolerance
    const keyed = list
      .map((e) => ({ e, x: e.type === "line" ? Math.min(e.a[0], e.b[0]) : (numbers(e)[0] ?? 0) }))
      .sort((p, q) => p.x - q.x);
    for (let i = 0; i < keyed.length; i++) {
      const a = keyed[i] as { e: Entity; x: number };
      if (gone.has(a.e.id)) continue;
      for (let j = i + 1; j < keyed.length; j++) {
        const b = keyed[j] as { e: Entity; x: number };
        if (b.x - a.x > o.tol) break;
        if (!gone.has(b.e.id) && sameShape(a.e, b.e, o.tol)) {
          gone.add(b.e.id);
          duplicates++;
        }
      }
    }
  }
  // 2. collinear lines that overlap or touch: one line over their union
  // shortcut: lines are compared pairwise (quadratic): fine for a student drawing's few thousand
  // lines; bucket them by direction and offset if OVERKILL on 100k entities is ever needed
  const lines = entities.filter((e): e is Line => e.type === "line" && !gone.has(e.id));
  const done = new Set<string>();
  for (const l of lines) {
    if (done.has(l.id)) continue;
    const d: Vec2 = [l.b[0] - l.a[0], l.b[1] - l.a[1]];
    const len = Math.hypot(d[0], d[1]);
    if (len === 0) continue;
    const u: Vec2 = [d[0] / len, d[1] / len];
    const off = (p: Vec2) => Math.abs(u[0] * (p[1] - l.a[1]) - u[1] * (p[0] - l.a[0]));
    const t = (p: Vec2) => u[0] * (p[0] - l.a[0]) + u[1] * (p[1] - l.a[1]);
    const same = lines.filter(
      (m) => !done.has(m.id) && general(m) === general(l) && off(m.a) <= o.tol && off(m.b) <= o.tol,
    );
    const spans = same
      .map((m) => ({ m, lo: Math.min(t(m.a), t(m.b)), hi: Math.max(t(m.a), t(m.b)) }))
      .sort((p, q) => p.lo - q.lo);
    let run: typeof spans = [];
    const flush = () => {
      if (run.length > 1) {
        // the first in draw order keeps its id
        const [keep, ...rest] = run.sort(
          (p, q) => (order.get(p.m.id) ?? 0) - (order.get(q.m.id) ?? 0),
        );
        const lo = Math.min(...run.map((s) => s.lo));
        const hi = Math.max(...run.map((s) => s.hi));
        const at = (s: number): Vec2 => [l.a[0] + u[0] * s, l.a[1] + u[1] * s];
        changes.push({
          id: (keep as (typeof run)[0]).m.id,
          with: [{ type: "line", a: at(lo), b: at(hi) }],
        });
        for (const r of rest) {
          changes.push({ id: r.m.id, with: [] });
          overlaps++;
        }
      }
      run = [];
    };
    for (const s of spans) {
      done.add(s.m.id);
      const reach = Math.max(...run.map((r) => r.hi), Number.NEGATIVE_INFINITY);
      const touches = s.lo <= reach + o.tol;
      const overlap = s.lo < reach - o.tol;
      if (run.length && touches && (overlap ? o.partial : o.endToEnd)) run.push(s);
      else {
        flush();
        run = [s];
      }
    }
    flush();
  }
  for (const id of gone) changes.push({ id, with: [] });
  return { changes, duplicates, overlaps };
};
