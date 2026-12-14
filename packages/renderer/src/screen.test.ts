import {
  type BBox,
  bboxContainsPoint,
  distancePointToSegment,
  fromBulge,
  type Primitive,
  type Vec2,
} from "@cadweb/geometry";
import { type Camera, createCamera, worldToScreen } from "@cadweb/view";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  ARC_TOLERANCE_PX,
  CLIP_MARGIN_PX,
  MAX_NATIVE_RADIUS_PX,
  type ScreenShape,
  screenBox,
  toScreen,
} from "./screen";

// 200 x 100 screen, zoom 2, centred on the origin: world (0,0) is pixel (100, 50).
const cam: Camera = { ...createCamera(200, 100), zoom: 2 };
const seg = (a: Vec2, b: Vec2): Primitive => ({ kind: "segment", a, b });
const chain = (pts: Vec2[]): Primitive[] => pts.slice(1).map((p, i) => seg(pts[i] as Vec2, p));
const paths = (shapes: ScreenShape[]) =>
  shapes.map((s) => (s.kind === "path" ? s : null)).filter((s) => s !== null);

/** Distance from p to the nearest drawn segment of the shapes. */
const distToShapes = (p: Vec2, shapes: ScreenShape[]): number => {
  let best = Number.POSITIVE_INFINITY;
  for (const s of paths(shapes)) {
    const pts = s.closed ? [...s.pts, s.pts[0] as Vec2] : s.pts;
    for (let i = 1; i < pts.length; i++)
      best = Math.min(best, distancePointToSegment(p, pts[i - 1] as Vec2, pts[i] as Vec2));
  }
  return best;
};

describe("toScreen: examples", () => {
  it("maps a segment to screen pixels with y flipped", () => {
    expect(toScreen(cam, [seg([0, 0], [10, 10])])).toEqual([
      {
        kind: "path",
        pts: [
          [100, 50],
          [120, 30],
        ],
        closed: false,
      },
    ]);
  });

  it("joins a polyline's segments into one path, and a fully visible closed one stays closed", () => {
    const square: Vec2[] = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
      [0, 0],
    ];
    const [shape, ...rest] = toScreen(cam, chain(square));
    expect(rest).toEqual([]);
    expect(shape).toMatchObject({ kind: "path", closed: true });
    expect(shape?.kind === "path" && shape.pts.length).toBe(4);
    expect(toScreen(cam, chain(square.slice(0, 4)))).toMatchObject([{ closed: false }]);
  });

  it("clips a long wall to the screen: what is handed over is screen-sized", () => {
    // a 50 m wall in mm, seen at 1000 px/mm near its middle: its ends are 2.5e7 px away
    const near: Camera = { ...createCamera(1600, 1000), zoom: 1000, cx: 25_000.37, cy: 0 };
    const [shape] = toScreen(near, [seg([0, 0], [50_000, 0])]);
    expect(shape).toEqual({
      kind: "path",
      pts: [
        [-CLIP_MARGIN_PX, 500],
        [1600 + CLIP_MARGIN_PX, 500],
      ],
      closed: false,
    });
  });

  it("a segment crossing the screen twice splits into two paths", () => {
    // a V whose bottom dips below the screen: in, out, in again
    const v = chain([
      [-40, 0],
      [0, -1000],
      [40, 0],
    ]);
    expect(paths(toScreen(cam, v))).toHaveLength(2);
  });

  it("small circles stay native circles; ones that can't touch the screen are dropped", () => {
    expect(toScreen(cam, [{ kind: "circle", c: [0, 0], r: 5 }])).toEqual([
      { kind: "circle", c: [100, 50], r: 10 },
    ]);
    expect(toScreen(cam, [{ kind: "circle", c: [500, 0], r: 5 }])).toEqual([]);
  });

  it("a huge circle becomes its visible arc, a few points, all on the circle", () => {
    // a 1 km radius circle in mm, its top edge running through the screen at 10 px/mm
    const r = 1e6;
    const camera: Camera = { ...createCamera(800, 600), zoom: 10, cx: 0, cy: r };
    const shapes = toScreen(camera, [{ kind: "circle", c: [0, 0], r }]);
    const pts = paths(shapes).flatMap((s) => s.pts);
    expect(pts.length).toBeGreaterThan(1);
    expect(pts.length).toBeLessThan(50);
    const c = worldToScreen(camera, [0, 0]);
    for (const p of pts) {
      expect(bboxContainsPoint(screenBox(camera), p)).toBe(true);
      // on the circle, up to the clipping of the end chords
      expect(Math.abs(Math.hypot(p[0] - c[0], p[1] - c[1]) - r * 10)).toBeLessThan(1);
    }
  });

  it("a circle whose outline is entirely off screen draws nothing, even if it covers the screen", () => {
    const camera: Camera = { ...createCamera(800, 600), zoom: 10 };
    expect(toScreen(camera, [{ kind: "circle", c: [0, 0], r: 1e6 }])).toEqual([]);
  });
});

