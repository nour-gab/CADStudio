import type { DrawingMeta, DrawingStore, EngineSnapshot } from "@cadweb/engine";
import type { TransactionRecord } from "@cadweb/ops";

/*
 * The DrawingStore port on IndexedDB (Step 20). Three object stores:
 *   records    [drawingId, seq] → record      (the log: kept whole, it is also training data)
 *   snapshots  drawingId → latest snapshot     (fast open)
 *   meta       id → DrawingMeta               (recent list, which tabs were open)
 * A write resolves on the transaction's `complete` event: only then is it durable.
 */
const DB = "cadweb";
const VERSION = 1;

const done = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB write failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB write aborted (storage full?)"));
  });
const result = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
const tail = (id: string, from: number) =>
  IDBKeyRange.bound([id, from], [id, Number.POSITIVE_INFINITY]);

export const openIdbStore = async (factory: IDBFactory = indexedDB): Promise<DrawingStore> => {
  const req = factory.open(DB, VERSION);
  req.onupgradeneeded = () => {
    const db = req.result;
    db.createObjectStore("records", { keyPath: ["drawingId", "seq"] });
    db.createObjectStore("snapshots", { keyPath: "drawingId" });
    db.createObjectStore("meta", { keyPath: "id" });
  };
  const db = await result(req);
  const write = (stores: string[], f: (tx: IDBTransaction) => void): Promise<void> => {
    const tx = db.transaction(stores, "readwrite");
    f(tx);
    return done(tx);
  };
  return {
    append: (drawingId, record) =>
      write(["records"], (tx) =>
        tx.objectStore("records").put({ drawingId, seq: record.seq, record }),
      ),
    putSnapshot: (drawingId, snapshot) =>
      write(["snapshots"], (tx) => tx.objectStore("snapshots").put({ drawingId, snapshot })),
    load: async (drawingId) => {
      const tx = db.transaction(["snapshots", "records"], "readonly");
      const snap = await result<{ snapshot: EngineSnapshot } | undefined>(
        tx.objectStore("snapshots").get(drawingId),
      );
      if (!snap) return null;
      const rows = await result<{ record: TransactionRecord }[]>(
        tx.objectStore("records").getAll(tail(drawingId, snap.snapshot.seq)),
      );
      return { snapshot: snap.snapshot, records: rows.map((r) => r.record) };
    },
    dropFrom: (drawingId, seq) =>
      write(["records"], (tx) => tx.objectStore("records").delete(tail(drawingId, seq))),
    putMeta: (meta) => write(["meta"], (tx) => tx.objectStore("meta").put(meta)),
    listMeta: () => result<DrawingMeta[]>(db.transaction("meta").objectStore("meta").getAll()),
    remove: (drawingId) =>
      write(["records", "snapshots", "meta"], (tx) => {
        tx.objectStore("records").delete(tail(drawingId, 0));
        tx.objectStore("snapshots").delete(drawingId);
        tx.objectStore("meta").delete(drawingId);
      }),
  };
};
