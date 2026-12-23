import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AutoTimelinePanel } from "../AutoTimelinePanel";
import { ClipAutomationDrawer } from "../ClipAutomationDrawer";
import { EnergyAutoPilotPanel } from "../EnergyAutoPilotPanel";
import { HelpTooltip } from "../HelpTooltip";
import { LiveControlView } from "../LiveControlView";
import { MissingFixtureModal } from "../MissingFixtureModal";
import { TopStatusBar } from "../TopStatusBar";
import { buildFallbackTrackEnergyAnalysis } from "../../lib/autoTimelineLogic";
import { FIXTURE_ROLES } from "../../lib/patchLogic";
import { useTaktStore } from "../../store/useTaktStore";

describe("Batch 5 Component Coverage", () => {
  const initialSnapshot = structuredClone(useTaktStore.getState().showState);

  beforeEach(() => {
    useTaktStore.setState({
      showState: structuredClone(initialSnapshot),
      missingFixtures: [],
      missingFixtureModalOpen: false,
      recentProjects: [],
      autoTimelineReport: null,
      autoTimelineBusy: false,
      timelinePlaying: false,
      timelinePlayheadSec: 0,
      flashStrobeActive: false,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("MissingFixtureModal covers JSON import, target profile/mode select, Remove, and dismiss", async () => {
    const importSpy = vi
      .spyOn(useTaktStore.getState(), "importMissingFixtureJson")
      .mockResolvedValue({ ok: true, message: "Imported profile OK" });
    const removeSpy = vi
      .spyOn(useTaktStore.getState(), "removeMissingFixtureInstances")
      .mockResolvedValue();

    useTaktStore.setState({
      missingFixtureModalOpen: true,
      missingFixtures: [
        {
          profile: "user/lost_bar.json",
          mode: "12ch",
          reason: "Profile not found",
          fixture_ids: ["fx_lost_1", "fx_lost_2"],
          fixture_names: ["Lost Bar 1", "Lost Bar 2"],
        },
      ],
    });

    const { container } = render(<MissingFixtureModal />);
    expect(screen.getByTestId("missing-fixture-modal")).toBeInTheDocument();

    // Change target profile & mode selects
    const profSelect = screen.getByLabelText(/Target profile for user\/lost_bar\.json/i);
    fireEvent.change(profSelect, { target: { value: (profSelect as HTMLSelectElement).options[0]?.value ?? "" } });
    const modeSelect = screen.getByLabelText(/Target mode for user\/lost_bar\.json/i);
    if ((modeSelect as HTMLSelectElement).options.length > 1) {
      fireEvent.change(modeSelect, { target: { value: (modeSelect as HTMLSelectElement).options[1].value } });
    }

    // Import JSON via file input
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const fakeFile = new File(['{"name":"Restored"}'], "lost_bar.json", { type: "application/json" });
    Object.defineProperty(fakeFile, "text", { value: async () => '{"name":"Restored"}' });
    fireEvent.change(fileInput, { target: { files: [fakeFile] } });
    await waitFor(() => {
      expect(importSpy).toHaveBeenCalledWith("user/lost_bar.json", '{"name":"Restored"}');
      expect(screen.getByTestId("missing-fixture-status")).toHaveTextContent("Imported profile OK");
    });

    // Click Remove
    fireEvent.click(screen.getByRole("button", { name: /^Remove$/i }));
    await waitFor(() => {
      expect(removeSpy).toHaveBeenCalledWith(["fx_lost_1", "fx_lost_2"]);
      expect(screen.getByTestId("missing-fixture-status")).toHaveTextContent(
        /Removed 2 unresolved fixture instances/i,
      );
    });

    // Dismiss
    fireEvent.click(screen.getByTestId("missing-fixture-dismiss"));
    expect(useTaktStore.getState().missingFixtureModalOpen).toBe(false);
  });

  it("HelpTooltip covers delayed hover, immediate hover, Escape, scroll close, and unmount cleanup", () => {
    vi.useFakeTimers();
    const { rerender, unmount } = render(
      <HelpTooltip text="Delayed tip" delayMs={100} testId="tip-delayed" />,
    );

    const trigger = screen.getByTestId("tip-delayed");
    fireEvent.mouseEnter(trigger);
    fireEvent.mouseEnter(trigger); // resets timer
    act(() => {
      vi.advanceTimersByTime(120);
    });
    expect(screen.getByRole("tooltip")).toHaveTextContent("Delayed tip");

    // Escape closes tooltip
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    // Focus opens, scroll closes
    fireEvent.focus(trigger);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    fireEvent.scroll(window);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    // Immediate open (delayMs=0) + mouseLeave
    rerender(
      <HelpTooltip text="Instant tip" delayMs={0} showIcon testId="tip-delayed">
        <span>Label</span>
      </HelpTooltip>,
    );
    fireEvent.mouseEnter(screen.getByTestId("tip-delayed"));
    expect(screen.getByRole("tooltip")).toHaveTextContent("Instant tip");
    fireEvent.mouseLeave(screen.getByTestId("tip-delayed"));
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    // Pending timer cleaned up on unmount
    rerender(<HelpTooltip text="Cleanup tip" delayMs={500} testId="tip-delayed" />);
    fireEvent.mouseEnter(screen.getByTestId("tip-delayed"));
    unmount();
  });

  it("AutoTimelinePanel covers split at playhead, merge next, delete zone, accent density, error alert, and report warnings", async () => {
    useTaktStore.setState((s) => ({
      timelinePlayheadSec: 4,
      trackEnergyByTimeline: {
        tl_cov: buildFallbackTrackEnergyAnalysis(undefined, "track.wav", 16, 120),
      },
      autoTimelineReport: {
        clips_created: 6,
        tracks_created: ["Color Bed"],
        tracks_updated: ["FX 1"],
        zones_used: 2,
        materialized_scene_ids: [],
        warnings: ["Low confidence downbeat"],
      },
      showState: {
        ...s.showState,
        bpm: 120,
        timelines: [
          {
            id: "tl_cov",
            name: "Cov TL",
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
                    audio_file: "track.wav",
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
            ],
            auto_zones: [
              {
                id: "z1",
                start_sec: 0,
                end_sec: 8,
                section: "intro",
                energy_tier: "low",
                detected_tier: "low",
                label: "Intro",
                user_edited: true,
              },
              {
                id: "z2",
                start_sec: 8,
                end_sec: 16,
                section: "drop",
                energy_tier: "high",
                detected_tier: "high",
                label: "Drop",
                user_edited: false,
              },
            ],
          },
        ],
      },
    }));

    vi.spyOn(window, "confirm").mockReturnValue(true);
    const updateZonesSpy = vi
      .spyOn(useTaktStore.getState(), "updateAutoZones")
      .mockResolvedValue();
    const detectSpy = vi
      .spyOn(useTaktStore.getState(), "detectAutoZones")
      .mockRejectedValue(new Error("Detection boom"));

    render(<AutoTimelinePanel timelineId="tl_cov" onClose={vi.fn()} />);

    // Split at playhead (4s inside z1: 0..8)
    fireEvent.click(screen.getByRole("button", { name: /Split at playhead/i }));
    expect(updateZonesSpy).toHaveBeenCalled();

    // Merge next on z1
    fireEvent.click(screen.getByRole("button", { name: /Merge next/i }));
    expect(updateZonesSpy.mock.calls.length).toBeGreaterThanOrEqual(2);

    // Delete zone z2
    fireEvent.click(screen.getByLabelText("Delete zone z2"));
    expect(updateZonesSpy.mock.calls.length).toBeGreaterThanOrEqual(3);

    // Enable Accents checkbox, then adjust Accent Density slider
    const accentsCheckbox = screen.getByLabelText("Accents");
    if (!(accentsCheckbox as HTMLInputElement).checked) {
      fireEvent.click(accentsCheckbox);
    }
    const densitySlider = screen.getByLabelText("Accent Density");
    fireEvent.change(densitySlider, { target: { value: "80" } });

    // Report warning rendered
    expect(screen.getByTestId("auto-timeline-report")).toHaveTextContent(
      /Low confidence downbeat/i,
    );

    // Trigger overwrite confirmation modal, cancel first, then confirm and trigger error alert
    fireEvent.click(screen.getByTestId("auto-timeline-detect-zones-btn"));
    expect(screen.getByTestId("auto-timeline-overwrite-modal")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("auto-timeline-overwrite-cancel"));
    expect(screen.queryByTestId("auto-timeline-overwrite-modal")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("auto-timeline-detect-zones-btn"));
    fireEvent.click(screen.getByTestId("auto-timeline-overwrite-confirm"));
    await waitFor(() => {
      expect(detectSpy).toHaveBeenCalled();
      expect(screen.getByRole("alert")).toHaveTextContent("Detection boom");
    });
    fireEvent.click(screen.getByRole("button", { name: "×" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("ClipAutomationDrawer covers RAF playback sync, double-click keyframe add, and bezier handle drags", () => {
    const rafCb: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafCb.push(cb);
      return rafCb.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    useTaktStore.setState({
      timelinePlaying: true,
      timelinePlayheadSec: 1.0,
      timelinePlayheadAnchorMs: performance.now(),
    });

    const onChange = vi.fn();
    const { rerender } = render(
      <ClipAutomationDrawer
        clip={{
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
        }}
        clipLabel="FX Clip"
        target="speed"
        bpm={120}
        onTargetChange={vi.fn()}
        onUpdateCurves={onChange}
        onClose={vi.fn()}
      />,
    );

    // Double-click SVG canvas when keyframes is empty
    const svg = screen.getByTestId("automation-curve-svg") as unknown as SVGSVGElement;
    vi.spyOn(svg, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 600,
      height: 160,
      right: 600,
      bottom: 160,
      x: 0,
      y: 0,
      toJSON: () => {},
    });
    fireEvent.doubleClick(svg, { clientX: 300, clientY: 80 });
    expect(onChange).toHaveBeenCalled();

    // Now render with a bezier curve so out_handle and in_handle circles are present
    onChange.mockClear();
    rerender(
      <ClipAutomationDrawer
        clip={{
          ref_block: "blk_1",
          audio_file: null,
          start_sec: 0,
          duration_sec: 4,
          fade_in_sec: 0,
          fade_out_sec: 0,
          transition_in_sec: 0,
          time_stretch: false,
          inline_fx: [],
          automation_curves: [
            {
              target: "speed",
              keyframes: [
                {
                  time_sec: 0,
                  value: 0.5,
                  interpolation: "bezier",
                  out_handle: [0.33, 0.33],
                },
                {
                  time_sec: 4,
                  value: 2.0,
                  interpolation: "linear",
                  in_handle: [0.67, 0.67],
                },
              ],
            },
            {
              target: "dimmer",
              keyframes: [
                {
                  time_sec: 0,
                  value: 0.2,
                  interpolation: "bezier",
                  out_handle: [0.33, 0.33],
                },
                {
                  time_sec: 4,
                  value: 1.0,
                  interpolation: "linear",
                  in_handle: [0.67, 0.67],
                },
              ],
            },
          ],
        }}
        clipLabel="FX Clip"
        target="speed"
        bpm={120}
        onTargetChange={vi.fn()}
        onUpdateCurves={onChange}
        onClose={vi.fn()}
      />,
    );

    const handleCircles = Array.from(
      svg.querySelectorAll('circle[stroke="#34d399"]'),
    );
    expect(handleCircles.length).toBeGreaterThanOrEqual(2);
    fireEvent.pointerDown(handleCircles[0], { clientX: 150, clientY: 80 });
    fireEvent.pointerMove(svg, { clientX: 220, clientY: 60 });
    fireEvent.pointerUp(svg);
    expect(onChange).toHaveBeenCalled();

    fireEvent.pointerDown(handleCircles[1], { clientX: 400, clientY: 50 });
    fireEvent.pointerMove(svg, { clientX: 350, clientY: 40 });
    fireEvent.pointerUp(svg);
    expect(onChange.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it("TopStatusBar covers Open Recent submenu (empty and populated), Autosave toggle, and Bundle menu actions", () => {
    const reqSpy = vi
      .spyOn(useTaktStore.getState(), "requestProjectAction")
      .mockResolvedValue();
    const expSpy = vi
      .spyOn(useTaktStore.getState(), "exportShowBundle")
      .mockResolvedValue(null);
    const impSpy = vi
      .spyOn(useTaktStore.getState(), "importShowBundle")
      .mockResolvedValue(null);
    const autoSpy = vi
      .spyOn(useTaktStore.getState(), "setAutosaveEnabled")
      .mockResolvedValue();

    render(<TopStatusBar />);

    // Open File menu -> hover Open Recent (empty)
    fireEvent.click(screen.getByTestId("menu-file-btn"));
    fireEvent.mouseEnter(screen.getByRole("menuitem", { name: /Open Recent/i }));
    expect(screen.getByTestId("menu-file-recent-list")).toHaveTextContent(
      /No recent projects/i,
    );

    // Populate recentProjects and click entry
    act(() => {
      useTaktStore.setState({
        recentProjects: [
          {
            name: "Club Night",
            path: "C:/shows/club.takt.xml",
            openedAt: Date.now(),
          },
        ],
      });
    });
    fireEvent.click(screen.getByRole("button", { name: "Club Night" }));
    expect(reqSpy).toHaveBeenCalledWith({
      type: "open_recent",
      path: "C:/shows/club.takt.xml",
    });

    // Toggle Autosave, Export Bundle, Import Bundle
    fireEvent.click(screen.getByTestId("menu-file-btn"));
    fireEvent.click(screen.getByTestId("menu-file-autosave-toggle"));
    expect(autoSpy).toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("menu-file-export-bundle"));
    expect(expSpy).toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("menu-file-btn"));
    fireEvent.click(screen.getByTestId("menu-file-import-bundle"));
    expect(impSpy).toHaveBeenCalled();
  });

  it("LiveControlView covers Flash/Strobe keyboard, pointerCancel, blur, and Group Dimmer sliders", () => {
    const flashSpy = vi
      .spyOn(useTaktStore.getState(), "setFlashStrobe")
      .mockResolvedValue();
    const grpDimSpy = vi
      .spyOn(useTaktStore.getState(), "setGroupDimmerOverride")
      .mockResolvedValue();

    useTaktStore.setState((s) => ({
      showState: {
        ...s.showState,
        groups: [
          {
            id: "grp_wash",
            name: "Wash Front",
            order: "linear",
            targets: [],
          },
        ],
      },
    }));

    render(<LiveControlView />);

    const flashBtn = screen.getByRole("button", { name: /FLASH \/ STROBE/i });
    fireEvent.keyDown(flashBtn, { key: " " });
    expect(flashSpy).toHaveBeenCalledWith(true);
    fireEvent.keyUp(flashBtn, { key: " " });
    expect(flashSpy).toHaveBeenCalledWith(false);

    fireEvent.keyDown(flashBtn, { key: "Enter" });
    fireEvent.pointerCancel(flashBtn);
    expect(flashSpy).toHaveBeenLastCalledWith(false);

    fireEvent.keyDown(flashBtn, { key: "Enter" });
    fireEvent.blur(flashBtn);
    expect(flashSpy).toHaveBeenLastCalledWith(false);

    const grpSlider = screen.getByLabelText("Group Dimmer Wash Front");
    fireEvent.change(grpSlider, { target: { value: "0.4" } });
    expect(grpDimSpy).toHaveBeenCalledWith("grp_wash", 0.4);
  });

  it("EnergyAutoPilotPanel covers active role scenes and active role color scene chips", () => {
    useTaktStore.setState((s) => ({
      showState: {
        ...s.showState,
        scenes: [
          {
            id: "sc_tube_fx",
            name: "Tube Sweep",
            bank: "HighFX",
            target_group: "all",
            priority: 10,
            fade_in_sec: 0,
            fade_out_sec: 0,
            block_refs: [],
          },
          {
            id: "sc_wash_col",
            name: "Cyber Blue",
            bank: "Colors",
            target_group: "all",
            priority: 10,
            fade_in_sec: 0,
            fade_out_sec: 0,
            block_refs: [],
          },
        ],
      },
      autopilotStatus: {
        ...s.autopilotStatus,
        enabled: true,
        current_scene_id: "sc_tube_fx",
        current_color_scene_id: "sc_wash_col",
        color_paused_by_manual: true,
        active_role_scenes: { [FIXTURE_ROLES[0]]: "sc_tube_fx" },
        active_role_color_scenes: { [FIXTURE_ROLES[1]]: "sc_wash_col" },
      },
    }));

    render(<EnergyAutoPilotPanel />);

    expect(screen.getByTestId("autopilot-active-role-scenes")).toHaveTextContent(
      /Tube Sweep/i,
    );
    expect(screen.getByTestId(`autopilot-role-chip-${FIXTURE_ROLES[0]}`)).toBeInTheDocument();
    expect(screen.getByTestId("autopilot-active-role-colors")).toHaveTextContent(
      /Cyber Blue/i,
    );
    expect(screen.getByTestId(`autopilot-role-color-chip-${FIXTURE_ROLES[1]}`)).toBeInTheDocument();
    expect(screen.getByTestId("autopilot-active-role-colors")).toHaveTextContent(
      /\(Manual\)/,
    );
  });
});
