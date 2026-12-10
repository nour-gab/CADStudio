# Step 11: Tools as state machines (`@cadweb/editor`, part 3)

**Goal:** the Line, Circle, Rectangle, Polyline, Select and Move tools: the code that turns _clicks_ into _commands_, with a live preview while you draw. Still headless, still fully tested.

> **Roadmap note (M2).** From M2 on, tools collect the arguments of a command declared in the command registry instead of building engine commands themselves ([ADR 0005](adr/0005-command-registry.md)). The state-machine design here stays the same.

> **In this repo.** The code below is the original tutorial's, written for the original engine API. The repo keeps its design: a tool is a pure `reduce(state, input, ctx)`, requests instead of side effects, a `phase` in every state, the `twoClickTool` factory, and hints derived from state. It changes what matters for exact drawings, the agent and big drawings. The next section shows what changed and why. Code: [`tools/`](../packages/editor/src/tools/), [`commands.ts`](../packages/engine/src/commands.ts), [ADR 0012](adr/0012-commands-carry-picked-points.md).

## How this step was built in the repo

| # | Tutorial | Repo | Why it matters |
|---|---|---|---|
| 1 | rectangle sends `origin + width/height`; move sends `delta` | **the picked points**: `rectangle {a, b}`, `move {from, to}` ([ADR 0012](adr/0012-commands-carry-picked-points.md)) | 34% of snapped corners missed the picked point by one rounding step: hairline gaps for hatch, joins and eval checkers |
| 2 | ghosts drawn by separate ghost code | **preview = dry run of the very command a click would commit** | the ghost cannot disagree with the result; every M2 command (trim, fillet, offset) gets a preview for free |
| 3 | degenerate = closer than an absolute `1e-9` | **the command's own schema decides**, plus a dry run for overflow | one source of truth; no unit-dependent constant; never emits a command the engine rejects (found: a move to 1e308 overflowed to `Infinity`) |
| 4 | everything on layer 0 | **current layer** in `ToolContext.layerId` | students draw walls, axes and dimensions on their own layers |
| 5 | move reads the selection at the second click | **captures the entities at the base click**; skips locked layers; ends quietly if they were deleted | the commit is what the preview showed, whatever an agent, a script or an undo did meanwhile |
| 6 | select: click or box by which `move` events arrived | **by where the pointer is released**; a press mid-gesture restarts | touch screens and the agent send `down`, `up` with nothing between; a release lost outside the window no longer kills the next click |
| 7 | polyline: Enter, C, Esc | **+ Backspace** takes a vertex back; **a click on the start closes** (no duplicate closing vertex) | the two things students do most when a polyline goes wrong |
| 8 | move preview of any size | **first 2,000 entities + an outline** of the whole selection | select-all on 100k entities: 87 ms → 2 ms per mouse move |
| 9 | examples check command *names* | examples check **arguments**; properties check the **contract** of every tool against the real engine | a rectangle tool with wrong corners passed every tutorial test |

### 1 · What you snap is what you get

```mermaid
flowchart LR
  subgraph T["tutorial"]
    direction TB
    T1["snap opposite corner<br/>(7.684, 0)"] --> T2["width = 7.684 − 0.403"] --> T3["corner = 0.403 + width<br/>= 7.684000000000001 ❌"]
  end
  subgraph R["repo"]
    direction TB
    R1["snap opposite corner<br/>(7.684, 0)"] --> R2["rectangle { a, b }<br/>b is the click"] --> R3["corner = b<br/>= 7.684 ✅"]
  end
```

```mermaid
xychart-beta
  title "Snapped points that miss the picked point (0.001 grid, |x| ≤ 1000)"
  x-axis ["rectangle corner (tutorial)", "move base (tutorial)", "rectangle corner (repo)", "move base (repo)"]
  y-axis "% of gestures" 0 --> 40
  bar [34.5, 34.8, 0, 0]
```

The engine's `move` and `copy` use `anchoredTranslation(from, to)`: a coordinate equal to the base point's lands **exactly** on the destination's, every other one moves by `to − from`. With `from = [0, 0]` it is bit-identical to the old `delta`, so displacements behave as before. Nudging the offset inside the tool cannot work: no float offset exists for about one pair in five.

### 2 · Previews are dry runs

```mermaid
flowchart LR
  C["cursor"] --> Q["what would a click here commit?<br/>commandAt(state, cursor)"]
  K["click"] --> Q
  Q --> D["dryRun: command.build(doc)<br/>with ghost ids → entities<br/>null if rejected or not finite"]
  D -->|mouse move| G["ghosts<br/>(drawn dashed)"]
  D -->|click, if not null| E["engine.execute(command)"]
```

One function answers both questions, so the preview and the commit cannot drift apart. The dry run reads the ops directly (create; patch = shallow merge) instead of calling `applyOps`, which copies the entity container per op. The contract property checks every ghost against what the engine really commits.

### 3 · The tools

