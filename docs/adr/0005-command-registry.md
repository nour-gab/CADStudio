# ADR 0005: One command registry

**Status:** accepted · 2026-12-05 · M2 · **seed implemented in [Step 5½](../05b-hardening.md#7--typed-commands-the-seed-of-the-registry)**: `defineCommand`, `parseCommand` and `toolSchemas()` live in `@cadweb/engine` today; the `@cadweb/commands` package adds prompts, aliases and UI metadata in M2.

## Context

With dozens of commands, a hand-written command line, toolbar, help and agent tool list would drift apart.

## Decision

Each command is declared **once**, as data, in `@cadweb/commands`:

```mermaid
flowchart LR
  spec["offset<br/>aliases: O<br/>args: distance · object · side<br/>options: Through · Erase<br/>→ engine command"] --> cl[Command line<br/>parser + prompts]
  spec --> tb[Toolbar / ribbon]
  spec --> help[Help pages]
  spec --> tools[Agent tool schemas<br/>JSON Schema]
  spec --> tool[Interactive tool<br/>collects the args]
```

Argument types: point, distance, angle, selection, keyword option, text, each with prompt and default.

## Consequences

- The agent can do exactly what a human can, never more, never behind.
- A new command = one spec + one engine command + tests + one eval task.
- The tutorial's aliases (Step 12) become the first entries.
- Step 11 already follows "the tool collects the args": each prompt is one argument, the clicks go in unchanged ([ADR 0012](0012-commands-carry-picked-points.md)), and a tool's preview is a dry run of the command, so registry commands get previews without ghost code.
