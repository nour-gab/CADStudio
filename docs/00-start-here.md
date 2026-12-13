# Build a CAD editor from scratch: Parts 1 and 2 (headless core, then the browser editor)

In **Part 1** you build the heart of a browser-based CAD editor, **without any UI**. By the end you will have a small, tested engine that can draw lines, circles and rectangles, move/rotate/mirror/copy/delete them, undo and redo, record everything in an append-only log, and rebuild a drawing from that log. You will drive it from a command-line REPL.

In **Part 2** you put a face on that core: camera, spatial index, selection, snapping, tools, an `Editor` facade with an AutoCAD-style command bar, a renderer port, and a React app. Part 2 never changes the _behaviour_ of Part 1.

Why start without a UI? Because everything you build later (the canvas, the YAML pane, the agent, the database) is just another _client_ of this core. If the core is correct and well tested, those clients are easy. If it is not, no amount of UI polish saves you.

## Where this fits

```mermaid
flowchart LR
  M0[M0 workspace ✅] --> M1["<b>M1 this tutorial</b><br/>core + editor shell"]:::here --> M2[M2 drafting MVP] --> M3[M3 annotation + PDF] --> M4[M4 discipline packs] --> M5[M5 agent] --> M6[M6 harness → RL]
  classDef here fill:#ffe9a8,stroke:#c99a00,stroke-width:2px
```

Plan: [roadmap](design/roadmap.md) · [features](design/features.md) · [architecture](design/architecture.md) · [agent and RL](design/agent-and-rl.md) · [decisions](adr/) · **[progress](progress.md)**

Follow the steps as written. **Roadmap note** boxes show what a later milestone extends; **In this repo** boxes show where this repository differs from the text.

### In this repo

