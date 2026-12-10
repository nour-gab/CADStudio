import { describe, expect, it } from "vitest";
import { findBrowser } from "./browser";

const none = () => false;

describe("findBrowser", () => {
  it("an explicit BROWSER_PATH wins, and its engine is read from the path", () => {
    expect(findBrowser({ BROWSER_PATH: "/opt/firefox/firefox" }, none)).toEqual({
      kind: "firefox",
      path: "/opt/firefox/firefox",
    });
    expect(findBrowser({ BROWSER_PATH: "/opt/chrome/chrome", CHROME_PATH: "/x" }, none)).toEqual({
      kind: "chrome",
      path: "/opt/chrome/chrome",
    });
  });

  it("the tutorial's CHROME_PATH still works", () => {
    expect(findBrowser({ CHROME_PATH: "/usr/bin/chromium" }, none)?.kind).toBe("chrome");
  });

  it("otherwise the first installed browser, Chromium-family first", () => {
    const installed = new Set(["/usr/bin/firefox", "/usr/bin/chromium"]);
    expect(findBrowser({}, (p) => installed.has(p))).toEqual({
      kind: "chrome",
      path: "/usr/bin/chromium",
    });
    expect(findBrowser({}, (p) => p === "/usr/bin/firefox")?.kind).toBe("firefox");
  });

  it("null when nothing is installed (the test then skips locally, fails in CI)", () => {
    expect(findBrowser({}, none)).toBeNull();
  });
});
