import { colorName, entityColorName, type GENERAL, lineweightName, VARIES } from "@cadweb/commands";
import {
  type Color,
  colorToHex,
  currentLayerId,
  type Drawing,
  type Entity,
  type EntityRegistry,
  type Layer,
  type LayerColor,
  type PropertyField,
} from "@cadweb/doc-model";
import {
  type Command,
  createLayer,
  deleteLayer,
  setCurrentLayer,
  updateEntities,
  updateLayer,
} from "@cadweb/engine";

/*
 * The palettes' models (Step 22): plain functions from the drawing to rows, and from a click to an
 * engine command. React only prints rows and passes the command to `editor.apply`, so everything
 * a palette can do is tested here without a browser, and nothing in a palette edits the drawing.
 */

// ---------- Layer palette ----------

export type LayerRow = {
  readonly id: string;
  readonly name: string;
  readonly current: boolean;
  readonly visible: boolean;
  readonly frozen: boolean;
  readonly locked: boolean;
  readonly plot: boolean;
  readonly color: LayerColor;
  /** `#rrggbb` for the swatch (ACI 7 shows as white; the canvas draws it in ink). */
  readonly swatch: string;
  readonly colorLabel: string;
  readonly linetype: string;
  readonly lineweight: string;
  readonly description: string;
  /** Entities on it: a layer in use cannot be deleted. */
  readonly count: number;
};

export const layerRows = (doc: Drawing): LayerRow[] => {
  const counts = new Map<string, number>();
  for (const e of doc.entities.values()) counts.set(e.layerId, (counts.get(e.layerId) ?? 0) + 1);
  const cur = currentLayerId(doc);
  return doc.layerOrder.map((id) => {
    const l = doc.layers[id] as Layer;
    return {
      id,
      name: l.name,
      current: id === cur,
      visible: l.visible,
      frozen: l.frozen,
      locked: l.locked,
      plot: l.plot,
      color: l.color,
      swatch: colorToHex(l.color),
      colorLabel: colorName(l.color),
      linetype: doc.linetypes[l.linetype.toUpperCase()]?.name ?? l.linetype,
      lineweight: lineweightName(l.lineweight),
      description: l.description ?? "",
      count: counts.get(id) ?? 0,
    };
  });
};

export type LayerEdit =
  | { readonly kind: "current" }
  | { readonly kind: "delete" }
  | { readonly kind: "set"; readonly set: Parameters<typeof updateLayer>[0]["set"] };

/** The engine command for one click in the Layer palette. */
export const layerCommand = (id: string, edit: LayerEdit): Command =>
  edit.kind === "current"
    ? setCurrentLayer({ id })
    : edit.kind === "delete"
      ? deleteLayer({ id })
      : updateLayer({ id, set: edit.set });

/** New layer: `Layer1`, `Layer2`... (the first name not taken, ignoring case). */
export const newLayerCommand = (doc: Drawing): Command => {
  const taken = new Set(Object.values(doc.layers).map((l) => l.name.toLowerCase()));
  let n = 1;
  while (taken.has(`layer${n}`)) n++;
  return createLayer({ name: `Layer${n}` });
};

// ---------- Properties palette ----------

/** A value shown in the palette: the shared one, or VARIES (`*VARIES*`). */
export type Shown<T> = T | typeof VARIES;

export type PropertiesModel = {
  readonly count: number;
  /** `Line`, `Circle`, `All (3)` like the reference's object-type list. */
  readonly title: string;
  readonly general: {
    readonly layerId: Shown<string>;
    readonly color: Shown<Color | undefined>;
    readonly linetype: Shown<string | undefined>;
    readonly ltscale: Shown<number>;
    readonly lineweight: Shown<number | undefined>;
  };
  /** Geometry of entities that are all the same type (fields shared by key), else empty. */
  readonly geometry: readonly (Omit<PropertyField, "value"> & { value: Shown<number | boolean> })[];
};

const same = <T>(values: readonly T[]): Shown<T> => {
  const first = JSON.stringify(values[0]);
  return values.every((v) => JSON.stringify(v) === first) ? (values[0] as T) : VARIES;
};
const capital = (s: string) => s[0]?.toUpperCase() + s.slice(1);

export const propertiesModel = (
  doc: Drawing,
  registry: EntityRegistry,
  ids: readonly string[],
): PropertiesModel | null => {
  const es = ids.map((id) => doc.entities.get(id)).filter((e): e is Entity => !!e);
  if (es.length === 0) return null;
  const types = new Set(es.map((e) => e.type));
  const oneType = types.size === 1;
  let geometry: PropertiesModel["geometry"] = [];
  if (oneType) {
    const per = es.map((e) => registry.properties(e));
    geometry = (per[0] ?? []).map((f) => ({
      ...f,
      value: same(per.map((fs) => fs.find((g) => g.key === f.key)?.value)) as Shown<
        number | boolean
      >,
    }));
  }
  return {
    count: es.length,
    title: oneType
      ? `${capital([...types][0] as string)}${es.length > 1 ? ` (${es.length})` : ""}`
      : `All (${es.length})`,
    general: {
      layerId: same(es.map((e) => e.layerId)),
      color: same(es.map((e) => e.color)),
      linetype: same(es.map((e) => e.linetype)),
      ltscale: same(es.map((e) => e.ltscale ?? 1)),
      lineweight: same(es.map((e) => e.lineweight)),
    },
    geometry,
  };
};

/** How the palette prints a general value. */
export const showGeneral = (doc: Drawing, key: (typeof GENERAL)[number], v: unknown): string => {
  if (v === VARIES) return "*VARIES*";
  switch (key) {
    case "layerId":
      return doc.layers[v as string]?.name ?? "";
    case "color":
      return entityColorName(v as Color | undefined);
    case "linetype":
      return (v as string | undefined) ?? "ByLayer";
    case "ltscale":
      return String(v);
    case "lineweight":
      return v === undefined ? "ByLayer" : lineweightName(v as number);
  }
};

/**
 * One general property for every selected entity (null = back to ByLayer), as one command. Entities
 * on locked layers are left out by the caller's selection (they cannot be picked).
 */
export const generalCommand = (
  ids: readonly string[],
  key: (typeof GENERAL)[number],
  value: unknown,
): Command => updateEntities({ changes: ids.map((id) => ({ id, set: { [key]: value } })) });

/**
 * One geometry field (Radius, Start X...) for every selected entity: the registry says what that
 * means for each kind. Null when some entity refuses the value (a negative radius).
 */
export const geometryCommand = (
  doc: Drawing,
  registry: EntityRegistry,
  ids: readonly string[],
  key: string,
  value: number | boolean,
): Command | null => {
  const changes: { id: string; set: Record<string, unknown> }[] = [];
  for (const id of ids) {
    const e = doc.entities.get(id);
    const set = e && registry.setProperty(e, key, value);
    if (!set) return null;
    changes.push({ id, set });
  }
  return changes.length ? updateEntities({ changes }) : null;
};
