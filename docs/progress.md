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
- [ ] [Step 7: recap](07-recap-and-testing-handbook.md)

Part 2, the browser editor:

- [ ] [Step 8: camera and viewport](08-camera-and-viewport.md)
- [ ] [Step 9: spatial index and selection](09-spatial-index-and-selection.md)
- [ ] [Step 10: snapping](10-snapping.md)
- [ ] [Step 11: tools](11-tools.md)
- [ ] [Step 12: editor facade](12-editor-facade.md)
- [ ] [Step 13: scene and renderer](13-scene-and-renderer.md)
- [ ] [Step 14: web app](14-web-app.md)
- [ ] [Step 15: browser test](15-browser-test.md)
- [ ] [Step 16: recap](16-recap-part-2.md)

## M2 and later

Broken into steps when M1 is done. Plan: [design/roadmap.md](design/roadmap.md).
