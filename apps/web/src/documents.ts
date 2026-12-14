import { type Preferences, type ShellAction, VARS } from "@cadweb/commands";
import { createDrawing } from "@cadweb/doc-model";
import {
  type DrawingMeta,
  type DrawingStore,
  Engine,
  openFromStore,
  PersistentLog,
  readCadweb,
  systemClock,
  uuidV7Ids,
  writeCadweb,
} from "@cadweb/engine";
import { OpError } from "@cadweb/ops";
import type { Controller } from "./controller";
import { createController } from "./session";

/** Reading and writing files the student chooses (File System Access, or download and upload). */
export interface FilePort {
  /** Write `text`; `handle` from an earlier save or open writes in place. Null: cancelled. */
  save(
    text: string,
    suggestedName: string,
    handle: unknown,
  ): Promise<{ name: string; handle: unknown } | null>;
  open(): Promise<{ text: string; name: string; handle: unknown } | null>;
}

/** One drawing per browser tab at a time (Web Locks): a second tab would fork its log. */
export interface LockPort {
  acquire(id: string): Promise<(() => void) | null>;
}

export type Doc = {
  readonly id: string;
  name: string;
  readonly controller: Controller;
  readonly log: PersistentLog;
  /** Where Save writes in place (a file handle), once saved or opened from a file. */
  handle: unknown;
  /** Hash at the last file save: differs = changes that are only in the browser. */
  savedHash: string | null;
  readonly release: () => void;
};

/** Snapshot after this many records, when the browser is idle (open = snapshot + the tail). */
export const SNAPSHOT_EVERY = 200;
const USER_VARS = VARS.filter((v) => v.scope === "user").map((v) => v.name);
const baseName = (file: string) => file.replace(/\.cadweb$/i, "");

/**
 * The open drawings (Step 20): each has its own engine, PersistentLog, editor and viewport. Every
 * change is already durable in the browser (the log is the save); Save writes a `.cadweb` file.
 * On start the drawings that were open come back: that is the crash recovery.
 */
export class Documents {
  readonly docs: Doc[] = [];
  #active = 0;
  message: string | null = null;
  /** Shell actions that are not about files (palettes): the workspace handles them. */
  onShell: ((action: ShellAction) => boolean) | null = null;
  readonly #listeners = new Set<() => void>();
  readonly #store: DrawingStore;
  readonly #files: FilePort;
  readonly #locks: LockPort;
  readonly #prefs: Preferences;
  readonly #idle: (f: () => void) => void;

  constructor(deps: {
    store: DrawingStore;
    files: FilePort;
    prefs: Preferences;
    locks?: LockPort;
    idle?: (f: () => void) => void;
  }) {
    this.#store = deps.store;
    this.#files = deps.files;
    this.#prefs = deps.prefs;
    this.#locks = deps.locks ?? { acquire: async () => () => {} };
    this.#idle = deps.idle ?? ((f) => queueMicrotask(f));
  }

