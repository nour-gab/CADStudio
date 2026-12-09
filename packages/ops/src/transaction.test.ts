import { DEFAULT_LAYER_ID } from "@cadweb/doc-model";
import { describe, expect, it } from "vitest";
import { TransactionRecordSchema } from "./transaction";

const valid = {
  logVersion: 1,
  txId: "t1",
  seq: 0,
  schemaVersion: 1,
  hashBefore: "00000000000001",
  hashAfter: "00000000000002",
  drawingId: "d1",
  sessionId: "s1",
  command: "line.create",
  args: { a: [0, 0], b: [1, 1] },
  actor: { type: "human", id: "me" },
  source: "canvas",
  clientTs: "2026-01-01T00:00:00.000Z",
  ops: [
    {
      opId: "o1",
      op: {
        t: "entity.create",
        entity: { id: "e1", type: "line", layerId: DEFAULT_LAYER_ID, a: [0, 0], b: [1, 1] },
      },
      inverse: { t: "entity.delete", id: "e1" },
    },
  ],
};

describe("TransactionRecordSchema", () => {
  it("accepts a well-formed record", () => {
    expect(TransactionRecordSchema.safeParse(valid).success).toBe(true);
  });

  it("rejects a record with no ops", () => {
    expect(TransactionRecordSchema.safeParse({ ...valid, ops: [] }).success).toBe(false);
  });

  it("rejects unknown top-level fields", () => {
    expect(TransactionRecordSchema.safeParse({ ...valid, surprise: true }).success).toBe(false);
  });

  it("rejects an unknown source or actor type", () => {
    expect(TransactionRecordSchema.safeParse({ ...valid, source: "telepathy" }).success).toBe(
      false,
    );
    expect(
      TransactionRecordSchema.safeParse({ ...valid, actor: { type: "robot", id: "x" } }).success,
    ).toBe(false);
  });

  it("rejects a missing hash, a negative seq, or an unknown log version", () => {
    const { hashAfter: _drop, ...noHash } = valid;
    expect(TransactionRecordSchema.safeParse(noHash).success).toBe(false);
    expect(TransactionRecordSchema.safeParse({ ...valid, seq: -1 }).success).toBe(false);
    expect(TransactionRecordSchema.safeParse({ ...valid, logVersion: 2 }).success).toBe(false);
  });

  it("accepts the optional undo, episode and agent metadata fields", () => {
    const rec = {
      ...valid,
      undoes: "t0",
      episodeId: "ep-1",
      taskId: "mech/flange",
      meta: { harness: "v1" },
    };
    expect(TransactionRecordSchema.safeParse(rec).success).toBe(true);
  });

  it("rejects an invalid op inside the record", () => {
    const bad = { ...valid, ops: [{ ...valid.ops[0], op: { t: "entity.explode", id: "e1" } }] };
    expect(TransactionRecordSchema.safeParse(bad).success).toBe(false);
  });
});
