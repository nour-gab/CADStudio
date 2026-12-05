# cadweb (working name)

A browser-based 2D CAD editor: lighter and faster than AutoCAD, AI-native later, and a learning tool.
This repository is the blueprint for building the **website first** while keeping the door open for an **agent and RL/RLHF** later, without rewrites.

## The five non-negotiables

1. **Every change is an Operation.** Canvas tools, the YAML pane, natural language, DXF import and (later) the agent all emit the same validated, invertible op. One schema powers undo/redo, persistence, collaboration and RL logging.
2. **The engine is headless.** No DOM, no React, no renderer inside it. The UI, tests, a CLI and the agent all drive the same API.
3. **Event-sourced storage.** An append-only operation log is the source of truth. Snapshots only speed up loading.
4. **Ports and adapters.** Renderer, storage, DXF, blob store and agent sit behind interfaces. Swapping Pixi for something else, or Postgres for something else, touches one package.
5. **Schemas defined once.** Zod is the source of truth, exported as JSON Schema so the Python agent service shares the exact same contract.

## Repository layout

```text
packages/            TypeScript libraries, each a "just-in-time" package (exports point at src/*.ts, no build step)
  geometry/          pure 2D math                                    imports: nothing
  doc-model/         Zod schemas, entity registry, canonical hash     imports: geometry
  ops/               invertible create/patch/delete, transactions     imports: doc-model, geometry
  engine/            commands, undo/redo, append-only log, replay     imports: ops, doc-model, geometry
  view/              camera math, viewport store                      imports: geometry
  editor/            Editor facade: tools, snapping, selection, index imports: engine, ops, doc-model, geometry, view
  renderer/          scene, diff, Renderer port + adapters            imports: editor, view, doc-model, geometry
  testing/           arbitraries, random sessions (tests only)        imports: engine and below
apps/
  cli/               headless REPL over the engine
  web/               Vite + React shell (the only code that knows about the browser)
services/agent/      Python agent and RL service (Phase 7+, placeholder)
infra/migrations/    Postgres schema for the op log (Phase 3, placeholder)
docs/                the step-by-step build guide; docs/adr/ holds architecture decisions
```

The layer rules are enforced by `pnpm arch` (dependency-cruiser, config in `.dependency-cruiser.cjs`).
Every core package is headless: no DOM, no React, no Node built-ins.

## Commands

```bash
pnpm install          # once (Node >= 22, pnpm 11)
pnpm check            # everything CI runs: lint, arch, typecheck, test
pnpm test             # all tests via Turbo (cached per package)
pnpm test:watch       # Vitest watch mode across all workspaces
pnpm vitest run path/to/file.test.ts   # one file
pnpm typecheck        # tsc per package via Turbo
pnpm lint / pnpm format                # Biome
pnpm arch             # architecture rules
pnpm dev              # web app on http://localhost:5173
pnpm cli              # headless REPL
```

## Where to start

Follow [docs/00-start-here.md](docs/00-start-here.md). Step 1 (workspace and tooling) is already done:
every package exists, is wired to its dependencies and is checked, so start at
[Step 2: geometry](docs/02-geometry.md) and fill in `src/`.

## Phase overview

| Phase | Goal                                         | Agent-ready because                         |
| ----- | -------------------------------------------- | ------------------------------------------- |
| 0     | Repo, tooling, CI, architecture guardrails   | Layer rules enforced from day one           |
| 1     | Headless engine: geometry, ops, undo, replay | Engine is drivable without a UI             |
| 2     | Renderer and editor shell                    | Tools emit ops through the command bus      |
| 3     | Persistence and API (op log, snapshots)      | Every op stored with actor/source/tx        |
| 4     | CAD power tools and DXF                      | Higher-level commands logged as intents     |
| 5     | YAML projection pane                         | YAML becomes the agent's observation format |
| 6     | Realtime collaboration                       | Server-sequenced log, ack/nack protocol     |
| 7     | Agent v0                                     | Plugs into existing seams, no refactor      |
| 8     | Data flywheel: SFT, DPO, reward model, RL    | Data has been accumulating since Phase 3    |