```mermaid
stateDiagram-v2
  direction LR
  state "Select" as S {
    [*] --> idle
    idle --> pressed: down (pick under cursor)
    pressed --> dragging: move beyond tolerance
    pressed --> idle: up near press → click select
    pressed --> idle: up far from press → box select
    dragging --> idle: up → window (→) / crossing (←)
    pressed --> pressed: down (lost release: restart)
    dragging --> pressed: down (restart)
  }
```

```mermaid
stateDiagram-v2
  direction LR
  state "Polyline" as P {
    [*] --> idle
    idle --> drawing: click (first vertex)
    drawing --> drawing: click (add) · Backspace (take back)
    drawing --> idle: Enter (≥2, open) · C (≥3, closed)
    drawing --> idle: click on the start (≥3) → closed
    drawing --> idle: Esc · Backspace on the last vertex
  }
```

```mermaid
stateDiagram-v2
  direction LR
  state "Move" as M {
    [*] --> idle
    idle --> based: click, with movable entities selected (captures ids + bounds)
    based --> idle: click → move { ids, from: base, to: click }
    based --> based: click on the base, or where the dry run fails
    based --> idle: Esc · everything captured was deleted
  }
```

Line, circle and rectangle are the tutorial's `twoClickTool` (idle → armed → idle). Each prompt is one command argument, so a human's two clicks log exactly the command an agent would call with those points (property-tested).

### 4 · The contract, tested for every tool

```mermaid
flowchart TB
  G["random drawing (shared testkit sessions:<br/>layers, hide/lock, undo)"] --> P["random gestures for a random tool:<br/>grid points, entity vertices, survey coords, ±1e308,<br/>Enter · C · Backspace · Esc, click the start"]
  P --> R["reduce with frozen state and input"]
  R --> A1["never throws, never mutates"]
  R --> A2["every command runs on the real engine"]
  R --> A3["ghosts at the click point = what the engine committed"]
  R --> A4["hints non-empty, ghosts are valid entities on existing layers"]
  R --> A5["Escape → initial(), from any state"]
  R --> A6["same inputs → same states, commands, selections"]
```

The first version of the generator committed only **4 polylines in 3,000 runs**: random keys rarely follow enough clicks. Whole gestures ("click 1–5 points, then a key or a click on the start") raised that to about 460, including about 90 closed by a click, each checked against its preview. 300 runs in CI, stress-tested at 3,000. The stress run is what found the move that overflowed to `Infinity`.

### 5 · Big selections

```mermaid
xychart-beta
  title "Move preview per mouse move, 100k entities selected (ms; 16.7 = one frame)"
  x-axis ["full dry run", "2,000 + outline"]
  y-axis "ms" 0 --> 90
  bar [87, 2]
```

| Moment | Cost at 100k selected | Notes |
|---|---|---|
| base click | 23 ms | captures ids and the selection's bounds once |
| each mouse move | 2 ms | first 2,000 entities + outline (`MAX_PREVIEW_ENTITIES`) |
| destination click | 100 ms | full dry run: validity stays exact. The engine's commit then dominates ([known limit](05b-hardening.md#known-limit-the-entity-container-is-copied-per-commit)) |

### 6 · Break it on purpose

Each improvement was broken on purpose. All 16 sabotages are caught:

```mermaid
xychart-beta
  title "Failing tests per sabotage"
  x-axis ["anchor dropped", "rect from width", "preview uses delta", "selection at 2nd click", "locks ignored", "no dry run", "no finiteness", "factory throws", "release = click", "press ignored", "no close on start", "no Backspace", "degenerate → idle", "no Escape", "wobble = drag", "layer ignored"]
  y-axis "failing tests" 0 --> 6
  bar [5, 1, 1, 1, 1, 2, 2, 4, 2, 1, 2, 1, 2, 3, 1, 3]
```

"No dry run" first survived: random runs reach an overflowing move only rarely (it took 3,000 runs to find it). The example "ignores a destination whose move would overflow" now pins it.

### API notes for later steps

| The tutorial writes | Use instead |
|---|---|
| `createRectangle({ origin, width, height })` (Step 13 tests) | `createRectangle({ a, b })`, opposite corners |
| `moveEntities({ ids, delta })` (Step 13 tests) | `moveEntities({ ids, from: [0, 0], to: delta })` |
| Step 12 `#context()`: `hit: (p) => this.index.hit(doc, p, tolerance)` | `pick: (p) => this.index.pick(doc, p, tolerance)`, and `layerId: DEFAULT_LAYER_ID` (a current-layer setting comes with the layer panel) |
| Step 12 `#dispatch` resets the tool when a command fails | keep it: tools never emit a failing command (property-tested), but the engine stays the judge |
| `Preview.ghosts` ids `"ghost"`, `ghost-<id>` | `ghost:<id>` for a changed entity, `ghost:new-<n>` for a created one, `ghost:outline` for a big selection's outline |
| Step 12 tests: `commands` checked by name | also check `args`: the points are the clicks, unchanged |

## The ideas

**A tool is a pure function.** The **State pattern** in its purest form:

```text
reduce(state, input, context) -> { state, commands?, select? }
```

