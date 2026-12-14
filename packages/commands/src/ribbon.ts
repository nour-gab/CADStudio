import type { CommandRegistry } from "./registry";
import type { RibbonPlacement } from "./runtime";

/**
 * A ribbon button is typed input (Step 21): the command by its global `_` name, then the variant's
 * answers. The runtime, the transcript and the agent cannot tell a click from typing.
 */
export type RibbonButton = {
  readonly label: string;
  readonly command: string;
  readonly input: readonly string[];
  readonly variants: readonly { readonly label: string; readonly input: readonly string[] }[];
};
export type RibbonPanel = {
  readonly name: RibbonPlacement["panel"];
  readonly buttons: RibbonButton[];
};

const PANELS: readonly RibbonPanel["name"][] = [
  "Draw",
  "Modify",
  "Layers",
  "Properties",
  "Utilities",
];

/** The Home tab's panels, from the registry: a command with a placement appears exactly once. */
export const ribbonPanels = (registry: CommandRegistry): RibbonPanel[] =>
  PANELS.map((name) => ({
    name,
    buttons: registry.all.flatMap((d) =>
      d.ribbon?.panel === name
        ? [
            {
              label: d.ribbon.label,
              command: d.name,
              input: [`_${d.name}`],
              variants: (d.ribbon.variants ?? []).map((v) => ({
                label: v.label,
                input: [`_${d.name}`, ...v.answers],
              })),
            },
          ]
        : [],
    ),
  }));
