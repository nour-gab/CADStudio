import { headlessRuntime } from "@cadweb/commands";
import { Editor } from "@cadweb/editor";
import { createLayer, createLine, memorySink, updateLayer } from "@cadweb/engine";
import { createTestEngine } from "@cadweb/engine/testkit";
import { createCamera, screenToWorld, Viewport } from "@cadweb/view";
import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  Controller,
  DWELL_MS,
  type MenuItem,
  opensCommandBar,
  WHEEL_LINE_PX,
  WHEEL_MAX_PX,
  wheelFactor,
} from "./controller";

// 800 x 600 screen, zoom 1, world origin at pixel (400, 300). One pixel = one world unit.
const make = () => {
  const sink = memorySink();
  const editor = new Editor({ engine: createTestEngine({ sink }), gridSize: 0 });
  const viewport = new Viewport(createCamera(800, 600));
  return { editor, viewport, sink, c: new Controller(editor, viewport) };
};
const click = (c: Controller, x: number, y: number, button = 0) => {
  c.pointerMove(x, y);
  c.pointerDown(x, y, button);
  c.pointerUp(x, y, button);
};
const count = (e: Editor) => [...e.engine.doc.entities.ids()].length;

describe("Controller: the tutorial's behaviour", () => {
  it("two clicks with the line tool draw a line in WORLD coordinates (y flipped)", () => {
    const { editor, c } = make();
    editor.setTool("line");
    click(c, 400, 300); // world (0, 0)
    click(c, 500, 200); // world (100, 100): up on screen is up in the world
    const [line] = editor.engine.doc.entities.values();
    expect(line).toMatchObject({ type: "line", a: [0, 0], b: [100, 100] });
  });

  it("the middle button pans instead of drawing", () => {
    const { editor, viewport, c } = make();
    editor.setTool("line");
    c.pointerDown(100, 100, 1);
    c.pointerMove(150, 130);
    c.pointerUp(150, 130, 1);
    expect(count(editor)).toBe(0);
    // dragging right/down moved the picture right/down: the camera centre moved left/up in the world
    expect(viewport.camera.cx).toBe(-50);
    expect(viewport.camera.cy).toBe(30);
  });

  it("the wheel zooms around the cursor: the world point under it does not move", () => {
    const { viewport, c } = make();
    const cursor: [number, number] = [650, 120];
    const before = screenToWorld(viewport.camera, cursor);
    c.wheel(cursor[0], cursor[1], -300);
    expect(viewport.camera.zoom).toBeGreaterThan(1);
    const after = screenToWorld(viewport.camera, cursor);
    expect(after[0]).toBeCloseTo(before[0], 9);
    expect(after[1]).toBeCloseTo(before[1], 9);
  });

  it("keyboard shortcuts: Ctrl+Z undoes, Ctrl+Shift+Z redoes, Delete erases the selection", () => {
    const { editor, c } = make();
    editor.setTool("line");
    click(c, 400, 300);
    click(c, 500, 300);
    expect(count(editor)).toBe(1);

    expect(c.key({ key: "z", ctrl: true })).toBe(true);
    expect(count(editor)).toBe(0);
    expect(c.key({ key: "Z", ctrl: true, shift: true })).toBe(true);
    expect(count(editor)).toBe(1);

    editor.setTool("select");
    click(c, 450, 300); // click on the line
    expect(editor.selection.ids).toHaveLength(1);
    c.key({ key: "Delete" });
    expect(count(editor)).toBe(0);
  });

  it("unknown keys are not handled (so the browser keeps its own shortcuts)", () => {
    expect(make().c.key({ key: "F5" })).toBe(false);
  });

  it("fitAll frames the drawing; an empty drawing leaves the camera alone", () => {
    const { editor, viewport, c } = make();
    const start = viewport.camera;
    c.fitAll();
    expect(viewport.camera).toBe(start);

    editor.setTool("rect");
    click(c, 400, 300);
    click(c, 440, 330);
    c.fitAll();
    expect(viewport.camera.zoom).toBeGreaterThan(5);
  });

  it("frame() contains what was drawn, plus the live preview while a tool is mid-gesture", () => {
    const { editor, c } = make();
    editor.setTool("line");
    c.pointerMove(400, 300);
    c.pointerDown(400, 300);
    c.pointerMove(480, 300);
    expect(c.frame().scene.entities).toHaveLength(0);
    expect(c.frame().scene.ghosts).toHaveLength(1);
    c.pointerDown(480, 300);
    expect(c.frame().scene.entities).toHaveLength(1);
    expect(c.frame().scene.ghosts).toHaveLength(0);
    expect(c.frame().svg).toContain('<path d="M400,300L480,300"');
  });

  it("frame() reuses the scene's entity list while only the cursor moves (Step 13 caches)", () => {
    const { editor, c } = make();
    editor.setTool("line");
    click(c, 400, 300);
    click(c, 480, 300);
    const a = c.frame();
    c.pointerMove(300, 200);
    const b = c.frame();
    expect(b.scene.entities).toBe(a.scene.entities);
  });
});

