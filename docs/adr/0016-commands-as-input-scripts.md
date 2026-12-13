# ADR 0016: Interactive commands are scripts that request input

**Status:** proposed · 2026-12-13 · decided in [Step 17](../design/part-3/17-command-runtime.md)

## Context

Part 2's six tools are hand-written pure reducers (Step 11). That was right for six tools. The replica needs about 120 commands, most with keyword options (`[Center/Radius/3P/2P/TTR]`), defaults (`<10.0000>`), Undo inside the command (`LINE` → `U`), loops (`LINE`, `COPY` Multiple), transparent commands (`'ZOOM` in the middle of `LINE`), and the same behaviour from clicks, typed input, script files and the agent. Written as reducers, each command repeats the same input plumbing; the plumbing is where parity bugs hide.

## Decision

Each interactive command is a **generator** that yields **input requests** and finally returns an engine command. A single **runtime** answers the requests from whichever source is active.

```mermaid
sequenceDiagram
  autonumber
  participant S as CIRCLE script
  participant R as runtime
  participant I as input source<br/>(click · typed · .scr · agent)
  S->>R: yield getPoint("Specify center point", keywords 3P 2P Ttr)
  R->>I: prompt line + preview
  I-->>R: point (10,0)
  R-->>S: point (10,0)
  S->>R: yield getDistance("Specify radius", keyword Diameter, default 5, rubber band from center)
  R->>I: prompt + ghost circle (dry run)
  I-->>R: "D"
  R-->>S: keyword Diameter
  S->>R: yield getDistance("Specify diameter", default 10)
  I-->>R: 8
  S->>R: return circle.create(center (10,0), r 4)
  R->>R: engine.execute + log record with picks
```

- **Requests** are data: `point`, `corner`, `distance`, `angle`, `integer`, `real`, `keyword`, `string`, `selection`, `entity`. Each has a prompt, keywords with their capital letters, a default, flags (allow none, allow zero, allow negative) and an optional `preview(cursor) → Command | null` that is dry-run for the ghost (Step 11).
- **Results** are data: `{ kind: "point" | "keyword" | "none" | "cancel" | …, value }`.
- A script commits through the engine only by **returning** a command, or by yielding `commit(command)` for commands that commit as they go (`LINE` segment by segment, so `U` inside `LINE` is an ordinary undo).
- **Transparent commands** (`'ZOOM`, `'PAN`, `'SETVAR`, `'DIST`) run on a stack above the current script; only scripts marked transparent may, and they cannot commit drawing changes.
- **Determinism:** scripts are pure functions of their answers; no clock, no randomness, no DOM. A script's state is never serialized: replaying its answers rebuilds it, which is also how a session in the parity corpus runs.

## Consequences

- One runtime gives prompts, option parsing, previews, Esc, Enter/Space defaults, `.scr` files and agent tool calls for every command. Parity L2 (prompt sequence) is tested per command by feeding answers and recording prompts.
- Commands keep two faces: the **engine command** (Zod args, `defineCommand`, what the agent calls directly, [ADR 0005](0005-command-registry.md)) and the **interactive script** (how a human reaches the same args). The log keeps the engine command and its picks ([ADR 0012](0012-commands-carry-picked-points.md), [ADR 0013](0013-log-how-points-were-picked.md)).
- The six Part 2 tools are ported in Step 17; their reducer tests become runtime tests with the same assertions.
- Generators are hard to inspect mid-flight; the runtime exposes the current request (prompt, keywords, default) as state for the UI and for the agent's observation.
