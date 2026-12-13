/**
 * Architecture guardrails. Run with `pnpm arch`; CI fails on any "error".
 *
 * The layer map is the single place that says which workspace package may import which.
 * Arrows only point downwards:
 *
 *   geometry <- doc-model <- ops <- engine <- editor <- renderer <- apps/*
 *   geometry <- view <------------------------------------'
 *
 * Adding a package: add it to LAYERS (and to HEADLESS if it must stay UI-free and deterministic).
 * Test support is exempt from the layer map: test files and `src/testkit/` folders may use
 * @cadweb/testing and dev dependencies. Production code may never import a testkit.
 */

/** package -> packages its non-test source may import. */
const LAYERS = {
  geometry: [],
  "doc-model": ["geometry"],
  ops: ["doc-model", "geometry"],
  engine: ["ops", "doc-model", "geometry"],
  testing: ["engine", "ops", "doc-model", "geometry"],
  view: ["geometry"],
  commands: ["engine", "ops", "doc-model", "geometry"],
  evals: ["commands", "engine", "ops", "doc-model", "geometry"],
  editor: ["commands", "engine", "ops", "doc-model", "geometry", "view"],
  renderer: ["editor", "view", "doc-model", "geometry"],
};

/** Layers that must never know about the browser, UI frameworks or Node-only APIs. */
const HEADLESS = Object.keys(LAYERS).filter((p) => p !== "testing");

const TEST_FILE = ["\\.(test|spec)\\.tsx?$", "/src/testkit/"];
const ALL = Object.keys(LAYERS);
const alt = (xs) => xs.map((x) => x.replace(/[-]/g, "\\-")).join("|");

const layerRules = ALL.map((pkg) => {
  const forbidden = ALL.filter((p) => p !== pkg && !LAYERS[pkg].includes(p));
  return {
    name: `layer-${pkg}`,
    severity: "error",
    comment: `@cadweb/${pkg} may only import: ${LAYERS[pkg].join(", ") || "(nothing)"}`,
    from: { path: `^packages/${pkg}/src/`, pathNot: TEST_FILE },
    to: { path: `^packages/(${alt(forbidden)})/` },
  };
}).filter((r) => !r.to.path.endsWith("()/"));

module.exports = {
  forbidden: [
    ...layerRules,
    {
      name: "no-circular",
      severity: "error",
      comment: "Circular dependencies make layers meaningless.",
      from: {},
      to: { circular: true },
    },
    {
      name: "packages-never-import-apps",
      severity: "error",
      comment: "Apps are clients of the packages, never the other way round.",
      from: { path: "^packages/" },
      to: { path: "^apps/" },
    },
    {
      name: "headless-no-node-builtins",
      severity: "error",
      comment: "Core layers stay headless and portable: no Node built-ins (fs, path, crypto...).",
      from: { path: `^packages/(${alt(HEADLESS)})/src/`, pathNot: TEST_FILE },
      to: { dependencyTypes: ["core"] },
    },
    {
      name: "headless-no-ui",
      severity: "error",
      comment: "Core layers stay headless: no React, no DOM or GPU rendering libraries.",
      from: { path: `^packages/(${alt(HEADLESS)})/src/`, pathNot: TEST_FILE },
      to: { path: "node_modules/(react|react-dom|pixi\\.js|@pixi|three)/" },
    },
    {
      name: "testing-only-from-tests",
      severity: "error",
      comment: "@cadweb/testing is test support: only test files may import it.",
      from: { path: "^(packages|apps)/[^/]+/src/", pathNot: [...TEST_FILE, "^packages/testing/"] },
      to: { path: "^packages/testing/" },
    },
    {
      name: "no-testkit-in-production",
      severity: "error",
      comment: "A testkit is test support: only tests and other testkits may import it.",
      from: { path: "^(packages|apps)/[^/]+/src/", pathNot: TEST_FILE },
      to: { path: "/src/testkit/" },
    },
    {
      name: "not-to-dev-dep",
      severity: "error",
      comment: "Production code must not import a devDependency (it would be missing at runtime).",
      from: { path: "^(packages|apps)/[^/]+/src/", pathNot: [...TEST_FILE, "^packages/testing/"] },
      to: { dependencyTypes: ["npm-dev"], dependencyTypesNot: ["type-only"] },
    },
    {
      name: "no-unresolvable",
      severity: "error",
      comment: "An import that cannot be resolved is a typo or a missing dependency.",
      from: {},
      to: { couldNotResolve: true },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    exclude: { path: "(^|/)(dist|coverage|\\.turbo)/" },
    parser: "swc",
    tsPreCompilationDeps: true,
    combinedDependencies: true,
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default", "types"],
      extensions: [".ts", ".tsx", ".js", ".mjs", ".cjs", ".json"],
      mainFields: ["module", "main", "types", "typings"],
    },
    reporterOptions: { text: { highlightFocused: true } },
  },
};
