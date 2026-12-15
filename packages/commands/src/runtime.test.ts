import type { Circle, Line, Polyline } from "@cadweb/doc-model";
import {
  createLine,
  deleteEntities,
  Engine,
  fixedClock,
  memorySink,
  sequentialIds,
} from "@cadweb/engine";
import { createTestEngine } from "@cadweb/engine/testkit";
import type { TransactionRecord } from "@cadweb/ops";
import { describe, expect, it } from "vitest";
import { formatNumber, formatPrompt, kw, matchKeyword } from "./prompt";
import { COMMANDS, completions, createRegistry, defaultCommands } from "./registry";
import { type CommandDef, Runtime } from "./runtime";
import { headlessRuntime, runScript, scriptInputs } from "./scr";
import { ask, commit } from "./script";
import { Vars } from "./vars";

const setup = (selection: () => readonly string[] = () => []) => {
  const sink = memorySink();
  const engine = createTestEngine({ sink });
  const vars = new Vars();
  const rt = headlessRuntime(engine, { vars, selection });
  const type = (...inputs: string[]) => {
    for (const i of inputs) rt.submit(i);
  };
  const ents = () => engine.doc.entities.values();
  return { engine, vars, rt, type, ents, sink };
};

describe("prompts and keywords", () => {
  it("formats options and defaults the way every command will", () => {
    expect(
      formatPrompt({ prompt: "Specify next point", keywords: [kw("Close"), kw("Undo")] }),
    ).toBe("Specify next point or [Close/Undo]: ");
    expect(
      formatPrompt({
        prompt: "Specify radius of circle",
        keywords: [kw("Diameter")],
        defaultText: "5.0000",
      }),
    ).toBe("Specify radius of circle or [Diameter] <5.0000>: ");
    expect(
      formatPrompt({
        prompt: "Enter an option",
        keywords: [kw("Yes"), kw("No")],
        keywordOnly: true,
      }),
    ).toBe("Enter an option [Yes/No]: ");
    expect(formatNumber(-0.00001, 4)).toBe("0.0000");
  });

  it("a keyword matches its capital letters, its name, or an unambiguous prefix, in any case", () => {
    const ks = [kw("cuTting edges"), kw("eRase"), kw("Undo"), kw("3P")];
    const name = (t: string) => {
      const m = matchKeyword(t, ks);
      return m.ok ? m.keyword.name : m.reason;
    };
    expect(name("t")).toBe("cuTting edges");
    expect(name("R")).toBe("eRase");
    expect(name("erase")).toBe("eRase");
    expect(name("un")).toBe("Undo");
    expect(name("3p")).toBe("3P");
    expect(name("_R")).toBe("eRase"); // the global form, as menus and scripts send it
    expect(name("x")).toBe("none");
    expect(matchKeyword("c", [kw("CEnter"), kw("CLose")])).toEqual({
      ok: false,
      reason: "ambiguous",
    });
    expect(matchKeyword("cl", [kw("CEnter"), kw("CLose")])).toMatchObject({ ok: true });
  });

  it("a script file: every space or line break is one Enter", () => {
    expect(scriptInputs("LINE 0,0 10,0  ")).toEqual(["LINE", "0,0", "10,0", ""]);
    expect(scriptInputs("CIRCLE\n5,5\n2\n")).toEqual(["CIRCLE", "5,5", "2"]);
    expect(scriptInputs("no enter")).toEqual(["no"]);
  });
});

