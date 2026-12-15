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

  readonly #buckets: Bucket[];
  #size: number;
  #ids: readonly string[] | null = null;
  /**
   * A transient store (inside one transaction): the buckets it has already copied, which it may
   * change in place. Null for a normal, immutable store.
   */
  #own: Set<number> | null = null;

  private constructor(buckets: readonly Bucket[], size: number) {
    this.#buckets = buckets as Bucket[];
    this.#size = size;
  }

  get size(): number {
    return this.#size;
  }

  /**
   * A transient copy for a batch of changes (ADR 0019): each bucket is copied the first time a
   * change touches it, then changed in place, so 10k creates copy each bucket once, not 10k
   * times (an ARRAY of 100 × 100 at 100k entities: 350 ms to a few). `with` and `without` return
   * the same store; `persistent()` ends the batch. This store is left as it was.
   */
  transient(): EntityStore {
    const t = new EntityStore(this.#buckets.slice(), this.#size);
    t.#own = new Set();
    return t;
  }

  /** End a batch: an immutable store with the changes. The transient must not be used after. */
  persistent(): EntityStore {
    if (!this.#own) return this;
    const s = new EntityStore(this.#buckets.slice(), this.#size);
    this.#own = null;
    this.#buckets.fill(EMPTY_BUCKET); // a use after the end finds nothing rather than a stale map
    this.#size = 0;
    return s;
  }

  /** Bucket i, writable: copied once in a transient store, the caller copies otherwise. */
  #writable(i: number): Map<string, Entity> {
    const old = this.#buckets[i] as Bucket;
    if (this.#own?.has(i)) return old as Map<string, Entity>;
    const copy = new Map(old);
    this.#own?.add(i);
    return copy;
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
    const added = this.#buckets[i]?.has(e.id) ? 0 : 1;
    const bucket = this.#writable(i).set(e.id, e);
    if (this.#own) {
      this.#buckets[i] = bucket;
      this.#size += added;
      this.#ids = null;
      return this;
    }
    const buckets = this.#buckets.slice();
    buckets[i] = bucket;
    return new EntityStore(buckets, this.#size + added);
  }

  /** A new store without `id` (the same store if it is absent). */
  without(id: string): EntityStore {
    const i = bucketOf(id);
    if (!this.#buckets[i]?.has(id)) return this;
    const bucket = this.#writable(i);
    bucket.delete(id);
    if (this.#own) {
      this.#buckets[i] = bucket;
      this.#size -= 1;
      this.#ids = null;
      return this;
    }
    const buckets = this.#buckets.slice();
    buckets[i] = bucket;
    return new EntityStore(buckets, this.#size - 1);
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
