import type { Line, Polyline } from "@cadweb/doc-model";
import { createLayer, createLine, memorySink, updateLayer } from "@cadweb/engine";
import { createTestEngine } from "@cadweb/engine/testkit";
import type { Vec2 } from "@cadweb/geometry";
import { OpError, type TransactionRecord } from "@cadweb/ops";
import { describe, expect, it } from "vitest";
import { Editor } from "./editor";

/** An editor with predictable ids and no grid, so coordinates in tests mean exactly what they say. */
const make = (over: { gridSize?: number } = {}) => {
  const sink = memorySink();
  const editor = new Editor({ engine: createTestEngine({ sink }), gridSize: over.gridSize ?? 0 });
  // Steps 1-23 behaviour: object snaps only. Step 24's tests turn polar and tracking on themselves.
  editor.vars.set("AUTOSNAP", 7);
  return { editor, sink };
};

const at = (
  editor: Editor,
  type: "down" | "move" | "up",
  p: Vec2,
  o: { shift?: boolean; pixelSize?: number } = {},
) => editor.pointer({ type, world: p, shift: o.shift, pixelSize: o.pixelSize ?? 1 });
const click = (editor: Editor, p: Vec2, o: { shift?: boolean; pixelSize?: number } = {}) => {
  at(editor, "move", p, o);
  at(editor, "down", p, o);
  at(editor, "up", p, o);
};
const drag = (editor: Editor, from: Vec2, to: Vec2) => {
  at(editor, "move", from);
  at(editor, "down", from);
  at(editor, "move", to);
  at(editor, "up", to);
};
/** LINE from a to b, then Enter: one line, back at `Command:`. */
const drawLine = (editor: Editor, a: Vec2, b: Vec2) => {
  editor.setTool("line");
  click(editor, a);
  click(editor, b);
  editor.key("Enter");
};
const entities = (e: Editor) => e.engine.doc.entities.values();
const ids = (e: Editor) => [...e.engine.doc.entities.ids()];
const line = (e: Editor, i = 0) => entities(e)[i] as Line;
const lastRecord = (sink: { records: TransactionRecord[] }) =>
  sink.records.at(-1) as TransactionRecord;

describe("drawing with the mouse", () => {
  it("LINE draws a segment per click and keeps going until Enter", () => {
    const { editor } = make();
    editor.setTool("line");
    expect(editor.hint).toBe("Specify first point:");
    click(editor, [0, 0]);
    expect(editor.hint).toBe("Specify next point or [Undo]:");
    click(editor, [100, 0]);
    expect(line(editor)).toMatchObject({ type: "line", a: [0, 0], b: [100, 0] });
    expect(editor.hint).toBe("Specify next point or [Undo]:");
    click(editor, [100, 50]);
    expect(editor.hint).toBe("Specify next point or [Close/Undo]:"); // from two segments on
    click(editor, [0, 50]);
    expect(editor.command).toBe("LINE");
    editor.key("Enter");
    expect(editor.busy).toBe(false);
    expect(entities(editor)).toHaveLength(3);
    expect(line(editor, 1)).toMatchObject({ a: [100, 0], b: [100, 50] });
  });

  it("shows a ghost while the second point is still to be picked, and no entity yet", () => {
    const { editor } = make();
    editor.setTool("line");
    click(editor, [0, 0]);
    at(editor, "move", [50, 50]);
    expect(editor.preview.ghosts).toMatchObject([{ type: "line", a: [0, 0], b: [50, 50] }]);
    expect(entities(editor)).toHaveLength(0);
  });

  it("Escape cancels the gesture without drawing anything", () => {
    const { editor, sink } = make();
    editor.setTool("line");
    click(editor, [0, 0]);
    editor.key("Escape");
    expect(editor.busy).toBe(false);
    expect(editor.history.at(-1)).toBe("*Cancel*");
    expect(sink.records).toHaveLength(0);
  });

  it("draws circles, rectangles and polylines", () => {
    const { editor } = make();
    editor.setTool("circle");
    click(editor, [0, 0]);
    click(editor, [30, 40]);
    editor.setTool("rect");
    click(editor, [100, 100]);
    click(editor, [150, 130]);
    editor.setTool("polyline");
    click(editor, [200, 0]);
    click(editor, [250, 0]);
    click(editor, [250, 50]);
    editor.typed("c"); // the Close option
    expect(editor.busy).toBe(false);
    expect(entities(editor).map((e) => e.type)).toEqual(["circle", "polyline", "polyline"]);
    expect(entities(editor)[0]).toMatchObject({ c: [0, 0], r: 50 });
    expect(entities(editor)[2]).toMatchObject({ closed: true });
  });

  it("each drawn entity is ONE undo step recorded in the log with source 'canvas'", () => {
    const { editor, sink } = make();
    drawLine(editor, [0, 0], [10, 0]);
    expect(sink.records.map((r) => [r.command, r.source])).toEqual([["line.create", "canvas"]]);
    editor.undo();
    expect(entities(editor)).toHaveLength(0);
  });

  it("draws on the current layer, and falls back to layer 0 when that layer disappears", () => {
    const { editor } = make();
    const walls = editor.engine.execute(createLayer({ name: "walls" })).ops[0]?.op as {
      layer: { id: string };
    };
    expect(editor.setLayer("nope")).toBe(false);
    expect(editor.setLayer(walls.layer.id)).toBe(true);
    drawLine(editor, [0, 0], [10, 0]);
    expect(line(editor).layerId).toBe(walls.layer.id);
    editor.undo();
    editor.undo(); // the layer's creation
    expect(editor.layerId).toBe("layer-0");
  });
});

