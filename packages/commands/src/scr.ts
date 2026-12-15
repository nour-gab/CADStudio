import { currentLayerId } from "@cadweb/doc-model";
import type { Engine } from "@cadweb/engine";
import { defaultCommands } from "./registry";
import { Runtime, type RuntimeHost, type ShellAction } from "./runtime";
import { snapTyped } from "./snap/snapper";
import { Vars } from "./vars";

/**
 * Script files (`.scr`), the reference's format: every space or line break is an Enter, so
 * `LINE 0,0 10,0  ` (two spaces at the end) draws one line and ends the command. The text after the
 * last separator is not submitted (no Enter was pressed for it).
 */
export const scriptInputs = (text: string): string[] => {
  const parts = text.replace(/\r\n?/g, "\n").split(/[ \n]/);
  parts.pop();
  return parts;
};

/** A runtime with no screen: the CLI, the parity harness and the eval runner drive this. */
export const headlessRuntime = (
  engine: Engine,
  opts: {
    vars?: Vars;
    selection?: () => readonly string[];
    /** Stands in for the app (tests): files, palettes, view. Absent: those commands say so. */
    shell?: (action: ShellAction) => boolean;
    /** A clipboard shared with another runtime (copy in one drawing, paste in another). */
    clipboard?: RuntimeHost["clipboard"];
  } = {},
): Runtime => {
  let selected: readonly string[] = []; // no screen: QSELECT and SELECTSIMILAR select here
  const host: RuntimeHost = {
    engine,
    vars: opts.vars ?? new Vars(),
    layerId: () => currentLayerId(engine.doc),
    selection: opts.selection ?? (() => selected.filter((id) => engine.doc.entities.has(id))),
    select: (ids) => {
      selected = ids;
    },
    // a typed point on a slanted line is off it by float rounding: still a pick
    tolerance: () => 1e-9,
    ...(opts.shell && { shell: opts.shell }),
    ...(opts.clipboard && { clipboard: opts.clipboard }),
    snap: (p, kind, from) => {
      const doc = engine.doc;
      // shortcut: a scan instead of an index (one typed point at a time)
      const search = (box: { minX: number; minY: number; maxX: number; maxY: number }) =>
        doc.entities.ids().filter((id) => {
          const b = engine.registry.bounds(doc.entities.get(id) as never);
          return !(
            b.maxX < box.minX ||
            b.minX > box.maxX ||
            b.maxY < box.minY ||
            b.minY > box.maxY
          );
        });
      return snapTyped({ doc, search, registry: engine.registry, ...(from && { from }) }, p, kind);
    },
  };
  return new Runtime(host, defaultCommands);
};

export const runScript = (runtime: Runtime, text: string): void => {
  for (const input of scriptInputs(text)) runtime.submit(input);
};
