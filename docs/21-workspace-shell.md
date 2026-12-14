# Step 21: The workspace shell

**Phase B · size L · depends on 17, 20 · checked against [ADR 0015](adr/0015-familiar-workflow-own-identity.md)**

> **In this repo: start state.** Steps 17 and 20 ticked. **What exists:** `apps/web/src/controller.ts` (pure, Node-tested: input routing, Space-pan, wheel, `status()`), `App.tsx` (thin shell, test ids `canvas`, `hint`, `count`, `cursor`), `style.css`, the e2e harness from Step 15. From Step 20: `apps/web/src/documents.ts` (`Documents`: open drawings, each with its own controller; New, Open, Save, Save As, Recent, recovery) and a minimal drawing-tab strip and file buttons in `App.tsx`; `NEW`/`OPEN`/`QSAVE`/`SAVEAS` are not command-line commands yet (a `shortcut:` for this step: the registry needs a way to reach `Documents`).
>
> **Touches:** `apps/web/src/` (new `workspace/` store, `ribbon/`, `statusbar/`, `palettes/`, `menus/`, `keymap.ts`, `icons/`), `packages/commands` (ribbon placement per command), e2e tests.
>
> **Hands off:** the workspace store, the palette frame that Step 22 fills, the status-bar toggles that Step 24 wires, the keymap.
>
> **Checkpoint:** `pnpm check`, `pnpm e2e` in Chrome and Firefox; identity checklist ([ADR 0015](adr/0015-familiar-workflow-own-identity.md)) signed off in the as-built section.

## Why

This is where a trained user's eyes go first. Panels must be where they expect, so muscle memory works: application menu top left, quick access toolbar beside it, ribbon tabs below, drawing tabs above the canvas, command window docked at the bottom, status bar under it with the toggles in the usual order, palettes docked right.

## Scope

| In | Out |
|---|---|
| layout regions and docking (palettes left/right, floating, collapsed), saved per user | customizable ribbon editor (P2) |
| application menu (New, Open, Save, Save As, Export, Recent, Close) | |
| quick access toolbar (New, Open, Save, Undo, Redo with history dropdowns) | |
| ribbon: Home (Draw, Modify, Layers, Properties, Utilities, Clipboard), Insert and Annotate tabs as placeholders, View (navigation, palettes, interface); split buttons with the last-used option; tooltips with command name and alias | Annotate content (Part 4) |
| drawing tabs with unsaved markers, `+` for new, Model/Layout bar (Model only in M2) | layouts (Part 4) |
| command window: docked or floating, 3 lines of history, F2 full history | |
| status bar: coordinates, model, GRID, SNAP, ORTHO, POLAR, OSNAP, OTRACK, DYN, LWT, selection cycling, units, workspace menu; right click on a toggle opens its settings | |
| context menus: canvas (repeat last, recent input, cut/copy/paste, undo, pan/zoom, quick select), with and without a selection | |
| keymap: Ctrl+N/O/S/Z/Y/C/V/A/P, Esc, Delete, F1–F12 per the parity catalogue, with browser fallbacks | |
| light and dark themes, our own icon set, high-contrast option | |
| `ZOOM` (Extents, Window, Previous, All, Scale), named views, navigation by wheel and middle button (Step 14) | |

## Design

```mermaid
flowchart TB
  REG["command registry<br/>(ribbon placement per command)"] --> RIB["ribbon model<br/>tabs → panels → buttons"]
  WS["workspace store<br/>layout · palettes · theme ·<br/>status toggles (sysvars)"] --> SHELL
  RIB --> SHELL["React shell<br/>(prints stores, forwards events)"]
  KEY["keymap (data)<br/>key → command or action"] --> CTRL["Controller (Step 14)"]
  CTRL --> RT["runtime (17)"]
  SHELL -->|"button click = typed command"| RT
  RT --> SHELL
```

- **A ribbon button is a typed command.** Clicking "Circle → 2-Point" sends `_CIRCLE` then `2P` to the runtime, exactly as typing would; the transcript shows the same thing. That makes L2 parity hold for the UI for free.
- **Commands are called by their global names** with the `_` prefix in buttons and scripts, so a future localized alias set (French, Spanish names) never breaks them.
- Status toggles are views of system variables (`ORTHOMODE`, `OSMODE`, …): no second source of truth.
- **Stores outside React** (as the Controller in Step 14): the canvas component never re-renders because a palette did; a test counts renders.

**Keys the browser may not give us** (to measure in Chrome and Firefox, in a tab and as an installed app):

