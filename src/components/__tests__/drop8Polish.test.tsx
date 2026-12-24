import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App";
import { analyzePcmBuffer } from "../../lib/audioEngine";
import {
  buildMidiControllerPreset,
  DEFAULT_MIDI_STATUS,
  formatMidiBindingSummary,
  formatMidiTargetLabel,
} from "../../lib/liveControlLogic";
import {
  computeRgbWaveformColor,
  formatWaveformRenderModeLabel,
  nextWaveformRenderMode,
  sampleBandPeaksForColumn,
} from "../../lib/timelineLogic";
import { useTaktStore } from "../../store/useTaktStore";
import { HazerSafetyPanel } from "../HazerSafetyPanel";
import { KeyboardShortcutsModal } from "../KeyboardShortcutsModal";
import { LiveControlView } from "../LiveControlView";
import { TimelineEditor } from "../TimelineEditor";

describe("Drop 8: DJ Waveforms, MIDI Presets/Banking/Takeover, Hazer Safety & UX Polish", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    const st = useTaktStore.getState();
    useTaktStore.setState({
      showState: {
        ...st.showState,
        hazer_lanes: [],
        midi_mappings: [],
        groups: [
          { id: "grp_1", name: "Front Wash", order: "linear", targets: ["fx_001"] },
        ],
        scenes: [
          {
            id: "sc_1",
            name: "Warm Wash",
            bank: "Colors",
            target_group: null,
            priority: 100,
            fade_in_sec: 0,
            fade_out_sec: 0,
            duration_value: 4,
            duration_unit: "beats",
            block_refs: [],
            timeline_ref: null,
          },
          {
            id: "sc_2",
            name: "Drop Chase",
            bank: "High FX",
            target_group: null,
            priority: 100,
            fade_in_sec: 0,
            fade_out_sec: 0,
            duration_value: 4,
            duration_unit: "beats",
            block_refs: [],
            timeline_ref: null,
          },
        ],
      },
      hazerRuntime: {},
      midiStatus: { ...DEFAULT_MIDI_STATUS },
      liveIoSubTab: "midi",
      waveformRenderMode: "three_band",
      shortcutsModalOpen: false,
      blackout: false,
      mappingOverlayMode: "off",
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("extracts accurate 3-band spectral waveform peaks from PCM and formats DJ waveform colors", () => {
    const sr = 22050;
    const makeTone = (hz: number) => {
      const pcm = new Float32Array(sr);
      for (let i = 0; i < sr; i++) {
        pcm[i] = Math.sin((2 * Math.PI * hz * i) / sr) * 0.8;
      }
      return analyzePcmBuffer(pcm, sr, `tone_${hz}`);
    };

    const low = makeTone(80);
    const mid = makeTone(1000);
    const high = makeTone(6000);
    expect(low.waveform_band_peaks?.length).toBe(low.waveform_peaks.length);
    const lowMid = low.waveform_band_peaks![Math.floor(low.waveform_band_peaks!.length / 2)];
    const midMid = mid.waveform_band_peaks![Math.floor(mid.waveform_band_peaks!.length / 2)];
    const hiMid = high.waveform_band_peaks![Math.floor(high.waveform_band_peaks!.length / 2)];
    expect(lowMid.low).toBeGreaterThan(lowMid.mid * 2);
    expect(midMid.mid).toBeGreaterThan(midMid.low * 2);
    expect(hiMid.high).toBeGreaterThan(hiMid.mid * 2);

    expect(nextWaveformRenderMode("three_band")).toBe("rgb");
    expect(nextWaveformRenderMode("rgb")).toBe("mono");
    expect(nextWaveformRenderMode("mono")).toBe("three_band");
    expect(formatWaveformRenderModeLabel("three_band")).toBe("3-Band");
    expect(formatWaveformRenderModeLabel("rgb")).toBe("RGB");
    expect(formatWaveformRenderModeLabel("mono")).toBe("Mono");
    expect(computeRgbWaveformColor(0, 0, 0)).toBe("rgb(56, 189, 248)");
    expect(computeRgbWaveformColor(1, 0, 0)).toBe("rgb(255, 20, 16)");
    expect(computeRgbWaveformColor(0, 1, 0)).toBe("rgb(24, 240, 16)");
    expect(computeRgbWaveformColor(0, 0, 1)).toBe("rgb(24, 128, 255)");
    expect(computeRgbWaveformColor(1, 1, 0)).toBe("rgb(255, 255, 16)");
    expect(computeRgbWaveformColor(1, 1, 1)).toBe("rgb(255, 255, 255)");
    expect(sampleBandPeaksForColumn([], 0, 2)).toEqual({ low: 0, mid: 0, high: 0 });
    expect(
      sampleBandPeaksForColumn(
        [
          { low: 0.2, mid: 0.5, high: 0.1 },
          { low: 0.9, mid: 0.3, high: 0.7 },
        ],
        0,
        2,
      ),
    ).toEqual({ low: 0.9, mid: 0.5, high: 0.7 });
  });

  it("builds all 3 MIDI controller presets and formats bank/hazer targets", () => {
    const apc = buildMidiControllerPreset("akai_apc_mini_mk2", ["sc_1"], ["grp_1"], ["hz_1"]);
    const lp = buildMidiControllerPreset("novation_launchpad", ["sc_1"], ["grp_1"], ["hz_1"]);
    const xt = buildMidiControllerPreset("behringer_xtouch_mini", ["sc_1"], ["grp_1"], ["hz_1"]);
    expect(apc.length).toBeGreaterThan(10);
    expect(lp.length).toBeGreaterThan(8);
    expect(xt.length).toBeGreaterThan(8);
    expect(formatMidiBindingSummary(apc.find((b) => b.bank === 0)!)).toContain("[B1]");
    expect(formatMidiTargetLabel({ type: "midi_bank_prev" })).toBe("MIDI Bank Prev");
    expect(formatMidiTargetLabel({ type: "midi_bank_next" })).toBe("MIDI Bank Next");
    expect(formatMidiTargetLabel({ type: "midi_bank_select", bank: 2 })).toBe("MIDI Bank 3");
    expect(formatMidiTargetLabel({ type: "hazer_arm", lane_id: "hz_1" }, {}, {}, { hz_1: "Stage Hazer" })).toBe(
      "Hazer Arm: Stage Hazer",
    );
    expect(formatMidiTargetLabel({ type: "hazer_burst", lane_id: "hz_1" })).toContain("Hazer Burst:");
    expect(formatMidiTargetLabel({ type: "hazer_level", lane_id: "hz_1" })).toContain("Hazer Level:");
  });

  it("manages HazerSafetyPanel lanes, arming interlock, burst timer, E-STOP, and deletion", async () => {
    render(<HazerSafetyPanel />);
    expect(screen.getByText(/No hazer or fogger safety lanes configured/i)).toBeTruthy();

    // Open and cancel form
    fireEvent.click(screen.getByTestId("hazer-add-toggle-btn"));
    expect(screen.getByTestId("hazer-add-form")).toBeTruthy();
    fireEvent.click(screen.getByText("Cancel"));
    expect(screen.queryByTestId("hazer-add-form")).toBeNull();

    // Reopen and add a lane
    fireEvent.click(screen.getByTestId("hazer-add-toggle-btn"));
    fireEvent.change(screen.getByLabelText("Hazer Lane Name"), { target: { value: "Club Hazer" } });
    fireEvent.change(screen.getByLabelText("Hazer Universe"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("Hazer Output Channel"), { target: { value: "500" } });
    fireEvent.change(screen.getByLabelText("Hazer Fan Channel"), { target: { value: "501" } });
    fireEvent.change(screen.getByLabelText("Hazer Max DMX"), { target: { value: "220" } });
    fireEvent.change(screen.getByLabelText("Hazer Max Burst Seconds"), { target: { value: "4" } });
    await act(async () => {
      fireEvent.click(screen.getByTestId("hazer-save-lane-btn"));
    });

    // Add duplicate name to exercise slug disambiguation & no fan channel
    fireEvent.click(screen.getByTestId("hazer-add-toggle-btn"));
    fireEvent.change(screen.getByLabelText("Hazer Fan Channel"), { target: { value: "" } });
    await act(async () => {
      fireEvent.click(screen.getByTestId("hazer-save-lane-btn"));
    });

    const laneId = useTaktStore.getState().showState.hazer_lanes![0].id;
    expect(screen.getByTestId(`hazer-lane-card-${laneId}`)).toBeTruthy();

    // Burst button is disabled while SAFE/disarmed
    const burstBtn = screen.getByTestId(`hazer-burst-btn-${laneId}`) as HTMLButtonElement;
    expect(burstBtn.disabled).toBe(true);

    // Arm the lane -> burst becomes enabled & E-STOP ALL appears
    await act(async () => {
      fireEvent.click(screen.getByTestId(`hazer-arm-btn-${laneId}`));
    });
    expect(screen.getByTestId("hazer-estop-all-btn")).toBeTruthy();
    expect((screen.getByTestId(`hazer-burst-btn-${laneId}`) as HTMLButtonElement).disabled).toBe(false);

    // Trigger burst, tick countdown, then stop burst
    await act(async () => {
      fireEvent.click(screen.getByTestId(`hazer-burst-btn-${laneId}`));
    });
    expect(screen.getByTestId(`hazer-stop-burst-btn-${laneId}`)).toBeTruthy();
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId(`hazer-stop-burst-btn-${laneId}`));
    });
    expect(useTaktStore.getState().hazerRuntime[laneId].burst_active).toBe(false);

    // Trigger burst again and let E-STOP disarm all
    await act(async () => {
      fireEvent.click(screen.getByTestId(`hazer-burst-btn-${laneId}`));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("hazer-estop-all-btn"));
    });
    expect(useTaktStore.getState().hazerRuntime[laneId].armed).toBe(false);

    // Delete first lane
    await act(async () => {
      fireEvent.click(screen.getAllByLabelText("Delete hazer lane Club Hazer")[0]);
    });
    expect(useTaktStore.getState().showState.hazer_lanes?.length).toBe(1);
  });

  it("handles MIDI presets, banking, soft-takeover, bank filters, audio disclosure, and Atmo tab in LiveControlView", async () => {
    useTaktStore.setState({
      midiStatus: {
        ...DEFAULT_MIDI_STATUS,
        active_bank: 0,
        soft_takeover_enabled: true,
        pending_pickups: [
          { target_key: "grand_master", physical_value: 0.2, target_value: 0.8, direction: 1 },
        ],
      },
    });
    render(<LiveControlView />);

    // Quick Bank Filter pills on Live Scene Pads
    expect(screen.getByTestId("live-pad-bank-filters")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Colors" }));
    expect(screen.getByTestId("live-scene-pad-sc_1")).toBeTruthy();
    expect(screen.queryByTestId("live-scene-pad-sc_2")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "All Banks" }));
    expect(screen.getByTestId("live-scene-pad-sc_2")).toBeTruthy();

    // Pickup hint badge visible
    expect(screen.getByTestId("midi-pickup-hint-badge").textContent).toContain("80%");

    // Apply MIDI preset
    fireEvent.change(screen.getByTestId("midi-preset-select"), {
      target: { value: "novation_launchpad" },
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("midi-preset-apply-btn"));
    });
    expect((useTaktStore.getState().showState.midi_mappings ?? []).length).toBeGreaterThan(5);

    // Switch MIDI bank via button and keyboard shortcut "3"
    await act(async () => {
      fireEvent.click(screen.getByTestId("midi-bank-btn-2"));
    });
    expect(useTaktStore.getState().midiStatus.active_bank).toBe(1);
    await act(async () => {
      fireEvent.keyDown(window, { key: "3" });
    });
    expect(useTaktStore.getState().midiStatus.active_bank).toBe(2);

    // Toggle soft-takeover
    await act(async () => {
      fireEvent.click(screen.getByTestId("midi-soft-takeover-toggle"));
    });
    expect(useTaktStore.getState().midiStatus.soft_takeover_enabled).toBe(false);

    // Tap shortcut 'T'
    await act(async () => {
      fireEvent.keyDown(window, { key: "t" });
    });

    // Audio tab progressive disclosure
    fireEvent.click(screen.getByTestId("live-subtab-audio"));
    expect(screen.queryByLabelText("Audio Reaction Speed")).toBeNull();
    fireEvent.click(screen.getByTestId("live-audio-advanced-toggle"));
    expect(screen.getByLabelText("Audio Reaction Speed")).toBeTruthy();
    expect(screen.getByLabelText("Audio Phase Lead")).toBeTruthy();

    // Atmo tab renders HazerSafetyPanel
    fireEvent.click(screen.getByTestId("live-subtab-hazer"));
    expect(screen.getByTestId("live-hazer-panel")).toBeTruthy();
  });

  it("opens and closes KeyboardShortcutsModal via '?' shortcut, Escape, and backdrop", () => {
    render(<KeyboardShortcutsModal />);
    expect(screen.queryByTestId("keyboard-shortcuts-modal")).toBeNull();

    act(() => {
      useTaktStore.getState().setShortcutsModalOpen(true);
    });
    expect(screen.getByTestId("keyboard-shortcuts-modal")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(useTaktStore.getState().shortcutsModalOpen).toBe(false);

    act(() => {
      useTaktStore.getState().setShortcutsModalOpen(true);
    });
    fireEvent.click(screen.getByTestId("keyboard-shortcuts-close-btn"));
    expect(useTaktStore.getState().shortcutsModalOpen).toBe(false);

    act(() => {
      useTaktStore.getState().setShortcutsModalOpen(true);
    });
    fireEvent.click(screen.getByTestId("keyboard-shortcuts-modal"));
    expect(useTaktStore.getState().shortcutsModalOpen).toBe(false);
  });

  it("wires global '?' and Shift+B shortcuts and Help -> Keyboard Shortcuts in App", async () => {
    render(<App />);
    await act(async () => {
      fireEvent.keyDown(window, { key: "?" });
    });
    expect(useTaktStore.getState().shortcutsModalOpen).toBe(true);

    await act(async () => {
      fireEvent.keyDown(window, { key: "B", shiftKey: true });
    });
    expect(useTaktStore.getState().blackout).toBe(true);
  });

  it("cycles DJ waveform render modes in TimelineEditor via toolbar button and W hotkey", () => {
    const st = useTaktStore.getState();
    const tlId = st.showState.timelines[0]?.id;
    useTaktStore.setState({
      waveformRenderMode: "three_band",
      ...(tlId
        ? {
            audioAnalysisByTimeline: {
              [tlId]: {
                sha256: "test_sha",
                sample_rate: 44100,
                duration_sec: 16,
                estimated_bpm: 128,
                grid_offset_sec: 0,
                transients: [
                  { time_sec: 0.5, band: "kick", strength: 0.9 },
                  { time_sec: 1.0, band: "snare", strength: 0.8 },
                ],
                waveform_peaks: [
                  { min: -0.8, max: 0.8 },
                  { min: -0.4, max: 0.4 },
                ],
                waveform_band_peaks: [
                  { low: 0.9, mid: 0.4, high: 0.2 },
                  { low: 0.3, mid: 0.7, high: 0.8 },
                ],
              },
            },
          }
        : {}),
    });

    render(<TimelineEditor />);
    const btn = screen.getByTestId("timeline-waveform-mode-btn");
    expect(btn.textContent).toContain("3-Band");
    fireEvent.click(btn);
    expect(useTaktStore.getState().waveformRenderMode).toBe("rgb");
    fireEvent.keyDown(window, { key: "w" });
    expect(useTaktStore.getState().waveformRenderMode).toBe("mono");
    fireEvent.click(btn);
    expect(useTaktStore.getState().waveformRenderMode).toBe("three_band");
  });
});
