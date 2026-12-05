# services/agent (placeholder, M5 and M6)

The Python side: the evaluation harness, then training (SFT, preference learning, RL with verifiable rewards). Plan: [docs/design/agent-and-rl.md](../../docs/design/agent-and-rl.md).

It plugs into seams the TypeScript core already has; nothing there needs to change:

- **Environment:** drives the TypeScript engine through `apps/env-server` (JSON-RPC over stdio, batched). The engine stays the only implementation of CAD behaviour.
- **Tools:** generated from the command registry's JSON Schema, never hand-written.
- **Tasks and rewards:** the eval tasks and geometric checkers in `@cadweb/evals`, written alongside each CAD feature from M2.
- **Data:** the append-only op log, with the fields listed in the plan above.

Planned layout: `harness/`, `training/`, `schemas/` (generated). Tooling: `uv`, `ruff`, `pytest`, the same CI workflow.
