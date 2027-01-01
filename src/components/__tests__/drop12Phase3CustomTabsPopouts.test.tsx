import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { parseShowXmlLocally } from "../../store/simXmlRead";
import { serializeShowXmlLocally } from "../../store/simXmlWrite";
import { useTaktStore } from "../../store/useTaktStore";
import { DmxMonitor } from "../DmxMonitor";
import { LiveControlView } from "../LiveControlView";
import { PopoutShell } from "../live/PopoutShell";

describe("Drop 12 Phase 3: Custom Live Tabs & Detachable Pop-Out Windows", () => {
  beforeEach(() => {
    useTaktStore.setState((prev) => ({
      activeTab: "live",
      fohShowLock: false,
      activeScenes: [],
      openPopoutPanels: [],
      keyBindings: { sc_a: "A" },
      showState: {
        ...prev.showState,
        live_tabs: [],
        scenes: [
          {
            id: "sc_a",
            name: "Wash Red",
            bank: "Colors",
            target_group: "all",
            priority: 5,
            fade_in_sec: 0,
            fade_out_sec: 0,
            duration_value: 4,
            duration_unit: "beats",
            block_refs: [],
            timeline_ref: null,
            flash_mode: false,
          },
          {
            id: "sc_b",
            name: "Strobe Hit",
            bank: "FX",
            target_group: "all",
            priority: 8,
            fade_in_sec: 0,
            fade_out_sec: 0,
            duration_value: 4,
            duration_unit: "beats",
            block_refs: [],
            timeline_ref: null,
            flash_mode: false,
          },
        ],
      },
    }));
  });

  it("creates a Custom Live Tab, adds scenes & sections, customizes trigger/hotkey with strict per-tab isolation, and round-trips v1.7 XML", async () => {
    render(<LiveControlView />);

    // Create a new Custom Live Tab
    fireEvent.click(screen.getByTestId("live-new-custom-tab-btn"));
    await waitFor(() => {
      expect(useTaktStore.getState().showState.live_tabs).toHaveLength(1);
    });
    const tabId = useTaktStore.getState().showState.live_tabs![0].id;
    expect(screen.getByTestId(`custom-live-tab-${tabId}`)).toBeInTheDocument();

    // Open Add Scenes picker from empty state and add sc_b
    fireEvent.click(screen.getByTestId("custom-tab-empty-add-btn"));
    expect(screen.getByTestId("custom-tab-add-scenes-modal")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("custom-tab-pick-scene-sc_b"));
    fireEvent.click(screen.getByTestId("custom-tab-confirm-add-scenes-btn"));

    await waitFor(() => {
      expect(
        useTaktStore.getState().showState.live_tabs![0].items,
      ).toHaveLength(1);
    });
    const itemId = useTaktStore.getState().showState.live_tabs![0].items[0].id;

    // Add a named Section
    fireEvent.change(screen.getByTestId("custom-tab-section-input"), {
      target: { value: "Drops" },
    });
    fireEvent.click(screen.getByTestId("custom-tab-add-section-btn"));
    await waitFor(() => {
      expect(
        useTaktStore.getState().showState.live_tabs![0].sections,
      ).toHaveLength(1);
    });

    // Customize pad label, trigger_mode = flash, and tab-scoped hotkey = Q
    fireEvent.click(screen.getByTestId(`custom-tab-edit-item-${itemId}`));
    fireEvent.change(screen.getByTestId("custom-tab-item-label-input"), {
      target: { value: "Big Strobe" },
    });
    fireEvent.change(screen.getByTestId("custom-tab-item-trigger-select"), {
      target: { value: "flash" },
    });
    fireEvent.change(screen.getByTestId("custom-tab-item-hotkey-input"), {
      target: { value: "Q" },
    });
    fireEvent.click(screen.getByTestId("custom-tab-item-save-btn"));

    // Exit Edit Mode
    fireEvent.click(screen.getByTestId("custom-tab-edit-mode-btn"));

    // Strict per-tab hotkey isolation: global hotkey "A" for sc_a MUST NOT fire while Custom Tab is active
    fireEvent.keyDown(window, { key: "a" });
    expect(useTaktStore.getState().activeScenes).toHaveLength(0);

    // Tab-scoped hotkey "Q" triggers sc_b (flash momentary: keydown triggers, keyup releases)
    fireEvent.keyDown(window, { key: "q" });
    await waitFor(() => {
      expect(
        useTaktStore.getState().activeScenes.some((s) => s.scene_id === "sc_b"),
      ).toBe(true);
    });
    fireEvent.keyUp(window, { key: "q" });

    // Verify v1.7 XML round-trip
    const xml = serializeShowXmlLocally(useTaktStore.getState().showState);
    expect(xml).toContain('version="1.7"');
    expect(xml).toContain("<LiveTabs>");
    expect(xml).toContain('trigger_mode="flash"');
    expect(xml).toContain('hotkey="Q"');
    const parsed = parseShowXmlLocally(xml, {});
    expect(parsed.live_tabs).toHaveLength(1);
    expect(parsed.live_tabs?.[0].items[0].label).toBe("Big Strobe");
  });

  it("opens Pop-Out window state from Live & renders lean PopoutShell with Re-dock", async () => {
    const { unmount } = render(<LiveControlView />);
    fireEvent.click(screen.getByTestId("live-view-tab-color_mix"));
    fireEvent.click(screen.getByTestId("live-popout-active-tab-btn"));
    await waitFor(() => {
      expect(useTaktStore.getState().openPopoutPanels).toContain(
        "popout-color_mix",
      );
    });
    unmount();

    // Render PopoutShell directly for color_mix and test Re-dock
    render(<PopoutShell panel="color_mix" />);
    expect(screen.getByTestId("popout-shell-color_mix")).toBeInTheDocument();
    expect(screen.getByTestId("live-color-mix-panel")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("popout-redock-btn"));
    await waitFor(() => {
      expect(useTaktStore.getState().openPopoutPanels).not.toContain(
        "popout-color_mix",
      );
    });
  });

  it("supports Send to Tab pad context menu, 2D Stage Preview popout, and DMX Monitor popout", async () => {
    await useTaktStore.getState().upsertLiveTab({
      id: "tab_busk",
      name: "Busk Deck",
      color: null,
      sections: [],
      items: [],
    });
    const { unmount } = render(<LiveControlView />);
    // Right-click sc_a pad and Send to Tab
    fireEvent.contextMenu(screen.getByTestId("live-scene-pad-sc_a"));
    fireEvent.click(screen.getByTestId("live-pad-ctx-send-tab-tab_busk"));
    await waitFor(() => {
      expect(
        useTaktStore.getState().showState.live_tabs?.[0].items,
      ).toHaveLength(1);
    });
    // Switch to custom tab via tab pill and pop out 2D stage preview & custom tab
    fireEvent.click(screen.getByTestId("live-view-tab-custom-tab_busk"));
    fireEvent.click(screen.getByTestId("live-popout-active-tab-btn"));
    fireEvent.click(screen.getByTestId("live-popout-stage-preview-btn"));
    await waitFor(() => {
      expect(useTaktStore.getState().openPopoutPanels).toContain(
        "popout-stage_2d",
      );
      expect(useTaktStore.getState().openPopoutPanels).toContain(
        "popout-tab-tab_busk",
      );
    });
    // Delete custom tab -> falls back to Scenes tab cleanly
    fireEvent.click(screen.getByTestId("custom-tab-edit-mode-btn"));
    fireEvent.click(screen.getByTestId("custom-tab-delete-btn"));
    await waitFor(() => {
      expect(useTaktStore.getState().showState.live_tabs).toHaveLength(0);
    });
    unmount();

    // DMX Monitor popout button
    render(<DmxMonitor />);
    fireEvent.click(screen.getByTestId("monitor-popout-btn"));
    await waitFor(() => {
      expect(useTaktStore.getState().openPopoutPanels).toContain(
        "popout-monitor",
      );
    });
  });
});
