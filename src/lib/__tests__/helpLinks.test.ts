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

  it("verifies every HELP_TOPICS docFile and heading anchor exists in docs/", () => {
    const rawDocs = import.meta.glob<string>("../../../docs/**/*.md", {
      query: "?raw",
      import: "default",
      eager: true,
    });
    const docsByRelPath = new Map<string, string>();
    for (const [globPath, content] of Object.entries(rawDocs)) {
      const idx = globPath.indexOf("/docs/");
      if (idx >= 0) {
        docsByRelPath.set(globPath.slice(idx + "/docs/".length), content);
      }
    }
    const slugify = (raw: string) =>
      raw
        .trim()
        .toLowerCase()
        .replace(/[`*_~]/g, "")
        .replace(/&amp;|&/g, "")
        .replace(/[^a-z0-9\s-]/g, "")
        .replace(/\s+/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-|-$/g, "");

    for (const id of Object.keys(HELP_TOPICS) as HelpTopicId[]) {
      const def = HELP_TOPICS[id];
      const md = docsByRelPath.get(def.docFile);
      expect(md, `Missing docs/${def.docFile} for ${id}`).toBeDefined();
      if (def.anchor && md) {
        const slugs = new Set<string>();
        let inFence = false;
        for (const line of md.split(/\r?\n/)) {
          if (/^\s*```/.test(line)) {
            inFence = !inFence;
            continue;
          }
          if (inFence) continue;
          const m = /^#{1,6}\s+(.+?)\s*#*$/.exec(line);
          if (m) slugs.add(slugify(m[1]));
        }
        expect(
          slugs.has(def.anchor),
          `Missing anchor '#${def.anchor}' in docs/${def.docFile} for ${id}`,
        ).toBe(true);
      }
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
