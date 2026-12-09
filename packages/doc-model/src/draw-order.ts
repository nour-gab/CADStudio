/**
 * DRAW ORDER (ADR 0011). Entities stack in the order their ids sort: later on top. Ids come from an
 * IdGenerator whose contract is "every id sorts after the previous one" (UUIDv7 in production,
 * zero-padded counters in tests), so this is creation order. As in DXF, where the default order is
 * handle order, it lives in the ids themselves:
 *  - undoing a delete brings the entity back at its old depth (same id);
 *  - a live session, a reopened file, the renderer, DXF export and the agent all agree;
 *  - it costs nothing to store or hash.
 * Explicit "bring to front / send to back" (M3: hatches under lines) will be an override table,
 * like DXF's SORTENTSTABLE, on top of this default.
 *
 * Comparison is by UTF-16 code unit (JavaScript `<`). Ids are ASCII, so Python's `<` agrees.
 */
export const compareDrawOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** A sorted copy, bottom (oldest) first. */
export const inDrawOrder = (ids: Iterable<string>): string[] => [...ids].sort(compareDrawOrder);