describe("the command line", () => {
  it("LINE draws one line per segment, Close joins the start, and the transcript reads like the reference", () => {
    const { rt, type, ents } = setup();
    type("L", "0,0", "10,0", "10,10", "c");
    expect(ents()).toHaveLength(3);
    expect((ents()[2] as Line).b).toEqual([0, 0]);
    expect(rt.running).toBe(false);
    expect(rt.history).toEqual([
      "Command: L",
      "Specify first point: 0,0",
      "Specify next point or [Undo]: 10,0",
      "Specify next point or [Undo]: 10,10",
      "Specify next point or [Close/Undo]: c",
    ]);
  });

  it("Undo inside LINE takes back a segment; before any segment it drops the first point", () => {
    const { rt, type, ents } = setup();
    type("LINE", "0,0", "10,0", "u");
    expect(ents()).toHaveLength(0);
    expect(rt.prompt).toBe("Specify next point or [Undo]: ");
    type("u");
    expect(rt.prompt).toBe("Specify first point: ");
    type("5,5", "6,6", "");
    expect(ents()).toMatchObject([{ a: [5, 5], b: [6, 6] }]);
  });

  it("Esc stops the command and keeps what it already committed; Enter at Command: repeats it", () => {
    const { rt, type, ents } = setup();
    type("l", "0,0", "1,0", "2,0");
    rt.cancel();
    expect(ents()).toHaveLength(2);
    expect(rt.history.at(-1)).toBe("*Cancel*");
    type("", "5,5", "6,6", "");
    expect(ents()).toHaveLength(3);
    expect(rt.history).toContain("Command: LINE");
  });

  it("CIRCLE: radius, Diameter, 2P, 3P, and the remembered radius as the default", () => {
    const { rt, type, ents, vars } = setup();
    type("C", "0,0", "5");
    expect(vars.get("CIRCLERAD")).toBe(5);
    type("C", "10,0", "d", "4");
    type("C", "20,0");
    expect(rt.prompt).toBe("Specify radius of circle or [Diameter] <2.0000>: "); // the last radius
    type("");
    type("C", "2p", "0,10", "4,10");
    type("C", "3p", "0,0", "2,0", "1,0"); // collinear: refused, asks again
    expect(rt.message).toBe("Circle does not exist.");
    type("0,2");
    expect(ents().map((e) => [(e as Circle).c, (e as Circle).r])).toEqual([
      [[0, 0], 5],
      [[10, 0], 2],
      [[20, 0], 2],
      [[2, 10], 2],
      [[1, 1], Math.SQRT2],
    ]);
  });

  it("refuses bad input with the reference's messages and keeps waiting", () => {
    const { rt, type } = setup();
    type("banana");
    expect(rt.message).toBe('Unknown command "BANANA". Type HELP for a list of commands.');
    type("C", "0,0", "-1");
    expect(rt.message).toBe("Value must be positive and nonzero.");
    type("zz");
    expect(rt.message).toBe("Requires numeric distance, second point, or option keyword.");
    expect(rt.command).toBe("CIRCLE");
  });

  it("PLINE: vertices, Undo, Close; Enter with one point draws nothing", () => {
    const { type, ents } = setup();
    type("PL", "0,0", "");
    expect(ents()).toHaveLength(0);
    type("PL", "0,0", "10,0", "10,10", "5,5", "u", "0,10", "c");
    expect(ents()).toMatchObject([
      {
        type: "polyline",
        closed: true,
        pts: [
          [0, 0],
          [10, 0],
          [10, 10],
          [0, 10],
        ],
      },
    ]);
    expect((ents()[0] as Polyline).pts).toHaveLength(4);
  });

  it("MOVE uses the selection (PICKFIRST) or asks for objects; Enter at the second point is a displacement", () => {
    let selected: string[] = [];
    const { rt, type, ents, engine } = setup(() => selected);
    type("L", "0,0", "10,0", "");
    const id = (ents()[0] as Line).id;
    type("M");
    expect(rt.prompt).toBe("Select objects: ");
    rt.select([id]);
    type("0,0", "5,5");
    expect(engine.doc.entities.get(id)).toMatchObject({ a: [5, 5], b: [15, 5] });
    selected = [id];
    type("MOVE", "1,1", "");
    expect(engine.doc.entities.get(id)).toMatchObject({ a: [6, 6] });
    type("MOVE");
    expect(rt.prompt).toBe("Specify base point or [Displacement] <Displacement>: ");
    type("", "-6,-6"); // Enter = Displacement: the point typed is the offset
    expect(engine.doc.entities.get(id)).toMatchObject({ a: [0, 0] });
    type("M", "D", "");
    expect(rt.running).toBe(false); // Enter at the displacement: no move
    expect(engine.doc.entities.get(id)).toMatchObject({ a: [0, 0] });
  });

  it("objects picked at one Select objects: are not carried into the next one", () => {
    const engine = createTestEngine();
    engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    const seen: number[] = [];
    // Two selections in one command, as TRIM (edges, then objects) will have in Step 27.
    const TWICE: CommandDef = {
      name: "TWICE",
      aliases: [],
      summary: "test",
      *script() {
        for (let i = 0; i < 2; i++) {
          const a = yield* ask({ kind: "selection", prompt: "Select objects" });
          seen.push(a.kind === "selection" ? a.ids.length : -1);
        }
      },
    };
    const host = {
      engine,
      vars: new Vars(),
      layerId: () => "0",
      selection: () => [],
      tolerance: () => 0,
    };
    const rt = new Runtime(host, createRegistry([...COMMANDS, TWICE]));
    for (const t of ["TWICE", "ALL", "", ""]) rt.submit(t);
    expect(seen).toEqual([1, 0]);
  });

  it("ERASE, U, UNDO n, REDO", () => {
    let selected: string[] = [];
    const { type, ents, rt } = setup(() => selected);
    type("L", "0,0", "1,0", "2,0", "3,0", "");
    expect(ents()).toHaveLength(3);
    selected = [(ents()[0] as Line).id];
    type("E");
    expect(ents()).toHaveLength(2);
    type("U");
    expect(ents()).toHaveLength(3);
    expect(rt.history.at(-1)).toBe("ERASE"); // U names what it took back
    type("U"); // the whole LINE: three segments, one command
    expect(ents()).toHaveLength(0);
    expect(rt.history.at(-1)).toBe("LINE");
    type("REDO"); // and back as a whole
    expect(ents()).toHaveLength(3);
    type("L", "5,5", "6,5", "", "UNDO", "2");
    expect(ents()).toHaveLength(0);
    type("UNDO", "99");
    expect(rt.message).toBe("Everything has been undone");
  });

  it("system variables: by SETVAR, by typing the name, transparently mid-command; bad values refused", () => {
    const { rt, type, vars } = setup();
    type("SETVAR", "luprec", "2");
    expect(vars.get("LUPREC")).toBe(2);
    type("CIRCLERAD", "3");
    expect(vars.get("CIRCLERAD")).toBe(3);
    type("L", "0,0", "'SETVAR", "PICKFIRST", "0");
    expect(vars.get("PICKFIRST")).toBe(0);
    expect(rt.history).toContain("Resuming LINE command.");
    expect(rt.prompt).toBe("Specify next point or [Undo]: ");
    type("'CIRCLE");
    expect(rt.message).toBe("** That command may not be invoked transparently **");
    rt.cancel();
    type("PICKFIRST", "7");
    expect(rt.message).toBe("Invalid value for PICKFIRST.");
    expect(rt.prompt).toBe("Enter new value for PICKFIRST <0>: "); // asked again, like the reference
    type("0,0");
    expect(rt.message).toBe("Requires numeric value.");
    type("1");
    expect(vars.get("PICKFIRST")).toBe(1);
    expect(rt.running).toBe(false);
    expect(rt.failure).toBeNull(); // a bad value is the user's mistake, never an engine failure
  });

  it("a click at a point that is not finite is refused, not passed to the command", () => {
    const { rt, type, ents } = setup();
    type("L", "0,0");
    expect(rt.point([Number.POSITIVE_INFINITY, 0], "midpoint", [])).toBe(false);
    expect(rt.message).toBe("coordinates out of range");
    expect(rt.prompt).toBe("Specify next point or [Undo]: ");
    expect(ents()).toHaveLength(0);
  });

  it("clicks log how the point was picked (ADR 0013); typed points log 'typed'", () => {
    const { rt, type, sink } = setup();
    type("L");
    rt.point([0, 0], "endpoint", ["e1"]);
    type("10,0", "");
    const r = sink.records.at(-1) as TransactionRecord;
    expect(r.picks).toEqual([
      { path: ["a"], via: "endpoint", refs: ["e1"] },
      { path: ["b"], via: "typed", refs: [] },
    ]);
  });

  it("names and aliases are unique, and include the reference's default aliases (parity L1)", () => {
    const reference: Record<string, string[]> = {
      LINE: ["L"],
      CIRCLE: ["C"],
      RECTANG: ["REC"],
      PLINE: ["PL"],
      MOVE: ["M"],
      ERASE: ["E"],
      SETVAR: ["SET"],
    };
    const reg = createRegistry();
    for (const [name, aliases] of Object.entries(reference))
      for (const a of aliases) expect(reg.find(a)?.name).toBe(name);
    expect(reg.find("_line")?.name).toBe("LINE"); // the global name, as buttons and scripts send it
    expect(reg.find("constructor")).toBeUndefined();
    expect(() =>
      createRegistry([...COMMANDS, { ...COMMANDS[0], name: "X", aliases: ["C"] } as CommandDef]),
    ).toThrow();
  });
});

