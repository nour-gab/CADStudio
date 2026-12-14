import { createTestEngine } from "@cadweb/engine/testkit";
import { describe, expect, it, vi } from "vitest";
import { defaultCommands } from "./registry";
import { ribbonPanels } from "./ribbon";
import { headlessRuntime } from "./scr";

describe("ribbon model", () => {
  const panels = ribbonPanels(defaultCommands);

  it("every placed command appears once, in its panel", () => {
    const placed = defaultCommands.all.filter((d) => d.ribbon).map((d) => d.name);
    const shown = panels.flatMap((p) => p.buttons.map((b) => b.command));
    expect(shown.sort()).toEqual(placed.sort());
    expect(panels.map((p) => p.name)).toEqual([
      "Draw",
      "Modify",
      "Layers",
      "Properties",
      "Utilities",
    ]);
  });

  it("every button and variant is input the runtime accepts, the same as typing it", () => {
    const shell = vi.fn(() => true);
    for (const b of panels.flatMap((p) => p.buttons))
      for (const input of [b.input, ...b.variants.map((v) => v.input)]) {
        const rt = headlessRuntime(createTestEngine(), { shell });
        for (const t of input) rt.submit(t);
        expect(rt.failure, input.join(" ")).toBeNull();
        expect(rt.history.join("\n"), input.join(" ")).not.toMatch(/Unknown command|Invalid/);
      }
    expect(shell).toHaveBeenCalledWith({ do: "palette", name: "layers", open: true });
  });

  it("Circle 2-Point is _CIRCLE then 2P", () => {
    const circle = panels[0]?.buttons.find((b) => b.command === "CIRCLE");
    expect(circle?.variants.map((v) => v.input.join(" "))).toEqual([
      "_CIRCLE",
      "_CIRCLE 2P",
      "_CIRCLE 3P",
      "_CIRCLE T",
      "_CIRCLE 3P _TAN \\ _TAN \\ _TAN",
    ]);
  });
});
