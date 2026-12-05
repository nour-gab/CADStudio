# ADR 0001: Monorepo and tooling

**Status:** accepted · 2026-12-04 · M0

## Decision

```mermaid
flowchart LR
  code[Your change] --> biome[Biome<br/>lint + format] --> arch[dependency-cruiser<br/>layer rules] --> tsc[TypeScript 7<br/>strict, per package] --> vitest[Vitest + fast-check<br/>per package]
  turbo[Turbo: runs and caches per package] -.-> tsc & vitest
  ci[GitHub Actions = pnpm check + build] -.-> biome
```

- **pnpm workspaces:** strict `node_modules`; a package only imports what it declares.
- **Just-in-time packages:** `exports` points at `src/index.ts`; Vitest, tsx and Vite compile on the fly. No library build step.
- **Turbo** caches `test`, `typecheck`, `build` per package. A `transit` task makes a package's tests re-run when any package it depends on changes.
- **TypeScript 7**, strict, `noUncheckedIndexedAccess`. Each package has a `tsconfig.json` extending `tsconfig.base.json`; only `apps/web` gets DOM and JSX.
- **Vitest + fast-check.** The root `vitest.config.ts` lists every workspace, so `pnpm vitest run <file>` works from the root.
- **Biome** for lint and format. Markdown is excluded so docs are never reflowed.
- **dependency-cruiser** enforces the layer map. Test files and `src/testkit/` folders count as test support.

## Consequences

- A new package must be added to `LAYERS` in `.dependency-cruiser.cjs`, or it is not layer-checked.
- dependency-cruiser parses with SWC because TypeScript 7.0 lacks the compiler API it needs. On TS 7.1+, switch back and drop `@swc/core`.
- Step 6's `architecture.test.ts` also checks determinism (no clock, randomness, DOM), which dependency-cruiser can't see. Both stay.
