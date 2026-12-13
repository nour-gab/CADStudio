# Roadmap

**Product:** a fast browser-based 2D CAD editor for engineering students: mechanical, industrial, architecture, civil, and every discipline that draws in 2D. No 3D.
**Research:** an agent that uses the editor's own tools, improved by a harness and evals first, then training.

## The order

```mermaid
flowchart LR
  subgraph CAD["① The 2D editor"]
    M0["M0<br/>Workspace ✅"] --> M1["M1<br/>Core + shell<br/>(tutorial)"] --> M2["M2<br/>Drafting MVP"] --> M3["M3<br/>Annotation<br/>+ PDF"] --> M4["M4<br/>Discipline<br/>packs"]
  end
  subgraph AG["② The agent"]
    M5["M5<br/>Agent v0<br/>+ harness"]
  end
  subgraph RL["③ Improving it"]
    M6["M6<br/>Harness → SFT →<br/>preferences → RL"]
  end
  M4 --> M5 --> M6
  M2 -. "eval tasks written<br/>with every feature" .-> M5
```

Two things happen **early** because they cannot be retrofitted:

- Decisions the agent will depend on (op log, command registry, document model shape) are taken during the CAD phase. They are recorded in the [ADRs](../adr/).
- Eval tasks are written alongside each feature from M2, so the agent has a benchmark on day one.

## The guiding idea: the agent is just another client

Every piece built for humans doubles as agent infrastructure, at no extra cost:

```mermaid
flowchart LR
  R[Command registry] --> H1[Command line, toolbar, help] & A1[Agent tool definitions]
  L[Append-only op log] --> H2[Undo, saving, replay] & A2[Training data]
  U[Undo & human edits] --> H3[Fix mistakes] & A3[Negative feedback]
  E[Eval tasks + checkers] --> H4[End-to-end tests,<br/>student exercises] & A4[Benchmark & reward]
  D[Deterministic engine] --> H5[Reliable tests, CLI] & A5[Reproducible RL environment]
  classDef human fill:#e8f1ff,stroke:#4a7bd0
  classDef agent fill:#eaf7ea,stroke:#3a9a3a
  class H1,H2,H3,H4,H5 human
  class A1,A2,A3,A4,A5 agent
```

## Milestones

Each one has an exit test. Don't start the next until it passes.

### M0: Workspace ✅

Monorepo, strict TypeScript, tests, lint, Turbo, enforced layers, CI ([ADR 0001](../adr/0001-monorepo-and-tooling.md)).

### M1: Core and editor shell (the tutorial)

```mermaid
flowchart LR
  S2[2 geometry] --> S3[3 doc-model] --> S4[4 ops] --> S5[5 engine] --> S5b[5½ hardening]:::added --> S6[6 CLI +<br/>arch tests] --> S7[7 recap]
  S7 --> S8[8 camera] --> S9[9 index +<br/>selection] --> S10[10 snapping] --> S11[11 tools] --> S12[12 editor] --> S13[13 renderer] --> S14[14 web app] --> S15[15 browser test] --> S16[16 recap]
  classDef added fill:#eaf7ea,stroke:#3a9a3a
```

✅ **Exit:** draw, select, move and undo in the browser; every checkpoint green. Track progress in [progress.md](../progress.md).

### M2: Drafting MVP

Broken into steps 17–31 in the [Part 3 plan](part-3-plan.md): a behavioural replica of desktop CAD drafting ([ADR 0015](../adr/0015-familiar-workflow-own-identity.md)), measured by a parity corpus, built on a command runtime ([ADR 0016](../adr/0016-commands-as-input-scripts.md)) and system variables ([ADR 0017](../adr/0017-system-variables.md)).

| Area | What | Decision |
|---|---|---|
| Model | DXF-shaped: tables, blocks, spaces | [0002](../adr/0002-dxf-shaped-document-model.md) |
| Geometry | arcs, ellipses, bulge polylines, intersections, offset | [0004](../adr/0004-geometry-kernel.md) |
| Commands | registry + offset, trim, extend, fillet, chamfer, scale, stretch, array, break, join, explode | [0005](../adr/0005-command-registry.md) |
| Precision | ortho, polar tracking, snap tracking, more snaps | |
| Command line | aliases, prompts with `[options]` and `<defaults>`, history, Space repeats | [0015](../adr/0015-familiar-workflow-own-identity.md) |
| Workspace | ribbon, palettes (layers, properties), status-bar toggles, grips, drawing tabs, themes | [0015](../adr/0015-familiar-workflow-own-identity.md) |
| Inquiry and units | dist, area, list; architectural and surveyor units | |
| Online | installable offline web app, static deploy | |
| Rendering | WebGL behind the existing port | [0006](../adr/0006-webgl-renderer.md) |
| Saving | op log in IndexedDB, offline, no account | [0007](../adr/0007-local-first-persistence.md) |
| Files | DXF import and export | [0008](../adr/0008-file-formats.md) |
| Evals | one task + checker per new command | [agent-and-rl](agent-and-rl.md) |
| Entity store | decide bucketed vs persistent map: a commit copies the entities object (≈50 ms at 100k, [Step 5½](../05b-hardening.md#known-limit-the-entity-container-is-copied-per-commit)); a per-segment index for huge polylines (≈6 ms per snap on a 100k-vertex contour, [Step 10](../10-snapping.md#4--big-polylines-stay-interactive)) | new ADR |

✅ **Exit:** a first-year drafting exercise drawn from scratch, saved, reopened, and exchanged as DXF.

### M3: Annotation and output

Text, **associative dimensions** ([0003](../adr/0003-associativity-in-transactions.md)), leaders, hatch with **draw-order overrides** ([0011](../adr/0011-draw-order.md)), blocks with attributes, layouts with scaled viewports, title blocks, PDF.

✅ **Exit:** a dimensioned, title-blocked drawing submitted as a PDF at scale.

### M4: Discipline packs

Mostly symbol libraries plus a few commands: mechanical and industrial → architecture → civil → others. Full list in [features.md](features.md).

✅ **Exit:** a typical course exercise per discipline can be completed.

### M5: Agent v0

Tools generated from the registry, YAML observation, every action logged as `actor: "agent"`, harness running the eval suite. The human accepts, edits or undoes proposals.

✅ **Exit:** a baseline score on the eval suite, reproducible from a seed.

### M6: Improving the agent

Harness iteration → SFT → preference learning → RL with verifiable rewards ([0009](../adr/0009-agent-improvement-order.md)).

✅ **Exit:** gains on held-out tasks with no regressions.

## When needed (not scheduled)

```mermaid
flowchart LR
  T[Static site<br/>local-first] -->|opt-in data upload,<br/>sync, sharing| S[Server + accounts<br/>Postgres log] -->|multi-user| C[Collaboration<br/>server-sequenced log]
  P[Parametric constraints] -.->|after M3| T
  W[DWG support] -.->|licensing ADR first| T
```

Collaboration uses a server-ordered log with ack/nack, not CRDTs, because CAD invariants span many entities.

## What changed from the first plan

| First plan | Now | Why |
|---|---|---|
| Server persistence early | Local-first in M2, server later | Offline, no accounts, static hosting |
| DXF late | DXF-shaped model + DXF I/O in M2 | Tables, blocks and spaces can't be retrofitted cheaply |
| Agent tools designed with the agent | Registry in M2, tools generated | The agent never falls behind the UI |
| Evals after the agent | Evals with every feature | Benchmark exists on day one |
| SVG for a long time | WebGL in M2 | Civil and architecture drawings reach 100k+ entities |
| YAML pane as a phase | Part of M5 | It is first the agent's observation |
