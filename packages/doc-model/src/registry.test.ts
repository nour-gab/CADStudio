import { add, nearlyEqual, type Vec2 } from "@cadweb/geometry";
import { describe, expect, it } from "vitest";
import { defaultRegistry } from "./default-registry";
import { lineKind } from "./entities/line";
import { createRegistry } from "./registry";
import type { Circle, Line, Polyline } from "./schema";

const line: Line = { id: "l", type: "line", layerId: "x", a: [0, 0], b: [10, 0] };
const circle: Circle = { id: "c", type: "circle", layerId: "x", c: [5, 5], r: 3 };
const square: Polyline = {
  id: "p",
  type: "polyline",
  layerId: "x",
  closed: true,
  pts: [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
  ],
};

describe("bounds", () => {
  it("line", () =>
    expect(defaultRegistry.bounds(line)).toEqual({ minX: 0, minY: 0, maxX: 10, maxY: 0 }));
  it("circle", () =>
    expect(defaultRegistry.bounds(circle)).toEqual({ minX: 2, minY: 2, maxX: 8, maxY: 8 }));
  it("polyline", () =>
    expect(defaultRegistry.bounds(square)).toEqual({ minX: 0, minY: 0, maxX: 10, maxY: 10 }));
});

describe("hitTest", () => {
  it("line: near hits, far misses", () => {
    expect(defaultRegistry.hitTest(line, [5, 0.4], 0.5)).toBe(true);
    expect(defaultRegistry.hitTest(line, [5, 2], 0.5)).toBe(false);
  });

  it("circle: hits the ring, not the middle", () => {
    expect(defaultRegistry.hitTest(circle, [8, 5], 0.1)).toBe(true); // on the ring
    expect(defaultRegistry.hitTest(circle, [5, 5], 0.1)).toBe(false); // centre is not the outline
  });

  it("closed polyline: the closing edge counts", () => {
    expect(defaultRegistry.hitTest(square, [0, 5], 0.1)).toBe(true); // left edge = closing segment
  });

  it("open polyline: no closing edge", () => {
    expect(defaultRegistry.hitTest({ ...square, closed: false }, [0, 5], 0.1)).toBe(false);
  });
});

describe("mapPoints (rigid motion)", () => {
  const shift = (p: Vec2): Vec2 => add(p, [100, 50]);

  it("moves a line's endpoints", () => {
    expect(defaultRegistry.mapPoints(line, shift)).toEqual({ a: [100, 50], b: [110, 50] });
  });

  it("moves a circle's centre and leaves the radius out of the patch", () => {
    const patch = defaultRegistry.mapPoints(circle, shift) as Partial<Circle>;
    expect(patch).toEqual({ c: [105, 55] });
    expect("r" in patch).toBe(false);
  });

  it("moves every polyline vertex", () => {
    const patch = defaultRegistry.mapPoints(square, shift) as Partial<Polyline>;
    expect(patch.pts?.every((p, i) => nearlyEqual(p, add(square.pts[i] as Vec2, [100, 50])))).toBe(
      true,
    );
  });
});

describe("createRegistry", () => {
  it("throws on an unknown entity type", () => {
    const bogus = { ...line, type: "banana" } as unknown as Line;
    expect(() => defaultRegistry.bounds(bogus)).toThrow(/Unknown entity type/);
  });

  it("throws if the same kind is registered twice", () => {
    expect(() => createRegistry([lineKind, lineKind])).toThrow(/already registered/);
  });
});

describe("registry contract: hits never contradict bounds", () => {
  // A future kind (arc, ellipse...) whose geometry rounds badly must still agree with its bounds,
  // because the spatial index's broad phase only looks at bounds.
  const sloppy = createRegistry([
    { ...lineKind, distance: () => 0, intersectsBox: () => true }, // claims to touch everything
  ]);

  it("hitTest is false outside the bounds grown by the tolerance", () => {
    expect(sloppy.hitTest(line, [50, 50], 1)).toBe(false);
    expect(sloppy.hitTest(line, [5, 0.5], 1)).toBe(true);
  });

  it("intersectsBox is false when the bounds don't overlap the box", () => {
    expect(sloppy.intersectsBox(line, { minX: 20, minY: 20, maxX: 30, maxY: 30 })).toBe(false);
  });
});