| Key | Desktop meaning | In a tab | Plan |
|---|---|---|---|
| Ctrl+N / Ctrl+T / Ctrl+W | new drawing / — / close | reserved by the browser | application menu, Alt+N fallback; captured in the installed app where allowed |
| F1 | help | usually capturable | our help |
| F5 | — | reload | `beforeunload` guard only |
| F7 | grid | caret browsing prompt in some browsers | capture, fallback Ctrl+G |
| F11 | object tracking | fullscreen | capture where allowed, otherwise status-bar toggle |
| F12 | dynamic input | devtools in some setups | capture, fallback status-bar toggle |

## Work breakdown

| # | Task | Size |
|---|---|---|
| 1 | Workspace store (plain TS) + persistence through the preferences port | S |
| 2 | Layout and docking, command window, status bar | M |
| 3 | Ribbon model generated from the registry; ribbon component; split buttons; tooltips | M |
| 4 | Application menu, quick access toolbar, drawing tabs | S |
| 5 | Context menus | S |
| 6 | Keymap with the browser measurement table filled in; fallbacks | S |
| 7 | Icon set (our own, SVG sprite), themes, high contrast; identity checklist review | M |
| 8 | `ZOOM` options and named views | S |

## Tests

| Kind | What |
|---|---|
| unit | ribbon model: every registered command with a placement appears once; every button resolves to a command |
| unit | keymap: no two actions share a key; every catalogue key is mapped or listed as a browser limit |
| render count | dragging on the canvas re-renders zero palette components |
| e2e (L4) | every ribbon button runs its command and the transcript matches typing it; F8 toggles ortho; right click on canvas with a selection shows the selection menu |
| a11y | keyboard reachability of every panel, labels on icon buttons, contrast in both themes |

**Break it on purpose:** a button that calls the engine directly (bypassing the runtime) · a status toggle with its own state · a palette subscribed to the whole editor state.

## Exit criteria

