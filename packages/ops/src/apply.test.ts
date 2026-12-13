import {
  aci,
  createDrawing,
  DEFAULT_LAYER_ID,
  type Drawing,
  type Entity,
  type Line,
  newLayer,
} from "@cadweb/doc-model";
import { describe, expect, it } from "vitest";
import { applyOp, applyOps } from "./apply";
import { OpError } from "./error";
import type { Op } from "./op";

const line = (id: string, a: [number, number] = [0, 0], b: [number, number] = [10, 0]): Line => ({
  id,
  type: "line",
  layerId: DEFAULT_LAYER_ID,
  a,
  b,
});
const empty = (): Drawing => createDrawing("d1");
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof OpError ? e.code : "OTHER";
  }
  return "NO_ERROR";
};

describe("entity.create", () => {
  it("adds the entity and returns a delete as its inverse", () => {
    const { doc, inverse } = applyOp(empty(), { t: "entity.create", entity: line("a") });
    expect(doc.entities.get("a")).toEqual(line("a"));
    expect(inverse).toEqual({ t: "entity.delete", id: "a" });
  });

  it("does not mutate the input drawing", () => {
    const before = empty();
    applyOp(before, { t: "entity.create", entity: line("a") });
    expect([...before.entities.ids()]).toHaveLength(0);
  });

  it("rejects a duplicate id", () => {
    const { doc } = applyOp(empty(), { t: "entity.create", entity: line("a") });
    expect(code(() => applyOp(doc, { t: "entity.create", entity: line("a") }))).toBe(
      "ALREADY_EXISTS",
    );
  });

  it("rejects an invalid entity (a circle with radius 0) even when built directly in code", () => {
    const bad = { id: "c", type: "circle", layerId: DEFAULT_LAYER_ID, c: [0, 0], r: 0 } as Entity;
    expect(code(() => applyOp(empty(), { t: "entity.create", entity: bad }))).toBe("INVALID");
  });

  it("rejects an unknown layer", () => {
    const e = { ...line("a"), layerId: "nope" };
    expect(code(() => applyOp(empty(), { t: "entity.create", entity: e }))).toBe("INVALID");
  });
});

describe("entity.delete", () => {
  it("removes the entity; the inverse re-creates it exactly", () => {
    const { doc: withLine } = applyOp(empty(), { t: "entity.create", entity: line("a") });
    const { doc, inverse } = applyOp(withLine, { t: "entity.delete", id: "a" });
    expect(doc.entities.get("a")).toBeUndefined();
    expect(inverse).toEqual({ t: "entity.create", entity: line("a") });
  });

  it("rejects a missing id", () => {
    expect(code(() => applyOp(empty(), { t: "entity.delete", id: "ghost" }))).toBe("NOT_FOUND");
  });
});

describe("entity.patch", () => {
  const start = () => applyOp(empty(), { t: "entity.create", entity: line("a") }).doc;

  it("overwrites fields; the inverse restores the old values", () => {
    const { doc, inverse } = applyOp(start(), { t: "entity.patch", id: "a", set: { b: [20, 5] } });
    expect((doc.entities.get("a") as Line).b).toEqual([20, 5]);
    expect(inverse).toEqual({ t: "entity.patch", id: "a", set: { b: [10, 0] } });
  });

  it("rejects a patch that would make the entity invalid, and changes nothing", () => {
    const before = applyOp(empty(), {
      t: "entity.create",
      entity: { id: "c", type: "circle", layerId: DEFAULT_LAYER_ID, c: [0, 0], r: 5 },
    }).doc;
    expect(code(() => applyOp(before, { t: "entity.patch", id: "c", set: { r: -1 } }))).toBe(
      "INVALID",
    );
  });

  it("refuses to patch id or type", () => {
    expect(code(() => applyOp(start(), { t: "entity.patch", id: "a", set: { id: "z" } }))).toBe(
      "INVALID",
    );
    expect(
      code(() => applyOp(start(), { t: "entity.patch", id: "a", set: { type: "circle" } })),
    ).toBe("INVALID");
  });

  it("rejects unknown fields instead of silently dropping them", () => {
    expect(
      code(() => applyOp(start(), { t: "entity.patch", id: "a", set: { colour: "red" } })),
    ).toBe("INVALID");
  });

  it("sets and removes an optional field; null in the inverse means 'remove'", () => {
    const styled = applyOp(start(), {
      t: "entity.patch",
      id: "a",
      set: { color: { kind: "aci", index: 1 } },
    });
    expect((styled.doc.entities.get("a") as Line).color).toEqual({ kind: "aci", index: 1 });
    expect(styled.inverse).toEqual({ t: "entity.patch", id: "a", set: { color: null } });

    const removed = applyOp(styled.doc, styled.inverse);
    expect("color" in (removed.doc.entities.get("a") as Line)).toBe(false);
  });

  it("rejects a missing entity", () => {
    expect(
      code(() => applyOp(empty(), { t: "entity.patch", id: "ghost", set: { b: [1, 1] } })),
    ).toBe("NOT_FOUND");
  });
});

describe("applyOps (atomic batches)", () => {
  it("applies in order and its inverse undoes the whole batch", () => {
    const ops: Op[] = [
      { t: "entity.create", entity: line("a") },
      { t: "entity.create", entity: line("b") },
      { t: "entity.patch", id: "a", set: { b: [99, 99] } },
      { t: "entity.delete", id: "b" },
    ];
    const start = empty();
    const { doc, inverse } = applyOps(start, ops);
    expect([...doc.entities.ids()]).toEqual(["a"]);
    expect(applyOps(doc, inverse).doc).toEqual(start);
  });

  it("is atomic: if the 3rd op fails, the caller's drawing is unchanged", () => {
    const start = empty();
    const ops: Op[] = [
      { t: "entity.create", entity: line("a") },
      { t: "entity.create", entity: line("b") },
      { t: "entity.delete", id: "ghost" }, // fails
    ];
    expect(code(() => applyOps(start, ops))).toBe("NOT_FOUND");
    expect([...start.entities.ids()]).toHaveLength(0);
  });
});

