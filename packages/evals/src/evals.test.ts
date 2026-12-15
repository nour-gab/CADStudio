import { defaultCommands, runScript } from "@cadweb/commands";
import { describe, expect, it } from "vitest";
import { CHECKERS } from "./checkers";
import { runTask, session } from "./runner";
import { TaskSchema } from "./task";
import { TASKS } from "./tasks";

const byId = (id: string) => {
  const t = TASKS.find((x) => x.id === id);
  if (!t) throw new Error(id);
  return t;
};

describe("eval tasks", () => {
  it("every task is solvable with the commands that ship: its reference solution passes", () => {
    for (const t of TASKS) {
      const r = runTask(t, t.solution);
      expect({ id: t.id, ...r, transcript: undefined }).toEqual({
        id: t.id,
        pass: true,
        score: 1,
        reasons: [],
        transcript: undefined,
      });
    }
  });

  it("start and solution scripts end back at Command: and no input is refused", () => {
    for (const t of TASKS) {
      const { runtime } = session();
      for (const script of [t.start, t.solution]) {
        runScript(runtime, script);
        const bad = runtime.history.filter((l) =>
          /required|Invalid|Unknown|Cannot|not found/.test(l),
        );
        expect({ id: t.id, running: runtime.running, bad }).toEqual({
          id: t.id,
          running: false,
          bad: [],
        });
      }
    }
  });

  it("ids are unique, every checker exists, and both splits are used", () => {
    expect(new Set(TASKS.map((t) => t.id)).size).toBe(TASKS.length);
    for (const t of TASKS) expect(CHECKERS[t.checker]).toBeDefined();
    expect(new Set(TASKS.map((t) => t.split))).toEqual(new Set(["train", "heldout"]));
  });

  it("the schema refuses a malformed task", () => {
    const t = byId("general/line-segment");
    expect(TaskSchema.safeParse({ ...t, split: "test" }).success).toBe(false);
    expect(TaskSchema.safeParse({ ...t, tolerance: 0 }).success).toBe(false);
    expect(TaskSchema.safeParse({ ...t, extra: 1 }).success).toBe(false);
  });
});

