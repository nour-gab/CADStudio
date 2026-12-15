import type { Entity, EntityRegistry } from "@cadweb/doc-model";
import {
  distance,
  normAngle,
  type Primitive,
  pointAt,
  reverse,
  TAU,
  type Vec2,
} from "@cadweb/geometry";
import { polylineOf, type Shape, shapeOf } from "./curves";

/*
 * Step 27: JOIN and PEDIT Join. Pieces (lines, arcs, open polylines) are chained end to end into
 * polylines; JOIN first merges collinear lines and arcs on one circle, gaps allowed, as the
 * reference does. Pieces only chain when their ends meet: within `tol` (rounding), or within
 * `fuzz` (PEDIT Multiple), where a straight piece bridges the gap.
 */

/** An open chain of primitives, with one [start, end] width per primitive. */
export type Piece = {
  readonly ids: readonly string[];
  readonly prims: readonly Primitive[];
  readonly widths: readonly (readonly [number, number])[];
};

/** A line, an arc or an open polyline as a piece; null for anything else. */
export const pieceOf = (registry: EntityRegistry, e: Entity): Piece | null => {
  if (e.type !== "line" && e.type !== "arc" && !(e.type === "polyline" && !e.closed)) return null;
  const prims = registry.primitives(e);
  const widths = prims.map(
    (_, i): readonly [number, number] =>
      (e.type === "polyline" && (e.widths?.[i] as readonly [number, number] | undefined)) || [0, 0],
  );
  return { ids: [e.id], prims, widths };
};

const first = (p: Piece): Vec2 => pointAt(p.prims[0] as Primitive, 0);
const last = (p: Piece): Vec2 => pointAt(p.prims.at(-1) as Primitive, 1);
const flip = (p: Piece): Piece => ({
  ids: p.ids,
  prims: p.prims.map(reverse).reverse(),
  widths: p.widths.map(([a, b]) => [b, a] as const).reverse(),
});

/** The tolerance a set of pieces joins within: rounding, relative to how far out they lie. */
export const joinTol = (pieces: readonly Piece[]): number => {
  let size = 1;
  for (const p of pieces)
    for (const q of [first(p), last(p)]) size = Math.max(size, Math.abs(q[0]), Math.abs(q[1]));
  return 1e-9 * size;
};

/**
 * `count`: how many pieces went into it (a bridging gap does not count); `seed`: the id of the
 * piece it grew from (the source: it keeps its id even when pieces attach before it).
 */
export type Chain = Piece & {
  readonly closed: boolean;
  readonly count: number;
  readonly seed: string;
};

/**
 * Chain the pieces end to end, each chain grown from the earliest unused piece at both ends.
 * A chain whose ends meet (and that has more than one piece) is closed.
 */
export const chains = (pieces: readonly Piece[], tol: number, fuzz = 0): Chain[] => {
  const reach = Math.max(tol, fuzz);
  const left = [...pieces];
  const out: Chain[] = [];
  const glue = (a: Vec2, b: Vec2): Piece | null =>
    distance(a, b) <= tol
      ? null
      : { ids: [], prims: [{ kind: "segment", a, b }], widths: [[0, 0]] };
  const join = (x: Piece, y: Piece): Piece => {
    const gap = glue(last(x), first(y));
    const parts = gap ? [x, gap, y] : [x, y];
    return {
      ids: parts.flatMap((p) => p.ids),
      prims: parts.flatMap((p) => p.prims),
      widths: parts.flatMap((p) => p.widths),
    };
  };
  while (left.length > 0) {
    let chain = left.shift() as Piece;
    const seed = chain.ids[0] as string;
    let count = 1;
    for (let grew = true; grew; ) {
      grew = false;
      for (let k = 0; k < left.length; k++) {
        const p = left[k] as Piece;
        const [s, e] = [first(chain), last(chain)];
        if (distance(e, first(p)) <= reach) chain = join(chain, p);
        else if (distance(e, last(p)) <= reach) chain = join(chain, flip(p));
        else if (distance(s, last(p)) <= reach) chain = join(p, chain);
        else if (distance(s, first(p)) <= reach) chain = join(flip(p), chain);
        else continue;
        left.splice(k, 1);
        count++;
        grew = true;
        break;
      }
    }
    const closed = count > 1 && distance(first(chain), last(chain)) <= reach;
    const gap = closed ? glue(last(chain), first(chain)) : null;
    out.push({
      ...chain,
      prims: gap ? [...chain.prims, ...gap.prims] : chain.prims,
      widths: gap ? [...chain.widths, ...gap.widths] : chain.widths,
      closed,
      count,
      seed,
    });
  }
  return out;
};

/** A chain as polyline fields (a closing gap already bridged). */
export const chainShape = (c: Chain): Shape =>
  polylineOf(c.prims, c.closed, c.widths.some(([a, b]) => a > 0 || b > 0) ? c.widths : undefined);

type Line = Extract<Entity, { type: "line" }>;
type Arc = Extract<Entity, { type: "arc" }>;

