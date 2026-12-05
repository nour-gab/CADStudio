# Step 1: Workspace and tooling

**Goal:** an empty but strict project where `pnpm test`, `pnpm typecheck` and `pnpm lint` all work. We spend time here because every later step relies on this feedback loop.

## The ideas

**Monorepo with pnpm workspaces.** One repository, many small packages (`geometry`, `doc-model`, `ops`, `engine`...). Each package has a single job and a public entry point. Packages depend on each other through the workspace, so changing `geometry` is instantly visible to `engine` without publishing anything. pnpm is fast and keeps `node_modules` strict: a package can only import what it declared as a dependency.

**"Just-in-time" internal packages.** We will not compile each package. Each package's `package.json` points `exports` straight at its TypeScript source (`./src/index.ts`), and the tools that consume it (Vitest, tsx, later Vite) compile on the fly. Fewer moving parts, no stale build output.

**Strict TypeScript.** Strict mode plus `noUncheckedIndexedAccess` forces you to handle "this array/object lookup might be `undefined`". That single flag prevents a whole class of bugs in geometry code.

**Vitest** runs the tests, **fast-check** generates random test data (property testing, Step 2), **Biome** is one fast tool for linting and formatting, and **tsx** runs TypeScript files directly (we use it for the CLI).

## 1.1 Install the prerequisites (CachyOS / Arch)

```bash
sudo pacman -S --needed git nodejs pnpm
node -v     # should be v22 or newer
pnpm -v
```

## 1.2 Create the project

```bash
mkdir cadweb && cd cadweb
mkdir -p apps packages
```

```text
$ git init
```

(If Git later complains that it does not know who you are, run `git config --global user.name "Your Name"` and `git config --global user.email "you@example.com"` once.)

Tell pnpm where the packages live:

**`pnpm-workspace.yaml`**

```yaml
packages:
  - "apps/*"
  - "packages/*"
```

The root `package.json` holds the scripts you will run all the time. `"private": true` stops you from accidentally publishing the root, and `"type": "module"` makes every `.js/.ts` file an ES module.

**`package.json`**

```json
{
  "name": "cadweb",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "vitest run",
    "test:watch": "vitest",
    "typecheck": "tsc --noEmit",
    "lint": "biome check .",
    "format": "biome check --write ."
  }
}
```

Keep build output and dependencies out of Git:

**`.gitignore`**

```
node_modules
dist
*.log
```

## 1.3 Install the dev tools

The `-D` flag means "development dependency" and `-w` means "at the workspace root" (pnpm refuses to add things to the root without it, to protect you from mistakes):

```text
$ pnpm add -Dw typescript vitest fast-check @biomejs/biome tsx @types/node
  Content-addressable store is at: /root/.local/share/pnpm/store/v11
  Virtual store is at:             node_modules/.pnpm
devDependencies:
+ @biomejs/biome 2.6.8
+ @types/node 26.6.6
+ fast-check 4.10.2
+ tsx 4.23.15
+ typescript 7.0.2
+ vitest 5.1.0
Error: ERR_PNPM_IGNORED_BUILDS
  × adding a new package
  ╰─▶ Ignored build scripts: esbuild@0.28.2
  help: Run "pnpm approve-builds" to pick which dependencies should be allowed
        to run scripts.
```

**You will probably see an error here** about _ignored build scripts_. That is expected: recent pnpm versions refuse to run install scripts of dependencies until you approve them. `esbuild` (used by Vitest and tsx) needs its script to download its native binary. Approve it:

```text
$ pnpm approve-builds esbuild
.../esbuild@0.28.2/node_modules/esbuild postinstall$ node install.js
.../esbuild@0.28.2/node_modules/esbuild postinstall: Done
```

(If your pnpm version opens an interactive prompt instead, select `esbuild` with the space bar and press Enter. Older pnpm versions may not block build scripts at all, in which case you will not see the error and can skip this.)

pnpm records your decision in your workspace config. In this version it is `pnpm-workspace.yaml`; older versions write it into `package.json`. Look at what it added:

```text
$ cat pnpm-workspace.yaml
packages:
  - "apps/*"
  - "packages/*"
allowBuilds:
  esbuild: true
```

```text
$ pnpm install
```

Confirm the tools work:

```text
$ pnpm exec vitest --version
vitest/5.1.0 linux-x64 node-v22.23.5
```

## 1.4 Configure TypeScript, Vitest and Biome

`tsconfig.json`: one config for the whole repo. `noEmit` because we never compile to disk, we only type-check. `lib` has **no DOM** on purpose: our core must not touch browser globals.

**`tsconfig.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "lib": ["ES2022"],
    "types": ["node"],
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "isolatedModules": true,
    "verbatimModuleSyntax": true,
    "skipLibCheck": true,
    "noEmit": true
  },
  "include": ["packages/*/src", "apps/*/src", "vitest.config.ts"]
}
```

`vitest.config.ts`: run every `*.test.ts` file under `packages/*/src` and `apps/*/src`.

**`vitest.config.ts`**

```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/src/**/*.test.ts", "apps/*/src/**/*.test.ts"],
  },
});
```

`biome.json`: 2-space indentation, double quotes, the recommended lint rules, and it respects `.gitignore`.

**`biome.json`**

```json
{
  "$schema": "https://biomejs.dev/schemas/2.6.8/schema.json",
  "vcs": { "enabled": true, "clientKind": "git", "useIgnoreFile": true },
  "files": { "ignoreUnknown": false, "includes": ["**", "!pnpm-lock.yaml"] },
  "formatter": { "enabled": true, "indentStyle": "space", "indentWidth": 2, "lineWidth": 100 },
  "linter": { "enabled": true, "rules": { "preset": "recommended" } },
  "javascript": { "formatter": { "quoteStyle": "double" } },
  "assist": { "enabled": true, "actions": { "source": { "organizeImports": "on" } } }
}
```

## 1.5 A smoke test

Before writing real code, prove the loop works with the smallest possible test. We put it in the `geometry` folder because that is where we are going next.

**`packages/geometry/src/smoke.test.ts`**

```ts
import { expect, it } from "vitest";

it("toolchain works", () => {
  expect(1 + 1).toBe(2);
});
```

Run all three checks:

```text
$ pnpm test
✓ packages/geometry/src/smoke.test.ts (1 test)
Test Files 1 passed (1)
Tests 1 passed (1)
```

```text
$ pnpm typecheck
$ tsc --noEmit
```

```text
$ pnpm lint
$ biome check .
Checked 6 files in 5ms. No fixes applied.
```

If `lint` complains about formatting, run `pnpm format` (it rewrites files into the standard style) and run `pnpm lint` again.

## 1.6 Commit

```bash
$ git add -A && git commit -m "chore: workspace tooling"
```

```text
$ git add -A && git commit -qm "chore: workspace tooling"
```

## Checkpoint

- `pnpm test` passes (1 test), `pnpm typecheck` and `pnpm lint` print no errors.
- You know what each tool is for.

Next: [Step 2: geometry →](02-geometry.md)
