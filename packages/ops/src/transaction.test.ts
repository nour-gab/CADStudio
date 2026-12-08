import { DEFAULT_LAYER_ID } from "@cadweb/doc-model";
import { describe, expect, it } from "vitest";
import { TransactionRecordSchema } from "./transaction";

const valid = {
  txId: "t1",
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

  it("rejects an invalid op inside the record", () => {
    const bad = { ...valid, ops: [{ ...valid.ops[0], op: { t: "entity.explode", id: "e1" } }] };
    expect(TransactionRecordSchema.safeParse(bad).success).toBe(false);
  });
});