describe("sabotage: a nearly correct drawing fails its checker", () => {
  const fails = (id: string, answer: string, reason: RegExp) => {
    const r = runTask(byId(id), answer);
    expect(r.pass).toBe(false);
    expect(r.reasons.join("; ")).toMatch(reason);
    return r;
  };

  it("line: an endpoint off by 0.01", () => {
    fails("general/line-segment", "LINE 0,0 120,50.01 \n", /missing: line/);
  });
  it("line: drawn backwards is still correct", () => {
    expect(runTask(byId("general/line-segment"), "LINE 120,50 0,0 \n").pass).toBe(true);
  });
  it("circle: the radius given as the diameter (the classic mistake)", () => {
    const r = fails("mechanical/bore-circle", "CIRCLE 50,50 40\n", /missing: circle/);
    expect(r.score).toBe(0);
  });
  it("rectangle: width and height swapped", () => {
    fails("architecture/room-outline", "RECTANG 0,0 @3000,4000\n", /missing: closed polyline/);
  });
  it("rectangle: started from another corner, the other way round, still correct", () => {
    expect(runTask(byId("architecture/room-outline"), "RECTANG 4000,3000 0,0\n").pass).toBe(true);
  });
  it("polyline: one vertex missing, or drawn as separate lines", () => {
    fails("civil/road-centreline", "PLINE 0,0 100,0 250,50 \n", /missing: open polyline/);
    fails("civil/road-centreline", "LINE 0,0 100,0 150,50 250,50 \n", /unexpected: line/);
  });
  it("move: copied instead of moved leaves an extra hole (score shows it was close)", () => {
    const r = fails("mechanical/move-hole", "CIRCLE 30,-15 5\n", /unexpected: circle/);
    expect(r.score).toBe(0.5);
  });
  it("erase: the circle erased instead of the line", () => {
    fails("general/erase-construction-line", "ERASE 25,0 \n", /missing: circle/);
  });
  it("arc: bulging the wrong way (the other half of the circle)", () => {
    fails("mechanical/slot-end-arc", "ARC 100,20 80,0 100,-20\n", /missing: arc/);
  });
  it("arc: a curve to the right point that is not tangent to the straight", () => {
    fails("civil/road-curve", "ARC 100,0 120,5 150,50\n", /missing: arc/);
  });
  it("PLINE: the right path but thin, or the curve not tangent", () => {
    fails("civil/kerb-return", "PLINE 0,0 50,0 A 60,10 L 60,50 \n", /missing: open polyline/);
    fails("civil/kerb-return", "PLINE 0,0 W 0.2 0.2 50,0 A S 57,3 60,10 L 60,50 \n", /missing/);
  });
  it("PLINE: drawn from the other end still passes (bulges flip, widths swap)", () => {
    expect(
      runTask(byId("civil/kerb-return"), "PLINE 60,50 W 0.2 0.2 60,10 A D 270 50,0 L 0,0 \n").pass,
    ).toBe(true);
  });
  it("RECTANG: chamfered instead of filleted", () => {
    fails("mechanical/rounded-plate", "RECTANG C 5 5 0,0 100,60\n", /missing: closed polyline/);
  });
  it("POLYGON: inscribed instead of circumscribed", () => {
    fails("mechanical/hex-nut", "POLYGON 6 0,0 I 10\n", /missing: closed polyline/);
  });
  it("ELLIPSE: the full width given as the other half axis", () => {
    fails("architecture/elliptical-table", "ELLIPSE C 0,0 600,0 800\n", /missing: ellipse/);
  });
  it("DONUT: radii typed as diameters", () => {
    fails("electrical/solder-pads", "DONUT 0.5 1.5 0,0 10,0 \n", /missing: closed polyline/);
  });
  it("POINT: the right points in the default style (a dot nobody sees on paper)", () => {
    const r = fails("civil/setting-out-points", "POINT 0,0\nPOINT 25,0\nPOINT 25,18\n", /PDMODE/);
    expect(r.score).toBeGreaterThan(0.5);
  });
  it("XLINE: the mitre line at 45° through the wrong point, or drawn as a finite line", () => {
    fails(
      "mechanical/projection-lines",
      "XLINE H 0,20 0,0 \nXLINE A 45 60,10 \n",
      /missing: xline/,
    );
    fails(
      "mechanical/projection-lines",
      "XLINE H 0,20 0,0 \nLINE 60,0 100,40 \n",
      /unexpected: line/,
    );
  });
  it("XLINE Offset: both guides on the same side; RAY: a ray from the corner, not the observer", () => {
    fails("architecture/wall-guides", "XLINE O 150 50,15 0,100 50,15 0,300 \n", /missing: xline/);
    fails("civil/sight-lines", "RAY 30,10 0,0 \nRAY 0,0 30,-10 \n", /missing: ray/);
  });
  it("TRIM: the inner halves kept (the wrong piece of each circle)", () => {
    fails("mechanical/slot-trim", "TRIM 5,5 45,5 2,0 48,0 2,10 48,10 \n", /missing: arc/);
  });
  it("OFFSET: to the inside instead of the outside; EXTEND: only one end reached", () => {
    fails("architecture/wall-offset", "OFFSET 20 200,0 200,50 \n", /missing: closed polyline/);
    fails("mechanical/ribs-extend", "EXTEND 60,10 60,25 \n", /missing: line/);
  });
  it("FILLET keeps the wrong sides; CHAMFER only one corner", () => {
    fails("mechanical/bracket-fillet", "LINE -10,0 0,0 \nFILLET R 10 -5,0 0,20\n", /missing: line/);
    fails("mechanical/plate-chamfer", "CHAMFER D 5 5 40,0 0,25\n", /missing: closed polyline/);
  });
  it("COPY one hole too few; MIRROR erasing the source; SCALE about the centre", () => {
    fails("mechanical/hole-row-copy", "COPY 13,10  10,10 A 4 30,10 \n", /missing: circle/);
    fails("mechanical/bracket-mirror", "MIRROR 20,0 40,10  0,0 0,10 Y\n", /missing: line/);
    fails("mechanical/plate-scale", "SCALE 5,0  5,2.5 2\n", /missing: closed polyline/);
    fails("mechanical/arm-rotate", "ROTATE 25,0  0,0 -30\n", /missing: line/);
  });
  it("STRETCH a window round the whole plate; an array a step short, a hole short, a post off", () => {
    fails(
      "mechanical/plate-stretch",
      "STRETCH C 45,25 -5,-5  0,0 10,0\n",
      /missing: closed polyline/,
    );
    fails("mechanical/hole-grid", "ARRAYRECT 12,10  COU 4 3 S 15 14 \n", /missing: circle/);
    fails("mechanical/flange-bolts", "ARRAYPOLAR 23,0  0,0 I 5 \n", /missing: circle/);
    fails("mechanical/slot-row", "ARRAY 0,5  R COU 4 1 S 10 1 \n", /missing: closed polyline/);
    fails("architecture/fence-posts", "ARRAYPATH 2,0  50,0 I 20  \n", /missing: circle/);
  });
  it("BREAK the wrong span; JOIN only two lines; EXPLODE nothing; PEDIT Width instead of Close", () => {
    fails("architecture/door-opening", "BREAK 50,0 F 40,0 60,0\n", /missing: line/);
    fails("mechanical/shaft-split", "BREAKATPOINT 10,0 40,0\n", /missing: line/);
    fails("mechanical/outline-join", "JOIN 20,0 40,10  \n", /missing: closed polyline/);
    fails("mechanical/plate-explode", "EXPLODE 99,99 99,99 \n", /missing: line/);
    fails("mechanical/profile-close", "PEDIT 20,0 W 1 \n", /missing: closed polyline/);
  });
  it("LENGTHEN the wrong end; ALIGN scaled; DIVIDE in 4; MEASURE from the right; OVERKILL with no merging", () => {
    fails("mechanical/shaft-lengthen", "LENGTHEN T 50 1,0 \n", /missing: line/);
    fails(
      "mechanical/plate-align",
      "ALIGN 5,0  0,0 20,20 10,0 20,40  Y\n",
      /missing: closed polyline/,
    );
    fails("architecture/beam-divide", "DIVIDE 50,0 4\n", /missing: point/);
    fails("architecture/joist-marks", "MEASURE 99,0 40\n", /missing: point/);
    fails("mechanical/edge-cleanup", "OVERKILL ALL  P N E N \n", /missing: line/);
  });
  it("PASTECLIP at the centre, not the base; CUTCLIP pasted at the old place; COPYCLIP for COPYBASE; PASTECLIP for PASTEORIG", () => {
    fails("mechanical/hole-paste", "COPYCLIP 13,10  PASTECLIP 40,10\n", /missing: circle/);
    fails("mechanical/hole-cut", "CUTCLIP 55,50  PASTECLIP 45,45\n", /missing: circle/);
    fails("architecture/sill-copybase", "COPYCLIP 5,0  PASTECLIP 30,0\n", /missing: line/);
    fails("mechanical/hole-transfer", "PASTECLIP 0,0\n", /missing: circle/);
  });
  it("Ttr: the circle in the opposite corner", () => {
    fails("mechanical/corner-round-ttr", "CIRCLE T -10,0 0,-10 8\n", /missing: circle/);
  });
});

