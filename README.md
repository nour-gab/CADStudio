# cadweb

**A fast 2D CAD editor in the browser, built for engineering students.**
Mechanical, industrial, architecture, civil: anything you draw in 2D. Later, an AI agent that drafts with the same tools you use, and a research ground for improving it.

> **Status:** M0 done (workspace, tooling, guardrails). Now building **M1**, the core, step by step: see [progress](docs/progress.md).

## How it fits together

```mermaid
flowchart LR
  human([Student]) --> web[Web editor]
  agent([AI agent]) --> tools[Agent tools]
  web & tools --> reg[Command registry]
  reg --> engine[Headless engine]
  engine --> log[(Op log<br/>undo · saving · training data)]
  engine --> canvas[Canvas]
  log --> evals{Eval tasks<br/>+ checkers}
```

One engine, one set of commands, one log. Humans and the agent are just different clients.

## Roadmap

```mermaid
flowchart LR
  M0[M0<br/>Workspace ✅] --> M1[M1<br/>Core + shell] --> M2[M2<br/>Drafting MVP] --> M3[M3<br/>Annotation + PDF] --> M4[M4<br/>Discipline packs] --> M5[M5<br/>Agent] --> M6[M6<br/>Harness → RL]
```

| | Milestone | You can… |
|---|---|---|
| ✅ | **M0** Workspace | run `pnpm check` |
| 🔨 | **M1** Core + editor shell | draw, select, move, undo in the browser |
| | **M2** Drafting MVP | do drafting homework, save it, exchange DXF |
| | **M3** Annotation + output | dimension a drawing and plot it to PDF at scale |
| | **M4** Discipline packs | use mechanical, architecture and civil tools |
| | **M5** Agent v0 | ask the agent to draw, then accept or undo its work |
| | **M6** Improving the agent | measure it and train it on verifiable tasks |

Details: [roadmap](docs/design/roadmap.md) · [Part 3 plan (M2)](docs/design/part-3-plan.md) · [features per discipline](docs/design/features.md)

## Quick start

Needs Node 22+ and pnpm 11 (`sudo pacman -S nodejs pnpm` on Arch/CachyOS).

```bash
pnpm install
pnpm check     # lint · architecture rules · typecheck · tests
pnpm dev       # web app on http://localhost:5173
```

Then open [docs/00-start-here.md](docs/00-start-here.md) and continue from the next unticked step in [docs/progress.md](docs/progress.md).

## Commands

| Command | Does |
|---|---|
| `pnpm check` | everything CI runs |
| `pnpm test` / `pnpm test:watch` | all tests (cached per package) / watch mode |
| `pnpm vitest run <path>` | one file or package |
| `pnpm typecheck` | TypeScript, per package |
| `pnpm lint` / `pnpm format` | Biome |
| `pnpm arch` | layer rules |
| `pnpm dev` / `pnpm build` | web app |
| `pnpm cli` | command-line editor over the engine |

## Repository

```text
packages/          headless TypeScript libraries (no DOM, no clock, no randomness)
  geometry · doc-model · ops · engine · view · editor · renderer · testing
apps/
  web/             Vite + React: the only code that knows about the browser
  cli/             command-line editor over the engine
services/agent/    Python harness and training (M5+)
infra/             database migrations, when a server is needed
docs/              step-by-step build guide
  design/          roadmap, features, architecture, agent and RL
  adr/             one short record per decision
```

Which package may import which: [architecture](docs/design/architecture.md#packages-and-layers), enforced by `pnpm arch`.

## Principles

1. **Every change is an invertible operation** in an append-only log, the source of truth (snapshots only speed up loading). Undo, saving, replay, collaboration and training data all come from it.
2. **The engine is headless and deterministic.** UI, tests, CLI and agent all drive the same API.
3. **Ports and adapters** around rendering, storage, file formats and the agent: swapping one touches one package.
4. **Schemas defined once** in Zod, shared with Python as JSON Schema.
5. **The agent is just another client:** its tools come from the same command registry as the UI, and its actions land in the same log.
6. **Eval tasks ship with features:** a test today, the agent's benchmark and reward later.

Why each decision was made: [docs/adr/](docs/adr/).

## Tooling

pnpm workspaces · Turbo · TypeScript 7 (strict) · Vitest + fast-check · Biome · dependency-cruiser · Vite + React · GitHub Actions ([ADR 0001](docs/adr/0001-monorepo-and-tooling.md)).

Diagrams use [Mermaid](https://mermaid.js.org): they render on GitHub, and in VS Code with the recommended extension.
