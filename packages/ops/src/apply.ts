import { type Drawing, type Entity, EntitySchema } from "@cadweb/doc-model";
import { castDraft, produce } from "immer";
import { OpError } from "./error";
import type { Op } from "./op";

export type ApplyResult = { doc: Drawing; inverse: Op };

const PROTECTED_FIELDS = new Set(["id", "type"]);

/**
 * Apply ONE op to a drawing. Pure: never mutates `doc`, returns a new drawing plus the
 * inverse op that undoes exactly this change. Throws OpError (and changes nothing) if the op is invalid.
 */
export const applyOp = (doc: Drawing, op: Op): ApplyResult => {
  switch (op.t) {
    case "entity.create": {
      // Ops can be built directly in code (not only parsed from JSON), so re-validate here.
      const parsed = EntitySchema.safeParse(op.entity);
      if (!parsed.success)
        throw new OpError("INVALID", parsed.error.issues[0]?.message ?? "bad entity");
      const entity = parsed.data;
      if (doc.entities[entity.id]) throw new OpError("ALREADY_EXISTS", `entity ${entity.id}`);
      if (!doc.layers[entity.layerId])
        throw new OpError("INVALID", `unknown layer ${entity.layerId}`);
      const next = produce(doc, (d) => {
        d.entities[entity.id] = castDraft(entity);
      });
      return { doc: next, inverse: { t: "entity.delete", id: entity.id } };
    }

    case "entity.delete": {
      const prev = doc.entities[op.id];
      if (!prev) throw new OpError("NOT_FOUND", `entity ${op.id}`);
      const next = produce(doc, (d) => {
        delete d.entities[op.id];
      });
      // To undo a delete we must re-create the entity exactly as it was.
      return { doc: next, inverse: { t: "entity.create", entity: prev } };
    }

    case "entity.patch": {
      const prev = doc.entities[op.id];
      if (!prev) throw new OpError("NOT_FOUND", `entity ${op.id}`);

      const candidate: Record<string, unknown> = { ...prev };
      const before: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(op.set)) {
        if (PROTECTED_FIELDS.has(key)) throw new OpError("INVALID", `cannot patch "${key}"`);
        // Remember the old value; `null` in an inverse means "this field did not exist".
        before[key] = key in prev ? (prev as Record<string, unknown>)[key] : null;
        if (value === null) delete candidate[key];
        else candidate[key] = value;
      }

      // The patched entity must still be a valid entity (this also rejects unknown fields).
      const parsed = EntitySchema.safeParse(candidate);
      if (!parsed.success)
        throw new OpError("INVALID", parsed.error.issues[0]?.message ?? "bad patch");
      const entity: Entity = parsed.data;
      if (!doc.layers[entity.layerId])
        throw new OpError("INVALID", `unknown layer ${entity.layerId}`);

      const next = produce(doc, (d) => {
        d.entities[op.id] = castDraft(entity);
      });
      return { doc: next, inverse: { t: "entity.patch", id: op.id, set: before } };
    }
  }
};

export type ApplyManyResult = { doc: Drawing; inverse: Op[] };

/**
 * Apply a list of ops atomically (a "transaction"): either all succeed, or it throws and the
 * original drawing is untouched. The returned `inverse` list is already in reverse order,
 * so applying it with applyOps undoes the whole batch.
 */
export const applyOps = (doc: Drawing, ops: readonly Op[]): ApplyManyResult => {
  let current = doc;
  const inverses: Op[] = [];
  for (const op of ops) {
    const { doc: next, inverse } = applyOp(current, op);
    current = next;
    inverses.push(inverse);
  }
  return { doc: current, inverse: inverses.reverse() };
};
