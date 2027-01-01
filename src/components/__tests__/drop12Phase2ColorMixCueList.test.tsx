import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { LiveControlView } from "../LiveControlView";
import { StudioWorkspace } from "../StudioWorkspace";
import { useTaktStore } from "../../store/useTaktStore";

describe("Drop 12 Phase 2: Live Color Mix, Manual Cue List (GO), and 1-Click KEY/MIDI", () => {
  beforeEach(() => {
    useTaktStore.setState((prev) => ({
      activeTab: "live",
      fohShowLock: false,
      mappingOverlayMode: "off",
      selectedMappingTarget: null,
      keyBindings: {},
      liveMainColor: "#FF5500",
      liveAccentColor: "#00CCFF",
      colorMixOverrides: [],
      cueList: {
        loaded_scene_id: null,
        current_step_index: null,
        active_steps: [],
        next_trigger_order: 0n,
      },
      showState: {
        ...prev.showState,
        groups: [
          {
            id: "grp_front",
            name: "Front Wash",
            order: "linear",
            targets: ["fx_1"],
          },
        ],
        fx_library: [
          {
            id: "blk_s1",
            name: "Look 1",
            target_group: "all",
            duration_beats: 4,
            duration_sec: null,
            loop_block: true,
            elements: [],
          },
          {
            id: "blk_s2",
            name: "Look 2",
            target_group: "all",
            duration_beats: 4,
            duration_sec: null,
            loop_block: true,
            elements: [],
          },
          {
            id: "blk_cuelist",
            name: "Main Show Cues",
            target_group: "all",
            duration_beats: 8,
            duration_sec: null,
            loop_block: true,
            elements: [
              {
                kind: "scene_sequence",
                playback_mode: "manual_go",
                clear_color_mix_on_go: true,
                steps: [
                  {
                    scene_id: "sc_look_1",
                    duration_value: 4,
                    duration_unit: "beats",
                    fade_sec: 1.0,
                    note: "Intro Walk-in",
                  },
                  {
                    scene_id: "sc_look_2",
                    duration_value: 4,
                    duration_unit: "beats",
                    fade_sec: 0.5,
                    note: "Chorus Punch",
                  },
                ],
              },
            ],
          },
        ],
        scenes: [
          {
            id: "sc_look_1",
            name: "Look 1",
            bank: "Looks",
            target_group: "all",
            priority: 5,
            fade_in_sec: 0,
            fade_out_sec: 0,
            duration_value: 4,
            duration_unit: "beats",
            block_refs: ["blk_s1"],
            timeline_ref: null,
            flash_mode: false,
          },
          {
            id: "sc_look_2",
            name: "Look 2",
            bank: "Looks",
            target_group: "all",
            priority: 5,
            fade_in_sec: 0,
            fade_out_sec: 0,
            duration_value: 4,
            duration_unit: "beats",
            block_refs: ["blk_s2"],
            timeline_ref: null,
            flash_mode: false,
          },
          {
            id: "sc_cuelist",
            name: "Main Show Cues",
            bank: "Cues",
            target_group: "all",
            priority: 5,
            fade_in_sec: 0,
            fade_out_sec: 0,
            duration_value: 8,
            duration_unit: "beats",
            block_refs: ["blk_cuelist"],
            timeline_ref: null,
            flash_mode: false,
          },
        ],
      },
    }));
  });

  it("replaces legacy Quick-Color bar with Color Mix (MAIN/ACCENT, editable lists, LTP Group x Color matrix)", async () => {
    render(<LiveControlView />);
    expect(screen.queryByTestId("live-quick-color-bar")).toBeNull();

    // Switch to Color Mix tab
    fireEvent.click(screen.getByTestId("live-view-tab-color_mix"));
    expect(screen.getByTestId("live-color-mix-panel")).toBeInTheDocument();

    // Set MAIN and ACCENT color variables
    fireEvent.click(screen.getByTestId("colormix-main-FF0000"));
    fireEvent.click(screen.getByTestId("colormix-accent-00FF00"));
    await waitFor(() => {
      expect(useTaktStore.getState().liveMainColor).toBe("#FF0000");
      expect(useTaktStore.getState().liveAccentColor).toBe("#00FF00");
    });

    // Trigger LTP matrix overrides: ALL -> Blue, Front Wash -> Warm White
    fireEvent.click(screen.getByTestId("colormix-cell-all-0044FF"));
    fireEvent.click(screen.getByTestId("colormix-cell-grp_front-FFE4B5"));
    await waitFor(() => {
      expect(useTaktStore.getState().colorMixOverrides.length).toBe(2);
    });

    // Release Front Wash row via right-click menu
    fireEvent.contextMenu(screen.getByTestId("colormix-row-grp_front"));
    fireEvent.click(screen.getByTestId("colormix-release-grp_front"));
    await waitFor(() => {
      expect(useTaktStore.getState().colorMixOverrides.length).toBe(1);
      expect(useTaktStore.getState().colorMixOverrides[0].target_group).toBe("all");
    });

    // Create a custom Color List via right-click menu -> modal
    fireEvent.contextMenu(screen.getByTestId("color-mix-list-select"));
    fireEvent.click(screen.getByTestId("color-mix-new-list-btn"));
    expect(screen.getByTestId("live-color-list-modal")).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("color-list-name-input"), {
      target: { value: "Festival Palette" },
    });
    fireEvent.click(screen.getByTestId("color-list-save-btn"));
    await waitFor(() => {
      expect(
        useTaktStore
          .getState()
          .showState.color_lists?.some((l) => l.name === "Festival Palette"),
      ).toBe(true);
    });
  });

  it("operates Manual Cue List (GO, BACK, direct row jump, Space=GO capture, clear Color Mix on GO)", async () => {
    render(<LiveControlView />);
    // Seed an active Color Mix override first
    await useTaktStore.getState().setColorMixOverride("all", "#FF0000");
    expect(useTaktStore.getState().colorMixOverrides.length).toBe(1);

    // Switch to Cue List tab — auto-loads the manual_go cue list
    fireEvent.click(screen.getByTestId("live-view-tab-cue_list"));
    expect(screen.getByTestId("live-cue-list-panel")).toBeInTheDocument();
    await waitFor(() => {
      expect(useTaktStore.getState().cueList.loaded_scene_id).toBe("sc_cuelist");
    });

    // Trigger GO via Space key (capture-phase listener) -> Cue 1 + clears Color Mix overrides
    fireEvent.keyDown(window, { key: " ", code: "Space" });
    await waitFor(() => {
      expect(useTaktStore.getState().cueList.current_step_index).toBe(0);
      expect(useTaktStore.getState().colorMixOverrides.length).toBe(0);
    });
    expect(screen.getByTestId("cue-list-counter")).toHaveTextContent("Cue 1 / 2");

    // Click GO button -> Cue 2
    fireEvent.click(screen.getByTestId("cue-list-go-btn"));
    await waitFor(() => {
      expect(useTaktStore.getState().cueList.current_step_index).toBe(1);
    });

    // Click BACK -> Cue 1
    fireEvent.click(screen.getByTestId("cue-list-back-btn"));
    await waitFor(() => {
      expect(useTaktStore.getState().cueList.current_step_index).toBe(0);
    });

    // Direct row jump -> Cue 2, then STOP
    fireEvent.click(screen.getByTestId("cue-list-row-1"));
    await waitFor(() => {
      expect(useTaktStore.getState().cueList.current_step_index).toBe(1);
    });
    fireEvent.click(screen.getByTestId("cue-list-stop-btn"));
    await waitFor(() => {
      expect(useTaktStore.getState().cueList.current_step_index).toBeNull();
    });
  });

  it("supports 1-click KEY & MIDI Quick-Mapping in Studio and Delete/Backspace unbinding in Live", async () => {
    const { unmount } = render(<StudioWorkspace />);
    fireEvent.click(screen.getByTestId("studio-key-map-btn"));
    expect(useTaktStore.getState().mappingOverlayMode).toBe("key");
    fireEvent.click(screen.getByTestId("studio-midi-map-btn"));
    expect(useTaktStore.getState().mappingOverlayMode).toBe("midi");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(useTaktStore.getState().mappingOverlayMode).toBe("off");
    unmount();

    // Test binding & Delete-clearing a key on Cue GO in Live
    render(<LiveControlView />);
    fireEvent.click(screen.getByTestId("live-view-tab-cue_list"));
    fireEvent.click(screen.getByTestId("live-toggle-key-learn-btn"));
    fireEvent.click(screen.getByTestId("cue-list-go-btn"));
    fireEvent.keyDown(window, { key: "g" });
    expect(useTaktStore.getState().keyBindings["cue:go"]).toBe("G");

    // Re-select and press Delete to unbind
    fireEvent.click(screen.getByTestId("cue-list-go-btn"));
    fireEvent.keyDown(window, { key: "Delete" });
    expect(useTaktStore.getState().keyBindings["cue:go"]).toBeUndefined();

    // Exit KEY mapping and verify live keyboard dispatch for Cue GO/BACK, Blackout, Auto-Pilot, and Color Mix targets
    fireEvent.keyDown(window, { key: "Escape" });
    useTaktStore.setState({
      keyBindings: {
        "cue:go": "N",
        "cue:back": "B",
        "sys:blackout": "K",
        "sys:autopilot": "A",
        "colormix:main:#FF0000": "M",
        "colormix:accent:#00FF00": "C",
        "colormix:matrix:all:#0044FF": "X",
      },
    });
    await useTaktStore.getState().cueListLoad("sc_cuelist");
    fireEvent.keyDown(window, { key: "n" });
    fireEvent.keyDown(window, { key: "b" });
    fireEvent.keyDown(window, { key: "k" });
    fireEvent.keyDown(window, { key: "a" });
    fireEvent.keyDown(window, { key: "m" });
    fireEvent.keyDown(window, { key: "c" });
    fireEvent.keyDown(window, { key: "x" });
    await waitFor(() => {
      expect(useTaktStore.getState().liveMainColor).toBe("#FF0000");
      expect(useTaktStore.getState().liveAccentColor).toBe("#00FF00");
      expect(useTaktStore.getState().blackout).toBe(true);
      expect(useTaktStore.getState().colorMixOverrides.length).toBeGreaterThan(0);
    });
  });
});
