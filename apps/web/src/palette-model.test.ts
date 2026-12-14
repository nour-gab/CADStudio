import { VARIES } from "@cadweb/commands";
import { Editor } from "@cadweb/editor";
import { createCircle, createLayer, createLine } from "@cadweb/engine";
import { createTestEngine } from "@cadweb/engine/testkit";
import { describe, expect, it } from "vitest";
import {
  generalCommand,
  geometryCommand,
  layerCommand,
  layerRows,
  newLayerCommand,
  propertiesModel,
  showGeneral,
} from "./palette-model";

const make = () => {
  const editor = new Editor({ engine: createTestEngine(), gridSize: 0 });
  return { editor, doc: () => editor.engine.doc, reg: editor.engine.registry };
};

describe("Layer palette model", () => {
  it("rows show state and counts; clicks are engine commands, undone by U as LAYER", () => {
    const { editor, doc } = make();
    editor.engine.execute(createLayer({ name: "Walls", color: 1 }));
    editor.engine.execute(createLine({ a: [0, 0], b: [1, 0] }));
    const walls = layerRows(doc()).find((r) => r.name === "Walls");
    expect(walls).toMatchObject({
      current: false,
      colorLabel: "1 (red)",
      swatch: "#ff0000",
      count: 0,
    });
    expect(editor.apply(layerCommand(walls?.id as string, { kind: "current" }), "LAYER")).toBe(
      true,
    );
    expect(
      editor.apply(
        layerCommand(walls?.id as string, { kind: "set", set: { visible: false } }),
        "LAYER",
      ),
    ).toBe(true);
    expect(layerRows(doc()).find((r) => r.current)?.name).toBe("Walls");
    editor.typed("U");
    expect(editor.history.at(-1)).toBe("LAYER");
    expect(layerRows(doc()).find((r) => r.name === "Walls")?.visible).toBe(true);
    // refused: delete layer 0 (holds the line); the message reaches the status bar
    expect(
      editor.apply(layerCommand(layerRows(doc())[0]?.id as string, { kind: "delete" }), "LAYER"),
    ).toBe(false);
    expect(editor.error).toMatch(/cannot be deleted|still holds/);
  });

  it("New layer picks the first free LayerN", () => {
    const { editor, doc } = make();
    editor.apply(newLayerCommand(doc()), "LAYER");
    editor.apply(newLayerCommand(doc()), "LAYER");
    expect(layerRows(doc()).map((r) => r.name)).toEqual(["0", "Layer1", "Layer2"]);
  });

  it("sabotage guard: a palette change goes through the engine (undo stack, hash)", () => {
    const { editor, doc } = make();
    const before = editor.engine.hash;
    editor.apply(newLayerCommand(doc()), "LAYER");
    expect(editor.engine.hash).not.toBe(before);
    expect(editor.engine.canUndo).toBe(true);
  });
});

describe("Properties palette model", () => {
  it("one entity: general and geometry; edits are commands", () => {
    const { editor, doc, reg } = make();
    editor.engine.execute(createCircle({ c: [0, 0], r: 5 }));
    const id = doc().entities.ids()[0] as string;
    const m = propertiesModel(doc(), reg, [id]);
    expect(m?.title).toBe("Circle");
    expect(showGeneral(doc(), "color", m?.general.color)).toBe("BYLAYER");
    expect(m?.geometry.find((f) => f.key === "radius")?.value).toBe(5);
    editor.apply(geometryCommand(doc(), reg, [id], "diameter", 30) as never, "PROPERTIES");
    expect(doc().entities.get(id)).toMatchObject({ r: 15 });
    expect(geometryCommand(doc(), reg, [id], "radius", -1)).toBeNull();
    editor.apply(generalCommand([id], "color", { kind: "aci", index: 2 }), "PROPERTIES");
    expect(doc().entities.get(id)?.color).toEqual({ kind: "aci", index: 2 });
  });

  it("several entities: VARIES where they differ; mixed types show no geometry", () => {
    const { editor, doc, reg } = make();
    editor.engine.execute(createCircle({ c: [0, 0], r: 5 }));
    editor.engine.execute(createCircle({ c: [9, 0], r: 5 }));
    editor.engine.execute(createLine({ a: [0, 0], b: [1, 0] }));
    const [a, b, l] = doc().entities.ids() as string[];
    const two = propertiesModel(doc(), reg, [a as string, b as string]);
    expect(two?.title).toBe("Circle (2)");
    expect(two?.geometry.find((f) => f.key === "radius")?.value).toBe(5);
    expect(two?.geometry.find((f) => f.key === "centerX")?.value).toBe(VARIES);
    const mixed = propertiesModel(doc(), reg, [a as string, l as string]);
    expect(mixed?.title).toBe("All (2)");
    expect(mixed?.geometry).toEqual([]);
  });
});
