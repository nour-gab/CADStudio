# Step 16: Part 2 recap, the testing handbook (extended) and what comes next

> **In this repo.** The registry grew `primitives` (not `segments`) and the near-queries in Step 10; see the "How this step was built in the repo" section of each step for what changed. The browser test is `apps/web/e2e/app.e2e.ts`, run by `pnpm e2e` (Chrome or Firefox), not part of `pnpm test` ([Step 15](15-browser-test.md#how-this-step-was-built-in-the-repo)).

You now have a working browser CAD editor on top of the headless core, and you never had to change the core's behaviour to get it. This page recaps the shape of the system, adds the new testing techniques to the handbook from Step 7, and sketches Part 3.

## What you built in Part 2

```text
geometry <- doc-model <- ops <- engine <- editor <- renderer <- apps/web (React)
                  ^                         ^           ^
                  |                         |           +-- scene, diff, SVG (the Renderer port)
                  |                         +-- Editor facade: tools, snapping, selection, index
                  +-- registry grew: snapPoints, segments        view (camera) feeds editor input and renderer
```

Every arrow points one way, and `architecture.test.ts` enforces it. The `view`, `editor` and `renderer` layers are headless: no DOM, no React, no clock, no randomness. Only `apps/web` knows the browser exists.

The files added in Part 2 (tests omitted):

```text
$ find packages/view packages/editor packages/renderer apps/web -path '*/node_modules' -prune -o \( -name '*.ts' -o -name '*.tsx' \) ! -name '*.test.ts' -print | sort
apps/web/src/App.tsx
apps/web/src/controller.ts
apps/web/src/main.tsx
apps/web/src/session.ts
apps/web/vite.config.ts
packages/editor/src/aliases.ts
packages/editor/src/editor.ts
packages/editor/src/index.ts
packages/editor/src/selection.ts
packages/editor/src/snap/providers.ts
packages/editor/src/snap/snapper.ts
packages/editor/src/snap/types.ts
packages/editor/src/spatial/spatial-index.ts
packages/editor/src/tools/ghosts.ts
packages/editor/src/tools/index.ts
packages/editor/src/tools/move.ts
packages/editor/src/tools/polyline.ts
packages/editor/src/tools/select.ts
packages/editor/src/tools/two-click.ts
packages/editor/src/tools/types.ts
packages/editor/src/typed-input.ts
packages/renderer/src/diff.ts
packages/renderer/src/grid.ts
packages/renderer/src/index.ts
packages/renderer/src/renderer.ts
packages/renderer/src/scene.ts
packages/renderer/src/svg/svg-renderer.ts
packages/view/src/camera.ts
packages/view/src/index.ts
packages/view/src/viewport.ts
```

The health of the whole project:

```text
$ pnpm vitest run 2>&1 | grep -E "Test Files|Tests "
Test Files  30 passed (30)
      Tests  289 passed (289)
```

```text
$ pnpm typecheck
$ tsc --noEmit && tsc --noEmit -p apps/web
```

```text
$ pnpm lint
> cadweb@ lint ~/cadweb
> biome check .

Checked 108 files in 75ms. No fixes applied.
```

The history you built in Part 2:

```text
$ git log --oneline | head -14
bcb06e3 Step 13-14: web app (Vite + React), controller, headless Chrome smoke test
ead0010 Step 12: scene, diff, grid, SVG renderer with tests
2246b18 feat(editor): tools as state machines, Editor, typed input, fuzz tests
98631ae feat(editor): snap providers and snapper; registry snapPoints/segments
a169b79 feat(editor): spatial index and selection model
5f0f211 refactor(engine): extract random-session testkit
88522b8 feat(view): camera math and viewport store
67fe44a part 1 solution
```

## The guarantees you added

| Guarantee                                                                                 | Where it is proven                                                |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| A world point converted to the screen and back returns the same point                     | `camera` property tests (Step 8)                                  |
| Zooming keeps the point under the cursor fixed                                            | `camera` tests, `Controller` wheel test                           |
| The spatial index equals a brute-force scan, after any sequence of edits, undos and redos | `spatial-index` property tests, `Editor` fuzz test (Steps 9, 12)  |
| Selection never names an entity that does not exist                                       | `selection` tests, `Editor` fuzz test                             |
| Snapping is deterministic, within tolerance, and equals brute force                       | `snapper` property tests (Step 10)                                |
| A tool never touches the engine: it can only _request_                                    | its type signature (`ToolContext` has no engine), `tools.test.ts` |
| Any random user session leaves a valid drawing whose log replays to the live state        | `editor.fuzz.test.ts` (Step 12)                                   |
| What is on screen is a pure function of editor state and camera                           | `scene.test.ts`, `svg-renderer.test.ts` (Step 13)                 |
| The diff reproduces the next frame from the previous one                                  | `diff.test.ts` property test                                      |
| User-supplied strings cannot break out of SVG markup                                      | `svg-renderer.test.ts`                                            |
| The real app loads, draws and undoes in a real browser with no page errors                | `e2e/smoke.test.ts` (Step 15)                                     |

## Design patterns, where you used them

| Pattern                | Where                                                           | What it bought you                                           |
| ---------------------- | --------------------------------------------------------------- | ------------------------------------------------------------ |
| Ports and adapters     | `Renderer` port; `LogSink` from Part 1                          | swap SVG for WebGL without touching the editor               |
| State (pure reducers)  | tools                                                           | tools are testable with plain data and reusable by an agent  |
| Strategy               | snap providers                                                  | add "perpendicular" by adding one object                     |
| Registry (open/closed) | `EntityRegistry`, now with `snapPoints` and `segments`          | a new entity type cannot be forgotten: it is a compile error |
| Facade                 | `Editor`                                                        | one object for every client                                  |
| Observer               | `engine.subscribe`, `selection.subscribe`, `viewport.subscribe` | read models stay in step through one subscription each       |
| Command                | engine commands, tools returning commands                       | every edit is logged and invertible                          |
| Structural sharing     | immutable document, `diffScene` using `===`                     | cheap change detection at 50,000 entities                    |

## Testing handbook, extended

Part 1 had five kinds of test. Part 2 adds three more.

| Kind                        | Question it answers                                                   | Where you used it                                                        |
| --------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| **Differential test**       | "Does my fast version agree with an obviously-correct slow version?"  | spatial index vs brute force, snapper vs brute-force nearest endpoint    |
| **Fuzz test (stateful)**    | "After _any_ sequence of user actions, do the invariants still hold?" | `editor.fuzz.test.ts`                                                    |
| **Round-trip test**         | "Does converting there and back give me the original?"                | `worldToScreen` then `screenToWorld`; diff applied to the previous frame |
| **Smoke test (end to end)** | "Are all the pieces actually connected in a real browser?"            | `e2e/smoke.test.ts`                                                      |

### Choosing between them

- A **fast algorithm** (index, snapping, culling) needs a **differential test** against the simple loop. The simple loop is slow but obviously right, so any disagreement is a bug in the clever one.
- A **stateful thing users poke at** (the editor) needs a **fuzz test** with a deliberately small input space, so coincidences happen often.
- **Pixel-to-world conversions** need **round-trip** and "keeps the point under the cursor fixed" properties. Mouse bugs are usually sign errors, and a round trip catches them.
- A **UI** gets a thin layer of logic you can test in Node (the controller) and _one_ real-browser test for the wiring.

### What sabotage taught you in Part 2

Three times a sabotage showed which kind of test was doing the real work:

1. The **snapper's "prefer the farther candidate"** mutant (Step 10) was caught only by the _differential property test_ against brute force. The example tests used layouts with a single obvious winner.
2. The **selection prune** mutant (Step 12) was caught only by an _example_ test, not the fuzz test.
3. The **diff colour** mutant (Step 13) survived completely until a purpose-built test was written.

The rule never changes: a test you have not seen fail is a test you cannot trust. When a sabotage survives, write the test that kills it, then sabotage again.

## Known limits (honest list)

- **Crossing selection uses bounding boxes.** An entity whose box overlaps the crossing window counts as touched, even if the shape itself only passes near a corner of its box. Exact shape-vs-rectangle tests are a possible refinement; the approximation is documented in Step 9.
- **No layer panel yet.** Layer _operations_ do not exist (Exercise 3 in Step 7). _In this repo they do: `layer.create/update/delete/assign` since Step 5½; the panel is [Step 22](22-layers-and-properties.md)._ The renderer already respects layer visibility and colour; the UI to change them waits for the operations.
- **The SVG renderer rebuilds the whole picture on every change.** It is perfect for thousands of entities and for tests, and it is the wrong tool for tens of thousands. That is exactly what the `Renderer` port and `diffScene` are for.
- **Everything is in memory.** Refreshing the page loses the drawing. Persistence is Part 3.

## Exercises

1. **Add a `perpendicular` snap provider.** One new object implementing the provider shape from Step 10, listed in the default set. Write a differential test against a brute-force foot-of-perpendicular calculation. You should not edit the `Snapper`.
2. **Add an `Escape` shortcut for the select tool** that clears the selection. Decide where it belongs (tool or controller) and write the test first.
3. **Shift-drag to constrain a line to horizontal, vertical or 45 degrees.** `PointerInput` already carries `shift`. Add it to the two-click tool and write a property test: the constrained angle is always a multiple of 45 degrees.
4. **A grid toggle button.** `editor.gridSize` is already read by the scene. Add a button, then a Controller-level test.
5. **Zoom-to-selection.** Compute the union of the selected entities' bounds and call `viewport.fit`. This is `fitAll` with a different list of ids.
6. **A second renderer.** Write `CountingRenderer implements Renderer` that just counts scenes and entities, and use it in a test of the controller to check that dragging does not rebuild the entire scene more than once per event.

## What comes next: M2, the drafting MVP

Parts 1 and 2 are milestone M1 of the [roadmap](design/roadmap.md). The priority now is a 2D editor that engineering students (mechanical, industrial, architecture, civil and the rest) can do their coursework in. The agent comes after that, and improving the agent comes last. M2 turns this core into a drafting tool you can do homework in:

- **A document model shaped like DXF**: tables, blocks and spaces, plus arcs, ellipses and polylines with arc segments ([ADR 0002](adr/0002-dxf-shaped-document-model.md)).
- **A 2D geometry kernel** for trim, extend, offset, fillet and chamfer ([ADR 0004](adr/0004-geometry-kernel.md)).
- **A command registry**: each command declared once, generating the command line, toolbar, help and later the agent's tools ([ADR 0005](adr/0005-command-registry.md)).
- **Layers and properties**: first the operations with inverses and property tests, then the panels.
- **A WebGL renderer** behind the same `Renderer` port, using `diffScene` ([ADR 0006](adr/0006-webgl-renderer.md)).
- **Local-first persistence**: a `LogSink` in IndexedDB, so drawings survive a refresh with no server or account ([ADR 0007](adr/0007-local-first-persistence.md)).
- **DXF import and export** ([ADR 0008](adr/0008-file-formats.md)).
- **The first eval tasks**: each new command ships with a task and a geometric checker. They test the editor now, become the agent's benchmark in M5 and its reward in M6 ([agent-and-rl.md](design/agent-and-rl.md)).

After M2: annotation and PDF output (M3), discipline packs (M4), then the agent (M5) and improving it (M6). The agent is still just another client: it calls the same registry commands, and every action lands in the same log with `actor: "agent"`.

[← Step 15](15-browser-test.md) · [Back to the start](00-start-here.md)
