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

- [ ] Killing the tab mid-command and reopening gives the same hash and the same undo history.
- [ ] Several drawings open in tabs; Save, Save As and recent work.
- [ ] ADR 0007 updated with the async sink.


## When the step is built

Add **"How this step was built in the repo"** above this section, as in Steps 13–15: what changed from this plan and why, the measurements, the sabotage table, and **API notes for later steps**. Then update the next step's start box if anything it relies on changed, and tick the step in [progress](progress.md).
