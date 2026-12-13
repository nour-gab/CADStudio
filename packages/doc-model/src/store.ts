import { compareDrawOrder } from "./draw-order";
import type { Entity } from "./schema";

const BUCKETS = 256;

/** FNV-1a over the id: spreads time-ordered UUIDv7 ids evenly across buckets. */
const bucketOf = (id: string): number => {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193);
  return (h >>> 0) % BUCKETS;
};

type Bucket = ReadonlyMap<string, Entity>;
const EMPTY_BUCKET: Bucket = new Map();

/**
 * The drawing's entities: an immutable map with O(changed) updates (ADR 0019).
 * 256 buckets by id hash; a change copies one bucket (≈400 entries at 100k entities) instead of
 * the whole drawing, which a plain object copy did (2.7 ms per op at 10k, linear in the drawing).
 * Lookups stay O(1). Iteration is in DRAW ORDER (ids sorted, ADR 0011), computed once per version
 * and only when someone iterates. Its JSON form is the plain `id → entity` record of DrawingJson.
 */
export class EntityStore implements Iterable<Entity> {
  static readonly EMPTY = new EntityStore(Array(BUCKETS).fill(EMPTY_BUCKET), 0);

  readonly #buckets: readonly Bucket[];
  readonly size: number;
  #ids: readonly string[] | null = null;

  private constructor(buckets: readonly Bucket[], size: number) {
    this.#buckets = buckets;
    this.size = size;
  }

  static from(entities: Iterable<Entity> | Readonly<Record<string, Entity>>): EntityStore {
    const list =
      Symbol.iterator in entities ? [...(entities as Iterable<Entity>)] : Object.values(entities);
    const buckets: Map<string, Entity>[] = Array.from({ length: BUCKETS }, () => new Map());
    for (const e of list) buckets[bucketOf(e.id)]?.set(e.id, e);
    const size = buckets.reduce((n, b) => n + b.size, 0);
    return new EntityStore(buckets, size);
  }

  get(id: string): Entity | undefined {
    return this.#buckets[bucketOf(id)]?.get(id);
  }
  has(id: string): boolean {
    return this.#buckets[bucketOf(id)]?.has(id) ?? false;
  }

  /** A new store with `e` added or replaced (by its id). */
  with(e: Entity): EntityStore {
    const i = bucketOf(e.id);
    const old = this.#buckets[i] as Bucket;
    const bucket = new Map(old).set(e.id, e);
    const buckets = this.#buckets.slice();
    buckets[i] = bucket;
    return new EntityStore(buckets, this.size + (old.has(e.id) ? 0 : 1));
  }

  /** A new store without `id` (the same store if it is absent). */
  without(id: string): EntityStore {
    const i = bucketOf(id);
    const old = this.#buckets[i] as Bucket;
    if (!old.has(id)) return this;
    const bucket = new Map(old);
    bucket.delete(id);
    const buckets = this.#buckets.slice();
    buckets[i] = bucket;
    return new EntityStore(buckets, this.size - 1);
  }

  /** Every id, bottom (oldest) first. */
  ids(): readonly string[] {
    if (!this.#ids) {
      const ids: string[] = [];
      for (const b of this.#buckets) for (const id of b.keys()) ids.push(id);
      this.#ids = ids.sort(compareDrawOrder);
    }
    return this.#ids;
  }

  /** Every entity, bottom first. */
  values(): Entity[] {
    return this.ids().map((id) => this.get(id) as Entity);
  }

  [Symbol.iterator](): Iterator<Entity> {
    return this.values()[Symbol.iterator]();
  }

  /** The JSON form: a plain record in draw order (JSON.stringify calls this). */
  toJSON(): Record<string, Entity> {
    const out: Record<string, Entity> = {};
    for (const id of this.ids()) out[id] = this.get(id) as Entity;
    return out;
  }
}
