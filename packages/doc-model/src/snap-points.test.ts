import { distanceToPrimitive, type Vec2 } from "@cadweb/geometry";
import { describe, expect, it } from "vitest";
import { defaultRegistry as reg } from "./default-registry";
import type { Circle, Line, Polyline } from "./schema";

const line: Line = { id: "l", type: "line", layerId: "x", a: [0, 0], b: [10, 0] };
const circle: Circle = { id: "c", type: "circle", layerId: "x", c: [5, 5], r: 3 };
const triangle = (closed: boolean): Polyline => ({
  id: "p",
  type: "polyline",
  layerId: "x",
  closed,
  pts: [
    [0, 0],
    [10, 0],
    [10, 10],
  ],
});

describe("snapPoints", () => {
  it("line: two endpoints and a midpoint", () => {
    expect(reg.snapPoints(line)).toEqual([
      { point: [0, 0], kind: "endpoint" },
      { point: [10, 0], kind: "endpoint" },
      { point: [5, 0], kind: "midpoint" },
    ]);
  });

  it("circle: the centre and four quadrants (0°, 90°, 180°, 270°)", () => {
    expect(reg.snapPoints(circle)).toEqual([
      { point: [5, 5], kind: "center" },
      { point: [8, 5], kind: "quadrant" },
      { point: [5, 8], kind: "quadrant" },
      { point: [2, 5], kind: "quadrant" },
      { point: [5, 2], kind: "quadrant" },
    ]);
  });

  it("polyline: every vertex, plus one midpoint per segment (closing segment when closed)", () => {
    const kinds = (e: Polyline) => reg.snapPoints(e).map((s) => s.kind);
    expect(kinds(triangle(false))).toEqual([
      "endpoint",
      "endpoint",
      "endpoint",
      "midpoint",
      "midpoint",
    ]);
    expect(kinds(triangle(true))).toEqual([
      "endpoint",
      "endpoint",
      "endpoint",
      "midpoint",
      "midpoint",
      "midpoint",
    ]);
  });
});

describe("primitives", () => {
  it("line: one segment; circle: one circle; polyline: one segment per edge, in order", () => {
    expect(reg.primitives(line)).toEqual([{ kind: "segment", a: [0, 0], b: [10, 0] }]);
    expect(reg.primitives(circle)).toEqual([{ kind: "circle", c: [5, 5], r: 3 }]);
    expect(reg.primitives(triangle(false))).toHaveLength(2);
    expect(reg.primitives(triangle(true)).at(-1)).toEqual({
      kind: "segment",
      a: [10, 10],
      b: [0, 0],
    });
  });

  it("an entity's distance is the distance to its nearest primitive", () => {
    for (const e of [line, circle, triangle(true), triangle(false)])
      for (const p of [
        [3, 4],
        [-2, 7],
        [10, 10],
        [5, 5],
      ] as Vec2[])
        expect(reg.distance(e, p)).toBeCloseTo(
          Math.min(...reg.primitives(e).map((q) => distanceToPrimitive(p, q))),
          12,
        );
  });
});
