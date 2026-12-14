import { BUNDLED_LINETYPES, type GENERAL, lineweightName, VARIES } from "@cadweb/commands";
import {
  aciToHex,
  type Color,
  colorToHex,
  type Drawing,
  type EntityRegistry,
  LINEWEIGHTS,
} from "@cadweb/doc-model";
import { type Command, loadLinetype } from "@cadweb/engine";
import { memo, type ReactNode, useRef, useState } from "react";
import {
  generalCommand,
  geometryCommand,
  type LayerEdit,
  layerCommand,
  layerRows,
  newLayerCommand,
  propertiesModel,
  showGeneral,
} from "./palette-model";

/** Runs a palette's command through the engine (editor.apply), named for U. */
export type Apply = (command: Command, name: "LAYER" | "PROPERTIES") => boolean;

/** Counts renders into `data-render-count`: the e2e test checks a mouse move costs none. */
const useRenderCount = () => {
  const n = useRef(0);
  n.current++;
  return n.current;
};

const DEG = 180 / Math.PI;

// ---------- colour picker ----------

/**
 * The reference's colour choices: ByLayer and ByBlock (entities only), the 255 index colours
 * (1-9 standard, 10-249 in hue columns, 250-255 greys), and a true colour.
 */
export function ColorPicker(props: {
  value: Color | undefined;
  allowBy: boolean;
  onPick: (c: Color | null) => void;
  label: string;
}) {
  const { value, allowBy, onPick, label } = props;
  const hex = value && value.kind !== "byblock" ? colorToHex(value) : "#888888";
  const cell = (i: number) => (
    <button
      key={i}
      type="button"
      className={value?.kind === "aci" && value.index === i ? "aci on" : "aci"}
      style={{ background: aciToHex(i) }}
      title={`Index color ${i}`}
      aria-label={`Index color ${i}`}
      onClick={(e) => {
        e.currentTarget.closest("details")?.removeAttribute("open");
        onPick({ kind: "aci", index: i });
      }}
    />
  );
  const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, k) => a + k);
  return (
    <details className="color-picker">
      <summary aria-label={label} title={label}>
        <span className="swatch" style={{ background: hex }} />
        {value === undefined ? "ByLayer" : value.kind === "byblock" ? "ByBlock" : ""}
      </summary>
      <div className="menu color-menu" role="menu">
        {allowBy && (
          <div className="by">
            <button type="button" onClick={() => onPick(null)}>
              ByLayer
            </button>
            <button type="button" onClick={() => onPick({ kind: "byblock" })}>
              ByBlock
            </button>
          </div>
        )}
        <div className="aci-row">{range(1, 9).map(cell)}</div>
        <div className="aci-grid">{range(10, 249).map(cell)}</div>
        <div className="aci-row">{range(250, 255).map(cell)}</div>
        <label className="true-color">
          True color
          <input
            type="color"
            value={hex}
            onChange={(e) => {
              const v = e.target.value;
              onPick({
                kind: "rgb",
                r: Number.parseInt(v.slice(1, 3), 16),
                g: Number.parseInt(v.slice(3, 5), 16),
                b: Number.parseInt(v.slice(5, 7), 16),
              });
            }}
          />
        </label>
      </div>
    </details>
  );
}

/** Lineweight choices: ByLayer/ByBlock for entities, Default, then the DXF values. */
const LineweightSelect = (props: {
  value: number | undefined | typeof VARIES;
  allowBy: boolean;
  onPick: (v: number | null) => void;
  label: string;
}) => (
  <select
    aria-label={props.label}
    value={props.value === VARIES ? "varies" : String(props.value ?? "bylayer")}
    onChange={(e) => props.onPick(e.target.value === "bylayer" ? null : Number(e.target.value))}
  >
    {props.value === VARIES && <option value="varies">*VARIES*</option>}
    {props.allowBy && <option value="bylayer">ByLayer</option>}
    {props.allowBy && <option value="-2">ByBlock</option>}
    <option value="-3">Default</option>
    {LINEWEIGHTS.filter((w) => w >= 0).map((w) => (
      <option key={w} value={w}>
        {lineweightName(w)}
      </option>
    ))}
  </select>
);