describe("Controller: keys routed by what the user is doing", () => {
  it("Backspace mid-polyline takes back the last vertex; idle, it deletes the selection", () => {
    const { editor, c } = make();
    editor.setTool("line");
    click(c, 400, 300);
    click(c, 500, 300); // a wall
    editor.setTool("select");
    click(c, 450, 300); // selected

    editor.setTool("polyline");
    click(c, 400, 400);
    click(c, 500, 400);
    click(c, 500, 500);
    expect(c.key({ key: "Backspace" })).toBe(true);
    expect(count(editor)).toBe(1); // the wall survives
    c.key({ key: "Enter" });
    expect(editor.engine.doc.entities.values()[1]).toMatchObject({
      type: "polyline",
      pts: [
        [0, -100],
        [100, -100],
      ],
    });

    editor.setTool("select");
    click(c, 420, 300); // on the wall, off its grips (a grip would start GRIP)
    c.key({ key: "Backspace" });
    expect(count(editor)).toBe(1); // idle: the wall was deleted, the polyline stays
  });

  it("right click is Enter: it finishes a polyline (AutoCAD's habit)", () => {
    const { editor, c } = make();
    editor.setTool("polyline");
    click(c, 400, 300);
    click(c, 500, 300);
    click(c, 500, 200);
    click(c, 0, 0, 2);
    expect(editor.engine.doc.entities.values()[0]).toMatchObject({
      type: "polyline",
      closed: false,
    });
    expect(editor.busy).toBe(false);
  });

  it("an empty command bar Enter is Enter; text is a point or a command", () => {
    const { editor, c } = make();
    c.submit("pl");
    c.submit("0,0");
    c.submit("@10,0");
    c.submit("   ");
    expect(editor.engine.doc.entities.values()[0]).toMatchObject({
      pts: [
        [0, 0],
        [10, 0],
      ],
    });
  });

  it("printable keys over the drawing start a command, shortcuts and Space don't", () => {
    expect(opensCommandBar({ key: "L" })).toBe(true);
    expect(opensCommandBar({ key: "@" })).toBe(true);
    expect(opensCommandBar({ key: "5" })).toBe(true);
    expect(opensCommandBar({ key: " " })).toBe(false);
    expect(opensCommandBar({ key: "z", ctrl: true })).toBe(false);
    expect(opensCommandBar({ key: "Enter" })).toBe(false);
    expect(opensCommandBar({ key: "F5" })).toBe(false);
  });
});

