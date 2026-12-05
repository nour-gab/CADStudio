# services/agent (placeholder, Phase 7+)

The Python side of the project: the agent, reward models and RL/RLHF experiments.

It plugs into seams the TypeScript core already has, so nothing there needs to change:

- **Contract:** the Zod schemas in `packages/doc-model` and `packages/ops` are exported as JSON Schema.
  This service generates its Python types from those files, never by hand.
- **Actions:** the agent emits the same operations and commands as a human, logged with `actor: "agent"`.
- **Data:** the append-only op log (with inverses, actor, source and transaction ids) is the dataset
  for SFT, DPO, reward modelling and RL.

Planned tooling when this starts: `uv` for environments, `ruff` and `pytest`, the same CI workflow.
