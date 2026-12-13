import { canonicalJson } from "@cadweb/doc-model";
import { OpError } from "@cadweb/ops";
import { z } from "zod";
import type { Engine } from "./engine";
import { type EngineSnapshot, EngineSnapshotSchema } from "./snapshot";

/** Bump on any change to the file's shape, and keep a reader for the old one. */
export const CADWEB_VERSION = 1;

/**
 * A `.cadweb` file (Step 20): canonical JSON of one engine snapshot, so the drawing AND its undo
 * history travel together. Drawing schema upgrades happen inside (`schemaVersion`); this version
 * is only about the envelope.
 */
export const CadwebFileSchema = z.strictObject({
  format: z.literal("cadweb"),
  version: z.literal(CADWEB_VERSION),
  name: z.string().min(1),
  snapshot: EngineSnapshotSchema,
});
export type CadwebFile = z.infer<typeof CadwebFileSchema>;

export const writeCadweb = (engine: Engine, name: string): string =>
  canonicalJson({ format: "cadweb", version: CADWEB_VERSION, name, snapshot: engine.snapshot() });

/** Parse a `.cadweb` file. Throws an OpError a student can read when it is not one we can open. */
export const readCadweb = (text: string): { name: string; snapshot: EngineSnapshot } => {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new OpError("INVALID", "not a cadweb file (it is not JSON)");
  }
  const head = json as { format?: unknown; version?: unknown };
  if (head?.format !== "cadweb") throw new OpError("INVALID", "not a cadweb file");
  if (typeof head.version === "number" && head.version > CADWEB_VERSION)
    throw new OpError(
      "INVALID",
      `this file was saved by a newer cadweb (file version ${head.version}, this app reads up to ${CADWEB_VERSION}): update the app to open it`,
      { path: ["version"] },
    );
  const parsed = CadwebFileSchema.safeParse(json);
  if (!parsed.success)
    throw new OpError(
      "INVALID",
      `damaged cadweb file: ${parsed.error.issues[0]?.message ?? "invalid"}`,
      {
        path: (parsed.error.issues[0]?.path ?? []).map((p) =>
          typeof p === "symbol" ? String(p) : p,
        ),
      },
    );
  return { name: parsed.data.name, snapshot: parsed.data.snapshot };
};
