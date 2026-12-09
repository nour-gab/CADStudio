import { fixedClock, sequentialIds } from "../adapters";
import { Engine, type EngineOptions } from "../engine";

/**
 * An engine for tests, the CLI and examples: predictable ids ("id-00000001", ...) and a fixed clock,
 * unless overridden. Production code cannot import this (`pnpm arch` forbids testkits there),
 * so it must pass real adapters (uuidV7Ids, systemClock) explicitly.
 */
export const createTestEngine = (opts: Partial<EngineOptions> = {}): Engine =>
  new Engine({ ids: sequentialIds(), clock: fixedClock(), ...opts });
