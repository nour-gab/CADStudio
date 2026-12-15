import { createDrawing, DEFAULT_LAYER_ID, defaultRegistry } from "@cadweb/doc-model";
import type { Command } from "@cadweb/engine";
import type { BBox, Vec2 } from "@cadweb/geometry";
import { describe, expect, it } from "vitest";
import { selectTool } from "./index";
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
const drive = (_id: "select", inputs: ToolInput[], c: ToolContext = ctx()) => {
  const tool = selectTool;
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
  it("clicking empty space starts a window; the next click is its opposite corner", () => {
    const first = drive("select", [ptr("down", [1, 1]), ptr("up", [1, 1])]);
    expect(first.selects).toEqual([]);
    expect(first.state.phase).toBe("corner");
    const both = drive("select", [ptr("down", [1, 1]), ptr("up", [1, 1]), ptr("down", [0, 5])]);
    expect(both.state.phase).toBe("idle");
    // right to left: a crossing box, which also says its outline (STRETCH, Step 27)
    expect(both.selects).toEqual([
      {
        ids: [],
        mode: "replace",
        crossing: [
          [0, 1],
          [1, 1],
          [1, 5],
          [0, 5],
        ],
      },
    ]);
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
    const t = selectTool;
    const dragging = {
      phase: "dragging" as const,
      start: [0, 0] as Vec2,
      shift: false,
      path: [[0, 0] as Vec2],
    };
    expect(t.preview(dragging, [10, 20], ctx()).box).toEqual({
      minX: 0,
      minY: 0,
      maxX: 10,
      maxY: 20,
      mode: "window",
    });
    expect(t.preview(dragging, [-10, 20], ctx()).box?.mode).toBe("crossing");
  });
  it("with lasso on, a drag is a polygon: heading right is a window lasso, left a crossing one", () => {
    const calls: unknown[] = [];
    const c = ctx({
      lasso: true,
      polygonSelect: (pts, mode) => {
        calls.push({ n: pts.length, mode });
        return ["e1"];
      },
    });
    const right = drive(
      "select",
      [ptr("down", [0, 0]), ptr("move", [10, 0]), ptr("move", [10, 10]), ptr("up", [0, 10])],
      c,
    );
    expect(right.selects).toEqual([{ ids: ["e1"], mode: "replace" }]);
    drive(
      "select",
      [ptr("down", [0, 0]), ptr("move", [-10, 0]), ptr("move", [-10, 10]), ptr("up", [0, 10])],
      c,
    );
    expect(calls).toEqual([
      { n: 4, mode: "window" },
      { n: 4, mode: "crossing" },
    ]);
  });
});
