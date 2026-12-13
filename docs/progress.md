# Progress

Tick a box when the step's checkpoint is green and committed. The next unticked box is what to work on.

## How to do one step

```mermaid
flowchart LR
  R[Read the step] --> T[Type the code] --> C{pnpm check<br/>green?}
  C -->|no| F[Fix] --> C
  C -->|yes| B[Break it on purpose:<br/>does a test fail?]
  B -->|no| W[Write the missing test] --> B
  B -->|yes| G[Commit + tick the box]
```

## M0: Workspace

- [x] Step 1: workspace and tooling (done in this repo)

## M1: Core and editor shell

Part 1, the headless core:

- [x] [Step 2: geometry](02-geometry.md)
- [x] [Step 3: document model](03-document-model.md)
- [x] [Step 4: operations](04-operations.md)
- [x] [Step 5: engine](05-engine.md)
- [x] [Step 5½: hardening the core](05b-hardening.md): 9 improvements, 143 tests
- [x] [Step 6: CLI and architecture tests](06-cli-and-architecture-tests.md)
- [x] [Step 7: recap](07-recap-and-testing-handbook.md)

Part 2, the browser editor:

- [x] [Step 8: camera and viewport](08-camera-and-viewport.md)
- [x] [Step 9: spatial index and selection](09-spatial-index-and-selection.md)
- [x] [Step 10: snapping](10-snapping.md)
- [x] [Step 11: tools](11-tools.md)
- [x] [Step 12: editor facade](12-editor-facade.md)
- [x] [Step 13: scene and renderer](13-scene-and-renderer.md)
- [x] [Step 14: web app](14-web-app.md)
- [x] [Step 15: browser test](15-browser-test.md)
- [x] [Step 16: recap](16-recap-part-2.md)

## M2: Part 3, a behavioural replica of desktop CAD drafting

Plan: [design/part-3-plan.md](design/part-3-plan.md). Each step doc opens with its start state, what it touches, what it hands off, and its checkpoint. Step 17 starts with the Part 3 prep (Step 16 ticked, e2e fix, `pnpm docs:check`). Step 18 may run in parallel with 17, and Step 28 any time after 19.

- [x] [Step 17: command runtime, command line, system variables](17-command-runtime.md)
- [x] [Step 18: geometry kernel v2](18-geometry-kernel-v2.md)
- [ ] [Step 19: document model v2, entity store](19-document-model-v2.md)
- [ ] [Step 20: saving, recovery, several drawings · gate A](20-saving-and-recovery.md)
- [ ] [Step 21: workspace shell](21-workspace-shell.md) (part 1 built early: ribbon Home, status toggles, Catppuccin themes)
- [ ] [Step 22: layers and properties](22-layers-and-properties.md)
- [ ] [Step 23: selection sets and grips](23-selection-and-grips.md)
- [ ] [Step 24: drafting aids · gate B](24-drafting-aids.md)
- [ ] [Step 25: draw commands](25-draw-commands.md)
- [ ] [Step 26: modify I](26-modify-i.md)
- [ ] [Step 27: modify II, clipboard](27-modify-ii.md)
- [ ] [Step 28: inquiry, units, templates · gate C](28-inquiry-units-templates.md)
- [ ] [Step 29: WebGL renderer](29-webgl-renderer.md)
- [ ] [Step 30: DXF in and out](30-dxf.md)
- [ ] [Step 31: online release · gate D](31-online-release.md)

## M3 and later

Part 4 (annotation and output) is planned at gate D from the [outline](design/part-3-plan.md#part-4-and-later-the-rest-of-the-replica). Overall plan: [design/roadmap.md](design/roadmap.md).
