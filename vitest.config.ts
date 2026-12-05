import { defineConfig } from "vitest/config";

// Root config: lets you run `pnpm vitest run <path>` from the repo root across every workspace.
// `pnpm test` goes through Turbo instead, which runs each package's own `vitest run` with caching.
export default defineConfig({
  test: {
    projects: ["packages/*", "apps/*"],
  },
});
