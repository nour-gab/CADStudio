import { createDrawing, DEFAULT_LAYER_ID, type Entity, EntityStore } from "@cadweb/doc-model";
import { describe, expect, it } from "vitest";
import { arrayEntities, moveEntities } from "./commands";
import { createTestEngine } from "./testkit";

/*
 * The entity store's budget (ADR 0019): a commit costs what it changes, not what the drawing holds.
 * Before the store, one op copied the whole entities object: 2.7 ms per op at 10k entities and
 * growing linearly (≈27 ms at 100k), so grips and ARRAY at 100k would stutter.
 */
const N = 100_000;
const big = (): EntityStore =>
  EntityStore.from(
    Array.from(
      { length: N },
      (_, i): Entity => ({
        id: `e${String(i).padStart(6, "0")}`,
        type: "line",
        layerId: DEFAULT_LAYER_ID,
        a: [i, 0],
        b: [i, 1],
      }),
    ),
  );

const median = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)] as number;

describe("commit budget at 100k entities", () => {
  it("a single-entity commit takes ≤ 5 ms (median of 50)", () => {
    const engine = createTestEngine({ drawing: { ...createDrawing("d"), entities: big() } });
    const times: number[] = [];
    for (let i = 0; i < 50; i++) {
      const t0 = performance.now();
      engine.execute(
        moveEntities({ ids: [`e${String(i).padStart(6, "0")}`], from: [0, 0], to: [1, 1] }),
      );
      times.push(performance.now() - t0);
    }
    expect(engine.doc.entities.size).toBe(N);
    expect(median(times)).toBeLessThan(5);
  });

  it("ARRAY of 100 × 100 is one commit of ≤ 150 ms (best of 3), and one undo", () => {
    const engine = createTestEngine({ drawing: { ...createDrawing("d"), entities: big() } });
    const items = Array.from({ length: 10_000 }, (_, k) => ({
      to: [(k % 100) * 3, Math.floor(k / 100) * 3] as [number, number],
      angle: 0,
    })).slice(1);
    const times: number[] = [];
    for (let run = 0; run < 3; run++) {
      const t0 = performance.now();
      engine.execute(arrayEntities({ ids: ["e000000"], base: [0, 0], items }));
      times.push(performance.now() - t0);
      expect(engine.doc.entities.size).toBe(N + 9_999);
      engine.undo();
    }
    expect(engine.doc.entities.size).toBe(N);
    expect(Math.min(...times)).toBeLessThan(150);
  });
});