describe("the log says how each point was picked (ADR 0013)", () => {
  it("snapped, free and typed points", () => {
    const { editor, sink } = make();
    drawLine(editor, [0, 0], [100, 0]);
    const first = ids(editor)[0];
    editor.setTool("line");
    click(editor, [101, 1]); // snaps to the endpoint of the first line
    editor.typed("@0,80");
    expect(lastRecord(sink).picks).toEqual([
      { path: ["a"], via: "endpoint", refs: [first] },
      { path: ["b"], via: "typed", refs: [] },
    ]);
    expect(sink.records[0]?.picks).toEqual([
      { path: ["a"], via: "free", refs: [] },
      { path: ["b"], via: "free", refs: [] },
    ]);
  });

  it("grid snaps, rectangles, polylines and a circle's centre (its radius is not a point)", () => {
    const { editor, sink } = make({ gridSize: 10 });
    editor.setTool("rect");
    click(editor, [1, 1]);
    click(editor, [19, 21]);
    expect(lastRecord(sink).picks?.map((p) => [p.path, p.via])).toEqual([
      [["a"], "grid"],
      [["b"], "grid"],
    ]);
    editor.setTool("circle");
    click(editor, [100, 100]);
    click(editor, [130, 140]);
    expect(lastRecord(sink).picks?.map((p) => p.path)).toEqual([["c"]]);
    editor.setTool("polyline");
    editor.typed("200,0");
    click(editor, [250, 0]);
    editor.typed("@0,50");
    editor.key("Backspace"); // PLINE's Undo: taken back, no pick for it
    editor.typed("@10,10");
    editor.key("Enter");
    expect(lastRecord(sink).picks?.map((p) => [p.path, p.via])).toEqual([
      [["pts", 0], "typed"],
      [["pts", 1], "grid"],
      [["pts", 2], "typed"],
    ]);
  });

  it("move logs where the base and the destination came from", () => {
    const { editor, sink } = make();
    drawLine(editor, [0, 0], [100, 0]);
    editor.typed("line");
    editor.typed("200,0");
    editor.typed("@0,50");
    editor.typed(""); // Enter ends LINE
    const [first, second] = ids(editor);
    editor.setTool("select");
    click(editor, [50, 0]);
    editor.setTool("move");
    click(editor, [99, 1]); // endpoint of the first line
    click(editor, [201, 49]); // endpoint of the second
    expect(lastRecord(sink).args).toEqual({ ids: [first], from: [100, 0], to: [200, 50] });
    expect(lastRecord(sink).picks).toEqual([
      { path: ["from"], via: "endpoint", refs: [first] },
      { path: ["to"], via: "endpoint", refs: [second] },
    ]);
  });
});

describe("snapping", () => {
  it("snaps the grid when no object is near", () => {
    const { editor } = make({ gridSize: 10 });
    editor.setTool("line");
    click(editor, [3, 4]);
    click(editor, [48, 2]);
    expect(line(editor)).toMatchObject({ a: [0, 0], b: [50, 0] });
  });

  it("snaps a new line's start exactly onto an existing endpoint", () => {
    const { editor } = make();
    drawLine(editor, [0, 0], [100, 0]);
    editor.setTool("line");
    click(editor, [102.5, 1.5]); // close, but not exact
    expect(editor.snap?.kind).toBe("endpoint");
    click(editor, [100, 80]);
    expect(line(editor, 1)).toMatchObject({ a: [100, 0], b: [100, 80] });
  });

  it("the snap tolerance is in PIXELS: zoomed in, the same distance no longer snaps", () => {
    const { editor } = make();
    editor.setTool("line");
    click(editor, [0, 0]);
    click(editor, [100, 0]);
    at(editor, "move", [102.5, 0], { pixelSize: 1 }); // 2.5 px away: snaps
    expect(editor.snap?.kind).toBe("endpoint");
    at(editor, "move", [102.5, 0], { pixelSize: 0.01 }); // 250 px away: does not
    expect(editor.snap).toBeNull();
  });

  it("exposes the snap so the UI can draw a marker", () => {
    const { editor } = make({ gridSize: 10 });
    editor.setTool("line");
    at(editor, "move", [11, 9]);
    expect(editor.snap).toMatchObject({ kind: "grid", point: [10, 10] });
  });
});

