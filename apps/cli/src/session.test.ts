import { fixedClock, sequentialIds } from "@cadweb/engine";
import { describe, expect, it } from "vitest";
import { Session } from "./session";

const newSession = () => new Session({ ids: sequentialIds(), clock: fixedClock() });

/** Run several lines and return the outputs, so a whole "user session" reads like a script. */
const script = (s: Session, ...lines: string[]) => lines.map((l) => s.run(l));

describe("cli session: the command line, as in the editor", () => {
  it("draws with the reference's commands and shows the transcript", () => {
    const s = newSession();
    expect(s.run("LINE 0,0 10,0")).toBe(
      [
        "Command: LINE",
        "Specify first point: 0,0",
        "Specify next point or [Undo]: 10,0",
        "Specify next point or [Undo]:",
      ].join("\n"),
    );
    expect(s.run("")).toBe("Specify next point or [Undo]:"); // a blank line is Enter: LINE ends
    script(s, "c 5,5 2", "rec 0,0 4,3");
    expect(s.run("list")).toBe(
      [
        "#1  line     (0, 0) -> (10, 0)",
        "#2  circle   centre (5, 5) r=2",
        "#3  polyline closed, 4 points",
      ].join("\n"),
    );
  });

  it("#N picks: noun-verb (then the command), or answering Select objects", () => {
    const s = newSession();
    script(s, "c 0,0 1", "c 10,0 1");
    s.run("#1 m 0,0 5,0");
    expect(s.run("list").split("\n")[0]).toBe("#1  circle   centre (5, 0) r=1");
    expect(s.run("e")).toMatch(/Select objects:$/); // the picks were used up by MOVE
    s.run("#2");
    s.run(""); // Enter ends the selection
    expect(s.run("list")).toBe("#1  circle   centre (5, 0) r=1");
    expect(s.run("#9")).toBe('error: no entity "#9" (try "list")');
  });

  it("U, UNDO n and REDO; a stable number when a delete is undone", () => {
    const s = newSession();
    script(s, "c 0,0 1", "c 5,0 1", "#1 e");
    expect(s.run("list")).toBe("#2  circle   centre (5, 0) r=1");
    s.run("u");
    expect(s.run("list").split("\n")[0]).toBe("#1  circle   centre (0, 0) r=1");
    s.run("undo 2");
    expect(s.run("list")).toBe("(empty drawing)");
    s.run("redo");
    expect(s.run("list")).toBe("#1  circle   centre (0, 0) r=1");
  });

  it("meta commands answer only at Command: (mid-command, the text is an answer)", () => {
    const s = newSession();
    expect(s.run("L 0,0 list")).toMatch(
      /Point or option keyword required\.\nSpecify next point or \[Undo\]:$/,
    );
  });

  it("ROTATE (no shorthand shadows it): #N, a base point, degrees", () => {
    const s = newSession();
    script(s, "L 1,0 2,0", "", "#1 ROTATE 0,0 90");
    expect(s.run("list")).toBe("#1  line     (0, 1) -> (0, 2)");
    script(s, "#1 RO 0,1 180");
    expect(s.run("list")).toBe("#1  line     (0, 1) -> (0, 0)");
  });
});

describe("cli session: the agent's form (any registered command, JSON args)", () => {
  it("runs a command by its registry name, resolving #N to real ids", () => {
    const s = newSession();
    expect(s.run('line.create {"a": [0, 0], "b": [10, 0]}')).toBe("ok: line.create");
    expect(s.run('move {"ids": ["#1"], "from": [0, 0], "to": [0, 5]}')).toBe("ok: move");
    expect(s.run("list")).toBe("#1  line     (0, 5) -> (10, 5)");
  });

  it("manages layers, which have no shorthand", () => {
    const s = newSession();
    expect(s.run('layer.create {"name": "walls"}')).toBe("ok: layer.create");
    expect(s.run("layers")).toBe("layer-0  0\nid-00000003  walls");
    expect(s.run('layer.create {"name": "WALLS"}')).toMatch(/^error: ALREADY_EXISTS/);
  });

  it("reports the same code and field path the agent will get", () => {
    const s = newSession();
    expect(s.run('circle.create {"c": [0, 0], "r": -5}')).toBe(
      "error: INVALID r: Too small: expected number to be >0",
    );
    expect(s.run('circle.create {"c": [0, 0], "r": 1, "colour": "red"}')).toMatch(
      /^error: INVALID: Unrecognized key/,
    );
    expect(s.run('fillet {"r": 1}')).toMatch(/^error: NOT_FOUND command:/);
    expect(s.run("line.create {oops")).toBe("error: arguments are not valid JSON");
    expect(s.run('delete {"ids": ["#9"]}')).toBe('error: no entity "#9" (try "list")');
  });

  it("lists the command line's commands with their aliases, then the agent's", () => {
    const out = newSession().run("commands").split("\n");
    expect(out[0]).toMatch(/^LINE L +Draw straight line segments/);
    expect(out).toContain("agent form (JSON arguments):");
    expect(out.find((l) => l.startsWith("  line.create"))).toMatch(
      /^ {2}line\.create +Draw a straight line/,
    );
  });
});

describe("cli session: failures and the log", () => {
  it("reports friendly errors instead of crashing", () => {
    const s = newSession();
    expect(s.run("banana")).toBe('Unknown command "BANANA". Type HELP for a list of commands.');
    expect(s.run("c 0,0 -5")).toMatch(
      /Value must be positive and nonzero\.\nSpecify radius of circle/,
    );
    s.run("\u001b"); // not Esc: just more text, refused
    expect(s.runtime.running).toBe(true);
    expect(s.run("mirror 1 0 0 0 0")).toMatch(/Point or option keyword|Requires numeric/); // mid-command
  });

  it("a failed command changes nothing and does not pollute the log", () => {
    const s = newSession();
    const before = s.run("hash");
    script(
      s,
      "c 0,0 -5 1",
      'circle.create {"c": [0, 0]}',
      `mirror {"ids": ["#1"], "lineA": [3, 3], "lineB": [3, 3]}`,
      "L 0,0 1,1",
      "",
    );
    expect(s.run("log").split("\n")).toHaveLength(2); // the circle and the line
    s.run("undo 2");
    expect(s.run("hash")).toBe(before); // back to the empty drawing: the failures left no trace
    expect(s.run("list")).toBe("(empty drawing)");
  });

  it("logs every transaction, undo and redo included, with the hash chain", () => {
    const s = newSession();
    script(s, "L 0,0 1,1", "", "u", "redo");
    const log = s.run("log").split("\n");
    expect(log.map((l) => l.replace(/ -> \w+$/, ""))).toEqual([
      "1. line.create [cli] 1 op(s)",
      "2. undo [undo] 1 op(s)",
      "3. redo [redo] 1 op(s)",
    ]);
    expect(log[2]?.endsWith(s.run("hash"))).toBe(true);
  });

  it("replay verifies and rebuilds the drawing from the log", () => {
    const s = newSession();
    script(
      s,
      "rec 0,0 4,3",
      "#1 RO 0,0 45",
      "#1 CO 0,0 10,0",
      "",
      "#2 MI 0,0 1,0",
      "",
      'layer.create {"name": "holes"}',
      "#1 e",
      "u",
      "redo",
      "u",
    );
    expect(s.run("replay")).toBe(
      `replay OK: 9 logged transactions verified and rebuilt (hash ${s.run("hash")})`,
    );
  });
});
