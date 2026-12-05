# ADR 0001: Monorepo and tooling

- **Status:** accepted (2026-12-04)

## Decision

- **pnpm workspaces**, strict `node_modules`: a package can only import what it declares.
- **Just-in-time internal packages**: `exports` point at `src/index.ts`; Vitest, tsx and Vite compile on the fly. No build step for libraries.
- **Turbo** runs `test`, `typecheck` and `build` per package with caching, so the suite stays fast as packages multiply.
- **TypeScript 7** in strict mode with `noUncheckedIndexedAccess`; each package has its own `tsconfig.json` extending `tsconfig.base.json`. Only `apps/web` gets DOM and JSX types.
- **Vitest + fast-check** for example, property, differential and fuzz tests. The root `vitest.config.ts` lists all workspaces as projects, so `pnpm vitest run <file>` works from the root.
- **Biome** for lint and format (Markdown excluded, so the docs are never reflowed).
- **dependency-cruiser** enforces the layer map (`pnpm arch`). It parses with SWC because TypeScript 7.0 does not expose the compiler API it needs. Switch back to the TypeScript parser once on TS 7.1+ and remove `@swc/core`.

## Consequences

- Adding a package means adding it to `LAYERS` in `.dependency-cruiser.cjs`. An unlisted package is not layer-checked.
- The Step 6 `architecture.test.ts` also checks determinism (no `Date.now`, `Math.random`, DOM globals), which dependency-cruiser cannot see. Both stay.
