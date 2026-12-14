# ADR 0022: Snapping lives in commands; overrides, modifiers and deferred snaps resolve in the runtime

**Status:** accepted · 2026-12-14 · Step 24

## Context

Until Step 23 the snapper was editor code: only a mouse could snap. A typed `END` at a point prompt, `FROM`, `M2P`, `TK` and a tangent-to-tangent `LINE` must work the same for a student with a mouse, a `.scr` script (parity, evals) and the agent, which only types. The snapper depended on the editor's spatial index, which the headless runtime does not have.

## Decision

```mermaid
flowchart LR
  subgraph cm["commands/src/snap (pure)"]
    P["providers: one per kind<br/>SnapContext.search(box)"]
    S["Snapper: nearest, then kind priority, then x, y"]
    A["draft(): object snap → tracking crossing →<br/>polar / tracking line → ortho → grid"]
    D["deferred.ts: overrides, FROM/M2P/TK words,<br/>resolveDeferred (tan-tan, per)"]
  end
  RT["Runtime: mod stack per point request<br/>host.snap(p, kind, from) · host.direction(base)"]
  ED["Editor: search = SpatialIndex<br/>dwell · Tab · Shift"]
  HL["headless host: search = scan<br/>(shortcut)"]
  P --> S --> A
  D --> RT
  ED -->|"host.snap / direction"| RT
  HL -->|"host.snap"| RT
  ED --> A
```

- The snap module moved from `editor` to `commands/src/snap/`. A provider asks `SnapContext.search(box)` for candidates, so the editor passes its spatial index and the headless runtime passes a scan.
- The final point for a cursor is one pure function, `draft(snapper, ctx, settings)`, with the precedence table in its doc comment. It returns the point, its kind, the dotted lines to draw and the exact direction (`dir`) used by direct distance entry.
- Overrides (`END`, `TAN`, `NON`…) and modifiers (`FROM`, `M2P`, `TK`) are words at a point prompt. The runtime pushes them on a per-request mod stack. The point that answers them goes through `host.snap(p, kind, from)`.
- A tangent or perpendicular picked with no base point is *deferred*. The runtime keeps it and resolves both ends when the next point comes (`resolveDeferred`); the answer carries `from`, the corrected first point, and `LINE` uses it.

## Consequences

- The agent, the evals and the parity harness can snap, track from a point and draw tangent lines; two parity sessions and two eval tasks do.
- The editor keeps only what needs a cursor: dwell to acquire, Tab cycling, Shift for temporary ortho and the aperture in pixels.
- Commands that take a first point must accept `from` on the second answer to support tan-tan; only `LINE` does today.
- The headless search scans every entity (`shortcut:`); move it onto an index if typed snaps on large scripted drawings get slow.
