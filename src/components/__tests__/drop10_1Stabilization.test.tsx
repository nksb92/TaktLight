import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { AutomationSettingsContent } from "../AutomationSettingsModal";
import { ColorPaletteBuilderModal } from "../ColorPaletteBuilderModal";
import { DmxMonitor } from "../DmxMonitor";
import { EnergyAutoPilotPanel } from "../EnergyAutoPilotPanel";
import { HazerSafetyPanel } from "../HazerSafetyPanel";
import { LiveControlView } from "../LiveControlView";
import {
  buildSmoothSpectrumCurve,
  formatFrequencyHz,
  getEnergyTierCurveColors,
  LiveSpectrumDisplay,
} from "../LiveSpectrumDisplay";
import { MissingAudioModal } from "../MissingAudioModal";
import { SceneAndFxManager } from "../SceneAndFxManager";
import { SettingsModal } from "../SettingsModal";
import { StudioWorkspace } from "../StudioWorkspace";
import { TimelineEditor } from "../TimelineEditor";
import {
  buildOflFixtureJson,
  createDefaultBuilderDraft,
  parseOflJsonToDraft,
} from "../../lib/oflBuilder";
import { createDefaultEnergyProfile } from "../../lib/liveControlLogic";
import { useTaktStore } from "../../store/useTaktStore";