`state` is a plain object with a `phase` (`"idle"`, `"armed"`, `"dragging"`...). `input` is a pointer event or a key. The tool does **not** touch the engine, the selection or the screen. It _returns requests_: "go to this state, run these commands, change the selection like this". To test a tool you feed it a sequence of inputs and look at what comes out. No mocks, no DOM, no timers.

**Why so strict?** Three payoffs. (1) Every tool is testable with plain data. (2) The agent you will add later can _use the same tools_ by sending the same inputs, so a human drawing a line and an AI drawing a line produce the same commands in the log. (3) The status-bar prompt ("LINE: click the end point") is just a function of the state, so it can never get out of sync with what the tool is really waiting for.

**Previews are not history.** While you draw, a rubber-band line follows the cursor. That is a **ghost**: a temporary entity returned by `preview(...)`. It is never added to the document and never logged. Only the final `createLine` command is.

**Reuse through a factory.** Line, circle and rectangle all follow "click, click, done". One factory (`twoClickTool`) builds all three and each supplies only what differs: how to make the command and how to draw the ghost.

**Degenerate input is ignored, not an error.** A second click on the same spot would make a zero-length line. The tool simply stays armed and waits for a better click.

**Select distinguishes click from drag.** Press, then _move more than the tolerance_, and it becomes a box drag; shaky clicks stay clicks. The box direction decides the mode: left-to-right = **window**, right-to-left = **crossing** (Step 9).

## 11.1 The contract

**`packages/editor/src/tools/types.ts`**

```ts
import type { Drawing, Entity, EntityRegistry } from "@cadweb/doc-model";
import type { Command } from "@cadweb/engine";
import type { BBox, Vec2 } from "@cadweb/geometry";
import type { SelectionMode } from "../selection";

export type ToolId = "select" | "line" | "circle" | "rect" | "polyline" | "move";

/** What the editor tells a tool. `point` is already snapped (when the tool wants snapping); `raw` is not. */
export type PointerInput = {
  readonly type: "down" | "move" | "up";
  readonly point: Vec2;
  readonly raw: Vec2;
  readonly shift: boolean;
};
export type KeyInput = { readonly type: "key"; readonly key: string };
export type ToolInput = PointerInput | KeyInput;

export type SelectAction = { readonly ids: string[]; readonly mode: SelectionMode } | "clear";

/** Read-only facts about the editor a tool may need. Tools never touch the engine directly. */
export type ToolContext = {
  readonly doc: Drawing;
  readonly selection: readonly string[];
  readonly registry: EntityRegistry;
  /** One selection-click tolerance, in world units. */
  readonly tolerance: number;
  hit(point: Vec2): string | null;
  boxSelect(box: BBox, mode: "window" | "crossing"): string[];
};

/** What a tool asks the editor to do. The tool itself never changes anything. */
export type ToolResult<S> = {
  readonly state: S;
  readonly commands?: Command[];
  readonly select?: SelectAction;
};

/** Temporary visuals while a tool is mid-gesture: ghost entities and a rubber-band box. Not in the log. */
export type Preview = {
  readonly ghosts: Entity[];
  readonly box?: BBox & { readonly mode: "window" | "crossing" };
};
export const NO_PREVIEW: Preview = { ghosts: [] };

/**
 * STATE pattern, in its purest form: a tool is a function (state, input) -> (new state, requests).
 * No hidden fields, no side effects. To test a tool you feed it inputs and look at what comes out.
 * Every state is an object with a `phase` so the UI and the tests can name where the tool is.
 */
export interface Tool<S extends { phase: string } = { phase: string }> {
  readonly id: ToolId;
  readonly label: string;
  /** Should the editor snap the pointer for this tool? (Select works on the raw pointer.) */
  readonly snaps: boolean;
  initial(): S;
  reduce(state: S, input: ToolInput, ctx: ToolContext): ToolResult<S>;
  preview(state: S, cursor: Vec2, ctx: ToolContext): Preview;
  /** The prompt shown in the status bar, like AutoCAD's command line prompt. */
  hint(state: S, ctx: ToolContext): string;
}
```

Read the comments in `ToolContext`: a tool gets a **read-only** view (`doc`, `selection`, `registry`) and two query functions (`hit`, `boxSelect`). It gets no `engine`, so it _cannot_ change anything even by accident.

## 11.2 Ghosts

**`packages/editor/src/tools/ghosts.ts`**

```ts
import { DEFAULT_LAYER_ID, type Entity } from "@cadweb/doc-model";
import type { Vec2 } from "@cadweb/geometry";

/** Ghost entities are ordinary entities with a throwaway id. The renderer draws them with ghost styling. */
export const ghostLine = (a: Vec2, b: Vec2): Entity => ({
  id: "ghost",
  type: "line",
  layerId: DEFAULT_LAYER_ID,
  a,
  b,
});

export const ghostCircle = (c: Vec2, r: number): Entity => ({
  id: "ghost",
  type: "circle",
  layerId: DEFAULT_LAYER_ID,
  c,
  r: Math.max(r, 1e-9),
});

export const ghostPolyline = (pts: Vec2[], closed: boolean): Entity => ({
  id: "ghost",
  type: "polyline",
  layerId: DEFAULT_LAYER_ID,
  pts,
  closed,
});
```