describe("Controller: navigation on a laptop", () => {
  it("Space + left drag pans and draws nothing; releasing Space draws again", () => {
    const { editor, viewport, c } = make();
    editor.setTool("line");
    expect(c.key({ key: " " })).toBe(true); // handled: the page must not scroll
    c.pointerDown(100, 100);
    c.pointerMove(160, 100);
    c.pointerUp(160, 100);
    expect(viewport.camera.cx).toBe(-60);
    expect(editor.runtime.started).toBe(false); // no first point was placed
    c.keyUp({ key: " " }); // a hold that panned is not Enter
    expect(editor.command).toBe("LINE");
    click(c, 400, 300);
    expect(editor.runtime.started).toBe(true);
  });

  it("Shift pressed or released with the cursor still flips ortho in the preview at once", () => {
    const { editor, c } = make();
    editor.setTool("line");
    click(c, 400, 300); // world (0, 0)
    c.pointerMove(500, 250); // world (100, 50)
    expect(editor.cursor).toEqual([100, 50]);
    c.shift(true);
    expect(editor.cursor).toEqual([100, 0]); // locked horizontal before the mouse moves
    c.shift(false);
    expect(editor.cursor).toEqual([100, 50]);
  });

  it("a Space tap is Enter: it finishes a command, and at Command: repeats the last one", () => {
    const { editor, c } = make();
    c.submit("c");
    click(c, 400, 300);
    click(c, 410, 300); // a circle; CIRCLE ends
    expect(editor.busy).toBe(false);
    c.key({ key: " " });
    c.keyUp({ key: " " });
    expect(editor.command).toBe("CIRCLE");
    expect(c.status().prompt).toBe(
      "Specify center point for circle or [3P/2P/Ttr (tan tan radius)]:",
    );
  });

  it("while panning, the editor sees nothing: no moves, no release", () => {
    const { editor, c } = make();
    c.pointerMove(400, 300);
    const cursor = editor.cursor;
    const version = editor.version;
    for (const space of [false, true]) {
      if (space) c.key({ key: " " });
      const button = space ? 0 : 1; // middle drag, or Space + left drag
      c.pointerDown(400, 300, button);
      c.pointerMove(450, 320);
      c.pointerUp(450, 320, button);
      c.keyUp({ key: " " });
      expect(editor.cursor).toBe(cursor);
      expect(editor.version).toBe(version);
    }
  });

  it("a cancelled pointer never leaves a pan stuck on", () => {
    const { viewport, c } = make();
    c.pointerDown(100, 100, 1);
    c.pointerCancel();
    const cam = viewport.camera;
    c.pointerMove(300, 300);
    expect(viewport.camera).toBe(cam);
  });

  it("Firefox's line deltas zoom like pixel deltas; one event's zoom is capped", () => {
    expect(wheelFactor(3, 1)).toBeCloseTo(wheelFactor(3 * WHEEL_LINE_PX, 0), 12);
    expect(wheelFactor(3, 1)).toBeLessThan(0.9); // a real zoom step, not 0.45%
    expect(wheelFactor(1e6)).toBe(wheelFactor(WHEEL_MAX_PX));
    expect(wheelFactor(Number.NaN)).toBe(1);
  });
});

describe("Controller: the status line", () => {
  it("shows the tool's prompt from the start (the tutorial showed an empty string)", () => {
    const { c } = make();
    expect(c.status()).toMatchObject({
      prompt: expect.any(String),
      message: null,
      count: "0 entities",
    });
    expect(c.status().prompt.length).toBeGreaterThan(0);
  });

  it("an answer that only repeats the prompt is not shown twice", () => {
    const { c } = make();
    c.submit("l"); // the editor answers with LINE's prompt
    expect(c.status().message).toBeNull();
    expect(c.status().prompt).toBe("Specify first point:");
  });

  it("shows the prompt's options to click, the last transcript lines, and autocompletes", () => {
    const { c } = make();
    expect(c.complete("ci")).toEqual(["CIRCLE", "CIRCLERAD"]);
    c.submit("c");
    expect(c.status().options).toEqual(["3P", "2P", "Ttr (tan tan radius)"]);
    expect(c.complete("c")).toEqual([]); // mid-command, text is an answer, not a command
    c.submit("2P"); // what clicking the option does
    expect(c.status().prompt).toBe("Specify first end point of circle's diameter:");
    expect(c.status().history.length).toBeGreaterThan(0);
    expect(c.status().history.length).toBeLessThanOrEqual(3);
  });

  it("a command's answer is shown until the next click or key", () => {
    const { c } = make();
    c.submit("banana");
    const unknown = 'Unknown command "BANANA". Type HELP for a list of commands.';
    expect(c.status().message).toBe(unknown);
    c.pointerMove(10, 10);
    expect(c.status().message).toBe(unknown); // a mouse move does not erase it
    click(c, 10, 10);
    expect(c.status().message).toBeNull();
  });

  it("Delete says what it did, locks included; the count is singular for one", () => {
    const { editor, c } = make();
    editor.setTool("line");
    click(c, 400, 300);
    click(c, 500, 300);
    expect(c.status().count).toBe("1 entity");
    c.key({ key: "Delete" });
    expect(c.status().message).toBe("nothing selected");
    editor.selection.set([...editor.engine.doc.entities.ids()]);
    editor.engine.execute(updateLayer({ id: editor.layerId, set: { locked: true } }));
    c.key({ key: "Delete" });
    expect(c.status().message).toBe("deleted 0 (1 on locked layers kept)");
  });
});

