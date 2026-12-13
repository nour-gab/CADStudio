import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { build, type PreviewServer, preview } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findBrowser } from "./browser";

/**
 * The one kind of test Node cannot do: the real app, in a real browser, used like a user would.
 * Everything finer-grained is tested lower down (the Controller, the editor, the renderer).
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const found = findBrowser(process.env, existsSync);
// A skipped browser test in CI would look like a passing one.
if (!found && process.env.CI)
  throw new Error("no browser for the e2e test: set BROWSER_PATH (Chrome or Firefox)");

describe.skipIf(!found)(`the web app in a real browser (${found?.kind ?? "none found"})`, () => {
  let outDir: string;
  let server: PreviewServer;
  let browser: Browser;
  let url: string;

  beforeAll(async () => {
    // Test what ships: the production build, served in-process on a free port.
    outDir = mkdtempSync(join(tmpdir(), "cadweb-e2e-"));
    await build({ root: ROOT, logLevel: "error", build: { outDir, emptyOutDir: true } });
    server = await preview({
      root: ROOT,
      logLevel: "error",
      build: { outDir },
      preview: { host: "127.0.0.1", port: 0 },
    });
    url = server.resolvedUrls?.local[0] ?? "";
    if (!found) throw new Error("unreachable");
    browser = await puppeteer.launch({
      browser: found.kind,
      executablePath: found.path,
      headless: true,
      // Ubuntu's AppArmor blocks Chrome's sandbox in CI containers.
      args: found.kind === "chrome" ? ["--no-sandbox"] : [],
    });
  });

  afterAll(async () => {
    await browser?.close();
    await server?.close();
    if (outDir) rmSync(outDir, { recursive: true, force: true });
  });

  /** A fresh page that records every uncaught exception and console error. */
  const open = async () => {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000); // a broken app fails in seconds, not puppeteer's 30
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    await page.setViewport({ width: 900, height: 700 });
    await page.goto(url);
    await page.waitForSelector('[data-testid="canvas"] svg');
    const box = await (await page.$('[data-testid="canvas"]'))?.boundingBox();
    if (!box) throw new Error("no canvas");
    return { page, errors, centre: { x: box.x + box.width / 2, y: box.y + box.height / 2 } };
  };
  /** Wait until an element shows this text: what the user sees, not a fixed delay. */
  const shows = (page: Page, testid: string, text: string | RegExp) =>
    page.waitForFunction(
      (id, src, flags) =>
        new RegExp(src, flags).test(
          document.querySelector(`[data-testid="${id}"]`)?.textContent ?? "",
        ),
      { timeout: 5000 },
      testid,
      typeof text === "string" ? `^${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$` : text.source,
      typeof text === "string" ? "" : text.flags,
    );
  /** The drawn entities: paths in the layer colour (the grid and markers use other colours). */
  const entityPaths = (page: Page) =>
    page.$$eval('svg path[stroke="#ffffff"]', (els) => els.map((e) => e.getAttribute("d") ?? ""));

  it("type L over the drawing, click twice, select it, Delete, Ctrl+Z: the core path", async () => {
    const { page, errors, centre } = await open();
    await shows(page, "count", "0 entities");

    // AutoCAD habit: type the command over the drawing, no click on the command bar first.
    await page.keyboard.type("L");
    await page.keyboard.press("Enter");
    await shows(page, "hint", /line/i);

    await page.mouse.click(centre.x, centre.y);
    // The camera has the canvas's real size (ResizeObserver): its centre is the world origin.
    await shows(page, "cursor", "0.00, 0.00");
    await page.mouse.click(centre.x + 120, centre.y - 60);
    await shows(page, "count", "1 entity");
    expect(await entityPaths(page)).toHaveLength(1);

    // Select it with the toolbar and a click on the line (a click selects on release), delete it.
    await page.keyboard.press("Escape");
    await page.click('button[title^="Select"]');
    await page.mouse.click(centre.x + 60, centre.y - 30);
    await page.waitForSelector('svg path[stroke="#4da3ff"]'); // highlighted
    await page.keyboard.press("Delete");
    await shows(page, "count", "0 entities");
    expect(await entityPaths(page)).toHaveLength(0);

    await page.keyboard.down("Control");
    await page.keyboard.press("z");
    await page.keyboard.up("Control");
    await shows(page, "count", "1 entity");
    expect(errors).toEqual([]);
    await page.close();
  });

  it("the wheel zooms the drawing around the cursor, and the page itself does not move", async () => {
    const { page, errors, centre } = await open();
    const bar = 'input[aria-label="command bar"]';
    for (const cmd of ["L", "0,0", "100,0", "esc"]) {
      await page.type(bar, cmd);
      await page.keyboard.press("Enter");
    }
    await shows(page, "count", "1 entity");
    const length = async () => {
      const [d] = await entityPaths(page);
      const n = (d ?? "").match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
      return Math.hypot((n[2] ?? 0) - (n[0] ?? 0), (n[3] ?? 0) - (n[1] ?? 0));
    };
    const before = await length();

    await page.mouse.move(centre.x, centre.y);
    await page.mouse.wheel({ deltaY: -240 });
    await page.waitForFunction(
      (b) => {
        const d = document.querySelector('svg path[stroke="#ffffff"]')?.getAttribute("d") ?? "";
        const n = d.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
        return Math.hypot((n[2] ?? 0) - (n[0] ?? 0), (n[3] ?? 0) - (n[1] ?? 0)) > b * 1.2;
      },
      { timeout: 5000 },
      before,
    );
    expect(await length()).toBeGreaterThan(before * 1.2);
    // The page can't scroll here anyway, so assert the cause: the wheel listener cancels the event
    // (a ctrl+wheel is the browser's own page zoom on a trackpad pinch).
    const prevented = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="canvas"]') as HTMLElement;
      const ev = new WheelEvent("wheel", {
        deltaY: -40,
        ctrlKey: true,
        cancelable: true,
        bubbles: true,
      });
      el.dispatchEvent(ev);
      return ev.defaultPrevented;
    });
    expect(prevented).toBe(true);
    expect(errors).toEqual([]);
    await page.close();
  });
});
