import {
  type Camera,
  clampZoom,
  createCamera,
  MAX_ZOOM,
  MIN_ZOOM,
  screenToWorld,
} from "@cadweb/view";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { GRID_MAX_PX, GRID_MIN_PX, gridLines, gridSpacing } from "./grid";

const at = (zoom: number, extra: Partial<Camera> = {}): Camera => ({
  ...createCamera(800, 600),
  zoom,
  ...extra,
});

describe("gridSpacing", () => {
  it("keeps the user's grid size when its lines are comfortably apart", () => {
    expect(gridSpacing(at(2), 10)).toBe(10); // 20 px apart
  });
  it("coarsens when zoomed out so lines never smear together", () => {
    // 10 units at zoom 0.1 is 1 px apart. x10 = 10 px (still < 12). x10 again = 100 px: fine.
    expect(gridSpacing(at(0.1), 10)).toBe(1000);
  });
  it("refines when zoomed in, exactly (1 and 0.1, not 0.9999999)", () => {
    expect(gridSpacing(at(50), 10)).toBe(1); // 500 px -> 50 px
    expect(gridSpacing(at(500), 10)).toBe(0.1);
    // 10 * 10 ** -6 is 0.000009999999999999999: small spacings are divided, not multiplied
    expect(gridSpacing(at(2e6), 10)).toBe(0.00001);
  });
  it("has no grid for a size that is not a positive finite number", () => {
    for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY])
      expect(gridSpacing(at(1), bad)).toBeNull();
  });

  it("always lands in the window, in powers of ten, at every zoom the camera allows", () => {
    fc.assert(
      fc.property(
        fc.double({ min: MIN_ZOOM, max: MAX_ZOOM, noNaN: true }),
        fc.constantFrom(0.5, 1, 2.5, 10, 25, 1e-6, 1e6),
        (zoom, base) => {
          const s = gridSpacing(at(zoom), base) as number;
          expect(s * zoom).toBeGreaterThanOrEqual(GRID_MIN_PX * (1 - 1e-12));
          expect(s * zoom).toBeLessThanOrEqual(GRID_MAX_PX * (1 + 1e-12));
          const steps = Math.log10(s / base);
          expect(Math.abs(steps - Math.round(steps))).toBeLessThan(1e-9);
        },
      ),
      { numRuns: 2000 },
    );
  });
});

describe("gridLines", () => {
  it("puts lines at multiples of the spacing, every 10th one major", () => {
    // 800 x 600 at zoom 1 centred on 0: x from -400 to 400, spacing 100
    const { vertical, horizontal } = gridLines(at(1), 100);
    expect(vertical.map((l) => l.at)).toEqual([0, 100, 200, 300, 400, 500, 600, 700, 800]);
    expect(vertical.filter((l) => l.major).map((l) => l.at)).toEqual([400]); // world x = 0
    // spacing 10: lines at x = -400..400, majors every 100 units (world 0, ±100, ...)
    const fine = gridLines(at(1), 10)
      .vertical.filter((l) => l.major)
      .map((l) => l.at);
    expect(fine).toEqual([0, 100, 200, 300, 400, 500, 600, 700, 800]);
    // in world order (bottom to top), so screen y goes down: 600 is world y = -300
    expect(horizontal.map((l) => l.at)).toEqual([600, 500, 400, 300, 200, 100, 0]);
  });

  it("every line is at world i * spacing exactly, on screen, and their number is bounded", () => {
    fc.assert(
      fc.property(
        fc.double({ min: -1e9, max: 1e9, noNaN: true }),
        fc.double({ min: -1e9, max: 1e9, noNaN: true }),
        fc.double({ min: 1e-6, max: 1e3, noNaN: true }),
        fc.constantFrom(1, 10, 25),
        (cx, cy, z, base) => {
          // only cameras the app can have: Step 8 caps the zoom where pixels lose precision
          const zoom = clampZoom(z, [cx, cy]);
          const camera = at(zoom, { cx, cy });
          const s = gridSpacing(camera, base) as number;
          const { vertical, horizontal } = gridLines(camera, s);
          expect(vertical.length).toBeLessThanOrEqual(800 / GRID_MIN_PX + 2);
          expect(horizontal.length).toBeLessThanOrEqual(600 / GRID_MIN_PX + 2);
          for (const l of vertical) {
            expect(l.at).toBeGreaterThanOrEqual(-1e-6);
            expect(l.at).toBeLessThanOrEqual(800 + 1e-6);
            const i = screenToWorld(camera, [l.at, 0])[0] / s;
            // back from screen to world: within float noise of an integer multiple
            expect(Math.abs(i - Math.round(i))).toBeLessThan(1e-3);
          }
        },
      ),
      { numRuns: 1000 },
    );
  });
});
