import { createDrawing } from "@cadweb/doc-model";
import { OpError, type TransactionRecord } from "@cadweb/ops";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fixedClock, sequentialIds } from "./adapters";
import { readCadweb, writeCadweb } from "./cadweb-file";
import { createLine } from "./commands";
import { Engine } from "./engine";
import { type DrawingStore, memoryDrawingStore, openFromStore, PersistentLog } from "./persist";
import type { EngineSnapshot } from "./snapshot";
import { arbActions, createTestEngine, runAction } from "./testkit";

const ports = () => ({ ids: sequentialIds(), clock: fixedClock() });
/** What a store hands back: plain data, no shared objects. */
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v));

describe("snapshot + replay", () => {
  it("1,000 random sessions: resuming a snapshot with the later records gives the live engine (drawing, hash, seq, undo and redo)", () => {
    fc.assert(
      fc.property(arbActions, fc.nat(), (actions, cut) => {
        const records: TransactionRecord[] = [];
        const engine = createTestEngine({ sink: { append: (r) => records.push(r) } });
        const k = actions.length ? cut % (actions.length + 1) : 0;
        for (const a of actions.slice(0, k)) runAction(engine, a);
        const snap = plain(engine.snapshot());
        const from = records.length;
        for (const a of actions.slice(k)) runAction(engine, a);
        const resumed = Engine.resume(snap, plain(records.slice(from)), ports());
        expect(resumed.hash).toBe(engine.hash);
        expect(plain(resumed.snapshot())).toEqual(plain(engine.snapshot()));
      }),
      { numRuns: 1000 },
    );
  });

  it("refuses a snapshot whose drawing does not match its hash", () => {
    const engine = createTestEngine();
    engine.execute(createLine({ a: [0, 0], b: [1, 0] }));
    const snap = plain(engine.snapshot());
    const [id] = Object.keys(snap.drawing.entities) as [string];
    (snap.drawing.entities[id] as unknown as { b: number[] }).b = [2, 0];
    expect(() => Engine.resume(snap, [], ports())).toThrow(/does not match its hash/);
  });
});

/** A store whose writes stop being durable after `k` of them (the tab died): later ones fail. */
const dying = (inner: DrawingStore, k: number) => {
  let writes = 0;
  const durable: Array<{ kind: "record"; seq: number } | { kind: "snapshot"; seq: number }> = [];
  const gate = async <T>(f: () => Promise<T>, what: (typeof durable)[number]): Promise<T> => {
    if (writes++ >= k) throw new Error("the tab is gone");
    const v = await f();
    durable.push(what);
    return v;
  };
  const store: DrawingStore = {
    ...inner,
    append: (id, r) => gate(() => inner.append(id, r), { kind: "record", seq: r.seq }),
    putSnapshot: (id, s) => gate(() => inner.putSnapshot(id, s), { kind: "snapshot", seq: s.seq }),
  };
  return { store, durable };
};

describe("crash at any point", () => {
  it("reopening gives exactly the state after the last durable write", async () => {
    await fc.assert(
      fc.asyncProperty(
        arbActions,
        fc.array(fc.nat(), { maxLength: 4 }),
        fc.nat({ max: 80 }),
        async (actions, checkpoints, k) => {
          const inner = memoryDrawingStore();
          const { store, durable } = dying(inner, k + 1); // +1: the first snapshot always lands
          const log = new PersistentLog(store, "d");
          const engine = new Engine({ ...ports(), drawing: createDrawing("d"), sink: log });
          // The state after each seq, as the live engine had it.
          const after = new Map<number, EngineSnapshot>([[-1, plain(engine.snapshot())]]);
          engine.subscribe(({ record }) => after.set(record.seq, plain(engine.snapshot())));
          log.checkpoint(engine.snapshot());
          actions.forEach((a, i) => {
            runAction(engine, a);
            if (checkpoints.includes(i)) log.checkpoint(engine.snapshot());
          });
          await log.idle();

          const last = durable.at(-1);
          const expected = !last
            ? null
            : after.get(last.kind === "record" ? last.seq : last.seq - 1);
          const { engine: reopened, dropped } = await openFromStore(inner, "d", ports());
          expect(dropped).toBe(0);
          expect(plain(reopened.snapshot())).toEqual(expected);
          if (log.state.pending > 0) expect(log.state.error).toBe("the tab is gone");
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe("PersistentLog", () => {
  it("a failed write keeps its place: nothing later is written before it, and retry() finishes the queue", async () => {
    const inner = memoryDrawingStore();
    let failNext = false;
    const store: DrawingStore = {
      ...inner,
      append: async (id, r) => {
        if (failNext) {
          failNext = false;
          throw new Error("quota");
        }
        return inner.append(id, r);
      },
    };
    const log = new PersistentLog(store, "d");
    const engine = new Engine({ ...ports(), drawing: createDrawing("d"), sink: log });
    log.checkpoint(engine.snapshot());
    await log.idle();
    failNext = true;
    engine.execute(createLine({ a: [0, 0], b: [1, 0] }));
    engine.execute(createLine({ a: [0, 1], b: [1, 1] }));
    await log.idle();
    expect(log.state).toMatchObject({ pending: 2, error: "quota" });
    expect(inner.records.get("d") ?? []).toHaveLength(0);
    log.retry();
    await log.idle();
    expect(log.state).toMatchObject({ pending: 0, error: null });
    expect((await openFromStore(inner, "d", ports())).engine.hash).toBe(engine.hash);
  });

  it("a stored record that fails verification is dropped with everything after it", async () => {
    const store = memoryDrawingStore();
    const log = new PersistentLog(store, "d");
    const engine = new Engine({ ...ports(), drawing: createDrawing("d"), sink: log });
    log.checkpoint(engine.snapshot());
    for (let i = 0; i < 3; i++) engine.execute(createLine({ a: [0, i], b: [1, i] }));
    await log.idle();
    const second = store.records.get("d")?.[1] as TransactionRecord;
    (second as { hashAfter: string }).hashAfter = "bad";
    const { engine: reopened, dropped } = await openFromStore(store, "d", ports());
    expect(dropped).toBe(2);
    expect(reopened.doc.entities.size).toBe(1);
    expect(store.records.get("d")).toHaveLength(1);
  });
});

describe(".cadweb files", () => {
  it("round trip: the drawing and its undo history come back", () => {
    const engine = createTestEngine();
    engine.execute(createLine({ a: [0, 0], b: [1, 0] }));
    engine.execute(createLine({ a: [0, 1], b: [1, 1] }));
    engine.undo();
    const { name, snapshot } = readCadweb(writeCadweb(engine, "bracket"));
    const back = Engine.resume(snapshot, [], ports());
    expect(name).toBe("bracket");
    expect(plain(back.snapshot())).toEqual(plain(engine.snapshot()));
    expect(back.canRedo).toBe(true);
  });

  it("refuses other files with an error a student can read", () => {
    const text = writeCadweb(createTestEngine(), "x");
    const newer = text.replace('"version":1', '"version":2');
    expect(() => readCadweb(newer)).toThrow(/saved by a newer cadweb .*update the app/);
    expect(() => readCadweb("hello")).toThrow(/not a cadweb file/);
    expect(() => readCadweb('{"format":"dxf"}')).toThrow(/not a cadweb file/);
    expect(() => readCadweb(text.replace('"hash":', '"hash_":'))).toThrow(OpError);
  });
});