describe("selecting", () => {
  const withTwoLines = () => {
    const ctx = make();
    drawLine(ctx.editor, [0, 0], [100, 0]);
    drawLine(ctx.editor, [0, 50], [100, 50]);
    return ctx;
  };

  it("a click adds (PICKADD 2); a click on nothing starts a window, the next click ends it; Esc clears", () => {
    const { editor } = withTwoLines();
    click(editor, [50, 1]);
    expect(editor.selection.ids).toEqual([ids(editor)[0]]);
    click(editor, [50, 49]);
    expect(editor.selection.ids).toHaveLength(2);
    click(editor, [50, 25]);
    expect(editor.hint).toBe("Specify opposite corner:");
    click(editor, [60, 30]); // a window around nothing adds nothing
    expect(editor.selection.ids).toHaveLength(2);
    editor.key("Escape");
    expect(editor.selection.ids).toEqual([]);
  });

  it("shift-click removes", () => {
    const { editor } = withTwoLines();
    click(editor, [30, 1]);
    click(editor, [30, 49]);
    click(editor, [30, 1], { shift: true }); // away from the grips (ends, midpoint)
    expect(editor.selection.ids).toEqual([ids(editor)[1]]);
  });

  it("PICKADD 0: a pick replaces, shift-click toggles", () => {
    const { editor } = withTwoLines();
    editor.vars.set("PICKADD", 0);
    click(editor, [50, 1]);
    click(editor, [50, 49]);
    expect(editor.selection.ids).toEqual([ids(editor)[1]]);
    click(editor, [50, 1], { shift: true });
    expect(editor.selection.ids).toHaveLength(2);
  });

  it("the click tolerance is in pixels too", () => {
    const { editor } = withTwoLines();
    click(editor, [50, 5], { pixelSize: 0.1 }); // 50 px away: a miss
    expect(editor.selection.ids).toEqual([]);
    editor.key("Escape");
    click(editor, [50, 5], { pixelSize: 1 }); // 5 px from the line: a hit
    expect(editor.selection.ids).toHaveLength(1);
  });

  it("window selection (left to right) needs the entity fully inside", () => {
    const { editor } = withTwoLines();
    editor.vars.set("PICKADD", 0);
    drag(editor, [-10, -10], [110, 10]);
    expect(editor.selection.ids).toEqual([ids(editor)[0]]);
    drag(editor, [-10, -10], [50, 10]);
    expect(editor.selection.ids).toEqual([]);
  });

  it("crossing selection (right to left) selects everything it touches", () => {
    const { editor } = withTwoLines();
    drag(editor, [50, 60], [40, -10]);
    expect(editor.selection.ids).toHaveLength(2);
  });

  it("shows the rubber-band box while dragging", () => {
    const { editor } = withTwoLines();
    at(editor, "move", [0, 0]);
    at(editor, "down", [0, 0]);
    at(editor, "move", [60, 30]);
    expect(editor.preview.box).toMatchObject({
      minX: 0,
      minY: 0,
      maxX: 60,
      maxY: 30,
      mode: "window",
    });
  });

  it("undoing a creation removes it from the selection too", () => {
    const { editor } = withTwoLines();
    click(editor, [50, 49]);
    expect(editor.selection.ids).toHaveLength(1);
    editor.undo();
    expect(editor.selection.ids).toEqual([]);
  });

  it("deleteSelection removes the selected entities in one undoable step", () => {
    const { editor } = withTwoLines();
    drag(editor, [-10, -10], [110, 60]);
    expect(editor.deleteSelection()).toBe(2);
    expect(entities(editor)).toHaveLength(0);
    editor.undo();
    expect(entities(editor)).toHaveLength(2);
  });

  it("press on an entity, its layer gets hidden, release: nothing invisible is selected", () => {
    const { editor } = withTwoLines();
    at(editor, "down", [50, 0]);
    editor.engine.execute(updateLayer({ id: "layer-0", set: { visible: false } }));
    at(editor, "up", [50, 0]);
    expect(editor.selection.ids).toEqual([]);
  });

  it("delete keeps entities on locked layers; hiding a layer deselects its entities", () => {
    const { editor } = make();
    const layer = editor.engine.execute(createLayer({ name: "walls" })).ops[0]?.op as {
      layer: { id: string };
    };
    editor.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    editor.engine.execute(createLine({ a: [0, 5], b: [10, 5], layerId: layer.layer.id }));
    editor.selection.set(ids(editor));
    editor.engine.execute(updateLayer({ id: layer.layer.id, set: { locked: true } }));
    expect(editor.eraseSelection()).toBe("deleted 1 (1 on locked layers kept)");
    editor.selection.set(ids(editor));
    editor.engine.execute(updateLayer({ id: layer.layer.id, set: { visible: false } }));
    expect(editor.selection.ids).toEqual([]);
  });
});

