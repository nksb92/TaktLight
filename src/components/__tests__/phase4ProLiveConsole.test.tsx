import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "../../App";
import { LiveControlView } from "../LiveControlView";
import { useTaktStore } from "../../store/useTaktStore";

describe("Drop 9.5 Phase 4 — Pro Live Console, Auto-Pilot Player Dock, FOH Lock & FFT Spectrum", () => {
  beforeEach(async () => {
    window.localStorage.removeItem("taktlight.liveLayout.v1");
    window.localStorage.removeItem("taktlight.liveSpectrumMode");
    useTaktStore.getState().resetForTest();
    useTaktStore.setState({ activeTab: "live" });
    await useTaktStore.getState().loadFixtures();
    await useTaktStore.getState().loadShowSnapshot();
  });

  afterEach(() => {
    cleanup();
  });

  it("drives Auto-Pilot Player Dock (Play/Pause, Prev/Next Effect, Next Color, Queue Promote & Role Icons)", async () => {
    const store = useTaktStore.getState();
    await store.patchFixtures(
      "standard/rlcv3.json",
      "1 Segment (RGB + Dimmer)",
      "Wash",
      1,
      1,
      1,
    );
    await store.upsertColorPalette({
      id: "pal_ember",
      name: "Ember Glow",
      hex_start: "#FF5500",
      hex_end: "#2255AA",
      colors: ["#FF5500", "#2255AA"],
    });
    for (const id of ["sc_1", "sc_2", "sc_3"]) {
      await store.upsertScene({
        id,
        name: `Look ${id.toUpperCase()}`,
        bank: "Bank 1",
        target_group: "all",
        priority: 10,
        fade_in_sec: 0,
        fade_out_sec: 0,
        block_refs: [],
      });
    }
    await store.setBankAutoPilotRole("Bank 1", "medium");

    render(<LiveControlView />);

    // Start Auto-Pilot via Player Dock Play button
    const playBtn = screen.getByTestId("autopilot-player-play-btn");
    expect(playBtn).toHaveAttribute("aria-pressed", "false");
    await act(async () => {
      fireEvent.click(playBtn);
      await Promise.resolve();
    });
    expect(useTaktStore.getState().autopilotStatus.enabled).toBe(true);
    expect(playBtn).toHaveAttribute("aria-pressed", "true");

    // Set active tier medium with palette & phrase progress
    act(() => {
      useTaktStore.setState((s) => ({
        autopilotStatus: {
          ...s.autopilotStatus,
          effective_tier: "medium",
          current_scene_id: "sc_1",
          current_palette_id: "pal_ember",
          beats_until_next_effect: 8,
          phrase_duration_beats: 16,
          upcoming_scene_ids: ["sc_2", "sc_3"],
        },
      }));
    });

    expect(screen.getByTestId("autopilot-dock-now-playing")).toHaveTextContent("Look SC_1");
    expect(screen.getByTestId("autopilot-dock-palette-swatch")).toBeInTheDocument();
    expect(screen.getByTestId("autopilot-dock-tier-badge")).toHaveTextContent(/medium/i);

    // Next / Prev / Next Color / Promote Queue Item
    await act(async () => {
      fireEvent.click(screen.getByTestId("autopilot-next-scene-btn"));
      await Promise.resolve();
    });
    expect(useTaktStore.getState().autopilotStatus.current_scene_id).toBe("sc_2");

    await act(async () => {
      fireEvent.click(screen.getByTestId("autopilot-prev-scene-btn"));
      await Promise.resolve();
    });
    expect(useTaktStore.getState().autopilotStatus.current_scene_id).toBe("sc_1");

    await act(async () => {
      fireEvent.click(screen.getByTestId("autopilot-next-color-btn"));
      await Promise.resolve();
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId("autopilot-queue-item-sc_3"));
      await Promise.resolve();
    });
    expect(useTaktStore.getState().autopilotStatus.current_scene_id).toBe("sc_3");

    // Simulate soft manual pause + multi-role scenes -> Play button resumes
    act(() => {
      useTaktStore.setState((s) => ({
        autopilotStatus: {
          ...s.autopilotStatus,
          paused_by_manual: true,
          effective_tier: "high",
          active_role_scenes: { wash: "sc_1", pixel_bar: "sc_2" },
        },
      }));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("autopilot-player-play-btn"));
      await Promise.resolve();
    });
    expect(useTaktStore.getState().autopilotStatus.paused_by_manual).toBe(false);

    // Cycle remaining role icon branches (pixel_bar, blinder, strobe) + low tier badge
    act(() => {
      useTaktStore.setState((s) => ({
        autopilotStatus: {
          ...s.autopilotStatus,
          effective_tier: "low",
          active_role_scenes: { pixel_bar: "sc_2" },
        },
      }));
    });
    act(() => {
      useTaktStore.setState((s) => ({
        autopilotStatus: {
          ...s.autopilotStatus,
          active_role_scenes: { blinder: "sc_3" },
        },
      }));
    });
    act(() => {
      useTaktStore.setState((s) => ({
        autopilotStatus: {
          ...s.autopilotStatus,
          active_role_scenes: { strobe: "sc_1" },
        },
      }));
    });

    // Stop Auto-Pilot
    await act(async () => {
      fireEvent.click(screen.getByTestId("autopilot-player-play-btn"));
      await Promise.resolve();
    });
    expect(useTaktStore.getState().autopilotStatus.enabled).toBe(false);
  });

  it("collapses Right Sidebar (showing slim Tempo strip) and 2D Stage Preview, sizes pads S/M/L/XL, and renders pad badges", async () => {
    const store = useTaktStore.getState();
    await store.upsertScene({
      id: "sc_flash",
      name: "Strobe Hit",
      bank: "Bank 1",
      target_group: "all",
      priority: 10,
      fade_in_sec: 0,
      fade_out_sec: 0,
      block_refs: [],
    });
    useTaktStore.setState((s) => ({
      keyBindings: { ...s.keyBindings, sc_flash: "F" },
      flashSceneIds: { ...s.flashSceneIds, sc_flash: true },
      showState: {
        ...s.showState,
        midi_mappings: [
          {
            id: "mm_1",
            kind: "note",
            channel: 0,
            number: 36,
            target: { type: "scene_trigger", scene_id: "sc_flash" },
            feedback_enabled: true,
            feedback_on_value: 127,
            feedback_off_value: 0,
          },
        ],
      },
    }));

    render(<LiveControlView />);

    // Pad badges: Flash, Hotkey, MIDI
    expect(screen.getByTestId("live-pad-flash-badge-sc_flash")).toBeInTheDocument();
    expect(screen.getByTestId("live-pad-hotkey-badge-sc_flash")).toHaveTextContent("F");
    expect(screen.getByTestId("live-pad-midi-badge-sc_flash")).toBeInTheDocument();

    // Momentary Flash pad pointerDown / pointerUp
    const flashPad = screen.getByTestId("live-scene-pad-sc_flash");
    await act(async () => {
      fireEvent.pointerDown(flashPad);
      await Promise.resolve();
    });
    expect(useTaktStore.getState().activeScenes.some((a) => a.scene_id === "sc_flash" && a.release_t_sec === null)).toBe(true);
    await act(async () => {
      fireEvent.pointerUp(flashPad);
      await Promise.resolve();
    });

    // Pad sizes S / M / L / XL
    for (const sz of ["s", "l", "xl", "m"] as const) {
      fireEvent.click(screen.getByTestId(`live-pad-size-${sz}`));
      expect(screen.getByTestId(`live-pad-size-${sz}`)).toHaveAttribute("aria-pressed", "true");
    }

    // Collapse Right Sidebar -> slim persistent Tempo strip appears
    expect(screen.getByTestId("live-right-sidebar")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("live-toggle-right-sidebar-btn"));
    expect(screen.queryByTestId("live-right-sidebar")).not.toBeInTheDocument();
    expect(screen.getByTestId("live-collapsed-tempo-strip")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("live-collapsed-tap-btn"));
    // Expand back
    fireEvent.click(screen.getByTestId("live-toggle-right-sidebar-btn"));
    expect(screen.getByTestId("live-right-sidebar")).toBeInTheDocument();

    // Collapse & expand 2D Stage Preview + double-click splitters to reset sizes
    fireEvent.doubleClick(screen.getByTestId("live-stage-preview-splitter"));
    fireEvent.doubleClick(screen.getByTestId("live-right-sidebar-splitter"));
    const togglePreview = screen.getByTestId("live-toggle-stage-preview-btn");
    fireEvent.click(togglePreview);
    expect(togglePreview).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(togglePreview);
    expect(togglePreview).toHaveAttribute("aria-pressed", "false");
  });

  it("applies Live Fade-Time Override, 8-Swatch Quick-Color Bar, FFT Spectrum / Classic toggle, and FOH Show Lock", async () => {
    const store = useTaktStore.getState();
    await store.patchFixtures(
      "standard/rlcv3.json",
      "1 Segment (RGB + Dimmer)",
      "Par",
      1,
      1,
      1,
    );
    await store.upsertFxBlock({
      id: "blk_white",
      name: "White",
      target_group: "all",
      duration_beats: 4,
      duration_sec: null,
      loop_block: true,
      elements: [
        {
          kind: "static_trait",
          trait: "master_dimmer",
          op: "htp",
          palette_ref: null,
          value_start: 1,
          value_end: 1,
          order: null,
        },
        {
          kind: "static_trait",
          trait: "color",
          op: "ltp",
          palette_ref: null,
          hex_start: "#FFFFFF",
          hex_end: "#FFFFFF",
          value_start: 1,
          value_end: 1,
          order: null,
        },
      ],
    });
    await store.upsertScene({
      id: "sc_white",
      name: "White Wash",
      bank: "Bank 1",
      target_group: "all",
      priority: 10,
      fade_in_sec: 1.5,
      fade_out_sec: 1.5,
      block_refs: ["blk_white"],
    });

    useTaktStore.setState({
      liveIoSubTab: "audio",
      liveAudioMetrics: {
        ...useTaktStore.getState().liveAudioMetrics,
        bass_energy: 0.8,
        mid_energy: 0.5,
        high_energy: 0.3,
        energy_tier: "high",
        spectrum_bands: Array.from({ length: 24 }, (_, i) => (24 - i) / 24),
      },
    });

    render(<App />);

    // Live Fade-Time Override: Snap 0s overrides scene's 1.5s fade
    await act(async () => {
      fireEvent.click(screen.getByTestId("live-fade-override-0"));
      await Promise.resolve();
    });
    expect(useTaktStore.getState().liveFadeOverrideSec).toBe(0);
    await act(async () => {
      fireEvent.click(screen.getByTestId("live-scene-pad-sc_white"));
      await Promise.resolve();
    });
    const activeInst = useTaktStore.getState().activeScenes.find((a) => a.scene_id === "sc_white");
    expect(activeInst?.fade_in_sec).toBe(0);

    // 8-Swatch Quick-Color Bar keeps the "No Color" diagonal-slash swatch always visible (zero shift)
    const noColorSwatch = screen.getByTestId("live-quick-color-clear");
    expect(noColorSwatch).toHaveAttribute("aria-pressed", "true");

    // Selecting Red tints DMX output (#FF2222) and unselects the No Color swatch
    await act(async () => {
      fireEvent.click(screen.getByTestId("live-quick-color-red"));
      await Promise.resolve();
    });
    expect(useTaktStore.getState().quickColorOverrideHex).toBe("#FF2222");
    expect(noColorSwatch).toHaveAttribute("aria-pressed", "false");
    const u1Red = useTaktStore.getState().dmxByUniverse[1];
    expect(u1Red[0]).toBeGreaterThan(200);
    expect(u1Red[1]).toBeLessThan(40);

    await act(async () => {
      fireEvent.click(noColorSwatch);
      await Promise.resolve();
    });
    expect(useTaktStore.getState().quickColorOverrideHex).toBeNull();
    expect(noColorSwatch).toHaveAttribute("aria-pressed", "true");

    // Real-Time FFT Spectrum Display embedded in Auto-Pilot card + Classic Meter toggle
    expect(screen.getByTestId("live-spectrum-bars")).toBeInTheDocument();
    expect(screen.getByTestId("autopilot-player-dock")).toHaveTextContent(/high/i);
    fireEvent.click(screen.getByTestId("live-spectrum-mode-toggle"));
    expect(screen.getByTestId("live-classic-meters")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("live-spectrum-mode-toggle"));
    expect(screen.getByTestId("live-spectrum-bars")).toBeInTheDocument();

    // FOH Show Lock restricts navigation & Settings/File menu
    const lockBtn = screen.getByTestId("topbar-foh-lock-btn");
    fireEvent.click(lockBtn);
    expect(useTaktStore.getState().fohShowLock).toBe(true);
    expect(screen.getByTestId("topbar-settings-btn")).toBeDisabled();
    expect(screen.getByTestId("menu-file-btn")).toBeDisabled();
    expect(screen.getByRole("button", { name: /^Patch$/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^Studio$/i })).toBeDisabled();
    // Unlock restores navigation
    fireEvent.click(lockBtn);
    expect(useTaktStore.getState().fohShowLock).toBe(false);
    expect(screen.getByRole("button", { name: /^Patch$/i })).not.toBeDisabled();
  });
});
