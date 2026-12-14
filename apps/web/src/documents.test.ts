import { memoryPreferences } from "@cadweb/commands";
import { memoryDrawingStore } from "@cadweb/engine";
import { describe, expect, it } from "vitest";
import { Documents, type FilePort } from "./documents";

const fakeFiles = () => {
  const disk = new Map<string, string>();
  let next: string | null = null;
  const files: FilePort = {
    save: async (text, suggested, handle) => {
      const name = (handle as string | null) ?? suggested;
      disk.set(name, text);
      return { name, handle: name };
    },
    open: async () => (next ? { text: disk.get(next) ?? next, name: next, handle: next } : null),
  };
  return { files, disk, choose: (name: string) => (next = name) };
};

const make = (
  store = memoryDrawingStore(),
  files = fakeFiles().files,
  prefs = memoryPreferences(),
) => new Documents({ store, files, prefs });
const type = (d: Documents, ...inputs: string[]) => {
  for (const i of inputs) d.active.controller.editor.runtime.submit(i);
};
const flush = (d: Documents) => Promise.all(d.docs.map((x) => x.log.idle()));

describe("Documents", () => {
  it("a reload brings back the open drawings, their hash and their undo history", async () => {
    const store = memoryDrawingStore();
    const first = make(store);
    await first.start();
    expect(first.docs.map((d) => d.name)).toEqual(["Drawing1"]);
    type(first, "LINE", "0,0", "10,0", "10,10", "");
    type(first, "CIRCLE", "0,0", "5");
    await flush(first);
    const hash = first.active.controller.editor.engine.hash;

    const again = make(store); // the page reloaded
    await again.start();
    expect(again.message).toBe("Recovered 1 drawing.");
    const engine = again.active.controller.editor.engine;
    expect(engine.hash).toBe(hash);
    type(again, "U"); // the circle
    type(again, "U"); // the whole LINE run
    expect(engine.doc.entities.size).toBe(0);
  });

  it("Save writes a .cadweb file; the tab is modified again after a change; Open reads it back", async () => {
    const { files, choose } = fakeFiles();
    const docs = make(memoryDrawingStore(), files);
    await docs.start();
    type(docs, "CIRCLE", "0,0", "5");
    expect(docs.modified(docs.active)).toBe(true);
    await docs.save();
    expect(docs.modified(docs.active)).toBe(false);
    expect(docs.message).toBe("Saved Drawing1.cadweb.");
    type(docs, "CIRCLE", "0,0", "7");
    expect(docs.modified(docs.active)).toBe(true);

    const elsewhere = make(memoryDrawingStore(), files); // another computer, same file
    await elsewhere.start();
    choose("Drawing1.cadweb");
    await elsewhere.openFile();
    expect(elsewhere.docs.map((d) => d.name)).toEqual(["Drawing1", "Drawing1"]);
    expect(elsewhere.active.controller.editor.engine.doc.entities.size).toBe(1);
    expect(elsewhere.modified(elsewhere.active)).toBe(false);
  });

  it("refuses a file that is not a drawing, with a message", async () => {
    const { files, choose } = fakeFiles();
    const docs = make(memoryDrawingStore(), files);
    await docs.start();
    choose("notes.txt");
    await docs.openFile();
    expect(docs.message).toMatch(/^Cannot open notes\.txt: not a cadweb file/);
    expect(docs.docs).toHaveLength(1);
  });

  it("a closed drawing stays in Recent and opens again as it was", async () => {
    const docs = make();
    await docs.start();
    type(docs, "CIRCLE", "0,0", "5");
    const { id } = docs.active;
    await docs.create();
    await docs.close(0);
    expect(docs.docs.map((d) => d.name)).toEqual(["Drawing2"]);
    expect((await docs.recent()).map((m) => m.name).sort()).toEqual(["Drawing1", "Drawing2"]);
    await docs.openRecent(id);
    expect(docs.active.controller.editor.engine.doc.entities.size).toBe(1);
  });

  it("the theme is the person's: switching it in one drawing switches every drawing", async () => {
    const docs = make();
    await docs.start();
    await docs.create();
    docs.docs[0]?.controller.toggleTheme();
    expect(docs.docs[1]?.controller.editor.vars.num("COLORTHEME")).toBe(1);
  });

  it("a drawing open in another browser tab is not opened twice", async () => {
    const store = memoryDrawingStore();
    const first = make(store);
    await first.start();
    await flush(first);
    const second = new Documents({
      store,
      files: fakeFiles().files,
      prefs: memoryPreferences(),
      locks: { acquire: async () => null },
    });
    await second.start();
    expect(second.docs[0]?.id).not.toBe(first.docs[0]?.id); // it started a new drawing instead
  });
});

describe("Step 21: file commands typed at the command line", () => {
  it("NEW, QSAVE, CLOSE typed in a drawing reach Documents; palettes go to onShell", async () => {
    const { files, disk } = fakeFiles();
    const docs = make(memoryDrawingStore(), files);
    await docs.start();
    type(docs, "CIRCLE", "0,0", "5");
    type(docs, "QSAVE");
    await new Promise((r) => setTimeout(r, 0));
    expect([...disk.keys()]).toEqual(["Drawing1.cadweb"]);
    type(docs, "NEW");
    await new Promise((r) => setTimeout(r, 0));
    expect(docs.docs.map((d) => d.name)).toEqual(["Drawing1", "Drawing2"]);
    type(docs, "CLOSE");
    await new Promise((r) => setTimeout(r, 0));
    expect(docs.docs.map((d) => d.name)).toEqual(["Drawing1"]);
    const asked: unknown[] = [];
    docs.onShell = (a) => asked.push(a) > 0;
    type(docs, "LA");
    expect(asked).toEqual([{ do: "palette", name: "layers", open: true }]);
  });
});
