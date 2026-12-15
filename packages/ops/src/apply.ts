import {
  DEFAULT_LAYER_ID,
  type Drawing,
  type Entity,
  EntitySchema,
  type Layer,
  LayerSchema,
  LinetypeSchema,
  VarValueSchema,
} from "@cadweb/doc-model";
import { produce } from "immer";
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
  const lt = entity.linetype?.toUpperCase();
  if (lt && lt !== "BYBLOCK" && !doc.linetypes[lt])
    throw new OpError("NOT_FOUND", `linetype ${entity.linetype} is not loaded`, {
      entityId: entity.id,
      path: ["linetype"],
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
      if (doc.entities.has(entity.id))
        throw new OpError("ALREADY_EXISTS", `entity ${entity.id}`, { entityId: entity.id });
      requireLayerFor(doc, entity);
      // Entities change through the store (O(changed), ADR 0019); only small tables use Immer.
      const next = { ...doc, entities: doc.entities.with(entity) };
      return { doc: next, inverse: { t: "entity.delete", id: entity.id } };
    }

    case "entity.delete": {
      const prev = doc.entities.get(op.id);
      if (!prev) throw new OpError("NOT_FOUND", `entity ${op.id}`, { entityId: op.id });
      const next = { ...doc, entities: doc.entities.without(op.id) };
      // To undo a delete we must re-create the entity exactly as it was.
      return { doc: next, inverse: { t: "entity.create", entity: prev } };
    }

    case "entity.patch": {
      const prev = doc.entities.get(op.id);
      if (!prev) throw new OpError("NOT_FOUND", `entity ${op.id}`, { entityId: op.id });
      const { candidate, before } = patchFields(prev, op.set, PROTECTED_ENTITY_FIELDS, {
        entityId: op.id,
      });
      // The patched entity must still be a valid entity (this also rejects unknown fields).
      const parsed = EntitySchema.safeParse(candidate);
      if (!parsed.success) throw invalidFromIssues(parsed.error.issues, { entityId: op.id });
      const entity: Entity = parsed.data;
      requireLayerFor(doc, entity);
      const next = { ...doc, entities: doc.entities.with(entity) };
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
      requireLinetype(doc, layer.linetype, { layerId: layer.id });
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
      const user = doc.entities.values().find((e) => e.layerId === op.id);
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
      requireLinetype(doc, layer.linetype, { layerId: op.id });
      const next = produce(doc, (d) => {
        d.layers[op.id] = layer;
      });
      return { doc: next, inverse: { t: "layer.patch", id: op.id, set: before } };
    }

    case "linetype.load": {
      const parsed = LinetypeSchema.safeParse(op.linetype);
      if (!parsed.success) throw invalidFromIssues(parsed.error.issues);
      const key = parsed.data.name.toUpperCase();
      if (doc.linetypes[key])
        throw new OpError("ALREADY_EXISTS", `linetype ${parsed.data.name}`, { path: ["name"] });
      const next = produce(doc, (d) => {
        d.linetypes[key] = parsed.data;
      });
      return { doc: next, inverse: { t: "linetype.unload", name: parsed.data.name } };
    }

    case "linetype.unload": {
      const key = op.name.toUpperCase();
      const prev = doc.linetypes[key];
      if (!prev) throw new OpError("NOT_FOUND", `linetype ${op.name}`, { path: ["name"] });
      if (key === "CONTINUOUS" || key === "BYLAYER" || key === "BYBLOCK")
        throw new OpError("INVALID", `linetype ${prev.name} cannot be unloaded`, {
          path: ["name"],
        });
      const uses = (lt: string | undefined) => lt?.toUpperCase() === key;
      const layer = Object.values(doc.layers).find((l) => uses(l.linetype));
      const entity = layer ? undefined : doc.entities.values().find((e) => uses(e.linetype));
      if (layer || entity)
        throw new OpError("IN_USE", `linetype ${prev.name} is in use`, {
          ...(layer && { layerId: layer.id }),
          ...(entity && { entityId: entity.id }),
        });
      const next = produce(doc, (d) => {
        delete d.linetypes[key];
      });
      return { doc: next, inverse: { t: "linetype.load", linetype: prev } };
    }

    case "var.set": {
      const name = op.name.toUpperCase();
      const parsed = VarValueSchema.nullable().safeParse(op.value);
      if (!parsed.success) throw invalidFromIssues(parsed.error.issues);
      const value = parsed.data;
      const prev = doc.vars[name] ?? null;
      const next = produce(doc, (d) => {
        if (value === null) delete d.vars[name];
        else d.vars[name] = value;
      });
      return { doc: next, inverse: { t: "var.set", name, value: prev } };
    }
  }
};

/** A layer's linetype must be loaded (DXF: every LTYPE reference resolves in the table). */
const requireLinetype = (doc: Drawing, name: string, details: { layerId: string }) => {
  if (!doc.linetypes[name.toUpperCase()])
    throw new OpError("NOT_FOUND", `linetype ${name} is not loaded`, {
      ...details,
      path: ["linetype"],
    });
};

export type ApplyManyResult = { doc: Drawing; inverse: Op[] };

/**
 * Apply a list of ops atomically (a "transaction"): either all succeed, or it throws and the
 * original drawing is untouched. The returned `inverse` list is already in reverse order,
 * so applying it with applyOps undoes the whole batch.
 */
export const applyOps = (doc: Drawing, ops: readonly Op[]): ApplyManyResult => {
  // One transient store for the whole batch (each bucket copied once); `doc` is never changed,
  // and a throw part way leaves only the transient to the garbage collector.
  let current = ops.length > 1 ? { ...doc, entities: doc.entities.transient() } : doc;
  const inverses: Op[] = [];
  for (const op of ops) {
    const { doc: next, inverse } = applyOp(current, op);
    current = next;
    inverses.push(inverse);
  }
  const entities = current.entities.persistent();
  return { doc: { ...current, entities }, inverse: inverses.reverse() };
};
