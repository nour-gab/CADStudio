import type { BBox, Vec2 } from "@cadweb/geometry";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type Camera,
  clampZoom,
  createCamera,
  fitBounds,
  isValidCamera,
  MAX_ZOOM,
  MIN_ZOOM,
  maxZoomAt,
  panByScreen,
  pixelSize,
  resizeCamera,
  screenToWorld,
  visibleBounds,
  worldToScreen,
  zoomAt,
} from "./camera";

const cam = (over: Partial<Camera> = {}): Camera => ({ ...createCamera(800, 600), ...over });

/** UTM-like coordinates in millimetres: easting 500 km, northing 4,200 km. */
const SURVEY: Vec2 = [5e8, 4.2e9];

describe("camera: examples", () => {
  it("puts the camera centre in the middle of the screen", () => {
    expect(worldToScreen(cam({ cx: 10, cy: 20 }), [10, 20])).toEqual([400, 300]);
  });

  it("flips y: higher in the world means higher on screen (smaller screen y)", () => {
    const c = cam();
    expect(worldToScreen(c, [0, 100])[1]).toBeLessThan(worldToScreen(c, [0, 0])[1]);
    expect(worldToScreen(c, [0, 100])).toEqual([400, 200]);
  });

  it("scales by zoom, and converts back", () => {
    expect(worldToScreen(cam({ zoom: 2 }), [10, 0])).toEqual([420, 300]);
    expect(screenToWorld(cam({ zoom: 2 }), [420, 300])).toEqual([10, 0]);
  });

  it("pixelSize is world units per pixel", () => {
    expect(pixelSize(cam({ zoom: 4 }))).toBe(0.25);
  });

  it("panning drags the drawing with the cursor", () => {
    const c = cam();
    const w = screenToWorld(c, [100, 100]);
    expect(worldToScreen(panByScreen(c, 50, 30), w)).toEqual([150, 130]);
  });

  it("zooming in doubles pixels per world unit", () => {
    expect(zoomAt(cam(), [400, 300], 2).zoom).toBe(2);
  });

  it("resizing keeps the same world point in the centre", () => {
    const c = resizeCamera(cam({ cx: 5, cy: 6 }), 1000, 500);
    expect(screenToWorld(c, [500, 250])).toEqual([5, 6]);
  });

  it("visibleBounds covers exactly what the screen shows", () => {
    expect(visibleBounds(cam({ zoom: 2 }))).toEqual({
      minX: -200,
      minY: -150,
      maxX: 200,
      maxY: 150,
    });
  });
});

describe("zoom limits follow precision, not a fixed range", () => {
  it("has wide sanity bounds near the origin", () => {
    expect(clampZoom(1e12)).toBe(MAX_ZOOM);
    expect(clampZoom(1e-12)).toBe(MIN_ZOOM);
    expect(zoomAt(cam({ zoom: MAX_ZOOM }), [400, 300], 10).zoom).toBe(MAX_ZOOM);
  });

  it("near survey coordinates, the limit is where pixels stop being distinct", () => {
    expect(maxZoomAt(SURVEY)).toBeCloseTo(1 / (1e-11 * 4.2e9));
    const c = zoomAt(cam({ cx: SURVEY[0], cy: SURVEY[1] }), [400, 300], 1e9);
    expect(c.zoom).toBe(maxZoomAt(SURVEY)); // ~24 px per mm: a 1 mm detail is 24 px wide
    expect(isValidCamera(c)).toBe(true);
  });

  it("at the limit, 1/1000 px steps are still distinct world points", () => {
    const c = cam({ cx: SURVEY[0], cy: SURVEY[1], zoom: maxZoomAt(SURVEY) });
    const ys = [0, 1, 2, 3].map((i) => screenToWorld(c, [400, 300 + i / 1000])[1]);
    expect(new Set(ys).size).toBe(4);
  });

  it("the tutorial's fixed limit (1e4) would not be: clicks snap to the float grid", () => {
    const c = cam({ cx: SURVEY[0], cy: SURVEY[1], zoom: 1e4 });
    // the northing (4.2e9) is the larger coordinate, so it runs out of precision first
    const ys = [0, 1, 2, 3].map((i) => screenToWorld(c, [400, 300 + i / 1000])[1]);
    expect(new Set(ys).size).toBeLessThan(4);
  });
});