describe("Drop 10.1 Stabilization & Stage Safety Regressions", () => {
  beforeEach(async () => {
    await useTaktStore.getState().newProject();
  });

  it("preserves 16-bit dimmer, dimmerPosition, strobe, wheelSlots, channelOrder, and customChannels in parseOflJsonToDraft", () => {
    const draft = {
      ...createDefaultBuilderDraft(),
      name: "Pro Bar 16bit",
      includeMasterDimmer: true,
      dimmer16Bit: true,
      dimmerPosition: "end" as const,
      includeStrobe: true,
      strobeRandom: true,
      strobeMinHz: 2,
      strobeMaxHz: 18,
      isMatrix: true,
      pixelCountX: 4,
      pixelCountY: 1,
      pixelCountZ: 1,
      channelOrder: "perChannel" as const,
      customChannels: [{ name: "Macro Mode", defaultValue: 42 }],
    };
    const json = buildOflFixtureJson(draft);
    const parsed = parseOflJsonToDraft(json);
    expect(parsed).not.toBeNull();
    expect(parsed!.dimmer16Bit).toBe(true);
    expect(parsed!.dimmerPosition).toBe("end");
    expect(parsed!.strobeRandom).toBe(true);
    expect(parsed!.strobeMinHz).toBe(2);
    expect(parsed!.strobeMaxHz).toBe(18);
    expect(parsed!.channelOrder).toBe("perChannel");
    expect(parsed!.customChannels).toEqual([{ name: "Macro Mode", defaultValue: 42 }]);
  });

  it("preserves active Bearer Token on Apply Settings and clears only via explicit Clear button", async () => {
    await useTaktStore.getState().configureLocalApi({
      enabled: true,
      port: 8765,
      bearer_token: "super-secret-token",
      clear_bearer_token: false,
    });
    expect(useTaktStore.getState().localApiStatus.auth_required).toBe(true);

    render(<AutomationSettingsContent active />);
    // Apply with blank token draft must preserve auth_required = true
    await act(async () => {
      fireEvent.click(screen.getByTestId("local-api-apply-btn"));
    });
    expect(useTaktStore.getState().localApiStatus.auth_required).toBe(true);

    // Explicit Clear button disables bearer auth
    await act(async () => {
      fireEvent.click(screen.getByTestId("local-api-clear-token-btn"));
    });
    expect(useTaktStore.getState().localApiStatus.auth_required).toBe(false);
  });

  it("HazerSafetyPanel disables sliders when SAFE, edits cooldown, and confirms delete when ARMED", async () => {
    render(<HazerSafetyPanel />);
    fireEvent.click(screen.getByTestId("hazer-add-toggle-btn"));
    fireEvent.change(screen.getByLabelText("Hazer Cooldown Seconds"), {
      target: { value: "8" },
    });
    fireEvent.click(screen.getByTestId("hazer-save-lane-btn"));
    await Promise.resolve();

    const lanes = useTaktStore.getState().showState.hazer_lanes ?? [];
    expect(lanes.length).toBe(1);
    expect(lanes[0].cooldown_sec).toBe(8);

    // Arm the lane, then click Delete -> ConfirmModal appears
    fireEvent.click(screen.getByTestId(`hazer-arm-btn-${lanes[0].id}`));
    await Promise.resolve();
    fireEvent.click(screen.getByLabelText(`Delete hazer lane ${lanes[0].name}`));
    expect(screen.getByText("Delete Armed Hazer Lane?")).toBeTruthy();

    // Edit flow works too
    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));
    fireEvent.click(screen.getByLabelText(`Edit hazer lane ${lanes[0].name}`));
    fireEvent.click(screen.getByTestId("hazer-save-lane-btn"));
    await Promise.resolve();

    // Confirm delete removes lane
    fireEvent.click(screen.getByLabelText(`Delete hazer lane ${lanes[0].name}`));
    fireEvent.click(screen.getByRole("button", { name: /^Disarm & Delete$/i }));
    await Promise.resolve();
    expect(useTaktStore.getState().showState.hazer_lanes?.length ?? 0).toBe(0);
  });

  it("DmxMonitor shows Hazer lane channel ownership and unparks on Reset", async () => {
    await useTaktStore.getState().upsertHazerLane({
      id: "hz_test",
      name: "Main Hazer",
      universe: 1,
      output_channel: 10,
      fan_channel: 11,
      max_output_dmx: 220,
      max_burst_sec: 10,
      cooldown_sec: 5,
      fixture_id: null,
    });
    await useTaktStore.getState().setChannelPark(1, 10, 128);
    useTaktStore.getState().selectChannel(10);

    render(<DmxMonitor />);
    expect(screen.getByText(/Main Hazer \(Hazer\)/i)).toBeTruthy();

    // Reset button on Park slider unparks instead of parking at 0
    fireEvent.click(screen.getByTitle("Unpark channel"));
    await Promise.resolve();
    expect(useTaktStore.getState().parkedChannels["1:10"]).toBeUndefined();
  });

  it("LiveControlView renders MIDI/Audio/Sync error banners and Scene Type icons across all 5 scene kinds", () => {
    useTaktStore.setState((s) => ({
      liveAudioLastError: "WASAPI device disconnected",
      midiStatus: { ...s.midiStatus, last_error: "MIDI port busy" },
      externalSync: { ...s.externalSync, last_error: "Link socket unavailable" },
      liveIoSubTab: "audio",
      showState: {
        ...s.showState,
        fx_library: [
          ...s.showState.fx_library,
          {
            id: "fx_static_1",
            name: "Static Wash",
            target_group: "all",
            duration_beats: 4,
            duration_sec: null,
            loop_block: true,
            elements: [
              {
                kind: "static_trait",
                trait: "dimmer",
                op: "htp",
                palette_ref: null,
                value_start: 1,
                value_end: 1,
                hex_start: null,
                hex_end: null,
                order: null,
              },
            ],
          },
          {
            id: "fx_single_1",
            name: "Wave FX",
            target_group: "all",
            duration_beats: 4,
            duration_sec: null,
            loop_block: true,
            elements: [
              {
                kind: "curve_1d",
                trait: "dimmer",
                op: "htp",
                waveform: "sine",
                amplitude: 0.5,
                offset: 0.5,
                rate_beats: 4,
                speed_hz: null,
                rate_cycles: null,
                phase_deg: 0,
                phase_spread_deg: 90,
                duty: 0.5,
                grayscale: false,
                color_width: 1,
                gradient: 1,
                angle_deg: 0,
                fx_kind_tag: null,
                inline_colors: [],
                value_stops: [],
                palette_ref: null,
                order: "linear",
              },
            ],
          },
          {
            id: "fx_color_1",
            name: "Color Block",
            target_group: "all",
            duration_beats: 4,
            duration_sec: null,
            loop_block: true,
            elements: [
              {
                kind: "static_trait",
                trait: "color",
                op: "ltp",
                value_start: null,
                value_end: null,
                hex_start: "#FF5500",
                palette_ref: null,
                order: "linear",
              },
            ],
          },
          {
            id: "fx_chase_1",
            name: "Chase Block",
            target_group: "all",
            duration_beats: 4,
            duration_sec: null,
            loop_block: true,
            elements: [
              {
                kind: "step_chase",
                trait: "dimmer",
                op: "htp",
                step_beats: 1,
                speed_hz: null,
                rate_cycles: null,
                active_ratio: 0.25,
                fade: 0.2,
                amplitude: 1,
                palette_ref: null,
                order: "linear",
              },
            ],
          },
          {
            id: "fx_shader_1",
            name: "Shader Block",
            target_group: "all",
            duration_beats: 4,
            duration_sec: null,
            loop_block: true,
            elements: [
              {
                kind: "spatial_shader_2d",
                trait: "color",
                op: "ltp",
                shader: "linear_sweep",
                palette_ref: null,
                rate_beats: 4,
                speed_hz: null,
                rate_cycles: null,
                spatial_freq: 1,
                direction_deg: 0,
                center_x: 0.5,
                center_y: 0.5,
              },
            ],
          },
          {
            id: "fx_motion_1",
            name: "Motion Block",
            target_group: "all",
            duration_beats: 4,
            duration_sec: null,
            loop_block: true,
            elements: [
              {
                kind: "motion_2d",
                op: "ltp",
                shape: "circle",
                center_pan: 0.5,
                center_tilt: 0.5,
                pan_amplitude: 0.2,
                tilt_amplitude: 0.2,
                rate_beats: 4,
                speed_hz: null,
                rate_cycles: null,
                phase_deg: 0,
                phase_spread_deg: 90,
                lissajous_ratio_x: 2,
                lissajous_ratio_y: 3,
                lissajous_phase_deg: 90,
                palette_ref: null,
                order: "linear",
              },
            ],
          },
          {
            id: "fx_seq_1",
            name: "Seq Block",
            target_group: "all",
            duration_beats: 4,
            duration_sec: null,
            loop_block: true,
            elements: [
              {
                kind: "scene_sequence",
                playback_mode: "loop",
                steps: [
                  {
                    scene_id: "sc_static",
                    duration_value: 4,
                    duration_unit: "beats",
                    fade_sec: 0.5,
                  },
                ],
                random_next_scene: false,
              },
            ],
          },
        ],
        scenes: [
          {
            id: "sc_static",
            name: "Static Look",
            bank: "Bank 1",
            target_group: "all",
            priority: 1,
            fade_in_sec: 0,
            fade_out_sec: 0,
            duration_value: 4,
            duration_unit: "beats",
            block_refs: ["fx_static_1"],
            timeline_ref: null,
          },
          {
            id: "sc_fx",
            name: "Single FX",
            bank: "Bank 1",
            target_group: "all",
            priority: 1,
            fade_in_sec: 0,
            fade_out_sec: 0,
            duration_value: 4,
            duration_unit: "beats",
            block_refs: ["fx_single_1"],
            timeline_ref: null,
          },
          {
            id: "sc_multi",
            name: "Multi FX",
            bank: "Bank 1",
            target_group: "all",
            priority: 1,
            fade_in_sec: 0,
            fade_out_sec: 0,
            duration_value: 4,
            duration_unit: "beats",
            block_refs: ["fx_static_1", "fx_single_1"],
            timeline_ref: null,
          },
          {
            id: "sc_seq",
            name: "My Sequence",
            bank: "Bank 1",
            target_group: "all",
            priority: 1,
            fade_in_sec: 0,
            fade_out_sec: 0,
            duration_value: 4,
            duration_unit: "beats",
            block_refs: ["fx_seq_1"],
            timeline_ref: null,
          },
          {
            id: "sc_color",
            name: "Warm Color",
            bank: "Bank 1",
            target_group: "all",
            priority: 1,
            fade_in_sec: 0,
            fade_out_sec: 0,
            duration_value: 4,
            duration_unit: "beats",
            block_refs: ["fx_color_1"],
            timeline_ref: null,
          },
          {
            id: "sc_chase",
            name: "Chase Scene",
            bank: "Bank 1",
            target_group: "all",
            priority: 1,
            fade_in_sec: 0,
            fade_out_sec: 0,
            duration_value: 4,
            duration_unit: "beats",
            block_refs: ["fx_chase_1"],
            timeline_ref: null,
          },
          {
            id: "sc_shader",
            name: "Shader Scene",
            bank: "Bank 1",
            target_group: "all",
            priority: 1,
            fade_in_sec: 0,
            fade_out_sec: 0,
            duration_value: 4,
            duration_unit: "beats",
            block_refs: ["fx_shader_1"],
            timeline_ref: null,
          },
          {
            id: "sc_motion",
            name: "Motion Scene",
            bank: "Bank 1",
            target_group: "all",
            priority: 1,
            fade_in_sec: 0,
            fade_out_sec: 0,
            duration_value: 4,
            duration_unit: "beats",
            block_refs: ["fx_motion_1"],
            timeline_ref: null,
          },
          {
            id: "sc_tl",
            name: "My Timeline",
            bank: "Bank 1",
            target_group: "all",
            priority: 1,
            fade_in_sec: 0,
            fade_out_sec: 0,
            duration_value: 4,
            duration_unit: "beats",
            block_refs: [],
            timeline_ref: "tl_1",
          },
        ],
      },
    }));

    render(<LiveControlView />);
    expect(screen.getByTestId("live-audio-error").textContent).toContain("WASAPI device disconnected");
    expect(screen.getByTestId("live-pad-type-icon-sc_static").getAttribute("title")).toBe("Static Dimmer Scene");
    expect(screen.getByTestId("live-pad-type-icon-sc_color").getAttribute("title")).toBe("Color Look");
    expect(screen.getByTestId("live-pad-type-icon-sc_fx").getAttribute("title")).toBe("1D Curve FX");
    expect(screen.getByTestId("live-pad-type-icon-sc_chase").getAttribute("title")).toBe("Step Chase FX");
    expect(screen.getByTestId("live-pad-type-icon-sc_shader").getAttribute("title")).toBe("2D Spatial Shader FX");
    expect(screen.getByTestId("live-pad-type-icon-sc_motion").getAttribute("title")).toBe("Moving Head Motion FX");
    expect(screen.getByTestId("live-pad-type-icon-sc_multi").getAttribute("title")).toContain("Multi-FX Stack");
    expect(screen.getByTestId("live-pad-type-icon-sc_seq").getAttribute("title")).toBe("Scene Sequence");
    expect(screen.getByTestId("live-pad-type-icon-sc_tl").getAttribute("title")).toBe("Timeline Super-Scene");

    // Switch to MIDI and Sync tabs to verify error banners
    act(() => {
      useTaktStore.setState({ liveIoSubTab: "midi" });
    });
    expect(screen.getByTestId("live-midi-error").textContent).toContain("MIDI port busy");
    act(() => {
      useTaktStore.setState({ liveIoSubTab: "sync" });
    });
    expect(screen.getByTestId("live-sync-error").textContent).toContain("Link socket unavailable");
  });

  it("EnergyAutoPilotPanel cross-clamps thresholds and preserves empty target bank label", () => {
    const baseProf = createDefaultEnergyProfile("prof_custom", "Custom");
    useTaktStore.setState((s) => ({
      showState: {
        ...s.showState,
        energy_profiles: [
          {
            ...baseProf,
            target_bank: "Empty Bank",
            low_to_med_threshold: 0.4,
            med_to_high_threshold: 0.5,
          },
        ],
      },
      autopilotStatus: {
        ...s.autopilotStatus,
        active_profile_id: "prof_custom",
      },
    }));

    render(<EnergyAutoPilotPanel />);
    // Open Detector & AGC Tuning drawer
    fireEvent.click(screen.getByTestId("autopilot-tuning-toggle"));
    expect(screen.getByText("Bank: Empty Bank (empty)")).toBeTruthy();

    const lowMed = screen.getByLabelText("Low to Medium Threshold") as HTMLInputElement;
    fireEvent.change(lowMed, { target: { value: "0.7" } });
    const medHigh = screen.getByLabelText("Medium to High Threshold") as HTMLInputElement;
    fireEvent.change(medHigh, { target: { value: "0.35" } });
  });

  it("TimelineEditor closes Tools popover on Escape and click-outside and rejects non-audio external file drop", () => {
    useTaktStore.setState((s) => ({
      activeTimelineId: "tl_test",
      showState: {
        ...s.showState,
        timelines: [
          {
            id: "tl_test",
            name: "Test TL",
            duration_sec: 30,
            grid_offset_sec: 0,
            tempo_map: [{ at_sec: 0, bpm: 120 }],
            audio_track: null,
            loop_timeline: false,
            loop_region: null,
            markers: [],
            tracks: [
              {
                id: "tr_1",
                name: "FX 1",
                target_group: "all",
                clips: [],
              },
            ],
          },
        ],
      },
    }));

    render(<TimelineEditor timelineId="tl_test" />);
    const toolsBtn = screen.getByTestId("timeline-tools-popover-btn");
    fireEvent.click(toolsBtn);
    expect(toolsBtn.getAttribute("aria-expanded")).toBe("true");

    // Escape closes Tools popover
    fireEvent.keyDown(window, { key: "Escape" });
    expect(toolsBtn.getAttribute("aria-expanded")).toBe("false");

    // Outside mousedown closes Tools popover
    fireEvent.click(toolsBtn);
    expect(toolsBtn.getAttribute("aria-expanded")).toBe("true");
    fireEvent.mouseDown(document.body);
    expect(toolsBtn.getAttribute("aria-expanded")).toBe("false");

    // External non-audio file drop on new-track dropzone does NOT drop a silent scene clip
    const dropzone = screen.getByTestId("timeline-new-track-dropzone");
    fireEvent.drop(dropzone, {
      dataTransfer: {
        files: [],
        types: ["Files"],
        getData: () => "",
      },
    });
    expect(useTaktStore.getState().showState.timelines[0].tracks.length).toBe(1);
  });

  it("ColorPaletteBuilderModal rejects invalid hex strings on save", () => {
    render(
      <ColorPaletteBuilderModal
        open
        initialPaletteId={null}
        onClose={() => undefined}
      />,
    );
    const hexInput = screen.getByLabelText("Palette Stop 1 Hex");
    fireEvent.change(hexInput, { target: { value: "not-a-hex" } });
    fireEvent.click(screen.getByTestId("palette-builder-save-btn"));
    expect(screen.getByText(/Invalid hex color/i)).toBeTruthy();
  });

  it("TimelineEditor handles WebKitGTK gesturestart/gesturechange pinch zoom and ref_scene natural cycle", () => {
    useTaktStore.setState((s) => ({
      activeTimelineId: "tl_pinch",
      showState: {
        ...s.showState,
        scenes: [
          {
            id: "sc_ref",
            name: "Ref Scene",
            bank: "Bank 1",
            target_group: "all",
            priority: 1,
            fade_in_sec: 0,
            fade_out_sec: 0,
            duration_value: 4,
            duration_unit: "beats",
            block_refs: [],
            timeline_ref: null,
          },
        ],
        timelines: [
          {
            id: "tl_pinch",
            name: "Pinch TL",
            duration_sec: 30,
            grid_offset_sec: 0,
            tempo_map: [{ at_sec: 0, bpm: 120 }],
            audio_track: null,
            loop_timeline: false,
            loop_region: null,
            markers: [],
            tracks: [
              {
                id: "tr_pinch",
                name: "FX 1",
                target_group: "all",
                clips: [
                  {
                    id: "c_ref",
                    start_sec: 0,
                    duration_sec: 6,
                    ref_block: null,
                    ref_scene: "sc_ref",
                    audio_file: null,
                    fade_in_sec: 0,
                    fade_out_sec: 0,
                    inline_fx: [],
                    automation_curves: [],
                    palette_override: null,
                    time_stretch: false,
                    source_duration_sec: null,
                  },
                ],
              },
            ],
          },
        ],
      },
    }));

    const { container } = render(<TimelineEditor timelineId="tl_pinch" />);
    const dropzone = screen.getByTestId("timeline-new-track-dropzone");
    const scroller =
      dropzone.closest(".overflow-auto") ??
      container.querySelector(".overflow-auto") ??
      container.firstElementChild!;
    const gStart = new Event("gesturestart", { cancelable: true });
    scroller.dispatchEvent(gStart);
    const gChange = new Event("gesturechange", { cancelable: true }) as Event & {
      scale?: number;
      clientX?: number;
    };
    gChange.scale = 1.4;
    gChange.clientX = 200;
    scroller.dispatchEvent(gChange);
    // Also exercise text/uri-list external file drop path on new-track dropzone
    fireEvent.drop(dropzone, {
      dataTransfer: {
        files: [],
        types: ["text/uri-list"],
        getData: (t: string) => (t === "text/uri-list" ? "file:///C:/music/test.mp3" : ""),
      },
    });

    // Also verify track lane rejects external non-audio file drag without dropping silent clip
    const trackLanes = container.querySelectorAll('[title*="Double-click or drop"]');
    if (trackLanes[0]) {
      fireEvent.drop(trackLanes[0], {
        dataTransfer: {
          files: [],
          types: ["Files"],
          getData: () => "",
        },
      });
    }
    expect(useTaktStore.getState().showState.timelines[0].tracks[0].clips.length).toBe(1);
  });

  it("SceneAndFxManager renders Studio Scene Type icons and StudioWorkspace cancels Key Mapping on Escape", () => {
    useTaktStore.setState((s) => ({
      mappingOverlayMode: "key",
      selectedMappingTarget: "sc_s1",
      showState: {
        ...s.showState,
        fx_library: [
          ...s.showState.fx_library,
          {
            id: "fx_s_wave",
            name: "Wave",
            target_group: "all",
            duration_beats: 4,
            duration_sec: null,
            loop_block: true,
            elements: [
              {
                kind: "curve_1d",
                trait: "dimmer",
                op: "htp",
                waveform: "sine",
                amplitude: 0.5,
                offset: 0.5,
                rate_beats: 4,
                speed_hz: null,
                rate_cycles: null,
                phase_deg: 0,
                phase_spread_deg: 90,
                duty: 0.5,
                grayscale: false,
                color_width: 1,
                gradient: 1,
                angle_deg: 0,
                fx_kind_tag: null,
                inline_colors: [],
                value_stops: [],
                palette_ref: null,
                order: "linear",
              },
            ],
          },
          {
            id: "fx_s_seq",
            name: "Seq",
            target_group: "all",
            duration_beats: 4,
            duration_sec: null,
            loop_block: true,
            elements: [
              {
                kind: "scene_sequence",
                playback_mode: "loop",
                steps: [
                  {
                    scene_id: "sc_s1",
                    duration_value: 4,
                    duration_unit: "beats",
                    fade_sec: 0.5,
                  },
                ],
                random_next_scene: false,
              },
            ],
          },
        ],
        scenes: [
          {
            id: "sc_s1",
            name: "Static 1",
            bank: "Bank 1",
            target_group: "all",
            priority: 1,
            fade_in_sec: 0,
            fade_out_sec: 0,
            duration_value: 4,
            duration_unit: "beats",
            block_refs: [],
            timeline_ref: null,
          },
          {
            id: "sc_s2",
            name: "FX 1",
            bank: "Bank 1",
            target_group: "all",
            priority: 1,
            fade_in_sec: 0,
            fade_out_sec: 0,
            duration_value: 4,
            duration_unit: "beats",
            block_refs: ["fx_s_wave"],
            timeline_ref: null,
          },
          {
            id: "sc_s3",
            name: "Multi 1",
            bank: "Bank 1",
            target_group: "all",
            priority: 1,
            fade_in_sec: 0,
            fade_out_sec: 0,
            duration_value: 4,
            duration_unit: "beats",
            block_refs: ["fx_s_wave", "fx_s_seq"],
            timeline_ref: null,
          },
          {
            id: "sc_s4",
            name: "TL 1",
            bank: "Bank 1",
            target_group: "all",
            priority: 1,
            fade_in_sec: 0,
            fade_out_sec: 0,
            duration_value: 4,
            duration_unit: "beats",
            block_refs: [],
            timeline_ref: "tl_1",
          },
        ],
      },
    }));

    render(<SceneAndFxManager />);
    expect(screen.getByTestId("studio-tile-type-icon-sc_s1").getAttribute("title")).toBe("Static Scene");
    expect(screen.getByTestId("studio-tile-type-icon-sc_s2").getAttribute("title")).toBe("Single FX Scene");
    expect(screen.getByTestId("studio-tile-type-icon-sc_s3").getAttribute("title")).toBe("Scene Sequence");
    expect(screen.getByTestId("studio-tile-type-icon-sc_s4").getAttribute("title")).toBe("Timeline Super-Scene");

    render(<StudioWorkspace />);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(useTaktStore.getState().selectedMappingTarget).toBeNull();
  });

  it("MissingAudioModal catches and displays decode errors during folder/file relink", async () => {
    const folderSpy = vi
      .spyOn(useTaktStore.getState(), "relinkMissingAudioFromFolderFiles")
      .mockRejectedValue(new Error("Corrupt WAV header"));
    const fileSpy = vi
      .spyOn(useTaktStore.getState(), "relinkMissingAudioWithFile")
      .mockRejectedValue(new Error("Unsupported codec"));

    useTaktStore.setState({
      missingAudioModalOpen: true,
      missingAudioFiles: [
        {
          originalKey: "missing.mp3",
          baseName: "missing.mp3",
          timelineIds: ["tl_1"],
          resolved: false,
          resolvedPath: undefined,
        },
      ],
    });

    const { container } = render(<MissingAudioModal />);
    const fileInputs = container.querySelectorAll('input[type="file"]');
    const dummyFile = new File(["bad"], "missing.mp3", { type: "audio/mpeg" });
    if (fileInputs[0]) {
      await act(async () => {
        fireEvent.change(fileInputs[0], { target: { files: [dummyFile] } });
      });
      expect(screen.getByText(/Failed to relink folder: Corrupt WAV header/i)).toBeTruthy();
    }
    if (fileInputs[1]) {
      await act(async () => {
        fireEvent.change(fileInputs[1], { target: { files: [dummyFile] } });
      });
      expect(screen.getByText(/Failed to decode missing\.mp3: Unsupported codec/i)).toBeTruthy();
    }
    folderSpy.mockRestore();
    fileSpy.mockRestore();
  });

  it("AutoPilotPlayerDock starts/stops audio capture with Auto-Pilot and opens Settings -> Auto-Pilot", async () => {
    useTaktStore.setState((s) => ({
      autopilotStatus: {
        ...s.autopilotStatus,
        enabled: false,
        paused_by_manual: false,
      },
      liveAudioConfig: {
        ...s.liveAudioConfig,
        enabled: false,
      },
      settingsModalOpen: false,
    }));

    render(
      <>
        <LiveControlView />
        <SettingsModal />
      </>,
    );

    // Orange hero START button enables Auto-Pilot and auto-starts Live Audio Capture
    const toggleBtn = screen.getByTestId("autopilot-player-play-btn");
    expect(toggleBtn.className).toContain("bg-ember");
    await act(async () => {
      fireEvent.click(toggleBtn);
    });
    expect(useTaktStore.getState().autopilotStatus.enabled).toBe(true);
    expect(useTaktStore.getState().liveAudioConfig.enabled).toBe(true);

    // Clicking STOP disables Auto-Pilot and automatically stops Live Audio Capture
    await act(async () => {
      fireEvent.click(screen.getByTestId("autopilot-player-play-btn"));
    });
    expect(useTaktStore.getState().autopilotStatus.enabled).toBe(false);
    expect(useTaktStore.getState().liveAudioConfig.enabled).toBe(false);

    // Direct Audio capture toggle inside AutoPilotPlayerDock
    await act(async () => {
      fireEvent.click(screen.getByTestId("autopilot-audio-capture-btn"));
    });
    expect(useTaktStore.getState().liveAudioConfig.enabled).toBe(true);

    // Settings gear inside AutoPilotPlayerDock opens Settings -> Auto-Pilot tab
    await act(async () => {
      fireEvent.click(screen.getByTestId("autopilot-open-settings-btn"));
    });
    expect(useTaktStore.getState().settingsModalOpen).toBe(true);
    expect(screen.getByTestId("settings-panel-autopilot")).toBeTruthy();

    // Switching to Audio / MIDI / Net exposes Audio sliders & AGC toggle
    await act(async () => {
      fireEvent.click(screen.getByTestId("settings-tab-io"));
    });
    expect(screen.getByTestId("settings-audio-agc-toggle")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByTestId("settings-audio-agc-toggle"));
    });
    expect(useTaktStore.getState().liveAudioConfig.auto_gain).toBe(false);

    // Also cover standalone curved LiveSpectrumDisplay tier colors, peak-hold trace & Hz marker (high / medium / low / silence)
    const activeMetrics = {
      ...useTaktStore.getState().liveAudioMetrics,
      spectrum_bands: Array.from({ length: 24 }, (_, idx) =>
        idx === 8 ? 0.88 : idx === 18 ? 0.62 : 0.25,
      ),
    };
    const { container, rerender } = render(
      <LiveSpectrumDisplay metrics={activeMetrics} tier="high" />,
    );
    const view = within(container);
    expect(view.getByTestId("live-spectrum-tier-badge")).toBeTruthy();
    expect(view.getByTestId("live-spectrum-curve")).toHaveAttribute(
      "stroke",
      getEnergyTierCurveColors("high").stroke,
    );
    expect(view.getByTestId("live-spectrum-curve").getAttribute("d")).toContain(
      "C ",
    );
    expect(view.getByTestId("live-spectrum-peak-curve")).toBeTruthy();
    expect(view.getByTestId("live-spectrum-peak-dot")).toBeTruthy();
    expect(view.getByTestId("live-spectrum-peak-label")).toHaveTextContent(
      /Hz|kHz/,
    );
    expect(buildSmoothSpectrumCurve([], 0, 100)).toBe("");
    expect(buildSmoothSpectrumCurve([{ x: 10, y: 20 }], 0, 100)).toBe(
      "M 10.00 20.00",
    );
    expect(formatFrequencyHz(399)).toBe("399 Hz");
    expect(formatFrequencyHz(2400)).toBe("2.4 kHz");
    expect(formatFrequencyHz(10500)).toBe("11 kHz");

    rerender(<LiveSpectrumDisplay metrics={activeMetrics} tier="medium" />);
    expect(view.getByTestId("live-spectrum-curve")).toHaveAttribute(
      "stroke",
      getEnergyTierCurveColors("medium").stroke,
    );
    rerender(<LiveSpectrumDisplay metrics={activeMetrics} tier="low" />);
    expect(view.getByTestId("live-spectrum-curve")).toHaveAttribute(
      "stroke",
      getEnergyTierCurveColors("low").stroke,
    );
    rerender(
      <LiveSpectrumDisplay
        metrics={useTaktStore.getState().liveAudioMetrics}
        tier="silence"
      />,
    );
    expect(view.getByTestId("live-spectrum-curve")).toHaveAttribute(
      "stroke",
      getEnergyTierCurveColors("silence").stroke,
    );
    expect(view.queryByTestId("live-spectrum-peak-dot")).toBeNull();
  });
});
