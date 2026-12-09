# cadweb

Browser 2D CAD editor for engineering students (no 3D), built as a headless TypeScript core plus thin clients. Priority order: 2D editor, then an agent using the editor's own tools, then improving the agent (harness and evals, then SFT, preferences, RL). Built step by step: tutorial `docs/00-start-here.md` is milestone M1; the plan is in `docs/design/roadmap.md`, decisions in `docs/adr/`.

## Rules

- Every change to a drawing is an invertible Operation that goes through the engine. No client mutates documents directly.
- Core packages (`packages/*` except `testing`) are headless and deterministic: no DOM, React, Node built-ins, `Date.now`, `Math.random`. Clock and randomness come in through ports.
- Respect the layer map in `.dependency-cruiser.cjs`. A new package must be added to `LAYERS`.
- `@cadweb/testing` is only imported from test files.
- Zod schemas are the single source of truth for data shapes (later exported as JSON Schema for `services/agent`).
- Every number in a schema goes through `NumSchema` (−0 → +0, so hashes match across languages). New schemas are `z.strictObject`.
- Commands are declared with `defineCommand` (Zod args, validated before anything runs). Errors are `OpError` with a code and field path.
- Production code passes real `ids` and `clock` to `new Engine`; tests use `createTestEngine` from `@cadweb/engine/testkit`.
- Follow the code in `docs/` for the step being built; don't jump ahead to later steps. The tutorial from Step 6 on predates Step 5½: apply the table in `docs/05b-hardening.md#api-changes-for-steps-6-and-later`. Read the step's "In this repo" boxes: package.json files already exist (never replace them, only add). Tick the step in `docs/progress.md` when its checkpoint is green.
- From M2: every command is declared in the command registry (ADR 0005) and ships with an eval task and checker.
- Record new architecture decisions as an ADR in `docs/adr/`. In docs, prefer Mermaid diagrams over long prose (check they parse).
- Don't reformat `docs/*.md` (Markdown is excluded from Biome on purpose).

## Commands

- `pnpm check`: lint + arch + typecheck + test (what CI runs)
- `pnpm vitest run <path>`: single file or package
- `pnpm --filter @cadweb/<pkg> add <dep>`: add a dependency (quote `"@cadweb/x@workspace:*"` in zsh)
