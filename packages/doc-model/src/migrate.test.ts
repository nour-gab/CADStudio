import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { aciToHex, colorToHex, LineweightSchema } from "./color";
import { migrateDrawing, migrateOpV1 } from "./migrate";
import { DEFAULT_LAYER_ID, type Entity, EntitySchema } from "./schema";

const v1Layer = (id: string, name: string, color: string) => ({
  id,
  name,
  color,
  visible: true,
  locked: false,
});
const v1 = (
  entities: Record<string, unknown>,
  layers = [v1Layer(DEFAULT_LAYER_ID, "0", "#ffffff")],
) => ({
  id: "d",
  units: "mm",
  schemaVersion: 1,
  entities,
  layers: Object.fromEntries(layers.map((l) => [l.id, l])),
  layerOrder: layers.map((l) => l.id),
});

const n = fc.integer({ min: -1e6, max: 1e6 }).map((i) => i / 1000);
const pt = fc.tuple(n, n);
const style = fc.option(
  fc.record(
    {
      color: fc.constantFrom("#ff0000", "#00FF80", "#ffffff"),
      lineweight: fc.constantFrom(0.25, 0.5, 0.13, 2),
    },
    { requiredKeys: [] },
  ),
  { nil: undefined },
);
const withStyle = <T extends object>(e: T, s: object | undefined) => (s ? { ...e, style: s } : e);
const arbV1Entity = fc.oneof(
  fc.tuple(pt, pt, style).map(([a, b, s]) => withStyle({ type: "line", a, b }, s)),
  fc
    .tuple(pt, fc.integer({ min: 1, max: 1e6 }), style)
    .map(([c, r, s]) => withStyle({ type: "circle", c, r }, s)),
  fc
    .tuple(fc.array(pt, { minLength: 2, maxLength: 6 }), fc.boolean(), style)
    .map(([pts, closed, s]) => withStyle({ type: "polyline", pts, closed }, s)),
);

/** The geometry of an entity: everything but its id, layer and display properties. */
const geometry = (e: object) => {
  const {
    id: _i,
    layerId: _l,
    style: _s,
    color: _c,
    lineweight: _w,
    ...g
  } = e as Record<string, unknown>;
  return g;
};

describe("migration v1 → v2", () => {
  it("keeps every entity's geometry, and the result is a valid v2 drawing", () => {
    fc.assert(
      fc.property(fc.array(arbV1Entity, { maxLength: 12 }), (es) => {
        const entities = Object.fromEntries(
          es.map((e, i) => [`e${i}`, { ...e, id: `e${i}`, layerId: DEFAULT_LAYER_ID }]),
        );
        const doc = migrateDrawing(v1(entities));
        expect(doc.schemaVersion).toBe(2);
        expect(doc.entities.size).toBe(es.length);
        for (const [id, e] of Object.entries(entities))
          expect(geometry(doc.entities.get(id) as Entity)).toEqual(geometry(e));
      }),
    );
  });

  it("white layers become ACI 7 (the theme's ink); other colours become true colours", () => {
    const doc = migrateDrawing(
      v1({}, [v1Layer(DEFAULT_LAYER_ID, "0", "#FFFFFF"), v1Layer("w", "walls", "#ff8000")]),
    );
    expect(doc.layers[DEFAULT_LAYER_ID]?.color).toEqual({ kind: "aci", index: 7 });
    expect(doc.layers.w?.color).toEqual({ kind: "rgb", r: 255, g: 128, b: 0 });
    expect(doc.layers.w).toMatchObject({
      linetype: "Continuous",
      lineweight: -3,
      frozen: false,
      plot: true,
    });
  });

  it("an entity's style becomes its own colour and the nearest DXF lineweight", () => {
    const op = migrateOpV1({
      t: "entity.create",
      entity: {
        id: "a",
        type: "line",
        layerId: "0",
        a: [0, 0],
        b: [1, 0],
        style: { color: "#00ff00", lineweight: 0.3 },
      },
    });
    expect(EntitySchema.parse(op.entity)).toMatchObject({
      color: { kind: "rgb", g: 255 },
      lineweight: 30,
    });
    // a patch that removed the style removes both fields
    expect(migrateOpV1({ t: "entity.patch", id: "a", set: { style: null } })).toEqual({
      t: "entity.patch",
      id: "a",
      set: { color: null, lineweight: null },
    });
  });
});

describe("colour", () => {
  it("ACI: fixed colours, the hue wheel with its pale entries, and the greys", () => {
    expect([1, 2, 3, 5, 7, 8, 9].map(aciToHex)).toEqual([
      "#ff0000",
      "#ffff00",
      "#00ff00",
      "#0000ff",
      "#ffffff",
      "#808080",
      "#c0c0c0",
    ]);
    expect([10, 11, 12, 20, 50, 250, 255].map(aciToHex)).toEqual([
      "#ff0000",
      "#ff7f7f",
      "#cc0000",
      "#ff3f00",
      "#ffff00",
      "#333333",
      "#ffffff",
    ]);
    for (let i = 1; i <= 255; i++) expect(aciToHex(i)).toMatch(/^#[0-9a-f]{6}$/);
    expect(colorToHex({ kind: "rgb", r: 1, g: 2, b: 255 })).toBe("#0102ff");
  });

  it("lineweights are the DXF values only", () => {
    expect(LineweightSchema.safeParse(25).success).toBe(true);
    expect(LineweightSchema.safeParse(-3).success).toBe(true);
    expect(LineweightSchema.safeParse(24).success).toBe(false);
  });
});
