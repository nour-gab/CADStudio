import { describe, expect, it } from "vitest";
import { defaultRegistry } from "./default-registry";
import { createDrawing, newLayer } from "./drawing";
import { currentLayerId, layerByName, layerShown, layerThawed } from "./layers";
import { CADWEB_LIN, parseLin } from "./lin";
import { DEFAULT_LAYER_ID, type Entity } from "./schema";

const doc = () => {
  const d = createDrawing("d");
  return {
    ...d,
    layers: {
      ...d.layers,
      a: newLayer("a", "Walls"),
      off: newLayer("off", "Off", { visible: false }),
      frz: newLayer("frz", "Frz", { frozen: true }),
    },
    vars: { CLAYER: "walls" },
  };
};

describe("layer rules", () => {
  it("shown = on and thawed; ALL takes off layers but not frozen ones", () => {
    const d = doc();
    expect([
      layerShown(d, "a"),
      layerShown(d, "off"),
      layerShown(d, "frz"),
      layerShown(d, "nope"),
    ]).toEqual([true, false, false, false]);
    expect([layerThawed(d, "off"), layerThawed(d, "frz")]).toEqual([true, false]);
  });
  it("CLAYER is a name, case-insensitive, falling back to layer 0", () => {
    expect(layerByName(doc(), " WALLS ")?.id).toBe("a");
    expect(currentLayerId(doc())).toBe("a");
    expect(currentLayerId({ ...doc(), vars: { CLAYER: "gone" } })).toBe(DEFAULT_LAYER_ID);
  });
});

describe(".lin", () => {
  it("parses ours: 8 families × 3 scales, skipping complex ones and comments", () => {
    const lts = parseLin(CADWEB_LIN);
    expect(lts).toHaveLength(24);
    expect(lts.find((l) => l.name === "HIDDENX2")?.pattern).toEqual([12, -6]);
    expect(parseLin('*GAS,gas\nA,.5,-.2,["GAS",STANDARD,S=.1],-.25\n*X\nA,1,-1')).toEqual([
      { name: "X", description: "", pattern: [1, -1] },
    ]);
  });
});

describe("properties", () => {
  const reg = defaultRegistry;
  const base = { id: "e", layerId: "0" };
  it("every editable field round-trips through setProperty", () => {
    const ents: Entity[] = [
      { ...base, type: "line", a: [0, 0], b: [3, 4] },
      { ...base, type: "circle", c: [1, 1], r: 2 },
      { ...base, type: "arc", c: [0, 0], r: 2, start: 0, end: 1 },
      { ...base, type: "ellipse", c: [0, 0], major: [4, 0], ratio: 0.5, start: 0, end: 6 },
      {
        ...base,
        type: "polyline",
        pts: [
          [0, 0],
          [4, 0],
          [4, 3],
        ],
        closed: true,
      },
    ] as const;
    for (const e of ents)
      for (const p of reg.properties(e)) {
        if (p.readonly) continue;
        const v = typeof p.value === "boolean" ? !p.value : p.value * 0.9 + 0.05; // stays valid (ratio ≤ 1, r > 0)
        const next = { ...e, ...reg.setProperty(e, p.key, v) } as Entity;
        expect(
          reg.properties(next).find((q) => q.key === p.key)?.value,
          `${e.type}.${p.key}`,
        ).toBeCloseTo(Number(v));
      }
  });
  it("derived values and refusals", () => {
    const line: Entity = { ...base, type: "line", a: [0, 0], b: [3, 4] };
    expect(reg.properties(line).find((p) => p.key === "length")?.value).toBe(5);
    expect(reg.setProperty(line, "length", 9)).toBeNull();
    expect(reg.setProperty({ ...base, type: "circle", c: [0, 0], r: 1 }, "radius", -1)).toBeNull();
    // a 2×2 square whose right edge bulges out into a half-disc of radius 1
    const pl: Entity = {
      ...base,
      type: "polyline",
      pts: [
        [0, 0],
        [2, 0],
        [2, 2],
        [0, 2],
      ],
      closed: true,
      bulges: [0, 1, 0, 0],
    };
    expect(reg.properties(pl).find((p) => p.key === "area")?.value).toBeCloseTo(4 + Math.PI / 2);
  });
});