/**
 * Linetype choices: the loaded ones, then the bundled ones not loaded yet ("load" on choice),
 * so a student never needs the LINETYPE command just to draw a hidden line.
 */
const LinetypeSelect = (props: {
  doc: Drawing;
  value: string | undefined | typeof VARIES;
  allowBy: boolean;
  label: string;
  apply: Apply;
  name: "LAYER" | "PROPERTIES";
  onPick: (name: string | null) => void;
}) => {
  const { doc, value } = props;
  const loaded = Object.values(doc.linetypes).map((l) => l.name);
  const more = BUNDLED_LINETYPES.filter((l) => !doc.linetypes[l.name.toUpperCase()]);
  const current = value === VARIES ? "*varies" : value === undefined ? "*bylayer" : value;
  return (
    <select
      aria-label={props.label}
      value={doc.linetypes[current.toUpperCase()]?.name ?? current}
      onChange={(e) => {
        const v = e.target.value;
        if (v === "*bylayer") return props.onPick(null);
        if (!doc.linetypes[v.toUpperCase()] && !props.apply(loadLinetype({ name: v }), props.name))
          return;
        props.onPick(v);
      }}
    >
      {value === VARIES && <option value="*varies">*VARIES*</option>}
      {props.allowBy && <option value="*bylayer">ByLayer</option>}
      {props.allowBy && <option value="BYBLOCK">ByBlock</option>}
      {loaded.map((n) => (
        <option key={n} value={n}>
          {n}
        </option>
      ))}
      {more.length > 0 && (
        <optgroup label="Load from cadweb.lin">
          {more.map((l) => (
            <option key={l.name} value={l.name}>
              {l.name}
            </option>
          ))}
        </optgroup>
      )}
    </select>
  );
};

/** A text field that commits on Enter or blur, and goes back to the value on Escape. */
const Field = (props: {
  value: string;
  label: string;
  onCommit: (text: string) => void;
  readOnly?: boolean;
}) => {
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    if (text !== null && text !== props.value) props.onCommit(text);
    setText(null);
  };
  return (
    <input
      aria-label={props.label}
      value={text ?? props.value}
      readOnly={props.readOnly}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation(); // typing here is not the command line
        if (e.key === "Enter") commit();
        if (e.key === "Escape") setText(null);
      }}
    />
  );
};

// ---------- the palette frame ----------

export function Palette(props: {
  title: string;
  testId: string;
  renders: number;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <section
      className="palette"
      aria-label={props.title}
      data-testid={props.testId}
      data-render-count={props.renders}
    >
      <header>
        <h2>{props.title}</h2>
        <button
          type="button"
          className="close-palette"
          onClick={props.onClose}
          aria-label={`Close ${props.title}`}
        >
          ×
        </button>
      </header>
      <div className="palette-body">{props.children}</div>
    </section>
  );
}

// ---------- Layer palette ----------

