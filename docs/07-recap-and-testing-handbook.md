# Step 7: Recap and testing handbook

You now have a complete, tested, headless CAD core. This page recaps what you built, collects the testing techniques into one handbook, and says what Part 2 adds.

> **In this repo (after Steps 5½ and 6).** The listings below are the original tutorial's (120 tests). The repo's core went further. The section that follows is the recap of what actually exists; the handbook after it applies unchanged.

## The core as built in this repo

```mermaid
flowchart BT
  geometry["<b>geometry</b><br/>vec2 · bbox · segment<br/><i>scale-relative tolerances</i>"]
  docmodel["<b>doc-model</b><br/>strict Zod schemas · NumSchema (−0 → +0)<br/>entity registry · canonical JSON · incremental hash"]
  ops["<b>ops</b><br/>entity + layer ops with inverses<br/>atomic batches · OpError codes · record v1"]
  engine["<b>engine</b><br/>defineCommand × 13 · parseCommand · toolSchemas<br/>undo/redo · safe commits · hash chain · restore"]
  testkit["engine/testkit<br/>createTestEngine"]:::test
  testing["testing<br/>arbitraries · architecture tests"]:::test
  cli["<b>apps/cli</b><br/>Session: shorthand + agent JSON form<br/>verifying replay"]:::app
  docmodel --> geometry
  ops --> docmodel
  engine --> ops
  testkit --> engine
  cli --> engine
  testing -.->|tests only| engine
  classDef test fill:#f3f3f3,stroke:#999,stroke-dasharray: 4 4
  classDef app fill:#e8f1ff,stroke:#4a7bd0
```

```mermaid
xychart-beta
  title "173 tests by package"
  x-axis ["geometry", "doc-model", "ops", "engine", "cli", "testing"]
  y-axis "tests" 0 --> 50
  bar [30, 31, 33, 44, 13, 22]
```

```mermaid
gitGraph
  commit id: "workspace"
  commit id: "2 geometry"
  commit id: "3 doc-model"
  commit id: "4 ops"
  commit id: "5 engine"
  commit id: "5½ safe commits"
  commit id: "5½ layer ops"
  commit id: "5½ typed commands"
  commit id: "5½ log v1 + hash"
  commit id: "6 cli + arch"
```

### Guarantees, and where each is proven

| Guarantee | Proven by |
|---|---|
| A drawing never contains an invalid entity or layer | `ops` invariant 4 · strict schemas |
| op then inverse is a no-op; a batch undoes as a whole | `ops` invariants 1–2 (300 runs) |
| A failed command changes nothing and logs nothing | `engine` tests · CLI "failures leave no trace" |
| A crashing listener can't corrupt undo history | `engine` safe-commit tests |
| Undo-all returns to empty; undo-all + redo-all = redo-all | `engine` invariants 1–2 |
| Replaying the log reproduces the live drawing | `engine` invariant 3 · CLI `replay` |
| Same session → identical log (determinism) | `engine` invariant 4 · architecture scanner |
| Every logged command parses back from JSON (the agent path) | `engine` invariant 6 |
| The incremental hash equals a full recompute; records chain | `engine` invariant 7 |
| A log restores to an engine that behaves like the live one; tampering is rejected | `engine` invariant 8 · tamper tests |
| Geometry answers don't depend on the unit (k from 10⁻⁶ to 10⁶) | `segment` scale property (2,000 runs) |
| The core never reads the clock, randomness or the browser | `architecture.test.ts` |
| The core never imports up a layer, Node built-ins or UI | `pnpm arch` |
| Every package is covered by the layer map | `architecture.test.ts` |

### Six kinds of test, and what each caught here

```mermaid
mindmap
  root((173 tests))
    Example
      3-4-5 triangle
      friendly CLI errors
    Property
      13 random-session invariants
      scale invariance
    Sabotage
      every new test broken on purpose
      found the generator gap
    Contract
      TransactionRecord v1
      tool schemas
      −0 across JSON
    Integrity
      tampered log rejected
      hash chain
    Architecture
      determinism scanner
      layer map coverage
```

### Lessons the handbook didn't have yet

