# ADR 0020: App commands through a shell port; palettes run engine commands modelessly

**Status:** accepted · 2026-12-14 · Steps 21-22

## Context

Some commands only make sense with an app around the drawing: `NEW`, `OPEN`, `QSAVE`, `SAVEAS`, `CLOSE` (files), `ZOOM` (the view), `LAYER` and `PROPERTIES` (palettes). They must still be commands: students type them, keys and menus are the reference's `^C^C_QSAVE` macros, and the transcript and the agent see them. The runtime is headless (CLI, evals, agent) and knows nothing of files or views.

Palettes change the drawing too. The plan was to have them type `-LAYER` and `CHPROP`, so a palette click would be indistinguishable from typing.

## Decision

```mermaid
flowchart LR
  S["script: yield* shell(action)"] --> R["Runtime"]
  R -->|"host.shell?.(action)"| H{"host has<br/>an app?"}
  H -->|"no (CLI, evals)"| N["false: 'needs the app'"]
  H -->|"yes"| E["Editor.shell → Controller"]
  E -->|zoom| V["Viewport"]
  E -->|"files"| D["Documents"]
  D -->|"palettes"| W["Workspace"]
  P["palette click"] -->|"Editor.apply(cmd, 'LAYER')"| EN["Engine (logged run)"]
```

1. A script asks the app for something with one effect, `{kind: "shell", action}`. `RuntimeHost.shell` is optional; without it the effect replies `ok: false` and the command says it needs the app. `ShellAction` is a closed union, so each new app action is a reviewed change.
2. Palettes build engine commands from a pure model (`palette-model.ts`) and run them with `Editor.apply(command, name)`: through the engine, without cancelling the running command, logged as a run named `LAYER` or `PROPERTIES` so `U` takes it back and names it.

## Consequences

- Typed input stays the one path for commands; palettes are the one exception, and they are still engine commands (never a direct mutation), tested without a browser.
- Layer names with spaces work in the palette; typed `-LAYER` cannot carry them in a `.scr` (Space is Enter), as in the reference.
- Palette changes do not appear as typed lines in the transcript; the agent observes them through the log (run name) like any other commit.
- Asynchronous app work (a save dialog) finishes after the command ends; errors are shown by `Documents`.
