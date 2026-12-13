import {
  CADWEB_LIN,
  currentLayerId,
  type Drawing,
  type Layer,
  type LayerColor,
  LINEWEIGHTS,
  layerByName,
  parseLin,
  rgbFromHex,
} from "@cadweb/doc-model";
import {
  assignLayer,
  createLayer,
  loadLinetype,
  setCurrentLayer,
  setVar,
  updateLayer,
} from "@cadweb/engine";
import { editableIds } from "../editable";
import { kw } from "../prompt";
import type { CommandDef, Reply, ScriptContext, Step } from "../runtime";
import { ask, commit, say, shell } from "../script";

// ---------- shared parsing: what students type ----------

const ACI_NAMES = ["red", "yellow", "green", "cyan", "blue", "magenta", "white"];

/** `1`..`255`, a colour name (red ... white) or `#rrggbb`. Null if none of those. */
export const parseLayerColor = (text: string): LayerColor | null => {
  const t = text.trim().toLowerCase();
  const named = ACI_NAMES.indexOf(t);
  if (named >= 0) return { kind: "aci", index: named + 1 };
  if (/^\d{1,3}$/.test(t)) {
    const n = Number(t);
    return n >= 1 && n <= 255 ? { kind: "aci", index: n } : null;
  }
  return /^#[0-9a-f]{6}$/.test(t) ? rgbFromHex(t) : null;
};

