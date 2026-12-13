import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runScript } from "@cadweb/commands";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { session } from "./runner";

/**
 * The parity harness (Step 17, ADR 0016): each `parity/<session>/session.scr` runs headlessly and
 * its transcript must equal `transcript.txt`, line for line. `provisional` transcripts were written
 * from our knowledge of the reference; a recorded one replaces each when it arrives. Regenerate
 * (then review the diff!) with PARITY_WRITE=1.
 */
const ROOT = join(import.meta.dirname, "../../../parity");
const MetaSchema = z.strictObject({ provisional: z.boolean(), notes: z.string().optional() });

const sessions = readdirSync(ROOT, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();

describe("parity: transcripts", () => {
  it("there are sessions to compare", () => {
    expect(sessions.length).toBeGreaterThan(0);
  });

  for (const name of sessions) {
    it(name, () => {
      const dir = join(ROOT, name);
      MetaSchema.parse(JSON.parse(readFileSync(join(dir, "meta.json"), "utf8")));
      const { runtime } = session();
      runScript(runtime, readFileSync(join(dir, "session.scr"), "utf8"));
      const actual = `${runtime.history.map((l) => l.trimEnd()).join("\n")}\n`;
      const file = join(dir, "transcript.txt");
      if (process.env.PARITY_WRITE === "1" || !existsSync(file)) writeFileSync(file, actual);
      expect(actual).toBe(readFileSync(file, "utf8"));
    });
  }
});
