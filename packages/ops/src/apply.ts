import {
  DEFAULT_LAYER_ID,
  type Drawing,
  type Entity,
  EntitySchema,
  type Layer,
  LayerSchema,
} from "@cadweb/doc-model";
import { castDraft, produce } from "immer";
import { invalidFromIssues, OpError } from "./error";
import type { Op } from "./op";

export type ApplyResult = { doc: Drawing; inverse: Op };

const PROTECTED_ENTITY_FIELDS = new Set(["id", "type"]);
const PROTECTED_LAYER_FIELDS = new Set(["id"]);

/**
 * Overwrite fields of `prev` with `set` (null = remove). Returns the candidate object and the
 * `before` values that undo it (null = "this field did not exist").
 */
const patchFields = (
  prev: object,
  set: Record<string, unknown>,
  protectedFields: ReadonlySet<string>,
  details: { entityId?: string; layerId?: string },
) => {
  const candidate: Record<string, unknown> = { ...prev };
  const before: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(set)) {
    if (protectedFields.has(key))
      throw new OpError("INVALID", `cannot patch "${key}"`, { ...details, path: [key] });
    before[key] = key in prev ? (prev as Record<string, unknown>)[key] : null;
    if (value === null) delete candidate[key];
    else candidate[key] = value;
  }
  return { candidate, before };
};

/** DXF layer names are unique ignoring case. */
const assertUniqueLayerName = (doc: Drawing, name: string, exceptId?: string) => {
  const clash = Object.values(doc.layers).find(
    (l) => l.id !== exceptId && l.name.toLowerCase() === name.toLowerCase(),
  );
  if (clash)
    throw new OpError("ALREADY_EXISTS", `layer name "${name}" is used by ${clash.id}`, {
      layerId: clash.id,
      path: ["name"],
    });
};

const requireLayerFor = (doc: Drawing, entity: Entity) => {
  if (!doc.layers[entity.layerId])
    throw new OpError("INVALID", `unknown layer ${entity.layerId}`, {
      entityId: entity.id,
      layerId: entity.layerId,
      path: ["layerId"],
    });
};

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
        throw invalidFromIssues(parsed.error.issues, { entityId: String(op.entity?.id) });
      const entity = parsed.data;
      if (doc.entities[entity.id])
        throw new OpError("ALREADY_EXISTS", `entity ${entity.id}`, { entityId: entity.id });
      requireLayerFor(doc, entity);
      const next = produce(doc, (d) => {
        d.entities[entity.id] = castDraft(entity);
      });
      return { doc: next, inverse: { t: "entity.delete", id: entity.id } };
    }

    case "entity.delete": {
      const prev = doc.entities[op.id];
      if (!prev) throw new OpError("NOT_FOUND", `entity ${op.id}`, { entityId: op.id });
      const next = produce(doc, (d) => {
        delete d.entities[op.id];
      });
      // To undo a delete we must re-create the entity exactly as it was.
      return { doc: next, inverse: { t: "entity.create", entity: prev } };
    }

    case "entity.patch": {
      const prev = doc.entities[op.id];
      if (!prev) throw new OpError("NOT_FOUND", `entity ${op.id}`, { entityId: op.id });
      const { candidate, before } = patchFields(prev, op.set, PROTECTED_ENTITY_FIELDS, {
        entityId: op.id,
      });
      // The patched entity must still be a valid entity (this also rejects unknown fields).
      const parsed = EntitySchema.safeParse(candidate);
      if (!parsed.success) throw invalidFromIssues(parsed.error.issues, { entityId: op.id });
      const entity: Entity = parsed.data;
      requireLayerFor(doc, entity);
      const next = produce(doc, (d) => {
        d.entities[op.id] = castDraft(entity);
      });
      return { doc: next, inverse: { t: "entity.patch", id: op.id, set: before } };
    }

    case "layer.create": {
      const parsed = LayerSchema.safeParse(op.layer);
      if (!parsed.success)
        throw invalidFromIssues(parsed.error.issues, { layerId: String(op.layer?.id) });
      const layer = parsed.data;
      if (doc.layers[layer.id])
        throw new OpError("ALREADY_EXISTS", `layer ${layer.id}`, { layerId: layer.id });
      assertUniqueLayerName(doc, layer.name);
      const index = op.index ?? doc.layerOrder.length;
      if (index > doc.layerOrder.length)
        throw new OpError("INVALID", `layer index ${index} is out of range`, {
          layerId: layer.id,
          path: ["index"],
        });
      const next = produce(doc, (d) => {
        d.layers[layer.id] = layer;
        d.layerOrder.splice(index, 0, layer.id);
      });
      return { doc: next, inverse: { t: "layer.delete", id: layer.id } };
    }

    case "layer.delete": {
      const prev = doc.layers[op.id];
      if (!prev) throw new OpError("NOT_FOUND", `layer ${op.id}`, { layerId: op.id });
      if (op.id === DEFAULT_LAYER_ID)
        throw new OpError("INVALID", "the default layer cannot be deleted", { layerId: op.id });
      const user = Object.values(doc.entities).find((e) => e.layerId === op.id);
      if (user)
        throw new OpError("IN_USE", `layer ${op.id} still holds entities`, {
          layerId: op.id,
          entityId: user.id,
        });
      const index = doc.layerOrder.indexOf(op.id);
      const next = produce(doc, (d) => {
        delete d.layers[op.id];
        d.layerOrder.splice(index, 1);
      });
      return { doc: next, inverse: { t: "layer.create", layer: prev, index } };
    }

    case "layer.patch": {
      const prev = doc.layers[op.id];
      if (!prev) throw new OpError("NOT_FOUND", `layer ${op.id}`, { layerId: op.id });
      const { candidate, before } = patchFields(prev, op.set, PROTECTED_LAYER_FIELDS, {
        layerId: op.id,
      });
      const parsed = LayerSchema.safeParse(candidate);
      if (!parsed.success) throw invalidFromIssues(parsed.error.issues, { layerId: op.id });
      const layer: Layer = parsed.data;
      if (layer.name !== prev.name) assertUniqueLayerName(doc, layer.name, op.id);
      const next = produce(doc, (d) => {
        d.layers[op.id] = layer;
      });
      return { doc: next, inverse: { t: "layer.patch", id: op.id, set: before } };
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
