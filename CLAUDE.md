# cadweb

Browser 2D CAD editor built as a headless TypeScript core plus thin clients; later an agent and RL research on the op log. Built step by step following `docs/00-start-here.md`.

## Rules

- Every change to a drawing is an invertible Operation that goes through the engine. No client mutates documents directly.
- Core packages (`packages/*` except `testing`) are headless and deterministic: no DOM, React, Node built-ins, `Date.now`, `Math.random`. Clock and randomness come in through ports.
- Respect the layer map in `.dependency-cruiser.cjs`. A new package must be added to `LAYERS`.
- `@cadweb/testing` is only imported from test files.
- Zod schemas are the single source of truth for data shapes (later exported as JSON Schema for `services/agent`).
- Follow the code in `docs/` for the step being built; don't jump ahead to later steps.
- Don't reformat `docs/*.md` (Markdown is excluded from Biome on purpose).

## Commands

- `pnpm check`: lint + arch + typecheck + test (what CI runs)
- `pnpm vitest run <path>`: single file or package
- `pnpm --filter @cadweb/<pkg> add <dep>`: add a dependency (quote `"@cadweb/x@workspace:*"` in zsh)
