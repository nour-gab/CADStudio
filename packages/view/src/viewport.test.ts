import { describe, expect, it } from "vitest";
import { createCamera } from "./camera";
import { Viewport } from "./viewport";

const newViewport = (opts?: ConstructorParameters<typeof Viewport>[1]) =>
  new Viewport(createCamera(800, 600), opts);

describe("Viewport", () => {
  it("notifies subscribers when the camera changes, until they unsubscribe", () => {
    const vp = newViewport();
    const zooms: number[] = [];
    const off = vp.subscribe((c) => zooms.push(c.zoom));
    vp.zoomAt([400, 300], 2);
    vp.zoomAt([400, 300], 2);
    off();
    vp.zoomAt([400, 300], 2);
    expect(zooms).toEqual([2, 4]);
    expect(vp.camera.zoom).toBe(8);
  });

  it("pans, resizes and fits", () => {
    const vp = newViewport();
    vp.setSize(1000, 500);
    expect([vp.camera.width, vp.camera.height]).toEqual([1000, 500]);
    vp.panBy(100, 0);
    expect(vp.camera.cx).toBe(-100);
    vp.fit({ minX: 0, minY: 0, maxX: 10, maxY: 10 }, 0);
    expect([vp.camera.cx, vp.camera.cy]).toEqual([5, 5]);
  });

  it("does not notify for no-ops or junk input (no wasted redraws)", () => {
    const vp = newViewport();
    let calls = 0;
    vp.subscribe(() => calls++);
    vp.panBy(0, 0);
    vp.zoomAt([400, 300], 1);
    vp.zoomAt([400, 300], Number.NaN);
    vp.setSize(800, 600);
    vp.fit({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
    expect(calls).toBe(0);
  });

  it("a throwing subscriber does not starve the others", () => {
    const errors: unknown[] = [];
    const vp = newViewport({ onListenerError: (e) => errors.push(e) });
    const seen: number[] = [];
    vp.subscribe(() => {
      throw new Error("boom");
    });
    vp.subscribe((c) => seen.push(c.zoom));
    vp.zoomAt([400, 300], 2);
    expect(seen).toEqual([2]);
    expect(vp.camera.zoom).toBe(2);
    expect(errors).toHaveLength(1);
  });

  it("refuses an invalid starting camera", () => {
    expect(() => new Viewport({ ...createCamera(800, 600), zoom: Number.NaN })).toThrow(RangeError);
  });
});
