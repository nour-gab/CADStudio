import { describe, expect, it } from "vitest";
import { type Clip, readClip, writeClip } from "./clipboard";
import { DEFAULT_LAYER_ID } from "./schema";

const clip: Clip = {
  version: 1,
  from: "d1",
  base: [0, 0],
  layers: [
    {
      id: "L1",
      name: "Holes",
      color: { kind: "aci", index: 1 },
      linetype: "HIDDEN",
      lineweight: -3,
      visible: true,
      frozen: false,
      locked: false,
      plot: true,
    },
  ],
  linetypes: [{ name: "HIDDEN", description: "Hidden __ __", pattern: [0.25, -0.125] }],
  entities: [
    { id: "a", type: "circle", layerId: "L1", c: [5, 5], r: 2 },
    {
      id: "b",
      type: "polyline",
      layerId: DEFAULT_LAYER_ID,
      pts: [
        [0, 0],
        [10, 0],
      ],
      closed: false,
      bulges: [0.5, 0],
    },
  ],
};

describe("clipboard text (Step 27)", () => {
  it("round-trips through its text, which is also a DXF ENTITIES section", () => {
    const text = writeClip(clip);
    expect(readClip(text)).toEqual(clip);
    const lines = text.split("\n");
    expect(lines.slice(2, 6)).toEqual(["0", "SECTION", "2", "ENTITIES"]);
    expect(text).toContain("0\nCIRCLE\n8\nHoles\n");
    expect(text).toContain("0\nLWPOLYLINE\n");
    expect(text.trimEnd().endsWith("0\nENDSEC\n0\nEOF")).toBe(true);
  });

  it("is null for text that holds no drawing objects, or that was tampered with", () => {
    expect(readClip(null)).toBeNull();
    expect(readClip("hello")).toBeNull();
    expect(readClip("0\nSECTION\n2\nENTITIES\n0\nENDSEC\n")).toBeNull(); // a foreign DXF
    const bad = writeClip(clip).replace('"r":2', '"r":-2');
    expect(readClip(bad)).toBeNull();
    expect(
      readClip(writeClip(clip).replace("cadweb-clipboard {", "cadweb-clipboard {{")),
    ).toBeNull();
  });
});
