import { defaultRegistry } from "@cadweb/doc-model";
import { arbActions, freshEngine, runAction } from "@cadweb/engine/testkit";
import type { Vec2 } from "@cadweb/geometry";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { SpatialIndex } from "../spatial/spatial-index";
import { selectTool } from "./index";
import type { ToolContext, ToolInput } from "./types";

// The drawing commands' contract lives in @cadweb/commands (commands.prop.test.ts) since Step 17.

const coord = fc.oneof(
  { weight: 8, arbitrary: fc.integer({ min: -200, max: 200 }).map((n) => n / 4) },
  { weight: 1, arbitrary: fc.constantFrom(4.2e9 + 0.125, -1e308, 1e308, 1e-300, 0) },
);
const arbPoint = fc.tuple(coord, coord);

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
        const t = selectTool;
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