describe("layer states (Step 22)", () => {
  const onLayer = (editor: Editor, set: { frozen?: boolean; locked?: boolean }) => {
    editor.engine.execute(createLayer({ name: "L" }));
    const id = Object.values(editor.engine.doc.layers).find((l) => l.name === "L")?.id as string;
    editor.engine.execute(createLine({ a: [0, 0], b: [10, 0], layerId: id }));
    if (Object.keys(set).length) editor.engine.execute(updateLayer({ id, set }));
  };
  it("a frozen layer's entities cannot be picked, snapped to, or kept selected", () => {
    const { editor } = make();
    onLayer(editor, {});
    editor.selection.set(ids(editor));
    editor.engine.execute(
      updateLayer({ id: entities(editor)[0]?.layerId as string, set: { frozen: true } }),
    );
    expect(editor.selection.ids).toEqual([]);
    click(editor, [5, 0]);
    expect(editor.selection.ids).toEqual([]);
    editor.setTool("line");
    at(editor, "move", [10.5, 0.5]);
    expect(editor.snap).toBeNull(); // the endpoint 10,0 is on a frozen layer
  });
  it("a locked layer's entities still snap but cannot be picked for MOVE", () => {
    const { editor } = make();
    onLayer(editor, { locked: true });
    click(editor, [5, 0]);
    expect(editor.selection.ids).toEqual([]);
    editor.setTool("line");
    at(editor, "move", [10.5, 0.5]);
    expect(editor.snap?.kind).toBe("endpoint");
  });
});

describe("moving", () => {
  it("moves the selection: base point, then destination, with a ghost in between", () => {
    const { editor } = make();
    drawLine(editor, [0, 0], [100, 0]);
    click(editor, [50, 0]);
    editor.setTool("move"); // noun-verb: the selection is used (PICKFIRST)
    expect(editor.hint).toBe("Specify base point or [Displacement] <Displacement>:");
    click(editor, [0, 0]);
    at(editor, "move", [20, 30]);
    expect(editor.preview.ghosts).toMatchObject([{ a: [20, 30], b: [120, 30] }]);
    expect(line(editor)).toMatchObject({ a: [0, 0], b: [100, 0] });
    click(editor, [20, 30]);
    expect(line(editor)).toMatchObject({ a: [20, 30], b: [120, 30] });
    expect(editor.selection.ids).toEqual([]); // the reference deselects after MOVE
    editor.undo();
    expect(line(editor)).toMatchObject({ a: [0, 0], b: [100, 0] });
  });

  it("verb-noun: with nothing selected it asks, clicks add to the set, Enter ends it", () => {
    const { editor } = make();
    drawLine(editor, [0, 0], [100, 0]);
    drawLine(editor, [0, 50], [100, 50]);
    editor.setTool("move");
    expect(editor.hint).toBe("Select objects:");
    click(editor, [50, 0]);
    click(editor, [50, 25]); // a miss starts a window...
    click(editor, [60, 30]); // ...around nothing: it keeps what was picked
    click(editor, [50, 50]); // a click adds, it does not replace
    expect(editor.selection.ids).toHaveLength(2);
    editor.key("Enter");
    expect(editor.hint).toBe("Specify base point or [Displacement] <Displacement>:");
    editor.typed("0,0");
    editor.typed("0,10");
    expect(entities(editor).map((e) => (e as Line).a)).toEqual([
      [0, 10],
      [0, 60],
    ]);
  });

  it("ERASE with a selection erases it and says what stayed on locked layers", () => {
    const { editor } = make();
    drawLine(editor, [0, 0], [100, 0]);
    editor.selection.set(ids(editor));
    editor.typed("e");
    expect(entities(editor)).toHaveLength(0);
    expect(editor.busy).toBe(false);
  });
});

