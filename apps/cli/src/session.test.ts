import { fixedClock, sequentialIds } from "@cadweb/engine";
import { describe, expect, it } from "vitest";
import { Session } from "./session";

const newSession = () => new Session({ ids: sequentialIds(), clock: fixedClock() });

/** Run several lines and return the outputs, so a whole "user session" reads like a script. */
const script = (s: Session, ...lines: string[]) => lines.map((l) => s.run(l));

describe("cli session: shorthand", () => {
  it("draws and lists entities", () => {
    const s = newSession();
    expect(script(s, "line 0 0 10 0", "circle 5 5 2", "rect 0 0 4 3")).toEqual([
      "ok: line",
      "ok: circle",
      "ok: rectangle",
    ]);
    expect(s.run("list")).toBe(
      [
        "#1  line     (0, 0) -> (10, 0)",
        "#2  circle   centre (5, 5) r=2",
        "#3  polyline closed, 4 points",
      ].join("\n"),
    );
  });

  it("moves, undoes and redoes", () => {
    const s = newSession();
    script(s, "line 0 0 10 0", "move 1 5 5");
    expect(s.run("list")).toBe("#1  line     (5, 5) -> (15, 5)");
    expect(s.run("undo")).toBe("ok: undone");
    expect(s.run("list")).toBe("#1  line     (0, 0) -> (10, 0)");
    expect(s.run("redo")).toBe("ok: redone");
    expect(s.run("list")).toBe("#1  line     (5, 5) -> (15, 5)");
    expect(script(s, "redo")).toEqual(["nothing to redo"]);
  });

  it("accepts #N as well as N", () => {
    const s = newSession();
    s.run("circle 0 0 1");
    expect(s.run("move #1 2 0")).toBe("ok: moved");
  });

  it("keeps a stable number when a delete is undone", () => {
    const s = newSession();
    script(s, "line 0 0 1 1", "circle 0 0 1", "delete 1");
    expect(s.run("list")).toBe("#2  circle   centre (0, 0) r=1");
    s.run("undo");
    expect(s.run("list").split("\n")[0]).toBe("#1  line     (0, 0) -> (1, 1)");
  });

  it("rotates in degrees about the origin or a given centre", () => {
    const s = newSession();
    script(s, "line 1 0 2 0", "rotate 1 90");
    expect(s.run("list")).toBe("#1  line     (0, 1) -> (0, 2)");
    script(s, "rotate 1 180 0 1");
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

  it("lists every registered command with its summary", () => {
    const out = newSession().run("commands").split("\n");
    expect(out).toHaveLength(13);
    expect(out[0]).toMatch(/^line\.create +Draw a straight line/);
  });
});

describe("cli session: failures and the log", () => {
  it("reports friendly errors instead of crashing", () => {
    const s = newSession();
    expect(s.run("line 0 0 10")).toBe("error: usage: line x1 y1 x2 y2");
    expect(s.run("line a b c d")).toBe('error: expected a number, got "a"');
    expect(s.run("circle 0 0 -5")).toMatch(/^error: INVALID r:/);
    expect(s.run("rect 0 0 0 3")).toMatch(/^error: INVALID b: .*flat/);
    expect(s.run("mirror 1 0 0 0 0")).toBe('error: no entity "1" (try "list")');
    expect(s.run("banana")).toBe('unknown command "banana" (try "help" or "commands")');
    expect(s.run("")).toBe("");
  });

  it("a failed command changes nothing and does not pollute the log", () => {
    const s = newSession();
    const before = s.run("hash");
    script(s, "circle 0 0 -5", 'circle.create {"c": [0, 0]}', "line 0 0 1 1", "mirror 1 3 3 3 3");
    expect(s.run("log").split("\n")).toHaveLength(1); // only the line
    s.run("undo");
    expect(s.run("hash")).toBe(before); // back to the empty drawing: the failures left no trace
    expect(s.run("list")).toBe("(empty drawing)");
  });

  it("logs every transaction, undo and redo included, with the hash chain", () => {
    const s = newSession();
    script(s, "line 0 0 1 1", "undo", "redo");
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
      "rect 0 0 4 3",
      "rotate 1 45",
      "copy 1 10 0",
      "mirror 2 0 0 1 0",
      'layer.create {"name": "holes"}',
      "delete 1",
      "undo",
      "redo",
      "undo",
    );
    expect(s.run("replay")).toBe(
      `replay OK: 9 logged transactions verified and rebuilt (hash ${s.run("hash")})`,
    );
  });
});
