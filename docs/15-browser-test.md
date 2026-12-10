# Step 15: A real-browser smoke test

**Goal:** one end-to-end test that starts the app, opens it in headless Chrome, draws a line with real mouse clicks, undoes it with the real command bar, and fails if the browser reports an error.

> **In this repo (after [Step 14](14-web-app.md#api-notes-for-later-steps)).** The entity count is singular for one: expect `"1 entity"`, not `"1 entities"`. `data-testid="hint"` holds the tool's prompt. This machine has Firefox but no Chrome: puppeteer can drive Firefox too, which is decided when this step is built.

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