  subscribe(l: () => void): () => void {
    this.#listeners.add(l);
    return () => this.#listeners.delete(l);
  }
  #notify(): void {
    for (const l of this.#listeners) l();
  }
  #say(text: string): void {
    this.message = text;
    this.#notify();
  }

  get active(): Doc {
    return this.docs[this.#active] as Doc;
  }
  get activeIndex(): number {
    return this.#active;
  }
  activate(i: number): void {
    if (i >= 0 && i < this.docs.length) this.#active = i;
    this.#notify();
  }

  /** Changes only in the browser, not in a file (the tab shows a dot). */
  modified(d: Doc): boolean {
    return d.savedHash !== d.controller.editor.engine.hash;
  }
  /** Writes not yet durable: closing the browser tab now would lose them. */
  get pending(): boolean {
    return this.docs.some((d) => d.log.state.pending > 0);
  }

  /** Reopen what was open last time (recovery); a fresh drawing when there was nothing. */
  async start(): Promise<void> {
    const metas = (await this.#store.listMeta()).filter((m) => m.open);
    let recovered = 0;
    for (const m of metas) if (await this.#openStored(m)) recovered++;
    if (this.docs.length === 0) await this.create();
    else this.#say(`Recovered ${recovered} drawing${recovered === 1 ? "" : "s"}.`);
  }

  async create(): Promise<Doc> {
    const id = uuidV7Ids().next();
    const taken = new Set((await this.#store.listMeta()).map((m) => m.name));
    let n = 1;
    while (taken.has(`Drawing${n}`) || this.docs.some((d) => d.name === `Drawing${n}`)) n++;
    const log = this.#log(id);
    const engine = new Engine({ drawing: createDrawing(id), ...this.#ports(), sink: log });
    log.checkpoint(engine.snapshot());
    const release = (await this.#locks.acquire(id)) ?? (() => {});
    return this.#add({
      id,
      name: `Drawing${n}`,
      engine,
      log,
      handle: null,
      savedHash: engine.hash, // an empty new drawing has nothing to lose: not "modified" yet
      release,
    });
  }

  /** The stored drawings, most recently changed first. */
  async recent(): Promise<DrawingMeta[]> {
    return (await this.#store.listMeta()).sort((a, b) => (a.modified < b.modified ? 1 : -1));
  }

  async openRecent(id: string): Promise<void> {
    const open = this.docs.findIndex((d) => d.id === id);
    if (open >= 0) return this.activate(open);
    const meta = (await this.#store.listMeta()).find((m) => m.id === id);
    if (meta) await this.#openStored(meta);
  }

  async openFile(): Promise<void> {
    const file = await this.#files.open();
    if (!file) return;
    let parsed: ReturnType<typeof readCadweb>;
    try {
      parsed = readCadweb(file.text);
    } catch (e) {
      return this.#say(`Cannot open ${file.name}: ${e instanceof OpError ? e.reason : String(e)}`);
    }
    const id = parsed.snapshot.drawing.id;
    const open = this.docs.findIndex((d) => d.id === id);
    if (open >= 0) {
      this.activate(open);
      return this.#say(`${this.docs[open]?.name} is already open.`);
    }
    const release = await this.#locks.acquire(id);
    if (!release) return this.#say(`${file.name} is open in another browser tab.`);
    const log = this.#log(id);
    const engine = Engine.resume(parsed.snapshot, [], { ...this.#ports(), sink: log });
    // The file wins over an older copy in the browser: its snapshot, and no later records.
    await this.#store.dropFrom(id, parsed.snapshot.seq);
    log.checkpoint(engine.snapshot());
    const name = baseName(file.name);
    this.#add({ id, name, engine, log, handle: file.handle, savedHash: engine.hash, release });
    this.#say(`Opened ${name}.`);
  }

  /** Save to its file (in place when the browser allows), or ask where (Save As). */
  async save(as = false): Promise<void> {
    const d = this.active;
    const engine = d.controller.editor.engine;
    const saved = await this.#files.save(
      writeCadweb(engine, d.name),
      `${d.name}.cadweb`,
      as ? null : d.handle,
    );
    if (!saved) return;
    d.handle = saved.handle;
    d.name = baseName(saved.name);
    d.savedHash = engine.hash;
    await this.#putMeta(d, true);
    this.#say(`Saved ${saved.name}.`);
  }

  /** Close a tab. The drawing stays in the browser (Recent); its log is flushed first. */
  async close(i = this.#active): Promise<void> {
    const d = this.docs[i];
    if (!d) return;
    if (d.log.state.sinceSnapshot > 0) d.log.checkpoint(d.controller.editor.engine.snapshot());
    await d.log.idle();
    await this.#putMeta(d, false);
    d.release();
    this.docs.splice(i, 1);
    this.#active = Math.min(this.#active, this.docs.length - 1);
    if (this.docs.length === 0) await this.create();
    this.#notify();
  }

  /** Snapshot every drawing with new records (the page is being hidden: it may not come back). */
  checkpointAll(): void {
    for (const d of this.docs)
      if (d.log.state.sinceSnapshot > 0) d.log.checkpoint(d.controller.editor.engine.snapshot());
  }

  async #openStored(meta: DrawingMeta): Promise<boolean> {
    const release = await this.#locks.acquire(meta.id);
    if (!release) {
      this.#say(`${meta.name} is open in another browser tab.`);
      return false;
    }
    const log = this.#log(meta.id);
    try {
      const { engine, dropped } = await openFromStore(this.#store, meta.id, {
        ...this.#ports(),
        sink: log,
      });
      this.#add({
        id: meta.id,
        name: meta.name,
        engine,
        log,
        handle: null,
        savedHash: meta.savedHash ?? null,
        release,
      });
      if (dropped > 0)
        this.#say(
          `${meta.name}: the last ${dropped} change(s) could not be verified and were left out.`,
        );
      return true;
    } catch (e) {
      release();
      const why = e instanceof OpError ? e.reason : e instanceof Error ? e.message : String(e);
      this.#say(`Cannot open ${meta.name}: ${why}`);
      return false;
    }
  }

  #ports() {
    return { ids: uuidV7Ids(), clock: systemClock };
  }
  #log(id: string): PersistentLog {
    return new PersistentLog(this.#store, id, () => this.#notify());
  }

  #add(o: {
    id: string;
    name: string;
    engine: Engine;
    log: PersistentLog;
    handle: unknown;
    savedHash: string | null;
    release: () => void;
  }): Doc {
    const controller = createController(o.engine, this.#prefs);
    const doc: Doc = { ...o, controller };
    controller.app = (action) => this.#shell(doc, action);
    o.engine.subscribe(() => {
      if (o.log.state.sinceSnapshot >= SNAPSHOT_EVERY)
        this.#idle(() => {
          if (o.log.state.sinceSnapshot >= SNAPSHOT_EVERY) {
            o.log.checkpoint(o.engine.snapshot());
            void this.#putMeta(doc, true);
          }
        });
      this.#notify(); // the tab's "modified" dot
    });
    // User-scope variables are one set for the person: a change in one drawing shows in all.
    const { vars } = controller.editor;
    vars.subscribe(() => {
      for (const other of this.docs)
        for (const name of USER_VARS) {
          const v = vars.get(name);
          if (other !== doc && other.controller.editor.vars.get(name) !== v)
            other.controller.editor.vars.set(name, v);
        }
    });
    this.docs.push(doc);
    this.#active = this.docs.length - 1;
    void this.#putMeta(doc, true);
    this.#notify();
    return doc;
  }

  /**
   * NEW, OPEN, QSAVE, SAVEAS, CLOSE typed in a drawing (or from a menu or key). The work is async;
   * the command ends at once, as the reference's dialog-based commands do, and errors are said.
   */
  #shell(doc: Doc, action: ShellAction): boolean {
    const later = (p: Promise<unknown>) =>
      void p.catch((e) => this.#say(e instanceof Error ? e.message : String(e)));
    switch (action.do) {
      case "new":
        later(this.create());
        return true;
      case "open":
        later(this.openFile());
        return true;
      case "save":
        this.activate(this.docs.indexOf(doc));
        later(this.save(action.as));
        return true;
      case "close":
        later(this.close(this.docs.indexOf(doc)));
        return true;
      default:
        return this.onShell?.(action) ?? false;
    }
  }

  #putMeta(d: Doc, open: boolean): Promise<void> {
    return this.#store.putMeta({
      id: d.id,
      name: d.name,
      modified: systemClock.now(),
      open,
      ...(d.savedHash && { savedHash: d.savedHash }),
    });
  }
}
