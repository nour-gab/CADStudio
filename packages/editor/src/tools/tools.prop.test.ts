import { defaultRegistry, type Entity, EntitySchema } from "@cadweb/doc-model";
import {
  type Command,
  createCircle,
  createLine,
  createRectangle,
  moveEntities,
} from "@cadweb/engine";
import { type Action, arbActions, freshEngine, runAction } from "@cadweb/engine/testkit";
import type { Vec2 } from "@cadweb/geometry";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { applySelection } from "../selection";
import { SpatialIndex } from "../spatial/spatial-index";
import { type AnyTool, tools } from "./index";
import type { ToolContext, ToolId, ToolInput } from "./types";

/**
 * The tool CONTRACT, checked for every tool on random drawings and random gestures, with the real
 * engine and spatial index behind the context (no stubs): this is what Step 12's Editor relies on.
 */

const TOOL_IDS = Object.keys(tools) as ToolId[];

// Points: a coarse grid (so same-spot clicks, start-point clicks and shared x/y happen), plus
// survey coordinates and overflow-sized values that only typed input can reach.
const coord = fc.oneof(
  { weight: 8, arbitrary: fc.integer({ min: -200, max: 200 }).map((n) => n / 4) },
  { weight: 1, arbitrary: fc.constantFrom(4.2e9 + 0.125, -1e308, 1e308, 1e-300, 0) },
);
const arbPoint = fc.tuple(coord, coord);

/** A pointer event at a grid point, or at a vertex of an existing entity (what snapping gives). */
type RawInput =
  | { k: "ptr"; type: "down" | "move" | "up"; point: Vec2; shift: boolean }
  | { k: "vertex"; type: "down" | "move" | "up"; n: number; shift: boolean }
  | { k: "key"; key: string };
const ptrType = fc.constantFrom("down" as const, "move" as const, "up" as const);
const arbRaw: fc.Arbitrary<RawInput> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      k: fc.constant("ptr" as const),
      type: ptrType,
      point: arbPoint,
      shift: fc.boolean(),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      k: fc.constant("vertex" as const),
      type: ptrType,
      n: fc.nat(),
      shift: fc.boolean(),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      k: fc.constant("key" as const),
      key: fc.constantFrom("Escape", "Enter", "Backspace", "c", "x"),
    }),
  },
);

type Scenario = {
  toolId: ToolId;
  actions: Action[];
  selected: number[];
  layer: number;
  tolerance: number;
  inputs: RawInput[];
};
const arbScenario: fc.Arbitrary<Scenario> = fc.record({
  toolId: fc.constantFrom(...TOOL_IDS),
  actions: arbActions,
  selected: fc.array(fc.nat(), { maxLength: 4 }),
  layer: fc.nat(),
  tolerance: fc.constantFrom(0.5, 2, 5),
  // Plain random inputs, plus whole "click a few points, then a key" gestures: random keys alone
  // almost never follow enough clicks to finish a polyline (4 commits in 3000 runs).
  inputs: fc
    .array(
      fc.oneof(
        fc.array(arbRaw, { minLength: 1, maxLength: 4 }),
        fc
          .tuple(
            fc.array(arbPoint, { minLength: 1, maxLength: 5 }),
            fc.constantFrom("Enter", "c", "Backspace", "Escape", "click the start"),
          )
          .map(([pts, key]): RawInput[] => {
            const click = (point: Vec2): RawInput => ({
              k: "ptr",
              type: "down",
              point,
              shift: false,
            });
            const end: RawInput =
              key === "click the start" ? click(pts[0] as Vec2) : { k: "key", key };
            return [...pts.map(click), end];
          }),
      ),
      { maxLength: 8 },
    )
    .map((chunks) => chunks.flat()),
});

const deepFreeze = <T>(x: T): T => {
  if (x && typeof x === "object" && !Object.isFrozen(x)) {
    Object.freeze(x);
    for (const v of Object.values(x)) deepFreeze(v);
  }
  return x;
};

const ESCAPE: ToolInput = { type: "key", key: "Escape" };