/** The Layer palette (LAYER): one row per layer, every setting a click away. */
export const LayerPalette = memo(function LayerPalette(props: {
  doc: Drawing;
  apply: Apply;
  onClose: () => void;
}) {
  const { doc, apply } = props;
  const renders = useRenderCount();
  const [picked, setPicked] = useState<string | null>(null);
  const edit = (id: string, e: LayerEdit) => apply(layerCommand(id, e), "LAYER");
  const set = (id: string, s: Extract<LayerEdit, { kind: "set" }>["set"]) =>
    edit(id, { kind: "set", set: s });
  const rows = layerRows(doc);
  const toggle = (
    id: string,
    label: string,
    on: boolean,
    key: "visible" | "frozen" | "locked" | "plot",
    text: [string, string],
  ) => (
    <button
      type="button"
      className={on ? "flag on" : "flag"}
      aria-pressed={on}
      aria-label={`${label}: ${key}`}
      title={on ? text[0] : text[1]}
      onClick={() => set(id, { [key]: !on })}
    >
      {on ? text[0][0] : "·"}
    </button>
  );
  return (
    <Palette title="Layers" testId="layer-palette" renders={renders} onClose={props.onClose}>
      <div className="palette-tools">
        <button type="button" onClick={() => apply(newLayerCommand(doc), "LAYER")}>
          New layer
        </button>
        <button
          type="button"
          disabled={!picked}
          onClick={() => picked && edit(picked, { kind: "current" })}
        >
          Set current
        </button>
        <button
          type="button"
          disabled={!picked}
          onClick={() => picked && edit(picked, { kind: "delete" }) && setPicked(null)}
        >
          Delete
        </button>
      </div>
      <table className="layers">
        <thead>
          <tr>
            <th title="Current">✓</th>
            <th>Name</th>
            <th title="On">On</th>
            <th title="Frozen">Fr</th>
            <th title="Locked">Lk</th>
            <th>Color</th>
            <th>Linetype</th>
            <th>Lineweight</th>
            <th title="Plot">Pl</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.id}
              className={r.id === picked ? "picked" : ""}
              onClick={() => setPicked(r.id)}
              onDoubleClick={() => edit(r.id, { kind: "current" })}
            >
              <td>{r.current ? "✓" : ""}</td>
              <td>
                <Field
                  value={r.name}
                  label={`Name of layer ${r.name}`}
                  onCommit={(name) => name.trim() && set(r.id, { name: name.trim() })}
                />
              </td>
              <td>{toggle(r.id, r.name, r.visible, "visible", ["On", "Off"])}</td>
              <td>{toggle(r.id, r.name, r.frozen, "frozen", ["Frozen", "Thawed"])}</td>
              <td>{toggle(r.id, r.name, r.locked, "locked", ["Locked", "Unlocked"])}</td>
              <td>
                <ColorPicker
                  value={r.color}
                  allowBy={false}
                  label={`Colour of layer ${r.name}: ${r.colorLabel}`}
                  onPick={(c) => c && c.kind !== "byblock" && set(r.id, { color: c })}
                />
              </td>
              <td>
                <LinetypeSelect
                  doc={doc}
                  value={r.linetype}
                  allowBy={false}
                  label={`Linetype of layer ${r.name}`}
                  apply={apply}
                  name="LAYER"
                  onPick={(n) => n && set(r.id, { linetype: n })}
                />
              </td>
              <td>
                <LineweightSelect
                  value={doc.layers[r.id]?.lineweight}
                  allowBy={false}
                  label={`Lineweight of layer ${r.name}`}
                  onPick={(w) => w !== null && set(r.id, { lineweight: w })}
                />
              </td>
              <td>{toggle(r.id, r.name, r.plot, "plot", ["Plot", "No plot"])}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Palette>
  );
});

// ---------- Properties palette ----------

