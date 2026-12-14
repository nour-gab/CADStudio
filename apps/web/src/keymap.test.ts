import { defaultCommands } from "@cadweb/commands";
import { describe, expect, it } from "vitest";
import { BROWSER_RESERVED, KEYMAP, keysOf, typedFor } from "./keymap";

describe("keymap", () => {
  it("no key is bound twice, and none the browser keeps", () => {
    const keys = KEYMAP.map((b) => b.keys);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.filter((k) => BROWSER_RESERVED.includes(k))).toEqual([]);
  });
  it("every typed binding names a command that exists", () => {
    for (const b of KEYMAP)
      for (const t of b.input ?? []) expect(defaultCommands.find(t), b.keys).toBeDefined();
  });
  it("events map to bindings: Shift+Ctrl+s is Ctrl+Shift+S", () => {
    expect(keysOf({ key: "s", ctrl: true, shift: true })).toBe("Ctrl+Shift+S");
    expect(typedFor({ key: "n", alt: true })).toEqual(["_NEW"]);
    expect(typedFor({ key: "n", ctrl: true })).toBeUndefined();
  });
});