Ghosts reuse the normal entity shapes with a throwaway id (`"ghost"`), so the renderer in Step 13 draws them with the same code as real entities, just dashed and yellow.

## 11.3 Line, circle, rectangle

**`packages/editor/src/tools/two-click.ts`**

```ts
import type { Entity } from "@cadweb/doc-model";
import { type Command, createCircle, createLine, createRectangle } from "@cadweb/engine";
import { distance, nearlyEqual, type Vec2 } from "@cadweb/geometry";
import { ghostCircle, ghostLine, ghostPolyline } from "./ghosts";
import { NO_PREVIEW, type Tool, type ToolId } from "./types";

type TwoClickState = { phase: "idle" } | { phase: "armed"; first: Vec2 };

/**
 * Line, circle and rectangle all follow the same gesture: click, click, done.
 * One factory builds all three; each supplies only what differs (the command and the ghost).
 */
const twoClickTool = (opts: {
  id: ToolId;
  label: string;
  firstPrompt: string;
  secondPrompt: string;
  /** Returns the command to run, or null when the gesture is degenerate (e.g. zero length). */
  command(first: Vec2, second: Vec2): Command | null;
  ghost(first: Vec2, cursor: Vec2): Entity | null;
}): Tool<TwoClickState> => ({
  id: opts.id,
  label: opts.label,
  snaps: true,
  initial: () => ({ phase: "idle" }),
  reduce(state, input) {
    if (input.type === "key") {
      // Escape always backs out to the start of the gesture.
      return { state: input.key === "Escape" ? { phase: "idle" } : state };
    }
    if (input.type !== "down") return { state };
    if (state.phase === "idle") return { state: { phase: "armed", first: input.point } };
    const command = opts.command(state.first, input.point);
    // A degenerate second click (same spot) is ignored: stay armed and wait for a better one.
    if (!command) return { state };
    return { state: { phase: "idle" }, commands: [command] };
  },
  preview(state, cursor) {
    if (state.phase !== "armed") return NO_PREVIEW;
    const g = opts.ghost(state.first, cursor);
    return g ? { ghosts: [g] } : NO_PREVIEW;
  },
  hint: (state) => (state.phase === "idle" ? opts.firstPrompt : opts.secondPrompt),
});

export const lineTool = twoClickTool({
  id: "line",
  label: "Line",
  firstPrompt: "LINE: click the start point (or type x,y)",
  secondPrompt: "LINE: click the end point (Esc cancels)",
  command: (a, b) => (nearlyEqual(a, b, 1e-9) ? null : createLine({ a, b })),
  ghost: (a, b) => ghostLine(a, b),
});

export const circleTool = twoClickTool({
  id: "circle",
  label: "Circle",
  firstPrompt: "CIRCLE: click the centre (or type x,y)",
  secondPrompt: "CIRCLE: click a point on the circle (Esc cancels)",
  command: (c, p) => {
    const r = distance(c, p);
    return r > 1e-9 ? createCircle({ c, r }) : null;
  },
  ghost: (c, p) => ghostCircle(c, distance(c, p)),
});

export const rectTool = twoClickTool({
  id: "rect",
  label: "Rectangle",
  firstPrompt: "RECTANGLE: click the first corner (or type x,y)",
  secondPrompt: "RECTANGLE: click the opposite corner (Esc cancels)",
  command: (p, q) => {
    const width = Math.abs(q[0] - p[0]);
    const height = Math.abs(q[1] - p[1]);
    if (width < 1e-9 || height < 1e-9) return null;
    return createRectangle({ origin: [Math.min(p[0], q[0]), Math.min(p[1], q[1])], width, height });
  },
  ghost: (p, q) => ghostPolyline([p, [q[0], p[1]], q, [p[0], q[1]]], true),
});
```

## 11.4 Polyline

**`packages/editor/src/tools/polyline.ts`**

```ts
import { createPolyline } from "@cadweb/engine";
import { nearlyEqual, type Vec2 } from "@cadweb/geometry";
import { ghostPolyline } from "./ghosts";
import { NO_PREVIEW, type Tool } from "./types";

type PolylineState = { phase: "idle" } | { phase: "drawing"; pts: Vec2[] };

/** Click to add vertices. Enter finishes an open polyline, "c" closes it, Escape throws it away. */
export const polylineTool: Tool<PolylineState> = {
  id: "polyline",
  label: "Polyline",
  snaps: true,
  initial: () => ({ phase: "idle" }),
  reduce(state, input) {
    if (input.type === "key") {
      if (input.key === "Escape") return { state: { phase: "idle" } };
      if (state.phase !== "drawing") return { state };
      const enter = input.key === "Enter" && state.pts.length >= 2;
      const close = input.key.toLowerCase() === "c" && state.pts.length >= 3;
      if (enter || close) {
        return {
          state: { phase: "idle" },
          commands: [createPolyline({ pts: state.pts, closed: close })],
        };
      }
      return { state };
    }
    if (input.type !== "down") return { state };
    const pts = state.phase === "drawing" ? state.pts : [];
    const last = pts.at(-1);
    if (last && nearlyEqual(last, input.point, 1e-9)) return { state }; // ignore a double click
    return { state: { phase: "drawing", pts: [...pts, input.point] } };
  },
  preview(state, cursor) {
    if (state.phase !== "drawing") return NO_PREVIEW;
    return { ghosts: [ghostPolyline([...state.pts, cursor], false)] };
  },
  hint: (state) =>
    state.phase === "idle"
      ? "POLYLINE: click the first point (or type x,y)"
      : `POLYLINE: click the next point (${state.pts.length} so far). Enter finishes, C closes, Esc cancels`,
};
```

