/** A browser the end-to-end test can drive with puppeteer-core (no browser download). */
export type FoundBrowser = { readonly kind: "chrome" | "firefox"; readonly path: string };

/** Where browsers usually live, Chromium-family first (it starts faster). */
export const CANDIDATES: readonly FoundBrowser[] = [
  { kind: "chrome", path: "/usr/bin/google-chrome" },
  { kind: "chrome", path: "/usr/bin/google-chrome-stable" },
  { kind: "chrome", path: "/usr/bin/chromium" },
  { kind: "chrome", path: "/usr/bin/chromium-browser" },
  { kind: "chrome", path: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" },
  { kind: "firefox", path: "/usr/bin/firefox" },
  { kind: "firefox", path: "/Applications/Firefox.app/Contents/MacOS/firefox" },
];

const kindOf = (path: string): FoundBrowser["kind"] =>
  /firefox/i.test(path) ? "firefox" : "chrome";

/**
 * Which browser to use: `BROWSER_PATH` (any engine), then the tutorial's `CHROME_PATH`, then the
 * first one installed in a usual place. Null when there is none. Pure: the environment and the
 * file check are passed in, so the choice itself is unit-tested.
 */
export const findBrowser = (
  env: Readonly<Record<string, string | undefined>>,
  exists: (path: string) => boolean,
): FoundBrowser | null => {
  if (env.BROWSER_PATH) return { kind: kindOf(env.BROWSER_PATH), path: env.BROWSER_PATH };
  if (env.CHROME_PATH) return { kind: "chrome", path: env.CHROME_PATH };
  return CANDIDATES.find((c) => exists(c.path)) ?? null;
};