/** `1 (red)`, `30`, `#ff8000`: how the reference prints a colour. */
export const colorName = (c: LayerColor): string =>
  c.kind === "aci"
    ? `${c.index}${c.index <= 7 ? ` (${ACI_NAMES[c.index - 1]})` : ""}`
    : `#${[c.r, c.g, c.b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;

/** `0.25` or `0.25mm` → 25 (DXF hundredths of a mm); `Default` → -3. Null unless a DXF value. */
export const parseLineweight = (text: string): number | null => {
  const t = text.trim().toLowerCase().replace(/mm$/, "");
  if (t === "default" || t === "d") return -3;
  const n = Math.round(Number(t) * 100);
  return t !== "" && (LINEWEIGHTS as readonly number[]).includes(n) && n >= 0 ? n : null;
};
export const lineweightName = (lw: number): string =>
  lw === -3
    ? "Default"
    : lw === -2
      ? "ByBlock"
      : lw === -1
        ? "ByLayer"
        : `${(lw / 100).toFixed(2)}mm`;

/** A name list: commas, with `*` and `?` wildcards, any case (`A-*,0`). The names it matches, in order. */
export const matchNames = (names: readonly string[], list: string): string[] => {
  const patterns = list
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean)
    .map(
      (p) =>
        new RegExp(
          `^${p
            .replace(/[.+^${}()|[\]\\]/g, "\\$&")
            .replace(/\*/g, ".*")
            .replace(/\?/g, ".")}$`,
          "i",
        ),
    );
  return names.filter((n) => patterns.some((re) => re.test(n)));
};
export const matchLayers = (doc: Drawing, list: string): Layer[] => {
  const layers = doc.layerOrder.map((id) => doc.layers[id] as Layer);
  const hit = new Set(
    matchNames(
      layers.map((l) => l.name),
      list,
    ),
  );
  return layers.filter((l) => hit.has(l.name));
};

/** Bundled linetypes (cadweb.lin), parsed once. */
export const BUNDLED_LINETYPES = parseLin(CADWEB_LIN);

const currentName = (ctx: ScriptContext) =>
  ctx.doc().layers[currentLayerId(ctx.doc())]?.name ?? "0";

/** A text prompt whose Enter answer is `def`. */
function* text(prompt: string, def?: string): Generator<Step, string, Reply> {
  const a = yield* ask({ kind: "text", prompt, ...(def !== undefined && { default: def }) });
  return a.kind === "text" ? a.text.trim() : "";
}

/** Apply `set` to each layer, one commit each (the whole command is still one U). */
function* setLayers(
  layers: readonly Layer[],
  set: Parameters<typeof updateLayer>[0]["set"],
): Generator<Step, number, Reply> {
  let n = 0;
  for (const l of layers) if (yield* commit(updateLayer({ id: l.id, set }))) n++;
  return n;
}

/** Ask for a name list (Enter = the current layer); say so when nothing matches. */
function* layersFrom(ctx: ScriptContext, prompt: string): Generator<Step, Layer[], Reply> {
  const list = yield* text(prompt, currentName(ctx));
  const found = matchLayers(ctx.doc(), list);
  if (found.length === 0) yield* say(`No matching layer names found.`);
  return found;
}

// ---------- -LAYER ----------

const LAYER_OPTIONS = [
  "?",
  "Make",
  "Set",
  "New",
  "Rename",
  "ON",
  "OFF",
  "Color",
  "Ltype",
  "LWeight",
  "Plot",
  "Freeze",
  "Thaw",
  "LOck",
  "Unlock",
  "Description",
].map(kw);

const state = (l: Layer) =>
  `${l.visible ? "On " : "Off"} ${l.frozen ? "Frozen" : "Thawed"} ${l.locked ? "Locked  " : "Unlocked"}`;

function* listLayers(ctx: ScriptContext): Generator<Step, void, Reply> {
  const list = yield* text("Enter layer name(s) to list", "*");
  const doc = ctx.doc();
  yield* say("Layer name           State                   Color        Linetype     Lineweight");
  for (const l of matchLayers(doc, list || "*"))
    yield* say(
      `${`"${l.name}"`.padEnd(20)} ${state(l).padEnd(23)} ${colorName(l.color).padEnd(12)} ${(doc.linetypes[l.linetype.toUpperCase()]?.name ?? l.linetype).padEnd(12)} ${lineweightName(l.lineweight)}${l.plot ? "" : "  No plot"}`,
    );
  yield* say(`Current layer:  "${currentName(ctx)}"`);
}

/** Make `name` current, creating it if needed (`Make`) or refusing if missing (`Set`). */
function* makeCurrent(
  ctx: ScriptContext,
  name: string,
  create: boolean,
): Generator<Step, void, Reply> {
  let layer = layerByName(ctx.doc(), name);
  if (!layer && create) {
    if (!(yield* commit(createLayer({ name })))) return;
    layer = layerByName(ctx.doc(), name);
  }
  if (!layer) return yield* say(`Cannot find layer "${name}".`);
  if (layer.frozen) return yield* say(`Cannot set current layer to a frozen layer.`);
  yield* commit(setCurrentLayer({ id: layer.id }));
}

/** -LAYER: every layer setting from the command line (scripts and the agent use this one). */
export const LAYER_CLI: CommandDef = {
  name: "-LAYER",
  aliases: ["-LA"],
  summary:
    "Manage layers from the command line: make, set, rename, on/off, freeze, lock, colour...",
  *script(ctx) {
    yield* say(`Current layer:  "${currentName(ctx)}"`);
    for (;;) {
      const a = yield* ask({
        kind: "keyword",
        prompt: "Enter an option",
        keywords: LAYER_OPTIONS,
        allowNone: true,
      });
      if (a.kind !== "keyword") return;
      const doc = ctx.doc();
      switch (a.name) {
        case "?":
          yield* listLayers(ctx);
          break;
        case "Make": {
          const name = yield* text(
            "Enter name for new layer (becomes the current layer)",
            currentName(ctx),
          );
          yield* makeCurrent(ctx, name, true);
          break;
        }
        case "Set": {
          const name = yield* text("Enter layer name to make current");
          if (name) yield* makeCurrent(ctx, name, false);
          break;
        }
        case "New": {
          const names = (yield* text("Enter name list for new layer(s)"))
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
          for (const name of names)
            if (layerByName(ctx.doc(), name)) yield* say(`Layer "${name}" already exists.`);
            else yield* commit(createLayer({ name }));
          break;
        }
        case "Rename": {
          const old = yield* text("Enter old layer name");
          const layer = layerByName(doc, old);
          if (!layer) {
            yield* say(`Cannot find layer "${old}".`);
            break;
          }
          const name = yield* text("Enter new layer name");
          if (!name) break;
          const clash = layerByName(ctx.doc(), name);
          if (clash && clash.id !== layer.id) yield* say(`Layer "${name}" already exists.`);
          else yield* commit(updateLayer({ id: layer.id, set: { name } }));
          break;
        }
        case "ON":
          yield* setLayers(yield* layersFrom(ctx, "Enter name list of layer(s) to turn On"), {
            visible: true,
          });
          break;
        case "OFF": {
          const layers = yield* layersFrom(ctx, "Enter name list of layer(s) to turn Off");
          const cur = currentLayerId(ctx.doc());
          const keep: Layer[] = [];
          for (const l of layers) {
            if (l.id === cur) {
              const r = yield* ask({
                kind: "keyword",
                prompt: "Really want layer current layer off?",
                keywords: [kw("Yes"), kw("No")],
                default: "No",
              });
              if (r.kind !== "keyword" || r.name !== "Yes") continue;
            }
            keep.push(l);
          }
          yield* setLayers(keep, { visible: false });
          break;
        }
        case "Color": {
          const c = parseLayerColor(yield* text("Enter color name or number (1-255) or #rrggbb"));
          if (!c) {
            yield* say("Invalid color.");
            break;
          }
          const layers = yield* layersFrom(
            ctx,
            `Enter name list of layer(s) for color ${colorName(c)}`,
          );
          yield* setLayers(layers, { color: c });
          break;
        }
        case "Ltype": {
          const name = yield* text("Enter a loaded linetype name", "CONTINUOUS");
          const lt = ctx.doc().linetypes[name.toUpperCase()];
          if (!lt) {
            yield* say(`Linetype ${name} not found.  Use LINETYPE to load it.`);
            break;
          }
          const layers = yield* layersFrom(
            ctx,
            `Enter name list of layer(s) for linetype "${lt.name}"`,
          );
          yield* setLayers(layers, { linetype: lt.name });
          break;
        }
        case "LWeight": {
          const lw = parseLineweight(yield* text("Enter lineweight (0.0mm-2.11mm)"));
          if (lw === null) {
            yield* say("Invalid lineweight.");
            break;
          }
          const layers = yield* layersFrom(
            ctx,
            `Enter name list of layers(s) for lineweight ${lineweightName(lw)}`,
          );
          yield* setLayers(layers, { lineweight: lw });
          break;
        }
        case "Plot": {
          const p = yield* ask({
            kind: "keyword",
            prompt: "Enter a plotting preference",
            keywords: [kw("Plot"), kw("No")],
            default: "Plot",
          });
          const layers = yield* layersFrom(ctx, "Enter layer name(s) for this plot preference");
          yield* setLayers(layers, { plot: p.kind === "keyword" && p.name === "Plot" });
          break;
        }
        case "Freeze": {
          const layers = yield* layersFrom(ctx, "Enter name list of layer(s) to freeze");
          const cur = currentLayerId(ctx.doc());
          for (const l of layers.filter((x) => x.id === cur))
            yield* say(`Cannot freeze layer "${l.name}".  It is the CURRENT layer.`);
          yield* setLayers(
            layers.filter((x) => x.id !== cur),
            { frozen: true },
          );
          break;
        }
        case "Thaw":
          yield* setLayers(yield* layersFrom(ctx, "Enter name list of layer(s) to thaw"), {
            frozen: false,
          });
          break;
        case "LOck":
          yield* setLayers(yield* layersFrom(ctx, "Enter name list of layer(s) to lock"), {
            locked: true,
          });
          break;
        case "Unlock":
          yield* setLayers(yield* layersFrom(ctx, "Enter name list of layer(s) to unlock"), {
            locked: false,
          });
          break;
        case "Description": {
          const description = yield* text("Enter layer description");
          const layers = yield* layersFrom(ctx, "Enter name list of layer(s) to apply description");
          yield* setLayers(layers, { description });
          break;
        }
      }
    }
  },
};

/** LAYER: the Layer palette; without an app, points to -LAYER. */
export const LAYER: CommandDef = {
  name: "LAYER",
  aliases: ["LA", "LAYERPALETTE"],
  summary: "Open the Layer palette (layer properties manager).",
  ribbon: { panel: "Layers", label: "Layer Properties" },
  *script() {
    if (!(yield* shell({ do: "palette", name: "layers", open: true })))
      yield* say("The Layer palette needs the app. Use -LAYER at the command line.");
  },
};

// ---------- layer tools (the Layers panel) ----------

/** The distinct layers of some objects, in layer order. */
const layersOf = (doc: Drawing, ids: readonly string[]): Layer[] => {
  const set = new Set(ids.map((id) => doc.entities.get(id)?.layerId));
  return doc.layerOrder.filter((id) => set.has(id)).map((id) => doc.layers[id] as Layer);
};

function* pickObjects(prompt: string, single = false): Generator<Step, readonly string[], Reply> {
  const a = yield* ask({ kind: "selection", prompt, ...(single && { single }) });
  return a.kind === "selection" ? a.ids : [];
}

const ISO_VAR = "$LAYISO";

export const LAYOFF: CommandDef = {
  name: "LAYOFF",
  aliases: [],
  summary: "Turn off the layers of the selected objects.",
  ribbon: { panel: "Layers", label: "Off" },
  *script(ctx) {
    const layers = layersOf(
      ctx.doc(),
      yield* pickObjects("Select objects on the layer(s) to be turned off"),
    );
    const cur = currentLayerId(ctx.doc());
    for (const l of layers) {
      if (l.id === cur) {
        const r = yield* ask({
          kind: "keyword",
          prompt: `Layer "${l.name}" is the current layer, do you want to turn it off?`,
          keywords: [kw("Yes"), kw("No")],
          default: "No",
        });
        if (r.kind !== "keyword" || r.name !== "Yes") continue;
      }
      if (yield* commit(updateLayer({ id: l.id, set: { visible: false } })))
        yield* say(`Layer "${l.name}" has been turned off.`);
    }
  },
};

export const LAYON: CommandDef = {
  name: "LAYON",
  aliases: [],
  summary: "Turn on every layer.",
  ribbon: { panel: "Layers", label: "Turn All On" },
  *script(ctx) {
    const doc = ctx.doc();
    yield* setLayers(
      doc.layerOrder.map((id) => doc.layers[id] as Layer).filter((l) => !l.visible),
      { visible: true },
    );
    yield* say("All layers have been turned on.");
  },
};

export const LAYFRZ: CommandDef = {
  name: "LAYFRZ",
  aliases: [],
  summary: "Freeze the layers of the selected objects (not the current layer).",
  ribbon: { panel: "Layers", label: "Freeze" },
  *script(ctx) {
    const layers = layersOf(
      ctx.doc(),
      yield* pickObjects("Select objects on the layer(s) to be frozen"),
    );
    const cur = currentLayerId(ctx.doc());
    for (const l of layers)
      if (l.id === cur) yield* say(`Cannot freeze layer "${l.name}".  It is the CURRENT layer.`);
      else if (yield* commit(updateLayer({ id: l.id, set: { frozen: true } })))
        yield* say(`Layer "${l.name}" has been frozen.`);
  },
};

export const LAYTHW: CommandDef = {
  name: "LAYTHW",
  aliases: [],
  summary: "Thaw every layer.",
  ribbon: { panel: "Layers", label: "Thaw All" },
  *script(ctx) {
    const doc = ctx.doc();
    yield* setLayers(
      doc.layerOrder.map((id) => doc.layers[id] as Layer).filter((l) => l.frozen),
      { frozen: false },
    );
    yield* say("All layers have been thawed.");
  },
};

/**
 * LAYISO: keep only the selected objects' layers on. What it turned off is remembered in the
 * drawing (`$LAYISO`), so LAYUNISO restores exactly those, after a save and reopen too.
 * shortcut: the reference's default "lock and fade" setting is not offered; we turn off.
 */
export const LAYISO: CommandDef = {
  name: "LAYISO",
  aliases: [],
  summary: "Isolate the layers of the selected objects: every other layer is turned off.",
  ribbon: { panel: "Layers", label: "Isolate" },
  *script(ctx) {
    const keep = layersOf(
      ctx.doc(),
      yield* pickObjects("Select objects on the layer(s) to be isolated"),
    );
    if (keep.length === 0) return;
    const doc = ctx.doc();
    const ids = new Set(keep.map((l) => l.id));
    const off = doc.layerOrder.filter((id) => !ids.has(id) && doc.layers[id]?.visible);
    if (!ids.has(currentLayerId(doc)))
      yield* commit(setCurrentLayer({ id: (keep[0] as Layer).id }));
    for (const id of off) yield* commit(updateLayer({ id, set: { visible: false } }));
    yield* commit(setVar({ name: ISO_VAR, value: off.join(",") }));
    yield* say(
      keep.length === 1
        ? `Layer "${(keep[0] as Layer).name}" has been isolated.`
        : `${keep.length} layers have been isolated.`,
    );
  },
};

export const LAYUNISO: CommandDef = {
  name: "LAYUNISO",
  aliases: [],
  summary: "Turn back on the layers that LAYISO turned off.",
  ribbon: { panel: "Layers", label: "Unisolate" },
  *script(ctx) {
    const saved = ctx.doc().vars[ISO_VAR];
    if (typeof saved !== "string" || saved === "")
      return yield* say("No layers were isolated by LAYISO.");
    for (const id of saved.split(","))
      if (ctx.doc().layers[id]) yield* commit(updateLayer({ id, set: { visible: true } }));
    yield* commit(setVar({ name: ISO_VAR, value: "" }));
    yield* say("Layers isolated by LAYISO have been restored.");
  },
};

export const LAYCUR: CommandDef = {
  name: "LAYCUR",
  aliases: [],
  summary: "Move the selected objects to the current layer.",
  ribbon: { panel: "Layers", label: "Change to Current" },
  *script(ctx) {
    const picked = yield* pickObjects("Select objects to be changed to the current layer");
    const ids = editableIds(picked, ctx.doc());
    if (picked.length > ids.length)
      yield* say(`${picked.length - ids.length} were on a locked layer.`);
    if (ids.length === 0) return;
    if (yield* commit(assignLayer({ ids, layerId: currentLayerId(ctx.doc()) })))
      yield* say(
        `${ids.length} object(s) changed to layer "${currentName(ctx)}" (the current layer).`,
      );
  },
};

export const LAYMCUR: CommandDef = {
  name: "LAYMCUR",
  aliases: [],
  summary: "Make the layer of a selected object current.",
  ribbon: { panel: "Layers", label: "Make Current" },
  *script(ctx) {
    const [id] = yield* pickObjects("Select object whose layer will become current", true);
    const layer =
      id !== undefined ? ctx.doc().layers[ctx.doc().entities.get(id)?.layerId ?? ""] : undefined;
    if (!layer) return;
    if (yield* commit(setCurrentLayer({ id: layer.id })))
      yield* say(`${layer.name} is now the current layer.`);
  },
};

// ---------- LINETYPE ----------

export const LINETYPE: CommandDef = {
  name: "LINETYPE",
  aliases: ["LT", "LTYPE", "-LINETYPE", "-LT"],
  summary: "List the loaded linetypes or load more from cadweb.lin (DASHED, HIDDEN, CENTER...).",
  *script(ctx) {
    for (;;) {
      const a = yield* ask({
        kind: "keyword",
        prompt: "Enter an option",
        keywords: [kw("?"), kw("Load")],
        allowNone: true,
      });
      if (a.kind !== "keyword") return;
      if (a.name === "?") {
        yield* say("Linetype           Description");
        for (const l of Object.values(ctx.doc().linetypes))
          yield* say(`${l.name.padEnd(18)} ${l.description}`);
        continue;
      }
      const list = yield* text("Enter linetype(s) to load", "*");
      const wanted = matchNames(
        BUNDLED_LINETYPES.map((l) => l.name),
        list,
      );
      if (wanted.length === 0) yield* say(`Linetype ${list} not found in cadweb.lin.`);
      for (const name of wanted)
        if (ctx.doc().linetypes[name.toUpperCase()])
          yield* say(`Linetype ${name} is already loaded.`);
        else if (yield* commit(loadLinetype({ name }))) yield* say(`Linetype ${name} loaded.`);
    }
  },
};

export const LAYER_COMMANDS: readonly CommandDef[] = [
  LAYER,
  LAYER_CLI,
  LAYOFF,
  LAYON,
  LAYFRZ,
  LAYTHW,
  LAYISO,
  LAYUNISO,
  LAYCUR,
  LAYMCUR,
  LINETYPE,
];
