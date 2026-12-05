# Agent, harness and RL

The agent arrives in M5 and is improved in M6. The groundwork starts in M2: the command registry, the log fields and the eval tasks.

## The agent loop

```mermaid
flowchart LR
  task[Task<br/><i>instruction + start drawing</i>] --> agent((Agent))
  agent -->|tool call| reg[Command registry]
  reg --> eng[Engine]
  eng --> log[(Op log<br/>actor: agent)]
  eng --> obs[Observation<br/><i>YAML view + image</i>]
  obs --> agent
  eng --> check{Checker}
  check -->|pass / score| reward[Reward & eval score]
  human([Human]) -->|accept · edit · undo| eng
```

- **Actions** are generated from the command registry ([ADR 0005](../adr/0005-command-registry.md)): same validation and errors as a human.
- **Observations** are a structured text view of the drawing plus an optional image. Large drawings are summarised and queried, not dumped.
- **Every action** is logged and undoable like a human one.

## How the agent gets better

```mermaid
flowchart LR
  E[0 · Eval suite<br/>tasks + checkers] --> H[1 · Harness<br/>prompts · observations<br/>tools · planning]
  H --> S[2 · SFT<br/>good trajectories]
  S --> P[3 · Preferences<br/>accepted vs undone]
  P --> R[4 · RL<br/>verifiable rewards]
  H & S & P & R -.->|measured on<br/>held-out tasks| E
```

Move right only when the current step plateaus ([ADR 0009](../adr/0009-agent-improvement-order.md)). RL is only as good as its reward and its tasks, which is why the eval suite comes first.

## Eval tasks

A task is data; a checker is a pure function that looks at the **result**, not the steps, so any correct way of drawing passes.

```yaml
id: mech/flange-6-holes
discipline: mechanical
difficulty: 2
start: empty                 # or a DXF / op-log fixture
instruction: >
  Draw a flange: outer diameter 120 mm, bore 40 mm, six 10 mm holes
  equally spaced on a 90 mm pitch circle, centred at the origin.
checker: flange              # (drawing, params) => { pass, score, reasons }
params: { od: 120, bore: 40, holes: 6, holeD: 10, pcd: 90 }
tolerance: 0.01
```

```mermaid
flowchart LR
  F[New command<br/>e.g. fillet] --> T[+ eval task<br/>that needs it]
  T --> C[+ checker<br/>with sabotage test]
  C --> U1[End-to-end test now]
  C --> U2[Student exercise mode]
  C --> U3[Agent benchmark · M5]
  C --> U4[RL reward · M6]
```

Rules: every M2–M4 command ships with a task; tasks are split into **train** and **held-out** from day one; a nearly correct drawing must fail its checker.

## What the log must record

The tutorial's transaction record already has these; M2 adds the rest. They cannot be recovered later.

```mermaid
classDiagram
  class TransactionRecord {
    txId · drawingId · sessionId
    command · args
    actor · source · clientTs
    ops (with inverses)
    ── added in M2 ──
    seq
    docHashBefore · docHashAfter
    undoes
    episodeId · taskId
    agent: model, harness, prompt, toolCallId
    proposal: accepted | edited | rejected
    appVersion · schemaVersion
  }
```

| New field | Why |
|---|---|
| `seq` | total order within a drawing |
| `docHashBefore/After` | verify replay; identify states across languages |
| `undoes` | makes "undone within N seconds" a query |
| `episodeId`, `taskId` | group actions; link to an eval task |
| `agent` | which model, harness and prompt acted |
| `proposal` | the human's reaction to an agent proposal |
| `appVersion`, `schemaVersion` | replay old logs with the right code |

Derived later, not stored: time to next action, undone within N seconds, edited by a human afterwards, checker result.

## Data and consent

```mermaid
flowchart LR
  D[Drawing log<br/>on the device] -->|default| K[Stays local]
  D -->|opt-in, revocable| U[Upload<br/>identifying text stripped] --> T[(Training data<br/>with per-run record)]
```

## The environment

`@cadweb/env`: `reset(task, seed)`, `step(action)`, `observe()`, `reward()`. Exposed to Python by `apps/env-server`. Deterministic: same seed and actions → same log → same hashes, checked by golden fixtures in both languages.
