import {
  add,
  nearlyEqual,
  reflection,
  rotation,
  scaling,
  translation,
  type Vec2,
} from "@cadweb/geometry";
import { describe, expect, it } from "vitest";
import { defaultRegistry } from "./default-registry";
import { lineKind } from "./entities/line";
import { createRegistry } from "./registry";
import type { Arc, Circle, Ellipse, Line, Polyline } from "./schema";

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

describe("transform", () => {
  const shift = translation([0, 0], [100, 50]);

  it("moves a line's endpoints", () => {
    expect(defaultRegistry.transform(line, shift)).toEqual({ a: [100, 50], b: [110, 50] });
  });

  it("moves a circle's centre; a scale scales its radius; a non-uniform scale throws", () => {
    expect(defaultRegistry.transform(circle, shift)).toEqual({ c: [105, 55], r: 3 });
    expect(defaultRegistry.transform(circle, scaling(2))).toEqual({ c: [10, 10], r: 6 });
    const squash = { point: (p: Vec2): Vec2 => [p[0] * 2, p[1]], linear: [2, 0, 0, 1] as const };
    expect(() => defaultRegistry.transform(circle, squash)).toThrow(/non-uniform/);
  });

  const arc: Arc = {
    id: "a",
    type: "arc",
    layerId: "x",
    c: [0, 0],
    r: 1,
    start: 0,
    end: Math.PI / 2,
  };
  const ends = (e: Arc): Vec2[] =>
    defaultRegistry
      .snapPoints(e)
      .filter((s) => s.kind === "endpoint")
      .map((s) => s.point);

  it("rotates an arc: its ends land on the rotated ends", () => {
    const moved = { ...arc, ...defaultRegistry.transform(arc, rotation(Math.PI / 2)) } as Arc;
    const [a, b] = ends(moved) as [Vec2, Vec2];
    expect(nearlyEqual(a, [0, 1]) && nearlyEqual(b, [-1, 0])).toBe(true);
  });

  it("mirrors an arc into the mirrored quarter, still counter-clockwise", () => {
    const flipped = {
      ...arc,
      ...defaultRegistry.transform(arc, reflection([0, 0], [0, 1])),
    } as Arc;
    // the quarter (1,0)→(0,1) mirrored across the y axis is (0,1)→(-1,0) run CCW
    const [a, b] = ends(flipped) as [Vec2, Vec2];
    expect(nearlyEqual(a, [0, 1]) && nearlyEqual(b, [-1, 0])).toBe(true);
    expect(defaultRegistry.hitTest(flipped, [-Math.SQRT1_2, Math.SQRT1_2], 1e-9)).toBe(true);
    expect(defaultRegistry.hitTest(flipped, [Math.SQRT1_2, Math.SQRT1_2], 0.1)).toBe(false);
  });

  it("mirrors a half ellipse onto the mirrored half", () => {
    const e: Ellipse = {
      id: "e",
      type: "ellipse",
      layerId: "x",
      c: [0, 0],
      major: [2, 0],
      ratio: 0.5,
      start: 0,
      end: Math.PI,
    };
    const m = { ...e, ...defaultRegistry.transform(e, reflection([0, 0], [1, 0])) } as Ellipse;
    expect(defaultRegistry.hitTest(m, [0, -1], 1e-9)).toBe(true); // the top half went to the bottom
    expect(defaultRegistry.hitTest(m, [0, 1], 0.1)).toBe(false);
  });

  it("negates a polyline's bulges under a mirror", () => {
    const p: Polyline = { ...square, bulges: [1, 0, 0, 0] };
    expect(defaultRegistry.transform(p, reflection([0, 0], [1, 0]))).toMatchObject({
      bulges: [-1, 0, 0, 0],
    });
  });

  it("moves every polyline vertex", () => {
    const patch = defaultRegistry.transform(square, shift) as Partial<Polyline>;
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

describe("wide polylines (Step 25)", () => {
  const wide: Polyline = {
    id: "w",
    type: "polyline",
    layerId: "x",
    closed: false,
    pts: [
      [0, 0],
      [10, 0],
      [20, 0],
    ],
    widths: [
      [2, 2],
      [2, 0],
      [0, 0],
    ],
  };
  it("fills: one outline per wide piece, ± half the width, tapering to a point", () => {
    const [f1, f2] = defaultRegistry.fills(wide);
    expect(f1).toEqual([
      [0, 1],
      [10, 1],
      [10, -1],
      [0, -1],
    ]);
    expect(f2?.slice(0, 2)).toEqual([
      [10, 1],
      [20, 0],
    ]);
    expect(defaultRegistry.fills(square)).toEqual([]);
    expect(defaultRegistry.fills(line)).toEqual([]);
  });
  it("bounds include the fill; a uniform scale scales the widths, a mirror keeps them", () => {
    expect(defaultRegistry.bounds(wide)).toEqual({ minX: -1, minY: -1, maxX: 21, maxY: 1 });
    expect(defaultRegistry.transform(wide, scaling(3))).toMatchObject({
      widths: [
        [6, 6],
        [6, 0],
        [0, 0],
      ],
    });
    expect(defaultRegistry.transform(wide, reflection([0, 0], [1, 0]))).toMatchObject({
      widths: wide.widths,
    });
  });
});