describe("spike: the hardest P0 prompt flow fits the runtime", () => {
  // TRIM's shape: a loop of picks, each its own commit, with Undo and an option, until Enter.
  const TRIMLIKE: CommandDef = {
    name: "TRIMLIKE",
    aliases: [],
    summary: "test",
    *script(ctx) {
      const done: string[] = [];
      for (;;) {
        const a = yield* ask({
          kind: "point",
          prompt: "Select object to trim",
          keywords: [kw("eRase"), kw("Undo")],
          allowNone: true,
        });
        if (a.kind === "none") return;
        if (a.kind === "keyword" && a.name === "Undo") {
          if (done.pop()) yield { kind: "undoOwn" };
          continue;
        }
        if (a.kind !== "point") continue;
        const hit = ctx
          .doc()
          .entities.values()
          .find((e) => e.type === "line" && Math.abs(e.a[1] - a.p[1]) < 1e-9);
        if (hit && (yield* commit(deleteEntities({ ids: [hit.id] })))) done.push(hit.id);
      }
    },
  };

  it("picks commit one by one, Undo walks back, Enter ends", () => {
    const engine = createTestEngine();
    for (const y of [0, 1, 2]) engine.execute(createLine({ a: [0, y], b: [10, y] }));
    const rt = new Runtime(
      {
        engine,
        vars: new Vars(),
        layerId: () => "layer-0",
        selection: () => [],
        tolerance: () => 0,
      },
      createRegistry([TRIMLIKE]),
    );
    runScript(rt, "TRIMLIKE 5,0 5,1 U 5,2  ");
    expect(engine.doc.entities.values().map((e) => (e as Line).a[1])).toEqual([1]);
    expect(rt.running).toBe(false);
  });
});

describe("autocomplete", () => {
  it("by prefix of a name or alias, commands before system variables, each once", () => {
    expect(completions(defaultCommands, "ci")).toEqual(["CIRCLE", "CIRCLERAD"]);
    expect(completions(defaultCommands, "co")).toEqual([
      "COPY",
      "COPYCLIP",
      "COPYBASE",
      "COLORTHEME",
      "COPYMODE",
    ]);
    expect(completions(defaultCommands, "pl")).toEqual(["PLINE", "PLINEWID"]); // PL and POLYLINE both lead to PLINE once
    expect(completions(defaultCommands, "'set")).toEqual(["SETVAR"]);
    expect(completions(defaultCommands, " ")).toEqual([]);
  });
});

describe("drawing-scope variables live in the drawing (Step 19)", () => {
  it("setting one commits var.set: it is in doc.vars, logged, and U takes it back", () => {
    const { engine, vars, type, sink } = setup();
    let told = 0;
    vars.subscribe(() => told++);
    type("GRIDMODE", "0");
    expect(engine.doc.vars.GRIDMODE).toBe(0);
    expect(vars.num("GRIDMODE")).toBe(0);
    expect(sink.records.at(-1)?.ops[0]?.op).toEqual({ t: "var.set", name: "GRIDMODE", value: 0 });
    type("U");
    expect(engine.doc.vars.GRIDMODE).toBeUndefined();
    expect(vars.num("GRIDMODE")).toBe(1); // back to the default
    expect(told).toBe(2); // the set and the undo both told the status bar
  });

  it("user-scope variables never touch the drawing; setting the same value commits nothing", () => {
    const { engine, vars, sink } = setup();
    vars.set("PICKBOX", 4);
    vars.set("SNAPMODE", 1); // already 1
    expect(engine.doc.vars).toEqual({});
    expect(sink.records).toHaveLength(0);
  });
});

describe("undo history survives a reopen (Step 20)", () => {
  it("after resume, U still takes back a whole LINE run and names it", () => {
    const { engine, type } = setup();
    type("LINE", "0,0", "10,0", "10,10", "0,10", "");
    expect(engine.doc.entities.size).toBe(3);
    const snap = JSON.parse(JSON.stringify(engine.snapshot()));
    const reopened = Engine.resume(snap, [], { ids: sequentialIds(), clock: fixedClock() });
    const rt = headlessRuntime(reopened, { vars: new Vars() });
    rt.submit("U");
    expect(reopened.doc.entities.size).toBe(0);
    expect(rt.history.at(-1)).toBe("LINE");
  });
});

