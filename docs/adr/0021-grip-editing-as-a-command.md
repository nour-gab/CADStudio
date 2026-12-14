# ADR 0021: Grip editing is a command; selection options live in the runtime

**Status:** accepted · 2026-12-14 · Step 23

## Context

In the reference, grips are a mouse mode: there is no command to type, and `Select objects:` options are handled by the selection code, not by commands. We have three kinds of user: students with a mouse, scripts (parity, evals), and the agent, which only types. If grip editing lived in the editor, the agent could not use it, the evals could not check it and the parity harness could not compare it. The same holds for `W`, `F`, `CP` and the other options if only the editor's drag handled them.

## Decision

```mermaid
flowchart LR
  M["mouse: press on a grip"] --> E["Editor"]
  E -->|"submit('_GRIP'), point(grip)"| R["Runtime"]
  A["agent / .scr: GRIP …"] --> R
  R -->|"move · rotate · scale · mirror · stretch"| En["Engine"]
  T["typed W C F WP CP L P R A U SI"] --> R
  R -->|"select-query.ts (pure)"| Q["ids"]
  D["mouse drag"] --> E -->|"SpatialIndex.boxSelect"| Q
```

- `GRIP` is an ordinary command (Step 17 script). The editor starts it on a press on a grip, with the grip as its first answer. Enter or Space cycles the five modes; each mode commits the same engine command its typed counterpart does (`MOVE` → `move`, Copy → `copy` or `copy: true`), plus a new `stretch` engine command for grips.
- Typed selection options are parsed by the runtime and answered by pure queries (`commands/select-query.ts`). Mouse picks and drags still use the editor's spatial index. A differential test keeps typed W/C equal to drags.
- Commands that replace the selection (`QSELECT`, `SELECTSIMILAR`) yield a `select` effect. The host applies it; the headless runtime keeps its own selection.

## Consequences

- The agent, the evals and the parity harness can do everything a mouse does with grips; one eval task stretches a shared corner with `GRIP`.
- The log names a grip edit's run `GRIP`. Its operations are the same as the typed command's, so replay, undo and RL observations need nothing new.
- `GRIP` is a name the reference does not have. A recorded transcript can never match it exactly, so its parity session stays provisional.
- The typed queries scan every entity (`shortcut:`); if typed fences at 100k get slow, they move onto an index the runtime can reach.
