# ADR 0013: The log records how each point was picked

**Status:** accepted · 2026-12-10 · implemented in [Step 12](../12-editor-facade.md#how-this-step-was-built-in-the-repo)

## Context

A command's arguments say **where** a point is: `line.create { a: [100, 0], b: [100, 80] }`. They don't say **why** it is there. The student may have snapped to the end of the wall `id-7`, typed `@0,80`, or clicked somewhere. The snapper knows (Step 10's `kind` and `refs`), but that knowledge was dropped at the commit.

| Who needs it | What for |
|---|---|
| Agent SFT (M5–M6) | Human sessions become trajectories that say "joined to that line's end", not only coordinates |
| Eval checkers | "Was the beam drawn *from* the column?", not just "do the points coincide?" |
| Teachers, analytics | How students draw: typed vs snapped vs free clicks |
| Associative dimensions (M3, [ADR 0003](0003-associativity-in-transactions.md)) | Which entity a picked point belongs to |

## Decision

```mermaid
flowchart LR
  S["snapper<br/>kind: endpoint · refs: [id-7]"] --> E["Editor<br/>remembers each pick in the gesture"]
  T["command bar<br/>@0,80"] --> E
  E -->|"execute(command, { picks })"| N["engine checks each path<br/>names a point in the args"]
  N --> L["record.picks<br/>[{ path: [a], via: endpoint, refs: [id-7] },<br/>{ path: [b], via: typed, refs: [] }]"]
  L -.->|ignored| R["replay / restore"]
```

- `picks` is an optional record field: `{ path, via, refs }`. `path` points into `args`. `via` is one of `endpoint`, `midpoint`, `center`, `quadrant`, `intersection`, `grid`, `typed`, `free`.
- The engine rejects a pick whose `path` does not lead to a point in the arguments, so the data can't lie about which argument it describes.
- The Editor attaches picks to the point arguments it can match exactly: line `a`, `b`; rectangle `a`, `b`; polyline `pts[i]`; circle `c`; move `from`, `to`. A derived scalar such as a circle's radius has no pick.

## Consequences

| | |
|---|---|
| ✅ | Additive: records without `picks` are unchanged, so log v1 stays v1, and the drawing hash ([ADR 0010](0010-verifiable-log.md)) does not involve records |
| ✅ | Replay and restore ignore it: a pure fold over ops, as before |
| ✅ | The agent's own actions can carry picks too ("snapped to id-7"), so human and agent logs have the same shape |
| ⚠️ | A pick is matched by exact point equality. Two picks of the same point in one gesture keep the last |
| ⏳ M2 | Registry prompts (ADR 0005) know which argument each pick fills, so matching becomes explicit |
