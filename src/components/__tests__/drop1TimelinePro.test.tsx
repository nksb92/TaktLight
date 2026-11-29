import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AutomationCurveDef, ClipDef, TimelineDef } from "../../lib/mixerLogic";
import { useTaktStore } from "../../store/useTaktStore";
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
    expect(screen.getByText(/No Effect Clip Selected/i)).toBeInTheDocument();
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
    fireEvent.click(screen.getByText("Ease 3→0.5x"));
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
});
