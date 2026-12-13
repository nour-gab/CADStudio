# Step 20: Saving, recovery and several drawings

**Phase A · size M · depends on 19 · updates [ADR 0007](adr/0007-local-first-persistence.md)**

> **In this repo: start state.** Step 19 ticked. **What exists:** the port `OpSink { append(record): void }` is **synchronous** (`packages/engine/src/ports.ts`), with `memorySink`; the Step 5½ order "sink first, then state"; `replay` and the incremental hash (ADR 0010); `apps/web/src/session.ts` builds one engine. From Step 19: the drawing's file form is `DrawingJson` (`JSON.stringify(doc)` writes it, `migrateDrawing(json)` reads v1 or v2 into a `Drawing` with an `EntityStore`), every record carries `schemaVersion` so old ops go through `migrateOpV1`, and drawing-scope variables (`GRIDMODE`, `SNAPUNIT`, ...) are in `doc.vars`, so they are saved with the drawing for free.
>
> **Touches:** `engine` (async-aware sink: the main design change, an update to ADR 0007), `apps/web/src/persist/` (IndexedDB adapter, `.cadweb` files), `apps/web/src/session.ts` → a document manager, `e2e` (reload test).
>
> **Hands off:** the document manager (open drawings, tabs, recent), the `.cadweb` format, crash recovery. Step 21 puts the tabs on screen.
>
> **Checkpoint:** `pnpm check`, `pnpm e2e` (draw, reload, same drawing and undo stack).

## Why

A student loses one evening of work once and never trusts the tool again. The desktop habit is Ctrl+S plus automatic backups plus drawing recovery after a crash; in a browser the tab itself can vanish. The op log (Part 1) already makes every change durable as one record; this step puts it on disk.

## Scope

| In | Out |
|---|---|
| IndexedDB adapter for the engine's `OpSink` (one object store per drawing: records, snapshots, metadata) | cloud sync, accounts (when needed, roadmap) |
| autosave on every commit (the log *is* the save), snapshots every N records for fast open | DXF (30) |
| New, Open, Save, Save As, Close, recent drawings; drawing tabs with one engine each | |
| `.cadweb` file: canonical JSON of snapshot + log tail, for download and upload | |
| File System Access API "save in place" where the browser has it; download/upload elsewhere | |
| crash recovery: on start, drawings with records newer than their last explicit save are offered for recovery | |
| `navigator.storage.persist()`, quota display, warning before the tab closes with unsaved state | |
| `SAVETIME`-like interval for snapshots (a user variable) | |

## Design

```mermaid
sequenceDiagram
  autonumber
  participant E as Engine
  participant S as IndexedDB OpSink
  participant DB as IndexedDB
  E->>S: append(record)  (before state changes, Step 5½)
  S->>DB: put record in a readwrite transaction
  DB-->>S: complete
  S-->>E: ok, state installs
  Note over S,DB: every N records, or on idle
  S->>DB: put snapshot (canonical JSON + hash)
  Note over E,DB: open = latest snapshot + replay of later records, hash checked
```

- Write order stays the Step 5½ rule: **sink first, then state**. In IndexedDB "written" means the transaction's `complete` event, so the engine's sink becomes async-aware: commits are applied optimistically in memory but **marked unsaved until complete**, and a failure rolls back with an error the user sees. This is the main design work in the step.
- Open is snapshot + replay, and the replayed hash must match the record's hash ([ADR 0010](adr/0010-verifiable-log.md)); a mismatch opens read-only with a report.
- Undo history survives reloads because it is the log.
- Each drawing tab owns an `Engine` + `Editor`; the workspace store (21) owns the list.

## Work breakdown

| # | Task | Size |
|---|---|---|
| 1 | Async-aware sink in the engine: pending/complete/failed, ordering guarantees, tests with a fake slow sink | M |
| 2 | IndexedDB adapter (in `apps/web`, behind the port), snapshot policy | M |
| 3 | `.cadweb` file format: schema, read, write, version | S |
| 4 | Document manager: open drawings, tabs, recent list, unsaved markers | S |
| 5 | Recovery flow and storage persistence request | S |
| 6 | File System Access save-in-place with fallback | S |

## Tests

| Kind | What |
|---|---|
| property | crash at any point (fake sink fails or stops after k writes): reopening gives a drawing equal to the state after the last *completed* record |
| property | 1,000 random sessions: snapshot + replay hash equals the live hash |
| integration | real IndexedDB in the browser e2e: draw, reload the page, the drawing and its undo stack are back |
| unit | `.cadweb` round trip; version rejection with a clear error |

**Break it on purpose:** install state before the sink completes · snapshot without the hash check · lose the undo stack on reload.

## Budgets

Open a 100k-entity drawing from a snapshot ≤ 1.5 s; autosave adds ≤ 1 ms to a commit on the main thread.

## Risks

| Risk | Mitigation |
|---|---|
| Browser evicts storage | `persist()`, visible status, explicit file save always one key away |
| Two tabs open the same drawing | a Web Lock per drawing id; the second tab opens read-only |

## Exit criteria

- [x] Killing the tab mid-command and reopening gives the same hash and the same undo history (up to the last durable write; property-tested at every cut, e2e reload in Firefox).
- [x] Several drawings open in tabs; Save, Save As and recent work.
- [x] ADR 0007 updated with the ~~async~~ queued sink.


