import type { Drawing } from "./drawing";
import type { Entity } from "./schema";

/**
 * JSON with object keys sorted, so equal drawings always serialize to identical strings.
 * Numbers use JavaScript's shortest round-trip form, which is what RFC 8785 (JSON Canonicalization
 * Scheme) specifies, and keys sort by UTF-16 code units, also as in RFC 8785: a Python port can use
 * an RFC 8785 library and get byte-identical output. (-0 never reaches here: schemas normalise it.)
 */
export const canonicalJson = (value: unknown): string =>
  JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : v,
  );

/** cyrb53: a small, fast, NON-cryptographic 53-bit string hash. Good enough to compare states. */
const cyrb53 = (str: string): bigint => {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return BigInt(4294967296 * (2097151 & h2) + (h1 >>> 0));
};

/*
 * INCREMENTAL HASHING (ADR 0010)
 *
 *   hash(drawing) = cyrb53( hex(metaHash) ":" hex(Σ entityHash mod 2^64) )
 *
 * The sum does not care about order (insertion order never matters), and editing one entity only
 * needs "subtract its old hash, add its new one": cost proportional to the change, not to the
 * drawing. The engine keeps the running sum so every log record can carry hashBefore/hashAfter.
 */
const MOD = 1n << 64n;

export const entityHash = (e: Entity): bigint => cyrb53(canonicalJson(e));

/** Everything except the entities: id, units, version, layers and their order. Small. */
export const metaHash = (doc: Drawing): bigint => {
  const { entities: _entities, ...meta } = doc;
  return cyrb53(canonicalJson(meta));
};

export const entitySum = (entities: Iterable<Entity>): bigint => {
  let sum = 0n;
  for (const e of entities) sum = (sum + entityHash(e)) % MOD;
  return sum;
};

/**
 * Update a running entity sum after a change that touched `ids`: subtract each touched entity's
 * hash in `before`, add its hash in `after` (a missing entity contributes nothing).
 */
export const updateEntitySum = (
  sum: bigint,
  before: Drawing,
  after: Drawing,
  ids: Iterable<string>,
): bigint => {
  let s = sum;
  for (const id of new Set(ids)) {
    const prev = before.entities.get(id);
    const next = after.entities.get(id);
    if (prev) s = (s - entityHash(prev) + MOD) % MOD;
    if (next) s = (s + entityHash(next)) % MOD;
  }
  return s;
};

/** Combine the two parts into the fixed-width hex string stored in logs and compared in tests. */
export const combineHash = (meta: bigint, sum: bigint): string =>
  cyrb53(`${meta.toString(16)}:${sum.toString(16)}`)
    .toString(16)
    .padStart(14, "0");

/** The full hash, computed from scratch. The engine's incremental hash must always equal this. */
export const hashDrawing = (doc: Drawing): string =>
  combineHash(metaHash(doc), entitySum(doc.entities));
