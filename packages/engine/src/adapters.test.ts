import { describe, expect, it } from "vitest";
import { sequentialIds, uuidV7Ids } from "./adapters";
import type { IdGenerator } from "./ports";

describe.each<[string, () => IdGenerator]>([
  ["uuidV7Ids", uuidV7Ids],
  ["sequentialIds", sequentialIds],
])("IdGenerator contract: %s", (_, make) => {
  it("every id is new and sorts after the previous one (draw order relies on it)", () => {
    const g = make();
    const ids = Array.from({ length: 20000 }, () => g.next());
    for (let i = 1; i < ids.length; i++)
      expect((ids[i - 1] as string) < (ids[i] as string)).toBe(true);
  });
});
