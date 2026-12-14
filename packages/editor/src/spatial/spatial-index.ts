import { matchesQuery, type Query, queryArea } from "@cadweb/commands";
import {
  compareDrawOrder,
  type Drawing,
  defaultRegistry,
  type Entity,
  type EntityRegistry,
  layerShown,
} from "@cadweb/doc-model";
import { type BBox, bboxContainsBox, bboxExpand, type Vec2 } from "@cadweb/geometry";
import type { TransactionRecord } from "@cadweb/ops";
import RBush from "rbush";

type Item = BBox & { readonly id: string };
const FAR = 1e100;

export type BoxMode = "window" | "crossing";

/**
 * An R-tree over entity bounding boxes: "what is near this point / in this box?" becomes a tree
 * lookup (about O(log n)) instead of a scan of every entity.
 *
 * It is a READ MODEL of the drawing:
 *  - it can always be rebuilt from the drawing, and an incrementally updated index must answer
 *    EXACTLY like a rebuilt one (property-tested);
 *  - it stores no state of its own beyond boxes. Draw order comes from the ids (ADR 0011), so a
 *    live session and a reopened file agree;
 *  - every query returns ids in DRAW ORDER (bottom first), never in tree order, which depends on
 *    insertion history. Same drawing ⇒ same answer, which agent observations and RL replays need.
 *
 * Searching is broad phase (tree, bounding boxes) then narrow phase (the registry's exact geometry).
 */
export class SpatialIndex {
  readonly #tree = new RBush<Item>();
  readonly #items = new Map<string, Item>();
  readonly #registry: EntityRegistry;

  constructor(registry: EntityRegistry = defaultRegistry) {
    this.#registry = registry;
  }

  get size(): number {
    return this.#items.size;
  }

  /** Throw everything away and index the whole drawing (on load). Bulk loading builds a better tree. */
  rebuild(doc: Drawing): void {
    this.#tree.clear();
    this.#items.clear();
    const items = doc.entities.values().map((e) => this.#item(e));
    for (const item of items) this.#items.set(item.id, item);
    this.#tree.load(items);
  }

  /** Incremental update from one committed transaction: re-index only the entities it touched. */
  applyCommit(record: TransactionRecord, doc: Drawing): void {
    const touched = new Set<string>();
    for (const { op } of record.ops) {
      if (op.t === "entity.create") touched.add(op.entity.id);
      else if (op.t === "entity.patch" || op.t === "entity.delete") touched.add(op.id);
      // layer ops move no geometry: visibility and locks are checked at query time
    }
    this.update(doc, touched);
  }

  /** Re-index exactly these entities: drop the old box, insert the new one if the entity still exists. */
  update(doc: Drawing, ids: Iterable<string>): void {
    for (const id of ids) {
      const old = this.#items.get(id);
      if (old) {
        this.#tree.remove(old);
        this.#items.delete(id);
      }
      const entity = doc.entities.get(id);
      if (entity) {
        const item = this.#item(entity);
        this.#tree.insert(item);
        this.#items.set(id, item);
      }
    }
  }

  boundsOf(id: string): BBox | undefined {
    const i = this.#items.get(id);
    return i && { minX: i.minX, minY: i.minY, maxX: i.maxX, maxY: i.maxY };
  }

  /** Broad phase only: ids whose bounding box overlaps `box`, in draw order. The renderer's culling. */
  search(box: BBox): string[] {
    return this.#tree
      .search(box)
      .map((i) => i.id)
      .sort(compareDrawOrder);
  }

  /** Every pickable entity within `tol` of `p`, bottom to top. */
  hitAll(doc: Drawing, p: Vec2, tol: number): string[] {
    return this.#candidates(
      doc,
      bboxExpand({ minX: p[0], minY: p[1], maxX: p[0], maxY: p[1] }, tol),
    )
      .filter((e) => this.#registry.hitTest(e, p, tol))
      .map((e) => e.id);
  }

  /**
   * What a click at `p` picks: the NEAREST pickable entity within `tol`, and among equally near
   * ones the topmost. (Topmost alone would pick a circle 7 px away over a line 1 px away.)
   */
  pick(doc: Drawing, p: Vec2, tol: number): string | null {
    let best: { id: string; d: number } | null = null;
    for (const id of this.hitAll(doc, p, tol)) {
      const d = this.#registry.distance(doc.entities.get(id) as Entity, p);
      if (!best || d <= best.d) best = { id, d }; // `<=`: later in draw order wins ties
    }
    return best?.id ?? null;
  }

  /**
   * Box selection, AutoCAD style, exact:
   *  - "window" (drag left to right): entities entirely inside. Exact because bounds are tight.
   *  - "crossing" (drag right to left): entities whose GEOMETRY touches the box, not just their
   *    bounding box (a diagonal line can miss a box its bounding box overlaps).
   */
  boxSelect(doc: Drawing, box: BBox, mode: BoxMode): string[] {
    return this.#candidates(doc, box)
      .filter((e) =>
        mode === "window"
          ? bboxContainsBox(box, this.boundsOf(e.id) as BBox)
          : this.#registry.intersectsBox(e, box),
      )
      .map((e) => e.id);
  }

  /** Any `Select objects:` query (lasso polygons, fences) on the index: same rule as typed options. */
  query(doc: Drawing, q: Query): string[] {
    return this.#candidates(doc, queryArea(q))
      .filter((e) => matchesQuery(this.#registry, e, q))
      .map((e) => e.id);
  }

  /** Broad phase, then drop what can't be picked: off, frozen or locked layers. In draw order. */
  #candidates(doc: Drawing, box: BBox): Entity[] {
    const out: Entity[] = [];
    for (const id of this.search(box)) {
      const e = doc.entities.get(id);
      if (e && layerShown(doc, e.layerId) && !doc.layers[e.layerId]?.locked) out.push(e);
    }
    return out;
  }

  #item(e: Entity): Item {
    const b = this.#registry.bounds(e);
    // XLINE/RAY bounds are unbounded; the R-tree's area heuristics turn Infinity into NaN
    const c = (v: number) => Math.max(-FAR, Math.min(FAR, v));
    return { id: e.id, minX: c(b.minX), minY: c(b.minY), maxX: c(b.maxX), maxY: c(b.maxY) };
  }
}