const coord = fc.double({ min: -1e4, max: 1e4, noNaN: true });
const pt = fc.tuple(coord, coord) as fc.Arbitrary<Vec2>;
const arbCamera: fc.Arbitrary<Camera> = fc.record({
  cx: fc.double({ min: -1e4, max: 1e4, noNaN: true }),
  cy: fc.double({ min: -1e4, max: 1e4, noNaN: true }),
  zoom: fc.double({ min: 1e-3, max: 1e4, noNaN: true }),
  width: fc.integer({ min: 50, max: 2000 }),
  height: fc.integer({ min: 50, max: 2000 }),
});

describe("toScreen: XLINE and RAY (Step 25)", () => {
  const m = CLIP_MARGIN_PX;
  it("an xline crosses the whole screen box; a ray starts at its base", () => {
    const xl: Primitive = { kind: "infinite", a: [0, 0], b: [1, 0], ray: false };
    expect(paths(toScreen(cam, [xl]))[0]?.pts).toEqual([
      [-m, 50],
      [200 + m, 50],
    ]);
    expect(paths(toScreen(cam, [{ ...xl, ray: true }]))[0]?.pts).toEqual([
      [100, 50],
      [200 + m, 50],
    ]);
  });

  it("draws nothing for a ray pointing away from the screen or a line beside it", () => {
    expect(toScreen(cam, [{ kind: "infinite", a: [200, 0], b: [201, 0], ray: true }])).toEqual([]);
    expect(toScreen(cam, [{ kind: "infinite", a: [0, 500], b: [1, 500], ray: false }])).toEqual([]);
  });
});

describe("toScreen: arcs and ellipses (Step 18)", () => {
  it("a bulge polyline (segment, arc, segment) is one path, every point within the arc tolerance", () => {
    const arc = fromBulge([10, 0], [10, 10], 1); // a half circle bulging right, radius 5
    const shapes = toScreen(cam, [seg([0, 0], [10, 0]), arc, seg([10, 10], [0, 10])]);
    expect(shapes).toHaveLength(1);
    const c = worldToScreen(cam, [10, 5]);
    const pts = paths(shapes)[0]?.pts ?? [];
    const onArc = pts.filter((p) => p[0] > c[0] + 1e-9);
    expect(onArc.length).toBeGreaterThan(5);
    for (const p of onArc)
      expect(Math.abs(Math.hypot(p[0] - c[0], p[1] - c[1]) - 10)).toBeLessThan(1e-9);
    // chord midpoints stray at most the tolerance
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1] as Vec2, pts[i] as Vec2];
      if (a[0] <= c[0] || b[0] <= c[0]) continue;
      const m: Vec2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      expect(10 - Math.hypot(m[0] - c[0], m[1] - c[1])).toBeLessThanOrEqual(
        ARC_TOLERANCE_PX + 1e-9,
      );
    }
  });

  it("an ellipse draws as a closed path through its vertices", () => {
    const e: Primitive = {
      kind: "ellipse",
      c: [0, 0],
      major: [20, 0],
      ratio: 0.5,
      start: 0,
      sweep: 2 * Math.PI,
    };
    const [shape] = toScreen({ ...createCamera(200, 100), zoom: 1 }, [e]);
    expect(shape?.kind === "path" && shape.closed).toBe(true);
  });
});

