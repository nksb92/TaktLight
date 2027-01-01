import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { App } from "../../App";
import { useTaktStore } from "../../store/useTaktStore";

describe("Drop 2 Live Control UI", () => {
  beforeEach(() => {
    useTaktStore.setState({
      activeTab: "live",
      liveBpm: 128,
      tapSyncMode: "tempo_tap",
      speedMultiplier: 1,
      speedFrozen: false,
      flashStrobeActive: false,
      blackout: false,
      midiLearnTarget: null,
      liveIoSubTab: "midi",
    });
  });

  it("switches between Tempo Tap and Sync Tap without altering BPM in Sync Tap mode", async () => {
    render(<App />);

    const syncModeBtn = screen.getByTestId("live-mode-sync-tap");
    await act(async () => {
      fireEvent.click(syncModeBtn);
    });
    expect(useTaktStore.getState().tapSyncMode).toBe("sync_tap");
    expect(screen.getByTestId("live-tap-pad").textContent).toBe(
      "SYNC TAP (BEAT 1)",
    );

    const tapPad = screen.getByTestId("live-tap-pad");
    await act(async () => {
      fireEvent.click(tapPad);
    });
    expect(useTaktStore.getState().liveBpm).toBe(128);
  });

  it("applies Busking Speed Master multipliers and Freeze", async () => {
    render(<App />);

    await act(async () => {
      fireEvent.click(screen.getByTestId("live-speed-2x"));
    });
    expect(useTaktStore.getState().speedMultiplier).toBe(2);
    expect(useTaktStore.getState().speedFrozen).toBe(false);

    await act(async () => {
      fireEvent.click(screen.getByTestId("live-speed-freeze"));
    });
    expect(useTaktStore.getState().speedFrozen).toBe(true);

    await act(async () => {
      fireEvent.click(screen.getByTestId("live-speed-0.5x"));
    });
    expect(useTaktStore.getState().speedMultiplier).toBe(0.5);
    expect(useTaktStore.getState().speedFrozen).toBe(false);
  });

  it("supports MIDI Learn workflow, simulated CC binding, and binding deletion", async () => {
    render(<App />);

    const learnBtn = screen.getByTestId("midi-learn-toggle-btn");
    await act(async () => {
      fireEvent.click(learnBtn);
    });
    expect(screen.getByTestId("midi-learn-banner")).toBeInTheDocument();

    await act(async () => {
      await useTaktStore.getState().simulateMidiEvent({
        kind: "control_change",
        channel: 0,
        controller: 7,
        value: 100,
      });
    });
    const bindings = useTaktStore.getState().showState.midi_mappings ?? [];
    expect(bindings.length).toBeGreaterThanOrEqual(1);
    expect(useTaktStore.getState().midiLearnTarget).toBeNull();

    const deleteBtn = screen.getByLabelText(
      `Delete MIDI binding ${bindings[0].id}`,
    );
    await act(async () => {
      fireEvent.click(deleteBtn);
    });
    expect(
      (useTaktStore.getState().showState.midi_mappings ?? []).some(
        (b) => b.id === bindings[0].id,
      ),
    ).toBe(false);
  });

  it("switches Settings Audio/MIDI/Net and External Sync sub-tabs and toggles settings", async () => {
    render(<App />);

    // Open Settings -> Audio / MIDI / Net
    await act(async () => {
      fireEvent.click(screen.getByTestId("topbar-settings-btn"));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("settings-tab-io"));
    });
    expect(screen.getByTestId("settings-panel-io")).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId("settings-audio-enable-btn"));
      fireEvent.click(screen.getByTestId("settings-audio-beat-sync-toggle"));
      fireEvent.click(screen.getByTestId("settings-audio-kick-flash-toggle"));
    });
    const audioCfg = useTaktStore.getState().liveAudioConfig;
    expect(audioCfg.enabled).toBe(true);
    expect(audioCfg.beat_sync_enabled).toBe(true);
    expect(audioCfg.kick_flash_enabled).toBe(true);

    // Close Settings
    await act(async () => {
      fireEvent.click(screen.getByTestId("settings-modal-close"));
    });

    // External Sync sub-tab
    await act(async () => {
      fireEvent.click(screen.getByTestId("live-subtab-sync"));
    });
    expect(screen.getByTestId("live-sync-panel")).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId("sync-source-ableton_link"));
    });
    expect(useTaktStore.getState().externalSync.source).toBe("ableton_link");

    await act(async () => {
      fireEvent.click(screen.getByTestId("sync-source-art_time_code"));
    });
    expect(useTaktStore.getState().externalSync.source).toBe("art_time_code");
  });

  it("allows typing multi-digit BPM (e.g. 130) without clamping mid-entry to 20", async () => {
    render(<App />);
    const input = screen.getByTestId("live-bpm-input") as HTMLInputElement;

    await act(async () => {
      fireEvent.focus(input);
      fireEvent.change(input, { target: { value: "1" } });
    });
    expect(input.value).toBe("1");
    expect(useTaktStore.getState().liveBpm).toBe(128);

    await act(async () => {
      fireEvent.change(input, { target: { value: "13" } });
    });
    expect(input.value).toBe("13");
    expect(useTaktStore.getState().liveBpm).toBe(128);

    await act(async () => {
      fireEvent.change(input, { target: { value: "130" } });
      fireEvent.keyDown(input, { key: "Enter" });
    });
    expect(useTaktStore.getState().liveBpm).toBe(130);
    expect(input.value).toBe("130");
  });

  it("preserves selected Live I/O sub-tab (e.g. External Sync) when switching workspace tabs", async () => {
    render(<App />);

    await act(async () => {
      fireEvent.click(screen.getByTestId("live-subtab-sync"));
    });
    expect(screen.getByTestId("live-sync-panel")).toBeInTheDocument();

    // Switch away to Patch and back to Live
    await act(async () => {
      useTaktStore.getState().setActiveTab("patch");
    });
    await act(async () => {
      useTaktStore.getState().setActiveTab("live");
    });

    // External Sync sub-tab should still be active, not reset to MIDI
    expect(screen.getByTestId("live-sync-panel")).toBeInTheDocument();
  });

  it("renders LiveStagePreview2D, Live FFT spectrum, and updates reaction_speed in Settings", async () => {
    render(<App />);
    expect(screen.getByTestId("live-stage-preview-2d")).toBeInTheDocument();
    expect(screen.getByTestId("live-fft-section")).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId("topbar-settings-btn"));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("settings-tab-io"));
    });
    const reactionSlider = screen.getByRole("slider", {
      name: "Audio Reaction Speed",
    });
    await act(async () => {
      fireEvent.change(reactionSlider, { target: { value: "0.2" } });
    });
    expect(useTaktStore.getState().liveAudioConfig.reaction_speed).toBeCloseTo(
      0.2,
      2,
    );
  });

  it("exposes Clear Selection on 2D Grid canvas right-click menu in compact Studio mode", async () => {
    useTaktStore.setState({
      activeTab: "studio",
      selectedFixtureIds: ["fx_001"],
      selectedFixtureInstanceId: "fx_001",
    });
    render(<App />);

    fireEvent.contextMenu(screen.getByTestId("fixture-grid-canvas"));
    const clearBtn = screen.getByTestId("grid-toolbar-clear-selection-btn");
    expect(clearBtn).toBeVisible();
    expect(clearBtn).not.toBeDisabled();

    await act(async () => {
      fireEvent.click(clearBtn);
    });
    expect(useTaktStore.getState().selectedFixtureIds).toEqual([]);
    expect(useTaktStore.getState().selectedFixtureInstanceId).toBeNull();
  });

  it("coalesces continuous gizmo upsertFxBlock calls into a single undo step", async () => {
    const baseBlock = {
      id: "blk_gizmo_test",
      name: "Gizmo Shader",
      target_group: "all",
      duration_beats: 4,
      loop_block: true,
      elements: [],
    };
    await act(async () => {
      await useTaktStore.getState().upsertFxBlock(baseBlock);
    });
    const undoDepthBefore = useTaktStore.getState()._simUndo.length;

    await act(async () => {
      for (let i = 1; i <= 8; i++) {
        await useTaktStore
          .getState()
          .upsertFxBlock(
            { ...baseBlock, duration_beats: 4 + i },
            "gizmo:blk_gizmo_test:shader_scale:1",
          );
      }
    });

    // All 8 drag updates coalesce into exactly 1 undo step
    expect(useTaktStore.getState()._simUndo.length).toBe(undoDepthBefore + 1);
    await act(async () => {
      await useTaktStore.getState().undoShow();
    });
    const reverted = useTaktStore
      .getState()
      .showState.fx_library.find((b) => b.id === "blk_gizmo_test");
    expect(reverted?.duration_beats).toBe(4);
  });

  it("removes legacy Flash All and New Scene from Live and exposes Add Label & Add Live Fader via right-click menu", async () => {
    render(<App />);
    expect(screen.queryByTestId("live-flash-strobe-btn")).toBeNull();
    expect(screen.queryByTestId("live-add-fader-btn")).toBeNull();
    fireEvent.contextMenu(screen.getByTestId("live-scene-pads-scroll"));
    expect(screen.queryByTestId("live-ctx-add-scene")).toBeNull();
    expect(screen.getByTestId("live-ctx-add-label")).toBeInTheDocument();
    expect(screen.getByTestId("live-ctx-add-fader")).toBeInTheDocument();
  });

  it("Audio device selector in Settings distinguishes System Default Output [Loopback] from System Default Input", async () => {
    useTaktStore.setState((s) => ({
      liveAudioConfig: {
        ...s.liveAudioConfig,
        enabled: true,
        device_name: null,
        loopback: true,
      },
    }));
    render(<App />);
    await act(async () => {
      fireEvent.click(screen.getByTestId("topbar-settings-btn"));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("settings-tab-io"));
    });
    const select = screen.getByTestId(
      "settings-audio-device-select",
    ) as HTMLSelectElement;
    expect(select.value).toBe("loopback::");

    await act(async () => {
      fireEvent.change(select, { target: { value: "input::" } });
    });
    expect(useTaktStore.getState().liveAudioConfig.loopback).toBe(false);
    expect(useTaktStore.getState().liveAudioConfig.device_name).toBeNull();
    expect(select.value).toBe("input::");

    const phaseSlider = screen.getByRole("slider", {
      name: "Audio Phase Lead",
    });
    await act(async () => {
      fireEvent.change(phaseSlider, { target: { value: "35" } });
    });
    expect(useTaktStore.getState().liveAudioConfig.phase_offset_ms).toBe(35);
  });
});
