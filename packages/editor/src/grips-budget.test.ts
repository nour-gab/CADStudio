import {
  createDrawing,
  DEFAULT_LAYER_ID,
  defaultRegistry,
  type Entity,
  EntityStore,
} from "@cadweb/doc-model";
import { createTestEngine } from "@cadweb/engine/testkit";
import { describe, expect, it } from "vitest";
import { Editor } from "./editor";
import { gripPoints } from "./grips";

/* Step 23's budgets: grips for 1,000 selected objects ≤ 4 ms; hover (one pick) at 100k ≤ 2 ms. */
const N = 100_000;
const lines = Array.from(
  { length: N },
  (_, i): Entity => ({
    id: `e${String(i).padStart(6, "0")}`,
    type: "line",
    layerId: DEFAULT_LAYER_ID,
    a: [i % 1000, Math.floor(i / 1000)],
    b: [(i % 1000) + 0.5, Math.floor(i / 1000) + 0.5],
  }),
);
const drawing = { ...createDrawing("d"), entities: EntityStore.from(lines) };
const median = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)] as number;
const time = (fn: () => void, runs = 30) =>
  median(
    Array.from({ length: runs }, () => {
      const t0 = performance.now();
      fn();
      return performance.now() - t0;
    }),
  );

describe("Step 23 budgets", () => {
  it("grips for 1,000 selected objects: ≤ 4 ms (median of 30)", () => {
    const ids = lines.slice(0, 1000).map((e) => e.id);
    expect(gripPoints(drawing, defaultRegistry, ids)).toHaveLength(3000);
    expect(time(() => gripPoints(drawing, defaultRegistry, ids))).toBeLessThan(4);
  });
  it("hover at 100k objects: ≤ 2 ms per mouse move (median of 30)", () => {
    const editor = new Editor({ engine: createTestEngine({ drawing }), gridSize: 0 });
    let i = 0;
    const move = () =>
      editor.pointer({ type: "move", world: [(i++ * 7) % 1000, (i * 3) % 100], pixelSize: 0.05 });
    move();
    expect(editor.hover).not.toBeUndefined();
    expect(time(move)).toBeLessThan(2);
  });
});

describe("Step 24 budget", () => {
  it("the whole drafting arbiter at 100k objects: ≤ 4 ms per mouse move (median of 30)", () => {
    const editor = new Editor({ engine: createTestEngine({ drawing }), gridSize: 0 });
    editor.vars.set("OSMODE", 16383); // every object snap, nearest and apparent included
    editor.vars.set("AUTOSNAP", 63); // polar and object snap tracking on
    editor.typed("_LINE");
    editor.typed("500.25,50.25");
    for (const p of [
      [10, 10],
      [20.5, 20.5],
      [30, 30],
    ] as const) {
      editor.pointer({ type: "move", world: [p[0], p[1]], pixelSize: 0.05 });
      editor.dwell();
    }
    expect(editor.acquired).toHaveLength(3);
    let i = 0;
    const move = () =>
      editor.pointer({ type: "move", world: [(i++ * 7) % 1000, (i * 3) % 100], pixelSize: 0.05 });
    expect(time(move)).toBeLessThan(4);
  });
});

describe("Step 26 budget", () => {
  it("one TRIM pick in quick mode at 100k objects: ≤ 10 ms (median of 30)", () => {
    const editor = new Editor({ engine: createTestEngine({ drawing }), gridSize: 0 });
    editor.typed("_TRIM");
    let i = 0;
    const pick = () => {
      const k = (i++ * 37) % N; // a different line each time: quick mode deletes one nothing cuts
      const p: [number, number] = [(k % 1000) + 0.25, Math.floor(k / 1000) + 0.25];
      editor.pointer({ type: "down", world: p, pixelSize: 0.05 });
    };
    const n = editor.engine.doc.entities.ids().length;
    pick();
    expect(editor.engine.doc.entities.ids().length).toBe(n - 1);
    const ms = time(pick);
    expect(ms).toBeLessThan(10);
  });
});
