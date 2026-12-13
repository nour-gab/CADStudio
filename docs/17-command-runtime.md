# Step 17: Command runtime, command line and system variables

**Phase A · size L · depends on Part 2 · decides [ADR 0016](adr/0016-commands-as-input-scripts.md) and [ADR 0017](adr/0017-system-variables.md)**

> **In this repo: start state.** Steps 1–15 ticked. **Part 3 prep, one commit before anything else:** (1) work through [Step 16](16-recap-part-2.md) and tick it; (2) fix the dead scroll assertion found in the Step 15 review: in `apps/web/e2e/app.e2e.ts` dispatch a ctrl `WheelEvent` on the canvas and assert `defaultPrevented`, then check that removing `preventDefault()` in `onWheel` fails it; (3) add `pnpm docs:check`: every Mermaid block **rendered** in a real browser with the Mermaid versions GitHub and the preview use, plus links and anchors (parsing alone missed the errors fixed on 2026-12-13); skipped without a browser, run in CI next to `pnpm e2e`.
>
> **What exists:** commands are `defineCommand` specs in `packages/engine/src/commands.ts` (`line.create`, `circle.create`, `polyline.create`, `rect.create`, `move`, `rotate`, `mirror`, `copy`, `delete`, `layer.*`) with `commandSpecs`, `parseCommand`, `toolSchemas()`; aliases are a hard-coded table in `packages/editor/src/aliases.ts`; typed points are `parseTypedPoint` in `editor/src/typed-input.ts`; tools are reducers in `editor/src/tools/` with previews as dry runs (`command-preview.ts`); the log records picks (ADR 0013); the CLI REPL (`apps/cli/src/session.ts`) has its own shorthand parser; grid spacing and pixel tolerance are `EditorOptions`.
>
> **Touches:** new `packages/commands` and `packages/evals`; `editor` (aliases and typed input move out, tools become scripts, options become sysvars); `apps/cli` (the REPL runs on the runtime, so the headless client and the parity harness are the same code); `apps/web` (command line UI); `.dependency-cruiser.cjs` (`commands`, `evals`).
>
> **Hands off:** `Request`/`Answer`, `Runtime` and its state, the registry (`CommandDef`), `vars.get/set`, the `.scr` runner, the parity harness, the eval task schema and runner. Every later step adds commands, variables, sessions and tasks to these.
>
> **Checkpoint:** `pnpm check`, `pnpm e2e`, `pnpm docs:check` green; tick Step 17 in [progress](progress.md).

## Why

The command line *is* the product for a trained user: they type `C` ↵, read `Specify center point for circle or [3P/2P/Ttr (tan tan radius)]:`, type `2P` or click, and never look at a toolbar. Every later step adds commands; this step builds the one runtime they all run on, and the command line that drives it. Get this wrong and 120 commands inherit the bug.

## Scope

