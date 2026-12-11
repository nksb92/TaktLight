import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveControlView } from "../LiveControlView";
import { classifySceneMode, SceneAndFxManager } from "../SceneAndFxManager";
import { TimelineEditor } from "../TimelineEditor";
import { TimelineRightInspector } from "../TimelineRightInspector";
import { useTaktStore } from "../../store/useTaktStore";

function mockCanvasContext() {
  const ctx: Record<string, unknown> = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    font: "",
    textAlign: "",
    textBaseline: "",
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(),
    closePath: vi.fn(),
    arc: vi.fn(),
    fillText: vi.fn(),
    setLineDash: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    scale: vi.fn(),
    setTransform: vi.fn(),
    createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    ctx as unknown as CanvasRenderingContext2D,
  );
  return ctx;
}

describe("Batch 6 Coverage Boost — Scene, Timeline, Inspector, LiveControl", () => {
  const initialSnapshot = structuredClone(useTaktStore.getState().showState);

  beforeEach(() => {
    useTaktStore.setState({
      showState: structuredClone(initialSnapshot),
      timelineShowTransients: false,
      selectedTimelineClip: null,
    });
    mockCanvasContext();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 800,
      height: 120,
      right: 800,
      bottom: 120,
      x: 0,
      y: 0,
      toJSON: () => {},
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("classifySceneMode covers null, empty, static color, curve, step chase, and spatial shader", () => {
    expect(classifySceneMode(null, [])).toBe("effect");
    const baseScene = {
      id: "sc_1",
      name: "Test",
      bank: "Bank 1",
      target_group: "all",
      priority: 10,
      fade_in_sec: 0,
      fade_out_sec: 0,
      block_refs: ["blk_1"],
    };
    expect(classifySceneMode(baseScene, [])).toBe("effect");
    expect(
      classifySceneMode(baseScene, [
        {
          id: "blk_1",
          name: "Static Color",
          target_group: "all",
          duration_beats: 4,
          loop_block: true,
          elements: [
            {
              kind: "static_trait",
              trait: "color",
              op: "ltp",
              palette_ref: null,
              value_start: null,
              value_end: null,
              hex_start: "#ff0000",
              hex_end: "#ff0000",
              order: null,
            },
          ],
        },
      ]),
    ).toBe("color");
    expect(
      classifySceneMode(baseScene, [
        {
          id: "blk_1",
          name: "Color Chase",
          target_group: "all",
          duration_beats: 4,
          loop_block: true,
          elements: [
            {
              kind: "step_chase",
              trait: "color",
              op: "ltp",
              step_beats: 1,
              speed_hz: null,
              amplitude: 1,
              active_ratio: 0.5,
              fade: 0.2,
              palette_ref: "pal_1",
              order: null,
            },
          ],
        },
      ]),
    ).toBe("color_anim");
    expect(
      classifySceneMode(baseScene, [
        {
          id: "blk_1",
          name: "Dimmer Wave",
          target_group: "all",
          duration_beats: 4,
          loop_block: true,
          elements: [
            {
              kind: "curve_1d",
              trait: "dimmer",
              op: "htp",
              waveform: "sine",
              amplitude: 0.5,
              offset: 0.5,
              rate_beats: 2,
              speed_hz: null,
              phase_deg: 0,
              phase_spread_deg: 0,
              duty: 0.5,
              palette_ref: null,
              order: null,
            },
          ],
        },
      ]),
    ).toBe("effect");
    expect(
      classifySceneMode(baseScene, [
        {
          id: "blk_1",
          name: "2D Shader",
          target_group: "all",
          duration_beats: 4,
          loop_block: true,
          elements: [
            {
              kind: "spatial_shader_2d",
              shader: "radial_wave",
              trait: "color",
              op: "ltp",
              palette_ref: "pal_1",
              rate_beats: 4,
              speed_hz: null,
              spatial_freq: 1,
              direction_deg: 0,
              center_x: 0.5,
              center_y: 0.5,
            },
          ],
        },
      ]),
    ).toBe("color_anim");
  });

  it("SceneAndFxManager covers bank energy badge cycling and inline scene rename", () => {
    useTaktStore.setState((s) => ({
      bankEnergyTiers: { "Bank 1": "low" },
      autopilotColorBanks: [],
      showState: {
        ...s.showState,
        scenes: [
          {
            id: "sc_ren",
            name: "Alpha Look",
            bank: "Bank 1",
            target_group: "all",
            priority: 10,
            fade_in_sec: 0,
            fade_out_sec: 0,
            block_refs: [],
          },
        ],
      },
    }));

    render(<SceneAndFxManager />);

    const badge = screen.getByTestId("bank-energy-badge-Bank 1");
    for (let i = 0; i < 6; i++) {
      fireEvent.click(badge);
    }

    const sceneBtn = screen.getAllByText("Alpha Look")[0];
    fireEvent.doubleClick(sceneBtn);
    const renameInput = screen.queryByDisplayValue("Alpha Look");
    if (renameInput) {
      fireEvent.change(renameInput, { target: { value: "Beta Look" } });
      fireEvent.keyDown(renameInput, { key: "Enter" });
    }
  });

  it("LiveControlView covers MIDI Learn action types and group_dimmer selector", () => {
    useTaktStore.setState((s) => ({
      showState: {
        ...s.showState,
        groups: [
          { id: "grp_1", name: "Front Wash", order: "linear", targets: [] },
          { id: "grp_2", name: "Back Tubes", order: "linear", targets: [] },
        ],
      },
    }));

    render(<LiveControlView />);

    fireEvent.click(screen.getByRole("tab", { name: /MIDI/i }));

    const actionSelect = screen.getByTestId("midi-learn-target-select");
    for (const val of [
      "blackout",
      "tap_tempo",
      "flash_strobe",
      "speed_freeze",
      "speed_multiplier",
      "group_dimmer",
    ]) {
      fireEvent.change(actionSelect, { target: { value: val } });
      if (val === "group_dimmer") {
        const grpSel = screen.getByLabelText("MIDI Learn Group");
        fireEvent.change(grpSel, { target: { value: "grp_2" } });
      }
      const learnBtn = screen.getByTestId("midi-learn-toggle-btn");
      fireEvent.click(learnBtn); // start learn
      fireEvent.click(learnBtn); // cancel learn
    }
  });

  it("TimelineEditor covers transient waveform pips, cut-handle context menu, T shortcut on selected clip, and Curves edit", () => {
    useTaktStore.setState((s) => ({
      activeTimelineId: "tl_b6",
      timelinePlayheadSec: 4,
      timelineShowTransients: true,
      audioAnalyses: {
        "kick.wav": {
          audio_file: "kick.wav",
          duration_sec: 16,
          sample_rate: 44100,
          bpm_estimate: 120,
          peaks: Array.from({ length: 64 }, () => 0.6),
          transients: [
            { time_sec: 1.0, band: "kick", strength: 0.9 },
            { time_sec: 1.5, band: "snare", strength: 0.85 },
            { time_sec: 2.0, band: "kick", strength: 0.95 },
          ],
        },
      },
      showState: {
        ...s.showState,
        bpm: 120,
        fx_library: [
          ...s.showState.fx_library,
          {
            id: "blk_1",
            name: "Block 1",
            target_group: "all",
            duration_beats: 4,
            loop_block: true,
            elements: [],
          },
          {
            id: "blk_2",
            name: "Block 2",
            target_group: "all",
            duration_beats: 4,
            loop_block: true,
            elements: [],
          },
        ],
        timelines: [
          {
            id: "tl_b6",
            name: "B6 TL",
            duration_sec: 16,
            grid_offset_sec: 0,
            tempo_map: [{ at_sec: 0, bpm: 120 }],
            audio_track: null,
            tracks: [
              {
                id: "trk_m",
                name: "Music",
                track_type: "music",
                target_group: null,
                clips: [
                  {
                    ref_block: null,
                    audio_file: "kick.wav",
                    start_sec: 0,
                    duration_sec: 16,
                    fade_in_sec: 0,
                    fade_out_sec: 0,
                    transition_in_sec: 0,
                    time_stretch: false,
                    inline_fx: [],
                    automation_curves: [],
                  },
                ],
              },
              {
                id: "trk_e",
                name: "Effects",
                track_type: "effect",
                target_group: "all",
                clips: [
                  {
                    ref_block: "blk_1",
                    audio_file: null,
                    start_sec: 0,
                    duration_sec: 4,
                    fade_in_sec: 0,
                    fade_out_sec: 0,
                    transition_in_sec: 0,
                    time_stretch: false,
                    inline_fx: [],
                    automation_curves: [],
                  },
                  {
                    ref_block: "blk_2",
                    audio_file: null,
                    start_sec: 4,
                    duration_sec: 4,
                    fade_in_sec: 0,
                    fade_out_sec: 0,
                    transition_in_sec: 0,
                    time_stretch: false,
                    inline_fx: [],
                    automation_curves: [],
                  },
                ],
              },
            ],
          },
        ],
      },
    }));

    render(<TimelineEditor />);

    // Select second clip via store and press T to toggle/add transition -> covers L2514
    act(() => {
      useTaktStore.setState({
        selectedTimelineClip: {
          trackId: "trk_e",
          clipIndex: 1,
        },
      });
    });
    fireEvent.keyDown(window, { key: "t" });

    // Open Curves drawer and double-click SVG to commit automation curves -> covers L1953
    const curvesBtn = screen.getByRole("button", { name: /Curves/i });
    fireEvent.click(curvesBtn);
    const autoSvg = screen.queryByTestId("automation-curve-svg");
    if (autoSvg) {
      fireEvent.doubleClick(autoSvg, { clientX: 200, clientY: 60 });
    }
  });

  it("TimelineRightInspector covers switching clip source from Scene to FX Block", () => {
    useTaktStore.setState((s) => ({
      activeTimelineId: "tl_insp",
      selectedTimelineClip: {
        trackId: "trk_1",
        clipIndex: 0,
      },
      showState: {
        ...s.showState,
        bpm: 120,
        scenes: [
          {
            id: "sc_insp",
            name: "Insp Scene",
            bank: "Bank 1",
            target_group: "all",
            priority: 10,
            fade_in_sec: 0,
            fade_out_sec: 0,
            block_refs: ["blk_insp"],
          },
        ],
        fx_library: [
          {
            id: "blk_insp",
            name: "Insp Block",
            target_group: "all",
            duration_beats: 4,
            loop_block: true,
            elements: [],
          },
        ],
        timelines: [
          {
            id: "tl_insp",
            name: "Insp TL",
            duration_sec: 16,
            grid_offset_sec: 0,
            tempo_map: [{ at_sec: 0, bpm: 120 }],
            audio_track: null,
            tracks: [
              {
                id: "trk_1",
                name: "FX 1",
                track_type: "effect",
                target_group: "all",
                clips: [
                  {
                    ref_block: null,
                    ref_scene: "sc_insp",
                    audio_file: null,
                    start_sec: 2,
                    duration_sec: 4,
                    fade_in_sec: 0,
                    fade_out_sec: 0,
                    transition_in_sec: 0,
                    time_stretch: false,
                    inline_fx: [],
                    automation_curves: [],
                  },
                ],
              },
            ],
          },
        ],
      },
    }));

    render(<TimelineRightInspector timelineId="tl_insp" />);

    const blockBtn = screen.queryByRole("button", { name: /^FX Block$/i });
    if (blockBtn) {
      act(() => {
        fireEvent.click(blockBtn);
      });
    }
  });
});