describe("undo inside a gesture steps back the gesture, not the drawing", () => {
  it("mid-polyline, undo takes back the last vertex; the earlier line survives", () => {
    const { editor } = make();
    editor.typed("l");
    editor.typed("0,0");
    editor.typed("10,0");
    editor.typed("");
    editor.typed("pl");
    editor.typed("0,10");
    editor.typed("@10,0");
    editor.typed("@0,10");
    expect(editor.typed("u").ok).toBe(true); // PLINE's own Undo option
    expect(editor.hint).toBe("Specify next point or [Arc/Halfwidth/Length/Undo/Width]:");
    editor.key("Enter");
    expect(entities(editor)).toHaveLength(2);
    expect((entities(editor)[1] as Polyline).pts).toEqual([
      [0, 10],
      [10, 10],
    ]);
  });

  it("inside LINE undo takes back a segment; at Command: it undoes the drawing", () => {
    const { editor } = make();
    editor.typed("l");
    editor.typed("0,0");
    editor.typed("10,0");
    editor.typed("@0,10");
    expect(editor.undo()).toBe("gesture");
    expect(entities(editor)).toHaveLength(1);
    expect(editor.busy).toBe(true); // still in LINE, from 10,0
    editor.key("Escape");
    expect(editor.undo()).toBe("drawing");
    expect(entities(editor)).toHaveLength(0);
    expect(editor.undo()).toBe("nothing");
    expect(editor.typed("u").message).toBe("Everything has been undone");
  });

  it("a started command with no Undo option is cancelled, not the drawing undone", () => {
    const { editor } = make();
    drawLine(editor, [0, 0], [10, 0]);
    editor.setTool("rect");
    click(editor, [0, 0]);
    expect(editor.undo()).toBe("gesture");
    expect(editor.busy).toBe(false);
    expect(entities(editor)).toHaveLength(1);
  });

  it("busy says whether a gesture is in progress, for every tool", () => {
    const { editor } = make();
    expect(editor.busy).toBe(false);
    editor.typed("pl");
    editor.typed("0,0");
    expect(editor.busy).toBe(true);
    editor.key("Escape");
    expect(editor.busy).toBe(false);
  });
});

describe("the command bar", () => {
  it("typed coordinates draw exactly, without a mouse", () => {
    const { editor } = make();
    expect(editor.typed("l").ok).toBe(true);
    editor.typed("0,0");
    editor.typed("@100,0");
    expect(line(editor)).toMatchObject({ a: [0, 0], b: [100, 0] });
  });

  it("relative coordinates chain from the last point; polar at 90° is exact", () => {
    const { editor } = make();
    editor.typed("l");
    editor.typed("10,10");
    editor.typed("@0,40");
    editor.typed("@10<0");
    editor.typed("@10<90");
    expect(line(editor, 2)).toMatchObject({ a: [20, 50], b: [20, 60] });
  });

  it("aliases switch tools and run commands", () => {
    const { editor } = make();
    editor.typed("c");
    expect(editor.toolId).toBe("circle");
    editor.key("Escape");
    editor.typed("pl");
    editor.typed("0,0");
    editor.typed("5,0");
    editor.typed("5,5");
    editor.key("Enter");
    expect(entities(editor)).toHaveLength(1);
    editor.typed("u");
    expect(entities(editor)).toHaveLength(0);
    editor.typed("redo");
    expect(entities(editor)).toHaveLength(1);
    expect(editor.typed("redo").message).toBe("Everything has been redone");
    editor.typed(""); // Enter at Command: repeats the last command
    expect(editor.history.at(-1)).toBe("Everything has been redone");
  });

  it("gives clear feedback for mistakes instead of throwing", () => {
    const { editor } = make();
    const unknown = (name: string) => ({
      ok: false,
      message: `Unknown command "${name}". Type HELP for a list of commands.`,
    });
    expect(editor.typed("banana")).toEqual(unknown("BANANA"));
    expect(editor.typed("constructor")).toEqual(unknown("CONSTRUCTOR"));
    expect(editor.typed("5,5")).toEqual(unknown("5,5"));
    editor.typed("l");
    expect(editor.typed("1e999,0")).toEqual({ ok: false, message: "coordinates out of range" });
    expect(editor.typed("banana")).toEqual({
      ok: false,
      message: "Point or option keyword required.",
    });
    expect(editor.failure).toBeNull(); // the user's mistakes are feedback, not failures
    editor.key("Escape");
    editor.typed("e");
    expect(editor.hint).toBe("Select objects:");
  });
});

