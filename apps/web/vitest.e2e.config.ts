import { defineConfig } from "vitest/config";

/**
 * End-to-end tests only (`pnpm e2e`): a real browser on the production build. Kept out of
 * `pnpm test`, which must stay fast and hermetic; CI runs both.
 */
export default defineConfig({
  test: {
    include: ["e2e/**/*.e2e.ts"],
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