## 11.5 Select

**`packages/editor/src/tools/select.ts`**

```ts
import { type BBox, bboxOfPoints, distance, type Vec2 } from "@cadweb/geometry";
import { NO_PREVIEW, type Tool } from "./types";

type SelectState =
  | { phase: "idle" }
  | { phase: "pressed"; start: Vec2; hitId: string | null; shift: boolean }
  | { phase: "dragging"; start: Vec2; shift: boolean };

const boxOf = (a: Vec2, b: Vec2): BBox => bboxOfPoints([a, b]);

/**
 * Click picks the entity under the cursor; shift-click toggles it; clicking empty space clears.
 * Press and DRAG draws a selection box, AutoCAD style:
 *   left -> right  = "window":   only entities fully inside the box
 *   right -> left  = "crossing": every entity the box touches
 */
export const selectTool: Tool<SelectState> = {
  id: "select",
  label: "Select",
  snaps: false,
  initial: () => ({ phase: "idle" }),
  reduce(state, input, ctx) {
    if (input.type === "key") {
      if (input.key !== "Escape") return { state };
      return state.phase === "idle" ? { state, select: "clear" } : { state: { phase: "idle" } }; // Esc mid-drag just cancels the box
    }

    if (input.type === "down" && state.phase === "idle") {
      return {
        state: {
          phase: "pressed",
          start: input.point,
          hitId: ctx.hit(input.point),
          shift: input.shift,
        },
      };
    }

    if (input.type === "move" && state.phase === "pressed") {
      // Only become a drag once the pointer has really moved, so shaky clicks stay clicks.
      return distance(state.start, input.point) > ctx.tolerance
        ? { state: { phase: "dragging", start: state.start, shift: state.shift } }
        : { state };
    }

    if (input.type === "up" && state.phase === "pressed") {
      const idle = { phase: "idle" } as const;
      if (state.hitId) {
        return {
          state: idle,
          select: { ids: [state.hitId], mode: state.shift ? "toggle" : "replace" },
        };
      }
      return state.shift ? { state: idle } : { state: idle, select: "clear" };
    }

    if (input.type === "up" && state.phase === "dragging") {
      const mode = input.point[0] >= state.start[0] ? "window" : "crossing";
      const ids = ctx.boxSelect(boxOf(state.start, input.point), mode);
      return { state: { phase: "idle" }, select: { ids, mode: state.shift ? "add" : "replace" } };
    }

    return { state };
  },
  preview(state, cursor) {
    if (state.phase !== "dragging") return NO_PREVIEW;
    const mode = cursor[0] >= state.start[0] ? "window" : "crossing";
    return { ghosts: [], box: { ...boxOf(state.start, cursor), mode } };
  },
  hint: (state) =>
    state.phase === "idle"
      ? "SELECT: click an entity, or drag a box (left-to-right encloses, right-to-left touches)"
      : "SELECT: release to finish (Esc cancels)",
};
```

## 11.6 Move

**`packages/editor/src/tools/move.ts`**

```ts
import type { Entity } from "@cadweb/doc-model";
import { moveEntities } from "@cadweb/engine";
import { add, nearlyEqual, sub, type Vec2 } from "@cadweb/geometry";
import { NO_PREVIEW, type Tool } from "./types";

type MoveState = { phase: "idle" } | { phase: "based"; base: Vec2 };

/** Moves the CURRENT SELECTION: click a base point, then click where that point should land. */
export const moveTool: Tool<MoveState> = {
  id: "move",
  label: "Move",
  snaps: true,
  initial: () => ({ phase: "idle" }),
  reduce(state, input, ctx) {
    if (input.type === "key") {
      return { state: input.key === "Escape" ? { phase: "idle" } : state };
    }
    if (input.type !== "down") return { state };
    if (state.phase === "idle") {
      // Nothing selected, nothing to move: do not start a gesture that cannot finish.
      return ctx.selection.length === 0
        ? { state }
        : { state: { phase: "based", base: input.point } };
    }
    const delta = sub(input.point, state.base);
    if (nearlyEqual(delta, [0, 0], 1e-9)) return { state };
    return {
      state: { phase: "idle" },
      commands: [moveEntities({ ids: [...ctx.selection], delta })],
    };
  },
  preview(state, cursor, ctx) {
    if (state.phase !== "based") return NO_PREVIEW;
    const delta = sub(cursor, state.base);
    const ghosts = ctx.selection.flatMap((id) => {
      const e = ctx.doc.entities[id];
      if (!e) return [];
      // A ghost is the entity with its points shifted, under a throwaway id.
      return [
        { ...e, ...ctx.registry.mapPoints(e, (p) => add(p, delta)), id: `ghost-${id}` } as Entity,
      ];
    });
    return { ghosts };
  },
  hint: (state, ctx) => {
    if (state.phase === "based") return "MOVE: click the destination (Esc cancels)";
    return ctx.selection.length === 0
      ? "MOVE: select entities first (use the Select tool)"
      : "MOVE: click a base point";
  },
};
```

