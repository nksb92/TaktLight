import {
  type Browser,
  chromium,
  expect,
  type Page,
  test as base,
} from "@playwright/test";
import type { TaktLightTestBridge } from "../src/lib/testBridge";

export interface TauriTestFixtures {
  tauriBrowser: Browser;
  tauriPage: Page;
  consoleErrors: string[];
  pageErrors: string[];
}

const CDP_URL = process.env.TAKTLIGHT_CDP_URL ?? "http://127.0.0.1:9222";

function isTaktLightUrl(url: string): boolean {
  return (
    url.includes("localhost:5173") ||
    url.includes("127.0.0.1:5173") ||
    url.includes("tauri.localhost")
  );
}

function extractPopoutPanel(url: string): string | null {
  try {
    const parsed = new URL(url);
    const raw = parsed.searchParams.get("popout");
    return raw && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

async function findTaktLightPage(browser: Browser): Promise<Page> {
  const candidates: Page[] = [];
  for (const ctx of browser.contexts()) {
    for (const p of ctx.pages()) {
      if (isTaktLightUrl(p.url())) {
        candidates.push(p);
      }
    }
  }
  const mainPage = candidates.find((p) => extractPopoutPanel(p.url()) === null);
  if (mainPage) return mainPage;
  if (candidates[0]) return candidates[0];
  const fallback = browser.contexts()[0]?.pages()[0];
  if (!fallback) {
    throw new Error(
      `No WebView2 page found at ${CDP_URL}. Start TaktLight with 'npm run dev:debug' first.`,
    );
  }
  return fallback;
}

/**
 * Waits for a secondary Tauri pop-out WebView2 window (`?popout=<panel>`) to
 * attach over CDP and returns its Playwright `Page` handle.
 */
export async function waitForPopoutPage(
  browser: Browser,
  panel: string,
  timeoutMs = 10_000,
): Promise<Page> {
  const wanted = panel.trim().toLowerCase();
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const ctx of browser.contexts()) {
      for (const p of ctx.pages()) {
        const url = p.url();
        if (!isTaktLightUrl(url)) continue;
        const found = extractPopoutPanel(url);
        if (found && found.toLowerCase() === wanted) {
          return p;
        }
      }
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  const openUrls = browser
    .contexts()
    .flatMap((c) => c.pages().map((p) => p.url()));
  throw new Error(
    `Timed out after ${timeoutMs}ms waiting for pop-out window '${panel}'. Open CDP pages: ${openUrls.join(", ")}`,
  );
}

export async function evalBridge<T>(
  page: Page,
  fn: (bridge: TaktLightTestBridge) => T,
): Promise<T> {
  return page.evaluate((fnSrc) => {
    const bridge = (window as unknown as { __TAKTLIGHT_TEST__?: TaktLightTestBridge })
      .__TAKTLIGHT_TEST__;
    if (!bridge) {
      throw new Error(
        "window.__TAKTLIGHT_TEST__ is not installed. Run TaktLight in dev mode.",
      );
    }
    const compiled = new Function(`return (${fnSrc})`)() as (
      b: TaktLightTestBridge,
    ) => T;
    return compiled(bridge);
  }, fn.toString());
}

export const test = base.extend<TauriTestFixtures>({
  consoleErrors: async ({}, use) => {
    await use([]);
  },
  pageErrors: async ({}, use) => {
    await use([]);
  },
  tauriBrowser: async ({}, use) => {
    let browser: Browser;
    try {
      browser = await chromium.connectOverCDP(CDP_URL);
    } catch (err) {
      throw new Error(
        `Could not connect to Tauri WebView2 CDP at ${CDP_URL}. Launch TaktLight first with 'npm run dev:debug'. Underlying error: ${String(err)}`,
      );
    }
    await use(browser);
  },
  tauriPage: async ({ tauriBrowser, consoleErrors, pageErrors }, use) => {
    const page = await findTaktLightPage(tauriBrowser);

    const onConsole = (msg: { type: () => string; text: () => string }) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    };
    const onPageError = (err: Error) => {
      pageErrors.push(err.message);
    };

    page.on("console", onConsole);
    page.on("pageerror", onPageError);

    await expect(page.getByText("TAKTLIGHT", { exact: true })).toBeVisible({
      timeout: 15_000,
    });

    await use(page);

    page.off("console", onConsole);
    page.off("pageerror", onPageError);

    expect(
      pageErrors,
      `Uncaught page errors detected: ${pageErrors.join("; ")}`,
    ).toEqual([]);
    expect(
      consoleErrors,
      `Console errors detected: ${consoleErrors.join("; ")}`,
    ).toEqual([]);
  },
});

export { expect };
