import type { Entity } from "@cadweb/doc-model";
import { createLayer, memorySink, setCurrentLayer } from "@cadweb/engine";
import { createTestEngine } from "@cadweb/engine/testkit";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { headlessRuntime } from "./scr";
import { Vars } from "./vars";

const setup = () => {
  const engine = createTestEngine({ sink: memorySink() });
  const vars = new Vars();
  const rt = headlessRuntime(engine, { vars });
  const type = (...inputs: string[]) => {
    for (const i of inputs) rt.submit(i);
  };
  const ents = () => engine.doc.entities.values();
  const geo = () =>
    ents().map((e: Entity) =>
      e.type === "line"
        ? ["line", e.a, e.b]
        : e.type === "polyline"
          ? ["polyline", e.pts, e.closed]
          : e.type === "xline" || e.type === "ray"
            ? [e.type, e.base, e.dir]
            : [e.type],
    );
  return { engine, vars, rt, type, ents, geo };
};

describe("Step 26: TRIM", () => {
  it("quick mode: the picked piece goes, the rest keeps the id; U brings it back", () => {
    const s = setup();
    s.type("LINE", "0,0", "10,0", "", "LINE", "5,-5", "5,5", "");
    const id = s.ents()[0]?.id;
    s.type("TRIM", "8,0", "");
    expect(s.geo()).toContainEqual(["line", [0, 0], [5, 0]]);
    expect(s.ents().find((e) => e.type === "line" && e.b[0] === 5)?.id).toBe(id);
    s.type("U");
    expect(s.geo()).toContainEqual(["line", [0, 0], [10, 0]]);
  });

  it("a middle piece leaves two lines; an object nothing cuts is deleted (quick mode)", () => {
    const s = setup();
    s.type("LINE", "0,0", "10,0", "", "LINE", "3,-1", "3,1", "", "LINE", "7,-1", "7,1", "");
    s.type("TRIM", "5,0", "");
    const lines = s.geo().filter((g) => (g[1] as unknown as number[])[1] === 0);
    expect(lines).toEqual(
      expect.arrayContaining([
        ["line", [0, 0], [3, 0]],
        ["line", [7, 0], [10, 0]],
      ]),
    );
    s.type("LINE", "20,20", "30,20", "", "TRIM", "25,20", "");
    expect(s.geo().some((g) => (g[1] as unknown as number[])[1] === 20)).toBe(false);
  });

  it("a circle needs two cuts: one says so, two leave the arc away from the pick", () => {
    const s = setup();
    s.type("CIRCLE", "0,0", "5", "LINE", "0,-10", "0,10", "");
    s.type("TRIM", "5,0", "");
    expect(
      s
        .ents()
        .map((e) => e.type)
        .sort(),
    ).toEqual(["arc", "line"]);
    const arc = s.ents().find((e) => e.type === "arc") as Extract<Entity, { type: "arc" }>;
    // the right half went: the arc left runs counter-clockwise from the top to the bottom
    expect(arc.start).toBeCloseTo(Math.PI / 2);
    expect(arc.end).toBeCloseTo((3 * Math.PI) / 2);
    const t = setup();
    t.type("CIRCLE", "0,0", "5", "LINE", "5,-10", "5,10", "", "TRIM", "-5,0", "");
    expect(t.rt.history).toContain("Cannot TRIM a closed object with only one cutting edge.");
    expect(t.ents().map((e) => e.type)).toContain("circle");
  });

  it("an xline trimmed becomes a ray, a ray trimmed becomes a line", () => {
    const s = setup();
    s.type("XLINE", "H", "0,0", "", "LINE", "5,-1", "5,1", "", "LINE", "9,-1", "9,1", "");
    s.type("TRIM", "-20,0", "");
    expect(s.geo()).toContainEqual(["ray", [5, 0], [1, 0]]);
    s.type("TRIM", "100,0", "");
    expect(s.geo()).toContainEqual(["line", [5, 0], [9, 0]]);
  });

  it("standard mode: only the selected edges cut, and a miss says so", () => {
    const s = setup();
    s.type("LINE", "0,0", "10,0", "", "LINE", "3,-1", "3,1", "", "LINE", "7,-1", "7,1", "");
    const edge = s.ents()[2]?.id as string;
    s.type("TRIM", "O", "S");
    expect(s.vars.num("TRIMEXTENDMODE")).toBe(0);
    s.rt.select([edge]);
    s.type("9,0", "");
    expect(s.geo()).toContainEqual(["line", [0, 0], [7, 0]]);
    s.type("LINE", "0,5", "10,5", "", "TRIM", "", "4,5");
    expect(s.rt.history).toContain("Object does not intersect an edge.");
  });

  it("Fence trims every piece it crosses, in one Undo; Undo inside TRIM takes back the last", () => {
    const s = setup();
    s.type("LINE", "0,0", "0,10", "", "LINE", "-5,2", "5,2", "", "LINE", "-5,6", "5,6", "");
    s.type("TRIM", "O", "S", "", "F", "3,0", "3,10", "", "U", "");
    expect(s.geo()).toEqual([
      ["line", [0, 0], [0, 10]],
      ["line", [-5, 2], [5, 2]],
      ["line", [-5, 6], [5, 6]],
    ]);
    s.type("TRIM", "", "F", "3,0", "3,10", "", ""); // still Standard: Enter selects every edge
    expect(s.geo()).toContainEqual(["line", [-5, 2], [0, 2]]);
    expect(s.geo()).toContainEqual(["line", [-5, 6], [0, 6]]);
    s.type("U");
    expect(s.geo()).toContainEqual(["line", [-5, 6], [5, 6]]);
  });

  it("a polyline trimmed stays a polyline, its bulges kept", () => {
    const s = setup();
    s.type("PLINE", "0,0", "10,0", "10,10", "", "LINE", "5,-1", "5,1", "");
    s.type("TRIM", "2,0", "");
    expect(s.geo()).toContainEqual([
      "polyline",
      [
        [5, 0],
        [10, 0],
        [10, 10],
      ],
      false,
    ]);
  });

  it("Shift+pick in TRIM extends; Edge Extend lets an edge cut where its line would", () => {
    const s = setup();
    s.type("LINE", "0,0", "4,0", "", "LINE", "10,-1", "10,1", "", "TRIM");
    s.rt.point([3, 0], "free", [], false, true);
    s.type("");
    expect(s.geo()).toContainEqual(["line", [0, 0], [10, 0]]);
    const t = setup();
    t.type("LINE", "0,0", "10,0", "", "LINE", "5,1", "5,3", "");
    t.type("TRIM", "O", "S", "", "E", "E", "8,0", "");
    expect(t.geo()).toContainEqual(["line", [0, 0], [5, 0]]);
  });
});