The move tool moves the **current selection**, so it refuses to start when nothing is selected (the hint tells you why). The ghost is each selected entity with its points shifted, using `registry.mapPoints` from Step 3, so move works for every entity type, including ones you add later.

## 11.7 The tool table

**`packages/editor/src/tools/index.ts`**

```ts
import { moveTool } from "./move";
import { polylineTool } from "./polyline";
import { selectTool } from "./select";
import { circleTool, lineTool, rectTool } from "./two-click";
import type { Tool, ToolId } from "./types";

// biome-ignore lint/suspicious/noExplicitAny: each tool has its own state type; the editor treats them uniformly
export type AnyTool = Tool<any>;

export const tools: Readonly<Record<ToolId, AnyTool>> = {
  select: selectTool,
  line: lineTool,
  circle: circleTool,
  rect: rectTool,
  polyline: polylineTool,
  move: moveTool,
};

export * from "./ghosts";
export * from "./types";
export { circleTool, lineTool, moveTool, polylineTool, rectTool, selectTool };
```

`tools` is a plain record from id to tool: adding a tool is one entry (and a `ToolId`). The only `any` is the type of `AnyTool`: each tool has its own state type, and the editor treats them uniformly through `phase`.

## 11.8 Tests

**`packages/editor/src/tools/tools.test.ts`**

