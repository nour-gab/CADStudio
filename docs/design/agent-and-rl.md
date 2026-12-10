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
- **Observations** are a structured text view of the drawing plus an optional image. Large drawings are summarised and queried, not dumped. Spatial queries return ids in draw order ([ADR 0011](../adr/0011-draw-order.md)), so the same drawing always gives the same observation.
- **Every action** is logged and undoable like a human one.
- **Human sessions are agent-shaped data.** A tool's clicks go into the command unchanged ([ADR 0012](../adr/0012-commands-carry-picked-points.md)), so a student's rectangle logs exactly the `rectangle.create {a, b}` an agent would call: human logs become SFT trajectories without translation. Commands take the points to line up (`move {from, to}`), so the agent never does the addition LLMs get wrong.
- **Picks** ([ADR 0013](../adr/0013-log-how-points-were-picked.md)): every record says how each point argument was obtained (snapped to an endpoint of `id-7`, typed, free). Human trajectories carry intent, not just coordinates, and an agent's actions can carry picks too.
- **Reproducible episodes**: the Editor fuzz checks that the same input events give the same log, hash for hash ([Step 12](../12-editor-facade.md#4--what-the-full-length-fuzz-found)).
- **Only edits are logged**: panning, zooming, resizing and fitting never produce a record, property-tested at the UI controller ([Step 14](../14-web-app.md#2--what-the-node-tests-prove)). Human trajectories contain decisions, not camera noise.
- **Image observations** are `renderSvg(buildScene(...))`: a pure function of the state, never of how the user got there (the scene cache is invisible, property-tested), with coordinates clipped to the screen at any scale ([ADR 0014](../adr/0014-scene-identity-and-screen-clipping.md)). Same state, same bytes.
- **Dry runs**: the same function that previews a tool gesture ([Step 11](../11-tools.md#2--previews-are-dry-runs)) can show the agent what a command *would* change before it commits.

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

Log record **v1** has been in place since [Step 5½](../05b-hardening.md#8--log-record-v1-and-the-incremental-hash). Two fields are still to come.

```mermaid
classDiagram
  class TransactionRecord_v1 {
    ✅ txId · seq · drawingId · sessionId
    ✅ command · args (validated)
    ✅ actor (type, id, version) · source · clientTs
    ✅ ops (with inverses)
    ✅ hashBefore · hashAfter
    ✅ undoes · redoes
    ✅ episodeId · taskId
    ✅ meta (harness, prompt, toolCallId…)
    ✅ logVersion · schemaVersion
    ⏳ proposal: accepted | edited | rejected  (M5)
    ⏳ appVersion  (M2, with persistence)
  }
```

| Field | Why | Status |
|---|---|---|
| `seq` | total order within a drawing | ✅ |
| `hashBefore/After` | verify replay and restore; identify states across languages | ✅ incremental, 0.01 ms per commit |
| `undoes` / `redoes` | makes "undone within N seconds" a query | ✅ |
| `episodeId`, `taskId` | group actions; link to an eval task | ✅ engine options |
| `actor.version` + `meta` | which model, harness and prompt acted | ✅ |
| `proposal` | the human's reaction to an agent proposal | ⏳ M5 |
| `appVersion` | replay old logs with the right code | ⏳ M2 |

Derived later, not stored: time to next action, undone within N seconds, edited by a human afterwards, checker result.

## Data and consent

```mermaid
flowchart LR
  D[Drawing log<br/>on the device] -->|default| K[Stays local]
  D -->|opt-in, revocable| U[Upload<br/>identifying text stripped] --> T[(Training data<br/>with per-run record)]
```

## The environment

`@cadweb/env`: `reset(task, seed)`, `step(action)`, `observe()`, `reward()`. Exposed to Python by `apps/env-server`. Deterministic: same seed and actions → same log → same hashes, checked by golden fixtures in both languages.
