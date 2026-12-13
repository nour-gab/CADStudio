import type { FilePort, LockPort } from "../documents";

type Handle = {
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void> }>;
};
type Picker = {
  showSaveFilePicker?: (o: object) => Promise<Handle>;
  showOpenFilePicker?: (o: object) => Promise<Handle[]>;
};
const TYPES = [{ description: "cadweb drawing", accept: { "application/json": [".cadweb"] } }];
const cancelled = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

/**
 * Files: the File System Access API saves in place where the browser has it (Chromium); elsewhere
 * Save downloads the file and Open uploads one, so Save always asks (as Save As does).
 */
export const browserFiles = (w: Window & Picker = window as Window & Picker): FilePort => ({
  async save(text, suggestedName, handle) {
    if (w.showSaveFilePicker) {
      try {
        const h =
          (handle as Handle | null) ??
          (await w.showSaveFilePicker({ suggestedName, types: TYPES }));
        const out = await h.createWritable();
        await out.write(text);
        await out.close();
        return { name: h.name, handle: h };
      } catch (e) {
        if (cancelled(e)) return null;
        throw e;
      }
    }
    const a = w.document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    a.download = suggestedName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    return { name: suggestedName, handle: null };
  },
  async open() {
    if (w.showOpenFilePicker) {
      try {
        const [h] = await w.showOpenFilePicker({ types: TYPES });
        if (!h) return null;
        const f = await h.getFile();
        return { text: await f.text(), name: f.name, handle: h };
      } catch (e) {
        if (cancelled(e)) return null;
        throw e;
      }
    }
    return new Promise((resolve) => {
      const input = w.document.createElement("input");
      input.type = "file";
      input.accept = ".cadweb,application/json";
      input.onchange = async () => {
        const f = input.files?.[0];
        resolve(f ? { text: await f.text(), name: f.name, handle: null } : null);
      };
      input.click();
    });
  },
});

/** One tab per drawing: a Web Lock held until the drawing is closed or the page goes away. */
export const browserLocks = (): LockPort => ({
  acquire: (id) =>
    new Promise((resolve) => {
      // shortcut: no Web Locks (very old browsers) means no protection against two tabs.
      if (!navigator.locks) return resolve(() => {});
      void navigator.locks.request(`cadweb:${id}`, { ifAvailable: true }, (lock) => {
        if (!lock) {
          resolve(null);
          return;
        }
        return new Promise<void>((release) => resolve(release));
      });
    }),
});
