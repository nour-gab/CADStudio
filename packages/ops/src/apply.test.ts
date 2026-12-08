import {
  createDrawing,
  DEFAULT_LAYER_ID,
  type Drawing,
  type Entity,
  type Line,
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
    expect(doc.entities.a).toEqual(line("a"));
    expect(inverse).toEqual({ t: "entity.delete", id: "a" });
  });

  it("does not mutate the input drawing", () => {
    const before = empty();
    applyOp(before, { t: "entity.create", entity: line("a") });
    expect(Object.keys(before.entities)).toHaveLength(0);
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
    expect(doc.entities.a).toBeUndefined();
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
    expect((doc.entities.a as Line).b).toEqual([20, 5]);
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
      set: { style: { color: "red" } },
    });
    expect((styled.doc.entities.a as Line).style).toEqual({ color: "red" });
    expect(styled.inverse).toEqual({ t: "entity.patch", id: "a", set: { style: null } });

    const removed = applyOp(styled.doc, styled.inverse);
    expect("style" in (removed.doc.entities.a as Line)).toBe(false);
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
    expect(Object.keys(doc.entities)).toEqual(["a"]);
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
    expect(Object.keys(start.entities)).toHaveLength(0);
  });
});
