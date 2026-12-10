import { createDrawing, DEFAULT_LAYER_ID, type Drawing, defaultRegistry } from "@cadweb/doc-model";
import type { Command } from "@cadweb/engine";
import type { BBox, Vec2 } from "@cadweb/geometry";
import { describe, expect, it } from "vitest";
import { tools } from "./index";
import { MAX_PREVIEW_ENTITIES } from "./move";
import type { PointerInput, ToolContext, ToolInput } from "./types";

/** A stand-in for the editor: lets us feed a tool inputs without any engine or UI. */
const ctx = (over: Partial<ToolContext> = {}): ToolContext => ({
  doc: createDrawing("d"),
  selection: [],
  registry: defaultRegistry,
  tolerance: 5,
  layerId: DEFAULT_LAYER_ID,
  pick: () => null,
  boxSelect: () => [],
  ...over,
});
const ptr = (type: PointerInput["type"], p: Vec2, shift = false): PointerInput => ({
  type,
  point: p,
  raw: p,
  shift,
});
const key = (k: string): ToolInput => ({ type: "key", key: k });

/** Run a list of inputs through a tool, returning the final state and everything it asked for. */
const drive = (id: keyof typeof tools, inputs: ToolInput[], c: ToolContext = ctx()) => {
  const tool = tools[id];
  let state = tool.initial();
  const commands: Command[] = [];
  const selects: unknown[] = [];
  for (const input of inputs) {
    const r = tool.reduce(state, input, c);
    state = r.state;
    commands.push(...(r.commands ?? []));
    if (r.select) selects.push(r.select);
  }
  return { state, commands, names: commands.map((c) => c.name), selects };
};

/** A drawing with one line e1 from (0,0) to (10,0), optionally on a locked layer. */
const docWithLine = (locked = false): Drawing => {
  const d = createDrawing("d");
  d.layers.locked = { id: "locked", name: "locked", color: "#fff", visible: true, locked: true };
  d.layerOrder.push("locked");
  d.entities.e1 = {
    id: "e1",
    type: "line",
    layerId: locked ? "locked" : DEFAULT_LAYER_ID,
    a: [0, 0],
    b: [10, 0],
  };
  return d;
};

describe("line tool", () => {
  it("click, click -> one line.create with exactly the clicked points, back to idle", () => {
    const r = drive("line", [ptr("down", [0, 0]), ptr("down", [10, 0])]);
    expect(r.commands.map((c) => [c.name, c.args])).toEqual([
      ["line.create", { a: [0, 0], b: [10, 0], layerId: DEFAULT_LAYER_ID }],
    ]);
    expect(r.state.phase).toBe("idle");
  });
  it("draws on the current layer", () => {
    const r = drive("line", [ptr("down", [0, 0]), ptr("down", [1, 0])], ctx({ layerId: "walls" }));
    expect(r.commands[0]?.args).toMatchObject({ layerId: "walls" });
  });
  it("moves and releases do not advance the gesture", () => {
    const r = drive("line", [
      ptr("move", [1, 1]),
      ptr("up", [1, 1]),
      ptr("down", [0, 0]),
      ptr("move", [5, 5]),
      ptr("up", [5, 5]),
    ]);
    expect(r.state.phase).toBe("armed");
    expect(r.commands).toEqual([]);
  });
  it("Escape cancels", () => {
    expect(drive("line", [ptr("down", [0, 0]), key("Escape")]).state.phase).toBe("idle");
  });
  it("a second click on the same spot is ignored (no zero-length line)", () => {
    const r = drive("line", [ptr("down", [3, 3]), ptr("down", [3, 3])]);
    expect(r.commands).toEqual([]);
    expect(r.state.phase).toBe("armed");
  });
  it("a tiny line is still a line: degeneracy is exact, not an absolute 1e-9 (units vary)", () => {
    expect(drive("line", [ptr("down", [0, 0]), ptr("down", [1e-12, 0])]).names).toEqual([
      "line.create",
    ]);
  });
  it("previews a ghost line from the first point to the cursor", () => {
    const tool = tools.line;
    const armed = tool.reduce(tool.initial(), ptr("down", [0, 0]), ctx()).state;
    expect(tool.preview(armed, [4, 5], ctx()).ghosts).toMatchObject([
      { type: "line", a: [0, 0], b: [4, 5], layerId: DEFAULT_LAYER_ID },
    ]);
    expect(tool.preview(armed, [0, 0], ctx()).ghosts).toEqual([]); // nothing would be drawn
    expect(tool.preview(tool.initial(), [4, 5], ctx()).ghosts).toEqual([]);
  });
});

