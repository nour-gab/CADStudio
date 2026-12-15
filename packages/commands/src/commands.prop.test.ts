import { defaultRegistry, type Entity, EntitySchema } from "@cadweb/doc-model";
import {
  createCircle,
  createLine,
  createRectangle,
  memorySink,
  moveEntities,
} from "@cadweb/engine";
import { arbActions, createTestEngine, runAction } from "@cadweb/engine/testkit";
import type { Vec2 } from "@cadweb/geometry";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { dryRun } from "./dry-run";
import { headlessRuntime } from "./scr";
import { Vars } from "./vars";

/**
 * The command CONTRACT (it was the tool contract in Part 2), on random drawings and random input:
 * no input makes a script throw; every commit runs; a click commits exactly what its preview
 * showed; Esc always gets you out; the same input always gives the same result.
 */
const NAMES = [
  "LINE",
  "CIRCLE",
  "RECTANG",
  "PLINE",
  "MOVE",
  "ERASE",
  "POINT",
  "XLINE",
  "RAY",
  "PTYPE",
  "OFFSET",
  "TRIM",
  "EXTEND",
  "FILLET",
  "COPY",
  "ROTATE",
  "SCALE",
  "MIRROR",
  "CHAMFER",
  "STRETCH",
  "ARRAY",
  "ARRAYRECT",
  "ARRAYPOLAR",
  "ARRAYPATH",
  "BREAK",
  "BREAKATPOINT",
  "JOIN",
  "EXPLODE",
  "PEDIT",
  "LENGTHEN",
  "ALIGN",
  "DIVIDE",
  "MEASURE",
  "OVERKILL",
  "COPYCLIP",
  "CUTCLIP",
  "COPYBASE",
  "PASTECLIP",
  "PASTEORIG",
];

const coord = fc.oneof(
  { weight: 8, arbitrary: fc.integer({ min: -200, max: 200 }).map((n) => n / 4) },
  { weight: 1, arbitrary: fc.constantFrom(4.2e9 + 0.125, -1e308, 1e308, 1e-300, 0) },
);
const arbPoint = fc.tuple(coord, coord);
type In =
  | { k: "click"; p: Vec2 }
  | { k: "vertex"; n: number }
  | { k: "text"; t: string }
  | { k: "esc" }
  | { k: "select" };
const arbIn: fc.Arbitrary<In> = fc.oneof(
  { weight: 5, arbitrary: arbPoint.map((p) => ({ k: "click" as const, p })) },
  { weight: 3, arbitrary: fc.nat().map((n) => ({ k: "vertex" as const, n })) },
  {
    weight: 3,
    arbitrary: fc
      .constantFrom(
        "",
        "u",
        "c",
        "d",
        "2p",
        "3p",
        "h",
        "a",
        "b",
        "o",
        "t",
        "r",
        "f",
        "m",
        "s",
        "e",
        "y",
        "l",
        "p",
        "n",
        "x",
        "i",
        "cp",
        "po",
        "pa",
        "cou",
        "rot",
        "j",
        "w",
        "@",
        "de",
        "dy",
        "0,0",
        "@5,0",
        "@3<45",
        "10,10",
        "1e308,0",
        "garbage",
        "5",
        "-1",
        "0",
        "'SETVAR",
      )
      .map((t) => ({ k: "text" as const, t })),
  },
  { weight: 1, arbitrary: fc.constant({ k: "esc" as const }) },
  { weight: 1, arbitrary: fc.constant({ k: "select" as const }) },
);
const arbScenario = fc.record({
  name: fc.constantFrom(...NAMES),
  actions: arbActions,
  selected: fc.array(fc.nat(), { maxLength: 4 }),
  pickfirst: fc.constantFrom(0, 1),
  inputs: fc.array(arbIn, { maxLength: 30 }),
});
type Scenario = typeof arbScenario extends fc.Arbitrary<infer S> ? S : never;

const play = (s: Scenario) => {
  const sink = memorySink();
  const engine = createTestEngine({ sink });
  for (const a of s.actions) runAction(engine, a);
  const all = () => [...engine.doc.entities.ids()].sort();
  const selected = [...new Set(s.selected.map((n) => all()[n % Math.max(1, all().length)]))].filter(
    (id): id is string => id !== undefined,
  );
  const rt = headlessRuntime(engine, {
    vars: new Vars(undefined, { PICKFIRST: s.pickfirst }),
    selection: () => selected,
  });
  const pointOf = (i: In): Vec2 | null => {
    if (i.k === "click") return i.p;
    if (i.k !== "vertex") return null;
    const vs = all().flatMap((id) =>
      defaultRegistry.snapPoints(engine.doc.entities.get(id) as Entity).map((x) => x.point),
    );
    return vs[i.n % Math.max(1, vs.length)] ?? [0, 0];
  };

  for (const i of s.inputs) {
    if (!rt.running) rt.submit(s.name);
    const p = pointOf(i);
    const shown = p && rt.previewAt(p);
    const ghosts = shown ? dryRun(shown, { doc: engine.doc, registry: defaultRegistry }) : null;
    const before = engine.doc;
    const n = sink.records.length;
    if (p) rt.point(p);
    else if (i.k === "text") rt.submit(i.t);
    else if (i.k === "esc") rt.cancel();
    else rt.select(selected.filter((id) => engine.doc.entities.get(id)));

    // WYSIWYG: a click that committed one transaction committed exactly the ghosts it showed.
    if (p && ghosts && sink.records.length === n + 1) {
      const changed = [...engine.doc.entities.ids()]
        .sort()
        .filter((id) => engine.doc.entities.get(id) !== before.entities.get(id));
      const created = changed.filter((id) => !before.entities.get(id));
      const asCommitted = ghosts.map((g) => {
        const m = /^ghost:new-(\d+)$/.exec(g.id);
        return { ...g, id: m ? created[Number(m[1]) - 1] : g.id.replace(/^ghost:/, "") };
      });
      const byId = (a: { id?: string }, b: { id?: string }) =>
        (a.id ?? "") < (b.id ?? "") ? -1 : 1;
      expect(asCommitted.sort(byId)).toEqual(changed.map((id) => engine.doc.entities.get(id)));
    }
    // A prompt is always there, and a ghost is always a valid entity on an existing layer.
    expect(rt.prompt.length).toBeGreaterThan(0);
    const q = p ?? [1, 1];
    const preview = rt.previewAt(q);
    for (const g of (preview && dryRun(preview, { doc: engine.doc, registry: defaultRegistry })) ??
      []) {
      expect(EntitySchema.safeParse(g).success).toBe(true);
      expect(engine.doc.layers[g.layerId]).toBeDefined();
    }
  }
  rt.cancel();
  expect(rt.running).toBe(false); // Esc always gets you out
  return { history: rt.history, hash: engine.hash, records: sink.records.length };
};

