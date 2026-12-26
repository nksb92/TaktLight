import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AutomationCurveDef, ClipDef, TimelineDef } from "../../lib/mixerLogic";
import { useTaktStore } from "../../store/useTaktStore";
import { seedTestFixturesInStore, TEST_TUBE_8SEG_ID } from "../../test/testFixtures";
import { ClipAutomationDrawer } from "../ClipAutomationDrawer";
import { FixtureGrid2D } from "../FixtureGrid2D";
import { TimelineEditor } from "../TimelineEditor";

function seedDrop1Timeline(): TimelineDef {
  const tl: TimelineDef = {
    id: "tl_drop1",
    name: "Drop 1 Show",
    duration_sec: 32,
    grid_offset_sec: 0,
    tempo_map: [{ at_sec: 0, bpm: 120 }],
    audio_track: null,
    loop_timeline: false,
    loop_region_enabled: false,
    loop_in_sec: null,
    loop_out_sec: null,
    markers: [],
    tracks: [
      {
        id: "trk_fx",
        name: "FX Track",
        track_type: "effect",
        target_group: "all",
        clips: [
          {
            ref_block: "blk_sweep",
            start_sec: 2.0,
            duration_sec: 4.0,
            fade_in_sec: 0,
            fade_out_sec: 0,
            inline_fx: [],
            automation_curves: [],
          },
        ],
      },
    ],
  };

  useTaktStore.setState((s) => ({
    ...s,
    activeTimelineId: tl.id,
    timelinePlaying: false,
    timelinePlayheadSec: 3.0,
    timelineTimeUnit: "beats",
    selectedTimelineClip: null,
    timelineAutomationDrawerOpen: false,
    timelineAutomationTarget: "speed",
    shaderGizmoActive: false,
    lastAutoGizmoBlockId: null,
    showState: {
      ...s.showState,
      bpm: 120,
      fx_library: [
        {
          id: "blk_sweep",
          name: "Amber Sweep",
          target_group: "all",
          duration_beats: 8,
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
              spatial_freq: 1,
              color_width: 1,
              gradient: 1,
              grayscale: false,
              inline_colors: ["#FF0000", "#0000FF"],
              value_stops: [],
              direction_deg: 0,
              center_x: 0.5,
              center_y: 0.5,
            },
          ],
        },
      ],
      timelines: [tl],
    },
  }));
  return tl;
}

