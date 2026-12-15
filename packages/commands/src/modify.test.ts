import type { Entity } from "@cadweb/doc-model";
import { createLayer, memorySink, setCurrentLayer } from "@cadweb/engine";
import { createTestEngine } from "@cadweb/engine/testkit";
import type { Vec2 } from "@cadweb/geometry";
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

describe("Step 26: TRIM and OFFSET details", () => {
  it("a trimmed wide polyline keeps its widths; a miss starts a crossing window", () => {
    const s = setup();
    s.type("PLINE", "0,0", "W", "1", "1", "10,0", "10,10", "", "LINE", "5,-2", "5,2", "");
    s.type("TRIM", "2,0", "");
    const p = s.ents().find((e) => e.type === "polyline") as Extract<Entity, { type: "polyline" }>;
    expect(p.pts[0]).toEqual([5, 0]);
    expect(p.widths?.slice(0, 2)).toEqual([
      [1, 1],
      [1, 1],
    ]);
    const t = setup();
    t.type("LINE", "0,0", "10,0", "", "LINE", "5,-1", "5,1", "");
    t.type("TRIM", "8,3", "9,-3", "");
    expect(t.geo()).toContainEqual(["line", [0, 0], [5, 0]]);
  });

  it("OFFSETGAPTYPE 1 rounds a polyline's outside corners", () => {
    const s = setup();
    s.vars.set("OFFSETGAPTYPE", 1);
    s.type("RECTANG", "0,0", "10,10", "OFFSET", "1", "5,0", "5,-3", "");
    const p = s.ents()[1] as Extract<Entity, { type: "polyline" }>;
    expect(p.pts.length).toBe(8);
    expect(p.bulges?.filter((b) => Math.abs(b) > 0.4).length).toBe(4);
  });
});