/** Plays a scenario like the Editor will: real engine, live index, selection updates. */
const play = (s: Scenario) => {
  const { engine } = freshEngine();
  for (const a of s.actions) runAction(engine, a);
  const index = new SpatialIndex();
  index.rebuild(engine.doc);
  engine.subscribe(({ record, doc }) => index.applyCommit(record, doc));

  const allIds = () => Object.keys(engine.doc.entities).sort();
  let selection = [...new Set(s.selected.map((n) => allIds()[n % allIds().length]))].filter(
    (id): id is string => id !== undefined,
  );
  const layerId = engine.doc.layerOrder[s.layer % engine.doc.layerOrder.length] as string;
  const ctxOf = (): ToolContext => {
    const doc = engine.doc;
    return {
      doc,
      selection,
      registry: defaultRegistry,
      tolerance: s.tolerance,
      layerId,
      pick: (p) => index.pick(doc, p, s.tolerance),
      boxSelect: (box, mode) => index.boxSelect(doc, box, mode),
    };
  };
  const resolve = (raw: RawInput): ToolInput => {
    if (raw.k === "key") return { type: "key", key: raw.key };
    let point: Vec2 = [0, 0];
    if (raw.k === "ptr") point = raw.point;
    else {
      const vertices = allIds().flatMap((id) =>
        defaultRegistry.snapPoints(engine.doc.entities[id] as Entity).map((sp) => sp.point),
      );
      point = vertices[raw.n % Math.max(1, vertices.length)] ?? [0, 0];
    }
    return { type: raw.type, point, raw: point, shift: raw.shift };
  };

  const tool: AnyTool = tools[s.toolId];
  let state = deepFreeze(tool.initial());
  const trace: unknown[] = [];
  for (const raw of s.inputs) {
    const input = deepFreeze(resolve(raw));
    // What the preview shows at the click point, BEFORE the click.
    const shown = input.type === "down" ? tool.preview(state, input.point, ctxOf()).ghosts : null;

    const r = tool.reduce(state, input, ctxOf()); // must not throw or mutate (all frozen)
    state = deepFreeze(r.state);
    trace.push({
      state,
      select: r.select,
      commands: r.commands?.map((c: Command) => [c.name, c.args]),
    });

    for (const command of r.commands ?? []) {
      const before = engine.doc;
      engine.execute(command); // a tool never emits a command the engine rejects
      // WYSIWYG: the ghosts at the click point are exactly what was committed.
      if (shown) {
        const changed = Object.keys(engine.doc.entities)
          .sort()
          .filter((id) => engine.doc.entities[id] !== before.entities[id]);
        const created = changed.filter((id) => !before.entities[id]);
        const asCommitted = shown.map((g) => {
          const m = /^ghost:new-(\d+)$/.exec(g.id);
          const realId = m ? created[Number(m[1]) - 1] : g.id.replace(/^ghost:/, "");
          return { ...g, id: realId };
        });
        const byId = (a: { id?: string }, b: { id?: string }) =>
          (a.id ?? "") < (b.id ?? "") ? -1 : 1;
        expect(asCommitted.sort(byId)).toEqual(changed.map((id) => engine.doc.entities[id]));
      }
    }
    if (r.select === "clear") selection = [];
    else if (r.select) selection = applySelection(selection, r.select.ids, r.select.mode);
    selection = selection.filter((id) => engine.doc.entities[id]); // the Editor prunes too

    // Hints and previews are always available and always draw valid entities.
    expect(tool.hint(state, ctxOf()).length).toBeGreaterThan(0);
    const cursor = input.type === "key" ? ([0, 0] as Vec2) : input.point;
    for (const ghost of tool.preview(state, cursor, ctxOf()).ghosts) {
      expect(EntitySchema.safeParse(ghost).success).toBe(true);
      expect(engine.doc.layers[ghost.layerId]).toBeDefined();
    }
    // Escape always gets you out.
    expect(tool.reduce(state, ESCAPE, ctxOf()).state).toEqual(tool.initial());
  }
  return trace;
};

describe("the tool contract, for every tool", () => {
  it("never throws, only emits commands that run, previews what it commits, Escape resets", () => {
    fc.assert(
      fc.property(arbScenario, (s) => void play(s)),
      { numRuns: 300 },
    );
  });

  it("is reproducible: the same drawing and inputs give the same states, commands and selections", () => {
    fc.assert(
      fc.property(arbScenario, (s) => {
        expect(play(s)).toEqual(play(s));
      }),
      { numRuns: 50 },
    );
  });
});

