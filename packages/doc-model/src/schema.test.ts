import { describe, expect, it } from "vitest";
import { createDrawing, DrawingSchema, drawingToJson } from "./drawing";
import { DEFAULT_LAYER_ID, EntitySchema, type Line } from "./schema";

const line = { id: "e1", type: "line", layerId: DEFAULT_LAYER_ID, a: [0, 0], b: [10, 0] };

describe("EntitySchema", () => {
  it("accepts a valid line", () => {
    expect(EntitySchema.safeParse(line).success).toBe(true);
  });

  it("rejects an unknown type", () => {
    expect(EntitySchema.safeParse({ ...line, type: "banana" }).success).toBe(false);
  });

  it("rejects a circle with zero or negative radius", () => {
    const circle = { id: "c", type: "circle", layerId: "l", c: [0, 0] };
    expect(EntitySchema.safeParse({ ...circle, r: 0 }).success).toBe(false);
    expect(EntitySchema.safeParse({ ...circle, r: -3 }).success).toBe(false);
    expect(EntitySchema.safeParse({ ...circle, r: 3 }).success).toBe(true);
  });

  it("rejects a polyline with fewer than 2 points", () => {
    const pl = { id: "p", type: "polyline", layerId: "l", closed: false };
    expect(EntitySchema.safeParse({ ...pl, pts: [[0, 0]] }).success).toBe(false);
    expect(
      EntitySchema.safeParse({
        ...pl,
        pts: [
          [0, 0],
          [1, 1],
        ],
      }).success,
    ).toBe(true);
  });

  it("rejects NaN and Infinity coordinates", () => {
    expect(EntitySchema.safeParse({ ...line, a: [Number.NaN, 0] }).success).toBe(false);
    expect(EntitySchema.safeParse({ ...line, b: [Number.POSITIVE_INFINITY, 0] }).success).toBe(
      false,
    );
  });

  it("rejects a point with the wrong arity", () => {
    expect(EntitySchema.safeParse({ ...line, a: [1, 2, 3] }).success).toBe(false);
  });
});

describe("createDrawing", () => {
  it("produces a drawing that passes its own schema", () => {
    expect(DrawingSchema.safeParse(drawingToJson(createDrawing("d1"))).success).toBe(true);
  });

  it("starts empty with one default layer", () => {
    const d = createDrawing("d1", "cm");
    expect(d.units).toBe("cm");
    expect(d.entities.size).toBe(0);
    expect(d.layerOrder).toEqual([DEFAULT_LAYER_ID]);
  });
});

describe("strictness everywhere", () => {
  it("rejects an unknown field on a layer instead of silently dropping it", () => {
    const d = createDrawing("d1");
    const layer = { ...d.layers[DEFAULT_LAYER_ID], colour: "red" };
    expect(
      DrawingSchema.safeParse({ ...drawingToJson(d), layers: { [DEFAULT_LAYER_ID]: layer } })
        .success,
    ).toBe(false);
  });

  it("rejects an unknown field on the drawing itself", () => {
    expect(
      DrawingSchema.safeParse({ ...drawingToJson(createDrawing("d1")), unit: "mm" }).success,
    ).toBe(false);
  });
});

describe("negative zero never enters a drawing", () => {
  // JSON.stringify(-0) is "0" in JavaScript but Python writes "-0.0": letting -0 in would make the
  // in-memory state differ from its JSON, and TypeScript and Python hashes differ for one drawing.
  it("is normalised to +0 in points", () => {
    const parsed = EntitySchema.parse({ ...line, a: [-0, 0], b: [3, -0] }) as Line;
    expect(Object.is(parsed.a[0], -0)).toBe(false);
    expect(Object.is(parsed.b[1], -0)).toBe(false);
  });

  it("a parsed entity survives a JSON round trip unchanged", () => {
    const parsed = EntitySchema.parse({ ...line, a: [-0, -0] });
    expect(JSON.parse(JSON.stringify(parsed))).toEqual(parsed);
  });
});
