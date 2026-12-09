import { createDrawing, type Drawing, EntitySchema } from "@cadweb/doc-model";
import { applyOp, applyOps, type Op } from "@cadweb/ops";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { arbIntent, type Intent, intentToOp } from "./arbitraries";

const arbIntents = fc.array(arbIntent, { maxLength: 40 });

/** Turn a list of intents into the list of ops that are valid when applied in order. */
const buildOps = (start: Drawing, intents: Intent[]): Op[] => {
  let doc = start;
  const ops: Op[] = [];
  for (const intent of intents) {
    const op = intentToOp(doc, intent);
    if (!op) continue;
    doc = applyOp(doc, op).doc;
    ops.push(op);
  }
  return ops;
};

describe("ops invariants (property tests)", () => {
  it("INVARIANT 1: applying an op then its inverse restores the previous drawing, at every step", () => {
    fc.assert(
      fc.property(arbIntents, (intents) => {
        let doc = createDrawing("d");
        for (const intent of intents) {
          const op = intentToOp(doc, intent);
          if (!op) continue;
          const { doc: next, inverse } = applyOp(doc, op);
          expect(applyOp(next, inverse).doc).toEqual(doc);
          doc = next;
        }
      }),
      { numRuns: 300 },
    );
  });

  it("INVARIANT 2: undoing a whole batch of ops returns to the starting drawing", () => {
    fc.assert(
      fc.property(arbIntents, (intents) => {
        const start = createDrawing("d");
        const { doc, inverse } = applyOps(start, buildOps(start, intents));
        expect(applyOps(doc, inverse).doc).toEqual(start);
      }),
      { numRuns: 300 },
    );
  });

  it("INVARIANT 3: applyOp never mutates the drawing it was given", () => {
    fc.assert(
      fc.property(arbIntents, (intents) => {
        let doc = createDrawing("d");
        for (const intent of intents) {
          const op = intentToOp(doc, intent);
          if (!op) continue;
          const before = JSON.stringify(doc);
          const next = applyOp(doc, op).doc;
          expect(JSON.stringify(doc)).toBe(before); // the OLD drawing is byte-for-byte unchanged
          doc = next;
        }
      }),
    );
  });

  it("INVARIANT 4: every entity in the resulting drawing is schema-valid", () => {
    fc.assert(
      fc.property(arbIntents, (intents) => {
        const start = createDrawing("d");
        const { doc } = applyOps(start, buildOps(start, intents));
        for (const e of Object.values(doc.entities)) {
          expect(EntitySchema.safeParse(e).success).toBe(true);
        }
      }),
    );
  });

  it("INVARIANT 5: determinism, the same ops from the same start give the same drawing", () => {
    fc.assert(
      fc.property(arbIntents, (intents) => {
        const start = createDrawing("d");
        const ops = buildOps(start, intents);
        expect(applyOps(start, ops).doc).toEqual(applyOps(start, ops).doc);
      }),
    );
  });
});