describe("toScreen: properties", () => {
  it("everything handed over lies inside the screen box (float32-safe at any zoom)", () => {
    fc.assert(
      fc.property(arbCamera, fc.array(pt, { minLength: 2, maxLength: 8 }), (camera, pts) => {
        const box: BBox = screenBox(camera);
        for (const s of toScreen(camera, chain(pts)))
          if (s.kind === "path")
            for (const p of s.pts) expect(bboxContainsPoint(box, p)).toBe(true);
      }),
      { numRuns: 1000 },
    );
  });

  it("nothing visible is lost: every on-screen point of a polyline is on a drawn path", () => {
    fc.assert(
      fc.property(
        arbCamera,
        fc.array(pt, { minLength: 2, maxLength: 8 }),
        fc.nat(),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (camera, pts, i, t) => {
          const k = i % (pts.length - 1);
          const [a, b] = [
            worldToScreen(camera, pts[k] as Vec2),
            worldToScreen(camera, pts[k + 1] as Vec2),
          ];
          const s: Vec2 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
          fc.pre(bboxContainsPoint(screenBox(camera, CLIP_MARGIN_PX - 1), s));
          const scale = 1 + Math.max(...[...a, ...b].map(Math.abs));
          expect(distToShapes(s, toScreen(camera, chain(pts)))).toBeLessThan(1e-9 * scale);
        },
      ),
      { numRuns: 2000 },
    );
  });

  it("a big circle's visible arc stays within the arc tolerance and covers the visible circle", () => {
    fc.assert(
      fc.property(
        fc.double({ min: MAX_NATIVE_RADIUS_PX * 1.01, max: 1e12, noNaN: true }),
        fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }),
        fc.double({ min: -250, max: 250, noNaN: true }),
        fc.double({ min: -250, max: 250, noNaN: true }),
        (rPx, dir, offset, along) => {
          // a circle whose outline passes `offset` px from the screen centre, in direction `dir`
          const camera: Camera = { ...createCamera(800, 600), zoom: 1 };
          const centre: Vec2 = [-(rPx + offset) * Math.cos(dir), -(rPx + offset) * Math.sin(dir)];
          const shapes = toScreen(camera, [{ kind: "circle", c: centre, r: rPx }]);
          const c = worldToScreen(camera, centre);
          const box = screenBox(camera);
          for (const s of paths(shapes))
            for (const p of s.pts) {
              expect(bboxContainsPoint(box, p)).toBe(true);
              // vertices are on the circle; ends clipped at the screen edge lie on a chord, so within
              // the sagitta of it
              const off = Math.hypot(p[0] - c[0], p[1] - c[1]) - rPx;
              expect(Math.abs(off)).toBeLessThanOrEqual(
                ARC_TOLERANCE_PX + 1e-6 * Math.max(1, rPx / 1e6),
              );
            }
          // a point of the circle inside the (slightly shrunk) screen is near a drawn chord
          // `along` px along the circle from its point nearest the screen centre: on screen by construction
          const theta = Math.atan2(-c[1] + 300, -c[0] + 400) + along / rPx;
          const q: Vec2 = [c[0] + rPx * Math.cos(theta), c[1] + rPx * Math.sin(theta)];
          fc.pre(bboxContainsPoint(screenBox(camera, -2), q));
          expect(distToShapes(q, shapes)).toBeLessThanOrEqual(ARC_TOLERANCE_PX + 1e-3);
        },
      ),
      { numRuns: 1000 },
    );
  });
});
