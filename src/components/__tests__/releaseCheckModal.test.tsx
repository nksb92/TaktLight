import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createInitialReleaseCheckState,
  GITHUB_RELEASES_PAGE_URL,
} from "../../lib/releaseCheckLogic";
import { useTaktStore } from "../../store/useTaktStore";
import { SettingsModal } from "../SettingsModal";
import { TopStatusBar } from "../TopStatusBar";

describe("Read-Only Release Check UI & Offline Safety", () => {
  beforeEach(() => {
    window.localStorage.clear();
    useTaktStore.setState({
      settingsModalOpen: false,
      autoCheckReleasesOnStartup: true,
      releaseCheckStatus: createInitialReleaseCheckState("2026.12.13"),
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("defaults auto-check to ON, opens from Help menu, handles offline gracefully, and closes on Escape", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetchMock);
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);

    render(
      <>
        <TopStatusBar />
        <SettingsModal />
      </>,
    );

    expect(useTaktStore.getState().autoCheckReleasesOnStartup).toBe(true);

    // Silent offline check leaves status cleanly idle with zero errors
    const silentRes = await useTaktStore
      .getState()
      .checkForNewRelease({ silent: true });
    expect(silentRes.status).toBe("idle");

    // Open Settings -> Updates from TopStatusBar Help menu
    fireEvent.click(screen.getByTestId("menu-help-btn"));
    fireEvent.click(screen.getByTestId("menu-help-check-releases"));

    expect(
      await screen.findByTestId("settings-panel-updates"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("release-check-current-version")).toHaveTextContent(
      "v2026.12.13",
    );

    // Toggle startup auto-check OFF then ON
    const toggle = screen.getByTestId("release-check-auto-toggle");
    expect(toggle).toHaveAttribute("aria-checked", "true");
    fireEvent.click(toggle);
    expect(screen.getByTestId("release-check-auto-toggle")).toHaveAttribute(
      "aria-checked",
      "false",
    );
    fireEvent.click(screen.getByTestId("release-check-auto-toggle"));
    expect(screen.getByTestId("release-check-auto-toggle")).toHaveAttribute(
      "aria-checked",
      "true",
    );

    // Manual check while offline displays non-alarming offline notice
    fireEvent.click(screen.getByTestId("release-check-now-btn"));
    expect(await screen.findByTestId("release-check-offline")).toHaveTextContent(
      "Offline or GitHub unreachable",
    );

    // Open GitHub Releases button uses safe URL
    fireEvent.click(screen.getByTestId("release-check-open-github-btn"));
    expect(openSpy).toHaveBeenCalledWith(
      GITHUB_RELEASES_PAGE_URL,
      "_blank",
      "noopener,noreferrer",
    );

    // Escape closes modal
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByTestId("settings-modal")).not.toBeInTheDocument();
    });
  });

  it("displays up-to-date state and newer release pill/card opening the official GitHub Release URL", async () => {
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          tag_name: "v2026.12.13",
          draft: false,
          prerelease: false,
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          tag_name: "v2026.12.20",
          name: "TaktLight 2026.12.20",
          body: "- Security improvements\n- Bug fixes",
          html_url:
            "https://github.com/nksb92/TaktLight/releases/tag/v2026.12.20",
          published_at: "2026-12-20T12:00:00Z",
          draft: false,
          prerelease: false,
        }),
      });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <>
        <TopStatusBar />
        <SettingsModal />
      </>,
    );

    act(() => {
      useTaktStore.getState().openSettingsModal("updates");
    });

    // First check -> up to date
    fireEvent.click(screen.getByTestId("release-check-now-btn"));
    expect(
      await screen.findByTestId("release-check-up-to-date"),
    ).toHaveTextContent("v2026.12.13 is the latest release");

    // Second check -> newer release found
    fireEvent.click(screen.getByTestId("release-check-now-btn"));
    expect(
      await screen.findByTestId("release-check-available-card"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("release-check-target-version")).toHaveTextContent(
      "v2026.12.13 → v2026.12.20",
    );
    expect(screen.getByTestId("release-check-notes")).toHaveTextContent(
      "Security improvements",
    );

    // Click Open on GitHub
    fireEvent.click(screen.getByTestId("release-check-download-github-btn"));
    expect(openSpy).toHaveBeenCalledWith(
      "https://github.com/nksb92/TaktLight/releases/tag/v2026.12.20",
      "_blank",
      "noopener,noreferrer",
    );

    // Close modal via close button and verify TopStatusBar pill reopens it
    fireEvent.click(screen.getByTestId("settings-modal-close"));
    expect(screen.queryByTestId("settings-modal")).not.toBeInTheDocument();

    const pill = screen.getByTestId("topbar-release-available-pill");
    expect(pill).toHaveTextContent("v2026.12.20");
    fireEvent.click(pill);
    expect(
      await screen.findByTestId("settings-panel-updates"),
    ).toBeInTheDocument();
  });
});
