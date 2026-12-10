import { createLayer, createLine, deleteEntities, updateLayer } from "@cadweb/engine";
import { createTestEngine } from "@cadweb/engine/testkit";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { applySelection, Selection, type SelectionMode } from "./selection";

describe("applySelection: examples", () => {
  it("replace swaps the selection and removes duplicates", () => {
    expect(applySelection(["a", "b"], ["c", "c", "d"], "replace")).toEqual(["c", "d"]);
  });
  it("add appends without duplicating", () => {
    expect(applySelection(["a", "b"], ["b", "c"], "add")).toEqual(["a", "b", "c"]);
  });
  it("remove drops the given ids", () => {
    expect(applySelection(["a", "b", "c"], ["b"], "remove")).toEqual(["a", "c"]);
  });
  it("toggle flips membership (shift-click behaviour)", () => {
    expect(applySelection(["a", "b"], ["b", "c", "c"], "toggle")).toEqual(["a", "c"]);
  });
});

const ids = fc.array(fc.constantFrom("a", "b", "c", "d", "e", "f"), { maxLength: 8 });
const unique = ids.map((xs) => [...new Set(xs)]);
const mode = fc.constantFrom<SelectionMode>("replace", "add", "toggle", "remove");

describe("applySelection: properties", () => {
  it("never produces duplicates", () => {
    fc.assert(
      fc.property(unique, ids, mode, (cur, inc, m) => {
        const out = applySelection(cur, inc, m);
        expect(new Set(out).size).toBe(out.length);
      }),
    );
  });

  it("matches set semantics for every mode", () => {
    fc.assert(
      fc.property(unique, ids, mode, (cur, inc, m) => {
        const C = new Set(cur);
        const I = new Set(inc);
        const want = {
          replace: I,
          add: new Set([...C, ...I]),
          remove: new Set([...C].filter((x) => !I.has(x))),
          toggle: new Set([...[...C].filter((x) => !I.has(x)), ...[...I].filter((x) => !C.has(x))]),
        }[m];
        expect(new Set(applySelection(cur, inc, m))).toEqual(want);
      }),
    );
  });

  it("toggling the same ids twice restores the original set; add is idempotent", () => {
    fc.assert(
      fc.property(unique, ids, (cur, inc) => {
        const twice = applySelection(applySelection(cur, inc, "toggle"), inc, "toggle");
        expect([...twice].sort()).toEqual([...cur].sort());
        const once = applySelection(cur, inc, "add");
        expect(applySelection(once, inc, "add")).toEqual(once);
      }),
    );
  });
});

describe("Selection", () => {
  it("notifies only when the selection really changes", () => {
    const sel = new Selection();
    const seen: string[][] = [];
    sel.subscribe((s) => seen.push([...s]));
    sel.set(["a"]);
    sel.set(["a"]); // same: no event
    sel.set(["b"], "add");
    sel.clear();
    sel.clear(); // already empty: no event
    expect(seen).toEqual([["a"], ["a", "b"], []]);
  });

  it("prune forgets ids that no longer exist (driven by real commands)", () => {
    const engine = createTestEngine();
    engine.execute(createLine({ a: [0, 0], b: [1, 0] }));
    engine.execute(createLine({ a: [0, 1], b: [1, 1] }));
    const [keep, gone] = Object.keys(engine.doc.entities) as [string, string];
    const sel = new Selection();
    sel.set([keep, gone]);
    engine.execute(deleteEntities({ ids: [gone] }));
    sel.prune(engine.doc);
    expect(sel.ids).toEqual([keep]);
    expect(sel.has(gone)).toBe(false);
  });

  it("prune also forgets entities whose layer was hidden (never delete what you cannot see)", () => {
    const engine = createTestEngine();
    const layer = engine.execute(createLayer({ name: "walls" })).ops[0]?.op as {
      layer: { id: string };
    };
    engine.execute(createLine({ a: [0, 0], b: [1, 0] }));
    engine.execute(createLine({ a: [0, 1], b: [1, 1], layerId: layer.layer.id }));
    const [shown, onWalls] = Object.keys(engine.doc.entities).sort() as [string, string];
    const sel = new Selection();
    sel.set([shown, onWalls]);
    engine.execute(updateLayer({ id: layer.layer.id, set: { locked: true } }));
    sel.prune(engine.doc);
    expect(sel.ids).toEqual([shown, onWalls]); // locked is still visible: kept
    engine.execute(updateLayer({ id: layer.layer.id, set: { visible: false } }));
    sel.prune(engine.doc);
    expect(sel.ids).toEqual([shown]);
  });

  it("select-all on 100k entities stays fast (membership is a Set, not a scan)", () => {
    const all = Array.from({ length: 100_000 }, (_, i) => `e${i}`);
    const sel = new Selection();
    sel.set(all);
    let hits = 0;
    for (const id of all) if (sel.has(id)) hits++; // what the renderer does every frame
    expect(hits).toBe(100_000);
    sel.set(all.slice(0, 50_000), "toggle"); // would be 5e9 steps with Array.includes
    expect(sel.size).toBe(50_000);
  });

  it("a throwing subscriber does not starve the others", () => {
    const errors: unknown[] = [];
    const sel = new Selection({ onListenerError: (e) => errors.push(e) });
    const seen: number[] = [];
    sel.subscribe(() => {
      throw new Error("boom");
    });
    sel.subscribe((s) => seen.push(s.length));
    sel.set(["a", "b"]);
    expect(seen).toEqual([2]);
    expect(errors).toHaveLength(1);
  });
});