describe("errors", () => {
  it("an OpError becomes a status message in the CLI's format; the gesture ends cleanly", () => {
    const failing = {
      append: () => {
        throw new OpError("INVALID", "log is full", { path: ["sink"] });
      },
    };
    const editor = new Editor({ engine: createTestEngine({ sink: failing }), gridSize: 0 });
    editor.setTool("line");
    click(editor, [0, 0]);
    click(editor, [10, 0]);
    expect(editor.error).toBe("INVALID sink: log is full");
    expect(editor.failure).toBe("INVALID sink: log is full");
    at(editor, "move", [20, 20]); // still readable after the mouse moves on
    expect(editor.error).toBe("INVALID sink: log is full");
    expect(entities(editor)).toHaveLength(0);
    expect(editor.hint).toBe("Specify next point or [Undo]:"); // the segment was not drawn
    editor.key("Escape"); // gone at the next deliberate action
    expect(editor.error).toBeNull();
    expect(editor.busy).toBe(false);
  });

  it("anything else is a bug and is NOT swallowed", () => {
    const broken = {
      append: () => {
        throw new TypeError("boom");
      },
    };
    const editor = new Editor({ engine: createTestEngine({ sink: broken }), gridSize: 0 });
    editor.setTool("line");
    click(editor, [0, 0]);
    expect(() => click(editor, [10, 0])).toThrow(/^boom$/); // the original error, untouched
  });
});

describe("notifications", () => {
  it("bumps the version and notifies on every change, until unsubscribed", () => {
    const { editor } = make();
    let calls = 0;
    const off = editor.subscribe(() => calls++);
    const v0 = editor.version;
    editor.setTool("line");
    click(editor, [0, 0]);
    expect(calls).toBeGreaterThan(0);
    expect(editor.version).toBeGreaterThan(v0);
    off();
    const before = calls;
    click(editor, [10, 10]);
    expect(calls).toBe(before);
  });

  it("ONE notification per call, even when a click commits, prunes and re-indexes", () => {
    const { editor } = make();
    let calls = 0;
    editor.subscribe(() => calls++);
    editor.setTool("line");
    at(editor, "down", [0, 0]);
    calls = 0;
    const v = editor.version;
    at(editor, "down", [10, 0]); // runtime state + commit + index + selection prune
    expect(calls).toBe(1);
    expect(editor.version).toBe(v + 1);
    calls = 0;
    editor.engine.execute(createLine({ a: [5, 5], b: [6, 6] })); // the agent, from outside
    expect(calls).toBe(1);
  });

  it("a commit from outside that also prunes the selection is still one notification", () => {
    const { editor } = make();
    editor.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    editor.selection.set(ids(editor));
    let calls = 0;
    editor.subscribe(() => calls++);
    editor.engine.execute(updateLayer({ id: "layer-0", set: { visible: false } })); // commit + prune
    expect(editor.selection.ids).toEqual([]);
    expect(calls).toBe(1);
  });

  it("the preview is computed once per change, however often the UI reads it", () => {
    const { editor } = make();
    editor.setTool("line");
    click(editor, [0, 0]);
    at(editor, "move", [5, 5]);
    expect(editor.preview).toBe(editor.preview);
    const before = editor.preview;
    at(editor, "move", [6, 6]);
    expect(editor.preview).not.toBe(before);
    expect(editor.preview.ghosts).toMatchObject([{ b: [6, 6] }]);
  });

  it("hint changes as the gesture progresses", () => {
    const { editor } = make();
    expect(editor.hint).toBe("Command:"); // at rest, as in the reference
    editor.setTool("circle");
    expect(editor.hint).toBe("Specify center point for circle or [3P/2P/Ttr (tan tan radius)]:");
    click(editor, [0, 0]);
    expect(editor.hint).toMatch(/^Specify radius of circle or \[Diameter\]/);
  });
});

describe("grips (Step 23)", () => {
  it("a selected line shows its three grips; dragging the end grip stretches it through GRIP", () => {
    const { editor } = make();
    drawLine(editor, [0, 0], [100, 0]);
    click(editor, [30, 0]);
    expect(editor.grips).toEqual([
      [0, 0],
      [50, 0],
      [100, 0],
    ]);
    at(editor, "down", [100.5, 0.5]); // within GRIPSIZE pixels of the end grip
    expect(editor.command).toBe("GRIP");
    expect(editor.hint).toBe("Specify stretch point or [Base point/Copy/Undo/eXit]:");
    click(editor, [120, 10]);
    expect(line(editor)).toMatchObject({ a: [0, 0], b: [120, 10] });
    expect(editor.busy).toBe(false);
    expect(editor.grips).toContainEqual([120, 10]); // still selected: grips follow
  });
  it("no grips on a locked layer, none past GRIPOBJLIMIT, none with GRIPS 0", () => {
    const { editor } = make();
    drawLine(editor, [0, 0], [100, 0]);
    click(editor, [30, 0]);
    editor.vars.set("GRIPOBJLIMIT", 0);
    expect(editor.grips).toHaveLength(3);
    editor.vars.set("GRIPS", 0);
    expect(editor.grips).toEqual([]);
    editor.vars.set("GRIPS", 1);
    editor.engine.execute(
      updateLayer({ id: editor.engine.doc.layerOrder[0] as string, set: { locked: true } }),
    );
    expect(editor.grips).toEqual([]);
  });
  it("hover: the object a click would pick, only at rest", () => {
    const { editor } = make();
    drawLine(editor, [0, 0], [100, 0]);
    at(editor, "move", [30, 0.5]);
    expect(editor.hover).toBe(ids(editor)[0]);
    at(editor, "move", [30, 40]);
    expect(editor.hover).toBeNull();
  });
});