describe("circle tool", () => {
  it("centre then a point on the circle", () => {
    const r = drive("circle", [ptr("down", [0, 0]), ptr("down", [3, 4])]);
    expect(r.commands.map((c) => c.args)).toEqual([{ c: [0, 0], r: 5, layerId: DEFAULT_LAYER_ID }]);
  });
  it("ignores a zero radius", () => {
    expect(drive("circle", [ptr("down", [2, 2]), ptr("down", [2, 2])]).commands).toEqual([]);
  });
  it("ignores a radius that overflows (typed points like 1e308) instead of throwing", () => {
    const r = drive("circle", [ptr("down", [-1e308, 0]), ptr("down", [1e308, 0])]);
    expect(r.commands).toEqual([]);
    expect(r.state.phase).toBe("armed");
  });
  it("ghost radius is the distance to the cursor", () => {
    const t = tools.circle;
    const armed = t.reduce(t.initial(), ptr("down", [0, 0]), ctx()).state;
    expect(t.preview(armed, [3, 4], ctx()).ghosts).toMatchObject([
      { type: "circle", c: [0, 0], r: 5 },
    ]);
  });
});

describe("rectangle tool", () => {
  it("sends the two clicked corners unchanged, whichever is clicked first", () => {
    const r = drive("rect", [ptr("down", [10, 10]), ptr("down", [0.1, 0.7])]);
    expect(r.commands.map((c) => [c.name, c.args])).toEqual([
      ["rectangle.create", { a: [10, 10], b: [0.1, 0.7], layerId: DEFAULT_LAYER_ID }],
    ]);
  });
  it("ignores a flat rectangle (zero width or height)", () => {
    expect(drive("rect", [ptr("down", [0, 0]), ptr("down", [10, 0])]).commands).toEqual([]);
  });
  it("its ghost has the corners the click will commit", () => {
    const t = tools.rect;
    const armed = t.reduce(t.initial(), ptr("down", [0, 0]), ctx()).state;
    expect(t.preview(armed, [4, 2], ctx()).ghosts).toMatchObject([
      {
        type: "polyline",
        closed: true,
        pts: [
          [0, 0],
          [4, 0],
          [4, 2],
          [0, 2],
        ],
      },
    ]);
  });
});

describe("polyline tool", () => {
  const square = [ptr("down", [0, 0]), ptr("down", [5, 0]), ptr("down", [5, 5])];
  it("Enter finishes an open polyline", () => {
    const r = drive("polyline", [...square, key("Enter")]);
    expect(r.commands.map((c) => c.args)).toEqual([
      {
        pts: [
          [0, 0],
          [5, 0],
          [5, 5],
        ],
        closed: false,
        layerId: DEFAULT_LAYER_ID,
      },
    ]);
    expect(r.state.phase).toBe("idle");
  });
  it("C closes it (needs 3 points)", () => {
    expect(drive("polyline", [...square, key("c")]).commands[0]?.args).toMatchObject({
      closed: true,
    });
    expect(
      drive("polyline", [ptr("down", [0, 0]), ptr("down", [5, 0]), key("c")]).state.phase,
    ).toBe("drawing");
  });
  it("a click back on the start point closes it, without a duplicate closing vertex", () => {
    const r = drive("polyline", [...square, ptr("down", [0.5, 0.5])]); // within tolerance 5
    expect(r.commands.map((c) => c.args)).toEqual([
      {
        pts: [
          [0, 0],
          [5, 0],
          [5, 5],
        ],
        closed: true,
        layerId: DEFAULT_LAYER_ID,
      },
    ]);
  });
  it("the preview shows the shape closing when the cursor is on the start point", () => {
    const t = tools.polyline;
    const state = {
      phase: "drawing" as const,
      pts: [
        [0, 0],
        [5, 0],
        [5, 5],
      ] as Vec2[],
    };
    expect(t.preview(state, [0, 1], ctx()).ghosts).toMatchObject([
      { closed: true, pts: state.pts },
    ]);
    expect(t.preview(state, [9, 9], ctx()).ghosts).toMatchObject([
      { closed: false, pts: [...state.pts, [9, 9]] },
    ]);
  });
  it("Backspace takes back the last vertex, and the first one cancels", () => {
    const r = drive("polyline", [...square, key("Backspace"), ptr("down", [5, 9]), key("Enter")]);
    expect(r.commands[0]?.args).toMatchObject({
      pts: [
        [0, 0],
        [5, 0],
        [5, 9],
      ],
    });
    expect(drive("polyline", [ptr("down", [0, 0]), key("Backspace")]).state.phase).toBe("idle");
  });
  it("Enter with fewer than 2 points does nothing", () => {
    const r = drive("polyline", [ptr("down", [0, 0]), key("Enter")]);
    expect(r.commands).toEqual([]);
    expect(r.state.phase).toBe("drawing");
  });
  it("a double click does not add a duplicate vertex", () => {
    const r = drive("polyline", [
      ptr("down", [0, 0]),
      ptr("down", [0, 0]),
      ptr("down", [5, 0]),
      key("Enter"),
    ]);
    expect(r.commands[0]?.args).toMatchObject({
      pts: [
        [0, 0],
        [5, 0],
      ],
    });
  });
  it("Escape discards the polyline", () => {
    expect(
      drive("polyline", [ptr("down", [0, 0]), ptr("down", [5, 0]), key("Escape")]).state.phase,
    ).toBe("idle");
  });
});

