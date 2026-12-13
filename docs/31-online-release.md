# Step 31: Online release

**Phase D · size M · depends on everything in Part 3**

> **In this repo: start state.** Every Part 3 step ticked. **What exists:** the production build and preview server used by the e2e harness (Step 15), CI with `pnpm check`, `pnpm e2e`, `pnpm docs:check`.
>
> **Touches:** `apps/web` (manifest, service worker, launch queue, help pages), `.github/workflows/` (deploy, budgets), `infra/` (static hosting, headers).
>
> **Hands off:** M2. **Gate D is run in this step**; Part 4 gets planned from its outline.
>
> **Checkpoint:** `pnpm check`, `pnpm e2e`, budgets green in CI; gate D checklist in the as-built section.

## Why

"Use it online" means: open a link on a lab computer, work offline on a train, install it like a desktop app, double-click a `.dxf` and have it open. And the release has to stay fast and correct after M2, so the budgets move into CI.

## Scope

| In | Out |
|---|---|
| installable web app: manifest, icons (ours), standalone window, service worker with precached assets | app stores |
| offline first load after the first visit; update flow that never interrupts an open drawing (new version activates on next start, or on request when nothing is unsaved) | |
| File Handling API: `.dxf` and `.cadweb` open in the app from the OS (Chromium); fallback: open dialog and drag-and-drop | |
| static deployment (any static host), CSP headers, no third-party scripts, no telemetry | accounts, sync (roadmap "when needed") |
| help pages generated from the registry (command, aliases, options, prompts, examples), written by us | |
| performance budgets in CI: start-up, frame time at 100k/200k, commit, open | |
| the parity dashboard published with each release | |
| the M2 exit test as an e2e in Chrome and Firefox | |
| keyboard capture re-measured in the installed app (Step 21's table) | |

## Design

```mermaid
sequenceDiagram
  autonumber
  participant B as browser
  participant SW as service worker
  participant H as static host
  B->>SW: open app (offline OK)
  SW-->>B: cached shell + assets (version N)
  SW->>H: check for version N+1 in the background
  H-->>SW: new assets
  SW->>SW: install N+1, wait
  Note over B,SW: drawing open with unsaved changes, so stay on N
  B->>SW: next start, or "update now" with nothing unsaved
  SW-->>B: version N+1
```

- **Drawings are never in the service worker's hands**: they live in IndexedDB (20); an update cannot lose them.
- Schema versions (19) and the `.cadweb` version (20) are checked on open; a newer file opened in an older app is refused with a message, never misread.

## Work breakdown

| # | Task | Size |
|---|---|---|
| 1 | Manifest, service worker, update flow | M |
| 2 | File Handling and launch queue; fallbacks | S |
| 3 | Deploy pipeline, CSP | S |
| 4 | Help generation from the registry | S |
| 5 | CI budgets (benchmarks with thresholds, start-up timing in e2e) | S |
| 6 | M2 exit-test e2e; parity dashboard | S |

## Tests

| Kind | What |
|---|---|
| e2e | offline: load once, go offline, reload, draw, save; update while a drawing is unsaved does not activate |
| e2e | the M2 exit test: bracket exercise from the keyboard and mouse only, close, reopen, export DXF, re-import, compare |
| CI budgets | fail the build on a regression beyond 10 % of a budget |
| security | CSP blocks inline script injection; DXF text is never rendered as HTML (escaping from Step 13 holds in palettes and `LIST`) |

**Break it on purpose:** service worker serves stale index with new assets · update activates mid-drawing · CSP allows `unsafe-inline`.

## Exit criteria

- [ ] Gate D: DXF interop with three programs, 60 fps at 200k, offline install, M2 exit test green in Chrome and Firefox, parity at target.
- [ ] Part 4 planned in detail from the [outline](design/part-3-plan.md#part-4-and-later-the-rest-of-the-replica).


## When the step is built

Add **"How this step was built in the repo"** above this section, as in Steps 13–15: what changed from this plan and why, the measurements, the sabotage table, and **API notes for later steps**. Then update the next step's start box if anything it relies on changed, and tick the step in [progress](progress.md).
