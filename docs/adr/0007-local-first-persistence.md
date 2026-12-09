# ADR 0007: Local-first saving

**Status:** accepted · 2026-12-05 · M2 · the log format (v1) and `Engine.restore` exist since [Step 5½](../05b-hardening.md); the IndexedDB sink remains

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
