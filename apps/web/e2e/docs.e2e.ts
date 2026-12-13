import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findBrowser } from "./browser";

/**
 * `pnpm docs:check`: the docs are checked like code. Every Mermaid block is RENDERED in a real
 * browser (parsing alone missed lexer errors such as `scale` as a state name, which blank the chart
 * on GitHub and in previews), and every relative link and #anchor must resolve.
 */
const REPO = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const MERMAID = join(
  dirname(fileURLToPath(import.meta.url)),
  "../node_modules/mermaid/dist/mermaid.min.js",
);

const markdownFiles = (): string[] => {
  const dirs = ["docs", "docs/design", "docs/adr"];
  return [
    "README.md",
    ...dirs.flatMap((d) =>
      readdirSync(join(REPO, d))
        .filter((f) => f.endsWith(".md"))
        .map((f) => `${d}/${f}`),
    ),
  ];
};
const read = (f: string) => readFileSync(join(REPO, f), "utf8");
const withoutCode = (s: string) => s.replace(/```[\s\S]*?```/g, "");
/** GitHub's heading anchors: lower case, punctuation dropped, spaces to dashes. */
const slug = (h: string) =>
  h
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_\- ]/gu, "")
    .replace(/ /g, "-");

describe("docs links", () => {
  it("every relative link and anchor resolves", () => {
    const broken: string[] = [];
    for (const f of markdownFiles()) {
      for (const m of withoutCode(read(f)).matchAll(/\]\(([^)#\s]*)(#[^)]*)?\)/g)) {
        const [, target = "", anchor] = m;
        if (/^[a-z]+:/.test(target)) continue;
        const path = target ? normalize(join(dirname(f), target)) : f;
        if (!existsSync(join(REPO, path))) {
          broken.push(`${f}: ${target}`);
          continue;
        }
        if (anchor && path.endsWith(".md")) {
          const heads = [...withoutCode(read(path)).matchAll(/^#+ (.*)$/gm)].map((h) =>
            slug(h[1] ?? ""),
          );
          if (!heads.includes(anchor.slice(1))) broken.push(`${f}: ${target}${anchor}`);
        }
      }
    }
    expect(broken).toEqual([]);
  });
});

const found = findBrowser(process.env, existsSync);
if (!found && process.env.CI) throw new Error("no browser for docs:check: set BROWSER_PATH");

describe.skipIf(!found)(`docs diagrams render (${found?.kind ?? "no browser"})`, () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    if (!found) throw new Error("unreachable");
    browser = await puppeteer.launch({
      browser: found.kind,
      executablePath: found.path,
      headless: true,
      args: found.kind === "chrome" ? ["--no-sandbox"] : [],
    });
    page = await browser.newPage();
    await page.setContent("<!doctype html><html><body></body></html>");
    await page.addScriptTag({ path: MERMAID });
    await page.evaluate(() =>
      (window as unknown as { mermaid: { initialize(o: object): void } }).mermaid.initialize({
        startOnLoad: false,
      }),
    );
  });

  afterAll(async () => {
    await browser?.close();
  });

  it("every Mermaid block renders", async () => {
    const failures: string[] = [];
    let n = 0;
    for (const f of markdownFiles()) {
      const text = read(f);
      for (const m of text.matchAll(/```mermaid\n([\s\S]*?)```/g)) {
        n++;
        const error = await page.evaluate(
          async (code, id) => {
            const mermaid = (
              window as unknown as { mermaid: { render(id: string, c: string): Promise<unknown> } }
            ).mermaid;
            try {
              await mermaid.render(id, code);
              return null;
            } catch (e) {
              return String((e as Error)?.message ?? e).split("\n")[0];
            }
          },
          m[1] ?? "",
          `d${n}`,
        );
        const line = text.slice(0, m.index).split("\n").length;
        if (error) failures.push(`${f}:${line}: ${error}`);
      }
    }
    expect(n).toBeGreaterThan(0);
    expect(failures).toEqual([]);
  });
});
