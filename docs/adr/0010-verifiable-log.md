# ADR 0010: A verifiable log: record v1, incremental hash, restore

**Status:** accepted · 2026-12-09 · implemented in [Step 5½](../05b-hardening.md)

## Context

The op log is the save file (ADR 0007), the RL dataset ([agent-and-rl](../design/agent-and-rl.md)) and, through golden fixtures, the contract between TypeScript and Python. To serve all three, every record must be checkable on its own, and reopening a drawing must bring back the undo history. A full drawing hash per commit costs 274 ms at 100k entities: too slow to store on every record.

## Decision

### 1. Record v1 carries a hash chain

```mermaid
flowchart LR
  r0["seq 0<br/>hashBefore h0<br/>hashAfter h1"] --> r1["seq 1<br/>hashBefore h1<br/>hashAfter h2"] --> r2["seq 2<br/>hashBefore h2<br/>hashAfter h3"]
```

`logVersion` is bumped on any format change, and a reader for the old version is kept.

### 2. The hash is incremental

```mermaid
flowchart LR
  E["each entity e"] --> EH["entityHash = cyrb53(canonicalJson(e))"]
  EH --> SUM["Σ mod 2⁶⁴"]
  META["drawing without entities"] --> MH["metaHash = cyrb53(canonicalJson(meta))"]
  SUM & MH --> C["hash = cyrb53(hex(meta) + ':' + hex(sum))<br/>14 lowercase hex digits"]
```

A commit only subtracts and adds the hashes of the entities it touched (0.01 ms), and recomputes `metaHash` only when layers change.

### 3. Restore verifies while it rebuilds

`Engine.restore(initial, records)` checks seq, drawing id, `hashBefore`, undo/redo targets and `hashAfter` for every record, and rebuilds the undo and redo stacks. Inverses are recomputed, never trusted from the log.

## The cross-language contract (for the Python port)

| Piece | Exact rule |
|---|---|
| Canonical JSON | RFC 8785: keys sorted by UTF-16 code units, numbers in shortest round-trip form, no whitespace |
| −0 | never present: every schema number is normalised to +0 (`NumSchema`) |
| `cyrb53` | over UTF-16 code units of the string (Python: iterate `s.encode("utf-16-le")` in pairs), as in `doc-model/src/canonical.ts` |
| Sum | unsigned, modulo 2⁶⁴ |
| Combine | `cyrb53(f"{meta:x}:{sum:x}")`, rendered as 14 lowercase hex digits, zero-padded |

Golden fixtures (op logs plus expected hashes) run in both test suites, so any mismatch fails CI.

## Consequences

- Corrupt or tampered logs are rejected instead of producing a wrong drawing.
- The hash is not cryptographic: it detects accidents and drift, not attacks. Use a signature if logs ever cross a trust boundary.
- The entity container is still copied on every commit (about 50 ms at 100k entities). That is a storage-shape decision, made in M2.