| The tutorial says | Here |
|---|---|
| Step 1: create the workspace | Done. Start at Step 2. |
| "Create `packages/x/package.json`" | It already exists, with the `test` and `typecheck` scripts Turbo needs. **Don't replace it**; only add what is new (for example Step 9's `./testkit` export). |
| `pnpm --filter … add …` | Already done. Safe to re-run. |
| `pnpm test` output | Runs through Turbo, so it looks different. `pnpm vitest run` prints exactly what the docs show. |
| Step 14: edit root `package.json` and `vitest.config.ts` | Already covered. Skip. |
| Code from Step 6 on uses `new Engine(...)` | Adapt with the [Step 5½ API table](05b-hardening.md#api-changes-for-steps-6-and-later). |
| — | `pnpm check` runs everything CI runs: lint, architecture rules, typecheck, tests. |

## How to use this tutorial

Every step follows the same loop:

1. **Read** the short explanation of the idea.
2. **Type** the code yourself (copy-paste is fine, but read it as you go).
3. **Run the checks** (`pnpm test`, `pnpm typecheck`, `pnpm lint`) and compare with the output shown.
4. **Break it on purpose** (the "mutation" experiments). If a test does not fail when you sabotage the code, that test is not protecting you.
5. **Commit.**

> **Everything here was verified.** The code and the command outputs in these docs were produced by running the real project (Node 22, TypeScript 7, Vitest 5, Zod 4, Biome 2, React 19, Vite 8). The final project has 30 test files and 289 tests, all green. If something fails for you, jump to [Troubleshooting](#troubleshooting).

## The steps

| Step                                  | You build                          | You learn                                                                             |
| ------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------- |
| [1](01-workspace-and-tooling.md)      | The workspace and toolchain        | Monorepos, pnpm workspaces, strict TypeScript, Vitest, Biome                          |
| [2](02-geometry.md)                   | `@cadweb/geometry`                 | Pure functions, floating-point care, example vs property tests, mutation testing      |
| [3](03-document-model.md)             | `@cadweb/doc-model`                | Zod schemas as the single source of truth, the registry pattern, canonical hashing    |
| [4](04-operations.md)                 | `@cadweb/ops` + `@cadweb/testing`  | Event-sourcing primitives, immutability with Immer, invertible operations, invariants |
| [5](05-engine.md)                     | `@cadweb/engine`                   | Commands, ports and adapters, undo/redo, append-only logging, replay                  |
| [5½](05b-hardening.md) | Hardening the core | Safe commits, relative tolerances, typed commands, a verifiable log, restoring undo history |
| [6](06-cli-and-architecture-tests.md) | `@cadweb/cli` + architecture tests | Driving the engine by hand, enforcing layering with tests                             |
| [7](07-recap-and-testing-handbook.md) | Nothing new                        | What you have, the testing toolbox, what Part 2 adds                                  |

### Part 2

| Step                                   | You build                         | You learn                                                                                              |
| -------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [8](08-camera-and-viewport.md)         | `@cadweb/view`                    | World vs screen coordinates, camera math, zoom around the cursor, round-trip properties                |
| [9](09-spatial-index-and-selection.md) | spatial index + selection         | R-trees, broad vs narrow phase, window vs crossing selection, differential testing against brute force |
| [10](10-snapping.md)                   | snap providers + `Snapper`        | Strategy pattern, deterministic tie-breaking, extending the registry                                   |
| [11](11-tools.md)                      | the six tools                     | State pattern with pure reducers, previews are not history                                             |
| [12](12-editor-facade.md)              | the `Editor` facade + command bar | Facade and observer, typed points, fuzz testing the whole editor                                       |
| [13](13-scene-and-renderer.md)         | `@cadweb/renderer`                | Scene as plain data, culling, frame diffs, ports and adapters, escaping user data                      |
| [14](14-web-app.md)                    | `apps/web` (Vite + React)         | A thin UI over a thick core, `useSyncExternalStore`, the controller                                    |
| [15](15-browser-test.md)               | headless-Chrome smoke test        | What unit tests cannot see, the testing pyramid                                                        |
| [16](16-recap-part-2.md)               | Nothing new                       | Guarantees, pattern table, extended testing handbook, Part 3                                           |

### Part 3 (planned)

A behavioural replica of desktop CAD drafting in the browser (milestone M2), in four phases with a gate after each: [the Part 3 plan](design/part-3-plan.md). Each step doc is a plan until the step is built; then it gets its "How this step was built" section, like Steps 13–15.

| Step | You build |
| --- | --- |
| [17](17-command-runtime.md) | command runtime, command line, system variables |
| [18](18-geometry-kernel-v2.md) | geometry kernel v2 |
| [19](19-document-model-v2.md) | document model v2, entity store |
| [20](20-saving-and-recovery.md) | saving, recovery, several drawings · gate A |
| [21](21-workspace-shell.md) | workspace shell |
| [22](22-layers-and-properties.md) | layers and properties |
| [23](23-selection-and-grips.md) | selection sets and grips |
| [24](24-drafting-aids.md) | drafting aids · gate B |
| [25](25-draw-commands.md) | draw commands |
| [26](26-modify-i.md) | modify I |
| [27](27-modify-ii.md) | modify II, clipboard |
| [28](28-inquiry-units-templates.md) | inquiry, units, templates · gate C |
| [29](29-webgl-renderer.md) | WebGL renderer |
| [30](30-dxf.md) | DXF in and out |
| [31](31-online-release.md) | online release · gate D |

## Prerequisites

- Comfortable with TypeScript basics. No CAD or math background needed, the math is explained where it appears.
- A terminal, Git, Node.js (22 or newer) and pnpm. Step 1 shows how to install them on CachyOS/Arch.
- For Step 15 only: a Chrome or Chromium install (the test is skipped if you do not set `CHROME_PATH`).

## Troubleshooting

- **`ERR_PNPM_IGNORED_BUILDS` / "Ignored build scripts: esbuild"**: recent pnpm versions block dependency install scripts by default. Run `pnpm approve-builds esbuild` once (Step 1 shows it).
- **`pnpm: command not found`**: install it with `sudo pacman -S pnpm`.
- **A test fails after you copied code**: re-run `pnpm format` (Biome reformats files), then compare your file with the one in the docs. Run a single file with `pnpm vitest run path/to/file.test.ts`.
- **Step 15 is skipped**: set `CHROME_PATH` (for example `export CHROME_PATH=/usr/bin/google-chrome`) and run `pnpm vitest run apps/web/e2e`.
- **`pnpm typecheck` fails only in `apps/web`**: the app has its own `tsconfig.json` (DOM and JSX settings). Run `tsc --noEmit -p apps/web` to see just those errors.
- **Version differences**: you will get slightly newer package versions than the ones used to write this. The code only uses stable APIs; if something breaks, note the package and version in the error and check its changelog.

Ready? [Step 1: workspace and tooling →](01-workspace-and-tooling.md)