// ---- properties ----

type Nav =
  | { k: "wheel"; x: number; y: number; d: number; mode: number }
  | { k: "drag"; x: number; y: number; dx: number; dy: number; space: boolean }
  | { k: "resize"; w: number; h: number }
  | { k: "fit" };
const px = fc.integer({ min: 0, max: 800 });
const arbNav: fc.Arbitrary<Nav> = fc.oneof(
  fc.record({
    k: fc.constant("wheel" as const),
    x: px,
    y: px,
    d: fc.integer({ min: -2000, max: 2000 }),
    mode: fc.constantFrom(0, 1, 2),
  }),
  fc.record({
    k: fc.constant("drag" as const),
    x: px,
    y: px,
    dx: fc.integer({ min: -500, max: 500 }),
    dy: fc.integer({ min: -500, max: 500 }),
    space: fc.boolean(),
  }),
  fc.record({
    k: fc.constant("resize" as const),
    w: fc.integer({ min: 1, max: 3000 }),
    h: fc.integer({ min: 1, max: 3000 }),
  }),
  fc.record({ k: fc.constant("fit" as const) }),
);
const nav = (c: Controller, v: Nav) => {
  if (v.k === "wheel") c.wheel(v.x, v.y, v.d, v.mode);
  if (v.k === "resize") c.viewport.setSize(v.w, v.h);
  if (v.k === "fit") c.fitAll();
  if (v.k === "drag") {
    if (v.space) c.key({ key: " " });
    const button = v.space ? 0 : 1;
    c.pointerDown(v.x, v.y, button);
    c.pointerMove(v.x + v.dx, v.y + v.dy);
    c.pointerUp(v.x + v.dx, v.y + v.dy, button);
    if (v.space) c.keyUp({ key: " " });
  }
};

describe("Controller: status-bar toggles and theme", () => {
  it("F3 suspends object snaps and brings back the same ones; F7 and F9 flip grid and snap", () => {
    const { editor, c } = make();
    editor.typed("LINE");
    click(c, 400, 300);
    click(c, 500, 300);
    editor.key("Enter"); // a line from world (0,0) to (100,0)
    editor.typed("LINE"); // snaps run while a command asks for a point
    c.pointerMove(501, 301); // 1 px from the endpoint
    expect(editor.snap?.kind).toBe("endpoint");
    expect(c.key({ key: "F3" })).toBe(true);
    c.pointerMove(501, 301);
    expect(editor.snap).toBeNull();
    expect(c.status().toggles.OSNAP).toBe(false);
    c.key({ key: "F3" });
    expect(editor.vars.get("OSMODE")).toBe(55); // the chosen snaps were kept
    expect(c.status().toggles.OSNAP).toBe(true);

    const grid = c.status().toggles.GRID;
    c.key({ key: "F7" });
    expect(c.status().toggles.GRID).toBe(!grid);
    const snap = c.status().toggles.SNAP;
    c.key({ key: "F9" });
    expect(editor.vars.get("SNAPMODE")).toBe(snap ? 0 : 1);
  });

  it("a ribbon button cancels the running command, then types its input", () => {
    const { editor, c } = make();
    c.run(["_LINE"]);
    click(c, 400, 300);
    c.run(["_CIRCLE", "2P"]);
    expect(editor.command).toBe("CIRCLE");
    expect(editor.hint).toContain("first end point of circle's diameter");
    expect(editor.history).toContain("*Cancel*");
  });

  it("the theme switches the canvas to Catppuccin Latte and back to Mocha", () => {
    const { c } = make();
    expect(c.status().theme).toBe("dark");
    expect(c.frame().svg).toContain('fill="#1e1e2e"');
    c.toggleTheme();
    expect(c.status().theme).toBe("light");
    expect(c.frame().svg).toContain('fill="#eff1f5"');
  });
});

