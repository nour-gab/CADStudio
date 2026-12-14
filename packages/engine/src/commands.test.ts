import { DEFAULT_LAYER_ID } from "@cadweb/doc-model";
import { OpError } from "@cadweb/ops";
import { describe, expect, it } from "vitest";
import {
  commandSpecs,
  createCircle,
  createLayer,
  createLine,
  deleteLayer,
  loadLinetype,
  mirrorEntities,
  moveEntities,
  parseCommand,
  scaleEntities,
  setCurrentLayer,
  stretchGrips,
  toolSchemas,
  updateEntities,
  updateLayer,
} from "./commands";
import { createTestEngine } from "./testkit";

const errorOf = (fn: () => unknown): OpError => {
  try {
    fn();
  } catch (e) {
    if (e instanceof OpError) return e;
    throw e;
  }
  throw new Error("expected an OpError");
};

describe("arguments are validated before anything runs", () => {
  it("names the bad field", () => {
    expect(errorOf(() => createCircle({ c: [0, 0], r: 0 })).toJSON()).toMatchObject({
      code: "INVALID",
      details: { path: ["r"] },
    });
  });

  it("rejects a mirror 'line' whose two points coincide", () => {
    const err = errorOf(() => mirrorEntities({ ids: ["a"], lineA: [1, 1], lineB: [1, 1] }));
    expect(err.code).toBe("INVALID");
  });

  it("rejects duplicate and empty id lists", () => {
    expect(errorOf(() => moveEntities({ ids: ["a", "a"], from: [0, 0], to: [1, 0] })).code).toBe(
      "INVALID",
    );
    expect(errorOf(() => moveEntities({ ids: [], from: [0, 0], to: [1, 0] })).code).toBe("INVALID");
  });

  it("records the cleaned arguments (defaults filled in) in the log", () => {
    const engine = createTestEngine();
    const rec = engine.execute(createLayer({ name: "walls" }));
    expect(rec.args).toEqual({
      name: "walls",
      color: { kind: "aci", index: 7 },
      linetype: "CONTINUOUS",
      lineweight: -3,
      visible: true,
      frozen: false,
      locked: false,
      plot: true,
    });
  });
});

describe("the command list (seed of the command registry)", () => {
  it("every command has a unique name and a summary", () => {
    const names = commandSpecs.map((s) => s.name);
    expect(new Set(names).size).toBe(names.length);
    for (const s of commandSpecs) expect(s.summary.length).toBeGreaterThan(10);
  });

  it("every command exports a JSON Schema the agent can use as a tool definition", () => {
    const tools = toolSchemas();
    expect(tools.map((t) => t.name)).toEqual(commandSpecs.map((s) => s.name));
    for (const t of tools) {
      expect(t.inputSchema).toMatchObject({ type: "object" });
      expect(JSON.parse(JSON.stringify(t.inputSchema))).toEqual(t.inputSchema); // plain JSON
      expect(JSON.stringify(t.inputSchema)).not.toContain("readOnly"); // would mean "don't send"
    }
  });

  it("parseCommand builds a command from a name and plain JSON args (the agent's path)", () => {
    const engine = createTestEngine();
    engine.execute(parseCommand("line.create", { a: [0, 0], b: [3, 4] }));
    expect(engine.doc.entities.values()).toHaveLength(1);
  });

  it("parseCommand rejects an unknown command name", () => {
    expect(errorOf(() => parseCommand("explode.everything", {})).toJSON()).toMatchObject({
      code: "NOT_FOUND",
      details: { path: ["command"] },
    });
  });
});

describe("layer commands", () => {
  it("create a layer, assign entities to it, then refuse to delete it while in use", () => {
    const engine = createTestEngine();
    engine.execute(createLayer({ name: "walls" }));
    const layerId = engine.doc.layerOrder.at(-1) as string; // new layers are appended
    engine.execute(createLine({ a: [0, 0], b: [1, 0], layerId }));
    expect(errorOf(() => engine.execute(deleteLayer({ id: layerId }))).code).toBe("IN_USE");
  });
});

describe("negative zero in arguments", () => {
  it("is normalised, so logged args equal their JSON form (found by INVARIANT 6)", () => {
    const cmd = parseCommand("rotate", { ids: ["a"], angle: -0, about: [-0, 0] });
    expect(JSON.parse(JSON.stringify(cmd.args))).toEqual(cmd.args);
  });
});