describe("Select objects from the keyboard (what scripts and the agent use)", () => {
  it("a point picks the object there, ALL picks everything, Enter ends; each says n found", () => {
    const { engine, runtime } = session();
    for (const i of ["CIRCLE", "0,0", "5", "LINE", "-10,0", "10,0", "", "ERASE", "5,0", "5,0"])
      runtime.submit(i);
    expect(runtime.history.slice(-2)).toEqual([
      "Select objects: 5,0",
      "1 found (1 duplicate), 1 total",
    ]);
    runtime.submit("99,99"); // a miss starts a window, as in the reference
    expect(runtime.prompt).toBe("Specify opposite corner: ");
    runtime.submit("100,100");
    expect(runtime.message).toBe("0 found, 1 total");
    runtime.submit("");
    // 5,0 is on both: the topmost (the line, drawn last) is picked, as in the reference
    expect(engine.doc.entities.values().map((e) => e.type)).toEqual(["circle"]);
    runtime.submit("ERASE");
    runtime.submit("all");
    expect(runtime.message).toBe("1 found");
    runtime.submit("");
    expect([...engine.doc.entities.ids()]).toEqual([]);
  });
});

describe("every command ships with an eval task (CLAUDE.md, from M2)", () => {
  /** Utilities, the app's file and view commands, and palettes: nothing in the drawing to check. */
  const EXEMPT = new Set([
    "U",
    "UNDO",
    "REDO",
    "SETVAR",
    "LAYER",
    "PROPERTIES",
    "NEW",
    "OPEN",
    "QSAVE",
    "SAVEAS",
    "CLOSE",
    "ZOOM",
  ]);
  it("a task's reference solution uses each command (by name or alias)", () => {
    const used = new Set(
      TASKS.flatMap((t) =>
        t.solution.split(/[ \n]/).map((w) => w.replace(/^[_.']+/, "").toUpperCase()),
      ),
    );
    const missing = defaultCommands.all
      .filter((d) => !EXEMPT.has(d.name) && ![d.name, ...d.aliases].some((n) => used.has(n)))
      .map((d) => d.name);
    expect(missing).toEqual([]);
  });
});

describe("sabotage: properties", () => {
  it("layer made but not current, or the wrong colour, fails the wall task", () => {
    const t = byId("architecture/wall-layer");
    expect(
      runTask(t, "-LAYER N A-WALL C 1 A-WALL LW 0.5 A-WALL \nLINE 0,0 5000,0 \n").reasons.join(),
    ).toMatch(/current layer is 0/);
    expect(runTask(t, "-LAYER M A-WALL C 3  LW 0.5  \nLINE 0,0 5000,0 \n").reasons.join()).toMatch(
      /colour/,
    );
  });
  it("MATCHPROP the wrong way round leaves the second wall on layer 0", () => {
    const r = runTask(byId("architecture/match-wall"), "MATCHPROP 0,500 0,0 \n");
    expect(r.reasons.join()).toMatch(/on layer 0, expected A-WALL/);
  });
  it("LAYOFF on the road instead of the annotation", () => {
    expect(runTask(byId("civil/hide-annotation"), "LAYOFF 0,0 Y\n").pass).toBe(false);
  });
  it("frozen layers cannot be picked: picking at the frozen line finds nothing", () => {
    const { engine, runtime } = session();
    for (const i of [
      "-LAYER",
      "M",
      "X",
      "",
      "LINE",
      "0,0",
      "10,0",
      "",
      "-LAYER",
      "S",
      "0",
      "F",
      "X",
      "",
      "ERASE",
      "all",
    ])
      runtime.submit(i);
    expect(runtime.message).toBe("0 found");
    runtime.submit("");
    expect(engine.doc.entities.size).toBe(1);
  });
});