## How this step was built in the repo

```mermaid
flowchart TB
  subgraph engine["packages/engine/src (headless)"]
    SNAP["snapshot.ts<br/>EngineSnapshot: drawing, hash, seq, undo, redo"]
    ENG["engine.ts<br/>snapshot(), resume(), absorb(); records carry run"]
    PERS["persist.ts<br/>DrawingStore port, PersistentLog, openFromStore,<br/>memoryDrawingStore"]
    FILE["cadweb-file.ts<br/>writeCadweb / readCadweb"]
  end
  subgraph web["apps/web/src"]
    IDB["persist/idb.ts<br/>DrawingStore on IndexedDB"]
    PORTS["persist/browser-ports.ts<br/>File System Access or download/upload; Web Locks"]
    DOCS["documents.ts<br/>Documents: tabs, New, Open, Save, Save As, Recent, recovery"]
    APP["App.tsx<br/>drawing tabs, file buttons, save state"]
  end
  SNAP --> ENG --> PERS
  ENG --> FILE
  PERS --> IDB
  DOCS --> PERS
  DOCS --> FILE
  DOCS --> PORTS
  APP --> DOCS
```

**What changed from the plan, and why**

| Plan | Built | Why |
|---|---|---|
| async-aware engine sink with rollback on failure | `OpSink` stays synchronous; `PersistentLog` queues and writes in order; failures are shown and retried, never rolled back | the engine and every test keep their synchronous contract; a rollback would delete work the student can still see and save ([ADR 0007 update](adr/0007-local-first-persistence.md#update-step-20-the-sink-stays-synchronous-the-disk-follows-in-order)) |
| open = snapshot + replay | snapshot **with both undo stacks**, + later records | replaying the whole log to rebuild undo would break the 1.5 s budget on big drawings |
| — | records carry `run: {id, name}` | after a reload `U` must still take back a whole LINE; this also deleted the runtime's in-memory `#runOf` map (and its `shortcut:`) |
| `.cadweb` = snapshot + log tail | one snapshot (history included) and a name | the tail is always empty at Save; the full log stays in the browser |
| recovery dialog for drawings newer than their last save | the drawings that were open reopen by themselves ("Recovered N drawings."); a `•` marks changes not in a file | nothing is ever lost in the browser, so there is nothing to choose; the dot answers "is this in my file?" |
| mismatch opens read-only | the tail from the first record that fails verification is dropped, the rest opens, with a message | the student keeps working on the last state that can be trusted |
| `SAVETIME`-like variable | snapshot every 200 records on idle, and when the page is hidden | one constant until someone needs to tune it |
| `NEW`, `OPEN`, `QSAVE`, `SAVEAS` at the command line | buttons, drawing tabs, Ctrl+S, Ctrl+Shift+S, Ctrl+O | app-level commands need the registry to reach the document manager: `shortcut:` for Step 21's shell |
| two tabs, same drawing | a Web Lock; the second tab says it is open elsewhere (and starts a new drawing on startup) | read-only viewing needs read-only editors, not built yet |

**Measurements** (Node, this machine): open a 100k-entity snapshot 0.72 s (budget 1.5 s); a commit with the persistent log 0.050 ms vs 0.043 ms without (budget: +1 ms); snapshot of 100k entities to JSON 146 ms (done on idle, not per commit).

**Tests:** 1,000 random sessions cut at a random point: `resume(snapshot, later records)` equals the live engine (drawing, hash, seq, undo, redo); crash at any write (300 sessions, random checkpoints, the store dies after k writes): reopening gives exactly the state after the last durable write; a failed write keeps its place and `retry()` finishes in order; a stored record that fails verification is dropped with its tail; a tampered snapshot is refused; `.cadweb` round trip with history, newer-version and non-file errors; after `resume`, `U` takes back a whole LINE and prints `LINE`; `Documents` (reload recovery with undo, Save/Open across stores, a bad file, close + Recent, the theme shared by all drawings, the lock); e2e in a real browser: draw, reload, same drawing, `U` twice takes back the circle then the whole LINE, a second drawing in its own tab.

| Sabotage | Caught by |
|---|---|
| a write counted as done before it completes (state ahead of the disk, out of order) | crash-at-any-write property |
| snapshot opened without the hash check | tampered snapshot test |
| the undo stack not saved in the snapshot | snapshot + replay property, reopen-then-U runtime test |

**API notes for later steps**

- `Documents` (apps/web) owns the open drawings: `docs.active.controller` is today's single controller; Step 21 renders the tabs and Recent from it (`docs.docs`, `activate`, `create`, `close`, `recent`, `openRecent`, `openFile`, `save(as)`, `message`).
- A drawing's state for any other storage (an export, a server later) is `engine.snapshot()` / `Engine.resume(snapshot, records, ports)`; files are `writeCadweb` / `readCadweb`.
- `DrawingStore` is the port for a server-side store later; `memoryDrawingStore()` for tests and the CLI.
- Every record has `run` when it came from a command run; U groups by it (`engine.undoTop.run`).
- e2e pages each get their own browser context (drawings persist per origin).

## When the step is built

Add **"How this step was built in the repo"** above this section, as in Steps 13–15: what changed from this plan and why, the measurements, the sabotage table, and **API notes for later steps**. Then update the next step's start box if anything it relies on changed, and tick the step in [progress](progress.md).
