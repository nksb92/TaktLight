import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { parseShowXmlLocally } from "../../store/simXmlRead";
import { serializeShowXmlLocally } from "../../store/simXmlWrite";
import { useTaktStore } from "../../store/useTaktStore";
import { DmxMonitor } from "../DmxMonitor";
import { LiveControlView } from "../LiveControlView";
import { PopoutShell } from "../live/PopoutShell";

describe("Drop 12 Phase 3: Unified 2D Live Grid Pages & Detachable Pop-Out Windows", () => {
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

  it("seeds Page 1 with existing scenes, creates an empty Page 2, adds existing scene & label in Edit mode with strict per-page hotkey isolation, and round-trips v1.7 XML", async () => {
    render(<LiveControlView />);

    // Standard Page 1 is seeded with existing scenes
    expect(screen.getByTestId("live-view-tab-custom-page_1")).toBeInTheDocument();
    expect(screen.getByTestId("live-scene-pad-sc_a")).toBeInTheDocument();
    expect(screen.getByTestId("live-scene-pad-sc_b")).toBeInTheDocument();

    // Create a new empty Live Page (persists Page 1 + creates empty Page 2 in Edit mode)
    fireEvent.click(screen.getByTestId("live-new-custom-tab-btn"));
    await waitFor(() => {
      expect(useTaktStore.getState().showState.live_tabs).toHaveLength(2);
    });
    const page2 = useTaktStore.getState().showState.live_tabs![1];
    expect(page2.items).toHaveLength(0);
    expect(page2.auto_append_scenes).toBe(false);
    expect(screen.getByTestId(`live-grid-page-${page2.id}`)).toBeInTheDocument();
    expect(screen.getByTestId("live-grid-edit-palette")).toBeInTheDocument();

    // Place an existing scene (sc_b) from Edit Palette — never creates a new Studio scene
    const sceneCountBefore = useTaktStore.getState().showState.scenes.length;
    fireEvent.click(screen.getByTestId("live-palette-scene-sc_b"));
    await waitFor(() => {
      expect(
        useTaktStore.getState().showState.live_tabs![1].items,
      ).toHaveLength(1);
    });
    expect(useTaktStore.getState().showState.scenes).toHaveLength(sceneCountBefore);

    // Customize selected Scene tile in inline Tile Inspector (label, flash trigger, hotkey Q)
    fireEvent.change(screen.getByTestId("live-inspector-scene-label"), {
      target: { value: "Big Strobe" },
    });
    fireEvent.change(screen.getByTestId("live-inspector-scene-trigger"), {
      target: { value: "flash" },
    });
    fireEvent.change(screen.getByTestId("live-inspector-scene-hotkey"), {
      target: { value: "Q" },
    });

    // Add a Label tile from Edit Palette
    fireEvent.click(screen.getByTestId("live-palette-add-label-btn"));
    await waitFor(() => {
      expect(
        useTaktStore.getState().showState.live_tabs![1].items,
      ).toHaveLength(2);
    });
    fireEvent.change(screen.getByTestId("live-inspector-label-text"), {
      target: { value: "Drops" },
    });

    // Exit Edit mode into Perform mode
    fireEvent.click(screen.getByTestId("live-grid-edit-toggle-btn"));
    expect(screen.queryByTestId("live-grid-edit-palette")).toBeNull();

    // Strict per-page hotkey isolation: Page 1's hotkey "A" MUST NOT fire on Page 2
    fireEvent.keyDown(window, { key: "a" });
    expect(useTaktStore.getState().activeScenes).toHaveLength(0);

    // Page 2 hotkey "Q" triggers sc_b (flash momentary: keydown triggers, keyup releases)
    fireEvent.keyDown(window, { key: "q" });
    await waitFor(() => {
      expect(
        useTaktStore.getState().activeScenes.some((s) => s.scene_id === "sc_b"),
      ).toBe(true);
    });
    fireEvent.keyUp(window, { key: "q" });

    // Verify v1.7 XML round-trip with 2D coordinates, labels, and auto_append_scenes
    const xml = serializeShowXmlLocally(useTaktStore.getState().showState);
    expect(xml).toContain('version="1.7"');
    expect(xml).toContain("<LiveTabs>");
    expect(xml).toContain('auto_append_scenes="true"');
    expect(xml).toContain('kind="label"');
    expect(xml).toContain('trigger_mode="flash"');
    expect(xml).toContain('hotkey="Q"');
    const parsed = parseShowXmlLocally(xml, {});
    expect(parsed.live_tabs).toHaveLength(2);
    expect(parsed.live_tabs?.[1].items[0].label).toBe("Big Strobe");
    expect(parsed.live_tabs?.[1].items[1].kind).toBe("label");
    expect(parsed.live_tabs?.[1].items[1].label).toBe("Drops");
  });

  it("opens Pop-Out window state from Live & renders lean PopoutShell with Re-dock", async () => {
    const { unmount } = render(<LiveControlView />);
    fireEvent.click(screen.getByTestId("live-view-tab-color_mix"));
    fireEvent.contextMenu(screen.getByTestId("live-view-tab-color_mix"));
    fireEvent.click(screen.getByTestId("live-popout-active-tab-btn"));
    await waitFor(() => {
      expect(useTaktStore.getState().openPopoutPanels).toContain(
        "popout-color_mix",
      );
    });
    unmount();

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

  it("supports Send to Page tile context menu, 2D Stage Preview popout, Page delete, and DMX Monitor popout", async () => {
    await useTaktStore.getState().upsertLiveTab({
      id: "page_1",
      name: "Page 1",
      color: null,
      auto_append_scenes: true,
      sections: [],
      items: [
        {
          id: "ti_a",
          kind: "scene",
          scene_id: "sc_a",
          label: null,
          color: null,
          trigger_mode: "inherit",
          hotkey: null,
          section_id: null,
          col: 0,
          row: 0,
          col_span: 2,
          row_span: 2,
        },
      ],
    });
    await useTaktStore.getState().upsertLiveTab({
      id: "tab_busk",
      name: "Busk Deck",
      color: null,
      auto_append_scenes: false,
      sections: [],
      items: [],
    });
    const { unmount } = render(<LiveControlView />);
    // Right-click sc_a tile and Send to Page -> Busk Deck
    fireEvent.contextMenu(screen.getByTestId("live-scene-pad-sc_a"));
    fireEvent.click(screen.getByTestId("live-pad-ctx-send-tab-tab_busk"));
    await waitFor(() => {
      expect(
        useTaktStore.getState().showState.live_tabs?.[1].items,
      ).toHaveLength(1);
    });

    // Switch to Busk Deck and pop out 2D stage preview & page
    fireEvent.click(screen.getByTestId("live-view-tab-custom-tab_busk"));
    fireEvent.contextMenu(screen.getByTestId("live-view-tab-custom-tab_busk"));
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

    // Right-click Busk Deck page pill -> Delete Page -> falls back to Page 1 cleanly
    fireEvent.contextMenu(screen.getByTestId("live-view-tab-custom-tab_busk"));
    fireEvent.click(screen.getByTestId("live-tab-ctx-delete"));
    await waitFor(() => {
      expect(useTaktStore.getState().showState.live_tabs).toHaveLength(1);
    });
    unmount();

    // PopoutShell renders Live Grid Page directly
    const { unmount: unmountPop } = render(<PopoutShell panel="tab:page_1" />);
    expect(screen.getByTestId("live-grid-page-page_1")).toBeInTheDocument();
    unmountPop();

    render(<DmxMonitor />);
    fireEvent.click(screen.getByTestId("monitor-popout-btn"));
    await waitFor(() => {
      expect(useTaktStore.getState().openPopoutPanels).toContain(
        "popout-monitor",
      );
    });
  });
});
