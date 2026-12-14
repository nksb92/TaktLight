export const GITHUB_RELEASES_API_URL =
  "https://api.github.com/repos/nksb92/TaktLight/releases/latest";
export const GITHUB_RELEASES_PAGE_URL =
  "https://github.com/nksb92/TaktLight/releases/latest";

const ALLOWED_RELEASE_URL_PREFIX =
  "https://github.com/nksb92/TaktLight/releases/";

export interface ReleaseInfo {
  version: string;
  tagName: string;
  name: string;
  notes: string | null;
  publishedAt: string | null;
  url: string;
}

export type ReleaseCheckStatus =
  | "idle"
  | "checking"
  | "up_to_date"
  | "available"
  | "offline";

export interface ReleaseCheckState {
  currentVersion: string;
  status: ReleaseCheckStatus;
  availableRelease: ReleaseInfo | null;
  lastCheckedAt: number | null;
  releasesUrl: string;
}

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string | null;
}

export function parseSemver(raw: string): ParsedSemver | null {
  const normalized = raw.trim().replace(/^[vV]/, "");
  const match =
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?$/.exec(
      normalized,
    );
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ?? null,
  };
}

export function compareSemver(a: string, b: string): -1 | 0 | 1 | null {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return null;
  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;
  if (pa.prerelease === pb.prerelease) return 0;
  if (pa.prerelease === null) return 1;
  if (pb.prerelease === null) return -1;
  return pa.prerelease < pb.prerelease ? -1 : 1;
}

export function isStrictlyNewerVersion(
  currentVersion: string,
  candidateVersion: string,
): boolean {
  return compareSemver(currentVersion, candidateVersion) === -1;
}

/**
 * Ensures any release URL opened in the OS browser stays strictly on the
 * official TaktLight GitHub Releases origin.
 */
export function sanitizeReleaseHtmlUrl(rawUrl: unknown): string {
  if (typeof rawUrl !== "string") return GITHUB_RELEASES_PAGE_URL;
  const trimmed = rawUrl.trim();
  if (
    trimmed.startsWith(ALLOWED_RELEASE_URL_PREFIX) &&
    !/[\s"'`<>\\@]/.test(trimmed) &&
    !trimmed.includes("..")
  ) {
    return trimmed;
  }
  return GITHUB_RELEASES_PAGE_URL;
}

export function createInitialReleaseCheckState(
  currentVersion: string,
): ReleaseCheckState {
  return {
    currentVersion,
    status: "idle",
    availableRelease: null,
    lastCheckedAt: null,
    releasesUrl: GITHUB_RELEASES_PAGE_URL,
  };
}

export type FetchReleaseOutcome =
  | { status: "available"; release: ReleaseInfo }
  | { status: "up_to_date" }
  | { status: "offline" };

interface GitHubReleaseApiPayload {
  tag_name?: unknown;
  name?: unknown;
  body?: unknown;
  html_url?: unknown;
  published_at?: unknown;
  draft?: unknown;
  prerelease?: unknown;
}

/**
 * Performs a read-only, non-destructive HTTPS GET against GitHub's latest
 * release API. Never downloads binaries, never writes files, and never throws
 * when offline or unreachable.
 */
export async function fetchLatestGitHubRelease(
  currentVersion: string,
  options?: {
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
  },
): Promise<FetchReleaseOutcome> {
  const fetchFn =
    options?.fetchImpl ?? (typeof fetch === "function" ? fetch : null);
  if (!fetchFn) {
    return { status: "offline" };
  }

  const timeoutMs = options?.timeoutMs ?? 5000;
  const controller =
    typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer =
    controller !== null
      ? setTimeout(() => {
          controller.abort();
        }, timeoutMs)
      : null;

  try {
    const response = await fetchFn(GITHUB_RELEASES_API_URL, {
      method: "GET",
      headers: {
        Accept: "application/vnd.github+json",
      },
      cache: "no-store",
      signal: controller?.signal,
    });
    if (!response.ok) {
      return { status: "offline" };
    }

    const payload = (await response.json()) as GitHubReleaseApiPayload | null;
    if (!payload || typeof payload !== "object") {
      return { status: "offline" };
    }
    if (payload.draft === true || payload.prerelease === true) {
      return { status: "up_to_date" };
    }
    if (typeof payload.tag_name !== "string") {
      return { status: "offline" };
    }

    const tagName = payload.tag_name.trim();
    const parsed = parseSemver(tagName);
    if (!parsed) {
      return { status: "offline" };
    }

    const normalizedVersion = tagName.replace(/^[vV]/, "");
    if (!isStrictlyNewerVersion(currentVersion, normalizedVersion)) {
      return { status: "up_to_date" };
    }

    const rawNotes =
      typeof payload.body === "string" ? payload.body.trim() : "";

    return {
      status: "available",
      release: {
        version: normalizedVersion,
        tagName,
        name:
          typeof payload.name === "string" && payload.name.trim().length > 0
            ? payload.name.trim()
            : `TaktLight v${normalizedVersion}`,
        notes: rawNotes.length > 0 ? rawNotes : null,
        publishedAt:
          typeof payload.published_at === "string"
            ? payload.published_at
            : null,
        url: sanitizeReleaseHtmlUrl(payload.html_url),
      },
    };
  } catch {
    return { status: "offline" };
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}
