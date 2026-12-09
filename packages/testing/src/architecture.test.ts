import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * ARCHITECTURE TESTS: rules about the codebase itself.
 *
 * dependency-cruiser (`pnpm arch`) already enforces IMPORTS: the layer map, no Node built-ins and
 * no UI libraries in the core. It cannot see what code CALLS. These tests cover the rest of
 * "headless and deterministic": no clock, no randomness, no DOM. They also close the gap where a
 * new package that nobody added to LAYERS is silently never checked.
 */
const root = fileURLToPath(new URL("../../..", import.meta.url));
const cruiser = createRequire(import.meta.url)(join(root, ".dependency-cruiser.cjs")) as {
  forbidden: { name: string }[];
};

const PACKAGES = readdirSync(join(root, "packages"), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name);
/** CLAUDE.md: every package except `testing` is core, so headless and deterministic. */
const CORE = PACKAGES.filter((p) => p !== "testing");

/** Reading these makes a result depend on when, where or how often the code runs. */
const NONDETERMINISTIC: [RegExp, string][] = [
  [/\bDate\.now\s*\(/, "reads the clock (use the Clock port)"],
  [/\bnew Date\s*\(\s*\)/, "reads the clock (use the Clock port)"],
  [/\bperformance\.now\s*\(/, "reads the clock (use the Clock port)"],
  [/\bMath\.random\s*\(/, "uses randomness (use a port or a seed)"],
  [/\bcrypto\.(getRandomValues|randomUUID)\s*\(/, "uses randomness (use the IdGenerator port)"],
  [/\b(window|document|navigator|localStorage|sessionStorage)\s*[.[]/, "touches the browser"],
];
/** The one file whose JOB is to implement the clock and id ports for production. */
const ALLOWLIST = new Set(["packages/engine/src/adapters.ts"]);

/** Comments may legitimately MENTION Date.now(); only code counts. */
const stripComments = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const violations = (text: string): string[] =>
  NONDETERMINISTIC.filter(([re]) => re.test(stripComments(text))).map(
    ([re, why]) => `${why}: ${re}`,
  );

const isTestSupport = (rel: string) =>
  /\.(test|spec)\.tsx?$/.test(rel) || rel.includes("/testkit/");

const productionFiles = (pkg: string): string[] => {
  const dir = join(root, "packages", pkg, "src");
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.tsx?$/.test(f))
    .map((f) => relative(root, join(dir, f)))
    .filter((rel) => !isTestSupport(rel));
};

describe("architecture: the scanner itself", () => {
  it("flags clock, randomness and browser access", () => {
    expect(violations("export const t = () => Date.now();")).toHaveLength(1);
    expect(violations("const d = new Date();")).toHaveLength(1);
    expect(violations("const id = crypto.randomUUID();")).toHaveLength(1);
    expect(violations("const w = window.innerWidth;")).toHaveLength(1);
    expect(violations("const r = Math.random ();")).toHaveLength(1);
  });

  it("ignores comments and look-alikes", () => {
    expect(violations("/** never call Date.now() here */ export const x = 1;")).toEqual([]);
    expect(violations("// Math.random() would break replay\nexport const y = 2;")).toEqual([]);
    expect(violations('const url = "https://example.org"; const z = Math.random();')).toHaveLength(
      1,
    );
    expect(violations("const parsed = new Date(iso);")).toEqual([]); // a pure conversion
    expect(violations("const myDocument = { window: 1 };")).toEqual([]);
  });
});

describe("architecture: every package is covered", () => {
  it.each(PACKAGES)("packages/%s is in the layer map of .dependency-cruiser.cjs", (pkg) => {
    expect(
      cruiser.forbidden.some((r) => r.name === `layer-${pkg}`),
      `add "${pkg}" to LAYERS in .dependency-cruiser.cjs, or pnpm arch never checks its imports`,
    ).toBe(true);
  });
});

describe("architecture: the core is deterministic", () => {
  it.each(CORE)("@cadweb/%s never reads the clock, randomness or the browser", (pkg) => {
    for (const rel of productionFiles(pkg)) {
      if (ALLOWLIST.has(rel)) continue;
      expect(violations(readFileSync(join(root, rel), "utf8")), rel).toEqual([]);
    }
  });
});