describe("Step 23 completed: lasso, cycling, hot grips", () => {
  it("PICKAUTO 5: press and drag draws a lasso; only what it encloses is selected", () => {
    const { editor } = make();
    drawLine(editor, [0, 0], [10, 0]);
    drawLine(editor, [100, 0], [110, 0]);
    editor.vars.set("PICKAUTO", 5);
    at(editor, "move", [-5, -5]);
    at(editor, "down", [-5, -5]);
    for (const p of [
      [20, -5],
      [20, 5],
    ] as Vec2[])
      at(editor, "move", p);
    expect(editor.preview.lasso?.mode).toBe("window");
    at(editor, "up", [-5, 5]);
    expect(editor.selection.ids).toEqual([ids(editor)[0]]);
  });
  it("Shift+Space cycles the overlapping objects; the click picks the one shown", () => {
    const { editor } = make();
    drawLine(editor, [0, 0], [100, 0]);
    drawLine(editor, [0, 0], [100, 0.5]);
    const [first, second] = ids(editor) as [string, string];
    at(editor, "move", [30, 0.1]);
    const top = editor.hover;
    expect(editor.cycle()).toBe(true);
    const other = top === first ? second : first;
    expect(editor.hover).toBe(other);
    click(editor, [30, 0.1]);
    expect(editor.selection.ids).toEqual([other]);
  });
  it("Shift+click grips makes them hot; a click on one hot grip moves them all; Esc cools them", () => {
    const { editor } = make();
    drawLine(editor, [0, 0], [100, 0]);
    click(editor, [30, 0]);
    at(editor, "down", [0, 0], { shift: true });
    at(editor, "down", [100, 0], { shift: true });
    expect(editor.hotGrips).toEqual([
      [0, 0],
      [100, 0],
    ]);
    editor.key("Escape");
    expect(editor.hotGrips).toEqual([]);
    expect(editor.selection.ids).toHaveLength(1); // still selected: Esc cooled the grips only
    at(editor, "down", [0, 0], { shift: true });
    at(editor, "down", [100, 0], { shift: true });
    at(editor, "down", [100, 0]); // the base
    expect(editor.command).toBe("GRIP");
    expect(editor.hotGrips).toHaveLength(2);
    click(editor, [100, 20]);
    expect(line(editor)).toMatchObject({ a: [0, 20], b: [100, 20] });
  });
  it("the grip under the cursor is the hover grip", () => {
    const { editor } = make();
    drawLine(editor, [0, 0], [100, 0]);
    click(editor, [30, 0]);
    at(editor, "move", [50, 0.2]);
    expect(editor.hoverGrip).toEqual([50, 0]);
  });
});

describe("Step 24: drafting aids in the editor", () => {
  const lineFrom = (p: Vec2, autosnap = 7) => {
    const { editor } = make();
    editor.vars.set("AUTOSNAP", autosnap);
    editor.typed("_LINE");
    editor.typed(`${p[0]},${p[1]}`);
    return editor;
  };
  const lastB = (e: Editor) => (e.engine.doc.entities.values().at(-1) as Line).b;

  it("Shift flips ortho for one point; the point is exactly horizontal or vertical", () => {
    const e = lineFrom([0.1, 0.2]);
    click(e, [30.7, 4.3], { shift: true });
    expect(lastB(e)).toEqual([30.7, 0.2]);
    e.vars.set("ORTHOMODE", 1);
    click(e, [32, 50], { shift: true }); // ortho on + Shift = free
    expect(lastB(e)).toEqual([32, 50]);
  });

  it("polar tracking: near 90° the point lands on the angle; a typed distance goes along it", () => {
    const e = lineFrom([10, 10], 7 | 8);
    at(e, "move", [10.3, 40]);
    expect(e.snap).toMatchObject({ kind: "polar", point: [10, 40] });
    e.typed("25"); // direct distance entry along the polar direction
    expect(lastB(e)).toEqual([10, 35]);
  });

  it("direct distance entry follows the cursor when nothing tracks", () => {
    const e = lineFrom([0, 0]);
    at(e, "move", [30, 40]);
    e.typed("10");
    const b = lastB(e);
    expect(b[0]).toBeCloseTo(6, 9);
    expect(b[1]).toBeCloseTo(8, 9);
  });

  it("APERTURE sets the object snap reach in pixels", () => {
    const { editor } = make();
    drawLine(editor, [0, 0], [100, 0]);
    editor.typed("_LINE");
    editor.vars.set("APERTURE", 5);
    at(editor, "move", [104.5, 3]); // 5.4 px away
    expect(editor.snap).toBeNull();
    editor.vars.set("APERTURE", 10);
    at(editor, "move", [104.1, 3]);
    expect(editor.snap).toMatchObject({ kind: "endpoint", point: [100, 0] });
  });

  it("dwell acquires a snap point for tracking; a second dwell releases it", () => {
    const { editor } = make();
    editor.vars.set("AUTOSNAP", 7 | 16);
    drawLine(editor, [0, 0], [100, 0]);
    editor.typed("_LINE");
    editor.typed("50,50");
    at(editor, "move", [100.2, 0.1]);
    editor.dwell();
    expect(editor.acquired.map((a) => a.point)).toEqual([[100, 0]]);
    at(editor, "move", [100.4, 30]); // straight up from the acquired point: a tracking line
    expect(editor.snap).toMatchObject({ kind: "tracking", point: [100, 30] });
    at(editor, "move", [100.2, 0.1]);
    editor.dwell();
    expect(editor.acquired).toHaveLength(0);
  });
});