describe("Controller: properties", () => {
  it("navigating never edits: no record, no change, whatever the user does with the view", () => {
    fc.assert(
      fc.property(fc.array(arbNav, { maxLength: 40, size: "max" }), (moves) => {
        const { editor, sink, c } = make();
        editor.setTool("line"); // the most dangerous tool to leak a click into
        c.submit("0,0");
        c.submit("10,0");
        c.submit(""); // Enter ends LINE
        const doc = editor.engine.doc;
        const records = sink.records.length;
        for (const m of moves) nav(c, m);
        expect(sink.records.length).toBe(records); // panning is not an edit (and not RL data)
        expect(editor.engine.doc).toBe(doc);
        expect(editor.busy).toBe(false);
        expect(() => c.frame()).not.toThrow();
      }),
    );
  });

  it("zooming in then out by the same wheel steps returns to the same zoom", () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: -600, max: 600 }), { maxLength: 20 }),
        px,
        px,
        (deltas, x, y) => {
          const { viewport, c } = make();
          for (const d of deltas) c.wheel(x, y, d);
          for (const d of [...deltas].reverse()) c.wheel(x, y, -d);
          expect(viewport.camera.zoom).toBeCloseTo(1, 9);
        },
      ),
    );
  });

  it("any mix of drawing and navigation keeps the frame and the status consistent", () => {
    type Ev =
      | Nav
      | { k: "click"; x: number; y: number; b: number }
      | { k: "key"; key: string; ctrl: boolean }
      | { k: "text"; t: string }
      | { k: "tool"; t: "select" | "line" | "polyline" | "rect" | "move" }
      | { k: "layer" };
    const arbEv: fc.Arbitrary<Ev> = fc.oneof(
      { weight: 2, arbitrary: arbNav },
      {
        weight: 6,
        arbitrary: fc.record({
          k: fc.constant("click" as const),
          x: px,
          y: px,
          b: fc.constantFrom(0, 0, 0, 1, 2),
        }),
      },
      {
        weight: 2,
        arbitrary: fc.record({
          k: fc.constant("key" as const),
          key: fc.constantFrom("Backspace", "Delete", "Escape", "Enter", "z", "y", " "),
          ctrl: fc.boolean(),
        }),
      },
      {
        weight: 1,
        arbitrary: fc.record({
          k: fc.constant("text" as const),
          t: fc.constantFrom("", "l", "pl", "@10,0", "u", "erase", "?"),
        }),
      },
      {
        weight: 1,
        arbitrary: fc.record({
          k: fc.constant("tool" as const),
          t: fc.constantFrom(
            "select" as const,
            "line" as const,
            "polyline" as const,
            "rect" as const,
            "move" as const,
          ),
        }),
      },
      { weight: 1, arbitrary: fc.constant({ k: "layer" as const }) },
    );
    fc.assert(
      fc.property(fc.array(arbEv, { maxLength: 80, size: "max" }), (events) => {
        const { editor, c } = make();
        for (const ev of events) {
          if (ev.k === "click") click(c, ev.x, ev.y, ev.b);
          else if (ev.k === "key") {
            c.key({ key: ev.key, ctrl: ev.ctrl });
            c.keyUp({ key: ev.key });
          } else if (ev.k === "text") c.submit(ev.t);
          else if (ev.k === "tool") editor.setTool(ev.t);
          else if (ev.k === "layer") {
            try {
              editor.engine.execute(createLayer({ name: "walls" }));
            } catch {
              /* duplicate name: fine */
            }
          } else nav(c, ev);
          expect(editor.failure).toBeNull(); // nothing a user does reaches an engine error
          const { scene, svg } = c.frame();
          const n = [...editor.engine.doc.entities.ids()].length;
          expect(c.status().count).toBe(`${n} ${n === 1 ? "entity" : "entities"}`);
          expect(scene.entities.length).toBeLessThanOrEqual(n);
          expect(svg.startsWith("<svg")).toBe(true);
        }
      }),
      { numRuns: 150 },
    );
  });
});

describe("Controller: one runtime for every client", () => {
  it("the web command line and a headless runtime (CLI, parity, evals) write the same transcript", () => {
    const inputs = [
      "L",
      "0,0",
      "10,0",
      "@0,5",
      "U",
      "",
      "C",
      "D",
      "2P",
      "0,0",
      "4,0",
      "banana",
      "REC",
      "0,0",
      "3,3",
    ];
    const { editor, c } = make();
    const headless = headlessRuntime(createTestEngine());
    for (const i of inputs) {
      c.submit(i);
      headless.submit(i);
    }
    expect(editor.history).toEqual(headless.history);
    expect(editor.history.length).toBeGreaterThan(10);
  });
});