describe("Step 26: EXTEND", () => {
  it("the end nearer the pick reaches the nearest boundary", () => {
    const s = setup();
    s.type("LINE", "2,0", "4,0", "", "LINE", "10,-1", "10,1", "", "LINE", "8,-1", "8,1", "");
    s.type("LINE", "-6,-1", "-6,1", "");
    s.type("EXTEND", "3.5,0", "");
    expect(s.geo()).toContainEqual(["line", [2, 0], [8, 0]]);
    s.type("EXTEND", "2.5,0", "");
    expect(s.geo()).toContainEqual(["line", [-6, 0], [8, 0]]);
    s.type("EXTEND", "8,0.5", "");
    expect(s.rt.history).toContain("No edge in that direction.");
  });

  it("a polyline's end moves with its vertices, widths and id kept", () => {
    const s = setup();
    s.type("PLINE", "0,0", "W", "1", "1", "4,0", "4,4", "", "LINE", "-1,8", "9,8", "");
    const id = s.ents()[0]?.id;
    s.type("EXTEND", "4,3", "");
    const p = s.ents()[0] as Extract<Entity, { type: "polyline" }>;
    expect([p.id, p.pts, p.widths?.length]).toEqual([
      id,
      [
        [0, 0],
        [4, 0],
        [4, 8],
      ],
      3,
    ]);
  });
});

