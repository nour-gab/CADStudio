import { layerByName } from "@cadweb/doc-model";
import { createTestEngine } from "@cadweb/engine/testkit";
import { describe, expect, it, vi } from "vitest";
import type { ShellAction } from "../runtime";
import { headlessRuntime, runScript } from "../scr";
import { matchNames, parseLayerColor, parseLineweight } from "./layer";

const setup = (shell?: (a: ShellAction) => boolean) => {
  const engine = createTestEngine();
  const rt = headlessRuntime(engine, shell ? { shell } : {});
  return { engine, rt, run: (s: string) => runScript(rt, s) };
};

describe("typed values", () => {
  it("colours, lineweights, name lists", () => {
    expect(parseLayerColor("red")).toEqual({ kind: "aci", index: 1 });
    expect(parseLayerColor("256")).toBeNull();
    expect(parseLayerColor("#FF8000")).toEqual({ kind: "rgb", r: 255, g: 128, b: 0 });
    expect([
      parseLineweight("0.25"),
      parseLineweight("0.25mm"),
      parseLineweight("0.26"),
      parseLineweight("default"),
    ]).toEqual([25, 25, null, -3]);
    expect(matchNames(["A-WALL", "A-DOOR", "E-WIRE", "0"], "a-*,0")).toEqual([
      "A-WALL",
      "A-DOOR",
      "0",
    ]);
    expect(matchNames(["A1", "A22"], "A?")).toEqual(["A1"]);
  });
});

describe("layer commands", () => {
  it("LAYISO then LAYUNISO restores exactly what it turned off; one U takes LAYISO back whole", () => {
    const { engine, rt, run } = setup();
    run("-LAYER N A,B,C OFF C \nLINE 0,0 10,0 \n-LAYER M A \nLINE 0,5 10,5 \n");
    run("LAYISO 0,5 \n");
    const vis = () => ["0", "A", "B", "C"].map((n) => layerByName(engine.doc, n)?.visible);
    expect(vis()).toEqual([false, true, false, false]);
    run("U\n");
    expect(vis()).toEqual([true, true, true, false]);
    run("LAYISO 0,5 \nLAYUNISO\n");
    expect(vis()).toEqual([true, true, true, false]); // C was off before: stays off
    expect(rt.history.at(-1)).toBe("Layers isolated by LAYISO have been restored.");
  });

  it("CHPROP sets a colour then back to BYLAYER; a locked layer's objects are left out", () => {
    const { engine, run } = setup();
    run("LINE 0,0 10,0 \nCHPROP 5,0  C 3 \n");
    const line = () => engine.doc.entities.values()[0];
    expect(line()?.color).toEqual({ kind: "aci", index: 3 });
    run("CHPROP 5,0  C BYLAYER \n");
    expect(line()).not.toHaveProperty("color");
    run("-LAYER LO 0 \nCHPROP 5,0  C 1 \n");
    expect(line()).not.toHaveProperty("color");
  });

  it("LINETYPE loads by wildcard, and says what it skipped", () => {
    const { engine, rt, run } = setup();
    run("LINETYPE L HIDDEN* L HIDDEN \n");
    expect(Object.keys(engine.doc.linetypes).sort()).toEqual([
      "CONTINUOUS",
      "HIDDEN",
      "HIDDEN2",
      "HIDDENX2",
    ]);
    expect(rt.history).toContain("Linetype HIDDEN is already loaded.");
  });

  it("app commands ask the shell; headless they say they need the app", () => {
    const shell = vi.fn((_a: ShellAction) => true);
    const { rt, run } = setup(shell);
    run("QSAVE\nSAVEAS\nZ E\nZ 0,0 10,10\nZ S 2X\nLAYER\n");
    expect(shell.mock.calls.map((c) => c[0])).toEqual([
      { do: "save", as: false },
      { do: "save", as: true },
      { do: "zoom", to: "extents" },
      { do: "zoom", window: { minX: 0, minY: 0, maxX: 10, maxY: 10 } },
      { do: "zoom", scale: 2 },
      { do: "palette", name: "layers", open: true },
    ]);
    expect(rt.running).toBe(false);
    const bare = setup();
    bare.run("NEW\n");
    expect(bare.rt.history.at(-1)).toMatch(/needs the app/);
  });

  it("ZOOM is transparent: 'Z inside LINE, then LINE resumes", () => {
    const shell = vi.fn((_a: ShellAction) => true);
    const { rt, run } = setup(shell);
    run("LINE 0,0 'Z E ");
    expect(rt.command).toBe("LINE");
    expect(rt.history).toContain("Resuming LINE command.");
  });
});