/** The Properties palette (PROPERTIES, Ctrl+1): general properties, then geometry. */
export const PropertiesPalette = memo(function PropertiesPalette(props: {
  doc: Drawing;
  registry: EntityRegistry;
  selection: readonly string[];
  apply: Apply;
  onClose: () => void;
  /** Quick Properties: general properties only, no frame chrome beyond the title. */
  quick?: boolean;
}) {
  const { doc, registry, selection, apply } = props;
  const renders = useRenderCount();
  const m = propertiesModel(doc, registry, selection);
  const general = (key: (typeof GENERAL)[number], value: unknown) =>
    apply(generalCommand(selection, key, value), "PROPERTIES");
  const title = props.quick ? "Quick Properties" : "Properties";
  const testId = props.quick ? "quick-properties" : "properties-palette";
  if (!m)
    return (
      <Palette title={title} testId={testId} renders={renders} onClose={props.onClose}>
        <p className="empty">No selection</p>
      </Palette>
    );
  const g = m.general;
  return (
    <Palette title={title} testId={testId} renders={renders} onClose={props.onClose}>
      <p className="object-type">{m.title}</p>
      <dl className="props">
        <dt>Color</dt>
        <dd>
          {g.color === VARIES ? <span className="varies">*VARIES* </span> : null}
          <ColorPicker
            value={g.color === VARIES ? undefined : g.color}
            allowBy
            label="Color"
            onPick={(c) => general("color", c)}
          />
        </dd>
        <dt>Layer</dt>
        <dd>
          <select
            aria-label="Layer"
            value={g.layerId === VARIES ? "*varies" : g.layerId}
            onChange={(e) => general("layerId", e.target.value)}
          >
            {g.layerId === VARIES && <option value="*varies">*VARIES*</option>}
            {doc.layerOrder.map((id) => (
              <option key={id} value={id}>
                {doc.layers[id]?.name}
              </option>
            ))}
          </select>
        </dd>
        <dt>Linetype</dt>
        <dd>
          <LinetypeSelect
            doc={doc}
            value={g.linetype}
            allowBy
            label="Linetype"
            apply={apply}
            name="PROPERTIES"
            onPick={(n) => general("linetype", n)}
          />
        </dd>
        <dt>Linetype scale</dt>
        <dd>
          <Field
            label="Linetype scale"
            value={showGeneral(doc, "ltscale", g.ltscale)}
            onCommit={(t) => {
              const n = Number(t);
              if (n > 0 && Number.isFinite(n)) general("ltscale", n === 1 ? null : n);
            }}
          />
        </dd>
        <dt>Lineweight</dt>
        <dd>
          <LineweightSelect
            value={g.lineweight}
            allowBy
            label="Lineweight"
            onPick={(w) => general("lineweight", w)}
          />
        </dd>
      </dl>
      {!props.quick && m.geometry.length > 0 && (
        <>
          <h3>Geometry</h3>
          <dl className="props">
            {m.geometry.map((f) => {
              const v = f.value;
              const shown =
                v === VARIES
                  ? "*VARIES*"
                  : typeof v === "boolean"
                    ? v
                      ? "Yes"
                      : "No"
                    : String(+(f.kind === "angle" ? v * DEG : v).toFixed(4));
              return (
                <div key={f.key} className="row">
                  <dt>{f.label}</dt>
                  <dd>
                    {f.kind === "bool" ? (
                      <input
                        type="checkbox"
                        aria-label={f.label}
                        checked={v === true}
                        onChange={(e) => {
                          const c = geometryCommand(
                            doc,
                            registry,
                            selection,
                            f.key,
                            e.target.checked,
                          );
                          if (c) apply(c, "PROPERTIES");
                        }}
                      />
                    ) : (
                      <Field
                        label={f.label}
                        value={shown}
                        readOnly={f.readonly}
                        onCommit={(t) => {
                          const n = Number(t);
                          if (!Number.isFinite(n)) return;
                          const c = geometryCommand(
                            doc,
                            registry,
                            selection,
                            f.key,
                            f.kind === "angle" ? n / DEG : n,
                          );
                          if (c) apply(c, "PROPERTIES");
                        }}
                      />
                    )}
                  </dd>
                </div>
              );
            })}
          </dl>
        </>
      )}
    </Palette>
  );
});

/** The ribbon's layer list: the current layer, and a quick switch. */
export const LayerDropdown = memo(function LayerDropdown(props: { doc: Drawing; apply: Apply }) {
  const { doc } = props;
  const rows = layerRows(doc);
  const current = rows.find((r) => r.current);
  return (
    <select
      className="layer-dropdown"
      aria-label="Current layer"
      data-testid="layer-dropdown"
      value={current?.id}
      onChange={(e) => props.apply(layerCommand(e.target.value, { kind: "current" }), "LAYER")}
    >
      {rows.map((r) => (
        <option key={r.id} value={r.id} disabled={r.frozen}>
          {r.name}
          {r.visible ? "" : " (off)"}
          {r.frozen ? " (frozen)" : ""}
          {r.locked ? " (locked)" : ""}
        </option>
      ))}
    </select>
  );
});