/** Run fn and return the OpError it throws (fails the test if it doesn't throw one). */
const errorOf = (fn: () => unknown): OpError => {
  try {
    fn();
  } catch (e) {
    if (e instanceof OpError) return e;
    throw e;
  }
  throw new Error("expected an OpError");
};

describe("errors are machine-readable", () => {
  it("say which entity and which field failed", () => {
    const doc = applyOp(empty(), {
      t: "entity.create",
      entity: { id: "c", type: "circle", layerId: DEFAULT_LAYER_ID, c: [0, 0], r: 5 },
    }).doc;
    const err = errorOf(() => applyOp(doc, { t: "entity.patch", id: "c", set: { r: -1 } }));
    expect(err.toJSON()).toMatchObject({
      code: "INVALID",
      details: { entityId: "c", path: ["r"] },
    });
  });

  it("name the missing entity", () => {
    const err = errorOf(() => applyOp(empty(), { t: "entity.delete", id: "ghost" }));
    expect(err.toJSON()).toMatchObject({ code: "NOT_FOUND", details: { entityId: "ghost" } });
  });

  it("serialise to plain JSON", () => {
    const err = errorOf(() => applyOp(empty(), { t: "entity.delete", id: "ghost" }));
    expect(JSON.parse(JSON.stringify(err))).toEqual(err.toJSON());
  });
});

describe("layer ops", () => {
  const layer = (id: string, name = id) => newLayer(id, name, { color: aci(1) });
  const withLayer = (id = "walls") => applyOp(empty(), { t: "layer.create", layer: layer(id) }).doc;

  it("create adds the layer at the end of the order; its inverse deletes it", () => {
    const { doc, inverse } = applyOp(empty(), { t: "layer.create", layer: layer("walls") });
    expect(doc.layers.walls).toEqual(layer("walls"));
    expect(doc.layerOrder).toEqual([DEFAULT_LAYER_ID, "walls"]);
    expect(inverse).toEqual({ t: "layer.delete", id: "walls" });
  });

  it("rejects a duplicate id, and a duplicate name ignoring case (as in DXF)", () => {
    expect(
      errorOf(() => applyOp(withLayer(), { t: "layer.create", layer: layer("walls") })).code,
    ).toBe("ALREADY_EXISTS");
    const err = errorOf(() =>
      applyOp(withLayer(), { t: "layer.create", layer: layer("w2", "WALLS") }),
    );
    expect(err.toJSON()).toMatchObject({ code: "ALREADY_EXISTS", details: { path: ["name"] } });
  });

  it("delete's inverse restores the layer at its original position", () => {
    let doc = withLayer("a");
    doc = applyOp(doc, { t: "layer.create", layer: layer("b") }).doc;
    const { doc: without, inverse } = applyOp(doc, { t: "layer.delete", id: "a" });
    expect(without.layerOrder).toEqual([DEFAULT_LAYER_ID, "b"]);
    expect(applyOp(without, inverse).doc).toEqual(doc);
  });

  it("refuses to delete the default layer", () => {
    const err = errorOf(() => applyOp(empty(), { t: "layer.delete", id: DEFAULT_LAYER_ID }));
    expect(err.code).toBe("INVALID");
  });

  it("refuses to delete a layer that entities still use, and names one of them", () => {
    const doc = applyOp(withLayer(), {
      t: "entity.create",
      entity: { ...line("x"), layerId: "walls" },
    }).doc;
    const err = errorOf(() => applyOp(doc, { t: "layer.delete", id: "walls" }));
    expect(err.toJSON()).toMatchObject({
      code: "IN_USE",
      details: { layerId: "walls", entityId: "x" },
    });
  });

  it("patch changes fields and its inverse restores them", () => {
    const start = withLayer();
    const { doc, inverse } = applyOp(start, {
      t: "layer.patch",
      id: "walls",
      set: { visible: false, name: "Walls" },
    });
    expect(doc.layers.walls).toMatchObject({ visible: false, name: "Walls" });
    expect(applyOp(doc, inverse).doc).toEqual(start);
  });

  it("patch refuses the id, unknown fields, and a name another layer already has", () => {
    const start = applyOp(withLayer(), { t: "layer.create", layer: layer("dims") }).doc;
    const code2 = (set: Record<string, unknown>) =>
      errorOf(() => applyOp(start, { t: "layer.patch", id: "walls", set })).code;
    expect(code2({ id: "z" })).toBe("INVALID");
    expect(code2({ colour: "red" })).toBe("INVALID");
    expect(code2({ name: "DIMS" })).toBe("ALREADY_EXISTS");
  });

  it("an entity can be moved to an existing layer, never to a missing one", () => {
    const doc = applyOp(withLayer(), { t: "entity.create", entity: line("x") }).doc;
    const moved = applyOp(doc, { t: "entity.patch", id: "x", set: { layerId: "walls" } }).doc;
    expect(moved.entities.get("x")?.layerId).toBe("walls");
    expect(code(() => applyOp(doc, { t: "entity.patch", id: "x", set: { layerId: "nope" } }))).toBe(
      "INVALID",
    );
  });
});