describe("select tool", () => {
  it("click on an entity replaces the selection with it", () => {
    const r = drive("select", [ptr("down", [1, 1]), ptr("up", [1, 1])], ctx({ pick: () => "e1" }));
    expect(r.selects).toEqual([{ ids: ["e1"], mode: "replace" }]);
  });
  it("shift-click toggles", () => {
    const r = drive(
      "select",
      [ptr("down", [1, 1], true), ptr("up", [1, 1], true)],
      ctx({ pick: () => "e1" }),
    );
    expect(r.selects).toEqual([{ ids: ["e1"], mode: "toggle" }]);
  });
  it("clicking empty space clears; shift-clicking empty space keeps the selection", () => {
    expect(drive("select", [ptr("down", [1, 1]), ptr("up", [1, 1])]).selects).toEqual(["clear"]);
    expect(drive("select", [ptr("down", [1, 1], true), ptr("up", [1, 1], true)]).selects).toEqual(
      [],
    );
  });
  it("a tiny wobble is still a click, a big move becomes a drag", () => {
    const wobble = drive("select", [ptr("down", [0, 0]), ptr("move", [2, 0])]);
    expect(wobble.state.phase).toBe("pressed");
    const drag = drive("select", [ptr("down", [0, 0]), ptr("move", [50, 0])]);
    expect(drag.state.phase).toBe("dragging");
  });
  it("dragging left to right is a WINDOW selection; right to left is CROSSING", () => {
    const calls: Array<[BBox, string]> = [];
    const c = ctx({
      boxSelect: (box, mode) => {
        calls.push([box, mode]);
        return ["a"];
      },
    });
    drive("select", [ptr("down", [0, 0]), ptr("move", [50, 50]), ptr("up", [50, 50])], c);
    drive("select", [ptr("down", [50, 50]), ptr("move", [0, 0]), ptr("up", [0, 0])], c);
    expect(calls.map(([, m]) => m)).toEqual(["window", "crossing"]);
    expect(calls[0]?.[0]).toEqual({ minX: 0, minY: 0, maxX: 50, maxY: 50 });
  });
  it("a release far from the press is a box even with no move events between (touch, agent)", () => {
    const c = ctx({ pick: () => "under-press", boxSelect: () => ["a", "b"] });
    expect(drive("select", [ptr("down", [0, 0]), ptr("up", [50, 50])], c).selects).toEqual([
      { ids: ["a", "b"], mode: "replace" },
    ]);
  });
  it("a press mid-gesture starts a fresh one (the release was lost outside the window)", () => {
    const c = ctx({ pick: () => "e1" });
    const r = drive(
      "select",
      [ptr("down", [0, 0]), ptr("move", [50, 50]), ptr("down", [1, 1]), ptr("up", [1, 1])],
      c,
    );
    expect(r.selects).toEqual([{ ids: ["e1"], mode: "replace" }]);
  });
  it("shift while dragging adds to the selection instead of replacing it", () => {
    const c = ctx({ boxSelect: () => ["a"] });
    const r = drive(
      "select",
      [ptr("down", [0, 0], true), ptr("move", [50, 50], true), ptr("up", [50, 50], true)],
      c,
    );
    expect(r.selects).toEqual([{ ids: ["a"], mode: "add" }]);
  });
  it("Escape clears an idle selection but only cancels a drag in progress", () => {
    expect(drive("select", [key("Escape")]).selects).toEqual(["clear"]);
    const r = drive("select", [ptr("down", [0, 0]), ptr("move", [50, 50]), key("Escape")]);
    expect(r.state.phase).toBe("idle");
    expect(r.selects).toEqual([]);
  });
  it("shows a rubber-band box while dragging", () => {
    const t = tools.select;
    const dragging = { phase: "dragging", start: [0, 0] as Vec2, shift: false };
    expect(t.preview(dragging, [10, 20], ctx()).box).toEqual({
      minX: 0,
      minY: 0,
      maxX: 10,
      maxY: 20,
      mode: "window",
    });
    expect(t.preview(dragging, [-10, 20], ctx()).box?.mode).toBe("crossing");
  });
});