describe("Select objects: options (Step 23)", () => {
  /** Three lines: A at y=0, B at y=10, C at y=20, each from x=0 to x=10. */
  const three = () => {
    const s = setup();
    s.type("LINE", "0,0", "10,0", "", "LINE", "0,10", "10,10", "", "LINE", "0,20", "10,20", "");
    const [a, b, c] = s.ents().map((e) => e.id) as [string, string, string];
    return { ...s, a, b, c };
  };
  /** Erase with these inputs at Select objects:, then say which lines are left. */
  const left = (s: ReturnType<typeof three>, ...inputs: string[]) => {
    s.type("ERASE", ...inputs, "");
    return s.ents().map((e) => e.id);
  };

  it("W keeps only what is inside; C also takes what the box touches", () => {
    let s = three();
    expect(left(s, "W", "-1,-1", "11,15")).toEqual([s.c]);
    s = three();
    expect(left(s, "C", "5,5", "6,15")).toEqual([s.a, s.c]);
  });
  it("a missed point starts a box: left to right is a window, right to left is crossing", () => {
    let s = three();
    expect(left(s, "-1,-1", "11,15")).toEqual([s.c]);
    s = three();
    s.type("ERASE", "6,15");
    expect(s.rt.prompt).toBe("Specify opposite corner: ");
    s.type("5,5");
    expect(s.rt.message).toBe("1 found");
    s.type("");
    expect(s.ents().map((e) => e.id)).toEqual([s.a, s.c]);
  });
  it("Fence takes what the line crosses; WPolygon and CPolygon by a polygon", () => {
    let s = three();
    expect(left(s, "F", "5,-5", "5,5", "")).toEqual([s.b, s.c]);
    s = three();
    expect(left(s, "WP", "-1,-1", "11,-1", "11,11", "-1,11", "")).toEqual([s.c]);
    s = three();
    expect(left(s, "CP", "5,5", "6,5", "6,25", "")).toEqual([s.a]);
  });
  it("Remove, Add, Undo and the running total", () => {
    const s = three();
    s.type("ERASE", "ALL", "R");
    expect(s.rt.prompt).toBe("Remove objects: ");
    s.type("5,10");
    expect(s.rt.message).toBe("1 found, 1 removed, 2 total");
    s.type("A", "5,10");
    expect(s.rt.message).toBe("1 found, 3 total");
    s.type("U", "");
    expect(s.ents().map((e) => e.id)).toEqual([s.b]);
  });
  it("Last is the newest object; Previous is the last set and survives an undo", () => {
    const s = three();
    expect(left(s, "L")).toEqual([s.a, s.b]);
    s.type("U");
    s.type("MOVE", "W", "-1,-1", "11,15", "", "0,0", "0,100");
    s.type("U");
    expect(left(s, "P")).toEqual([s.c]);
  });
  it("SIngle ends at the first find; a bad option says what it expects", () => {
    const s = three();
    s.type("ERASE", "SI", "5,0");
    expect(s.ents().map((e) => e.id)).toEqual([s.b, s.c]);
    s.type("ERASE", "zz");
    expect(s.rt.history).toContain("*Invalid selection*");
    expect(s.rt.message).toMatch(/^Expects a point or Window/);
  });
});

describe("GRIP: grip editing (Step 23)", () => {
  /** Two lines meeting at 10,0, both selected (noun-verb). */
  const corner = () => {
    let sel: readonly string[] = [];
    const s = setup(() => sel);
    s.type("LINE", "0,0", "10,0", "10,10", "");
    sel = s.ents().map((e) => e.id);
    return s;
  };
  const pts = (s: ReturnType<typeof corner>) =>
    s.ents().map((e) => {
      const l = e as Line;
      return [l.a, l.b];
    });

  it("STRETCH moves every grip on the hot point: both lines follow the corner", () => {
    const s = corner();
    s.type("GRIP", "10,0");
    expect(s.rt.history.at(-1)).toBe("** STRETCH **");
    s.type("20,0");
    expect(pts(s)).toEqual([
      [
        [0, 0],
        [20, 0],
      ],
      [
        [20, 0],
        [10, 10],
      ],
    ]);
    s.type("U");
    expect(pts(s)[0]).toEqual([
      [0, 0],
      [10, 0],
    ]);
  });
  it("Enter cycles STRETCH → MOVE → ROTATE → SCALE → MIRROR → STRETCH", () => {
    const s = corner();
    s.type("GRIP", "0,0");
    const seen = [s.rt.history.at(-1)];
    for (let i = 0; i < 5; i++) {
      s.type("");
      seen.push(s.rt.history.at(-1));
    }
    expect(seen).toEqual([
      "** STRETCH **",
      "** MOVE **",
      "** ROTATE **",
      "** SCALE **",
      "** MIRROR **",
      "** STRETCH **",
    ]);
  });
  it("MOVE, ROTATE (degrees) and SCALE use the grip as the base point", () => {
    let s = corner();
    s.type("GRIP", "0,0", "", "5,5");
    expect(pts(s)[0]).toEqual([
      [5, 5],
      [15, 5],
    ]);
    s = corner();
    s.type("GRIP", "0,0", "", "", "90");
    const [a, b] = pts(s)[0] as unknown as [number[], number[]];
    expect(a).toEqual([0, 0]);
    expect(b[0]).toBeCloseTo(0, 9);
    expect(b[1]).toBeCloseTo(10, 9);
    s = corner();
    s.type("GRIP", "0,0", "", "", "", "2");
    expect(pts(s)[1]).toEqual([
      [20, 0],
      [20, 20],
    ]);
  });
  it("Copy keeps the mode open; Undo takes back the last copy; eXit ends", () => {
    const s = corner();
    s.type("GRIP", "0,0", "", "C", "0,5", "0,10", "U", "X");
    expect(s.ents().length).toBe(4);
    expect(s.rt.prompt).toBe("Command: ");
  });
  it("grips on a locked layer are not editable (sabotage guard)", () => {
    const s = corner();
    s.type("-LAYER", "LO", "0", "");
    s.type("GRIP", "10,0", "20,0");
    expect(pts(s)[0]).toEqual([
      [0, 0],
      [10, 0],
    ]);
  });
});

describe("QSELECT and SELECTSIMILAR (Step 23)", () => {
  it("QSELECT by type and layer replaces the selection; ERASE then uses it (PICKFIRST)", () => {
    const s = setup();
    // headlessRuntime's own selection store: no selection function passed
    const rt = headlessRuntime(s.engine);
    for (const i of [
      "CIRCLE",
      "0,0",
      "5",
      "LINE",
      "0,0",
      "9,9",
      "",
      "-LAYER",
      "M",
      "X",
      "",
      "CIRCLE",
      "50,0",
      "5",
    ])
      rt.submit(i);
    for (const i of ["QSELECT", "C", "LA", "", "0", "", ""]) rt.submit(i);
    expect(rt.message).toBe("1 item(s) selected.");
    rt.submit("ERASE");
    expect(s.ents().map((e) => e.type)).toEqual(["line", "circle"]);
  });
  it("SELECTSIMILAR: same type on the same layer", () => {
    const s = setup();
    const rt = headlessRuntime(s.engine);
    for (const i of ["CIRCLE", "0,0", "5", "CIRCLE", "20,0", "5", "LINE", "0,0", "9,9", ""])
      rt.submit(i);
    for (const i of ["SELECTSIMILAR", "0,5", ""]) rt.submit(i);
    expect(rt.message).toBe("2 found");
    rt.submit("ERASE");
    expect(s.ents().map((e) => e.type)).toEqual(["line"]);
  });
});