describe("Step 21: ZOOM, the context menu, themes", () => {
  it("ZOOM Window then Previous comes back; Extents skips frozen layers", () => {
    const { editor, viewport, c } = make();
    const start = viewport.camera;
    editor.typed("ZOOM");
    editor.typed("0,0");
    editor.typed("100,100");
    expect(viewport.camera).not.toBe(start);
    editor.typed("Z");
    editor.typed("P");
    expect(viewport.camera).toMatchObject({ cx: start.cx, cy: start.cy, zoom: start.zoom });
    editor.engine.execute(createLayer({ name: "F" }));
    const f = Object.values(editor.engine.doc.layers).find((l) => l.name === "F")?.id as string;
    editor.typed("CIRCLE");
    editor.typed("0,0");
    editor.typed("10");
    editor.engine.execute(createLine({ a: [1000, 0], b: [2000, 0], layerId: f }));
    editor.engine.execute(updateLayer({ id: f, set: { frozen: true } }));
    c.run(["_ZOOM", "_E"]);
    const [x] = screenToWorld(viewport.camera, [viewport.camera.width, 0]);
    expect(x).toBeLessThan(100); // fitted to the circle, not to the frozen line at x = 2000
  });

  it("right click: Enter while a command runs, a menu when idle, with selection items", () => {
    const { editor, c } = make();
    editor.typed("LINE");
    expect(c.contextMenu()).toBeNull();
    c.key({ key: "Escape" });
    editor.typed("CIRCLE");
    editor.typed("0,0");
    editor.typed("5");
    expect(c.contextMenu()?.map((i) => i.label)).toEqual(["Repeat CIRCLE", "Undo", "Zoom Extents"]);
    click(c, 405, 300); // on the circle: selected
    const menu = c.contextMenu() ?? [];
    expect(menu.map((i) => i.label)).toContain("Erase");
    c.choose(menu.find((i) => i.label === "Erase") as MenuItem);
    expect(count(editor)).toBe(0);
  });

  it("COLORTHEME 2 is high contrast; the toggle goes back to dark", () => {
    const { c } = make();
    c.setTheme("contrast");
    expect(c.status().theme).toBe("contrast");
    c.toggleTheme();
    expect(c.status().theme).toBe("dark");
  });
});

describe("Controller: selection cycling (Step 23)", () => {
  it("Shift+Space over two overlapping lines cycles; plain Space is still Enter", () => {
    const { editor, c } = make();
    editor.setTool("line");
    click(c, 400, 300);
    click(c, 500, 300);
    c.key({ key: "Escape" });
    editor.setTool("line");
    click(c, 400, 300);
    click(c, 500, 300);
    c.key({ key: "Escape" });
    c.pointerMove(450, 300);
    const top = editor.hover;
    expect(c.key({ key: " ", shift: true })).toBe(true);
    expect(editor.hover).not.toBe(top);
    expect(editor.hover).not.toBeNull();
  });
});

