import { hashDrawing } from "@cadweb/doc-model";
import { TransactionRecordSchema } from "@cadweb/ops";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fixedClock, sequentialIds } from "./adapters";
import { parseCommand } from "./commands";
import { Engine } from "./engine";
import { replay } from "./replay";
import { arbActions, freshSession, runAction } from "./testkit";

describe("engine invariants (property tests over random sessions)", () => {
  it("INVARIANT 1: undoing everything returns to the empty drawing", () => {
    fc.assert(
      fc.property(arbActions, (actions) => {
        const { engine, initial } = freshSession();
        for (const a of actions) runAction(engine, a);
        while (engine.canUndo) engine.undo();
        expect(hashDrawing(engine.doc)).toBe(hashDrawing(initial));
      }),
    );
  });

  it("INVARIANT 2: undo-all then redo-all returns to the same state as redo-all alone", () => {
    fc.assert(
      fc.property(arbActions, (actions) => {
        const { engine } = freshSession();
        for (const a of actions) runAction(engine, a);
        while (engine.canRedo) engine.redo();
        const tip = hashDrawing(engine.doc);
        while (engine.canUndo) engine.undo();
        while (engine.canRedo) engine.redo();
        expect(hashDrawing(engine.doc)).toBe(tip);
      }),
    );
  });

  it("INVARIANT 3: replaying the log always reproduces the live drawing (event sourcing works)", () => {
    fc.assert(
      fc.property(arbActions, (actions) => {
        const { engine, sink, initial } = freshSession();
        for (const a of actions) runAction(engine, a);
        expect(hashDrawing(replay(initial, sink.records))).toBe(hashDrawing(engine.doc));
      }),
    );
  });

  it("INVARIANT 4: determinism, the same session always produces the identical log", () => {
    fc.assert(
      fc.property(arbActions, (actions) => {
        const a = freshSession();
        const b = freshSession();
        for (const x of actions) {
          runAction(a.engine, x);
          runAction(b.engine, x);
        }
        expect(a.sink.records).toEqual(b.sink.records);
      }),
    );
  });

  it("INVARIANT 5: every logged record is valid under the TransactionRecord schema", () => {
    fc.assert(
      fc.property(arbActions, (actions) => {
        const { engine, sink } = freshSession();
        for (const a of actions) runAction(engine, a);
        for (const r of sink.records)
          expect(TransactionRecordSchema.safeParse(r).success).toBe(true);
      }),
    );
  });

  it("INVARIANT 6: every logged command parses back from plain JSON (the agent's tool-call path)", () => {
    fc.assert(
      fc.property(arbActions, (actions) => {
        const { engine, sink } = freshSession();
        for (const a of actions) runAction(engine, a);
        for (const r of sink.records) {
          if (r.source === "undo" || r.source === "redo") continue;
          const json = JSON.parse(JSON.stringify({ command: r.command, args: r.args }));
          if (r.command.startsWith("test.")) continue; // test-only commands are not registered
          expect(parseCommand(json.command, json.args).args).toEqual(r.args);
        }
      }),
    );
  });

  it("INVARIANT 7: the incremental hash always equals a full recompute, and records chain", () => {
    fc.assert(
      fc.property(arbActions, (actions) => {
        const { engine, sink } = freshSession();
        for (const a of actions) {
          runAction(engine, a);
          expect(engine.hash).toBe(hashDrawing(engine.doc));
        }
        sink.records.forEach((r, i) => {
          expect(r.seq).toBe(i);
          if (i > 0) expect(r.hashBefore).toBe(sink.records[i - 1]?.hashAfter);
        });
      }),
    );
  });

  it("INVARIANT 8: an engine restored from the log behaves like the live one", () => {
    const arbMoves = fc.array(fc.constantFrom("undo" as const, "redo" as const), { maxLength: 20 });
    fc.assert(
      fc.property(arbActions, arbMoves, (actions, moves) => {
        const { engine, sink, initial } = freshSession();
        for (const a of actions) runAction(engine, a);
        const restored = Engine.restore(initial, sink.records, {
          ids: sequentialIds("r"),
          clock: fixedClock(),
        });
        expect(restored.hash).toBe(engine.hash);
        for (const m of moves) {
          expect([restored.canUndo, restored.canRedo]).toEqual([engine.canUndo, engine.canRedo]);
          engine[m]();
          restored[m]();
          expect(restored.hash).toBe(engine.hash);
        }
      }),
    );
  });
});