```ts
import { createDrawing, DEFAULT_LAYER_ID, defaultRegistry, type Entity } from "@cadweb/doc-model";
import type { BBox, Vec2 } from "@cadweb/geometry";
import { describe, expect, it } from "vitest";
import { tools } from "./index";
import type { PointerInput, ToolContext, ToolInput } from "./types";

/** A stand-in for the editor: lets us feed a tool inputs without any engine or UI. */
const ctx = (over: Partial<ToolContext> = {}): ToolContext => ({
  doc: createDrawing("d"),
  selection: [],
  registry: defaultRegistry,
  tolerance: 5,
  hit: () => null,
  boxSelect: () => [],
  ...over,
});
const ptr = (type: PointerInput["type"], p: Vec2, shift = false): PointerInput => ({
  type,
  point: p,
  raw: p,
  shift,
});
const key = (k: string): ToolInput => ({ type: "key", key: k });

/** Run a list of inputs through a tool, returning the final state and everything it asked for. */
const drive = (id: keyof typeof tools, inputs: ToolInput[], c: ToolContext = ctx()) => {
  const tool = tools[id];
  let state = tool.initial();
  const commands: string[] = [];
  const selects: unknown[] = [];
  for (const input of inputs) {
    const r = tool.reduce(state, input, c);
    state = r.state;
    for (const cmd of r.commands ?? []) commands.push(cmd.name);
    if (r.select) selects.push(r.select);
  }
  return { state, commands, selects };
};

describe("line tool", () => {
  it("click, click -> one line.create, back to idle", () => {
    const r = drive("line", [ptr("down", [0, 0]), ptr("down", [10, 0])]);
    expect(r.commands).toEqual(["line.create"]);
    expect(r.state.phase).toBe("idle");
  });
  it("moves and releases do not advance the gesture", () => {
    const r = drive("line", [
      ptr("move", [1, 1]),
      ptr("up", [1, 1]),
      ptr("down", [0, 0]),
      ptr("move", [5, 5]),
      ptr("up", [5, 5]),
    ]);
    expect(r.state.phase).toBe("armed");
    expect(r.commands).toEqual([]);
  });
  it("Escape cancels", () => {
    expect(drive("line", [ptr("down", [0, 0]), key("Escape")]).state.phase).toBe("idle");
  });
  it("a second click on the same spot is ignored (no zero-length line)", () => {
    const r = drive("line", [ptr("down", [3, 3]), ptr("down", [3, 3])]);
    expect(r.commands).toEqual([]);
    expect(r.state.phase).toBe("armed");
  });
  it("previews a ghost line from the first point to the cursor", () => {
    const tool = tools.line;
    const armed = tool.reduce(tool.initial(), ptr("down", [0, 0]), ctx()).state;
    expect(tool.preview(armed, [4, 5], ctx()).ghosts).toMatchObject([
      { type: "line", a: [0, 0], b: [4, 5] },
    ]);
    expect(tool.preview(tool.initial(), [4, 5], ctx()).ghosts).toEqual([]);
  });
});

describe("circle tool", () => {
  it("centre then a point on the circle", () => {
    expect(drive("circle", [ptr("down", [0, 0]), ptr("down", [3, 4])]).commands).toEqual([
      "circle.create",
    ]);
  });
  it("ignores a zero radius", () => {
    expect(drive("circle", [ptr("down", [2, 2]), ptr("down", [2, 2])]).commands).toEqual([]);
  });
  it("ghost radius is the distance to the cursor", () => {
    const t = tools.circle;
    const armed = t.reduce(t.initial(), ptr("down", [0, 0]), ctx()).state;
    expect(t.preview(armed, [3, 4], ctx()).ghosts).toMatchObject([
      { type: "circle", c: [0, 0], r: 5 },
    ]);
  });
});

describe("rectangle tool", () => {
  it("works whichever corners are clicked first", () => {
    expect(drive("rect", [ptr("down", [10, 10]), ptr("down", [0, 0])]).commands).toEqual([
      "rectangle.create",
    ]);
  });
  it("ignores a flat rectangle (zero width or height)", () => {
    expect(drive("rect", [ptr("down", [0, 0]), ptr("down", [10, 0])]).commands).toEqual([]);
  });
});

describe("polyline tool", () => {
  it("Enter finishes an open polyline", () => {
    const r = drive("polyline", [
      ptr("down", [0, 0]),
      ptr("down", [5, 0]),
      ptr("down", [5, 5]),
      key("Enter"),
    ]);
    expect(r.commands).toEqual(["polyline.create"]);
    expect(r.state.phase).toBe("idle");
  });
  it("C closes it (needs 3 points)", () => {
    expect(
      drive("polyline", [ptr("down", [0, 0]), ptr("down", [5, 0]), ptr("down", [5, 5]), key("c")])
        .commands,
    ).toEqual(["polyline.create"]);
    expect(
      drive("polyline", [ptr("down", [0, 0]), ptr("down", [5, 0]), key("c")]).state.phase,
    ).toBe("drawing");
  });
  it("Enter with fewer than 2 points does nothing", () => {
    const r = drive("polyline", [ptr("down", [0, 0]), key("Enter")]);
    expect(r.commands).toEqual([]);
    expect(r.state.phase).toBe("drawing");
  });
  it("a double click does not add a duplicate vertex", () => {
    const r = drive("polyline", [
      ptr("down", [0, 0]),
      ptr("down", [0, 0]),
      ptr("down", [5, 0]),
      key("Enter"),
    ]);
    expect(r.commands).toEqual(["polyline.create"]);
  });
  it("Escape discards the polyline", () => {
    expect(
      drive("polyline", [ptr("down", [0, 0]), ptr("down", [5, 0]), key("Escape")]).state.phase,
    ).toBe("idle");
  });
});

describe("select tool", () => {
  it("click on an entity replaces the selection with it", () => {
    const r = drive("select", [ptr("down", [1, 1]), ptr("up", [1, 1])], ctx({ hit: () => "e1" }));
    expect(r.selects).toEqual([{ ids: ["e1"], mode: "replace" }]);
  });
  it("shift-click toggles", () => {
    const r = drive(
      "select",
      [ptr("down", [1, 1], true), ptr("up", [1, 1], true)],
      ctx({ hit: () => "e1" }),
    );
    expect(r.selects).toEqual([{ ids: ["e1"], mode: "toggle" }]);
  });
  it("clicking empty space clears; shift-clicking empty space keeps the selection", () => {
    expect(drive("select", [ptr("down", [1, 1]), ptr("up", [1, 1])]).selects).toEqual(["clear"]);
    expect(drive("select", [ptr("down", [1, 1], true), ptr("up", [1, 1], true)]).selects).toEqual(
      [],
    );
  });
  it("a tiny wobble is still a click, a big move becomes a drag", () => {
    const wobble = drive("select", [ptr("down", [0, 0]), ptr("move", [2, 0])]);
    expect(wobble.state.phase).toBe("pressed");
    const drag = drive("select", [ptr("down", [0, 0]), ptr("move", [50, 0])]);
    expect(drag.state.phase).toBe("dragging");
  });
  it("dragging left to right is a WINDOW selection; right to left is CROSSING", () => {
    const calls: Array<[BBox, string]> = [];
    const c = ctx({
      boxSelect: (box, mode) => {
        calls.push([box, mode]);
        return ["a"];
      },
    });
    drive("select", [ptr("down", [0, 0]), ptr("move", [50, 50]), ptr("up", [50, 50])], c);
    drive("select", [ptr("down", [50, 50]), ptr("move", [0, 0]), ptr("up", [0, 0])], c);
    expect(calls.map(([, m]) => m)).toEqual(["window", "crossing"]);
    expect(calls[0]?.[0]).toEqual({ minX: 0, minY: 0, maxX: 50, maxY: 50 });
  });
  it("shift while dragging adds to the selection instead of replacing it", () => {
    const c = ctx({ boxSelect: () => ["a"] });
    const r = drive(
      "select",
      [ptr("down", [0, 0], true), ptr("move", [50, 50], true), ptr("up", [50, 50], true)],
      c,
    );
    expect(r.selects).toEqual([{ ids: ["a"], mode: "add" }]);
  });
  it("Escape clears an idle selection but only cancels a drag in progress", () => {
    expect(drive("select", [key("Escape")]).selects).toEqual(["clear"]);
    const r = drive("select", [ptr("down", [0, 0]), ptr("move", [50, 50]), key("Escape")]);
    expect(r.state.phase).toBe("idle");
    expect(r.selects).toEqual([]);
  });
  it("shows a rubber-band box while dragging", () => {
    const t = tools.select;
    const dragging = { phase: "dragging", start: [0, 0] as Vec2, shift: false };
    expect(t.preview(dragging, [10, 20], ctx()).box).toEqual({
      minX: 0,
      minY: 0,
      maxX: 10,
      maxY: 20,
      mode: "window",
    });
    expect(t.preview(dragging, [-10, 20], ctx()).box?.mode).toBe("crossing");
  });
});

describe("move tool", () => {
  const line: Entity = { id: "e1", type: "line", layerId: DEFAULT_LAYER_ID, a: [0, 0], b: [10, 0] };
  const doc = (() => {
    const d = createDrawing("d");
    d.entities.e1 = line;
    return d;
  })();

  it("does not start without a selection", () => {
    expect(drive("move", [ptr("down", [0, 0])]).state.phase).toBe("idle");
    expect(tools.move.hint({ phase: "idle" }, ctx())).toMatch(/select entities first/);
  });
  it("base point then destination moves the selection", () => {
    const r = drive(
      "move",
      [ptr("down", [0, 0]), ptr("down", [5, 5])],
      ctx({ selection: ["e1"], doc }),
    );
    expect(r.commands).toEqual(["move"]);
  });
  it("a destination equal to the base point is ignored", () => {
    const r = drive(
      "move",
      [ptr("down", [2, 2]), ptr("down", [2, 2])],
      ctx({ selection: ["e1"], doc }),
    );
    expect(r.commands).toEqual([]);
  });
  it("previews ghosts shifted by the cursor offset, leaving real entities alone", () => {
    const c = ctx({ selection: ["e1"], doc });
    const based = tools.move.reduce(tools.move.initial(), ptr("down", [0, 0]), c).state;
    expect(tools.move.preview(based, [3, 4], c).ghosts).toMatchObject([
      { id: "ghost-e1", a: [3, 4], b: [13, 4] },
    ]);
    expect(doc.entities.e1).toEqual(line);
  });
});
```

