import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DOCS_BASE_URL,
  HELP_TOPICS,
  type HelpTopicId,
  getHelpTopicUrl,
  openDocsUrl,
  openHelpTopic,
} from "../helpLinks";

describe("helpLinks — URL resolution and Tauri/Web opening", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it("formats GitHub Pages URLs for root, page, and anchored help topics", () => {
    expect(getHelpTopicUrl("home")).toBe(`${DOCS_BASE_URL}/`);
    expect(getHelpTopicUrl("quickstart")).toBe(
      `${DOCS_BASE_URL}/guide/quickstart/`,
    );
    expect(getHelpTopicUrl("patch")).toBe(
      `${DOCS_BASE_URL}/guide/workspaces/#patch`,
    );
    expect(getHelpTopicUrl("energyAutoPilot")).toBe(
      `${DOCS_BASE_URL}/howto/show-programming/#energy-auto-pilot`,
    );

    for (const id of Object.keys(HELP_TOPICS) as HelpTopicId[]) {
      const def = HELP_TOPICS[id];
      expect(def.title.length).toBeGreaterThan(0);
      expect(def.summary.length).toBeGreaterThan(0);
      expect(def.docFile.endsWith(".md")).toBe(true);
      expect(getHelpTopicUrl(id).startsWith(`${DOCS_BASE_URL}/`)).toBe(true);
    }
  });

  it("opens help URLs via window.open in web fallback mode", async () => {
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);
    const url = await openHelpTopic("apiMcp");
    expect(url).toBe(`${DOCS_BASE_URL}/howto/api-and-mcp/`);
    expect(openSpy).toHaveBeenCalledWith(
      url,
      "_blank",
      "noopener,noreferrer",
    );
  });

  it("invokes Tauri open_docs_url when running inside Tauri and falls back cleanly on error", async () => {
    const invokeMock = vi.fn().mockResolvedValue(undefined);
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
      invoke: invokeMock,
    };
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);

    const ok = await openDocsUrl(`${DOCS_BASE_URL}/guide/quickstart/`);
    expect(ok).toBe(true);
    expect(invokeMock).toHaveBeenCalledWith(
      "open_docs_url",
      { url: `${DOCS_BASE_URL}/guide/quickstart/` },
      undefined,
    );
    expect(openSpy).not.toHaveBeenCalled();

    // If Tauri invoke rejects, gracefully fall back to window.open
    invokeMock.mockRejectedValueOnce(new Error("mock ipc failure"));
    const fallbackOk = await openDocsUrl(
      `${DOCS_BASE_URL}/howto/troubleshooting/`,
    );
    expect(fallbackOk).toBe(true);
    expect(openSpy).toHaveBeenCalledWith(
      `${DOCS_BASE_URL}/howto/troubleshooting/`,
      "_blank",
      "noopener,noreferrer",
    );
  });

  it("returns false when neither Tauri IPC nor window.open is available", async () => {
    const originalOpen = window.open;
    Object.defineProperty(window, "open", {
      value: undefined,
      configurable: true,
      writable: true,
    });
    try {
      const ok = await openDocsUrl(`${DOCS_BASE_URL}/`);
      expect(ok).toBe(false);
    } finally {
      Object.defineProperty(window, "open", {
        value: originalOpen,
        configurable: true,
        writable: true,
      });
    }
  });
});
