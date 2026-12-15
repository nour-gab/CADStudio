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

  /**
   * A fresh page that records every uncaught exception and console error. Each in its own browser
   * context: drawings live in IndexedDB now, and one test's drawing must not reopen in the next.
   */
  const open = async () => {
    const page = await (await browser.createBrowserContext()).newPage();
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
  // Entities on the default layer draw in the theme's ink (Mocha text or Latte text).
  const INK = 'svg path[stroke="#cdd6f4"], svg path[stroke="#4c4f69"]';
  const entityPaths = (page: Page) =>
    page.$$eval(INK, (els) => els.map((e) => e.getAttribute("d") ?? ""));

  it("type L over the drawing, click twice, select it, Delete, Ctrl+Z: the core path", async () => {
    const { page, errors, centre } = await open();
    await shows(page, "count", "0 entities");

    // AutoCAD habit: type the command over the drawing, no click on the command bar first.
    await page.keyboard.type("L");
    await page.keyboard.press("Enter");
    await shows(page, "hint", "Specify first point:");

    await page.mouse.click(centre.x, centre.y);
    // The camera has the canvas's real size (ResizeObserver): its centre is the world origin.
    // the canvas may be a fractional height (the ribbon's): its centre is then within half a pixel
    await shows(page, "cursor", /^-?0\.[0-5]\d, -?0\.[0-5]\d$/);
    await page.mouse.click(centre.x + 120, centre.y - 60);
    await shows(page, "count", "1 entity");
    expect(await entityPaths(page)).toHaveLength(1);

    // Escape back to Command:, a click on the line selects it (on release), delete it.
    await page.keyboard.press("Escape");
    await page.mouse.click(centre.x + 60, centre.y - 30);
    await page.waitForSelector('svg path[stroke="#89b4fa"], svg path[stroke="#1e66f5"]'); // highlighted: Mocha or Latte blue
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

  it("select a line, grips appear; click the end grip and a new point: GRIP stretches it (Step 23)", async () => {
    const { page, errors, centre } = await open();
    await page.keyboard.type("L");
    await page.keyboard.press("Enter");
    await page.mouse.click(centre.x, centre.y);
    await page.mouse.click(centre.x + 120, centre.y - 60);
    await page.keyboard.press("Escape");
    const before = await entityPaths(page);
    await page.mouse.click(centre.x + 30, centre.y - 15); // on the line, off its grips
    await page.waitForFunction(
      () => document.querySelectorAll('svg rect[width="10"]').length === 3,
    );
    await page.mouse.click(centre.x + 120, centre.y - 60); // the end grip
    await shows(page, "hint", "Specify stretch point or [Base point/Copy/Undo/eXit]:");
    await page.mouse.click(centre.x + 120, centre.y + 60);
    await shows(page, "hint", "Command:");
    await shows(page, "count", "1 entity");
    expect(await entityPaths(page)).not.toEqual(before);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("the work survives a reload: same drawing, and U still takes back the whole LINE (Step 20)", async () => {
    const { page, errors } = await open();
    const bar = 'input[aria-label="command line"]';
    for (const cmd of ["L", "0,0", "100,0", "100,50", ""]) {
      await page.type(bar, cmd);
      await page.keyboard.press("Enter");
    }
    await page.type(bar, "C");
    await page.keyboard.press("Enter");
    for (const cmd of ["0,0", "20"]) {
      await page.type(bar, cmd);
      await page.keyboard.press("Enter");
    }
    await shows(page, "count", "3 entities");
    await shows(page, "save-state", "Saved in browser");
    await shows(page, "title", "Drawing1 • · cadweb"); // • : not in a file yet

    await page.reload();
    await page.waitForSelector('[data-testid="canvas"] svg');
    await shows(page, "count", "3 entities");
    await shows(page, "title", "Drawing1 • · cadweb");
    await page.type(bar, "U");
    await page.keyboard.press("Enter");
    await shows(page, "count", "2 entities"); // the circle
    await page.type(bar, "U");
    await page.keyboard.press("Enter");
    await shows(page, "count", "0 entities"); // both segments of the LINE at once
    await shows(page, "history", /LINE/);

    // A second drawing in its own tab; the first is still there.
    await page.click('button[title="New drawing"]');
    await shows(page, "title", "Drawing2 · cadweb");
    await page.click('.file-tabs button[role="tab"][aria-selected="false"]');
    await shows(page, "title", "Drawing1 · cadweb"); // undone back to empty: same hash as saved, no dot
    expect(errors).toEqual([]);
    await page.close();
  });

  it("ribbon Circle ▾ 2-Point, two clicks; F3 and the theme button change the status bar and canvas", async () => {
    const { page, errors, centre } = await open();
    await page.click('summary[aria-label="Circle options"]');
    await page.click('.variants[open] button[role="menuitem"]:nth-child(2)'); // 2-Point
    await shows(page, "hint", "Specify first end point of circle's diameter:");
    await shows(page, "history", /Command: _CIRCLE[\s\S]*2P/); // a click is typing
    await page.mouse.click(centre.x, centre.y);
    await page.mouse.click(centre.x + 100, centre.y);
    await shows(page, "count", "1 entity");

    const osnap = 'button[title="Object snap (F3)"]';
    expect(await page.$eval(osnap, (b) => b.getAttribute("aria-pressed"))).toBe("true");
    await page.keyboard.press("F3");
    await page.waitForSelector(`${osnap}[aria-pressed="false"]`);

    // The first theme follows the system; the button flips Mocha <-> Latte, canvas included.
    const fills = { dark: "#1e1e2e", light: "#eff1f5" } as const;
    const before = (await page.$eval("html", (h) => h.dataset.theme)) as keyof typeof fills;
    const after = before === "dark" ? "light" : "dark";
    await page.waitForSelector(`[data-testid="canvas"] rect[fill="${fills[before]}"]`);
    await page.click("button.theme");
    await page.waitForSelector(`[data-testid="canvas"] rect[fill="${fills[after]}"]`);
    expect(await page.$eval("html", (h) => h.dataset.theme)).toBe(after);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("Layer palette: new layer, make it current, colour by -LAYER, freeze it; a mouse move does not re-render the palette (Steps 21-22)", async () => {
    const { page, errors, centre } = await open();
    const bar = 'input[aria-label="command line"]';
    const typeAll = async (...inputs: string[]) => {
      for (const t of inputs) {
        await page.type(bar, t);
        await page.keyboard.press("Enter");
      }
    };
    await typeAll("LA"); // LAYER opens the palette
    await page.waitForSelector('[data-testid="layer-palette"]');
    await page.click('[data-testid="layer-palette"] .palette-tools button'); // New layer
    await page.waitForSelector('input[aria-label="Name of layer Layer1"]');
    await page.click('input[aria-label="Name of layer Layer1"]', { count: 2 }); // double click: current
    await page.waitForFunction(
      () =>
        (document.querySelector('[data-testid="layer-dropdown"]') as HTMLSelectElement)
          ?.selectedOptions[0]?.textContent === "Layer1",
    );
    await typeAll("L", "0,0", "100,0", "", "-LAYER", "C", "1", "", "");
    await shows(page, "count", "1 entity");
    await page.waitForSelector('svg path[stroke="#ff0000"]'); // ByLayer: the layer's red

    // a mouse move redraws the canvas, not the palette
    const renders = () =>
      page.$eval('[data-testid="layer-palette"]', (el) => el.getAttribute("data-render-count"));
    const before = await renders();
    for (let i = 0; i < 5; i++) await page.mouse.move(centre.x + i * 7, centre.y + i * 3);
    await shows(page, "cursor", /\d/);
    expect(await renders()).toBe(before);

    // layer 0 current from the ribbon list, then freeze Layer1: its line disappears, still counted
    const layer0 = await page.$eval(
      '[data-testid="layer-dropdown"] option',
      (o) => (o as HTMLOptionElement).value,
    );
    await page.select('[data-testid="layer-dropdown"]', layer0);
    await page.click('button[aria-label="Layer1: frozen"]');
    await page.waitForFunction(() => !document.querySelector('svg path[stroke="#ff0000"]'));
    await shows(page, "count", "1 entity");

    // idle right click: the context menu; Zoom Extents is typed through ZOOM
    await page.mouse.click(centre.x, centre.y, { button: "right" });
    await page.waitForSelector('[data-testid="context-menu"]');
    await page.click('[data-testid="context-menu"] button:last-child');
    await shows(page, "history", /_ZOOM/);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("C, the 2P option clicked, two clicks; Space repeats CIRCLE; F2 shows the history", async () => {
    const { page, errors, centre } = await open();
    await page.keyboard.type("C");
    await page.keyboard.press("Enter");
    await shows(page, "hint", "Specify center point for circle or [3P/2P/Ttr (tan tan radius)]:");
    await page.click('button[title="Choose 2P"]');
    await shows(page, "hint", "Specify first end point of circle's diameter:");
    await page.mouse.click(centre.x, centre.y);
    await page.mouse.click(centre.x + 100, centre.y);
    await shows(page, "count", "1 entity");
    await page.focus('[data-testid="canvas"]');
    await page.keyboard.press("Space");
    await shows(page, "hint", "Specify center point for circle or [3P/2P/Ttr (tan tan radius)]:");
    await page.keyboard.press("F2");
    await shows(page, "history-window", /Command: C\n[\s\S]*2P[\s\S]*Command: CIRCLE/);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("the wheel zooms the drawing around the cursor, and the page itself does not move", async () => {
    const { page, errors, centre } = await open();
    const bar = 'input[aria-label="command line"]';
    for (const cmd of ["L", "0,0", "100,0", ""]) {
      await page.type(bar, cmd);
      await page.keyboard.press("Enter"); // the last, alone, ends LINE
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
      (b, ink) => {
        const d = document.querySelector(ink)?.getAttribute("d") ?? "";
        const n = d.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
        return Math.hypot((n[2] ?? 0) - (n[0] ?? 0), (n[3] ?? 0) - (n[1] ?? 0)) > b * 1.2;
      },
      { timeout: 5000 },
      before,
      INK,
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
  it("drafting aids: endpoint marker with its tooltip, polar line, the prompt at the cursor, the snap menu (Step 24)", async () => {
    const { page, errors, centre } = await open();
    const bar = 'input[aria-label="command line"]';
    for (const cmd of ["L", "0,0", "150,0", "", "L", "0,100"]) {
      await page.type(bar, cmd);
      await page.keyboard.press("Enter");
    }
    await page.mouse.move(centre.x + 149, centre.y + 2); // near the endpoint (150, 0)
    await shows(page, "status-snap", "snap: endpoint");
    expect(await page.$$eval("svg text", (t) => t.map((x) => x.textContent))).toContain("Endpoint");
    await page.waitForSelector('[data-testid="dyn-tooltip"]');
    await page.mouse.move(centre.x + 3, centre.y - 170); // straight up from (0, 100)
    await shows(page, "status-snap", "snap: polar");
    expect((await page.$$eval("svg text", (t) => t.map((x) => x.textContent))).join()).toMatch(
      /Polar: 70\.[0-5]\d{3} < 90°/,
    );
    // Ctrl + right click while picking: the object snap menu, and the command keeps running
    await page.keyboard.down("Control");
    await page.mouse.click(centre.x + 60, centre.y - 60, { button: "right" });
    await page.keyboard.up("Control");
    await page.click('[data-testid="context-menu"] button:nth-child(4)'); // Endpoint
    await shows(page, "hint", "of");
    expect(errors).toEqual([]);
    await page.close();
  });

  it("a ribbon drop-down opens over the drawing: its last option is on top and clickable", async () => {
    const { page, errors } = await open();
    await page.click('summary[aria-label="Circle options"]');
    const onTop = await page.$eval('summary[aria-label="Circle options"]', (s) => {
      const last = s.parentElement?.querySelector(".menu")?.lastElementChild;
      const r = last?.getBoundingClientRect();
      return !!r && last === document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    });
    expect(onTop).toBe(true);
    await page.click('summary[aria-label="Circle options"] + .menu button:last-child');
    await page.waitForFunction(
      () => document.querySelector(".tool.active")?.textContent === "Circle",
    );
    expect(errors).toEqual([]);
    await page.close();
  });

  it("select a line, Ctrl+C in one tab, Ctrl+V in another, click: the line is pasted there (Step 27)", async () => {
    const a = await open();
    const b = await open(); // another browser context: its own drawing and storage, like a second tab
    await a.page.keyboard.type("L");
    await a.page.keyboard.press("Enter");
    await a.page.mouse.click(a.centre.x, a.centre.y);
    await a.page.mouse.click(a.centre.x + 120, a.centre.y - 60);
    await a.page.keyboard.press("Escape");
    await a.page.mouse.click(a.centre.x + 60, a.centre.y - 30);
    await a.page.waitForSelector('svg path[stroke="#89b4fa"], svg path[stroke="#1e66f5"]');
    // shortcut: the clipboard events are dispatched, not raised by Ctrl+C (headless browsers do
    // not reliably turn key chords into clipboard events); covered by hand in a real browser.
    const text = await a.page.evaluate(() => {
      // Firefox gives the event its own copy of the DataTransfer: read it back from the event
      const e = new ClipboardEvent("copy", { clipboardData: new DataTransfer(), bubbles: true });
      document.dispatchEvent(e);
      return e.clipboardData?.getData("text/plain") ?? "";
    });
    expect(text).toMatch(/^999\ncadweb-clipboard /);
    await b.page.evaluate((t) => {
      const e = new ClipboardEvent("paste", { clipboardData: new DataTransfer(), bubbles: true });
      e.clipboardData?.setData("text/plain", t);
      document.dispatchEvent(e);
    }, text);
    await shows(b.page, "hint", "Specify insertion point:");
    await b.page.mouse.click(b.centre.x - 100, b.centre.y);
    await shows(b.page, "count", "1 entity");
    await shows(a.page, "count", "1 entity");
    expect([...a.errors, ...b.errors]).toEqual([]);
    await a.page.close();
    await b.page.close();
  });
});