| In | Out (later step) |
|---|---|
| new package `@cadweb/commands`: registry, runtime, input requests, keyword parser, sysvar table | the ribbon and palettes (21) |
| port the six tools (select, line, circle, rect, polyline, move) to scripts | grips (23), full `Select objects:` options (23) |
| command line: prompt, `[options]` with clickable keywords, `<default>`, history (↑/↓), autocomplete by prefix, F2 history window | dynamic input at the cursor (24) |
| Enter and Space: finish, accept default, or repeat the last command; Esc cancels; right click = Enter (Step 14) | |
| `U`, `UNDO` (number, Mark, Back, Begin/End), `REDO`; Undo inside `LINE` and `PLINE` | `MREDO` (P2) |
| transparent `'ZOOM`, `'PAN`, `'SETVAR`; `-` command-line forms (`-LAYER` later) | |
| aliases as data, matching the reference's default alias file for every command that exists | user alias editing UI (21) |
| `SETVAR` and typing a variable name; the first 30 system variables | the rest, as their commands arrive |
| `.scr` script runner (headless): the parity harness uses it | script file UI (31) |
| the CLI REPL runs on the runtime (its shorthand becomes aliases and typed input) | |
| `packages/evals`: task schema (Zod, the YAML shape in [agent-and-rl](design/agent-and-rl.md#eval-tasks)), checker signature, train/held-out split, a runner shared with the parity harness; tasks for the six ported tools | the agent harness (M5) |

## Design

```mermaid
flowchart LR
  subgraph IN["input sources"]
    direction TB
    K["command line text"]
    P["pointer (via Controller)"]
    SCR[".scr script"]
    AG["agent tool call"]
  end
  IN --> NORM["normalize to Answer<br/>point · number · keyword ·<br/>text · none · cancel"]
  NORM --> RT["Runtime<br/>stack of running scripts"]
  RT -->|"next(answer)"| GEN["command script<br/>(generator)"]
  GEN -->|"yield Request"| RT
  GEN -->|"return or commit(Command)"| ENG["Engine.execute"]
  RT --> ST["RuntimeState<br/>prompt · keywords · default ·<br/>preview command"]
  ST --> UI["command line, ghost,<br/>agent observation"]
  REG["registry<br/>names · aliases · scripts ·<br/>engine commands"] --> RT
  VARS["sysvars<br/>drawing · user · session"] <--> RT
```

Key types (sketch, final names in the as-built section):

```ts
type Keyword = { readonly name: string; readonly letters: string }; // "Diameter" → "D"
type Request =
  | { kind: "point"; prompt: string; keywords?: Keyword[]; default?: Vec2; base?: Vec2; preview?: (p: Vec2) => Command | null }
  | { kind: "distance" | "angle"; prompt: string; base?: Vec2; default?: number; keywords?: Keyword[]; allowZero?: boolean; allowNegative?: boolean; preview?: … }
  | { kind: "keyword"; prompt: string; keywords: Keyword[]; default?: string }
  | { kind: "selection"; prompt: string; single?: boolean }
  | { kind: "integer" | "real" | "string"; prompt: string; default?: number | string };
type Answer = { kind: "point"; p: Vec2; how: PickHow } | { kind: "number"; n: number } | { kind: "keyword"; name: string }
            | { kind: "text"; s: string } | { kind: "selection"; ids: string[] } | { kind: "none" } | { kind: "cancel" };
type Script = (ctx: ScriptContext) => Generator<Request | Commit, Command | void, Answer>;
type CommandDef = { name: string; aliases: string[]; script?: Script; engine?: CommandFactory; transparent?: boolean; ribbon?: RibbonPlacement };
```

**Prompt format** is generated, never hand-typed: `prompt + (keywords ? " or [" + keywords.join("/") + "]" : "") + (default ? " <" + format(default) + ">" : "") + ": "`. Numbers print with `LUPREC` and `LUNITS` (Step 28 adds the other unit formats).

**Keyword matching** follows the reference: case-insensitive, a keyword matches its capital letters or any longer prefix of its full name; ambiguity is an error message, not a guess.

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Idle
  Idle --> Running: command name or alias
  Idle --> Running: Enter or Space repeats last
  Running --> Running: answer then next request
  Running --> Transparent: apostrophe command
  Transparent --> Running: done or Esc
  Running --> Idle: script returns
  Running --> Idle: Esc cancels and rolls back uncommitted
```

## Work breakdown

| # | Task | Size |
|---|---|---|
| 0 | Part 3 prep (start box): Step 16 ticked, e2e scroll assertion fixed, `pnpm docs:check` | S |
| 1 | Spike: `TRIM` (quick mode, the hardest P0 prompt flow) and `LINE` with `U` as scripts against a fake runtime. Kill the design if either needs a hack. | S |
| 2 | `@cadweb/commands` package, add to `LAYERS` (`commands: engine, ops, doc-model, geometry`; editor gains `commands`) | S |
| 3 | Request/Answer types (Zod), prompt formatter, keyword parser, typed-input parser moved from the editor (`parseTypedPoint`) and extended to numbers, angles (`<`), keywords | M |
| 4 | Runtime: stack, `next(answer)`, cancel, commit, transparent scripts, state for UI | M |
| 5 | Sysvar table, `get`/`set`, scopes, preferences port (memory in tests), first 30 variables: `OSMODE ORTHOMODE SNAPMODE SNAPUNIT GRIDMODE GRIDUNIT POLARMODE POLARANG DYNMODE PICKFIRST PICKADD PICKBOX APERTURE GRIPS GRIPSIZE CLAYER CECOLOR CELTYPE CELWEIGHT LTSCALE LUNITS LUPREC AUNITS AUPREC ANGBASE ANGDIR INSUNITS PDMODE PDSIZE OFFSETDIST FILLETRAD` | M |
| 6 | Registry with aliases; replace `editor/src/aliases.ts` by the registry; port select, line, circle, rect, polyline, move | M |
| 7 | `U`, `UNDO` options, `REDO`, `SETVAR`, `'ZOOM`, `'PAN` | S |
| 8 | Command line UI: prompt, clickable keywords, history, autocomplete, F2 | M |
| 9 | `.scr` runner and the **parity harness**: `parity/<session>/{session.scr, transcript.txt, expected.dxf}`; prompts compared now, DXF from Step 30 | M |
| 10 | CLI REPL on the runtime: `apps/cli` reads lines into the same runtime as the web command line | S |
| 11 | `packages/evals`: task schema, checker type, runner (shared with the parity harness), six tasks with sabotage tests | M |
| 12 | Docs: "as built", ADRs 0016/0017 accepted, start boxes of 18–31 updated | S |

## Tests

| Kind | What |
|---|---|
| unit | prompt formatting; keyword matching (letters, prefix, ambiguity, case) |
| property | for every ported tool: clicking points and typing the same points produce the same logged command (ADR 0012 still holds) |
| property | any sequence of answers ending in `cancel` leaves the drawing hash unchanged, except for commits a script made explicitly |
| property | `UNDO` n then `REDO` n restores the hash; `UNDO Back` goes to the last mark |
| differential | the runtime port of each tool against its Part 2 reducer on random input (kept until gate A, then the reducers are deleted) |
| parity L1/L2 | each command's name, aliases, keywords, defaults against the catalogue; prompt sequences against recorded transcripts |
| e2e | type `C`, `2P`, two clicks; Space repeats `CIRCLE` |

**Break it on purpose:** match keywords case-sensitively · drop the default on Enter · let a transparent script commit · forget to roll back on Esc · print the default with the wrong precision · let an alias shadow a command name. Each must fail a test.

## Budgets

Runtime step (answer → next request → preview command) ≤ 0.1 ms; the preview's dry run keeps Part 2's budget.

## Risks

| Risk | Mitigation |
|---|---|
| Generators make debugging harder | runtime state is plain data, logged in dev; each script has a transcript test |
| Parity transcripts need a licensed reference | the catalogue (L1) needs no licence; until recorded sessions exist, transcripts written from our own knowledge are marked `provisional: true` and replaced when a recording arrives; the dashboard reports the two counts separately |
| Typing over the canvas collides with shortcuts | Step 14's rule stays: printable keys go to the command line |

## Exit criteria

- [ ] The six tools run as scripts; their Part 2 tests pass against the runtime; the reducers are deleted.
- [ ] `C` ↵ `2P` and `L` ↵ … `U` behave as the transcripts say.
- [ ] 30 system variables settable by name and by `SETVAR`; user scope survives a reload, drawing scope is undoable.
- [ ] The parity harness and the eval runner run in `pnpm check`.
- [ ] The CLI and the web command line produce the same transcript for the same input.


## When the step is built

Add **"How this step was built in the repo"** above this section, as in Steps 13–15: what changed from this plan and why, the measurements, the sabotage table, and **API notes for later steps**. Then update the next step's start box if anything it relies on changed, and tick the step in [progress](progress.md).