describe("Step 23 completed: hot grips, Reference, QSELECT options, SELECTSIMILAR settings", () => {
  const corner = () => {
    let sel: readonly string[] = [];
    const s = setup(() => sel);
    s.type("LINE", "0,0", "10,0", "10,10", "");
    sel = s.ents().map((e) => e.id);
    return s;
  };
  const ends = (s: ReturnType<typeof corner>) =>
    s.ents().map((e) => [(e as Line).a, (e as Line).b]);

  it("Multiple hot grips move by one displacement; the last one is the base", () => {
    const s = corner();
    s.type("GRIP", "M", "0,0", "10,10", "", "10,15");
    expect(ends(s)).toEqual([
      [
        [0, 5],
        [10, 0],
      ],
      [
        [10, 0],
        [10, 15],
      ],
    ]);
  });
  it("ROTATE Reference: from the reference angle to the new angle", () => {
    const s = corner();
    s.type("GRIP", "0,0", "", "", "R", "0", "90");
    const [a, b] = ends(s)[0] as unknown as [number[], number[]];
    expect(a).toEqual([0, 0]);
    expect(b[0]).toBeCloseTo(0, 9);
    expect(b[1]).toBeCloseTo(10, 9);
  });
  it("SCALE Reference: new length / reference length", () => {
    const s = corner();
    s.type("GRIP", "0,0", "", "", "", "R", "10", "25");
    expect(ends(s)[0]).toEqual([
      [0, 0],
      [25, 0],
    ]);
  });

  const circles = () => {
    const s = setup();
    const rt = headlessRuntime(s.engine);
    for (const i of [
      "CIRCLE",
      "0,0",
      "5",
      "CIRCLE",
      "20,0",
      "10",
      "CIRCLE",
      "40,0",
      "15",
      "LINE",
      "0,0",
      "9,9",
      "",
    ])
      rt.submit(i);
    const erase = (...inputs: string[]) => {
      for (const i of ["QSELECT", ...inputs]) rt.submit(i);
      const message = rt.message;
      rt.submit("ERASE");
      return {
        message,
        left: s.ents().map((e) => (e.type === "circle" ? (e as Circle).r : e.type)),
      };
    };
    return { s, rt, erase };
  };
  it("QSELECT: a geometry property with Greater than", () => {
    const { erase } = circles();
    expect(erase("C", "Radius", "G", "7", "", "")).toEqual({
      message: "2 item(s) selected.",
      left: [5, "line"],
    });
  });
  it("QSELECT: Not equal, Exclude, wildcard, Select all", () => {
    expect(circles().erase("C", "Radius", "N", "10", "", "").left).toEqual([10, "line"]);
    expect(circles().erase("C", "Radius", "E", "10", "E", "").left).toEqual([10, "line"]);
    expect(circles().erase("ANy", "LA", "W", "?", "", "").left).toEqual([]);
    expect(circles().erase("L", "", "S", "", "").left).toEqual([5, 10, 15]);
  });
  it("QSELECT: Append adds to the selection; Apply to Current selection narrows", () => {
    const { rt, s } = circles();
    for (const i of ["QSELECT", "L", "", "S", "", ""]) rt.submit(i); // the line
    for (const i of ["QSELECT", "C", "C", "Radius", "", "5", "", "Y"]) rt.submit(i); // Current selection
    expect(rt.message).toBe("0 item(s) selected."); // only the line was in scope
    for (const i of ["QSELECT", "E", "C", "Radius", "", "5", "", "Y"]) rt.submit(i); // Entire drawing
    rt.submit("ERASE");
    expect(s.ents().map((e) => (e as Circle).r)).toEqual([10, 15]);
  });
  it("QSELECT: an unknown property or a bad value says so", () => {
    const { rt } = circles();
    for (const i of ["QSELECT", "C", "Colour wheel"]) rt.submit(i);
    expect(rt.message).toBe("No property Colour wheel for this object type.");
    for (const i of ["QSELECT", "C", "Radius", "", "big"]) rt.submit(i);
    expect(rt.message).toBe("Invalid value.");
  });
  it("SELECTSIMILAR SEttings: SELECTSIMILARMODE 1 matches colour instead of layer", () => {
    const s = setup();
    const rt = headlessRuntime(s.engine, { vars: s.vars });
    for (const i of ["CIRCLE", "0,0", "5", "-LAYER", "M", "X", "", "CIRCLE", "20,0", "5"])
      rt.submit(i);
    for (const i of ["SELECTSIMILAR", "SE", "1", "0,5", ""]) rt.submit(i);
    expect(s.vars.num("SELECTSIMILARMODE")).toBe(1);
    expect(rt.message).toBe("2 found");
  });
});

