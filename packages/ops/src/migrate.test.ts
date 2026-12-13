import { DEFAULT_LAYER_ID, hashDrawing, migrateDrawing, migrateOpV1 } from "@cadweb/doc-model";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { applyOps } from "./apply";
import type { Op } from "./op";

const v1Empty = {
  id: "d",
  units: "mm",
  schemaVersion: 1,
  entities: {},
  layers: {
    [DEFAULT_LAYER_ID]: {
      id: DEFAULT_LAYER_ID,
      name: "0",
      color: "#ffffff",
      visible: true,
      locked: false,
    },
  },
  layerOrder: [DEFAULT_LAYER_ID],
};
const n = fc.integer({ min: -1e5, max: 1e5 }).map((i) => i / 100);
const pt = fc.tuple(n, n);
const hex = fc.constantFrom("#ffffff", "#ff0000", "#12ab34");

/** A v1 log: layers with hex colours, styled entities, style and colour patches. */
const arbV1Log = fc
  .tuple(
    fc.array(fc.tuple(pt, pt, fc.option(hex, { nil: undefined })), { minLength: 1, maxLength: 8 }),
    hex,
    fc.boolean(),
  )
  .map(([lines, layerColor, unstyle]) => {
    const ops: Record<string, unknown>[] = [
      {
        t: "layer.create",
        layer: { id: "w", name: "walls", color: layerColor, visible: true, locked: false },
      },
    ];
    lines.forEach(([a, b, color], i) => {
      ops.push({
        t: "entity.create",
        entity: {
          id: `e${i}`,
          type: "line",
          layerId: "w",
          a,
          b,
          ...(color && { style: { color } }),
        },
      });
    });
    ops.push({ t: "layer.patch", id: "w", set: { color: "#ffffff" } });
    ops.push({
      t: "entity.patch",
      id: "e0",
      set: { style: unstyle ? null : { color: "#00ff00", lineweight: 0.35 } },
    });
    return { ops, lines };
  });

describe("a v1 log replays after migration", () => {
  it("every migrated op applies, the geometry is the v1 geometry, and the inverses undo it all", () => {
    fc.assert(
      fc.property(arbV1Log, ({ ops, lines }) => {
        const start = migrateDrawing(v1Empty);
        const { doc, inverse } = applyOps(start, ops.map(migrateOpV1) as Op[]);
        lines.forEach(([a, b], i) => {
          expect(doc.entities.get(`e${i}`)).toMatchObject({ a, b });
        });
        expect(doc.layers.w?.color).toEqual({ kind: "aci", index: 7 });
        expect(hashDrawing(applyOps(doc, inverse).doc)).toBe(hashDrawing(start));
      }),
    );
  });
});