describe("Controller: drafting aids (Step 24)", () => {
  afterEach(() => vi.useRealTimers());

  /** LINE from world (5, 5), waiting for the next point. */
  const lineFrom = () => {
    const m = make();
    m.c.submit("_LINE");
    m.c.submit("5,5");
    return m;
  };

  it("F8 ortho and F10 polar exclude each other; F11 and F12 flip tracking and dynamic input", () => {
    const { c } = make();
    expect(c.status().toggles).toMatchObject({ POLAR: true, ORTHO: false }); // AUTOSNAP 63
    c.key({ key: "F8" });
    expect(c.status().toggles).toMatchObject({ POLAR: false, ORTHO: true });
    c.key({ key: "F10" });
    expect(c.status().toggles).toMatchObject({ POLAR: true, ORTHO: false });
    const { OTRACK, DYN } = c.status().toggles;
    c.key({ key: "F11" });
    c.key({ key: "F12" });
    expect(c.status().toggles).toMatchObject({ OTRACK: !OTRACK, DYN: !DYN });
  });

  it("Shift + right click while picking opens the snap menu instead of Enter; a choice is a one-off snap", () => {
    const { editor, c } = lineFrom();
    c.pointerDown(450, 300, 2, true);
    expect(editor.busy).toBe(true); // not Enter
    const menu = c.contextMenu(true);
    const end = menu?.find((i) => i.label === "Endpoint");
    expect(end?.input).toEqual(["_END"]);
    if (end) c.choose(end);
    expect(editor.runtime.override).toBe("endpoint");
    expect(make().c.contextMenu(true)?.[0]?.label).not.toBe("Temporary track point"); // idle: usual menu
  });

  it("typed in the dynamic input tooltip, a second point is relative; on the command line, absolute", () => {
    const run = (atCursor: boolean, dyn: boolean) => {
      const { editor, c } = lineFrom();
      if (!dyn) c.key({ key: "F12" });
      c.submit("10,0", atCursor);
      const [line] = editor.engine.doc.entities.values();
      return line && "b" in line ? line.b : null;
    };
    expect(run(true, true)).toEqual([15, 5]);
    expect(run(false, true)).toEqual([10, 0]);
    expect(run(true, false)).toEqual([10, 0]);
  });

  it("the tooltip follows the cursor with the prompt while a command runs", () => {
    const { c } = lineFrom();
    c.pointerMove(120, 80);
    expect(c.status().tooltip).toMatchObject({ x: 120, y: 80 });
    expect(c.status().tooltip?.text).toContain("next point");
    c.key({ key: "F12" });
    expect(c.status().tooltip).toBeNull();
  });

  it("with Shift held the tooltip sits at the ortho point, under the snap label, not at the mouse", () => {
    const { c } = lineFrom(); // from world (5, 5) = screen (405, 295)
    c.pointerMove(120, 80, true);
    expect(c.status().tooltip).toMatchObject({ x: 120, y: 295 });
  });

  it("resting on a snap point acquires it for tracking; moving away first does not", () => {
    vi.useFakeTimers();
    const { editor, c } = make();
    c.submit("_LINE");
    c.submit("0,0");
    c.submit("100,0");
    c.submit("");
    c.submit("_LINE");
    c.submit("0,50");
    c.pointerMove(500, 300); // the endpoint (100, 0)
    vi.advanceTimersByTime(DWELL_MS - 1);
    c.pointerMove(700, 100); // nothing to snap: the timer is cancelled
    vi.advanceTimersByTime(DWELL_MS);
    expect(editor.acquired).toHaveLength(0);
    c.pointerMove(500, 300);
    vi.advanceTimersByTime(DWELL_MS);
    expect(editor.acquired.map((a) => a.point)).toEqual([[100, 0]]);
  });

  it("Tab cycles the object snaps under the cursor", () => {
    const { editor, c } = make();
    c.submit("_LINE");
    c.submit("0,0");
    c.submit("100,0");
    c.submit("");
    c.submit("_CIRCLE");
    c.submit("100,0");
    c.submit("3");
    c.submit("_LINE");
    c.submit("0,50");
    c.pointerMove(500, 300); // endpoint and centre at (100, 0), quadrants and an intersection near
    const first = editor.snap?.kind;
    expect(c.key({ key: "Tab" })).toBe(true);
    expect(editor.snap?.kind).not.toBe(first);
  });
});

describe("Controller: ribbon macros (Step 25)", () => {
  it("Tan, Tan, Tan: each \\ waits for a pick, then the next TAN is typed", () => {
    const { editor, c } = make();
    for (const t of ["_LINE", "0,0", "40,0", "0,30", "C"]) c.submit(t);
    c.run(["_CIRCLE", "3P", "_TAN", "\\", "_TAN", "\\", "_TAN"]);
    click(c, 420, 300); // (20, 0) on the bottom side
    expect(editor.runtime.override).toBe("tangent");
    click(c, 420, 285); // (20, 15) on the hypotenuse
    click(c, 400, 285); // (0, 15) on the left side
    const circle = editor.engine.doc.entities.values().at(-1);
    expect(circle?.type).toBe("circle");
    if (circle?.type === "circle") expect(circle.r).toBeCloseTo(10, 6); // the incircle
  });

  it("Escape drops a waiting macro", () => {
    const { editor, c } = make();
    c.run(["_CIRCLE", "3P", "_TAN", "\\", "_TAN"]);
    c.key({ key: "Escape" });
    c.submit("_LINE");
    c.submit("0,0");
    expect(editor.runtime.override).toBeNull();
  });
});