```mermaid
flowchart LR
  L1["A property is only as good<br/>as its generator"] --> A1["count how often the generator<br/>reaches the case (middle-layer deletes: 3 → 11 per 300)"]
  L2["Tolerances must scale<br/>with the input"] --> A2["add a metamorphic property:<br/>scale input by k ⇒ scale answer by k"]
  L3["JSON is a cross-language<br/>boundary"] --> A3["normalise at the schema<br/>(−0, key order, number format)"]
  L4["A test helper can rot<br/>silently"] --> A4["unit-test the helper itself<br/>(the architecture scanner)"]
  L5["Two guards may overlap"] --> A5["give each one the job only it can see<br/>(imports vs calls)"]
```

Daily commands, as the repo has them:

| Command | Does |
|---|---|
| `pnpm check` | lint + arch + typecheck + test: what CI runs |
| `pnpm arch` | dependency-cruiser layer rules |
| `pnpm cli` | the REPL from Step 6 |
| `pnpm vitest run -t "INVARIANT 7"` | one invariant across packages |

### Exercises, revisited

| Exercise | Status |
|---|---|
| 1 · `arc` entity | ⏳ **M2**: arcs come with the curve kernel ([ADR 0004](adr/0004-geometry-kernel.md)), together with intersections and offset |
| 2 · `scale` command | ⏳ **M2**: non-rigid `mapPoints` is a registry change made with the M2 command set |
| 3 · layer operations | ✅ done in [Step 5½](05b-hardening.md#5--layer-operations) |
| 4 · `perimeter` helper | optional now; it gets used by M3 area/length queries |

## What you built

```text
geometry  <-  doc-model  <-  ops  <-  engine  <-  { cli, (renderer, yaml, api in later parts) }
 pure math     what a          data:       commands,        clients that only
               drawing is      create/         undo/redo,       talk to the engine
               (zod + registry) patch/delete   log, replay
               + hashing        + inverses
```

The files (tests omitted):

```text
$ find packages apps -path '*/node_modules' -prune -o -name '*.ts' ! -name '*.test.ts' -print | sort
apps/cli/src/main.ts
apps/cli/src/session.ts
packages/doc-model/src/canonical.ts
packages/doc-model/src/default-registry.ts
packages/doc-model/src/drawing.ts
packages/doc-model/src/entities/circle.ts
packages/doc-model/src/entities/line.ts
packages/doc-model/src/entities/polyline.ts
packages/doc-model/src/index.ts
packages/doc-model/src/registry.ts
packages/doc-model/src/schema.ts
packages/engine/src/adapters.ts
packages/engine/src/commands.ts
packages/engine/src/engine.ts
packages/engine/src/index.ts
packages/engine/src/ports.ts
packages/engine/src/replay.ts
packages/geometry/src/bbox.ts
packages/geometry/src/index.ts
packages/geometry/src/segment.ts
packages/geometry/src/vec2.ts
packages/ops/src/apply.ts
packages/ops/src/error.ts
packages/ops/src/index.ts
packages/ops/src/op.ts
packages/ops/src/transaction.ts
packages/testing/src/arbitraries.ts
packages/testing/src/index.ts
```

Final health check, plus the history you built:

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
Checked 52 files in 72ms. No fixes applied.
```

```text
$ git log --oneline
1700061 feat(cli): headless REPL; test: architecture rules
02af4bd feat(engine): commands, undo/redo, append-only log, replay
d0e72d5 feat(ops): invertible operations, atomic batches, transaction schema; testing package
3feff78 feat(doc-model): zod schemas, drawing factory, entity registry, canonical hash
d9b96a9 feat(geometry): vec2, bbox, segment with unit and property tests
567e6b2 chore: workspace tooling
```

## The guarantees you now have

| Guarantee                                                      | Where it is proven                                |
| -------------------------------------------------------------- | ------------------------------------------------- |
| A drawing can never contain an invalid entity                  | `ops` examples + invariant 4                      |
| Applying an op then its inverse is a no-op                     | `ops` invariant 1                                 |
| A failed command changes nothing and logs nothing              | `engine` example tests                            |
| Undo-everything returns to the empty drawing                   | `engine` invariant 1                              |
| Replaying the log reproduces the live drawing                  | `engine` invariant 3 and the CLI `replay` command |
| The same session always produces the identical log             | `engine` invariant 4 (determinism)                |
| The core never touches the DOM, the real clock or UI libraries | architecture tests                                |

Why this matters for the long-term plan: the **log** you produce (command, arguments, actor, source, timestamp, ops and inverses) is exactly the data a future AI agent needs to learn from, and exactly what a database stores in Part 3. You are logging decisions with their context from day one.

## Testing handbook

### The five kinds of test you used

| Kind                         | Question it answers                                       | Example in this project                              |
| ---------------------------- | --------------------------------------------------------- | ---------------------------------------------------- |
| **Example test**             | "For _this_ input, do I get _this_ output?"               | `3-4-5 triangle has length 5`                        |
| **Property test**            | "Does this rule hold for _any_ input?"                    | `distance is symmetric`, `undo-all returns to empty` |
| **Mutation check** (by hand) | "Would my tests notice if I broke the code?"              | removing the segment clamp, removing `.reverse()`    |
| **Contract / schema test**   | "Does data that crosses a boundary have the right shape?" | `TransactionRecordSchema`, `EntitySchema`            |
| **Architecture test**        | "Does the code respect the layering rules?"               | `architecture.test.ts`                               |

### How to choose

- **Pure function with a known answer** (math, formatting): example tests, then a property or two.
- **Anything with an inverse or round trip** (apply/undo, serialize/parse): property test "do it, undo it, get the original".
- **Anything with randomness-sensitive edge cases** (geometry, parsing): property tests find the cases you did not imagine.
- **A bug you just fixed**: write the failing test _first_, then fix, then make sure your random generators can produce that situation.
- **A rule about the codebase**: an architecture test.

### Reading a failing property test

fast-check prints a _counterexample_ (the smallest failing input after shrinking), plus a `seed` and a `path`. To replay exactly that failure while debugging, pass them back in:

```ts
fc.assert(property, { seed: 123456, path: "10:2:1" });
```

To search harder for rare bugs, run more cases (the default is 100):

```ts
fc.assert(property, { numRuns: 2000 });
```

### Commands you will use daily

```bash
pnpm test                                      # everything, once
pnpm test:watch                                # re-run on every save
pnpm vitest run packages/ops                   # only one package
pnpm vitest run path/to/file.test.ts           # only one file
pnpm typecheck && pnpm lint                    # static checks
pnpm format                                    # auto-fix formatting
```

Run only tests whose name matches a pattern:

```text
$ pnpm vitest run -t "INVARIANT 3"
✓ packages/engine/src/engine.prop.test.ts (5 tests | 4 skipped)
✓ packages/testing/src/ops.prop.test.ts (5 tests | 4 skipped)
Test Files 2 passed | 11 skipped (13)
Tests 2 passed | 118 skipped (120)
```

### The sabotage habit

Before you trust a new test, break the code it guards and watch it fail. If it stays green, the test is decoration. You did this at every step; keep doing it.

## Exercises (optional, but this is where it sticks)

1. **Add an `arc` entity.** Create `entities/arc.ts` with a schema and an `EntityKind` (bounds, hitTest, mapPoints), add it to the discriminated union and the default registry. Notice you should not need to edit any command or the engine. If you do, find out why.
2. **Add a `scale` command.** Rigid `mapPoints` is not enough (a circle's radius must change). Decide how the registry should express scaling, and write property tests: scaling by `k` then by `1/k` returns (approximately) to the start.
3. **Add layer operations** (`layer.create`, `layer.patch`, `layer.delete`) to `ops`, with inverses, and extend the intents in `@cadweb/testing`.
4. **Add a `perimeter` helper** in `geometry` for polylines, with a property test that rotating a polyline does not change its perimeter.

## What Part 2 adds

Part 2 puts a face on this core without changing its behaviour. It is split into Steps 8 to 16:

- **Camera and viewport** (Step 8): world and screen coordinates, zoom around the cursor, fit to bounds
- **Spatial index and selection** (Step 9): an R-tree updated incrementally from commits, window and crossing selection
- **Snapping** (Step 10): endpoint, midpoint, centre, intersection and grid, as swappable providers
- **Tools as state machines** (Step 11): line, circle, rectangle, polyline, select, move; previews that are never logged
- **The Editor facade and command bar** (Step 12), with a fuzz test of random user sessions
- **Scene, diff and the renderer port** (Step 13), with an SVG adapter that is testable in plain Node
- **The web app** (Step 14) and **a real-browser smoke test** (Step 15)
- **Recap, extended testing handbook, known limits and Part 3** (Step 16)

Because every one of those is just a client of the engine, almost all of the logic is tested headlessly, exactly like you did here.

[Continue to Step 8: the camera →](08-camera-and-viewport.md)
