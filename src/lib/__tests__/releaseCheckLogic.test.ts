import { describe, expect, it, vi } from "vitest";
import {
  compareSemver,
  createInitialReleaseCheckState,
  fetchLatestGitHubRelease,
  GITHUB_RELEASES_PAGE_URL,
  isStrictlyNewerVersion,
  parseSemver,
  sanitizeReleaseHtmlUrl,
} from "../releaseCheckLogic";

describe("releaseCheckLogic", () => {
  it("parses and compares SemVer/CalVer versions strictly", () => {
    expect(parseSemver("v2026.12.20")).toEqual({
      major: 2026,
      minor: 12,
      patch: 20,
      prerelease: null,
    });
    expect(parseSemver("2026.12.20-rc1")).toEqual({
      major: 2026,
      minor: 12,
      patch: 20,
      prerelease: "rc1",
    });
    expect(parseSemver("2026.01.02")).toBeNull();
    expect(parseSemver("invalid")).toBeNull();

    expect(compareSemver("2026.12.13", "2026.12.14")).toBe(-1);
    expect(compareSemver("2026.12.13", "2027.1.1")).toBe(-1);
    expect(compareSemver("2026.12.13", "2026.13.1")).toBe(-1);
    expect(compareSemver("2026.12.13", "2026.12.13")).toBe(0);
    expect(compareSemver("2026.12.14", "2026.12.13")).toBe(1);
    expect(compareSemver("2026.12.14-rc1", "2026.12.14")).toBe(-1);
    expect(compareSemver("2026.12.14", "2026.12.14-rc1")).toBe(1);
    expect(compareSemver("2026.12.14-a", "2026.12.14-b")).toBe(-1);
    expect(compareSemver("2026.12.14-b", "2026.12.14-a")).toBe(1);
    expect(compareSemver("2026.12.14-a", "2026.12.14-a")).toBe(0);
    expect(compareSemver("bad", "2026.12.14")).toBeNull();

    expect(isStrictlyNewerVersion("2026.12.13", "2026.12.14")).toBe(true);
    expect(isStrictlyNewerVersion("2026.12.13", "2026.12.13")).toBe(false);
    expect(isStrictlyNewerVersion("2026.12.13", "2026.12.12")).toBe(false);
  });

  it("sanitizes GitHub release URLs to the official TaktLight origin", () => {
    expect(
      sanitizeReleaseHtmlUrl(
        "https://github.com/nksb92/TaktLight/releases/tag/v2026.12.20",
      ),
    ).toBe("https://github.com/nksb92/TaktLight/releases/tag/v2026.12.20");
    expect(sanitizeReleaseHtmlUrl("https://evil.example/releases")).toBe(
      GITHUB_RELEASES_PAGE_URL,
    );
    expect(
      sanitizeReleaseHtmlUrl(
        "https://github.com/nksb92/TaktLight/releases/../phish",
      ),
    ).toBe(GITHUB_RELEASES_PAGE_URL);
    expect(sanitizeReleaseHtmlUrl(null)).toBe(GITHUB_RELEASES_PAGE_URL);
  });

  it("handles newer release, up-to-date, draft/prerelease, and offline/network failures cleanly without throwing", async () => {
    const newerFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        tag_name: "v2026.12.20",
        name: "TaktLight 2026.12.20",
        body: "- Fixed DMX jitter",
        html_url: "https://github.com/nksb92/TaktLight/releases/tag/v2026.12.20",
        published_at: "2026-12-20T10:00:00Z",
        draft: false,
        prerelease: false,
      }),
    });
    const newer = await fetchLatestGitHubRelease("2026.12.13", {
      fetchImpl: newerFetch as unknown as typeof fetch,
    });
    expect(newer.status).toBe("available");
    if (newer.status === "available") {
      expect(newer.release.version).toBe("2026.12.20");
      expect(newer.release.notes).toBe("- Fixed DMX jitter");
      expect(newer.release.url).toBe(
        "https://github.com/nksb92/TaktLight/releases/tag/v2026.12.20",
      );
    }

    // Same or older version -> up_to_date
    const sameFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        tag_name: "v2026.12.13",
        draft: false,
        prerelease: false,
      }),
    });
    expect(
      await fetchLatestGitHubRelease("2026.12.13", {
        fetchImpl: sameFetch as unknown as typeof fetch,
      }),
    ).toEqual({ status: "up_to_date" });

    // Draft / prerelease ignored -> up_to_date
    const prereleaseFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        tag_name: "v2027.1.1",
        prerelease: true,
      }),
    });
    expect(
      await fetchLatestGitHubRelease("2026.12.13", {
        fetchImpl: prereleaseFetch as unknown as typeof fetch,
      }),
    ).toEqual({ status: "up_to_date" });

    // HTTP error -> offline
    const httpErrFetch = vi.fn().mockResolvedValue({ ok: false });
    expect(
      await fetchLatestGitHubRelease("2026.12.13", {
        fetchImpl: httpErrFetch as unknown as typeof fetch,
      }),
    ).toEqual({ status: "offline" });

    // Malformed payload / invalid tag -> offline
    const badTagFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ tag_name: "nightly" }),
    });
    expect(
      await fetchLatestGitHubRelease("2026.12.13", {
        fetchImpl: badTagFetch as unknown as typeof fetch,
      }),
    ).toEqual({ status: "offline" });

    // Network rejection (no internet) -> offline, never throws
    const offlineFetch = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    expect(
      await fetchLatestGitHubRelease("2026.12.13", {
        fetchImpl: offlineFetch as unknown as typeof fetch,
      }),
    ).toEqual({ status: "offline" });

    const initial = createInitialReleaseCheckState("2026.12.13");
    expect(initial.status).toBe("idle");
    expect(initial.availableRelease).toBeNull();
  });
});