describe("Step 26: object picks (TRIM, EXTEND, OFFSET)", () => {
  it("a pick is not moved by a snap, and Shift+click in TRIM extends", () => {
    const { editor } = make();
    editor.engine.execute(createLine({ a: [0, 0], b: [100, 0] }));
    editor.engine.execute(createLine({ a: [50, -10], b: [50, 10] }));
    editor.engine.execute(createLine({ a: [120, -10], b: [120, 10] }));
    editor.typed("_TRIM");
    // 2 px from the vertical line's endpoint (50, 10): a snap would pull the pick onto it
    at(editor, "move", [51, 9]);
    expect(editor.snap).toBeNull();
    click(editor, [75, 1]); // the right piece of the horizontal line, 1 px off it
    const lines = () => editor.engine.doc.entities.values() as Line[];
    expect(lines().map((l) => [l.a, l.b])).toContainEqual([
      [0, 0],
      [50, 0],
    ]);
    click(editor, [40, 0], { shift: true }); // Shift: extend the nearer end, past x = 50, to 120
    expect(lines().map((l) => [l.a, l.b])).toContainEqual([
      [0, 0],
      [120, 0],
    ]);
  });

  it("a TRIM click on nothing draws a crossing window to the cursor", () => {
    const { editor } = make();
    editor.engine.execute(createLine({ a: [0, 0], b: [100, 0] }));
    editor.typed("_TRIM");
    click(editor, [60, 30]);
    at(editor, "move", [80, -30]);
    expect(editor.preview.box).toMatchObject({
      minX: 60,
      maxX: 80,
      minY: -30,
      maxY: 30,
      mode: "crossing",
    });
  });
});

describe("Step 27: what a command leaves selected", () => {
  it("MOVE and COPY leave nothing selected; SELECTSIMILAR leaves its result", () => {
    for (const name of ["_MOVE", "_COPY"]) {
      const { editor } = make();
      editor.engine.execute(createLine({ a: [0, 0], b: [100, 0] }));
      editor.typed(name);
      click(editor, [50, 0]);
      expect(editor.selection.ids).toHaveLength(1); // highlighted while the command runs
      editor.typed("");
      click(editor, [0, 50]);
      click(editor, [0, 80]);
      if (name === "_COPY") editor.typed("");
      expect([editor.runtime.prompt, editor.selection.ids]).toEqual(["Command: ", []]);
    }
    const { editor } = make();
    editor.engine.execute(createLine({ a: [0, 0], b: [100, 0] }));
    editor.engine.execute(createLine({ a: [0, 50], b: [100, 50] }));
    editor.typed("_SELECTSIMILAR");
    click(editor, [50, 0]);
    editor.typed("");
    expect(editor.selection.ids).toHaveLength(2);
  });
});

describe("Step 27: STRETCH with the mouse", () => {
  it("a crossing window dragged right to left is the window STRETCH stretches in", () => {
    const { editor } = make();
    editor.engine.execute(createLine({ a: [0, 0], b: [100, 0] }));
    editor.typed("_STRETCH");
    drag(editor, [120, 20], [80, -20]); // crossing: around the right end only
    editor.typed("");
    click(editor, [100, 0]);
    click(editor, [150, 0]);
    expect([line(editor).a, line(editor).b]).toEqual([
      [0, 0],
      [150, 0],
    ]);
    expect(editor.runtime.prompt).toBe("Command: ");
  });
});