describe("Step 26: FILLET and CHAMFER", () => {
  const corner = (s: ReturnType<typeof setup>, a = "-2,0", b = "0,-2") =>
    s.type("LINE", a, "10,0", "", "LINE", b, "0,10", "");

  it("FILLET cuts both lines back to an arc tangent to them; U takes it all back", () => {
    const s = setup();
    corner(s);
    s.type("FILLET", "R", "2", "");
    const before = s.engine.hash;
    s.type("FILLET", "5,0", "0,5");
    expect(s.vars.num("FILLETRAD")).toBe(2);
    expect(s.geo()).toEqual([["line", [2, 0], [10, 0]], ["line", [0, 2], [0, 10]], ["arc"]]);
    const arc = s.ents()[2] as Extract<Entity, { type: "arc" }>;
    expect([arc.c[0], arc.c[1], arc.r]).toEqual([2, 2, 2].map((v) => expect.closeTo(v)));
    s.type("U");
    expect(s.engine.hash).toBe(before);
  });

  it("radius 0 or Shift on the second pick makes a sharp corner, extending short lines", () => {
    const s = setup();
    corner(s, "2,0", "0,2");
    s.vars.set("FILLETRAD", 3);
    s.type("FILLET", "5,0");
    s.rt.point([0, 5], "free", [], false, true);
    expect(s.geo()).toEqual([
      ["line", [0, 0], [10, 0]],
      ["line", [0, 0], [0, 10]],
    ]);
  });

  it("the picked sides stay; No trim only adds the arc; too large a radius says so", () => {
    const s = setup();
    s.type("LINE", "-10,0", "10,0", "", "LINE", "0,-10", "0,10", "");
    s.type("FILLET", "R", "1", "-5,0", "0,-5");
    expect(s.geo().slice(0, 2)).toEqual([
      ["line", [-10, 0], [-1, 0]],
      ["line", [0, -10], [0, -1]],
    ]);
    const t = setup();
    corner(t);
    t.type("FILLET", "T", "N", "R", "1", "5,0", "0,5");
    expect(t.vars.num("TRIMMODE")).toBe(0);
    expect(t.geo().map((g) => g[0])).toEqual(["line", "line", "arc"]);
    t.type("FILLET", "R", "50", "5,0", "0,5");
    expect(t.rt.history).toContain("Radius is too large.");
  });

  it("two segments of one polyline, and the Polyline option, round its vertices in place", () => {
    const s = setup();
    s.type("PLINE", "0,0", "10,0", "10,10", "");
    const id = s.ents()[0]?.id;
    s.type("FILLET", "R", "2", "5,0", "10,5");
    const p = s.ents()[0] as Extract<Entity, { type: "polyline" }>;
    expect([p.id, p.pts]).toEqual([
      id,
      [
        [0, 0],
        [8, 0],
        [10, 2],
        [10, 10],
      ],
    ]);
    expect(p.bulges?.[1]).toBeCloseTo(Math.tan(Math.PI / 8));
    const t = setup();
    t.type("RECTANG", "0,0", "10,10", "FILLET", "R", "1", "P", "5,0");
    expect(t.rt.history).toContain("4 lines were filleted");
    expect((t.ents()[0] as Extract<Entity, { type: "polyline" }>).pts.length).toBe(8);
    // one at a time: a rounded corner leaves the next too little of their shared side
    const u = setup();
    u.type("RECTANG", "0,0", "10,10", "FILLET", "R", "6", "P", "5,0");
    expect(u.rt.history).toContain("2 were too short");
  });

  it("CHAMFER by two distances, and by a length and an angle", () => {
    const s = setup();
    corner(s);
    s.type("CHAMFER", "D", "2", "3", "5,0", "0,5");
    expect(s.geo()).toEqual([
      ["line", [2, 0], [10, 0]],
      ["line", [0, 3], [0, 10]],
      ["line", [2, 0], [0, 3]],
    ]);
    const t = setup();
    corner(t);
    t.type("CHAMFER", "A", "2", "30", "5,0", "0,5");
    expect(t.vars.num("CHAMMODE")).toBe(1);
    const l = t.ents()[2] as Extract<Entity, { type: "line" }>;
    // 30 degrees off the first line in a square corner: 2 tan 30 up the second
    expect([...l.a, ...l.b].map((v) => Math.round(v * 1e9) / 1e9)).toEqual([
      2,
      0,
      0,
      Math.round(2 * Math.tan(Math.PI / 6) * 1e9) / 1e9,
    ]);
  });

  it("the fillet arc meets both kept lines at their ends, tangent (random corners)", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 20, max: 160 }),
        fc.integer({ min: 0, max: 359 }),
        fc.double({ min: 0.2, max: 2, noNaN: true }),
        (deg, rot, r) => {
          const s = setup();
          const dir = (a: number): Vec2 => [
            Math.cos((a * Math.PI) / 180),
            Math.sin((a * Math.PI) / 180),
          ];
          const [u, v] = [dir(rot), dir(rot + deg)];
          const at = (d: Vec2, k: number) => `${d[0] * k},${d[1] * k}`;
          s.type("LINE", "0,0", at(u, 20), "", "LINE", "0,0", at(v, 20), "");
          s.vars.set("FILLETRAD", r);
          s.type("FILLET", at(u, 15), at(v, 15));
          const [a, b, arc] = s.ents() as [
            Extract<Entity, { type: "line" }>,
            Extract<Entity, { type: "line" }>,
            Extract<Entity, { type: "arc" }>,
          ];
          expect(arc.type).toBe("arc");
          expect(arc.r).toBeCloseTo(r);
          const ends: Vec2[] = [
            [arc.c[0] + r * Math.cos(arc.start), arc.c[1] + r * Math.sin(arc.start)],
            [arc.c[0] + r * Math.cos(arc.end), arc.c[1] + r * Math.sin(arc.end)],
          ];
          for (const l of [a, b]) {
            // the kept line starts where the arc ends, and the radius there is square to it
            const m = ends.find((p) => Math.hypot(p[0] - l.a[0], p[1] - l.a[1]) < 1e-6);
            expect(m).toBeDefined();
            const d: Vec2 = [l.b[0] - l.a[0], l.b[1] - l.a[1]];
            const n: Vec2 = [l.a[0] - arc.c[0], l.a[1] - arc.c[1]];
            expect((d[0] * n[0] + d[1] * n[1]) / Math.hypot(d[0], d[1])).toBeCloseTo(0);
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe("Step 27: COPY, ROTATE, SCALE, MIRROR", () => {
  const ys = (s: ReturnType<typeof setup>) => s.geo().map((g) => (g[1] as unknown as number[])[1]);

  it("COPY makes several copies until Enter; Undo takes back the last; Array and Fit", () => {
    const s = setup();
    s.type("LINE", "0,0", "10,0", "", "COPY", "5,0", "", "0,0", "0,5", "0,10", "U", "0,20", "");
    expect(ys(s)).toEqual([0, 5, 20]);
    const t = setup();
    t.type("LINE", "0,0", "10,0", "", "COPY", "5,0", "", "0,0", "A", "4", "0,5", "");
    expect(ys(t)).toEqual([0, 5, 10, 15]);
    t.type("U");
    expect(ys(t)).toEqual([0]);
    t.type("COPY", "5,0", "", "0,0", "A", "3", "F", "0,10", "");
    expect(ys(t)).toEqual([0, 5, 10]);
    t.type("COPY", "5,0", "", "O", "S", "0,0", "0,-3");
    expect(t.vars.num("COPYMODE")).toBe(1);
    expect(ys(t)).toEqual([0, 5, 10, -3]);
    expect(t.rt.prompt).toBe("Command: ");
  });

  it("ROTATE by an angle, as a Copy, and to a Reference", () => {
    const s = setup();
    s.type("LINE", "0,0", "10,0", "", "ROTATE", "5,0", "", "0,0", "90");
    const end = () => (s.ents() as Extract<Entity, { type: "line" }>[]).map((l) => l.b);
    expect(end()[0]?.map((v) => Math.round(v * 1e9) / 1e9)).toEqual([0, 10]);
    s.type("ROTATE", "0,5", "", "0,0", "C", "-90");
    expect(s.ents()).toHaveLength(2);
    s.type("ROTATE", "0,5", "", "0,0", "R", "90", "180"); // from 90 to 180 degrees
    expect(end()[0]?.map((v) => Math.round(v * 1e9) / 1e9)).toEqual([-10, 0]);
  });

  it("SCALE by a factor, as a Copy, and to a Reference length typed or picked", () => {
    const s = setup();
    s.type("LINE", "0,0", "10,0", "", "SCALE", "5,0", "", "0,0", "2");
    expect(s.geo()).toEqual([["line", [0, 0], [20, 0]]]);
    s.type("SCALE", "5,0", "", "0,0", "R", "20", "5");
    expect(s.geo()).toEqual([["line", [0, 0], [5, 0]]]);
    s.type("SCALE", "3,0", "", "0,0", "C", "R", "0,0", "5,0", "10");
    expect(s.geo()).toEqual([
      ["line", [0, 0], [5, 0]],
      ["line", [0, 0], [10, 0]],
    ]);
  });

  it("MIRROR keeps the source unless told to erase it", () => {
    const s = setup();
    s.type("LINE", "1,0", "10,0", "", "MIRROR", "5,0", "", "0,0", "0,10", "");
    expect(s.geo()).toEqual([
      ["line", [1, 0], [10, 0]],
      ["line", [-1, 0], [-10, 0]],
    ]);
    s.type("MIRROR", "5,0", "", "0,3", "10,3", "Y");
    // without Copy the mirrored line keeps its id, so its place in the draw order
    expect(s.geo()).toEqual([
      ["line", [1, 6], [10, 6]],
      ["line", [-1, 0], [-10, 0]],
    ]);
  });

  it("ROTATE by a then -a, and SCALE by f then 1/f, restore the geometry", () => {
    const n = fc.integer({ min: -50, max: 50 });
    fc.assert(
      fc.property(
        n,
        n,
        n,
        n,
        fc.integer({ min: 1, max: 359 }),
        fc.integer({ min: 2, max: 8 }),
        (ax, ay, bx, by, deg, f) => {
          fc.pre(ax !== bx || ay !== by);
          const s = setup();
          s.type("LINE", `${ax},${ay}`, `${bx},${by}`, "");
          const before = s.ents()[0] as Extract<Entity, { type: "line" }>;
          // select the line by its midpoint, wherever the last command left it
          const mid = () => {
            const l = s.ents()[0] as Extract<Entity, { type: "line" }>;
            return `${(l.a[0] + l.b[0]) / 2},${(l.a[1] + l.b[1]) / 2}`;
          };
          s.type("ROTATE", mid(), "", "1,2", String(deg));
          s.type("ROTATE", mid(), "", "1,2", String(-deg));
          s.type("SCALE", mid(), "", "3,-1", String(f));
          s.type("SCALE", mid(), "", "3,-1", String(1 / f));
          const l = s.ents()[0] as Extract<Entity, { type: "line" }>;
          for (const [p, q] of [
            [l.a, before.a],
            [l.b, before.b],
          ] as const)
            for (const i of [0, 1]) expect(p[i]).toBeCloseTo(q[i] as number, 9);
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe("Step 27: STRETCH", () => {
  it("points inside the crossing window move; inside whole moves; a line through it stays", () => {
    const s = setup();
    s.type("RECTANG", "0,0", "10,10"); // right side inside the window
    s.type("LINE", "12,4", "14,4", ""); // fully inside: moved
    s.type("LINE", "5,20", "5,-20", ""); // left of the window: untouched
    s.type("LINE", "11,-20", "11,20", ""); // crosses the window, no end inside: stays
    s.type("STRETCH", "C", "15,12", "8,-2", "", "0,0", "5,0");
    expect(s.geo()).toEqual([
      [
        "polyline",
        [
          [0, 0],
          [15, 0],
          [15, 10],
          [0, 10],
        ],
        true,
      ],
      ["line", [17, 4], [19, 4]],
      ["line", [5, 20], [5, -20]],
      ["line", [11, -20], [11, 20]],
    ]);
    expect(s.rt.prompt).toBe("Command: ");
  });

  it("an object picked one by one moves whole; Displacement; a CPolygon", () => {
    const s = setup();
    s.type("LINE", "0,0", "10,0", "", "LINE", "0,5", "10,5", "");
    s.type("STRETCH", "5,5", "CP", "8,-1", "12,-1", "12,1", "8,1", "", "", "D", "0,3");
    expect(s.geo()).toEqual([
      ["line", [0, 0], [10, 3]],
      ["line", [0, 8], [10, 8]],
    ]);
  });

  it("an arc keeps its height over the chord when one end moves; a circle moves by its centre", () => {
    const s = setup();
    s.type("ARC", "-10,0", "0,10", "10,0"); // a half circle, height 10 over a chord of 20
    s.type("CIRCLE", "20,0", "1");
    s.type("STRETCH", "C", "25,2", "8,-2", "", "0,0", "10,0");
    const [arc, circle] = s.ents() as [
      Extract<Entity, { type: "arc" }>,
      Extract<Entity, { type: "circle" }>,
    ];
    const ends = [arc.start, arc.end].map((a) => [
      arc.c[0] + arc.r * Math.cos(a),
      arc.c[1] + arc.r * Math.sin(a),
    ]);
    // chord from (20,0) to (-10,0): 30 long, still 10 high
    const near = (p: number[] | undefined, q: number[]) => {
      for (const [i, v] of (p ?? []).entries()) expect(v).toBeCloseTo(q[i] as number, 9);
    };
    near(ends[0], [20, 0]);
    near(ends[1], [-10, 0]);
    expect(arc.r - Math.abs(arc.c[1])).toBeCloseTo(10, 9);
    expect(circle.c).toEqual([30, 0]);
  });
});

describe("Step 27: ARRAY", () => {
  const starts = (s: ReturnType<typeof setup>) =>
    (s.ents() as Extract<Entity, { type: "line" }>[]).map((l) =>
      l.a.map((v) => Math.round(v * 1e9) / 1e9 + 0),
    );

  it("rectangular: the default 4 × 3 at 1.5 × the size, COUnt, Spacing, one Undo", () => {
    const s = setup();
    s.type("LINE", "0,0", "2,0", "", "ARRAY", "1,0", "", "", "");
    expect(s.ents()).toHaveLength(12); // 4 columns × 3 rows; a line with no height: rows 3 apart
    expect(starts(s)[11]).toEqual([9, 6]);
    s.type("U");
    s.type("ARRAYRECT", "1,0", "", "COU", "2", "3", "S", "5", "-10", "");
    expect(starts(s)).toEqual([
      [0, 0],
      [5, 0],
      [0, -10],
      [5, -10],
      [0, -20],
      [5, -20],
    ]);
    s.type("U");
    expect(s.ents()).toHaveLength(1);
    s.type("ARRAYRECT", "1,0", "", "COL", "3", "T", "20", "R", "1", "1", "X");
    expect(starts(s)).toEqual([
      [0, 0],
      [10, 0],
      [20, 0],
    ]);
  });

  it("polar: items around a centre, turned or not, over a fill angle", () => {
    const s = setup();
    s.type("LINE", "10,0", "12,0", "", "ARRAYPOLAR", "11,0", "", "0,0", "I", "4", "");
    expect(starts(s)).toEqual([
      [10, 0],
      [0, 10],
      [-10, 0],
      [0, -10],
    ]);
    const t = setup();
    t.type("LINE", "10,0", "12,0", "", "ARRAY", "11,0", "", "PO", "0,0", "I", "3", "F", "90");
    t.type("ROT", "N", "");
    const lines = t.ents() as Extract<Entity, { type: "line" }>[];
    expect(lines).toHaveLength(3);
    // not turned: every copy stays horizontal; the third lands a quarter turn round
    for (const l of lines) expect(l.b[1] - l.a[1]).toBeCloseTo(0, 9);
    expect(lines[2]?.a[0]).toBeCloseTo(-1, 9); // its centre (11,0) went to (0,11)
  });

  it("path: Measure fills the path; Divide spreads n items; Align turns them with the path", () => {
    const s = setup();
    s.type("LINE", "0,0", "0,1", "", "PLINE", "0,0", "10,0", "10,10", "");
    s.type("ARRAYPATH", "0,0.5", "", "0,0");
    s.type("M", "D", "I", "5", ""); // 5 items over a path 20 long: every 5
    const lines = (s.ents() as Extract<Entity, { type: "line" }>[]).filter(
      (e) => e.type === "line",
    );
    expect(lines.map((l) => l.a.map((v) => Math.round(v * 1e9) / 1e9 + 0))).toEqual([
      [0, 0],
      [5, 0],
      [10, 0],
      [10, 5],
      [10, 10],
    ]);
    // aligned: on the vertical leg the upright line now points to -X
    expect(lines[3]?.b.map((v) => Math.round(v * 1e9) / 1e9 + 0)).toEqual([9, 5]);
  });
});
