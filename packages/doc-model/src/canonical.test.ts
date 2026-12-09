import { describe, expect, it } from "vitest";
import {
  canonicalJson,
  combineHash,
  entitySum,
  hashDrawing,
  metaHash,
  updateEntitySum,
} from "./canonical";
import { createDrawing } from "./drawing";
import { DEFAULT_LAYER_ID, type Entity } from "./schema";

const line = (id: string, x: number): Entity => ({
  id,
  type: "line",
  layerId: DEFAULT_LAYER_ID,
  a: [x, 0],
  b: [x + 1, 1],
});

describe("canonicalJson", () => {
  it("ignores object key order", () => {
    expect(canonicalJson({ b: 1, a: { d: 4, c: 3 } })).toBe(
      canonicalJson({ a: { c: 3, d: 4 }, b: 1 }),
    );
  });

  it("keeps array order (order is meaningful in arrays)", () => {
    expect(canonicalJson([1, 2])).not.toBe(canonicalJson([2, 1]));
  });
});

describe("hashDrawing", () => {
  it("is the same for equal drawings, whatever order entities were inserted in", () => {
    const a = createDrawing("d");
    a.entities.x = line("x", 0);
    a.entities.y = line("y", 5);
    const b = createDrawing("d");
    b.entities.y = line("y", 5);
    b.entities.x = line("x", 0);
    expect(hashDrawing(a)).toBe(hashDrawing(b));
  });

  it("changes when anything changes", () => {
    const a = createDrawing("d");
    a.entities.x = line("x", 0);
    const b = createDrawing("d");
    b.entities.x = line("x", 0.000001);
    expect(hashDrawing(a)).not.toBe(hashDrawing(b));
  });

  it("is a fixed-width hex string", () => {
    expect(hashDrawing(createDrawing("d"))).toMatch(/^[0-9a-f]{14}$/);
  });
});

describe("incremental hashing", () => {
  it("updating the running sum after an edit gives the same hash as hashing from scratch", () => {
    const before = createDrawing("d");
    before.entities.x = line("x", 0);
    before.entities.y = line("y", 5);
    const after = createDrawing("d");
    after.entities.x = line("x", 9); // edited
    after.entities.z = line("z", 2); // created; y deleted
    const sum = updateEntitySum(entitySum(before.entities), before, after, ["x", "y", "z"]);
    expect(combineHash(metaHash(after), sum)).toBe(hashDrawing(after));
  });

  it("a layer change alters the hash even when no entity changed", () => {
    const a = createDrawing("d");
    const b = createDrawing("d");
    (b.layers[DEFAULT_LAYER_ID] as { visible: boolean }).visible = false;
    expect(hashDrawing(a)).not.toBe(hashDrawing(b));
  });
});