describe("Step 22: layers v2, current layer, entity.update", () => {
  const setup = () => {
    const engine = createTestEngine();
    engine.execute(createLayer({ name: "Walls", color: 1 }));
    const walls = Object.values(engine.doc.layers).find((l) => l.name === "Walls")?.id as string;
    return { engine, walls };
  };
  it("new entities go on CLAYER; renaming the current layer keeps it current", () => {
    const { engine, walls } = setup();
    engine.execute(setCurrentLayer({ id: walls }));
    engine.execute(createLine({ a: [0, 0], b: [1, 0] }));
    expect(engine.doc.entities.values()[0]?.layerId).toBe(walls);
    engine.execute(updateLayer({ id: walls, set: { name: "Murs" } }));
    expect(engine.doc.vars.CLAYER).toBe("Murs");
    engine.undo();
    expect(engine.doc.vars.CLAYER).toBe("Walls");
  });
  it("refuses: freezing or deleting the current layer, making a frozen layer current", () => {
    const { engine, walls } = setup();
    engine.execute(setCurrentLayer({ id: walls }));
    expect(() => engine.execute(updateLayer({ id: walls, set: { frozen: true } }))).toThrow(
      /current layer/,
    );
    expect(() => engine.execute(deleteLayer({ id: walls }))).toThrow(/current layer/);
    engine.execute(setCurrentLayer({ id: DEFAULT_LAYER_ID }));
    engine.execute(updateLayer({ id: walls, set: { frozen: true } }));
    expect(() => engine.execute(setCurrentLayer({ id: walls }))).toThrow(/frozen/);
  });
  it("entity.update sets general properties; null goes back to ByLayer", () => {
    const { engine, walls } = setup();
    engine.execute(createLine({ a: [0, 0], b: [1, 0], layerId: walls }));
    const id = engine.doc.entities.ids()[0] as string;
    engine.execute(
      updateEntities({
        changes: [{ id, set: { color: { kind: "aci", index: 3 }, lineweight: 50 } }],
      }),
    );
    expect(engine.doc.entities.get(id)).toMatchObject({
      color: { kind: "aci", index: 3 },
      lineweight: 50,
    });
    engine.execute(updateEntities({ changes: [{ id, set: { color: null } }] }));
    expect(engine.doc.entities.get(id)).not.toHaveProperty("color");
  });
  it("linetype.load takes the bundled pattern by name, refuses unknown names", () => {
    const engine = createTestEngine();
    engine.execute(loadLinetype({ name: "hidden" }));
    expect(engine.doc.linetypes.HIDDEN?.pattern).toEqual([6, -3]);
    expect(() => engine.execute(loadLinetype({ name: "WIGGLY" }))).toThrow(/cadweb.lin/);
  });
});

describe("Step 23: grip commands", () => {
  it("stretch moves shared grips together; copy keeps the original; scale and rotate copies", () => {
    const engine = createTestEngine();
    engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    engine.execute(createLine({ a: [10, 0], b: [10, 10] }));
    const [l1, l2] = engine.doc.entities.ids() as [string, string];
    engine.execute(
      stretchGrips({
        grips: [
          { id: l1, index: 2 },
          { id: l2, index: 0 },
        ],
        to: [12, 2],
      }),
    );
    expect(engine.doc.entities.get(l1)).toMatchObject({ b: [12, 2] });
    expect(engine.doc.entities.get(l2)).toMatchObject({ a: [12, 2] });
    engine.execute(stretchGrips({ grips: [{ id: l1, index: 0 }], to: [-5, 0], copy: true }));
    expect(engine.doc.entities.size).toBe(3);
    expect(engine.doc.entities.get(l1)).toMatchObject({ a: [0, 0] });
    engine.execute(scaleEntities({ ids: [l1], factor: 2, about: [0, 0], copy: true }));
    expect(engine.doc.entities.values().at(-1)).toMatchObject({ a: [0, 0], b: [24, 4] });
    expect(() =>
      engine.execute(stretchGrips({ grips: [{ id: l1, index: 9 }], to: [0, 0] })),
    ).toThrow(/no grip 9/);
    expect(() =>
      engine.execute(stretchGrips({ grips: [{ id: l1, index: 0 }], to: [12, 2] })),
    ).toThrow(/cannot go there/);
  });
});
