# Step 12: The Editor facade, command bar and fuzz tests (`@cadweb/editor`, part 4)

**Goal:** one object, `Editor`, that the UI talks to. It owns the document engine, the selection, the spatial index, the snapper and the active tool; it adds the AutoCAD-style command bar ("type `L`, Enter, `0,0`, Enter, `@10<45`, Enter"); and we prove it survives **random user chaos** with a fuzz test.

> **In this repo.** The code below is the original tutorial's, written for the original engine API. The repo keeps its design: a facade over engine, index, selection, snapper and tool; "tools request, the Editor executes"; one engine subscription keeps the read models in step; a version counter; the command bar with typed points and aliases; fuzzing the whole editor. It changes what matters for the agent's data, for students and for the UI. The next section shows what changed and why. Code: [`editor.ts`](../packages/editor/src/editor.ts), [`typed-input.ts`](../packages/commands/src/typed-input.ts), [ADR 0013](adr/0013-log-how-points-were-picked.md).

## How this step was built in the repo

| # | Tutorial | Repo | Why it matters |
|---|---|---|---|
| 1 | the snap's kind and refs are dropped at the commit | **the log records how each point was picked** (`record.picks`: endpoint of `id-7`, typed, grid, free) ([ADR 0013](adr/0013-log-how-points-were-picked.md)) | human sessions become agent trajectories that say "joined to that wall's end"; checkers can ask *how*, not only *where* |
| 2 | 2 notifications for a committing click, a selecting release, an outside commit | **one per call**, outside commits (the agent, a panel) included; preview and hint **cached** until the next change | a renderer redraws once per input; a 2,000-entity move preview is not recomputed for every read |
| 3 | undo always undoes the drawing | **undo steps back an unfinished gesture first** (last polyline vertex, a line's first point) | a student mid-polyline doesn't silently undo the wall drawn before it (AutoCAD's "U" inside a command) |
| 4 | every error becomes a message; cleared on every input | **only `OpError`s** become messages (`INVALID b: …`, the CLI's format); they **survive mouse moves** | bugs are not swallowed; the message was erased by the next mouse move before anyone could read it |
| 5 | delete removes anything selected | **delete skips locked layers**; the selection **drops hidden** entities, including one remembered from a press | never delete what you can't see; locks mean the same for Move and Delete (one `editableIds` rule) |
| 6 | `@10<90` = `cos(π/2)·10` = `6e-16` off | **exact at multiples of 30°**; `+5`, `.5`, `4.2e9`, `@`; "coordinates out of range" | orthogonal lines typed at the keyboard are truly orthogonal; survey coordinates can be typed |
| 7 | `resolveAlias("constructor")` returns a function | **own keys only** | typing `constructor` or `toString` into the command bar crashed the switch |
| 8 | `new Editor()` makes its own engine and registry | **engine required**, the editor uses **the engine's registry** | no hidden clock or ids (CLAUDE.md); building, indexing and snapping can't disagree |
| 9 | fuzz arrays of "up to 120" events | **full-length sessions**, vertex clicks, layers hidden and locked from outside, per-event invariants, restore, reproducibility | fast-check's default size kept sessions at about 10 events: two real bugs hid there |

### 1 · One call, one change, one notification

```mermaid
flowchart LR
  subgraph W["write side (UI, command bar)"]
    P["pointer / key / typed<br/>undo / redo / delete"]
  end
  subgraph B["#batch"]
    S["snap → picks"] --> T["tool.reduce"] --> X["engine.execute(command, { picks })"]
    X --> SUB["commit subscription<br/>(also batched)"] --> IX["index.applyCommit"] & PR["selection.prune"]
  end
  A["agent / layer panel<br/>engine.execute"] --> SUB
  P --> B --> N["version++ · notify ONCE"]
  N --> R["read side: preview, hint<br/>cached until the next change"]
```

```mermaid
xychart-beta
  title "Notifications per call (tutorial → repo)"
  x-axis ["committing click", "selecting release", "outside commit + prune", "mouse move", "agent commit"]
  y-axis "notifications" 0 --> 3
  bar [2, 2, 2, 1, 1]
  line [1, 1, 1, 1, 1]
```

### 2 · How each point was picked

```mermaid
sequenceDiagram
  participant U as Student
  participant E as Editor
  participant S as Snapper
  participant T as Line tool
  participant G as Engine / log
  U->>E: down near (101, 1)
  E->>S: snap
  S-->>E: endpoint (100, 0), refs [id-1]
  E->>E: picks += (100,0) endpoint [id-1]
  E->>T: down (100, 0)
  U->>E: typed "@0,80"
  E->>E: picks += (100,80) typed
  E->>T: down (100, 80)
  T-->>E: line.create { a: (100,0), b: (100,80) }
  E->>G: execute(command, picks: [a ← endpoint id-1, b ← typed])
  Note over G: replay ignores picks.<br/>The engine checks each path names a point.
```

Picks attach by exact point equality to every point argument: line `a`, `b`; rectangle `a`, `b`; polyline `pts[i]`; circle `c`; move `from`, `to`. A vertex taken back with Backspace has no pick, because it isn't in the arguments.

### 3 · Undo inside a gesture

```mermaid
flowchart TD
  U["undo (Ctrl+Z, 'u')"] --> M{"tool mid-gesture?"}
  M -->|no| D["engine.undo()<br/>→ 'undone' / 'nothing to undo'"]
  M -->|yes| B{"does Backspace change<br/>the tool's state?"}
  B -->|"yes (polyline)"| BS["take back the last vertex"]
  B -->|"no (line, rect, move, select)"| ES["Escape: drop the gesture"]
  BS & ES --> R["'stepped back'<br/>the drawing is untouched"]
```

### 4 · What the full-length fuzz found

| Generator | Lines drawn | Moves | Deletes | Undos mid-gesture | Bugs found |
|---|---|---|---|---|---|
| tutorial's `fc.array(…, { maxLength: 120 })` (≈10 events) | 53 | 0 | 0 | 130 | 0 |
| `size: "max"` (up to 120 events) | 952 | 56 | 87 | 1,283 | **2** |

Counts are summed over the three properties in one stress run. Both bugs need several steps in sequence:

| Bug | Sequence | Fix |
|---|---|---|
| two notifications for one outside commit | select something → the agent hides its layer (commit, then prune) | the commit subscription is batched too |
| an invisible entity selected | press on an entity → its layer is hidden → release | the Editor prunes after applying a tool's selection |

Per event, the fuzz checks: no throw, at most one notification per call, and **no engine error ever** (tools only emit commands that run, delete only touches editable entities). Per session, it checks:
- every entity and record is valid;
- replay and `Engine.restore` match the live drawing and history;
- the selection is visible;
- the index matches a fresh one;
- search matches brute force in draw order;
- the current layer exists.

It also checks that the **same events give the same log**: an RL episode replays from its inputs. It runs 300 / 100 / 200 times in CI and was stress-tested at 2,000 / 500 / 1,000.

### 5 · Break it on purpose

All 17 sabotages are caught. The first three are the tutorial's:

```mermaid
xychart-beta
  title "Failing tests per sabotage"
  x-axis ["index stale", "no prune", "relative = absolute", "no batching", "outside unbatched", "no prune after select", "prototype aliases", "polar via cos", "undo skips gesture", "error cleared on move", "guard swallows bugs", "delete ignores locks", "prune ignores hidden", "no picks", "preview uncached", "no exponents", "layer ignored"]
  y-axis "failing tests" 0 --> 14
  bar [13, 4, 6, 5, 1, 1, 2, 2, 2, 1, 1, 1, 4, 3, 1, 3, 1]
```

"Guard swallows bugs" first survived. `formatOpError` crashed on the swallowed `TypeError` with another `TypeError`, so a test that only checked the error's *type* passed. It now checks that the original error escapes.

### API notes for later steps

| The tutorial writes | Use instead |
|---|---|
| `new Editor()`, `new Editor({ gridSize: 0 })` (Steps 13, 14) | tests: `new Editor({ engine: createTestEngine(), gridSize: 0 })`; app: `new Editor({ engine: new Engine({ ids: uuidV7Ids(), clock: systemClock }) })` |
| `new Editor({ engine: new Engine({ ids: sequentialIds(), sink }) })` | `new Editor({ engine: createTestEngine({ sink }) })` |
| `EditorOptions.registry` | gone: the editor uses `engine.registry` |
| Step 14 Controller: Backspace → `deleteSelection()` | Backspace → `editor.key("Backspace")` while `editor.phase !== "idle"` (takes back a polyline vertex), else `deleteSelection()`; Delete always deletes |
| Step 14 status bar: `editor.error ?? message ?? editor.hint` | the same; `error` now stays until the next click or key |
| `editor.undo()` returns nothing | returns `"gesture"`, `"drawing"` or `"nothing"`; `deleteSelection()` returns the count |
| typed messages `"undone"`, `"deleted"` | also `"stepped back"`, `"nothing to undo"`, `"nothing to redo"`, `"nothing selected"`, `"deleted 2 (1 on locked layers kept)"` |
| a test expects two notifications for one action | one per call |

## The ideas

**The facade pattern.** Steps 9 to 11 gave you four separate pieces (index, selection, snapper, tools). A UI that had to wire them together would duplicate that wiring in every client (the web app, a test, the future agent). The `Editor` is the one place that wires them. The UI only does two things: tell the editor what happened (`pointer`, `key`, `typed`, `undo`...) and read what to draw (`preview`, `snap`, `hint`, `selection`).

**Tools request, the Editor executes.** Remember that a tool is a pure function returning `{ state, commands, select }`. The Editor is where those requests become real: it stores the new state, applies the selection change, and runs each command through the engine. That is the _only_ place in the interaction layer that mutates anything.

**Read models stay in step through one subscription.** The engine announces every commit (a tool, an undo, a redo, or code). The Editor listens once and, on every commit, updates the spatial index incrementally, prunes the selection of entities that no longer exist, and notifies the UI. Nothing else is allowed to update those read models. This is the **observer pattern** doing the job of keeping derived data honest.

**Errors become messages, not crashes.** A command can fail (for example an invalid radius). The engine throws an `OpError` and, as you proved in Step 5, changes nothing. The Editor catches it, stores the message in `editor.error` for the status bar, and resets the tool so the half-finished gesture does not linger.

**A version counter for UI frameworks.** `editor.version` goes up on every change. React's `useSyncExternalStore` (Step 14) only needs "did anything change?", and a number answers that for free.

**The command bar has two jobs.** Text that looks like a point (`10,20`, `@5,-3`, `@10<45`) is fed to the active tool as if you had clicked there. Anything else is looked up as a command alias (`L`, `C`, `REC`, `PL`, `M`, `U`, `REDO`, `E`, `ESC`). Points use three notations:

| You type | Meaning                                                                          |
| -------- | -------------------------------------------------------------------------------- |
| `10,20`  | absolute point                                                                   |
| `@5,-3`  | relative to the **last point** you entered or clicked                            |
| `@10<45` | relative polar: 10 units away at 45 degrees (counter-clockwise from the +x axis) |

## 12.1 Typed points

**`packages/editor/src/typed-input.ts`**

```ts
import { add, type Vec2 } from "@cadweb/geometry";

/**
 * Keyboard-first point entry, like AutoCAD's command line:
 *   "10,20"    absolute point
 *   "@5,-3"    relative to the last point
 *   "@10<45"   relative polar: distance 10 at 45 degrees from the last point
 * Returns null when the text is not a point (so the caller can try it as a command instead).
 */
const NUM = "-?\\d+(?:\\.\\d+)?";
const ABSOLUTE = new RegExp(`^(${NUM})\\s*,\\s*(${NUM})$`);
const RELATIVE = new RegExp(`^@(${NUM})\\s*,\\s*(${NUM})$`);
const POLAR = new RegExp(`^@(${NUM})\\s*<\\s*(${NUM})$`);

export const parseTypedPoint = (text: string, last: Vec2): Vec2 | null => {
  const t = text.trim();
  let m = ABSOLUTE.exec(t);
  if (m) return [Number(m[1]), Number(m[2])];
  m = RELATIVE.exec(t);
  if (m) return add(last, [Number(m[1]), Number(m[2])]);
  m = POLAR.exec(t);
  if (m) {
    const dist = Number(m[1]);
    const rad = (Number(m[2]) * Math.PI) / 180;
    return add(last, [dist * Math.cos(rad), dist * Math.sin(rad)]);
  }
  return null;
};
```

`parseTypedPoint` returns `null` when the text is not a point, so the caller can then try it as a command. Three small regular expressions, anchored with `^...$`, so `"1,"` or `"@@"` or `"99,1abc"` are rejected rather than half-parsed.

**`packages/editor/src/typed-input.test.ts`**

```ts
import { distance, nearlyEqual, type Vec2 } from "@cadweb/geometry";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { resolveAlias } from "./aliases";
import { parseTypedPoint } from "./typed-input";

describe("parseTypedPoint: examples", () => {
  const last: Vec2 = [100, 50];
  it("absolute", () => {
    expect(parseTypedPoint("10,20", last)).toEqual([10, 20]);
    expect(parseTypedPoint(" -3.5 , 4 ", last)).toEqual([-3.5, 4]);
  });
  it("relative to the last point", () => {
    expect(parseTypedPoint("@5,-3", last)).toEqual([105, 47]);
  });
  it("polar: distance and angle in degrees", () => {
    const p = parseTypedPoint("@10<90", [0, 0]) as Vec2;
    expect(nearlyEqual(p, [0, 10], 1e-9)).toBe(true);
  });
  it("returns null for anything that is not a point", () => {
    for (const bad of ["", "line", "1,", ",2", "@@1,2", "1 2", "@5", "10<45"]) {
      expect(parseTypedPoint(bad, last), bad).toBeNull();
    }
  });
});

describe("parseTypedPoint: properties", () => {
  it("polar entry lands exactly the typed distance away from the last point", () => {
    fc.assert(
      fc.property(
        fc.tuple(
          fc.double({ min: -100, max: 100, noNaN: true }),
          fc.double({ min: -100, max: 100, noNaN: true }),
        ),
        fc.integer({ min: 1, max: 1000 }),
        fc.integer({ min: -720, max: 720 }),
        (last, d, deg) => {
          const p = parseTypedPoint(`@${d}<${deg}`, last as Vec2) as Vec2;
          expect(distance(p, last as Vec2)).toBeCloseTo(d, 6);
        },
      ),
    );
  });

  it("relative entry is just a shift of the last point", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -999, max: 999 }),
        fc.integer({ min: -999, max: 999 }),
        (dx, dy) => {
          expect(parseTypedPoint(`@${dx},${dy}`, [10, 20])).toEqual([10 + dx, 20 + dy]);
        },
      ),
    );
  });
});

describe("resolveAlias", () => {
  it("maps short and long names, ignoring case and spaces", () => {
    expect(resolveAlias("L")).toEqual({ kind: "tool", id: "line" });
    expect(resolveAlias(" REC ")).toEqual({ kind: "tool", id: "rect" });
    expect(resolveAlias("Undo")).toEqual({ kind: "undo" });
    expect(resolveAlias("erase")).toEqual({ kind: "delete" });
  });
  it("returns null for unknown names", () => {
    expect(resolveAlias("banana")).toBeNull();
  });
});
```

```text
$ pnpm vitest run packages/editor/src/typed-input.test.ts
RUN  v5.1.0 ~/cadweb

 Test Files  1 passed (1)
      Tests  8 passed (8)
```

## 12.2 Command aliases

> **Roadmap note (M2).** These aliases become the first entries of the command registry ([ADR 0005](adr/0005-command-registry.md)), which also generates help and the agent's tool definitions.

**`packages/editor/src/aliases.ts`**

```ts
import type { ToolId } from "./tools/types";

export type EditorAction =
  | { kind: "tool"; id: ToolId }
  | { kind: "undo" | "redo" | "delete" | "escape" };

/** AutoCAD-style command aliases. Experts type `L` and Enter; they never touch a menu. */
const ALIASES: Readonly<Record<string, EditorAction>> = {
  s: { kind: "tool", id: "select" },
  select: { kind: "tool", id: "select" },
  l: { kind: "tool", id: "line" },
  line: { kind: "tool", id: "line" },
  c: { kind: "tool", id: "circle" },
  circle: { kind: "tool", id: "circle" },
  rec: { kind: "tool", id: "rect" },
  rect: { kind: "tool", id: "rect" },
  rectangle: { kind: "tool", id: "rect" },
  pl: { kind: "tool", id: "polyline" },
  pline: { kind: "tool", id: "polyline" },
  polyline: { kind: "tool", id: "polyline" },
  m: { kind: "tool", id: "move" },
  move: { kind: "tool", id: "move" },
  u: { kind: "undo" },
  undo: { kind: "undo" },
  redo: { kind: "redo" },
  e: { kind: "delete" },
  erase: { kind: "delete" },
  del: { kind: "delete" },
  delete: { kind: "delete" },
  esc: { kind: "escape" },
  escape: { kind: "escape" },
};

export const resolveAlias = (text: string): EditorAction | null =>
  ALIASES[text.trim().toLowerCase()] ?? null;
```

A plain lookup table. Experts type `L` and Enter and never touch a menu; adding an alias is adding a line. The table returns an **action** (`tool`, `undo`, `redo`, `delete`, `escape`), not a function, so it stays data and is trivial to test.

## 12.3 The Editor

**`packages/editor/src/editor.ts`**

```ts
import { defaultRegistry, type EntityRegistry } from "@cadweb/doc-model";
import { deleteEntities, Engine } from "@cadweb/engine";
import type { Vec2 } from "@cadweb/geometry";
import { resolveAlias } from "./aliases";
import { Selection } from "./selection";
import { Snapper } from "./snap/snapper";
import type { SnapResult } from "./snap/types";
import { SpatialIndex } from "./spatial/spatial-index";
import { type AnyTool, tools } from "./tools";
import {
  NO_PREVIEW,
  type Preview,
  type ToolContext,
  type ToolId,
  type ToolInput,
  type ToolResult,
} from "./tools/types";
import { parseTypedPoint } from "./typed-input";

export type EditorOptions = {
  engine?: Engine;
  registry?: EntityRegistry;
  snapper?: Snapper;
  /** Grid spacing in drawing units. 0 turns the grid snap off. */
  gridSize?: number;
  /** How close (in screen pixels) the cursor must be to snap to or select something. */
  tolerancePx?: number;
};

export type PointerEventInput = {
  type: "down" | "move" | "up";
  /** Cursor position in WORLD units (the UI converts from screen using the camera). */
  world: Vec2;
  shift?: boolean;
  /** World units per screen pixel at the moment of the event (see `pixelSize(camera)`). */
  pixelSize: number;
};

export type TypedResult = { ok: boolean; message: string };

/**
 * The editor is the conductor. It owns the engine (document), the spatial index, the selection,
 * the snapper and the active tool, and it is the ONLY thing the UI talks to. It contains no
 * drawing code and no DOM code, so the whole interaction layer runs (and is tested) headlessly.
 */
export class Editor {
  readonly engine: Engine;
  readonly selection = new Selection();
  readonly index: SpatialIndex;
  readonly snapper: Snapper;
  gridSize: number;
  readonly tolerancePx: number;
  readonly #registry: EntityRegistry;

  #tool: AnyTool = tools.select;
  #state: { phase: string } = tools.select.initial();
  #cursor: Vec2 | null = null;
  #snap: SnapResult | null = null;
  #pixelSize = 1;
  #lastPoint: Vec2 = [0, 0];
  #error: string | null = null;
  #version = 0;
  readonly #listeners = new Set<() => void>();

  constructor(opts: EditorOptions = {}) {
    this.engine = opts.engine ?? new Engine();
    this.#registry = opts.registry ?? defaultRegistry;
    this.snapper = opts.snapper ?? new Snapper();
    this.gridSize = opts.gridSize ?? 10;
    this.tolerancePx = opts.tolerancePx ?? 8;
    this.index = new SpatialIndex(this.#registry);
    this.index.rebuild(this.engine.doc);

    // Every commit (a tool, undo, redo, or code) keeps the read models in step.
    this.engine.subscribe(({ record, doc }) => {
      this.index.applyCommit(record, doc);
      this.selection.prune(doc);
      this.#changed();
    });
    this.selection.subscribe(() => this.#changed());
  }

  // ---- read side: what the UI draws and shows ----
  get toolId(): ToolId {
    return this.#tool.id;
  }
  get phase(): string {
    return this.#state.phase;
  }
  get hint(): string {
    return this.#tool.hint(this.#state, this.#context());
  }
  get cursor(): Vec2 | null {
    return this.#cursor;
  }
  get snap(): SnapResult | null {
    return this.#snap;
  }
  get error(): string | null {
    return this.#error;
  }
  /** Increases on every change. Cheap "did anything change?" token for UI frameworks. */
  get version(): number {
    return this.#version;
  }
  get preview(): Preview {
    return this.#cursor
      ? this.#tool.preview(this.#state, this.#cursor, this.#context())
      : NO_PREVIEW;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  // ---- write side: what the UI tells us ----
  setTool(id: ToolId): void {
    this.#tool = tools[id];
    this.#state = this.#tool.initial();
    this.#error = null;
    this.#changed();
  }

  pointer(input: PointerEventInput): void {
    this.#pixelSize = input.pixelSize;
    const tolerance = this.tolerancePx * input.pixelSize;
    const snap = this.#tool.snaps
      ? this.snapper.snap({
          cursor: input.world,
          tolerance,
          doc: this.engine.doc,
          index: this.index,
          registry: this.#registry,
          gridSize: this.gridSize,
        })
      : null;
    const point = snap?.point ?? input.world;
    this.#snap = snap;
    this.#cursor = point;
    if (input.type === "down") this.#lastPoint = point;
    this.#dispatch({ type: input.type, point, raw: input.world, shift: input.shift ?? false });
  }

  key(key: string): void {
    this.#dispatch({ type: "key", key });
  }

  undo(): void {
    this.#guard(() => this.engine.undo());
  }
  redo(): void {
    this.#guard(() => this.engine.redo());
  }

  deleteSelection(): void {
    if (this.selection.ids.length === 0) return;
    this.#guard(() => this.engine.execute(deleteEntities({ ids: [...this.selection.ids] })));
  }

  /** The command bar: a typed point ("10,20", "@5,0", "@10<45") or a command alias ("L", "undo"). */
  typed(text: string): TypedResult {
    const raw = text.trim();
    if (!raw) return { ok: false, message: "type a command or a point" };

    const point = parseTypedPoint(raw, this.#lastPoint);
    if (point) {
      if (this.#tool.id === "select") {
        return { ok: false, message: "pick a drawing tool first (L, C, REC, PL)" };
      }
      this.#cursor = point;
      this.#snap = null;
      this.#lastPoint = point;
      this.#dispatch({ type: "down", point, raw: point, shift: false });
      return { ok: this.#error === null, message: this.#error ?? this.hint };
    }

    const action = resolveAlias(raw);
    if (!action) return { ok: false, message: `unknown command "${raw}"` };
    switch (action.kind) {
      case "tool":
        this.setTool(action.id);
        return { ok: true, message: this.hint };
      case "undo":
        this.undo();
        return { ok: true, message: "undone" };
      case "redo":
        this.redo();
        return { ok: true, message: "redone" };
      case "delete":
        this.deleteSelection();
        return { ok: true, message: "deleted" };
      case "escape":
        this.key("Escape");
        return { ok: true, message: this.hint };
    }
  }

  // ---- internals ----
  #context(): ToolContext {
    const tolerance = this.tolerancePx * this.#pixelSize;
    const doc = this.engine.doc;
    return {
      doc,
      selection: this.selection.ids,
      registry: this.#registry,
      tolerance,
      hit: (p) => this.index.hit(doc, p, tolerance),
      boxSelect: (box, mode) => this.index.boxSelect(doc, box, mode),
    };
  }

  #dispatch(input: ToolInput): void {
    this.#error = null;
    const result: ToolResult<{ phase: string }> = this.#tool.reduce(
      this.#state,
      input,
      this.#context(),
    );
    this.#state = result.state;
    if (result.select === "clear") this.selection.clear();
    else if (result.select) this.selection.set(result.select.ids, result.select.mode);
    for (const command of result.commands ?? []) {
      if (!this.#guard(() => this.engine.execute(command))) {
        this.#state = this.#tool.initial(); // a failed command ends the gesture cleanly
        break;
      }
    }
    this.#changed();
  }

  /** Run an engine action; an OpError becomes a message for the status bar instead of a crash. */
  #guard(fn: () => unknown): boolean {
    try {
      fn();
      return true;
    } catch (e) {
      this.#error = e instanceof Error ? e.message : String(e);
      this.#changed();
      return false;
    }
  }

  #changed(): void {
    this.#version++;
    for (const l of this.#listeners) l();
  }
}
```

Read it in three passes:

1. **The constructor** subscribes to the engine once (index, prune, notify) and to the selection once (notify). Those two subscriptions are the whole "keep things in sync" story.
2. **The read side** (getters) is what the UI draws. `preview` is computed from the cursor and the tool state on demand, never stored, so it cannot go stale.
3. **The write side** is `setTool`, `pointer`, `key`, `typed`, `undo`, `redo`, `deleteSelection`. `pointer` is where snapping happens: it asks the snapper for a point near the cursor (unless the tool opted out, like Select), then hands the tool the _snapped_ point as `point` and the raw cursor as `raw`.

One subtle line: the UI converts the mouse to **world** coordinates before calling `pointer`, and passes `pixelSize` (world units per pixel). The Editor never sees pixels except through that number, so "8 pixels of tolerance" is `8 * pixelSize` world units at any zoom (the rule from Step 9).

## 12.4 Example tests

**`packages/editor/src/editor.test.ts`**

```ts
import type { Line } from "@cadweb/doc-model";
import { Engine, memorySink, sequentialIds } from "@cadweb/engine";
import type { Vec2 } from "@cadweb/geometry";
import { describe, expect, it } from "vitest";
import { Editor } from "./editor";

/** An editor with predictable ids and no grid, so coordinates in tests mean exactly what they say. */
const make = (over: { gridSize?: number } = {}) => {
  const sink = memorySink();
  const editor = new Editor({
    engine: new Engine({ ids: sequentialIds(), sink }),
    gridSize: over.gridSize ?? 0,
  });
  return { editor, sink };
};

const at = (
  editor: Editor,
  type: "down" | "move" | "up",
  p: Vec2,
  o: { shift?: boolean; pixelSize?: number } = {},
) => editor.pointer({ type, world: p, shift: o.shift, pixelSize: o.pixelSize ?? 1 });
const click = (editor: Editor, p: Vec2, o: { shift?: boolean; pixelSize?: number } = {}) => {
  at(editor, "move", p, o);
  at(editor, "down", p, o);
  at(editor, "up", p, o);
};
const drag = (editor: Editor, from: Vec2, to: Vec2) => {
  at(editor, "move", from);
  at(editor, "down", from);
  at(editor, "move", to);
  at(editor, "up", to);
};
const entities = (e: Editor) => Object.values(e.engine.doc.entities);
const ids = (e: Editor) => Object.keys(e.engine.doc.entities);
const line = (e: Editor, i = 0) => entities(e)[i] as Line;

describe("drawing with the mouse", () => {
  it("draws a line with two clicks", () => {
    const { editor } = make();
    editor.setTool("line");
    click(editor, [0, 0]);
    expect(editor.phase).toBe("armed");
    click(editor, [100, 0]);
    expect(editor.phase).toBe("idle");
    expect(entities(editor)).toHaveLength(1);
    expect(line(editor)).toMatchObject({ type: "line", a: [0, 0], b: [100, 0] });
  });

  it("shows a ghost while the second point is still to be picked, and no entity yet", () => {
    const { editor } = make();
    editor.setTool("line");
    click(editor, [0, 0]);
    at(editor, "move", [50, 50]);
    expect(editor.preview.ghosts).toMatchObject([{ type: "line", a: [0, 0], b: [50, 50] }]);
    expect(entities(editor)).toHaveLength(0);
  });

  it("Escape cancels the gesture without drawing anything", () => {
    const { editor, sink } = make();
    editor.setTool("line");
    click(editor, [0, 0]);
    editor.key("Escape");
    expect(editor.phase).toBe("idle");
    expect(entities(editor)).toHaveLength(0);
    expect(sink.records).toHaveLength(0);
  });

  it("draws circles, rectangles and polylines", () => {
    const { editor } = make();
    editor.setTool("circle");
    click(editor, [0, 0]);
    click(editor, [30, 40]);
    editor.setTool("rect");
    click(editor, [100, 100]);
    click(editor, [150, 130]);
    editor.setTool("polyline");
    click(editor, [200, 0]);
    click(editor, [250, 0]);
    click(editor, [250, 50]);
    editor.key("c");
    expect(entities(editor).map((e) => e.type)).toEqual(["circle", "polyline", "polyline"]);
    expect(entities(editor)[0]).toMatchObject({ c: [0, 0], r: 50 });
    expect(entities(editor)[2]).toMatchObject({ closed: true });
  });

  it("each drawn entity is ONE undo step recorded in the log with source 'canvas'", () => {
    const { editor, sink } = make();
    editor.setTool("line");
    click(editor, [0, 0]);
    click(editor, [10, 0]);
    expect(sink.records.map((r) => [r.command, r.source])).toEqual([["line.create", "canvas"]]);
    editor.undo();
    expect(entities(editor)).toHaveLength(0);
  });
});

describe("snapping", () => {
  it("snaps the grid when no object is near", () => {
    const { editor } = make({ gridSize: 10 });
    editor.setTool("line");
    click(editor, [3, 4]);
    click(editor, [48, 2]);
    expect(line(editor)).toMatchObject({ a: [0, 0], b: [50, 0] });
  });

  it("snaps a new line's start exactly onto an existing endpoint", () => {
    const { editor } = make();
    editor.setTool("line");
    click(editor, [0, 0]);
    click(editor, [100, 0]);
    click(editor, [102.5, 1.5]); // close, but not exact
    expect(editor.snap?.kind).toBe("endpoint");
    click(editor, [100, 80]);
    expect(line(editor, 1)).toMatchObject({ a: [100, 0], b: [100, 80] });
  });

  it("the snap tolerance is in PIXELS: zoomed in, the same distance no longer snaps", () => {
    const { editor } = make();
    editor.setTool("line");
    click(editor, [0, 0]);
    click(editor, [100, 0]);
    at(editor, "move", [102.5, 0], { pixelSize: 1 }); // 2.5 px away: snaps
    expect(editor.snap?.kind).toBe("endpoint");
    at(editor, "move", [102.5, 0], { pixelSize: 0.01 }); // 250 px away: does not
    expect(editor.snap).toBeNull();
  });

  it("exposes the snap so the UI can draw a marker", () => {
    const { editor } = make({ gridSize: 10 });
    editor.setTool("line");
    at(editor, "move", [11, 9]);
    expect(editor.snap).toMatchObject({ kind: "grid", point: [10, 10] });
  });
});

describe("selecting", () => {
  const withTwoLines = () => {
    const ctx = make();
    ctx.editor.setTool("line");
    click(ctx.editor, [0, 0]);
    click(ctx.editor, [100, 0]);
    click(ctx.editor, [0, 50]);
    click(ctx.editor, [100, 50]);
    ctx.editor.setTool("select");
    return ctx;
  };

  it("click selects, click on nothing clears", () => {
    const { editor } = withTwoLines();
    click(editor, [50, 1]);
    expect(editor.selection.ids).toEqual([ids(editor)[0]]);
    click(editor, [50, 25]);
    expect(editor.selection.ids).toEqual([]);
  });

  it("shift-click adds and removes", () => {
    const { editor } = withTwoLines();
    click(editor, [50, 1]);
    click(editor, [50, 49], { shift: true });
    expect(editor.selection.ids).toHaveLength(2);
    click(editor, [50, 1], { shift: true });
    expect(editor.selection.ids).toEqual([ids(editor)[1]]);
  });

  it("the click tolerance is in pixels too", () => {
    const { editor } = withTwoLines();
    click(editor, [50, 5], { pixelSize: 1 }); // 5 px from the line: a hit
    expect(editor.selection.ids).toHaveLength(1);
    click(editor, [50, 5], { pixelSize: 0.1 }); // 50 px away: a miss, so it clears
    expect(editor.selection.ids).toEqual([]);
  });

  it("window selection (left to right) needs the entity fully inside", () => {
    const { editor } = withTwoLines();
    drag(editor, [-10, -10], [110, 10]); // encloses only the bottom line
    expect(editor.selection.ids).toEqual([ids(editor)[0]]);
    drag(editor, [-10, -10], [50, 10]); // cuts the line in half: not enclosed
    expect(editor.selection.ids).toEqual([]);
  });

  it("crossing selection (right to left) selects everything it touches", () => {
    const { editor } = withTwoLines();
    drag(editor, [50, 60], [40, -10]);
    expect(editor.selection.ids).toHaveLength(2);
  });

  it("shows the rubber-band box while dragging", () => {
    const { editor } = withTwoLines();
    at(editor, "move", [0, 0]);
    at(editor, "down", [0, 0]);
    at(editor, "move", [60, 30]);
    expect(editor.preview.box).toMatchObject({
      minX: 0,
      minY: 0,
      maxX: 60,
      maxY: 30,
      mode: "window",
    });
  });

  it("undoing a creation removes it from the selection too", () => {
    const { editor } = withTwoLines();
    click(editor, [50, 49]); // select the second line
    expect(editor.selection.ids).toHaveLength(1);
    editor.undo();
    expect(editor.selection.ids).toEqual([]);
  });

  it("deleteSelection removes the selected entities in one undoable step", () => {
    const { editor } = withTwoLines();
    drag(editor, [-10, -10], [110, 60]);
    expect(editor.selection.ids).toHaveLength(2);
    editor.deleteSelection();
    expect(entities(editor)).toHaveLength(0);
    editor.undo();
    expect(entities(editor)).toHaveLength(2);
  });
});

describe("moving", () => {
  it("moves the selection: base point, then destination, with a ghost in between", () => {
    const { editor } = make();
    editor.setTool("line");
    click(editor, [0, 0]);
    click(editor, [100, 0]);
    editor.setTool("select");
    click(editor, [50, 0]);
    editor.setTool("move");
    click(editor, [0, 0]);
    at(editor, "move", [20, 30]);
    expect(editor.preview.ghosts).toMatchObject([{ a: [20, 30], b: [120, 30] }]);
    expect(line(editor)).toMatchObject({ a: [0, 0], b: [100, 0] }); // not moved yet
    click(editor, [20, 30]);
    expect(line(editor)).toMatchObject({ a: [20, 30], b: [120, 30] });
    expect(editor.selection.ids).toHaveLength(1); // still selected
    editor.undo();
    expect(line(editor)).toMatchObject({ a: [0, 0], b: [100, 0] });
  });

  it("explains itself when nothing is selected", () => {
    const { editor } = make();
    editor.setTool("move");
    expect(editor.hint).toMatch(/select entities first/);
  });
});

describe("the command bar", () => {
  it("typed coordinates draw exactly, without a mouse", () => {
    const { editor } = make();
    expect(editor.typed("l").ok).toBe(true);
    editor.typed("0,0");
    editor.typed("@100,0");
    expect(line(editor)).toMatchObject({ a: [0, 0], b: [100, 0] });
  });

  it("relative coordinates chain from the last point; polar works too", () => {
    const { editor } = make();
    editor.typed("l");
    editor.typed("10,10");
    editor.typed("@0,40");
    editor.typed("@10<0");
    editor.typed("@10<90");
    // after the first line ends at (10, 50): the next click was @10<0 => first point (20, 50),
    // then @10<90 from there => (20, 60)
    expect(line(editor, 1)).toMatchObject({ a: [20, 50] });
    expect(line(editor, 1).b[1] as number).toBeCloseTo(60, 9);
  });

  it("aliases switch tools and run commands", () => {
    const { editor } = make();
    editor.typed("c");
    expect(editor.toolId).toBe("circle");
    editor.typed("pl");
    expect(editor.toolId).toBe("polyline");
    editor.typed("0,0");
    editor.typed("5,0");
    editor.typed("5,5");
    editor.key("Enter");
    expect(entities(editor)).toHaveLength(1);
    editor.typed("u");
    expect(entities(editor)).toHaveLength(0);
    editor.typed("redo");
    expect(entities(editor)).toHaveLength(1);
  });

  it("gives clear feedback for mistakes instead of throwing", () => {
    const { editor } = make();
    expect(editor.typed("")).toMatchObject({ ok: false });
    expect(editor.typed("banana")).toEqual({ ok: false, message: 'unknown command "banana"' });
    expect(editor.typed("5,5")).toMatchObject({
      ok: false,
      message: expect.stringMatching(/drawing tool first/),
    });
  });
});

describe("notifications", () => {
  it("bumps the version and notifies on every change, until unsubscribed", () => {
    const { editor } = make();
    let calls = 0;
    const off = editor.subscribe(() => calls++);
    const v0 = editor.version;
    editor.setTool("line");
    click(editor, [0, 0]);
    expect(calls).toBeGreaterThan(0);
    expect(editor.version).toBeGreaterThan(v0);
    off();
    const before = calls;
    click(editor, [10, 10]);
    expect(calls).toBe(before);
  });

  it("hint changes as the gesture progresses", () => {
    const { editor } = make();
    editor.setTool("line");
    expect(editor.hint).toMatch(/start point/);
    click(editor, [0, 0]);
    expect(editor.hint).toMatch(/end point/);
  });
});
```

They read like user stories: _draw a line with two clicks_, _snap to the end of an existing line_, _typed relative points_, _undo and redo_, _a failed command shows a message and leaves the drawing alone_, _selection is pruned when its entity is undone away_. Run them:

```text
$ pnpm vitest run packages/editor/src/editor.test.ts
RUN  v5.1.0 ~/cadweb

 Test Files  1 passed (1)
      Tests  25 passed (25)
```

## 12.5 Fuzz testing the whole editor

Example tests check the paths you thought of. Real users do the paths you did not: press Escape in the middle of a move, click on top of the entity they just drew, type `@@`, undo twice with nothing to undo, switch tools mid-gesture. A **fuzz test** generates long random sequences of such events and checks that the _invariants_ still hold.

**`packages/editor/src/editor.fuzz.test.ts`**

```ts
import { createDrawing, defaultRegistry, EntitySchema, hashDrawing } from "@cadweb/doc-model";
import { Engine, memorySink, replay, sequentialIds } from "@cadweb/engine";
import { bboxesIntersect } from "@cadweb/geometry";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Editor } from "./editor";
import { SpatialIndex } from "./spatial/spatial-index";
import type { ToolId } from "./tools";

type Ev =
  | { k: "tool"; id: ToolId }
  | { k: "ptr"; type: "down" | "move" | "up"; x: number; y: number; shift: boolean; px: number }
  | { k: "key"; key: string }
  | { k: "type"; text: string }
  | { k: "undo" | "redo" | "delete" };

// Small integer coordinates make coincidences (same point twice, clicks ON entities) common,
// which is exactly where tools tend to break.
const coord = fc.integer({ min: -30, max: 30 });
const arbEvent: fc.Arbitrary<Ev> = fc.oneof(
  {
    weight: 2,
    arbitrary: fc
      .constantFrom<ToolId>("select", "line", "circle", "rect", "polyline", "move")
      .map((id) => ({ k: "tool" as const, id })),
  },
  {
    weight: 12,
    arbitrary: fc.record({
      k: fc.constant("ptr" as const),
      type: fc.constantFrom("down" as const, "move" as const, "up" as const),
      x: coord,
      y: coord,
      shift: fc.boolean(),
      px: fc.constantFrom(0.05, 1, 3),
    }),
  },
  {
    weight: 3,
    arbitrary: fc
      .constantFrom("Escape", "Enter", "c", "x")
      .map((key) => ({ k: "key" as const, key })),
  },
  {
    weight: 3,
    arbitrary: fc
      .constantFrom(
        "0,0",
        "10,10",
        "@5,0",
        "@3<45",
        "@-5,2",
        "l",
        "c",
        "rec",
        "pl",
        "m",
        "s",
        "u",
        "redo",
        "e",
        "esc",
        "garbage",
        "@@",
        "1,",
        "  ",
        "99999999999999999999,1",
      )
      .map((text) => ({ k: "type" as const, text })),
  },
  {
    weight: 2,
    arbitrary: fc
      .constantFrom("undo" as const, "redo" as const, "delete" as const)
      .map((k) => ({ k })),
  },
);

const apply = (editor: Editor, ev: Ev) => {
  switch (ev.k) {
    case "tool":
      return editor.setTool(ev.id);
    case "ptr":
      return editor.pointer({
        type: ev.type,
        world: [ev.x, ev.y],
        shift: ev.shift,
        pixelSize: ev.px,
      });
    case "key":
      return editor.key(ev.key);
    case "type":
      return void editor.typed(ev.text);
    case "undo":
      return editor.undo();
    case "redo":
      return editor.redo();
    case "delete":
      return editor.deleteSelection();
  }
};

describe("Editor fuzzing: random user chaos", () => {
  it("never throws, never corrupts the drawing, and the log always replays to the live state", () => {
    fc.assert(
      fc.property(
        fc.array(arbEvent, { maxLength: 120 }),
        fc.constantFrom(0, 5),
        (events, gridSize) => {
          const sink = memorySink();
          const initial = createDrawing("d");
          const editor = new Editor({
            engine: new Engine({ drawing: initial, ids: sequentialIds(), sink }),
            gridSize,
          });

          for (const ev of events) apply(editor, ev); // must not throw

          const doc = editor.engine.doc;
          // 1. every entity is valid
          for (const e of Object.values(doc.entities))
            expect(EntitySchema.safeParse(e).success).toBe(true);
          // 2. event sourcing still holds
          expect(hashDrawing(replay(initial, sink.records))).toBe(hashDrawing(doc));
          // 3. the selection only names entities that exist
          for (const id of editor.selection.ids) expect(doc.entities[id]).toBeDefined();
          // 4. the incrementally maintained index matches a fresh one
          const fresh = new SpatialIndex();
          fresh.rebuild(doc);
          expect(editor.index.size).toBe(fresh.size);
          for (const id of Object.keys(doc.entities))
            expect(editor.index.boundsOf(id)).toEqual(fresh.boundsOf(id));
          // 5. and window search matches brute force
          const box = { minX: -10, minY: -10, maxX: 10, maxY: 10 };
          const brute = Object.values(doc.entities)
            .filter((e) => bboxesIntersect(defaultRegistry.bounds(e), box))
            .map((e) => e.id);
          expect([...editor.index.search(box)].sort()).toEqual([...brute].sort());
        },
      ),
      { numRuns: 300 },
    );
  });

  it("undoing everything the user did always returns to the empty drawing", () => {
    fc.assert(
      fc.property(fc.array(arbEvent, { maxLength: 100 }), (events) => {
        const initial = createDrawing("d");
        const editor = new Editor({
          engine: new Engine({ drawing: initial, ids: sequentialIds() }),
          gridSize: 5,
        });
        for (const ev of events) apply(editor, ev);
        while (editor.engine.canUndo) editor.undo();
        expect(hashDrawing(editor.engine.doc)).toBe(hashDrawing(initial));
      }),
      { numRuns: 200 },
    );
  });
});
```

Study the generator. Coordinates are small integers from -30 to 30, deliberately: with a tiny world, "click exactly on an existing endpoint" and "the same point twice" happen constantly, and those coincidences are where tools break. The typed inputs include garbage (`"garbage"`, `"@@"`, `"1,"`, `"  "`, a huge number) because the command bar will receive garbage.

After every random session the test asserts five things:

1. nothing threw, and **every entity still passes the schema**;
2. **event sourcing still holds**: replaying the log reproduces the live drawing, hash for hash;
3. the selection only names entities that **exist**;
4. the **incrementally maintained index equals a freshly built one**;
5. a window search equals a **brute-force** scan.

A second property says: whatever the user did, pressing undo until it stops returns the empty drawing.

```text
$ pnpm vitest run packages/editor/src/editor.fuzz.test.ts
RUN  v5.1.0 ~/cadweb

 Test Files  1 passed (1)
      Tests  2 passed (2)
```

## 12.6 Break it on purpose

Stop the index from learning about commits (so it goes stale after every draw):

**Sabotage:** in `packages/editor/src/editor.ts`, change

```ts
this.index.applyCommit(record, doc);
```

to

```ts
```

Run `pnpm vitest run packages/editor`:

```text
  × never throws, never corrupts the drawing, and the log always replays to the live state
  × snaps a new line's start exactly onto an existing endpoint
  × the snap tolerance is in PIXELS: zoomed in, the same distance no longer snaps
  × click selects, click on nothing clears
  × shift-click adds and removes
  × the click tolerance is in pixels too
Tests  11 failed | 83 passed (94)
```

Restore the line and the tests are green again.

Forget to prune the selection when entities disappear:

**Sabotage:** in `packages/editor/src/editor.ts`, change

```ts
this.selection.prune(doc);
```

to

```ts
```

Run `pnpm vitest run packages/editor`:

```text
  × undoing a creation removes it from the selection too
Tests  1 failed | 93 passed (94)
```

Restore the line and the tests are green again.

Treat relative points as absolute:

**Sabotage:** in `packages/editor/src/typed-input.ts`, change

```ts
if (m) return add(last, [Number(m[1]), Number(m[2])]);
```

to

```ts
if (m) return [Number(m[1]), Number(m[2])];
```

Run `pnpm vitest run packages/editor`:

```text
  × relative coordinates chain from the last point; polar works too
  × relative to the last point
  × relative entry is just a shift of the last point
Tests  3 failed | 91 passed (94)
```

Restore the line and the tests are green again.

> **A lesson about the tests themselves.** When this tutorial was verified, the "forget to prune" mutant was caught by an _example_ test but not by the fuzz test. The fuzz test checks that the selection names existing entities, but its generator rarely builds a selection and then removes exactly that entity. Fuzzing finds what you thought to assert, in situations you did not think of; examples pin down the specific situations you care about. You need both, and sabotage experiments are how you find out which one is carrying the weight.

## 12.7 Checkpoint

```text
$ pnpm test && pnpm typecheck && pnpm lint
$ git add -A && git commit -m "feat(editor): Editor facade, typed input, aliases, fuzz tests"
```

**What you have:** a complete, headless editing experience. Everything a user can do with a mouse and keyboard is a method call on `Editor`, and everything the screen needs is a property of it. **Next:** turn the editor's state into a _picture_, without choosing a graphics library yet.

[← Step 11](11-tools.md) · [Step 13: scene and renderer →](13-scene-and-renderer.md)