describe("the command contract, for every ported command", () => {
  it("never throws, only commits what runs, commits what it previewed, Esc ends it", () => {
    fc.assert(
      fc.property(arbScenario, (s) => void play(s)),
      { numRuns: 300 },
    );
  });

  it("is reproducible: the same drawing and input give the same transcript and drawing", () => {
    fc.assert(
      fc.property(arbScenario, (s) => {
        expect(play(s)).toEqual(play(s));
      }),
      {
        numRuns: 50,
        // found by this test: a sliver kept by TRIM, FILLET picking a POINT, MIRROR across a
        // line too long to square
        examples: [
          [
            {
              name: "MIRROR",
              actions: [{ k: "circle", c: [0, 0], r: 0.01 }],
              selected: [0],
              pickfirst: 1,
              inputs: [
                { k: "click", p: [0, 1e308] },
                { k: "text", t: "" },
              ],
            },
          ],
          [
            {
              name: "TRIM",
              actions: [
                { k: "rect", a: [0, 0], b: [-5e-324, 1.5717277847026288e-162] },
                { k: "rect", a: [0, 0], b: [5e-324, 2.3894495134038505e-147] },
                { k: "line", a: [0, 0], b: [0, 1.8059914839566255e-162] },
              ],
              selected: [],
              pickfirst: 0,
              inputs: [
                { k: "text", t: "@3<45" },
                { k: "vertex", n: 0 },
              ],
            },
          ],
          [
            {
              name: "FILLET",
              actions: [
                { k: "point", p: [0, 0] },
                { k: "circle", c: [0, 0], r: 0.01 },
              ],
              selected: [],
              pickfirst: 0,
              inputs: [
                { k: "vertex", n: 360817154 },
                { k: "text", t: "0,0" },
              ],
            },
          ],
        ],
      },
    );
  });
});

describe("a human's input logs the same command an agent would call", () => {
  const grid = fc.integer({ min: -1_000_000, max: 1_000_000 }).map((n) => n / 1000);
  const pt = fc.tuple(grid, grid);
  const run = (
    name: string,
    clicks: Vec2[],
    selection: string[] = [],
    setup?: (e: ReturnType<typeof createTestEngine>) => void,
  ) => {
    const sink = memorySink();
    const engine = createTestEngine({ sink });
    setup?.(engine);
    const n = sink.records.length;
    const rt = headlessRuntime(engine, { selection: () => selection });
    rt.submit(name);
    for (const c of clicks) rt.point(c);
    return { calls: sink.records.slice(n).map((r) => [r.command, r.args]), engine };
  };
  const call = (c: { name: string; args: unknown }) => [[c.name, c.args]];

  it("LINE, CIRCLE and RECTANG: the clicks are the arguments, unchanged", () => {
    fc.assert(
      fc.property(pt, pt, (p, q) => {
        fc.pre(p[0] !== q[0] && p[1] !== q[1]);
        const layerId = "layer-0";
        expect(run("LINE", [p, q]).calls).toEqual(call(createLine({ a: p, b: q, layerId })));
        expect(run("RECTANG", [p, q]).calls).toEqual(
          call(createRectangle({ a: p, b: q, layerId })),
        );
        const r = Math.hypot(q[0] - p[0], q[1] - p[1]);
        expect(run("CIRCLE", [p, q]).calls).toEqual(call(createCircle({ c: p, r, layerId })));
      }),
    );
  });

  it("MOVE: base and destination are from and to, so the base vertex lands exactly", () => {
    fc.assert(
      fc.property(pt, pt, pt, (a, b, to) => {
        fc.pre(a[0] !== b[0] && (b[0] !== to[0] || b[1] !== to[1]));
        let id = "";
        const setup = (e: ReturnType<typeof createTestEngine>) => {
          e.execute(createLine({ a, b }));
          id = [...e.doc.entities.ids()][0] as string;
        };
        const sink = memorySink();
        const engine = createTestEngine({ sink });
        setup(engine);
        const rt = headlessRuntime(engine, { selection: () => [id] });
        rt.submit("MOVE");
        rt.point(b);
        rt.point(to);
        expect(sink.records.slice(1).map((r) => [r.command, r.args])).toEqual(
          call(moveEntities({ ids: [id], from: b, to })),
        );
        expect((engine.doc.entities.get(id) as { b: Vec2 }).b).toEqual(to);
        void run;
      }),
    );
  });
});
