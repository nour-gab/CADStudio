import { DEFAULT_LAYER_ID } from "@cadweb/doc-model";
import type { Engine } from "@cadweb/engine";
import { defaultCommands } from "./registry";
import { Runtime, type RuntimeHost } from "./runtime";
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
  opts: { vars?: Vars; selection?: () => readonly string[] } = {},
): Runtime => {
  const host: RuntimeHost = {
    engine,
    vars: opts.vars ?? new Vars(),
    layerId: () => DEFAULT_LAYER_ID,
    selection: opts.selection ?? (() => []),
    tolerance: () => 0,
  };
  return new Runtime(host, defaultCommands);
};

export const runScript = (runtime: Runtime, text: string): void => {
  for (const input of scriptInputs(text)) runtime.submit(input);
};