describe("Step 26: OFFSET", () => {
  it("a distance to the picked side, remembered in OFFSETDIST; Through", () => {
    const s = setup();
    s.type("LINE", "0,0", "10,0", "", "OFFSET", "2", "5,0", "5,-1", "");
    expect(s.geo()[1]).toEqual(["line", [0, -2], [10, -2]]);
    expect(s.vars.num("OFFSETDIST")).toBe(2);
    s.type("OFFSET", "T", "5,0", "3,7", "");
    expect(s.geo()[2]).toEqual(["line", [0, 7], [10, 7]]);
    expect(s.vars.num("OFFSETDIST")).toBe(-1);
  });

  it("circles offset in or out; a closed polyline stays closed at the distance", () => {
    const s = setup();
    s.type("CIRCLE", "0,0", "5", "OFFSET", "1", "5,0", "0,0", "5,0", "9,0", "");
    expect(
      s
        .ents()
        .map((e) => (e.type === "circle" ? e.r : 0))
        .sort(),
    ).toEqual([4, 5, 6]);
    const t = setup();
    t.type("RECTANG", "0,0", "10,10", "OFFSET", "1", "5,0", "5,-3", "");
    expect(t.geo()[1]).toEqual([
      "polyline",
      [
        [-1, -1],
        [11, -1],
        [11, 11],
        [-1, 11],
      ],
      true,
    ]);
  });

  it("Erase removes the source; Layer Current uses the current layer; Multiple offsets the copy", () => {
    const s = setup();
    s.type("LINE", "0,0", "10,0", "", "OFFSET", "E", "Y", "1", "5,0", "5,1", "");
    expect(s.geo()).toEqual([["line", [0, 1], [10, 1]]]);
    s.vars.set("OFFSETERASE", 0);
    s.type("OFFSET", "1", "5,1", "M", "5,2", "5,3", "", "");
    expect(s.geo().map((g) => (g[1] as unknown as number[])[1])).toEqual([1, 2, 3]);
    s.engine.execute(createLayer({ name: "B" }));
    const b = Object.values(s.engine.doc.layers).find((l) => l.name === "B")?.id as string;
    s.engine.execute(setCurrentLayer({ id: b }));
    s.type("OFFSET", "L", "C", "1", "5,3", "5,4", "");
    expect(s.ents().map((e) => e.layerId === b)).toEqual([false, false, false, true]);
  });

  it("refuses what has no curve or collapses", () => {
    const s = setup();
    s.type("POINT", "3,3", "OFFSET", "1", "3,3");
    expect(s.rt.history).toContain("Cannot offset that object.");
    s.type("", "CIRCLE", "20,0", "1", "OFFSET", "5", "21,0", "20,0");
    expect(s.rt.history).toContain("Cannot offset that object.");
  });
});

describe("Step 26: TRIM then U is the identity", () => {
  it("random horizontal and vertical lines, a pick on one of them", () => {
    const seg = fc
      .tuple(
        fc.boolean(),
        fc.integer({ min: -10, max: 10 }),
        fc.integer({ min: -10, max: 9 }),
        fc.integer({ min: 1, max: 10 }),
      )
      .map(
        ([h, k, a, len]) =>
          (h
            ? [
                [a, k],
                [a + len, k],
              ]
            : [
                [k, a],
                [k, a + len],
              ]) as [[number, number], [number, number]],
      );
    fc.assert(
      fc.property(
        fc.array(seg, { minLength: 1, maxLength: 8 }),
        fc.nat(),
        fc.nat(),
        (segs, which, at) => {
          const s = setup();
          for (const [a, b] of segs) s.type("LINE", `${a[0]},${a[1]}`, `${b[0]},${b[1]}`, "");
          const [[ax, ay], [bx, by]] = segs[which % segs.length] as [
            [number, number],
            [number, number],
          ];
          const t = at % (Math.abs(bx - ax) + Math.abs(by - ay) + 1);
          const p = ax === bx ? [ax, ay + t] : [ax + t, ay];
          const before = s.engine.hash;
          const n = s.ents().length;
          s.type("TRIM", `${p[0]},${p[1]}`, "");
          if (s.engine.hash !== before) {
            s.type("U");
            expect(s.engine.hash).toBe(before);
          }
          expect(s.ents().length).toBe(n);
        },
      ),
      { numRuns: 200 },
    );
  });
});
