# Architecture

Where the system is going through M6 ([roadmap](roadmap.md)). The tutorial builds the solid boxes; the dashed ones arrive with their milestone.

## Principles

1. **Every change is an invertible operation** in an append-only log.
2. **The core is headless and deterministic.** Clock, ids and randomness come in through ports.
3. **Ports and adapters** around rendering, storage, files and the agent.
4. **Schemas defined once** in Zod, exported as JSON Schema for Python.
5. **The agent is just another client.**

## Packages and layers

Arrows mean "imports". They only point down, and `pnpm arch` fails the build if one doesn't.

```mermaid
flowchart BT
  geometry[geometry<br/><i>vectors, curves, intersections</i>]
  docmodel[doc-model<br/><i>schemas, registry, hashing</i>]
  ops[ops<br/><i>invertible ops, transactions</i>]
  engine[engine<br/><i>commands, undo, log, replay</i>]
  view[view<br/><i>camera</i>]
  editor[editor<br/><i>tools, snapping, selection</i>]
  renderer[renderer<br/><i>scene, diff, Renderer port</i>]

  commands[commands<br/><i>registry</i>]:::later
  dxf[dxf]:::later
  evals[evals<br/><i>tasks + checkers</i>]:::later
  projection[projection<br/><i>YAML view</i>]:::later
  env[env<br/><i>reset / step / reward</i>]:::later

  docmodel --> geometry
  ops --> docmodel
  engine --> ops
  view --> geometry
  editor --> engine & view
  renderer --> editor
  commands --> engine
  editor -.-> commands
  dxf --> docmodel
  evals --> docmodel
  projection --> docmodel
  env --> commands & evals & projection

  subgraph headless["Headless core: no DOM, no clock, no randomness"]
    geometry & docmodel & ops & engine & view & editor & renderer & commands & dxf & evals & projection & env
  end

  webgl[renderer-webgl]:::adapter --> renderer
  idb[storage-idb]:::adapter --> engine
  web[apps/web]:::app --> webgl & idb & editor
  cli[apps/cli]:::app --> engine
  envsrv[apps/env-server]:::app --> env

  classDef later stroke-dasharray: 5 5
  classDef adapter fill:#fff4e0,stroke:#d08a2a
  classDef app fill:#e8f1ff,stroke:#4a7bd0
```

| Colour | Meaning |
|---|---|
| plain | headless package, built in the tutorial |
| dashed | headless package, added in M2 (commands, dxf, evals) or M5 (projection, env) |
| orange | adapter: allowed to touch the browser (WebGL, IndexedDB) |
| blue | app: wires everything together |

The enforced map lives in `.dependency-cruiser.cjs`. **When you create a package, add it to `LAYERS` there.**

## One path for every change

Human, agent and file import all go through the same steps:

```mermaid
sequenceDiagram
  actor Human
  participant Agent
  participant Reg as Command registry
  participant Eng as Engine
  participant Doc as Document
  participant Log as Op log
  participant Subs as Subscribers<br/>(scene, panels, index)

  Human->>Reg: "offset 5" / click
  Agent->>Reg: tool call offset {distance: 5}
  Reg->>Reg: validate args, prompt for missing
  Reg->>Eng: execute(command)
  Eng->>Eng: command → ops (+ derived ops, ADR 0003)
  Eng->>Doc: apply ops atomically
  Eng->>Log: append transaction (ops + inverses, actor, source)
  Eng-->>Subs: notify
```

Nothing writes to the document except the engine.

## The Python side

```mermaid
flowchart LR
  subgraph TS["TypeScript (the only CAD implementation)"]
    env[env] --> engine[engine]
    zod[Zod schemas]
  end
  subgraph PY["services/agent (Python)"]
    harness[harness] --> training[training<br/>SFT · preferences · RL]
    models[generated models]
  end
  harness <-->|"JSON-RPC over stdio<br/>batched, one process per env"| envsrv[apps/env-server]
  envsrv --> env
  zod -->|JSON Schema| models
  fixtures[(golden fixtures<br/>op logs + expected hashes)] --> TS & PY
```

- The engine is never reimplemented in Python, so behaviour can't drift.
- An LLM spends seconds per step, so the environment isn't the bottleneck. Rewriting the core in Rust or WASM only if profiling says so.
- Golden fixtures are replayed in both test suites, so drift fails CI.

## Decisions

| ADR | Decision |
|---|---|
| [0001](../adr/0001-monorepo-and-tooling.md) | Monorepo, just-in-time packages, Turbo, enforced layers |
| [0002](../adr/0002-dxf-shaped-document-model.md) | Document model shaped like DXF |
| [0003](../adr/0003-associativity-in-transactions.md) | Dependent objects update in the same transaction |
| [0004](../adr/0004-geometry-kernel.md) | Own 2D curve kernel, library for regions |
| [0005](../adr/0005-command-registry.md) | One registry for CLI, UI, help and agent tools |
| [0006](../adr/0006-webgl-renderer.md) | WebGL, rendered relative to a local origin |
| [0007](../adr/0007-local-first-persistence.md) | Local-first saving, server later |
| [0008](../adr/0008-file-formats.md) | DXF first, DWG is a licensing decision |
| [0009](../adr/0009-agent-improvement-order.md) | Harness and evals before training |
| [0010](../adr/0010-verifiable-log.md) | Log record v1, incremental hash, restore from the log |
| [0011](../adr/0011-draw-order.md) | Draw order is id order (DXF-style); overrides later |
| [0012](../adr/0012-commands-carry-picked-points.md) | Commands carry the picked points (`rectangle {a,b}`, `move/copy {from,to}`): no hairline gaps |
| [0013](../adr/0013-log-how-points-were-picked.md) | The log records how each point was picked (snap kind + source entities, typed, free) |
| [0014](../adr/0014-scene-identity-and-screen-clipping.md) | Renderers draw registry primitives clipped in screen space; the scene is reused by identity |