- [ ] The layout matches the parity catalogue's placement list.
- [ ] Every button is a typed command; L4 e2e green in Chrome and Firefox.
- [ ] Identity checklist passed (no other product's name, logo, icon artwork, help text).


## Part 1, built early (21a)

Built before Steps 18-20 at the user's request, without anything that needs saving (Step 20). The coverage of the whole UI spec is in [ui-spec-coverage](design/ui-spec-coverage.md).

```mermaid
flowchart LR
  CMD["CommandDef.ribbon<br/>(panel, label, variants)"] --> RM["ribbonPanels(registry)"]
  RM --> UI["App: ribbon buttons"]
  UI -->|"run(['_CIRCLE','2P'])<br/>cancel, then type"| C["Controller"]
  KEY["F3 · F7 · F9"] --> C
  C -->|"toggle: OSMODE ^ 16384,<br/>GRIDMODE, SNAPMODE"| V["Vars"]
  V --> S["status(): toggles, theme"]
  V -->|"COLORTHEME"| P["scene palette<br/>(ADR 0018)"]
```

| Built | Where |
|---|---|
| Ribbon Home tab, Draw and Modify panels, generated from the registry; Circle split button (Center-Radius, 2-Point, 3-Point) | `packages/commands/src/ribbon.ts`, `ribbon` on each `CommandDef` |
| A click is typing: cancel what runs (`^C^C`), then `_NAME` and the answers; the transcript shows `Command: _CIRCLE` | `Controller.run` |
| View tab: Extents, theme, history | `App.tsx` |
| Title bar, quick access Undo and Redo (typed `_U`, `_REDO`), Model tab | `App.tsx` |
| Status bar: coordinates, MODEL, GRID (F7), SNAP (F9), OSNAP (F3) as views of `GRIDMODE`, `SNAPMODE`, `OSMODE` | `Controller.toggle`, `TOGGLES` |
| New system variables `GRIDMODE` and `COLORTHEME`; `OSMODE` accepts the 16384 "suspended" bit | `vars.ts` |
| Catppuccin Mocha and Latte for chrome and canvas, first visit follows the system | [ADR 0018](adr/0018-catppuccin-themes.md), `style.css`, `PALETTES` |
| Our own icons (one-stroke SVG masks) for the six ribbon commands | `style.css` |

Still to do in Step 21: the application menu (needs Step 20), context menus, the full keymap and browser measurement table, docking palettes, workspace switch, `ZOOM` options, high-contrast theme, the render-count test.

**Tests added:** ribbon model (every placed command once; every button and variant is input the runtime accepts; Circle 2-Point is `_CIRCLE 2P`), controller (F3 keeps the chosen snaps, F7 and F9 flip, a button cancels then types, the theme switches the canvas), scene (colour 7 in ink, other colours kept, cache notices the theme), e2e (ribbon Circle ▾ 2-Point, F3, theme button in a real browser).

## How this step was built in the repo

Part 1 (21a) is above. Part 2 finished the shell once saving (Step 20) existed, and was built together with Step 22.

```mermaid
flowchart LR
  subgraph IN["input"]
    TY["typed: QSAVE, Z W, 'Z"]
    KM["keymap.ts<br/>Ctrl+S = ^C^C_QSAVE"]
    MENU["app menu, QAT,<br/>context menu"]
  end
  TY --> RT["Runtime"]
  KM -->|"run(['_QSAVE'])"| RT
  MENU -->|"run(input)"| RT
  RT -->|"effect: shell(action)"| H["RuntimeHost.shell?<br/>(absent headless:<br/>'needs the app')"]
  H --> ED["Editor.shell"]
  ED --> C["Controller"]
  C -->|"zoom: extents, window,<br/>scale, previous"| VP["Viewport"]
  C -->|"new, open, save, close"| D["Documents"]
  D -->|"palette"| WS["Workspace store<br/>(prefs: palettes, dock)"]
```

**What changed from the plan, and why**

| Plan | Built | Why |
|---|---|---|
| app-level commands call Documents directly | `NEW`, `OPEN`, `QSAVE`, `SAVEAS`, `CLOSE`, `ZOOM`, `LAYER`, `PROPERTIES` are ordinary scripts that yield one `shell` effect; the host port is optional ([ADR 0020](adr/0020-shell-port-and-modeless-palettes.md)) | the CLI, the evals and the agent run the same commands; headless they say "needs the app" instead of failing |
| keys handled one by one in App | `keymap.ts`: one table, each binding typed input (the reference's `^C^C` macros); a test refuses duplicates and browser-reserved keys | Ctrl+N belongs to the browser, so New is Alt+N; Ctrl+1 opens Properties |
| floating and docked palettes | docked column, left or right, open state saved per person | `shortcut:` floating palettes when a student asks for them |
| ZOOM with every option | All, Extents, Previous (10 views), Scale (`2`, `2X`), Window, a point starts a window; transparent (`'Z`) | All = Extents until drawing limits exist; a scale straight at the first prompt needs a number-or-point request (`shortcut:` in `app.ts`) |
| right click = Enter always | Enter while a command runs, a menu when idle (Repeat, Erase/Move/Match Properties/Properties/Deselect with a selection, Undo, Zoom Extents) | the reference's default shortcut menus |
| — | `_E` accepted at any prompt (`matchKeyword` drops a leading `_`) | menus and keys send global keywords; found by the e2e test |
| high contrast | `COLORTHEME` 2: black, white, saturated accents, for chrome and canvas | |
| render-count test | `data-render-count` on palettes; e2e moves the mouse and checks it did not change | palettes are `memo` on the drawing and the selection, which keep their identity across mouse moves |

The e2e test also found the wider ribbon pushing the whole page sideways (the canvas was at x = −365): the app grid is now `minmax(0, 1fr)` and the ribbon scrolls inside itself. Commands without an icon of ours show as compact text buttons, never as a blank square.

**Identity checklist (ADR 0015):** no other product's name, logo or icon artwork in the UI; the six icons are ours; prompts are short functional wording; the app menu is our `cw` mark; themes are Catppuccin.

**Tests:** keymap (no duplicates, no browser-reserved keys, every binding names a command); runtime (shell actions for QSAVE, SAVEAS, ZOOM E/window/scale, LAYER; headless message; `'Z` inside LINE resumes it); Documents (QSAVE, NEW, CLOSE typed reach Documents; LA reaches the palette hook); Controller (ZOOM Window then Previous; Extents skips frozen layers; right-click menu by state; COLORTHEME 2); ribbon (every button, now with Layers and Properties panels, is accepted input); e2e (Layer palette, a mouse move does not re-render it, context menu Zoom Extents typed through ZOOM).

**API notes for later steps**

- A command that needs the app yields `yield* shell(action)` (`script.ts`); add a `ShellAction` variant and handle it in `Controller.#shell` (view) or `Documents.#shell` (files) or `Documents.onShell` (workspace).
- `headlessRuntime(engine, { shell })` stands in for the app in tests.
- Keys: add a row to `KEYMAP`; the test checks it.
- `Editor.apply(command, name)` runs an engine command modelessly, logged as a run named `name` (what palettes use).

## When the step is built

Add **"How this step was built in the repo"** above this section, as in Steps 13–15: what changed from this plan and why, the measurements, the sabotage table, and **API notes for later steps**. Then update the next step's start box if anything it relies on changed, and tick the step in [progress](progress.md).