const offLine = (l: Line, p: Vec2): number => {
  const d = [l.b[0] - l.a[0], l.b[1] - l.a[1]];
  const len = Math.hypot(d[0] as number, d[1] as number);
  return Math.abs((d[0] as number) * (p[1] - l.a[1]) - (d[1] as number) * (p[0] - l.a[0])) / len;
};

/** Collinear lines (gaps allowed) as one line along the first, from its lowest to its highest end. */
export const mergeLines = (lines: readonly Line[], tol: number): Shape | null => {
  const [src] = lines;
  if (!src || lines.some((l) => offLine(src, l.a) > tol || offLine(src, l.b) > tol)) return null;
  const d: Vec2 = [src.b[0] - src.a[0], src.b[1] - src.a[1]];
  const t = (p: Vec2) => (p[0] - src.a[0]) * d[0] + (p[1] - src.a[1]) * d[1];
  const ends = lines.flatMap((l) => [l.a, l.b]).sort((p, q) => t(p) - t(q));
  return { type: "line", a: ends[0] as Vec2, b: ends.at(-1) as Vec2 };
};

/**
 * Arcs on one circle (gaps allowed) as one arc counter-clockwise from the first arc's start to the
 * farthest end, as the reference; a circle when they go all the way round.
 */
export const mergeArcs = (arcs: readonly Arc[], tol: number): Shape | null => {
  const [src] = arcs;
  if (!src) return null;
  if (arcs.some((a) => distance(a.c, src.c) > tol || Math.abs(a.r - src.r) > tol)) return null;
  let reach = 0;
  for (const a of arcs) {
    const from = normAngle(a.start - src.start);
    const sweep = normAngle(a.end - a.start) || TAU;
    // an arc that starts inside the reach so far extends it; one that starts past it leaves a gap
    reach = Math.max(reach, from + sweep);
  }
  if (reach >= TAU - 1e-12) return { type: "circle", c: src.c, r: src.r };
  return { type: "arc", c: src.c, r: src.r, start: src.start, end: normAngle(src.start + reach) };
};

/** What JOIN does to a set of entities (source first): the shape each kept id becomes. */
export type JoinResult = {
  /** kept id → its new shape; the other joined ids are deleted. */
  readonly changes: { readonly id: string; readonly with: Shape[] }[];
  readonly joined: number;
  readonly into: { readonly lines: number; readonly arcs: number; readonly polylines: number };
  readonly discarded: number;
};

export const join = (registry: EntityRegistry, entities: readonly Entity[]): JoinResult => {
  const changes: { id: string; with: Shape[] }[] = [];
  const into = { lines: 0, arcs: 0, polylines: 0 };
  const pieces: Piece[] = [];
  const tol = joinTol(entities.flatMap((e) => pieceOf(registry, e) ?? []));
  const lines = entities.filter((e): e is Line => e.type === "line");
  const arcs = entities.filter((e): e is Arc => e.type === "arc");
  const used = new Set<string>();
  /** Groups that merge into one entity: the first keeps its id, the rest go. */
  const group = <T extends Entity>(all: readonly T[], merge: (g: T[]) => Shape | null) => {
    for (const a of all) {
      if (used.has(a.id)) continue;
      const g = all.filter((b) => !used.has(b.id) && merge([a, b]) !== null);
      const shape = g.length > 1 ? merge(g) : null;
      const e = shape ? ({ ...a, ...shape } as Entity) : a;
      for (const b of shape ? g : [a]) used.add(b.id);
      const piece = pieceOf(registry, e);
      if (piece) pieces.push({ ...piece, ids: (shape ? g : [a]).map((b) => b.id) });
      else if (shape) {
        // a circle (arcs all the way round): done, it chains with nothing
        changes.push(
          { id: a.id, with: [shape] },
          ...g.slice(1).map((b) => ({ id: b.id, with: [] })),
        );
        into.arcs++;
      }
    }
  };
  group(lines, (g) => mergeLines(g, tol));
  group(arcs, (g) => mergeArcs(g, tol));
  for (const e of entities) {
    if (e.type === "line" || e.type === "arc") continue;
    const p = pieceOf(registry, e);
    if (p) pieces.push(p);
  }
  // Keep the order the entities came in (the source first), so the source's chain is first.
  const order = new Map(entities.map((e, i) => [e.id, i]));
  pieces.sort(
    (a, b) => (order.get(a.ids[0] as string) ?? 0) - (order.get(b.ids[0] as string) ?? 0),
  );
  for (const c of chains(pieces, tol)) {
    const keep = c.seed;
    const rest = c.ids.filter((id) => id !== keep);
    if (c.ids.length < 2) continue; // nothing joined to it
    // one merged piece stays a line or an arc; pieces chained together become a polyline
    const shape = c.count === 1 ? shapeOf(c.prims[0] as Primitive) : chainShape(c);
    changes.push({ id: keep, with: [shape] }, ...rest.map((id) => ({ id, with: [] })));
    if (shape.type === "line") into.lines++;
    else if (shape.type === "arc") into.arcs++;
    else into.polylines++;
  }
  const joined = changes.length;
  const discarded = entities.length - joined;
  return { changes, joined, into, discarded };
};