describe("invalid input never breaks the camera", () => {
  const c = cam({ cx: 3, zoom: 2 });

  it.each([
    ["pan by NaN", () => panByScreen(c, Number.NaN, 1)],
    ["pan by 0", () => panByScreen(c, 0, 0)],
    ["zoom by NaN", () => zoomAt(c, [1, 1], Number.NaN)],
    ["zoom by 0", () => zoomAt(c, [1, 1], 0)],
    ["zoom by -2", () => zoomAt(c, [1, 1], -2)],
    ["zoom by 1", () => zoomAt(c, [1, 1], 1)],
    ["zoom at a NaN point", () => zoomAt(c, [Number.NaN, 1], 2)],
    ["resize to the same size", () => resizeCamera(c, 800, 600)],
    ["resize to -1", () => resizeCamera(c, -1, 600)],
    ["resize to Infinity", () => resizeCamera(c, Number.POSITIVE_INFINITY, 600)],
    [
      "fit an empty drawing",
      () => fitBounds(c, { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }),
    ],
    ["fit an inverted box", () => fitBounds(c, { minX: 5, minY: 0, maxX: 1, maxY: 1 })],
  ])("%s returns the SAME camera (no redraw)", (_, f) => {
    expect(f()).toBe(c);
  });

  it("a hidden (0 x 0) canvas is still a valid camera", () => {
    const hidden = resizeCamera(c, 0, 0);
    expect(isValidCamera(hidden)).toBe(true);
    expect(isValidCamera(fitBounds(hidden, { minX: 0, minY: 0, maxX: 10, maxY: 10 }))).toBe(true);
  });

  it("createCamera requires a real size", () => {
    expect(() => createCamera(Number.NaN, 600)).toThrow(RangeError);
    expect(() => createCamera(-1, 600)).toThrow(RangeError);
  });
});

describe("fitBounds", () => {
  it("centres and scales a box to fill the screen minus padding", () => {
    const c = fitBounds(cam(), { minX: 0, minY: 0, maxX: 100, maxY: 50 }, 50);
    expect([c.cx, c.cy]).toEqual([50, 25]);
    expect(c.zoom).toBe(7); // width limited: (800 - 100) / 100
  });

  it("copes with a zero-height box (a horizontal line)", () => {
    const c = fitBounds(cam(), { minX: 0, minY: 5, maxX: 100, maxY: 5 }, 50);
    expect([c.zoom, c.cy]).toEqual([7, 5]);
  });

  it("copes with a single point: centres on it and keeps the zoom", () => {
    const c = fitBounds(cam({ zoom: 3 }), { minX: 7, minY: 8, maxX: 7, maxY: 8 });
    expect([c.cx, c.cy, c.zoom]).toEqual([7, 8, 3]);
  });
});

// ---------- properties: every error is measured in SCREEN PIXELS, so they hold at any scale ----------

const near = fc.double({ min: -1000, max: 1000, noNaN: true });
const far = fc.double({ min: -5e9, max: 5e9, noNaN: true }); // survey coordinates in mm
const coord = fc.oneof(near, far);

/** Cameras from the origin to survey coordinates, zoom log-uniform and always within limits. */
const arbCamera: fc.Arbitrary<Camera> = fc
  .record({
    cx: coord,
    cy: coord,
    logZoom: fc.double({ min: -6, max: 9, noNaN: true }),
    width: fc.integer({ min: 100, max: 3000 }),
    height: fc.integer({ min: 100, max: 3000 }),
  })
  .map(({ logZoom, ...c }) => ({ ...c, zoom: clampZoom(10 ** logZoom, [c.cx, c.cy]) }));

const arbScreen = (c: Camera): fc.Arbitrary<Vec2> =>
  fc.tuple(
    fc.double({ min: 0, max: c.width, noNaN: true }),
    fc.double({ min: 0, max: c.height, noNaN: true }),
  );
const withScreen = arbCamera.chain((c) => fc.tuple(fc.constant(c), arbScreen(c)));

const PX = 1e-3; // a thousandth of a pixel
const closePx = (a: Vec2, b: Vec2) => Math.abs(a[0] - b[0]) <= PX && Math.abs(a[1] - b[1]) <= PX;