describe("Step 24: one-off snaps and point modifiers, typed", () => {
  const withLine = () => {
    const s = setup();
    s.type("_LINE", "0,0", "100,0", "");
    return s;
  };
  const lastLine = (s: ReturnType<typeof setup>) => s.ents().at(-1) as Line;

  it("END snaps a typed point to the nearest endpoint; NON keeps it raw; a miss is refused", () => {
    const s = withLine();
    s.type("_LINE", "END", "90,3", "50,50", "");
    expect(lastLine(s).a).toEqual([100, 0]);
    s.type("_LINE", "_NON", "90,3", "50,50", "");
    expect(lastLine(s).a).toEqual([90, 3]);
    const empty = setup();
    empty.type("_LINE", "END", "5,5");
    expect(empty.rt.message).toBe("No endpoint found for specified point.");
    expect(empty.rt.prompt).toBe("of ");
  });

  it("PER from the last point lands at the foot of the perpendicular", () => {
    const s = withLine();
    s.type("_LINE", "30,40", "PER", "70,1", "");
    expect(lastLine(s).b).toEqual([30, 0]);
  });

  it("TAN then TAN draws the common tangent nearest both picks (deferred tangent)", () => {
    const s = setup();
    s.type("_CIRCLE", "0,0", "10", "_CIRCLE", "100,0", "10");
    s.type("_LINE", "TAN", "-1,9.9", "TAN", "101,9.9", "");
    const l = lastLine(s);
    expect(l.a[0]).toBeCloseTo(0, 9);
    expect(l.a[1]).toBeCloseTo(10, 9);
    expect(l.b[0]).toBeCloseTo(100, 9);
    expect(l.b[1]).toBeCloseTo(10, 9);
    s.type("_LINE", "TAN", "1,-9.9", "TAN", "99,9.9", ""); // the crossing (internal) tangent
    const x = lastLine(s);
    expect(x.a[1]).toBeLessThan(0);
    expect(x.b[1]).toBeGreaterThan(0);
  });

  it("FROM takes a base then an offset relative to it; M2P is the midpoint of two points", () => {
    const s = setup();
    s.type("_LINE", "FROM", "10,10");
    expect(s.rt.prompt).toBe("<Offset>: ");
    s.type("@5,0", "M2P", "0,0", "20,40", "");
    expect(lastLine(s)).toMatchObject({ a: [15, 10], b: [10, 20] });
  });

  it("TK collects tracking points, each along x or y from the last; Enter makes the last one the point", () => {
    const s = setup();
    s.type("_LINE", "TK", "0,0", "@10,1", "@2,5", "", "50,50", "");
    expect(lastLine(s).a).toEqual([10, 5]);
  });

  it("# is absolute; dynamic input makes a second point relative; a number needs a direction", () => {
    const s = setup();
    s.type("_LINE", "5,5");
    s.rt.submit("10,0", { dynamic: true });
    s.rt.submit("#0,0", { dynamic: true });
    s.type("");
    const [a, b] = s.ents().slice(-2) as Line[];
    expect(a?.b).toEqual([15, 5]);
    expect(b?.b).toEqual([0, 0]);
    s.type("_LINE", "0,0", "10");
    expect(s.rt.message).toMatch(/needs a direction/);
  });
});

