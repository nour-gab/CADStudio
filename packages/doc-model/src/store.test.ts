import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { entitySum } from "./canonical";
import { DEFAULT_LAYER_ID, type Entity } from "./schema";
import { EntityStore } from "./store";

const line = (id: string, x: number): Entity => ({
  id,
  type: "line",
  layerId: DEFAULT_LAYER_ID,
  a: [x, 0],
  b: [x, 1],
});

// Ids from a small pool so adds, replaces and removes of the same id all happen.
const arbStep = fc.oneof(
  fc.record({
    k: fc.constant("put" as const),
    id: fc.integer({ min: 0, max: 40 }),
    x: fc.integer(),
  }),
  fc.record({ k: fc.constant("del" as const), id: fc.integer({ min: 0, max: 40 }) }),
);

describe("EntityStore", () => {
  it("is invisible: any sequence of changes answers exactly like a plain record", () => {
    fc.assert(
      fc.property(fc.array(arbStep, { maxLength: 200 }), (steps) => {
        let store = EntityStore.EMPTY;
        const plain: Record<string, Entity> = {};
        for (const s of steps) {
          const id = `e${String(s.id).padStart(3, "0")}`;
          if (s.k === "put") {
            const e = line(id, s.x);
            store = store.with(e);
            plain[id] = e;
          } else {
            store = store.without(id);
            delete plain[id];
          }
        }
        const ids = Object.keys(plain).sort();
        expect(store.size).toBe(ids.length);
        expect(store.ids()).toEqual(ids); // draw order
        expect(store.toJSON()).toEqual(plain);
        expect(JSON.stringify(store)).toBe(
          JSON.stringify(Object.fromEntries(ids.map((i) => [i, plain[i]]))),
        );
        for (const id of ids) expect(store.get(id)).toBe(plain[id]);
        // the canonical hash depends on the entities, not on the container
        expect(entitySum(store)).toBe(entitySum(Object.values(plain)));
        expect(EntityStore.from(plain).ids()).toEqual(ids);
      }),
    );
  });

  it("never changes in place: an old version still answers as before", () => {
    const a = EntityStore.EMPTY.with(line("x", 1));
    const b = a.with(line("x", 2)).without("x").with(line("y", 3));
    expect(a.get("x")).toEqual(line("x", 1));
    expect(a.ids()).toEqual(["x"]);
    expect(b.ids()).toEqual(["y"]);
    expect(EntityStore.EMPTY.size).toBe(0);
    expect(a.without("nope")).toBe(a);
  });
});
