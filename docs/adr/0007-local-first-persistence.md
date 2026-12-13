# ADR 0007: Local-first saving

**Status:** accepted · 2026-12-05 · M2 · the log format (v1) and `Engine.restore` exist since [Step 5½](../05b-hardening.md); the IndexedDB sink built in [Step 20](../20-saving-and-recovery.md) (update below)

## Context

Students need to save and reopen their own drawings, often offline, without accounts. A server means hosting, auth and privacy work before the editor is even useful.

## Decision

```mermaid
flowchart LR
  eng[Engine] -->|LogSink port| idb[(IndexedDB<br/>op log + snapshots)]
  idb --> open[Reopen = snapshot + replay]
  eng --> dxf[Export DXF<br/>exchange]
  eng --> native[Export native file<br/>log + snapshot, full history]
  eng -.->|later, same port| pg[(Postgres via apps/api)]
```

The app ships as a static site. The server comes when needed: opt-in log upload, sync, sharing, then collaboration.

## Consequences

- No accounts or backend for M2–M4.
- The log format is the contract with the future server, so its fields ([agent-and-rl](../design/agent-and-rl.md#what-the-log-must-record)) are fixed in M2.
- Collaboration later uses a server-sequenced log (ack/nack), not CRDTs, because CAD invariants span entities.

## Update (Step 20): the sink stays synchronous, the disk follows in order

The plan was an async-aware engine: commits applied optimistically, marked unsaved until IndexedDB's `complete`, and **rolled back** on failure. Built instead:

```mermaid
sequenceDiagram
  autonumber
  participant E as Engine
  participant L as PersistentLog (OpSink)
  participant S as DrawingStore (IndexedDB)
  E->>L: append(record), sync, queued
  E->>E: install state (the student sees it)
  L->>S: write head of queue
  S-->>L: complete → shift, next
  Note over L,S: a failed write stays at the head,<br/>nothing later is written before it,<br/>retried with the next write, shown in the status bar
  Note over E,S: on idle every 200 records, and when the page is hidden,<br/>checkpoint(engine.snapshot()) joins the same queue
```

1. **`OpSink.append` stays synchronous**; `PersistentLog` queues the record and writes strictly in order. Memory is ahead of disk by `pending` records (milliseconds). A crash loses only those, and reopening gives exactly the state after the last durable write (property-tested at every cut point).
2. **No rollback.** A rollback would take away work the student can still see and could save to a file; the failure is shown ("Not saved: …"), the write is retried, and Save to a file always works.
3. **Snapshots carry the undo history** (`Engine.snapshot()` / `Engine.resume`), and records carry their command run, so a reopened drawing undoes exactly as before, whole commands included. Open = latest snapshot + later records, each verified ([ADR 0010](0010-verifiable-log.md)); a tail that fails verification is dropped, with a message.
4. **The log is kept whole** in IndexedDB (records are never deleted by snapshots): it is the student's history and, with consent later, training data.
5. One drawing per browser tab at a time, by a Web Lock; the second tab is told it is open elsewhere.
