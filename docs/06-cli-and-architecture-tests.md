# Step 6: A CLI and architecture tests

**Goal:** (1) drive the engine by hand from a terminal, which proves it is truly headless and gives you a debugging tool you will use for months; (2) add **architecture tests** that fail the build when someone breaks the layering rules.

> **Roadmap note.** This repository already enforces the package layering with dependency-cruiser (`pnpm arch`, see [ADR 0001](adr/0001-monorepo-and-tooling.md)). Still write the architecture tests below: they also check determinism (no clock, randomness or DOM), which dependency-cruiser cannot see. The text-in, text-out `Session` is the seed of the agent environment (`@cadweb/env`, M5).

> **In this repo (after [Step 5½](05b-hardening.md#api-changes-for-steps-6-and-later)).** The code below is the original tutorial version. The repo's version ([`apps/cli/src/session.ts`](../apps/cli/src/session.ts), [`architecture.test.ts`](../packages/testing/src/architecture.test.ts)) keeps the ideas and changes three things, shown next.

### How this step was built in the repo

**1 · Two input forms, one path.** The shorthand is for humans; any registered command can also be called by name with JSON arguments, which is exactly the agent's tool call (M5).

```mermaid
flowchart LR
  H["line 0 0 10 0<br/><i>shorthand</i>"] --> F["createLine({a, b})"]
  A["line.create {&quot;a&quot;:[0,0], &quot;b&quot;:[10,0]}<br/><i>agent form · #N → real id</i>"] --> P["parseCommand(name, json)"]
  F & P --> V{Zod args valid?}
  V -->|no| E["error: INVALID r: Too small…<br/><i>code + field path, nothing changed</i>"]
  V -->|yes| EN[engine.execute] --> L[(log + hash chain)]
```

New session commands: `commands` (the registry with summaries), `layers`, and layer editing through the JSON form (`layer.create {"name": "walls"}`).

**2 · `replay` verifies, not just rebuilds.**

```mermaid
flowchart LR
  LOG[(log)] --> R1["replay(initial, records)<br/>plain re-application"] --> C{all equal?}
  LOG --> R2["Engine.restore(initial, records)<br/>checks seq · hashBefore · hashAfter<br/>rebuilds undo/redo"] --> C
  LIVE[live engine] --> C
  C -->|yes| OK["replay OK: N transactions verified"]
```

`log` prints each record's `hashAfter`, so you can watch an undo return to the exact previous hash.

**3 · Each guard checks what it can see.** The tutorial's test re-declared the layer map. Here dependency-cruiser stays the only owner of import rules, and the test covers what an import graph can't show.

```mermaid
flowchart TB
  subgraph DC["pnpm arch (dependency-cruiser): IMPORTS"]
    d1[layer map] & d2[no node: built-ins] & d3[no React / Pixi] & d4[unresolvable imports]
  end
  subgraph AT["architecture.test.ts: CALLS + coverage"]
    t1["no Date.now · new Date() · performance.now"] & t2["no Math.random · crypto.randomUUID"] & t3["no window · document · navigator · storage"] & t4["every packages/* is in LAYERS"]
  end
  SRC[core source files] --> DC & AT
```

Sabotage results (each file created, checked, then deleted):

| Broken on purpose | Caught by |
|---|---|
| `engine/src/oops.ts`: `Date.now()` | architecture test |
| `view/src/oops.ts`: `window.innerWidth` | architecture test |
| `ops/src/oops.ts`: `crypto.randomUUID()` | architecture test |
| `geometry` imports `../../doc-model/src` | `pnpm arch`: `layer-geometry` |
| `ops` imports `node:fs` | `pnpm arch`: `headless-no-node-builtins` |
| `import "react"` / `import("pixi.js")` in the core | `pnpm arch`: `no-unresolvable` (not even installed there) |
| new `packages/sketch` missing from `LAYERS` | architecture test: *add "sketch" to LAYERS…* |

The scanner is also unit-tested on its own (comments and look-alikes such as `new Date(iso)` or `https://` are not flagged), so it can't rot silently.

```mermaid
xychart-beta
  title "Tests after each step"
  x-axis ["Step 5", "Step 5½", "Step 6"]
  y-axis "tests" 0 --> 180
  bar [99, 143, 173]
```

## The ideas

**A text-in, text-out session.** `Session.run("line 0 0 10 0")` returns a string. It knows nothing about the terminal. That makes the whole CLI testable with plain strings (no mocking stdin/stdout), and later the _same_ idea becomes the sandbox in which an AI agent proposes changes and sees results.

**Short numbers for entities.** Real ids are long UUIDs, unfriendly to type. The session subscribes to the engine's commit events and gives each entity a short number (`#1`, `#2`...) the first time it sees it created. Because undoing a delete re-creates the _same_ id, the number stays stable.

**Architecture tests.** Layering rules ("geometry imports nothing", "the engine never touches the DOM or the clock") normally live in a wiki and erode one "quick import" at a time. A test that scans the source files makes the rules _executable_. Break a rule and CI goes red with a message that tells you exactly which file and which rule.

## 6.1 The CLI package

> **In this repo.** `apps/cli/package.json` already exists, with the same fields plus the `test` and `typecheck` scripts Turbo needs. Don't replace it. The dependencies below are already installed too.

**`apps/cli/package.json`**

```json
{
  "name": "@cadweb/cli",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "start": "tsx src/main.ts"
  }
}
```

```text
$ pnpm --filter @cadweb/cli add @cadweb/engine@workspace:* @cadweb/doc-model@workspace:* @cadweb/ops@workspace:* @cadweb/geometry@workspace:*
```

The session: parse a line, call a command, format the result. All errors become friendly `error: ...` strings instead of crashes.

**`apps/cli/src/session.ts`**

```ts
import { createDrawing, type Drawing, type Entity, hashDrawing } from "@cadweb/doc-model";
import {
  type Clock,
  type Command,
  copyEntities,
  createCircle,
  createLine,
  createRectangle,
  deleteEntities,
  Engine,
  type IdGenerator,
  memorySink,
  mirrorEntities,
  moveEntities,
  replay,
  rotateEntities,
} from "@cadweb/engine";

export const HELP = `commands:
  line x1 y1 x2 y2          circle x y r            rect x y width height
  move N dx dy              rotate N degrees [cx cy]
  mirror N x1 y1 x2 y2      copy N dx dy            delete N
  undo   redo               list   log   hash   replay   help   quit
  (N is the entity number shown by "list", e.g. 1 or #1)`;

const fmt = (n: number): string => String(Number(n.toFixed(3)));
const pt = (p: readonly [number, number]): string => `(${fmt(p[0])}, ${fmt(p[1])})`;

const describe = (e: Entity): string => {
  switch (e.type) {
    case "line":
      return `line     ${pt(e.a)} -> ${pt(e.b)}`;
    case "circle":
      return `circle   centre ${pt(e.c)} r=${fmt(e.r)}`;
    case "polyline":
      return `polyline ${e.closed ? "closed" : "open"}, ${e.pts.length} points`;
  }
};

/**
 * A text-in, text-out wrapper around the Engine. Keeping it free of readline/stdout makes it
 * testable, and later the same idea becomes the agent's sandbox.
 */
export class Session {
  readonly engine: Engine;
  readonly #initial: Drawing;
  readonly #sink = memorySink();
  readonly #aliasToId = new Map<number, string>();
  readonly #idToAlias = new Map<string, number>();

  constructor(opts: { ids: IdGenerator; clock: Clock }) {
    this.#initial = createDrawing(opts.ids.next());
    this.engine = new Engine({
      drawing: this.#initial,
      ids: opts.ids,
      clock: opts.clock,
      sink: this.#sink,
      source: "cli",
    });
    // Give every entity a short number the first time we see it created.
    this.engine.subscribe(({ record }) => {
      for (const { op } of record.ops) {
        if (op.t === "entity.create" && !this.#idToAlias.has(op.entity.id)) {
          const n = this.#aliasToId.size + 1;
          this.#aliasToId.set(n, op.entity.id);
          this.#idToAlias.set(op.entity.id, n);
        }
      }
    });
  }

  /** Run one line of input and return what to print. Never throws. */
  run(input: string): string {
    const [name, ...rest] = input.trim().split(/\s+/);
    if (!name) return "";
    try {
      return this.#dispatch(name.toLowerCase(), rest);
    } catch (e) {
      return `error: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  #nums(args: string[], count: number, usage: string): number[] {
    if (args.length < count) throw new Error(`usage: ${usage}`);
    return args.slice(0, count).map((a) => {
      const n = Number(a);
      if (!Number.isFinite(n)) throw new Error(`expected a number, got "${a}"`);
      return n;
    });
  }

  #entity(token: string | undefined, usage: string): string {
    if (!token) throw new Error(`usage: ${usage}`);
    const n = Number(token.replace(/^#/, ""));
    const id = this.#aliasToId.get(n);
    if (!id) throw new Error(`no entity "${token}" (try "list")`);
    return id;
  }

  #exec(command: Command, label: string): string {
    this.engine.execute(command);
    return `ok: ${label}`;
  }

  #dispatch(name: string, a: string[]): string {
    switch (name) {
      case "line": {
        const [x1, y1, x2, y2] = this.#nums(a, 4, "line x1 y1 x2 y2") as [
          number,
          number,
          number,
          number,
        ];
        return this.#exec(createLine({ a: [x1, y1], b: [x2, y2] }), "line");
      }
      case "circle": {
        const [x, y, r] = this.#nums(a, 3, "circle x y r") as [number, number, number];
        return this.#exec(createCircle({ c: [x, y], r }), "circle");
      }
      case "rect": {
        const [x, y, w, h] = this.#nums(a, 4, "rect x y width height") as [
          number,
          number,
          number,
          number,
        ];
        return this.#exec(createRectangle({ origin: [x, y], width: w, height: h }), "rectangle");
      }
      case "move": {
        const id = this.#entity(a[0], "move N dx dy");
        const [dx, dy] = this.#nums(a.slice(1), 2, "move N dx dy") as [number, number];
        return this.#exec(moveEntities({ ids: [id], delta: [dx, dy] }), "moved");
      }
      case "rotate": {
        const id = this.#entity(a[0], "rotate N degrees [cx cy]");
        const [deg] = this.#nums(a.slice(1), 1, "rotate N degrees [cx cy]") as [number];
        const about =
          a.length >= 4
            ? (this.#nums(a.slice(2), 2, "rotate N degrees [cx cy]") as [number, number])
            : [0, 0];
        return this.#exec(
          rotateEntities({
            ids: [id],
            angle: (deg * Math.PI) / 180,
            about: about as [number, number],
          }),
          "rotated",
        );
      }
      case "mirror": {
        const id = this.#entity(a[0], "mirror N x1 y1 x2 y2");
        const [x1, y1, x2, y2] = this.#nums(a.slice(1), 4, "mirror N x1 y1 x2 y2") as [
          number,
          number,
          number,
          number,
        ];
        return this.#exec(
          mirrorEntities({ ids: [id], lineA: [x1, y1], lineB: [x2, y2] }),
          "mirrored",
        );
      }
      case "copy": {
        const id = this.#entity(a[0], "copy N dx dy");
        const [dx, dy] = this.#nums(a.slice(1), 2, "copy N dx dy") as [number, number];
        return this.#exec(copyEntities({ ids: [id], delta: [dx, dy] }), "copied");
      }
      case "delete": {
        const id = this.#entity(a[0], "delete N");
        return this.#exec(deleteEntities({ ids: [id] }), "deleted");
      }
      case "undo":
        return this.engine.undo() ? "ok: undone" : "nothing to undo";
      case "redo":
        return this.engine.redo() ? "ok: redone" : "nothing to redo";
      case "list": {
        const lines = [...this.#aliasToId.entries()]
          .filter(([, id]) => this.engine.doc.entities[id])
          .map(([n, id]) => `#${n}  ${describe(this.engine.doc.entities[id] as Entity)}`);
        return lines.length ? lines.join("\n") : "(empty drawing)";
      }
      case "log":
        return this.#sink.records.length
          ? this.#sink.records
              .map((r, i) => `${i + 1}. ${r.command} [${r.source}] ${r.ops.length} op(s)`)
              .join("\n")
          : "(log is empty)";
      case "hash":
        return hashDrawing(this.engine.doc);
      case "replay": {
        const rebuilt = replay(this.#initial, this.#sink.records);
        const same = hashDrawing(rebuilt) === hashDrawing(this.engine.doc);
        return same
          ? `replay OK: rebuilt the drawing from ${this.#sink.records.length} logged transactions (hash ${hashDrawing(rebuilt)})`
          : "replay MISMATCH: this is a bug";
      }
      case "help":
        return HELP;
      default:
        return `unknown command "${name}" (try "help")`;
    }
  }
}
```

The tiny terminal wrapper (the only file that touches `readline` and `console`). Here we use the real adapters: UUIDv7 ids and the system clock.

**`apps/cli/src/main.ts`**

```ts
import { createInterface } from "node:readline";
import { systemClock, uuidV7Ids } from "@cadweb/engine";
import { HELP, Session } from "./session";

const session = new Session({ ids: uuidV7Ids(), clock: systemClock });
const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: "cad> " });

console.log(`cadweb headless engine. Type "help" for commands.\n${HELP}\n`);
rl.prompt();
rl.on("line", (line) => {
  if (["quit", "exit"].includes(line.trim().toLowerCase())) return rl.close();
  const out = session.run(line);
  if (out) console.log(out);
  rl.prompt();
});
rl.on("close", () => process.exit(0));
```

The tests drive the session with scripts of commands, which reads like a user story. The `replay` test is the important one: eight different operations, including undo and redo, and the log must rebuild the exact drawing.

**`apps/cli/src/session.test.ts`**

```ts
import { fixedClock, sequentialIds } from "@cadweb/engine";
import { describe, expect, it } from "vitest";
import { Session } from "./session";

const newSession = () => new Session({ ids: sequentialIds(), clock: fixedClock() });

/** Run several lines and return the outputs, so a whole "user session" reads like a script. */
const script = (s: Session, ...lines: string[]) => lines.map((l) => s.run(l));

describe("cli session", () => {
  it("draws and lists entities", () => {
    const s = newSession();
    expect(script(s, "line 0 0 10 0", "circle 5 5 2", "rect 0 0 4 3")).toEqual([
      "ok: line",
      "ok: circle",
      "ok: rectangle",
    ]);
    expect(s.run("list")).toBe(
      [
        "#1  line     (0, 0) -> (10, 0)",
        "#2  circle   centre (5, 5) r=2",
        "#3  polyline closed, 4 points",
      ].join("\n"),
    );
  });

  it("moves, undoes and redoes", () => {
    const s = newSession();
    script(s, "line 0 0 10 0", "move 1 5 5");
    expect(s.run("list")).toBe("#1  line     (5, 5) -> (15, 5)");
    expect(s.run("undo")).toBe("ok: undone");
    expect(s.run("list")).toBe("#1  line     (0, 0) -> (10, 0)");
    expect(s.run("redo")).toBe("ok: redone");
    expect(s.run("list")).toBe("#1  line     (5, 5) -> (15, 5)");
  });

  it("accepts #N as well as N", () => {
    const s = newSession();
    script(s, "circle 0 0 1");
    expect(s.run("move #1 2 0")).toBe("ok: moved");
  });

  it("keeps a stable number when a delete is undone", () => {
    const s = newSession();
    script(s, "line 0 0 1 1", "circle 0 0 1", "delete 1");
    expect(s.run("list")).toBe("#2  circle   centre (0, 0) r=1");
    s.run("undo");
    expect(s.run("list").split("\n")[0]).toBe("#1  line     (0, 0) -> (1, 1)");
  });

  it("reports friendly errors instead of crashing", () => {
    const s = newSession();
    expect(s.run("line 0 0 10")).toBe("error: usage: line x1 y1 x2 y2");
    expect(s.run("line a b c d")).toBe('error: expected a number, got "a"');
    expect(s.run("circle 0 0 -5")).toMatch(/^error: INVALID/);
    expect(s.run("move 9 1 1")).toBe('error: no entity "9" (try "list")');
    expect(s.run("banana")).toBe('unknown command "banana" (try "help")');
    expect(s.run("")).toBe("");
  });

  it("a failed command does not pollute the log", () => {
    const s = newSession();
    s.run("circle 0 0 -5");
    expect(s.run("log")).toBe("(log is empty)");
  });

  it("logs every transaction, undo and redo included", () => {
    const s = newSession();
    script(s, "line 0 0 1 1", "undo", "redo");
    expect(s.run("log")).toBe(
      ["1. line.create [cli] 1 op(s)", "2. undo [undo] 1 op(s)", "3. redo [redo] 1 op(s)"].join(
        "\n",
      ),
    );
  });

  it("replay rebuilds the same drawing from the log", () => {
    const s = newSession();
    script(
      s,
      "rect 0 0 4 3",
      "rotate 1 45",
      "copy 1 10 0",
      "mirror 2 0 0 1 0",
      "delete 1",
      "undo",
      "redo",
    );
    expect(s.run("replay")).toMatch(/^replay OK: rebuilt the drawing from 7 logged transactions/);
  });

  it("rotates 90 degrees", () => {
    const s = newSession();
    script(s, "line 1 0 2 0", "rotate 1 90");
    expect(s.run("list")).toBe("#1  line     (0, 1) -> (0, 2)");
  });
});
```

```text
$ pnpm vitest run apps/cli/src/session.test.ts
✓ apps/cli/src/session.test.ts (9 tests)
Test Files 1 passed (1)
Tests 9 passed (9)
```

## 6.2 Use it

Start the REPL yourself:

```bash
pnpm --filter @cadweb/cli start
```

Type commands at the `cad>` prompt (`help` lists them, `quit` exits). Here is a recorded session so you can compare. The `replay` line prints a hash that will differ on your machine, because real UUIDs are random:

```text
cad> line 0 0 10 0
ok: line
cad> circle 5 5 2
ok: circle
cad> rect 20 0 4 3
ok: rectangle
cad> move 1 0 5
ok: moved
cad> rotate 3 90 20 0
ok: rotated
cad> list
#1  line     (0, 5) -> (10, 5)
#2  circle   centre (5, 5) r=2
#3  polyline closed, 4 points
cad> undo
ok: undone
cad> undo
ok: undone
cad> list
#1  line     (0, 0) -> (10, 0)
#2  circle   centre (5, 5) r=2
#3  polyline closed, 4 points
cad> redo
ok: redone
cad> log
1. line.create [cli] 1 op(s)
2. circle.create [cli] 1 op(s)
3. rectangle.create [cli] 1 op(s)
4. move [cli] 1 op(s)
5. rotate [cli] 1 op(s)
6. undo [undo] 1 op(s)
7. undo [undo] 1 op(s)
8. redo [redo] 1 op(s)
cad> replay
replay OK: rebuilt the drawing from 8 logged transactions (hash 1176b987804522)
```

Spend ten minutes here. Draw, move, undo, redo, and run `log` and `replay` often. Try to break it with bad input (`line 1 2`, `circle 0 0 -5`, `move 99 1 1`) and notice that every failure is a friendly message and **never changes the drawing or pollutes the log**. That property is not an accident: it is atomic transactions plus validation-before-apply, tested in Steps 4 and 5.

## 6.3 Architecture tests

The rules, written as data at the top of the file:

- Each package may import only the packages **below** it (`ALLOWED`).
- The core layers may never import React, Pixi or Node-only modules.
- The core layers may not read the real clock, randomness or the DOM (`Date.now()`, `Math.random()`, `window.`...), except in `adapters.ts`, the one file whose _job_ is to implement the clock port.

Two details worth noticing, because they are the kind of bug these tests themselves have: comments are stripped before scanning (a doc comment may legitimately _mention_ `Date.now()`), and the import scanner matches `from "x"`, side-effect `import "x"` **and** dynamic `import("x")`. Our first version missed side-effect imports; we only noticed because we tried to break the rule on purpose.

**`packages/testing/src/architecture.test.ts`**

```ts
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * ARCHITECTURE TESTS: rules about the codebase itself.
 * Without them, layering rots one "quick import" at a time. With them, a bad import fails CI.
 */
const root = fileURLToPath(new URL("../../..", import.meta.url));

// Which workspace packages each package's (non-test) source may import. Everything else is forbidden.
const ALLOWED: Record<string, string[]> = {
  geometry: [],
  "doc-model": ["geometry"],
  ops: ["doc-model", "geometry"],
  engine: ["ops", "doc-model", "geometry"],
};

// These layers must stay headless and deterministic.
const HEADLESS = Object.keys(ALLOWED);
const FORBIDDEN_EXTERNALS = [/^react/, /^pixi/, /^node:/];
const FORBIDDEN_GLOBALS = [
  /\bwindow\./,
  /\bdocument\./,
  /\bMath\.random\(/,
  /\bDate\.now\(/,
  /\bnew Date\(/,
];
// The only file allowed to touch the real clock: the adapter that implements the Clock port.
const GLOBAL_ALLOWLIST = new Set(["packages/engine/src/adapters.ts"]);

const sourceFiles = (pkg: string): string[] => {
  const dir = join(root, "packages", pkg, "src");
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .map((f) => join(dir, f));
};

/** Remove comments so we only judge real code (a doc comment may legitimately MENTION Date.now()). */
const stripComments = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

const importsOf = (file: string): string[] =>
  // Matches `from "x"`, side-effect `import "x"`, and dynamic `import("x")`.
  [...readFileSync(file, "utf8").matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map(
    (m) => m[1] as string,
  );

describe("architecture", () => {
  for (const pkg of HEADLESS) {
    describe(`@cadweb/${pkg}`, () => {
      it("only imports packages from layers below it", () => {
        for (const file of sourceFiles(pkg)) {
          for (const spec of importsOf(file)) {
            const m = spec.match(/^@cadweb\/([^/]+)/);
            if (!m) continue;
            const target = m[1] as string;
            expect(
              ALLOWED[pkg]?.includes(target),
              `${relative(root, file)} imports @cadweb/${target}, which is not allowed for "${pkg}"`,
            ).toBe(true);
          }
        }
      });

      it("never imports UI, renderer or Node-only modules", () => {
        for (const file of sourceFiles(pkg)) {
          for (const spec of importsOf(file)) {
            for (const bad of FORBIDDEN_EXTERNALS) {
              expect(bad.test(spec), `${relative(root, file)} imports "${spec}"`).toBe(false);
            }
          }
        }
      });

      it("does not read the clock, randomness or the DOM directly (determinism)", () => {
        for (const file of sourceFiles(pkg)) {
          const rel = relative(root, file);
          if (GLOBAL_ALLOWLIST.has(rel)) continue;
          const text = stripComments(readFileSync(file, "utf8"));
          for (const bad of FORBIDDEN_GLOBALS) {
            expect(bad.test(text), `${rel} uses ${bad}`).toBe(false);
          }
        }
      });
    });
  }
});
```

```text
$ pnpm test
✓ apps/cli/src/session.test.ts (9 tests)
✓ packages/doc-model/src/canonical.test.ts (5 tests)
✓ packages/doc-model/src/registry.test.ts (12 tests)
✓ packages/doc-model/src/schema.test.ts (8 tests)
✓ packages/engine/src/engine.prop.test.ts (5 tests)
✓ packages/engine/src/engine.test.ts (17 tests)
✓ packages/geometry/src/bbox.test.ts (6 tests)
✓ packages/geometry/src/segment.test.ts (9 tests)
✓ packages/geometry/src/vec2.test.ts (12 tests)
✓ packages/ops/src/apply.test.ts (15 tests)
✓ packages/ops/src/transaction.test.ts (5 tests)
✓ packages/testing/src/architecture.test.ts (12 tests)
✓ packages/testing/src/ops.prop.test.ts (5 tests)
Test Files 13 passed (13)
Tests 120 passed (120)
```

## 6.4 Break the rules on purpose

Each experiment creates a file that violates one rule, runs the tests, and expects a clear failure. Delete the file afterwards.

**A lower layer importing a higher one** (geometry must import nothing):

Create `packages/geometry/src/oops.ts`:

```ts
import type { Drawing } from "@cadweb/doc-model";

export type X = Drawing;
```

Run the tests:

```text
$ pnpm test
× only imports packages from layers below it
Tests 1 failed | 119 passed (120)
AssertionError: packages/geometry/src/oops.ts imports @cadweb/doc-model, which is not allowed for "geometry": expected false to be true
```

**The engine reading the real clock:**

Create `packages/engine/src/oops.ts`:

```ts
export const now = () => Date.now();
```

Run the tests:

```text
$ pnpm test
× does not read the clock, randomness or the DOM directly (determinism)
Tests 1 failed | 119 passed (120)
AssertionError: packages/engine/src/oops.ts uses /\bDate\.now\(/: expected true to be false
```

**A UI library sneaking into the core (side-effect import):**

Create `packages/ops/src/oops.ts`:

```ts
import "react";

export const y = 1;
```

Run the tests:

```text
$ pnpm test
× never imports UI, renderer or Node-only modules
Tests 1 failed | 119 passed (120)
AssertionError: packages/ops/src/oops.ts imports "react": expected true to be false
```

**A renderer sneaking in through a dynamic import:**

Create `packages/engine/src/oops.ts`:

```ts
export const load = () => import("pixi.js");
```

Run the tests:

```text
$ pnpm test
× never imports UI, renderer or Node-only modules
Tests 1 failed | 119 passed (120)
AssertionError: packages/engine/src/oops.ts imports "pixi.js": expected true to be false
```

Confirm everything is green again and commit:

```text
$ pnpm test
✓ apps/cli/src/session.test.ts (9 tests)
✓ packages/doc-model/src/canonical.test.ts (5 tests)
✓ packages/doc-model/src/registry.test.ts (12 tests)
✓ packages/doc-model/src/schema.test.ts (8 tests)
✓ packages/engine/src/engine.prop.test.ts (5 tests)
✓ packages/engine/src/engine.test.ts (17 tests)
✓ packages/geometry/src/bbox.test.ts (6 tests)
✓ packages/geometry/src/segment.test.ts (9 tests)
✓ packages/geometry/src/vec2.test.ts (12 tests)
✓ packages/ops/src/apply.test.ts (15 tests)
✓ packages/ops/src/transaction.test.ts (5 tests)
✓ packages/testing/src/architecture.test.ts (12 tests)
✓ packages/testing/src/ops.prop.test.ts (5 tests)
Test Files 13 passed (13)
Tests 120 passed (120)
```

```text
$ pnpm typecheck
$ tsc --noEmit
```

```text
$ pnpm lint
$ biome check .
Checked 52 files in 84ms. No fixes applied.
```

```text
$ git add -A && git commit -qm "feat(cli): headless REPL; test: architecture rules"
```

## Checkpoint

- You can draw, edit, undo, redo, inspect the log, and verify replay from a terminal.
- Layering rules are enforced by tests, with messages that name the offending file.
- In the repo: `pnpm check` green with **173 tests**; the CLI accepts both the shorthand and the agent's JSON form.

Next: [Step 7: recap and testing handbook →](07-recap-and-testing-handbook.md)