describe("Drop 1: Timeline Pro UI & Regression Tests", () => {
  beforeEach(() => {
    if (typeof window.PointerEvent === "undefined") {
      (window as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent =
        MouseEvent;
    }
    seedDrop1Timeline();
  });

  it("ClipAutomationDrawer renders general empty state, respects beats vs seconds, guards duplicate double-click, and edits Bezier curves", () => {
    let currentCurves: AutomationCurveDef[] = [];
    const onUpdate = vi.fn((next: AutomationCurveDef[]) => {
      currentCurves = next;
    });
    const onTargetChange = vi.fn();
    const onClose = vi.fn();

    // 1. General open mode with no clip selected
    const { rerender } = render(
      <ClipAutomationDrawer
        clip={null}
        clipLabel=""
        target="speed"
        onTargetChange={onTargetChange}
        onUpdateCurves={onUpdate}
        onClose={onClose}
        bpm={120}
        timeUnit="beats"
      />,
    );
    expect(screen.getByText(/No Clip Selected/i)).toBeInTheDocument();
    expect(screen.getByTestId("automation-add-keyframe")).toBeDisabled();

    // 2. With effect clip selected in Beats mode
    const baseClip: ClipDef = {
      ref_block: "blk_sweep",
      start_sec: 2.0,
      duration_sec: 4.0,
      fade_in_sec: 0,
      fade_out_sec: 0,
      inline_fx: [],
      automation_curves: [],
    };
    rerender(
      <ClipAutomationDrawer
        clip={baseClip}
        clipLabel="Amber Sweep"
        target="speed"
        onTargetChange={onTargetChange}
        onUpdateCurves={onUpdate}
        onClose={onClose}
        playheadSec={3.0}
        bpm={120}
        timeUnit="beats"
      />,
    );

    // X-axis ticks show beats (e.g. "0b"), playhead line is visible inside clip
    expect(screen.getByText("0b")).toBeInTheDocument();
    const playheadLine = screen.getByTestId("automation-playhead-line");
    expect(playheadLine.style.display).not.toBe("none");

    // Apply Build preset -> creates 2 keyframes
    fireEvent.click(screen.getByTestId("automation-preset-build"));
    expect(onUpdate).toHaveBeenCalled();
    expect(currentCurves[0].keyframes).toHaveLength(2);

    // Rerender with updated curves in Beats mode -> Beat input label present
    rerender(
      <ClipAutomationDrawer
        clip={{ ...baseClip, automation_curves: currentCurves }}
        clipLabel="Amber Sweep"
        target="speed"
        onTargetChange={onTargetChange}
        onUpdateCurves={onUpdate}
        onClose={onClose}
        playheadSec={3.0}
        bpm={120}
        timeUnit="beats"
      />,
    );
    expect(screen.getByText("Beat")).toBeInTheDocument();

    // Double-clicking an existing keyframe does NOT add a duplicate point
    const prevCalls = onUpdate.mock.calls.length;
    fireEvent.doubleClick(screen.getByTestId("automation-kf-0"));
    expect(onUpdate.mock.calls.length).toBe(prevCalls);

    // Switch interpolation to Bezier & edit numeric value & time
    fireEvent.change(screen.getByTestId("automation-kf-interp-select"), {
      target: { value: "bezier" },
    });
    expect(currentCurves[0].keyframes[0].interpolation).toBe("bezier");
    expect(currentCurves[0].keyframes[0].out_handle).toBeDefined();

    fireEvent.change(screen.getByTestId("automation-kf-time-input"), {
      target: { value: "1" },
    });
    expect(currentCurves[0].keyframes[0].time_sec).toBeCloseTo(0.5, 2);

    fireEvent.change(screen.getByTestId("automation-kf-value-input"), {
      target: { value: "2.5" },
    });
    expect(currentCurves[0].keyframes[0].value).toBeCloseTo(2.5, 2);

    // Rerender with Bezier curve to exercise Bezier handle & keyframe pointer dragging
    rerender(
      <ClipAutomationDrawer
        clip={{ ...baseClip, automation_curves: currentCurves }}
        clipLabel="Amber Sweep"
        target="speed"
        onTargetChange={onTargetChange}
        onUpdateCurves={onUpdate}
        onClose={onClose}
        playheadSec={3.0}
        bpm={120}
        timeUnit="beats"
      />,
    );
    const svg = screen.getByTestId("automation-curve-svg");
    fireEvent.pointerDown(screen.getByTestId("automation-kf-0"), { clientX: 60, clientY: 80 });
    fireEvent.pointerMove(svg, { clientX: 80, clientY: 60 });
    fireEvent.pointerUp(svg);

    // Double-click empty area on canvas + click "+ Keyframe" button
    fireEvent.doubleClick(svg, { clientX: 200, clientY: 90 });
    fireEvent.click(screen.getByTestId("automation-add-keyframe"));

    // Remaining speed presets
    fireEvent.click(screen.getByTestId("automation-preset-ease"));
    fireEvent.click(screen.getByText("Freeze Dip"));

    // Right-click keyframe deletes it
    fireEvent.contextMenu(screen.getByTestId("automation-kf-0"));

    // Delete keyframe & Clear curve
    fireEvent.click(screen.getByTestId("automation-delete-kf"));
    fireEvent.click(screen.getByTestId("automation-clear-curve"));
    expect(currentCurves).toHaveLength(0);

    // Tab switching & Dimmer presets in seconds mode -> shows "0s"
    fireEvent.click(screen.getByTestId("automation-tab-dimmer"));
    expect(onTargetChange).toHaveBeenCalledWith("dimmer");
    rerender(
      <ClipAutomationDrawer
        clip={{ ...baseClip, automation_curves: currentCurves }}
        clipLabel="Amber Sweep"
        target="dimmer"
        onTargetChange={onTargetChange}
        onUpdateCurves={onUpdate}
        onClose={onClose}
        bpm={120}
        timeUnit="seconds"
      />,
    );
    expect(screen.getByText("0s")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("automation-preset-swell"));
    expect(currentCurves[0].target).toBe("dimmer");
    expect(currentCurves[0].keyframes).toHaveLength(3);
    fireEvent.click(screen.getByText("Ramp In"));
    fireEvent.click(screen.getByText("Mid Duck"));
    fireEvent.click(screen.getByTestId("automation-close-drawer"));
    expect(onClose).toHaveBeenCalled();
  });

  it("TimelineEditor supports always-on Curves tool, clip right-click menu, A/B loop brackets, section markers, and expanded fullscreen inspector", async () => {
    render(<TimelineEditor timelineId="tl_drop1" expanded />);

    // 1. Expanded fullscreen inspector sidebar is visible and toggleable
    expect(screen.getByTestId("timeline-expanded-inspector-sidebar")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("timeline-expanded-inspector-toggle"));
    expect(screen.queryByTestId("timeline-expanded-inspector-sidebar")).not.toBeInTheDocument();

    // 2. Curves toolbar button is always enabled even with no clip selected
    const curvesBtn = screen.getByTestId("timeline-curves-drawer-toggle");
    expect(curvesBtn).not.toBeDisabled();
    fireEvent.click(curvesBtn);
    expect(screen.getByTestId("clip-automation-drawer")).toBeInTheDocument();

    // 3. Right-click on effect clip opens context menu -> Edit Dimmer Curve switches target
    const clipEl = screen.getByTestId("timeline-clip-trk_fx-0");
    fireEvent.contextMenu(clipEl, { clientX: 120, clientY: 120 });
    expect(screen.getByTestId("clip-context-menu-trk_fx-0")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("clip-ctx-dimmer-curve"));
    expect(useTaktStore.getState().timelineAutomationTarget).toBe("dimmer");
    expect(useTaktStore.getState().timelineAutomationDrawerOpen).toBe(true);

    // 4. A/B Loop Region via I and O keyboard shortcuts + bracket rendering + Clear
    await act(async () => {
      fireEvent.keyDown(window, { key: "i" });
    });
    await waitFor(() => {
      const tl = useTaktStore.getState().showState.timelines[0];
      expect(tl.loop_region_enabled).toBe(true);
      expect(tl.loop_in_sec).toBeCloseTo(3.0, 2);
    });
    expect(screen.getByTestId("timeline-loop-region-bracket")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("timeline-tools-popover-btn"));
    fireEvent.click(screen.getByTestId("timeline-loop-clear"));
    await waitFor(() => {
      expect(useTaktStore.getState().showState.timelines[0].loop_region_enabled).toBe(false);
    });

    // 5. Section Markers via Tools popover preset & M hotkey + [ / ] jump + right-click delete
    fireEvent.click(screen.getByTestId("timeline-marker-preset-drop"));
    await waitFor(() => {
      const markers = useTaktStore.getState().showState.timelines[0].markers ?? [];
      expect(markers).toHaveLength(1);
      expect(markers[0].label).toBe("Drop");
    });

    // Add a second marker at 8s by moving playhead and pressing M
    await act(async () => {
      useTaktStore.setState({ timelinePlayheadSec: 8.0 });
    });
    await act(async () => {
      fireEvent.keyDown(window, { key: "m" });
    });
    await waitFor(() => {
      expect(useTaktStore.getState().showState.timelines[0].markers).toHaveLength(2);
    });

    // Press '[' to jump back to previous marker (3.0s)
    await act(async () => {
      fireEvent.keyDown(window, { key: "[" });
    });
    await waitFor(() => {
      expect(useTaktStore.getState().timelinePlayheadSec).toBeCloseTo(3.0, 1);
    });

    // Right-click first marker flag deletes it
    const firstId = useTaktStore.getState().showState.timelines[0].markers![0].id;
    fireEvent.contextMenu(screen.getByTestId(`timeline-marker-flag-${firstId}`));
    await waitFor(() => {
      expect(useTaktStore.getState().showState.timelines[0].markers).toHaveLength(1);
    });
  });

  it("FixtureGrid2D preserves user gizmo toggle state across fullscreen unmount/remount", async () => {
    useTaktStore.setState({
      activeShaderGizmoBlockId: "blk_sweep",
      shaderGizmoActive: false,
      lastAutoGizmoBlockId: null,
    });

    const { unmount } = render(<FixtureGrid2D hideUndoRedo compact />);
    // Initial selection of a spatial shader block auto-enables gizmo once
    await waitFor(() => {
      expect(useTaktStore.getState().shaderGizmoActive).toBe(true);
    });

    // User turns gizmo OFF
    await act(async () => {
      useTaktStore.getState().setShaderGizmoActive(false);
    });
    expect(useTaktStore.getState().shaderGizmoActive).toBe(false);

    // Unmount and remount (simulating fullscreen timeline layout switch)
    unmount();
    render(<FixtureGrid2D hideUndoRedo compact />);

    // Gizmo must STAY off!
    expect(useTaktStore.getState().shaderGizmoActive).toBe(false);
  });

  it("supports DaVinci Resolve-style non-overlapping timeline crossfades between abutting clips", async () => {
    seedTestFixturesInStore();
    const state = useTaktStore.getState();
    await state.patchFixtures(
      TEST_TUBE_8SEG_ID,
      "34ch Pixel Mode",
      "Tube 1",
      1,
      1,
      1,
    );
    await state.upsertFxBlock({
      id: "blk_red_solid",
      name: "Red Solid",
      target_group: "all",
      duration_beats: 4,
      duration_sec: null,
      loop_block: true,
      elements: [
        {
          kind: "static_trait",
          trait: "dimmer",
          op: "htp",
          value_start: 1,
          value_end: 1,
          palette_ref: null,
          order: null,
        },
        {
          kind: "static_trait",
          trait: "color",
          op: "ltp",
          hex_start: "#FF0000",
          hex_end: "#FF0000",
          value_start: null,
          value_end: null,
          palette_ref: null,
          order: null,
        },
      ],
    });
    await state.upsertFxBlock({
      id: "blk_blue_solid",
      name: "Blue Solid",
      target_group: "all",
      duration_beats: 4,
      duration_sec: null,
      loop_block: true,
      elements: [
        {
          kind: "static_trait",
          trait: "dimmer",
          op: "htp",
          value_start: 1,
          value_end: 1,
          palette_ref: null,
          order: null,
        },
        {
          kind: "static_trait",
          trait: "color",
          op: "ltp",
          hex_start: "#0000FF",
          hex_end: "#0000FF",
          value_start: null,
          value_end: null,
          palette_ref: null,
          order: null,
        },
      ],
    });

    await state.upsertTimeline({
      id: "tl_xfade_ui",
      name: "Resolve Xfade",
      duration_sec: 16,
      grid_offset_sec: 0,
      tempo_map: [{ at_sec: 0, bpm: 120 }],
      audio_track: null,
      tracks: [
        {
          id: "trk_xf",
          name: "FX 1",
          track_type: "effect",
          target_group: "all",
          clips: [
            {
              ref_block: "blk_red_solid",
              start_sec: 0,
              duration_sec: 4,
              fade_in_sec: 0,
              fade_out_sec: 0,
              inline_fx: [],
            },
            {
              ref_block: "blk_blue_solid",
              start_sec: 4,
              duration_sec: 4,
              fade_in_sec: 0,
              fade_out_sec: 0,
              inline_fx: [],
            },
          ],
        },
      ],
    });

    render(<TimelineEditor timelineId="tl_xfade_ui" expanded />);

    // 1. Abutting cut seam renders between clips 0 and 1 with zero overlap
    const seam = screen.getByTestId("clip-seam-trk_xf-1");
    expect(seam).toBeInTheDocument();

    // 2. Double-clicking seam creates a centered crossfade without changing clip start/duration
    //    and selects the crossfade independently (not tied to either clip!)
    await act(async () => {
      fireEvent.doubleClick(seam);
    });
    const transEl = await screen.findByTestId("clip-transition-trk_xf-1");
    expect(transEl).toBeInTheDocument();
    expect(transEl).toHaveClass("cursor-col-resize");
    expect(transEl).toHaveClass("-translate-x-1/2");
    expect(parseFloat(transEl.style.left)).toBeCloseTo((4 / 32) * 100, 2);
    expect(
      screen.getByTestId("transition-resize-left-trk_xf-1"),
    ).toHaveClass("cursor-ew-resize");
    expect(
      screen.getByTestId("transition-resize-right-trk_xf-1"),
    ).toHaveClass("cursor-ew-resize");

    expect(useTaktStore.getState().selectedTimelineClip).toBeNull();
    expect(useTaktStore.getState().selectedTimelineTransition).toEqual({
      trackId: "trk_xf",
      clipIndex: 1,
    });
    expect(screen.getByTestId("transition-inspector")).toBeInTheDocument();
    expect(screen.queryByTestId("selected-clip-inspector")).not.toBeInTheDocument();

    const tlAfterAdd = useTaktStore
      .getState()
      .showState.timelines.find((t) => t.id === "tl_xfade_ui")!;
    expect(tlAfterAdd.tracks[0].clips[0].start_sec).toBe(0);
    expect(tlAfterAdd.tracks[0].clips[0].duration_sec).toBe(4);
    expect(tlAfterAdd.tracks[0].clips[1].start_sec).toBe(4);
    expect(tlAfterAdd.tracks[0].clips[1].transition_in_sec).toBeGreaterThan(0);

    // Selecting a clip opens Clip Inspector WITHOUT crossfade fields
    fireEvent.click(screen.getByTestId("timeline-clip-trk_xf-1"));
    expect(screen.getByTestId("selected-clip-inspector")).toBeInTheDocument();
    expect(screen.queryByTestId("transition-inspector")).not.toBeInTheDocument();
    expect(screen.queryByTestId("transition-duration-input")).not.toBeInTheDocument();

    // Clicking the crossfade re-opens its dedicated Transition Inspector
    fireEvent.click(screen.getByTestId("clip-transition-trk_xf-1"));
    expect(screen.getByTestId("transition-inspector")).toBeInTheDocument();
    expect(useTaktStore.getState().selectedTimelineClip).toBeNull();

    // 3. Edit Crossfade duration (2s) via dedicated Transition Inspector and verify XML round-trip
    await act(async () => {
      useTaktStore.setState({ timelineTimeUnit: "seconds" });
    });
    const xfadeDurInput = screen.getByTestId("transition-duration-input");
    await act(async () => {
      fireEvent.change(xfadeDurInput, { target: { value: "2" } });
    });
    const tl2 = useTaktStore
      .getState()
      .showState.timelines.find((t) => t.id === "tl_xfade_ui")!;
    expect(tl2.tracks[0].clips[1].transition_in_sec).toBeCloseTo(2, 2);

    const xml = await useTaktStore.getState().exportShowXml();
    expect(xml).toContain('transition_in_sec="2"');

    // 4. Live simulation at cut (t = 4.0s) blends Red & Blue with zero dimmer dip
    await act(async () => {
      await useTaktStore.getState().setTimelineTransport("tl_xfade_ui", false, 4.0);
    });
    const rgbd = useTaktStore.getState().cellPreviewRgbd;
    expect(rgbd[0]).toBeGreaterThan(100); // Red present
    expect(rgbd[2]).toBeGreaterThan(100); // Blue present
    expect(rgbd[3]).toBeGreaterThan(240); // Dimmer stays full (~255)

    // 5. Adjust Fade Start in Transition Inspector (from 3.0s -> 2.0s) rolls the cut point to 3.0s
    const fadeStartInput = screen.getByTestId("transition-start-input");
    await act(async () => {
      fireEvent.change(fadeStartInput, { target: { value: "2" } });
    });
    const tlRolledInput = useTaktStore
      .getState()
      .showState.timelines.find((t) => t.id === "tl_xfade_ui")!;
    expect(tlRolledInput.tracks[0].clips[0].duration_sec).toBeCloseTo(3, 2);
    expect(tlRolledInput.tracks[0].clips[1].start_sec).toBeCloseTo(3, 2);
    expect(tlRolledInput.tracks[0].clips[1].duration_sec).toBeCloseTo(5, 2);
    expect(tlRolledInput.tracks[0].clips[1].transition_in_sec).toBeCloseTo(2, 2);

    // 6. Dragging the crossfade body right rolls the cutting point between both clips
    const transBody = screen.getByTestId("clip-transition-trk_xf-1");
    await act(async () => {
      fireEvent.pointerDown(transBody, { clientX: 100, button: 0 });
    });
    await act(async () => {
      fireEvent.pointerMove(window, { clientX: 148 });
      fireEvent.pointerUp(window);
    });
    const tlRolledDrag = useTaktStore
      .getState()
      .showState.timelines.find((t) => t.id === "tl_xfade_ui")!;
    expect(tlRolledDrag.tracks[0].clips[0].duration_sec).toBeGreaterThan(3.5);
    expect(tlRolledDrag.tracks[0].clips[1].start_sec).toBeCloseTo(
      tlRolledDrag.tracks[0].clips[0].duration_sec,
      3,
    );
    expect(
      tlRolledDrag.tracks[0].clips[0].duration_sec +
        tlRolledDrag.tracks[0].clips[1].duration_sec,
    ).toBeCloseTo(8, 3);
    expect(tlRolledDrag.tracks[0].clips[1].transition_in_sec).toBeCloseTo(2, 2);

    // 7. Pressing Delete while transition is selected removes ONLY the transition (keeps both clips!)
    await act(async () => {
      fireEvent.keyDown(window, { key: "Delete" });
    });
    const tlAfterDel = useTaktStore
      .getState()
      .showState.timelines.find((t) => t.id === "tl_xfade_ui")!;
    expect(tlAfterDel.tracks[0].clips).toHaveLength(2);
    expect(tlAfterDel.tracks[0].clips[1].transition_in_sec ?? 0).toBe(0);
    const seamAfterDel = screen.getByTestId("clip-seam-trk_xf-1");
    expect(seamAfterDel).toBeInTheDocument();

    // 8. Dragging the bare cut seam (no transition) also rolls the cutting point
    const cutBeforeSeamDrag = tlAfterDel.tracks[0].clips[1].start_sec;
    await act(async () => {
      fireEvent.pointerDown(seamAfterDel, { clientX: 200, button: 0 });
    });
    await act(async () => {
      fireEvent.pointerMove(window, { clientX: 152 });
      fireEvent.pointerUp(window);
    });
    const tlAfterSeamDrag = useTaktStore
      .getState()
      .showState.timelines.find((t) => t.id === "tl_xfade_ui")!;
    expect(tlAfterSeamDrag.tracks[0].clips[1].start_sec).toBeLessThan(
      cutBeforeSeamDrag - 0.5,
    );
    expect(tlAfterSeamDrag.tracks[0].clips[0].duration_sec).toBeCloseTo(
      tlAfterSeamDrag.tracks[0].clips[1].start_sec,
      3,
    );

    // 9. Dragging clip fade-in & fade-out handles repositions the handles to the fade boundary
    const fadeInHandle = screen.getByTestId("clip-fade-in-trk_xf-0");
    const fadeOutHandle = screen.getByTestId("clip-fade-out-trk_xf-1");
    expect(fadeInHandle.style.left).toBe("8px");
    expect(fadeOutHandle.style.right).toBe("8px");
    await act(async () => {
      fireEvent.pointerDown(fadeInHandle, { clientX: 100, button: 0 });
    });
    await act(async () => {
      fireEvent.pointerMove(window, { clientX: 124 }); // +1.0s fade in
      fireEvent.pointerUp(window);
    });
    await act(async () => {
      fireEvent.pointerDown(fadeOutHandle, { clientX: 200, button: 0 });
    });
    await act(async () => {
      fireEvent.pointerMove(window, { clientX: 176 }); // +1.0s fade out
      fireEvent.pointerUp(window);
    });
    expect(screen.getByTestId("clip-fade-in-trk_xf-0").style.left).toContain("%");
    expect(screen.getByTestId("clip-fade-out-trk_xf-1").style.right).toContain("%");
  });
});