describe("Step 25: ARC, CIRCLE Ttr/Ttt, LINE and ARC continue", () => {
  type ArcE = { type: "arc"; c: [number, number]; r: number; start: number; end: number };
  const lastArc = (s: ReturnType<typeof setup>) => s.ents().at(-1) as unknown as ArcE;
  const at = (a: ArcE, t: number) => [a.c[0] + a.r * Math.cos(t), a.c[1] + a.r * Math.sin(t)];
  /** The point halfway along the arc (counter-clockwise from start): which half it is. */
  const mid = (a: ArcE) => {
    const sweep =
      (((a.end - a.start) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) || 2 * Math.PI;
    return at(a, a.start + sweep / 2);
  };
  const close = (p: readonly number[], q: readonly number[]) =>
    expect(Math.hypot((p[0] ?? 0) - (q[0] ?? 0), (p[1] ?? 0) - (q[1] ?? 0))).toBeLessThan(1e-9);

  it("3P, start-center-end, start-center-angle, center-start-length", () => {
    const s = setup();
    s.type("ARC", "10,0", "0,10", "-10,0");
    expect(lastArc(s)).toMatchObject({ type: "arc", r: 10 });
    s.type("ARC", "10,0", "C", "0,0", "A", "90");
    close(at(lastArc(s), lastArc(s).end), [0, 10]);
    s.type("ARC", "C", "0,0", "10,0", "L", "-14.142135623730951");
    expect(lastArc(s).end - lastArc(s).start).toBeCloseTo((3 * Math.PI) / 2, 9);
    s.type("ARC", "10,0", "C", "0,0", "0,-5"); // start, center, end: counter-clockwise
    close(at(lastArc(s), lastArc(s).end), [0, -10]);
  });

  it("start-end-angle, direction and radius; ANGDIR 1 turns the included angle clockwise", () => {
    const s = setup();
    s.type("ARC", "10,0", "E", "-10,0", "A", "180");
    close(mid(lastArc(s)), [0, 10]);
    s.type("ARC", "10,0", "E", "-10,0", "D", "270"); // leaves going down: the lower half
    close(mid(lastArc(s)), [0, -10]);
    s.type("ARC", "10,0", "E", "0,10", "R", "-10"); // negative: the major arc
    expect(lastArc(s).r).toBeCloseTo(10, 12);
    s.vars.set("ANGDIR", 1);
    s.type("ARC", "10,0", "E", "-10,0", "A", "180");
    close(mid(lastArc(s)), [0, -10]); // clockwise from the start: the lower half
  });

  it("an impossible arc says so and asks again", () => {
    const s = setup();
    s.type("ARC", "0,0", "1,1", "2,2");
    expect(s.rt.message).toBe("Arc does not exist.");
    expect(s.rt.prompt).toBe("Specify end point of arc: ");
  });

  it("Enter continues: ARC tangent from the last line, LINE tangent from the last arc", () => {
    const s = setup();
    s.type("LINE", "0,0", "10,0", "");
    s.type("ARC", "", "20,10"); // leaves (10, 0) heading +x, ends at (20, 10): a quarter round (10, 10)
    const a = lastArc(s);
    close(a.c, [10, 10]);
    s.type("LINE", "", "5", "");
    const l = s.ents().at(-1) as Line;
    close(l.a, [20, 10]);
    close(l.b, [20, 15]); // tangent at (20, 10) on a circle centred (10, 10): straight up
  });

  it("Ttr: two picks on objects and a radius; Ttt: 3P with TAN on each point", () => {
    const s = setup();
    s.type("LINE", "0,0", "100,0", "", "LINE", "0,0", "0,100", "");
    s.type("CIRCLE", "T", "5,0", "0,5", "5");
    expect(s.ents().at(-1)).toMatchObject({ type: "circle", c: [5, 5], r: 5 });
    s.type("LINE", "0,0", "40,0", "0,30", "C");
    s.type("CIRCLE", "3P", "TAN", "20,0", "TAN", "20,15", "TAN", "0,15");
    const c = s.ents().at(-1) as Circle;
    expect(c.r).toBeCloseTo(10, 9);
    s.type("LINE", "0,200", "100,200", "");
    s.type("CIRCLE", "T", "50,0", "50,200", "5"); // parallel lines 200 apart: no circle of radius 5
    expect(s.rt.message).toBe("Circle does not exist.");
  });
});

describe("Step 25: PLINE arcs and widths", () => {
  const lastPl = (s: ReturnType<typeof setup>) => s.ents().at(-1) as Polyline;

  it("Arc mode: the default arc is tangent to the line before it; Line goes back", () => {
    const s = setup();
    s.type("PLINE", "0,0", "10,0", "A", "20,10", "L", "20,20", "");
    const p = lastPl(s);
    expect(p.pts).toEqual([
      [0, 0],
      [10, 0],
      [20, 10],
      [20, 20],
    ]);
    // a quarter turn left: bulge tan(90°/4)
    expect(p.bulges?.[1]).toBeCloseTo(Math.tan(Math.PI / 8), 12);
    expect(p.bulges?.[0]).toBe(0);
    expect(p.bulges?.[2]).toBe(0);
  });

  it("tangent arcs chain: an S of two half circles turns left then right", () => {
    const s = setup();
    s.type("PLINE", "0,0", "10,0", "A", "10,10", "10,20", "");
    const b = lastPl(s).bulges ?? [];
    expect(b[1]).toBeCloseTo(1, 12); // half circle counter-clockwise
    expect(b[2]).toBeCloseTo(-1, 12); // then clockwise, still tangent
  });

  it("Width carries the end width on; Close keeps it on the closing segment; PLINEWID remembers", () => {
    const s = setup();
    s.type("PLINE", "0,0", "W", "2", "4", "10,0", "10,10", "0,10", "C");
    const p = lastPl(s);
    expect(p.closed).toBe(true);
    expect(p.widths).toEqual([
      [2, 4],
      [4, 4],
      [4, 4],
      [4, 4],
    ]);
    expect(s.vars.num("PLINEWID")).toBe(4);
    s.type("PLINE", "0,0", "H", "1", "", "5,0", "");
    expect(lastPl(s).widths?.[0]).toEqual([2, 2]);
  });

  it("Length goes on along the last direction; Undo takes the last segment back", () => {
    const s = setup();
    s.type("PLINE", "0,0", "0,10", "L", "5", "20,20", "U", "");
    expect(lastPl(s).pts).toEqual([
      [0, 0],
      [0, 10],
      [0, 15],
    ]);
  });

  it("arc options: CEnter, Angle, Radius, Second pt, Direction, CLose", () => {
    const s = setup();
    s.type("PLINE", "10,0", "A", "CE", "0,0", "0,10", "");
    expect(lastPl(s).bulges?.[0]).toBeCloseTo(Math.tan(Math.PI / 8), 12);
    s.type("PLINE", "10,0", "A", "A", "180", "-10,0", "");
    expect(lastPl(s).bulges?.[0]).toBeCloseTo(1, 12);
    s.type("PLINE", "10,0", "A", "R", "10", "0,10", "");
    expect(lastPl(s).bulges?.[0]).toBeCloseTo(Math.tan(Math.PI / 8), 12);
    s.type("PLINE", "10,0", "A", "S", "0,10", "-10,0", "");
    expect(lastPl(s).bulges?.[0]).toBeCloseTo(1, 12);
    s.type("PLINE", "10,0", "A", "D", "270", "-10,0", "");
    expect(lastPl(s).bulges?.[0]).toBeCloseTo(-1, 12); // leaves downwards: clockwise
    s.type("PLINE", "0,0", "10,0", "10,10", "A", "CL");
    const c = lastPl(s);
    expect(c.closed).toBe(true);
    // up from (10, 10), turning left back to (0, 0): a tangent arc of 270°, tan(270°/4)
    expect(c.bulges?.[2]).toBeCloseTo(Math.tan((3 * Math.PI) / 8), 9);
  });
});

describe("Step 25: RECTANG options, POLYGON, ELLIPSE, DONUT", () => {
  type Ell = {
    type: "ellipse";
    c: number[];
    major: number[];
    ratio: number;
    start: number;
    end: number;
  };
  const last = (s: ReturnType<typeof setup>) => s.ents().at(-1) as unknown;
  const near = (p: readonly number[] | undefined, q: readonly number[]) =>
    expect(Math.hypot((p?.[0] ?? 0) - (q[0] ?? 0), (p?.[1] ?? 0) - (q[1] ?? 0))).toBeLessThan(1e-9);

  it("RECTANG Fillet: eight points, an arc at each corner turning the same way", () => {
    const s = setup();
    s.type("RECTANG", "F", "2", "0,0", "10,5");
    const p = last(s) as Polyline;
    expect(p.pts).toHaveLength(8);
    expect(p.bulges?.filter((b) => b !== 0)).toEqual(Array(4).fill(Math.tan(Math.PI / 8)));
    expect(p.pts[0]).toEqual([0, 2]);
    expect(p.pts[1]).toEqual([2, 0]);
  });

  it("RECTANG Chamfer, Width, and a fillet too big for the rectangle leaves it square", () => {
    const s = setup();
    s.type("RECTANG", "C", "1", "2", "0,0", "10,5");
    const c = last(s) as Polyline;
    expect(c.pts.slice(0, 2)).toEqual([
      [0, 1],
      [2, 0],
    ]);
    s.type("RECTANG", "W", "0.5", "0,0", "10,5");
    expect((last(s) as Polyline).widths).toEqual(Array(4).fill([0.5, 0.5]));
    s.type("RECTANG", "F", "4", "0,0", "10,5"); // 2·4 > 5
    expect((last(s) as Polyline).pts).toHaveLength(4);
  });

  it("RECTANG Area, Dimensions (the point picks the quadrant) and Rotation", () => {
    const s = setup();
    s.type("RECTANG", "0,0", "A", "50", "L", "10");
    expect((last(s) as Polyline).pts[2]).toEqual([10, 5]);
    s.type("RECTANG", "0,0", "D", "4", "3", "-1,-1");
    expect((last(s) as Polyline).pts[2]).toEqual([-4, -3]);
    s.type("RECTANG", "0,0", "R", "90", "3,4"); // turned a quarter: the click is still the far corner
    const r = last(s) as Polyline;
    near(r.pts[2], [3, 4]);
  });

  it("POLYGON: typed radius puts the bottom edge flat; a point puts a vertex there; Circumscribed; Edge", () => {
    const s = setup();
    s.type("POLYGON", "6", "0,0", "I", "10");
    const h = last(s) as Polyline;
    expect(h.closed).toBe(true);
    expect(h.pts).toHaveLength(6);
    const ys = h.pts.map((p) => p[1]).sort((a, b) => a - b);
    expect(ys[0]).toBeCloseTo(ys[1] as number, 12); // a horizontal bottom edge
    s.type("POLYGON", "", "0,0", "", "0,10"); // Enter: 6 sides again, Inscribed
    near((last(s) as Polyline).pts[0], [0, 10]);
    s.type("POLYGON", "4", "0,0", "C", "5");
    const sq = last(s) as Polyline;
    for (const p of sq.pts) expect(Math.max(Math.abs(p[0]), Math.abs(p[1]))).toBeCloseTo(5, 12);
    s.type("POLYGON", "3", "E", "0,0", "10,0");
    const t = last(s) as Polyline;
    near(t.pts[2], [5, 5 * Math.sqrt(3)]); // on the left of the edge
    expect(s.vars.num("POLYSIDES")).toBe(3);
  });

  it("ELLIPSE: axis ends, Center, Rotation, the minor axis first, an elliptical arc", () => {
    const s = setup();
    s.type("ELLIPSE", "-10,0", "10,0", "5");
    expect(last(s)).toMatchObject({ type: "ellipse", c: [0, 0], major: [10, 0], ratio: 0.5 });
    s.type("ELLIPSE", "C", "0,0", "0,4", "8"); // the first axis is the minor one
    const m = last(s) as Ell;
    near(m.major, [-8, 0]);
    expect(m.ratio).toBe(0.5);
    s.type("ELLIPSE", "C", "0,0", "10,0", "R", "60");
    expect((last(s) as Ell).ratio).toBeCloseTo(0.5, 12);
    s.type("ELLIPSE", "A", "-10,0", "10,0", "5", "0", "90");
    const a = last(s) as Ell;
    expect(a.start).toBeCloseTo(0, 12);
    expect(a.end).toBeCloseTo(Math.PI / 2, 12);
  });

  it("DONUT: a wide closed polyline of two half circles; centres until Enter; remembered diameters", () => {
    const s = setup();
    s.type("DONUT", "2", "6", "0,0", "20,0", "");
    const d = last(s) as Polyline;
    expect(d).toMatchObject({
      closed: true,
      bulges: [1, 1],
      widths: [
        [2, 2],
        [2, 2],
      ],
    });
    expect(d.pts).toEqual([
      [18, 0],
      [22, 0],
    ]);
    expect(s.ents()).toHaveLength(2);
    expect(s.vars.num("DONUTOD")).toBe(6);
  });
});

describe("Step 25: POINT, PTYPE, XLINE, RAY", () => {
  const lines = (s: ReturnType<typeof setup>) =>
    s
      .ents()
      .map((e) => (e.type === "xline" || e.type === "ray" ? [e.type, e.base, e.dir] : [e.type]));
  const close = (v: readonly number[] | undefined, w: readonly number[]) =>
    expect(Math.hypot((v?.[0] ?? 0) - (w[0] ?? 0), (v?.[1] ?? 0) - (w[1] ?? 0))).toBeLessThan(
      1e-12,
    );

  it("POINT places one node; PTYPE sets the style and a size relative to the screen or absolute", () => {
    const s = setup();
    s.type("POINT", "3,4");
    expect(s.ents()).toMatchObject([{ type: "point", p: [3, 4] }]);
    expect(s.rt.running).toBe(false);
    s.type("PTYPE", "35", "A", "2");
    expect([s.vars.num("PDMODE"), s.vars.num("PDSIZE")]).toEqual([35, 2]);
    s.type("PTYPE", "5", "3", "R", "10"); // 5 is not a style: asked again
    expect([s.vars.num("PDMODE"), s.vars.num("PDSIZE")]).toEqual([3, -10]);
  });

  it("XLINE through points, Hor, Ver, Ang: one line per through point until Enter", () => {
    const s = setup();
    s.type("XLINE", "0,0", "10,10", "0,5", "");
    s.type("XLINE", "H", "0,7", "", "XLINE", "V", "3,0", "");
    s.type("XLINE", "A", "30", "1,1", "");
    expect(lines(s).slice(0, 4)).toEqual([
      ["xline", [0, 0], [10 / Math.hypot(10, 10), 10 / Math.hypot(10, 10)]],
      ["xline", [0, 0], [0, 1]],
      ["xline", [0, 7], [1, 0]],
      ["xline", [3, 0], [0, 1]],
    ]);
    const a = s.ents()[4] as unknown as { base: number[]; dir: number[] };
    expect(a.base).toEqual([1, 1]);
    close(a.dir, [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)]);
  });

  it("XLINE Ang Reference adds the angle to the picked line's; Bisect halves an angle", () => {
    const s = setup();
    s.type("LINE", "0,0", "10,0", "", "XLINE", "A", "R", "5,0", "90", "2,2", "");
    close((s.ents()[1] as unknown as { dir: number[] }).dir, [0, 1]);
    s.type("XLINE", "B", "0,0", "10,0", "0,10", "-10,0", "");
    close((s.ents()[2] as unknown as { dir: number[] }).dir, [Math.SQRT1_2, Math.SQRT1_2]);
    close((s.ents()[3] as unknown as { dir: number[] }).dir, [0, 1]); // opposite: square to the start
  });

  it("XLINE Offset: a distance to the picked side, or Through a point; a circle is not a line", () => {
    const s = setup();
    s.type("LINE", "0,0", "10,0", "", "CIRCLE", "50,50", "5");
    s.type("XLINE", "O", "4", "5,0", "3,-1", "5,0", "3,9", "");
    expect(lines(s).slice(2)).toEqual([
      ["xline", [0, -4], [1, 0]],
      ["xline", [0, 4], [1, 0]],
    ]);
    expect(s.vars.num("OFFSETDIST")).toBe(4);
    s.type("XLINE", "O", "T", "45,50", "5,0", "0,2", "");
    expect(s.rt.history.join("\n")).toMatch(/Object must be a line, xline or ray/);
    expect(lines(s).at(-1)).toEqual(["xline", [0, 2], [1, 0]]);
  });

  it("RAY: from one start through each point; snaps to the start as an endpoint", () => {
    const s = setup();
    s.type("RAY", "1,1", "1,5", "4,1", "");
    expect(lines(s)).toEqual([
      ["ray", [1, 1], [0, 1]],
      ["ray", [1, 1], [1, 0]],
    ]);
  });
});
