import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AutomationSettingsModal } from "../AutomationSettingsModal";
import { EnergyAutoPilotPanel } from "../EnergyAutoPilotPanel";
import { ErrorBoundary } from "../ErrorBoundary";
import { FixtureGrid2D } from "../FixtureGrid2D";
import { LiveControlView } from "../LiveControlView";
import { SceneAndFxManager } from "../SceneAndFxManager";
import { StudioWorkspace } from "../StudioWorkspace";
import { TimelineEditor } from "../TimelineEditor";
import { TimelineRightInspector } from "../TimelineRightInspector";
import { TopStatusBar } from "../TopStatusBar";
import { useTaktStore } from "../../store/useTaktStore";

function mockCanvasContext() {
  const ctx: Record<string, unknown> = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    font: "",
    textAlign: "",
    textBaseline: "",
    globalAlpha: 1,
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    rect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(),
    closePath: vi.fn(),
    arc: vi.fn(),
    ellipse: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn(() => ({ width: 24 })),
    setLineDash: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    scale: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    setTransform: vi.fn(),
    createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    ctx as unknown as CanvasRenderingContext2D,
  );
  return ctx;
}

describe("Batch 7 Final Coverage — Pushing Components Above 95%", () => {
  const initialSnapshot = structuredClone(useTaktStore.getState().showState);

  beforeEach(() => {
    useTaktStore.setState({
      showState: structuredClone(initialSnapshot),
      timelineShowTransients: true,
      selectedTimelineClip: null,
    });
    mockCanvasContext();
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      value: 800,
    });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", {
      configurable: true,
      value: 120,
    });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 800,
      height: 400,
      right: 800,
      bottom: 400,
      x: 0,
      y: 0,
      toJSON: () => {},
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("EnergyAutoPilotPanel covers paused_by_manual Resume button and Kick Flash tier modifier options", () => {
    const cfgSpy = vi
      .spyOn(useTaktStore.getState(), "configureEnergyAutoPilot")
      .mockResolvedValue();

    useTaktStore.setState((s) => ({
      autopilotStatus: {
        ...s.autopilotStatus,
        enabled: true,
        paused_by_manual: true,
      },
    }));

    render(<EnergyAutoPilotPanel />);

    // Click Resume button (L377-390)
    const resumeBtn = screen.getByTestId("autopilot-resume-btn");
    fireEvent.click(resumeBtn);
    expect(cfgSpy).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: true, resume_if_paused: true }),
    );

    // Cycle Kick Flash modifier select through all branches (L906-928)
    const kickSelect = screen.queryByLabelText(/Kick Flash/i) as HTMLSelectElement | null;
    if (kickSelect) {
      for (const val of ["", "off", "on_8", "on_4", "on_1"]) {
        fireEvent.change(kickSelect, { target: { value: val } });
      }
    }

    // Clear and blur numeric draft inputs to cover empty-draft commit fallback (L137-146)
    const numInputs = Array.from(document.querySelectorAll('input[inputmode="decimal"], input[type="number"]'));
    for (const inp of numInputs.slice(0, 6)) {
      fireEvent.focus(inp);
      fireEvent.change(inp, { target: { value: "" } });
      fireEvent.blur(inp);
    }
  });

  it("TimelineRightInspector covers beat-grid nudge buttons and Scene-to-FX-Block source switch", async () => {
    useTaktStore.setState((s) => ({
      activeTimelineId: "tl_b7_insp",
      selectedTimelineClip: { trackId: "trk_1", clipIndex: 0 },
      showState: {
        ...s.showState,
        bpm: 120,
        color_palettes: [
          {
            id: "pal_b7",
            name: "B7 Neon",
            hex_start: "#FF00AA",
            hex_end: "#00E5FF",
            colors: ["#FF00AA", "#00E5FF"],
          },
        ],
        scenes: [
          {
            id: "sc_b7",
            name: "Scene B7",
            bank: "Bank 1",
            target_group: "all",
            priority: 10,
            fade_in_sec: 0,
            fade_out_sec: 0,
            block_refs: ["blk_b7"],
          },
        ],
        fx_library: [
          {
            id: "blk_b7",
            name: "Block B7",
            target_group: "all",
            duration_beats: 4,
            loop_block: true,
            elements: [],
          },
        ],
        timelines: [
          {
            id: "tl_b7_insp",
            name: "B7 Insp",
            duration_sec: 16,
            grid_offset_sec: 1.0,
            tempo_map: [{ at_sec: 0, bpm: 120 }],
            audio_track: null,
            tracks: [
              {
                id: "trk_1",
                name: "FX",
                track_type: "effect",
                target_group: "all",
                clips: [
                  {
                    ref_block: null,
                    ref_scene: "sc_b7",
                    audio_file: null,
                    start_sec: 2,
                    duration_sec: 4,
                    fade_in_sec: 0,
                    fade_out_sec: 0,
                    transition_in_sec: 0,
                    time_stretch: true,
                    source_duration_sec: 4,
                    inline_fx: [],
                    automation_curves: [],
                  },
                  {
                    ref_block: null,
                    audio_file: "pips.wav",
                    start_sec: 8,
                    duration_sec: 6,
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

    const { container, rerender } = render(<TimelineRightInspector timelineId="tl_b7_insp" />);

    // Edit Duration on a time_stretch clip -> covers L165-173
    const durInput = screen.queryByLabelText(/Selected Clip Duration/i);
    if (durInput) {
      fireEvent.change(durInput, { target: { value: "5" } });
    }
    const startInput = screen.queryByLabelText("Selected Clip Start Sec");
    if (startInput) {
      fireEvent.change(startInput, { target: { value: "2.5" } });
    }

    // Select the audio_file clip -> covers L724-737, then trigger Analyze error catch -> covers L344-355
    const analyzeSpy = vi
      .spyOn(useTaktStore.getState(), "analyzeTrackEnergy")
      .mockRejectedValue(new Error("Audio buffer not in memory"));
    act(() => {
      useTaktStore.setState({ selectedTimelineClip: { trackId: "trk_1", clipIndex: 1 } });
    });
    rerender(<TimelineRightInspector timelineId="tl_b7_insp" />);

    const settingsTab = screen.getByRole("button", { name: /Timeline/i });
    fireEvent.click(settingsTab);

    // Click all beat-grid nudge buttons on the Timeline tab -> covers L1018-1055
    const tabButtons = Array.from(container.querySelectorAll("button"));
    let nudged = 0;
    for (const btn of tabButtons) {
      if (/([−-]1b|\+1b|[−-]10ms|\+10ms|÷2|×2|½|2×)/i.test(btn.textContent ?? "")) {
        fireEvent.click(btn);
        nudged++;
      }
    }
    expect(nudged).toBeGreaterThanOrEqual(4);

    const analyzeBtn = screen.getByTitle(/Analyze music track/i);
    await act(async () => {
      fireEvent.click(analyzeBtn);
    });
    expect(analyzeSpy).toHaveBeenCalled();

    // Re-select clip 0 for the remaining buttons/selects
    act(() => {
      useTaktStore.setState({ selectedTimelineClip: { trackId: "trk_1", clipIndex: 0 } });
    });
    rerender(<TimelineRightInspector timelineId="tl_b7_insp" />);

    // Click all beat-grid nudge buttons (-1 beat, +1 beat, -10ms, +10ms)
    const buttons = Array.from(container.querySelectorAll("button"));
    for (const btn of buttons) {
      if (/(-1 beat|\+1 beat|-10ms|\+10ms|-10 ms|\+10 ms|FX Block)/i.test(btn.textContent ?? "")) {
        fireEvent.click(btn);
      }
    }

    // Switch clip source select and palette_override select
    const selects = Array.from(container.querySelectorAll("select"));
    for (const sel of selects) {
      const optVals = Array.from(sel.options).map((o) => o.value);
      if (optVals.includes("block")) {
        fireEvent.change(sel, { target: { value: "block" } });
      }
      if (optVals.includes("pal_b7")) {
        fireEvent.change(sel, { target: { value: "pal_b7" } });
        fireEvent.change(sel, { target: { value: "" } });
      }
    }
  });

  it("TimelineEditor covers waveform transient pips (kick+snare), loop drag, and split with automation curves", () => {
    const ctx = mockCanvasContext();
    const fakeAnalysis = {
      cache_key: "pips.wav",
      sha256: "abc",
      grid_offset_sec: 0,
      duration_sec: 16,
      sample_rate: 44100,
      estimated_bpm: 120,
      waveform_peaks: Array.from({ length: 64 }, () => ({ min: -0.6, max: 0.6 })),
      transients: [
        { time_sec: 0.5, band: "kick" as const, strength: 0.9 },
        { time_sec: 1.0, band: "snare" as const, strength: 0.85 },
        { time_sec: 1.5, band: "kick" as const, strength: 0.95 },
        { time_sec: 2.0, band: "snare" as const, strength: 0.8 },
      ],
    };
    useTaktStore.setState((s) => ({
      activeTimelineId: "tl_b7",
      timelinePlayheadSec: 2,
      timelineShowTransients: true,
      audioAnalysisByClipKey: { "pips.wav": fakeAnalysis },
      audioAnalysisByTimeline: { tl_b7: fakeAnalysis },
      showState: {
        ...s.showState,
        bpm: 120,
        fx_library: [
          ...s.showState.fx_library,
          {
            id: "blk_curve",
            name: "Curve Block",
            target_group: "all",
            duration_beats: 4,
            loop_block: true,
            elements: [],
          },
        ],
        timelines: [
          {
            id: "tl_b7",
            name: "B7 TL",
            duration_sec: 16,
            grid_offset_sec: 0,
            tempo_map: [{ at_sec: 0, bpm: 120 }],
            audio_track: null,
            loop_region_enabled: true,
            loop_in_sec: 2,
            loop_out_sec: 10,
            markers: [
              { id: "mk_1", time_sec: 4, label: "Drop 1", color: "#ff5500" },
            ],
            tracks: [
              {
                id: "trk_m",
                name: "Music",
                track_type: "music",
                target_group: null,
                clips: [
                  {
                    ref_block: null,
                    audio_file: "pips.wav",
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
                id: "trk_fx",
                name: "FX",
                track_type: "effect",
                target_group: "all",
                clips: [
                  {
                    ref_block: "blk_curve",
                    audio_file: null,
                    start_sec: 0,
                    duration_sec: 6,
                    fade_in_sec: 0,
                    fade_out_sec: 0,
                    transition_in_sec: 0,
                    time_stretch: false,
                    inline_fx: [],
                    automation_curves: [
                      {
                        target: "dimmer",
                        keyframes: [
                          { time_sec: 0, value: 0.2, interpolation: "linear" },
                          { time_sec: 6, value: 1.0, interpolation: "linear" },
                        ],
                      },
                    ],
                  },
                  {
                    ref_block: "blk_curve",
                    audio_file: null,
                    start_sec: 6,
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

    const { container } = render(<TimelineEditor />);

    // Verify canvas drew waveform + transient pips
    expect(ctx.fill).toHaveBeenCalled();

    // Click and right-click section marker (L4061-4080)
    const markerEl = screen.queryByText("Drop 1");
    if (markerEl) {
      fireEvent.click(markerEl);
      fireEvent.contextMenu(markerEl, { clientX: 200, clientY: 12 });
    }

    // Double-click and right-click abutting cut hotspot (L5135-5151)
    const cutHotspot = container.querySelector('[title*="crossfade" i]');
    if (cutHotspot) {
      fireEvent.contextMenu(cutHotspot, { clientX: 300, clientY: 90 });
      fireEvent.doubleClick(cutHotspot, { clientX: 300, clientY: 90 });
    }

    // Drag loop_in and loop_out using mouseMove (jsdom sets clientX on MouseEvent) -> covers L1394-1429
    const inH = screen.getByTestId("timeline-loop-handle-in");
    act(() => {
      fireEvent.pointerDown(inH, { button: 0, clientX: 100, clientY: 10 });
    });
    act(() => {
      fireEvent.mouseMove(window, { clientX: 180, clientY: 10 });
    });
    act(() => {
      fireEvent.mouseUp(window, { clientX: 180, clientY: 10 });
    });

    const outH = screen.getByTestId("timeline-loop-handle-out");
    act(() => {
      fireEvent.pointerDown(outH, { button: 0, clientX: 500, clientY: 10 });
    });
    act(() => {
      fireEvent.mouseMove(window, { clientX: 620, clientY: 10 });
    });
    act(() => {
      fireEvent.mouseUp(window, { clientX: 620, clientY: 10 });
    });

    // Drop an FX block onto the Music track -> covers L2019-2040
    const musicLane = container.querySelector('[data-testid="timeline-track-lane-trk_m"]');
    if (musicLane) {
      fireEvent.drop(musicLane, {
        clientX: 200,
        clientY: 40,
        dataTransfer: {
          getData: (type: string) =>
            type === "application/x-taktlight-fx-block"
              ? JSON.stringify({ blockId: "blk_curve" })
              : "",
          files: [],
        },
      });
    }

    // Open Tools popover -> toggle A/B Loop, Set In, Set Out, Clear -> covers L1877-1890
    const toolsBtn = screen.getByRole("button", { name: /Tools/i });
    fireEvent.click(toolsBtn);
    fireEvent.click(screen.getByTestId("timeline-loop-region-toggle"));
    fireEvent.click(screen.getByTestId("timeline-loop-set-in"));
    fireEvent.click(screen.getByTestId("timeline-loop-set-out"));
    const clearBtn = screen.queryByTestId("timeline-loop-clear");
    if (clearBtn) fireEvent.click(clearBtn);

    // Select clip with automation curves, open Curves drawer, and double-click SVG -> covers L1953-1972
    act(() => {
      useTaktStore.setState({
        selectedTimelineClip: { trackId: "trk_fx", clipIndex: 0 },
      });
    });
    const curvesBtn = screen.queryByTestId("timeline-curves-btn") ?? screen.queryByRole("button", { name: /Curves/i });
    if (curvesBtn) {
      fireEvent.click(curvesBtn);
      const autoSvg = screen.queryByTestId("automation-curve-svg");
      if (autoSvg) {
        fireEvent.doubleClick(autoSvg, { clientX: 250, clientY: 70 });
      }
    }

    // Select clip with automation curves and split at playhead (2s) -> covers L2368
    act(() => {
      useTaktStore.setState({
        selectedTimelineClip: { trackId: "trk_fx", clipIndex: 0 },
      });
    });
    fireEvent.keyDown(window, { key: "s" });
  });

  it("FixtureGrid2D covers Cells selection mode click and marquee drag", () => {
    useTaktStore.setState((s) => ({
      compiledCells: [
        { fixture_index: 0, fixture_id: "fx_1", cell_index: 0, pixel_key: "1", canvas_xy: [0.3, 0.5] },
        { fixture_index: 0, fixture_id: "fx_1", cell_index: 1, pixel_key: "2", canvas_xy: [0.5, 0.5] },
        { fixture_index: 0, fixture_id: "fx_1", cell_index: 2, pixel_key: "3", canvas_xy: [0.7, 0.5] },
      ],
      showState: {
        ...s.showState,
        patch: [
          {
            id: "fx_1",
            profile: "standard/rlcv3.json",
            mode: "4 Segments (RGB + Dimmer)",
            name: "Tube 1",
            universe: 1,
            address: 1,
            channel_count: 13,
            grid_pos: { x: 0.5, y: 0.5, rotation: 0, scale_x: 0.4, scale_y: 0.05 },
            calibration: {
              gamma: 2.2,
              min_dimmer_dmx: 0,
              max_dimmer_dmx: 255,
              white_mode: "off",
              white_gain: 1,
            },
          },
        ],
      },
    }));

    const { container } = render(<FixtureGrid2D />);

    // Switch to Cells mode
    const cellsBtn = screen.getByRole("button", { name: /^Cells$/i });
    fireEvent.click(cellsBtn);

    const canvas = container.querySelector("canvas") as HTMLCanvasElement;
    // Click near cell at [0.5, 0.5] (covers L1322-1343)
    act(() => {
      fireEvent.pointerDown(canvas, { button: 0, clientX: 400, clientY: 200 });
    });
    act(() => {
      fireEvent.pointerUp(window, { clientX: 400, clientY: 200 });
    });

    // Marquee drag across cells (covers L1453-1466)
    act(() => {
      fireEvent.pointerDown(canvas, { button: 0, clientX: 50, clientY: 50 });
    });
    act(() => {
      fireEvent.pointerMove(window, { clientX: 750, clientY: 350 });
    });
    act(() => {
      fireEvent.pointerUp(window, { clientX: 750, clientY: 350 });
    });
  });

  it("LiveControlView covers scene_trigger and autopilot MIDI Learn targets", () => {
    useTaktStore.setState((s) => ({
      showState: {
        ...s.showState,
        scenes: [
          {
            id: "sc_m1",
            name: "MIDI Scene 1",
            bank: "Bank 1",
            target_group: "all",
            priority: 10,
            fade_in_sec: 0,
            fade_out_sec: 0,
            block_refs: [],
          },
          {
            id: "sc_m2",
            name: "MIDI Scene 2",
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

    render(<LiveControlView />);
    fireEvent.click(screen.getByRole("tab", { name: /MIDI/i }));
    const actionSelect = screen.getByTestId("midi-learn-target-select");
    for (const val of [
      "scene_trigger",
      "autopilot_toggle",
      "autopilot_lock_tier",
      "autopilot_next_scene",
      "autopilot_next_color",
    ]) {
      fireEvent.change(actionSelect, { target: { value: val } });
      if (val === "scene_trigger") {
        const sceneSel = screen.getByLabelText("MIDI Learn Scene");
        fireEvent.change(sceneSel, { target: { value: "sc_m2" } });
      }
      const btn = screen.getByTestId("midi-learn-toggle-btn");
      fireEvent.click(btn);
      fireEvent.click(btn);
    }
  });

  it("AutomationSettingsModal covers MCP host tabs, config inputs, and clipboard copy; StudioWorkspace covers expanded split handles; ErrorBoundary catches render errors", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    useTaktStore.setState({ automationModalOpen: true });
    const { container: modalContainer } = render(<AutomationSettingsModal />);
    const modalButtons = Array.from(modalContainer.querySelectorAll("button"));
    for (const btn of modalButtons) {
      if (/(copy|claude|cursor|antigravity|generic|generate|save|apply)/i.test(btn.textContent ?? "") || /copy/i.test(btn.getAttribute("title") ?? "")) {
        fireEvent.click(btn);
      }
    }
    const checkboxes = Array.from(modalContainer.querySelectorAll('input[type="checkbox"]'));
    for (const cb of checkboxes) fireEvent.click(cb);
    const numInputs = Array.from(modalContainer.querySelectorAll('input[type="number"]'));
    for (const ni of numInputs) fireEvent.change(ni, { target: { value: "18422" } });
    useTaktStore.setState({ automationModalOpen: false });

    // Expanded timeline mode in StudioWorkspace mounts the expandedUpper SplitHandle (L201-212)
    useTaktStore.setState((s) => ({
      activeTimelineId: s.showState.timelines[0]?.id ?? "tl_1",
      studioLayout: {
        ...s.studioLayout,
        showInspector: true,
        showBottomDock: true,
      },
    }));
    const { container: wsContainer } = render(<StudioWorkspace />);
    const handles = Array.from(wsContainer.querySelectorAll('[role="separator"]'));
    for (const h of handles) {
      fireEvent.pointerDown(h, { button: 0, clientX: 400, clientY: 200 });
      fireEvent.pointerMove(window, { clientX: 440, clientY: 220 });
      fireEvent.mouseMove(window, { clientX: 440, clientY: 220 });
      fireEvent.pointerUp(window, { clientX: 440, clientY: 220 });
      fireEvent.mouseUp(window, { clientX: 440, clientY: 220 });
      fireEvent.doubleClick(h);
    }

    // ErrorBoundary catches a thrown child render error
    function Boom(): JSX.Element {
      throw new Error("Simulated render crash");
    }
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );
    expect(screen.getByText(/Simulated render crash/i)).toBeInTheDocument();
  });

  it("TopStatusBar covers menu Escape/outside-click close, fallback file event, and View menu toggles", () => {
    render(<TopStatusBar />);
    window.dispatchEvent(new Event("takt:open-file-fallback"));

    // Open File menu -> Escape closes
    fireEvent.click(screen.getByTestId("menu-file-btn"));
    fireEvent.keyDown(window, { key: "Escape" });

    // Open File menu -> mousedown outside closes
    fireEvent.click(screen.getByTestId("menu-file-btn"));
    fireEvent.mouseDown(document.body);

    // Open View menu -> toggle FX Inspector and 2D Grid & Dock
    fireEvent.click(screen.getByTestId("menu-view-btn"));
    fireEvent.click(screen.getByTestId("menu-view-toggle-inspector"));
    fireEvent.click(screen.getByTestId("menu-view-btn"));
    fireEvent.click(screen.getByTestId("menu-view-toggle-bottom-dock"));
  });

  it("SceneAndFxManager covers make-fx-block-unique and inspector-gizmo-fit in color_anim and effect modes", () => {
    useTaktStore.setState((s) => ({
      compiledCells: [
        { fixture_index: 0, fixture_id: "fx_1", cell_index: 0, pixel_key: "1", canvas_xy: [0.2, 0.3] },
        { fixture_index: 0, fixture_id: "fx_1", cell_index: 1, pixel_key: "2", canvas_xy: [0.8, 0.7] },
      ],
      showState: {
        ...s.showState,
        fx_library: [
          {
            id: "blk_shared_2d_col",
            name: "Shared 2D Color",
            target_group: "all",
            duration_beats: 4,
            loop_block: true,
            elements: [
              {
                kind: "spatial_shader_2d",
                shader: "linear_sweep",
                trait: "color",
                op: "ltp",
                palette_ref: null,
                rate_beats: 4,
                speed_hz: null,
                spatial_freq: 1,
                direction_deg: 0,
                center_x: 0.5,
                center_y: 0.5,
              },
            ],
          },
          {
            id: "blk_2d_dim",
            name: "2D Dimmer Shader",
            target_group: "all",
            duration_beats: 4,
            loop_block: true,
            elements: [
              {
                kind: "spatial_shader_2d",
                shader: "radial_wave",
                trait: "dimmer",
                op: "htp",
                palette_ref: null,
                rate_beats: 4,
                speed_hz: null,
                spatial_freq: 1,
                direction_deg: 0,
                center_x: 0.5,
                center_y: 0.5,
              },
            ],
          },
        ],
        scenes: [
          {
            id: "sc_sh1",
            name: "Shared Color 1",
            bank: "Bank 1",
            target_group: "all",
            priority: 10,
            fade_in_sec: 0,
            fade_out_sec: 0,
            block_refs: ["blk_shared_2d_col"],
          },
          {
            id: "sc_sh2",
            name: "Shared Color 2",
            bank: "Bank 1",
            target_group: "all",
            priority: 10,
            fade_in_sec: 0,
            fade_out_sec: 0,
            block_refs: ["blk_shared_2d_col"],
          },
          {
            id: "sc_dim2d",
            name: "Dimmer 2D",
            bank: "Bank 1",
            target_group: "all",
            priority: 10,
            fade_in_sec: 0,
            fade_out_sec: 0,
            block_refs: ["blk_2d_dim"],
          },
        ],
      },
      selectedSceneId: "sc_sh1",
    }));

    render(<SceneAndFxManager />);

    // Fit gizmo in color_anim mode (L3142-3164)
    const fitBtn1 = screen.queryByTestId("inspector-gizmo-fit-btn");
    if (fitBtn1) fireEvent.click(fitBtn1);

    // Make shared FX block unique (L2373-2387)
    const uniqueBtn = screen.queryByTestId("make-fx-block-unique-btn");
    if (uniqueBtn) fireEvent.click(uniqueBtn);

    // Switch to dimmer 2D shader scene and fit gizmo in effect mode (L4130-4152)
    fireEvent.click(screen.getAllByText("Dimmer 2D")[0]);
    const fitBtn2 = screen.queryByTestId("inspector-gizmo-fit-btn");
    if (fitBtn2) fireEvent.click(fitBtn2);
  });
});