Look at how short these are. Each test is "feed inputs, check the result". For example _click, click gives one `line.create` and returns to idle_; _Escape cancels_; _a tiny wobble is still a click, a big move becomes a drag_; _dragging left to right is WINDOW and right to left is CROSSING_.

```text
$ pnpm vitest run packages/editor/src/tools
RUN  v5.1.0 ~/cadweb

 Test Files  1 passed (1)
      Tests  27 passed (27)
```

## 11.9 Break it on purpose

A degenerate second click should be ignored, _keeping the first point_. Make it discard the gesture instead:

**Sabotage:** in `packages/editor/src/tools/two-click.ts`, change

```ts
if (!command) return { state };
```

to

```ts
if (!command) return { state: { phase: "idle" } };
```

Run `pnpm vitest run packages/editor/src/tools`:

```text
  × a second click on the same spot is ignored (no zero-length line)
Tests  1 failed | 26 passed (27)
```

Restore the line and the tests are green again.

Remove Escape from the two-click tools:

**Sabotage:** in `packages/editor/src/tools/two-click.ts`, change

```ts
return { state: input.key === "Escape" ? { phase: "idle" } : state };
```

to

```ts
return { state };
```

Run `pnpm vitest run packages/editor/src/tools`:

```text
  × Escape cancels
Tests  1 failed | 26 passed (27)
```

Restore the line and the tests are green again.

Make every tiny wobble a drag (so a click that moves one pixel draws a box and selects nothing):

**Sabotage:** in `packages/editor/src/tools/select.ts`, change

```ts
return distance(state.start, input.point) > ctx.tolerance
```

to

```ts
return distance(state.start, input.point) > 0
```

Run `pnpm vitest run packages/editor/src/tools`:

```text
  × a tiny wobble is still a click, a big move becomes a drag
Tests  1 failed | 26 passed (27)
```

Restore the line and the tests are green again.

## 11.10 Checkpoint

```text
$ pnpm test && pnpm typecheck && pnpm lint
$ git add -A && git commit -m "feat(editor): tools as pure state machines"
```

**What you have:** six tools that are plain functions of (state, input). **Next:** the `Editor`, the one object the UI talks to. It owns the engine, selection, index, snapper and the active tool, and adds the AutoCAD-style command bar.

[← Step 10](10-snapping.md) · [Step 12: the Editor facade, command bar and fuzz tests →](12-editor-facade.md)