describe("a human's gesture logs the same command an agent would call", () => {
  const grid = fc.integer({ min: -1_000_000, max: 1_000_000 }).map((n) => n / 1000);
  const pt = fc.tuple(grid, grid);
  const ctx: ToolContext = {
    doc: freshEngine().engine.doc,
    selection: [],
    registry: defaultRegistry,
    tolerance: 1,
    layerId: "layer-0",
    pick: () => null,
    boxSelect: () => [],
  };
  const click = (p: Vec2): ToolInput => ({ type: "down", point: p, raw: p, shift: false });
  const gesture = (id: ToolId, p: Vec2, q: Vec2, c = ctx) => {
    const t = tools[id];
    const armed = t.reduce(t.initial(), click(p), c).state;
    return t.reduce(armed, click(q), c).commands?.map((x: Command) => [x.name, x.args]);
  };
  const call = (cmd: Command) => [[cmd.name, cmd.args]];

  it("line, circle and rectangle: the clicks are the arguments, unchanged", () => {
    fc.assert(
      fc.property(pt, pt, (p, q) => {
        fc.pre(p[0] !== q[0] && p[1] !== q[1]);
        const layerId = "layer-0";
        expect(gesture("line", p, q)).toEqual(call(createLine({ a: p, b: q, layerId })));
        expect(gesture("rect", p, q)).toEqual(call(createRectangle({ a: p, b: q, layerId })));
        const r = Math.hypot(q[0] - p[0], q[1] - p[1]);
        expect(gesture("circle", p, q)).toEqual(call(createCircle({ c: p, r, layerId })));
      }),
    );
  });

  it("move: base and destination are from and to, so the base vertex lands exactly", () => {
    fc.assert(
      fc.property(pt, pt, pt, (a, b, to) => {
        fc.pre(a[0] !== b[0] && (b[0] !== to[0] || b[1] !== to[1]));
        const { engine } = freshEngine();
        engine.execute(createLine({ a, b }));
        const id = Object.keys(engine.doc.entities)[0] as string;
        const c = { ...ctx, doc: engine.doc, selection: [id] };
        const based = tools.move.reduce(tools.move.initial(), click(b), c).state;
        const commands = tools.move.reduce(based, click(to), c).commands;
        expect(commands?.map((x: Command) => [x.name, x.args])).toEqual(
          call(moveEntities({ ids: [id], from: b, to })),
        );
        engine.execute(commands?.[0] as Command);
        expect((engine.doc.entities[id] as { b: Vec2 }).b).toEqual(to);
      }),
    );
  });
});

describe("select: click or box is decided by where the pointer is released", () => {
  it("down p, up q gives the same selection as down p, move q, up q", () => {
    fc.assert(
      fc.property(arbActions, arbPoint, arbPoint, fc.boolean(), (actions, p, q, shift) => {
        const { engine } = freshEngine();
        for (const a of actions) runAction(engine, a);
        const index = new SpatialIndex();
        index.rebuild(engine.doc);
        const doc = engine.doc;
        const c: ToolContext = {
          doc,
          selection: [],
          registry: defaultRegistry,
          tolerance: 2,
          layerId: "layer-0",
          pick: (x) => index.pick(doc, x, 2),
          boxSelect: (box, mode) => index.boxSelect(doc, box, mode),
        };
        const at = (type: "down" | "move" | "up", x: Vec2): ToolInput => ({
          type,
          point: x,
          raw: x,
          shift,
        });
        const t = tools.select;
        const run = (inputs: ToolInput[]) => {
          let state = t.initial();
          let select: unknown;
          for (const i of inputs) {
            const r = t.reduce(state, i, c);
            state = r.state;
            select = r.select ?? select;
          }
          return select;
        };
        expect(run([at("down", p), at("up", q)])).toEqual(
          run([at("down", p), at("move", q), at("up", q)]),
        );
      }),
      { numRuns: 200 },
    );
  });
});
