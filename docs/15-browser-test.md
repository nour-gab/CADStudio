# Step 15: A real-browser smoke test

**Goal:** one end-to-end test that starts the app, opens it in headless Chrome, draws a line with real mouse clicks, undoes it with the real command bar, and fails if the browser reports an error.

> **In this repo (after [Step 14](14-web-app.md#api-notes-for-later-steps)).** The entity count is singular for one: expect `"1 entity"`, not `"1 entities"`. `data-testid="hint"` holds the tool's prompt. This machine has Firefox but no Chrome: puppeteer can drive Firefox too, which is decided when this step is built.

> **In this repo: the plan.** The idea stays: one tiny end-to-end test of the most important path, through a real browser, asserting on what the user sees. Five things change. **(1)** Chrome **or** Firefox, found automatically: CI's Ubuntu image has Chrome, this machine has Firefox 157 (a spike drove it with `puppeteer-core` in 2.5 s), so the app is proven in two engines. A missing browser skips locally but **fails in CI**, where a silent skip would look like a pass. **(2)** Test **what ships**: build and serve the production bundle in-process with Vite's API on a free port, instead of spawning a dev server on a fixed port and polling it. **(3)** Wait for what the user sees (`waitForFunction`) instead of reading right after a click. **(4)** Cover the wiring Node tests can't reach: the canvas size (`ResizeObserver`), typing `L` over the drawing (window keys), the native wheel listener, `console.error`. **(5)** A separate `pnpm e2e` keeps `pnpm check` fast and hermetic; CI runs both.

```mermaid
flowchart LR
  T["e2e test (Node)"] --> B["vite build → temp dir<br/>(what ships)"] --> P["vite preview<br/>port 0 (free)"]
  T --> F{"browser?"}
  F -->|"BROWSER_PATH, or found:<br/>Chrome / Chromium / Firefox"| L["puppeteer-core launch"]
  F -->|"none, locally"| SK["skip, with the reason"]
  F -->|"none, in CI"| FAIL["fail"]
  L --> PG["page: draw, zoom, undo<br/>wait for visible state<br/>no page or console errors"]
```

## How this step was built in the repo

Code: [`e2e/app.e2e.ts`](../apps/web/e2e/app.e2e.ts), [`e2e/browser.ts`](../apps/web/e2e/browser.ts) (with unit tests), [`vitest.e2e.config.ts`](../apps/web/vitest.e2e.config.ts), the `e2e` step in [`ci.yml`](../.github/workflows/ci.yml).

| # | Tutorial | Repo | Why it matters |
|---|---|---|---|
| 1 | Chrome via `CHROME_PATH`, otherwise skipped | `BROWSER_PATH` (Chrome **or** Firefox), `CHROME_PATH`, or the first browser found; **skipped locally, a failure in CI** | runs on this machine (Firefox 157) and in CI (Chrome): two engines; a CI skip can't pass for green |
| 2 | spawns the Vite **dev** server on fixed port 4173, polls it, `stdio: "ignore"` | `vite build` to a temp dir + `vite preview` **in-process on port 0** | tests what ships; no polling loop, no port collisions, no hidden server output |
| 3 | reads the count right after each click | `waitForFunction` on the visible text; **5 s** page timeout | no timing races; a broken app fails in seconds instead of puppeteer's 30 |
| 4 | draw a line, undo with the command bar | the **core path**: type `L` **over the drawing**, two clicks (the first at the canvas centre must be world `0.00, 0.00`), **Select** button, click the line, **Delete**, **Ctrl+Z**; and a second test: the **wheel** zooms the drawing, the page does not scroll | covers the wiring no Node test reaches: `ResizeObserver`, window keys, toolbar, pointer up, the native wheel listener |
| 5 | `pageerror` only | `pageerror` **and** `console.error` | React warnings and failed loads are errors too |
| 6 | inside `pnpm test` (`*.test.ts`) | `pnpm e2e` (`*.e2e.ts`, own config); CI runs `pnpm check` and `pnpm e2e` | `pnpm check` stays fast and hermetic (no browser, no network port) |

### 1 · The core path, as a user would do it

```mermaid
sequenceDiagram
  participant T as test (puppeteer)
  participant B as browser
  participant A as App + Controller + Editor
  T->>B: type "L", Enter (focus on the page, not the bar)
  B->>A: window keydown → command bar → submit("L")
  T->>B: click canvas centre
  A-->>T: cursor shows 0.00, 0.00 (camera sized by ResizeObserver)
  T->>B: click 120 px right, 60 px up
  A-->>T: count "1 entity", one white path
  T->>B: click "Select", click the line's middle
  A-->>T: the path turns blue (selected on pointer up)
  T->>B: Delete
  A-->>T: "0 entities"
  T->>B: Ctrl+Z
  A-->>T: "1 entity", and no page or console errors
```

### 2 · Break it on purpose

Each sabotage breaks one piece of wiring that every Node test still passes with. The first run missed one: **pointer up not forwarded**. The line tool commits on press, so drawing still worked, but clicking to select needs the release. That is why the test now selects and deletes.

```mermaid
xychart-beta
  title "Browser-only sabotages caught (9 in total)"
  x-axis ["first run", "after the select/delete path"]
  y-axis "caught" 0 --> 9
  bar [7, 9]
```

| Sabotage in `App.tsx` | Caught by |
|---|---|
| scene not rendered (the tutorial's) | both tests |
| camera never sized to the canvas | the core path (cursor not at `0.00, 0.00`) |
| typing over the drawing does nothing | the core path |
| global shortcuts not wired | the core path (Delete, Ctrl+Z) |
| pointer up not forwarded | the core path (nothing gets selected) |
| toolbar buttons not wired | the core path |
| wheel listener not attached | the wheel test |
| a `console.error` at startup | both tests |
| an exception in a pointer handler | the core path |

Timing and stability: about **5.4 s** for build, serve, browser and both tests; **10 runs in a row, all green** in Firefox. The Chrome path is what CI runs; it is not exercised on this machine, which has no Chrome.

### API notes for later steps

- `pnpm e2e` runs the browser tests; set `BROWSER_PATH` to pick a browser. `CI=true` without a browser is an error, not a skip.
- New end-to-end tests are `apps/web/e2e/*.e2e.ts`. Keep them few: one per user-visible path that Node tests cannot reach.
- `data-testid`s: `canvas`, `hint` (the prompt), `count`, `cursor`.

## The ideas

**What unit tests cannot see.** Your 289 Node tests prove the logic. They cannot prove that the pieces are _connected_ in a browser: that the right DOM event reaches the controller, that the React component re-renders, that the SVG shows up, that nothing throws at load. A bug like "I forgot to render the scene" leaves every unit test green. One **smoke test** covers that gap.

**Keep it tiny.** Browser tests are slow and flaky if they grow. The testing pyramid says: many fast unit tests at the bottom, a few integration tests in the middle, a handful of end-to-end tests on top. Ours is a single test of the most important path ("draw a line, undo it"). Everything finer-grained belongs lower down, where it is fast and exact.

**No browser download.** We use `puppeteer-core` (the driver without a bundled browser) and point it at the Chrome you already have through the `CHROME_PATH` environment variable. If `CHROME_PATH` is not set, the test is **skipped** (`describe.skipIf`), so the rest of the suite still passes on a machine without Chrome, and CI can opt in.

**It tests like a user.** Locate elements by role or `data-testid` (a stable hook that exists only for tests), not by CSS class names that designers will rename. The app has `data-testid="canvas"`, `"count"` and `"hint"` for this reason.

## 15.1 The test

```text
$ pnpm add -D -w puppeteer-core
```

**`apps/web/e2e/smoke.test.ts`**

```ts
import { type ChildProcess, spawn } from "node:child_process";
import puppeteer, { type Browser } from "puppeteer-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Real browser, real app. Skipped automatically when no Chrome is configured.
const CHROME = process.env.CHROME_PATH;
const PORT = 4173;
const URL = `http://127.0.0.1:${PORT}`;

describe.skipIf(!CHROME)("web app smoke test (headless Chrome)", () => {
  let server: ChildProcess;
  let browser: Browser;

  beforeAll(async () => {
    server = spawn(
      "pnpm",
      [
        "--filter",
        "@cadweb/web",
        "exec",
        "vite",
        "--port",
        String(PORT),
        "--strictPort",
        "--host",
        "127.0.0.1",
      ],
      {
        stdio: "ignore",
      },
    );
    for (let i = 0; i < 100; i++) {
      try {
        if ((await fetch(URL)).ok) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 200));
    }
    browser = await puppeteer.launch({
      executablePath: CHROME,
      args: ["--no-sandbox"],
      headless: true,
    });
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    server?.kill();
  });

  it("draws a line with two clicks, then undo removes it", async () => {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.setViewport({ width: 900, height: 700 });
    await page.goto(URL);
    await page.waitForSelector('[data-testid="canvas"]');

    const count = () => page.$eval('[data-testid="count"]', (el) => el.textContent);
    expect(await count()).toBe("0 entities");

    const box = await (await page.$('[data-testid="canvas"]'))?.boundingBox();
    if (!box) throw new Error("no canvas");
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;

    await page.type('input[aria-label="command bar"]', "L");
    await page.keyboard.press("Enter");
    await page.mouse.click(x, y);
    await page.mouse.click(x + 120, y - 60);
    expect(await count()).toBe("1 entities");
    expect(await page.$$eval("svg polyline", (els) => els.length)).toBe(1);

    await page.type('input[aria-label="command bar"]', "U");
    await page.keyboard.press("Enter");
    expect(await count()).toBe("0 entities");
    expect(errors).toEqual([]);
    await page.close();
  }, 30_000);
});
```

Read it top to bottom:

1. `beforeAll` starts the Vite dev server on a fixed port with `--strictPort` (fail loudly instead of silently picking another), polls until it answers, then launches headless Chrome.
2. The test opens the page and collects `pageerror` events (any uncaught exception in the page).
3. It clicks in the middle of the canvas and 120 pixels right and 60 up, using the _real_ mouse.
4. It asserts on **what the user sees**: the entity counter text, and the number of `<polyline>` elements in the DOM.
5. It types `U` into the command bar and presses Enter, then asserts the count went back to zero and that **no page errors** occurred.
6. `afterAll` closes the browser and kills the server, even if the test failed.

## 15.2 Run it

Find your Chrome and export it once (on Arch/CachyOS it is often `/usr/bin/google-chrome` or `/usr/bin/chromium`):

```text
$ which google-chrome chromium
$ export CHROME_PATH=/usr/bin/google-chrome
```

```text
$ pnpm vitest run apps/web/e2e
RUN  v5.1.0 ~/cadweb

 Test Files  1 passed (1)
      Tests  1 passed (1)
```

Without `CHROME_PATH` the same command reports the test as skipped, not failed.

## 15.3 Break it on purpose

Make the app stop rendering the scene. Every unit test still passes (the scene is still built correctly), but a user would see a blank canvas:

**Sabotage:** in `apps/web/src/App.tsx`, change

```ts
__html: svg;
```

to

```ts
__html: "";
```

Run `pnpm vitest run apps/web`:

```text
  × draws a line with two clicks, then undo removes it
Tests  1 failed | 7 passed (8)
```

Restore the line and the tests are green again.

That is the entire reason this test exists: it fails for a reason _none_ of the other 289 tests can detect.

## 15.4 Checkpoint

```text
$ pnpm test && pnpm typecheck && pnpm lint
$ git add -A && git commit -m "test(web): headless Chrome smoke test"
```

[← Step 14](14-web-app.md) · [Step 16: Part 2 recap and what comes next →](16-recap-part-2.md)
