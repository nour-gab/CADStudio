import { OpError } from "@cadweb/ops";
import { describe, expect, it } from "vitest";
import {
  commandSpecs,
  createCircle,
  createLayer,
  createLine,
  deleteLayer,
  mirrorEntities,
  moveEntities,
  parseCommand,
  toolSchemas,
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
      visible: true,
      locked: false,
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