describe("camera: properties (origin to survey coordinates)", () => {
  it("every generated camera is valid", () => {
    fc.assert(fc.property(arbCamera, (c) => isValidCamera(c)));
  });

  it("screen -> world -> screen returns the same pixel (within 1/1000 px)", () => {
    fc.assert(
      fc.property(withScreen, ([c, s]) => {
        expect(closePx(worldToScreen(c, screenToWorld(c, s)), s)).toBe(true);
      }),
      { numRuns: 1000 },
    );
  });

  it("zoomAt keeps the world point under the cursor under the cursor", () => {
    fc.assert(
      fc.property(withScreen, fc.double({ min: 1e-3, max: 1e3, noNaN: true }), ([c, s], f) => {
        const w = screenToWorld(c, s);
        const z = zoomAt(c, s, f);
        expect(isValidCamera(z)).toBe(true);
        expect(closePx(worldToScreen(z, w), s)).toBe(true);
      }),
      { numRuns: 1000 },
    );
  });

  it("panning moves the picture by exactly the drag distance", () => {
    fc.assert(
      fc.property(
        withScreen,
        fc.integer({ min: -500, max: 500 }),
        fc.integer({ min: -500, max: 500 }),
        ([c, s], dx, dy) => {
          const w = screenToWorld(c, s);
          const p = panByScreen(c, dx, dy);
          fc.pre(p.zoom === c.zoom); // panning to much larger coordinates may lower the zoom limit
          expect(closePx(worldToScreen(p, w), [s[0] + dx, s[1] + dy])).toBe(true);
        },
      ),
    );
  });

  it("the visible bounds' corners land on the screen's corners", () => {
    fc.assert(
      fc.property(arbCamera, (c) => {
        const b = visibleBounds(c);
        expect(closePx(worldToScreen(c, [b.minX, b.maxY]), [0, 0])).toBe(true);
        expect(closePx(worldToScreen(c, [b.maxX, b.minY]), [c.width, c.height])).toBe(true);
      }),
    );
  });

  it("after fitBounds the whole box is on screen", () => {
    fc.assert(
      fc.property(
        arbCamera,
        coord,
        coord,
        fc.double({ min: 1e-3, max: 1e7, noNaN: true }),
        fc.double({ min: 1e-3, max: 1e7, noNaN: true }),
        (c, x, y, w, h) => {
          const box: BBox = { minX: x, minY: y, maxX: x + w, maxY: y + h };
          const fitted = fitBounds(c, box, 20);
          fc.pre(fitted.zoom < maxZoomAt([fitted.cx, fitted.cy])); // not clamped
          const [l, t] = worldToScreen(fitted, [box.minX, box.maxY]);
          const [r, b] = worldToScreen(fitted, [box.maxX, box.minY]);
          expect(l).toBeGreaterThanOrEqual(-PX);
          expect(t).toBeGreaterThanOrEqual(-PX);
          expect(r).toBeLessThanOrEqual(fitted.width + PX);
          expect(b).toBeLessThanOrEqual(fitted.height + PX);
        },
      ),
    );
  });

  it("any sequence of input, junk included, leaves a valid camera", () => {
    const junk = fc.oneof(
      fc.double(), // includes NaN, ±Infinity, -0, huge and tiny values
      fc.integer({ min: -2000, max: 2000 }),
    );
    const action = fc.oneof(
      fc.tuple(fc.constant("pan" as const), junk, junk),
      fc.tuple(fc.constant("zoom" as const), junk, junk, junk),
      fc.tuple(fc.constant("resize" as const), junk, junk),
      fc.tuple(fc.constant("fit" as const), junk, junk, junk, junk),
    );
    fc.assert(
      fc.property(arbCamera, fc.array(action, { maxLength: 30 }), (start, actions) => {
        let c = start;
        for (const a of actions) {
          if (a[0] === "pan") c = panByScreen(c, a[1], a[2]);
          else if (a[0] === "zoom") c = zoomAt(c, [a[1], a[2]], a[3]);
          else if (a[0] === "resize") c = resizeCamera(c, a[1], a[2]);
          else {
            const [, x1, y1, x2, y2] = a;
            c = fitBounds(c, {
              minX: Math.min(x1, x2),
              minY: Math.min(y1, y2),
              maxX: Math.max(x1, x2),
              maxY: Math.max(y1, y2),
            });
          }
          expect(isValidCamera(c), JSON.stringify({ a, c })).toBe(true);
        }
      }),
      { numRuns: 500 },
    );
  });
});