describe("move tool", () => {
  it("does not start without a selection", () => {
    expect(drive("move", [ptr("down", [0, 0])]).state.phase).toBe("idle");
    expect(tools.move.hint({ phase: "idle" }, ctx())).toMatch(/select entities first/);
  });
  it("base point then destination: from and to are exactly the clicks", () => {
    const r = drive(
      "move",
      [ptr("down", [0, 0]), ptr("down", [5, 5])],
      ctx({ selection: ["e1"], doc: docWithLine() }),
    );
    expect(r.commands.map((c) => [c.name, c.args])).toEqual([
      ["move", { ids: ["e1"], from: [0, 0], to: [5, 5] }],
    ]);
  });
  it("a destination equal to the base point is ignored", () => {
    const r = drive(
      "move",
      [ptr("down", [2, 2]), ptr("down", [2, 2])],
      ctx({ selection: ["e1"], doc: docWithLine() }),
    );
    expect(r.commands).toEqual([]);
    expect(r.state.phase).toBe("based");
  });
  it("moves what was selected at the base click, even if the selection changes before the second", () => {
    const doc = docWithLine();
    const tool = tools.move;
    const based = tool.reduce(
      tool.initial(),
      ptr("down", [0, 0]),
      ctx({ selection: ["e1"], doc }),
    ).state;
    const r = tool.reduce(based, ptr("down", [5, 5]), ctx({ selection: [], doc }));
    expect(r.commands?.[0]?.args).toMatchObject({ ids: ["e1"] });
  });
  it("ends quietly when everything it captured was deleted meanwhile", () => {
    const tool = tools.move;
    const based = tool.reduce(
      tool.initial(),
      ptr("down", [0, 0]),
      ctx({ selection: ["e1"], doc: docWithLine() }),
    ).state;
    const r = tool.reduce(based, ptr("down", [5, 5]), ctx()); // e1 is gone from this drawing
    expect(r).toEqual({ state: { phase: "idle" } });
  });
  it("ignores a destination whose move would overflow to Infinity, and previews nothing there", () => {
    const doc = createDrawing("d");
    doc.entities.far = {
      id: "far",
      type: "line",
      layerId: DEFAULT_LAYER_ID,
      a: [-1e308, 0],
      b: [-1e308, 1],
    };
    const c = ctx({ selection: ["far"], doc });
    const based = tools.move.reduce(tools.move.initial(), ptr("down", [1e308, 0]), c).state;
    expect(tools.move.preview(based, [0, 0], c).ghosts).toEqual([]);
    expect(tools.move.reduce(based, ptr("down", [0, 0]), c)).toEqual({ state: based });
  });
  it("leaves entities on locked layers alone, and says why when nothing can move", () => {
    const c = ctx({ selection: ["e1"], doc: docWithLine(true) });
    expect(drive("move", [ptr("down", [0, 0])], c).state.phase).toBe("idle");
    expect(tools.move.hint({ phase: "idle" }, c)).toMatch(/locked/);
  });
  it("a huge selection previews its first entities plus an outline, but the click moves them all", () => {
    const doc = createDrawing("d");
    const n = MAX_PREVIEW_ENTITIES + 500;
    for (let i = 0; i < n; i++) {
      doc.entities[`e${i}`] = {
        id: `e${i}`,
        type: "line",
        layerId: DEFAULT_LAYER_ID,
        a: [i, 0],
        b: [i, 1],
      };
    }
    const c = ctx({ selection: Object.keys(doc.entities), doc });
    const based = tools.move.reduce(tools.move.initial(), ptr("down", [0, 0]), c).state;
    const { ghosts } = tools.move.preview(based, [10, 20], c);
    expect(ghosts).toHaveLength(MAX_PREVIEW_ENTITIES + 1);
    expect(ghosts.at(-1)).toMatchObject({
      id: "ghost:outline",
      closed: true,
      pts: [
        [10, 20],
        [n - 1 + 10, 20],
        [n - 1 + 10, 21],
        [10, 21],
      ],
    });
    expect(tools.move.reduce(based, ptr("down", [10, 20]), c).commands?.[0]?.args).toMatchObject({
      ids: Object.keys(doc.entities),
    });
  });
  it("previews ghosts shifted by the cursor offset, leaving real entities alone", () => {
    const doc = docWithLine();
    const c = ctx({ selection: ["e1"], doc });
    const before = doc.entities.e1;
    const based = tools.move.reduce(tools.move.initial(), ptr("down", [0, 0]), c).state;
    expect(tools.move.preview(based, [3, 4], c).ghosts).toMatchObject([
      { id: "ghost:e1", a: [3, 4], b: [13, 4] },
    ]);
    expect(doc.entities.e1).toBe(before);
  });
});
