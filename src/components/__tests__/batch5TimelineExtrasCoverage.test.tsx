import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TimelineEditor } from "../TimelineEditor";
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

function seedRichTimeline() {
  useTaktStore.setState((s) => ({
    activeTimelineId: "tl_extra",
    timelinePlayheadSec: 4,
    timelinePlaying: false,
    audioAnalyses: {
      "beat.wav": {
        audio_file: "beat.wav",
        duration_sec: 16,
        sample_rate: 44100,
        bpm_estimate: 120,
        peaks: Array.from({ length: 64 }, (_, i) => (i % 4 === 0 ? 0.9 : 0.3)),
        transients: [
          { time_sec: 1.0, band: "kick", strength: 0.9 },
          { time_sec: 1.5, band: "snare", strength: 0.8 },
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
          id: "blk_a",
          name: "Block A",
          target_group: "all",
          duration_beats: 4,
          loop_block: true,
          elements: [],
        },
        {
          id: "blk_b",
          name: "Block B",
          target_group: "all",
          duration_beats: 4,
          loop_block: true,
          elements: [],
        },
      ],
      timelines: [
        {
          id: "tl_extra",
          name: "Extra Coverage TL",
          duration_sec: 16,
          grid_offset_sec: 0,
          tempo_map: [{ at_sec: 0, bpm: 120 }],
          audio_track: null,
          loop_region_enabled: true,
          loop_in_sec: 2,
          loop_out_sec: 10,
          auto_zones: [
            {
              id: "z1",
              start_sec: 0,
              end_sec: 8,
              section: "intro",
              energy_tier: "low",
              detected_tier: "low",
              label: "Intro",
              user_edited: false,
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
          tracks: [
            {
              id: "trk_music",
              name: "Music",
              track_type: "music",
              target_group: null,
              clips: [
                {
                  ref_block: null,
                  audio_file: "beat.wav",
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
              name: "FX Track",
              track_type: "effect",
              target_group: "all",
              clips: [
                {
                  ref_block: "blk_a",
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
                        { time_sec: 0, value: 0.5, interpolation: "linear" },
                        { time_sec: 4, value: 2.0, interpolation: "linear" },
                      ],
                    },
                    {
                      target: "dimmer",
                      keyframes: [
                        { time_sec: 0, value: 0.2, interpolation: "linear" },
                        { time_sec: 4, value: 1.0, interpolation: "linear" },
                      ],
                    },
                  ],
                },
                {
                  ref_block: "blk_b",
                  audio_file: null,
                  start_sec: 4,
                  duration_sec: 4,
                  fade_in_sec: 0,
                  fade_out_sec: 0,
                  transition_in_sec: 1.0,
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
}

describe("Batch 5 Coverage — TimelineEditor Extras", () => {
  const initialSnapshot = structuredClone(useTaktStore.getState().showState);

  beforeEach(() => {
    useTaktStore.setState({
      showState: structuredClone(initialSnapshot),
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

  it("covers auto-zones strip, boundary drag, and zone context menu actions", () => {
    seedRichTimeline();
    const updateZonesSpy = vi
      .spyOn(useTaktStore.getState(), "updateAutoZones")
      .mockResolvedValue();

    render(<TimelineEditor />);

    expect(screen.getByTestId("timeline-auto-zones-strip")).toBeInTheDocument();

    // Drag zone boundary handle
    const handle = screen.getByTestId("timeline-zone-handle-z1");
    fireEvent.pointerDown(handle, { clientX: 400, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 450, clientY: 10 });
    fireEvent.pointerUp(window, { clientX: 450, clientY: 10 });
    expect(updateZonesSpy).toHaveBeenCalled();

    // Right-click zone band -> Split here
    const band = screen.getByTestId("timeline-zone-band-z1");
    fireEvent.contextMenu(band, { clientX: 200, clientY: 10 });
    expect(screen.getByTestId("zone-context-menu-z1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Split here$/i }));

    // Re-open -> Merge with next
    fireEvent.contextMenu(band, { clientX: 200, clientY: 10 });
    fireEvent.click(screen.getByRole("button", { name: /^Merge with next$/i }));

    // Re-open -> change section & energy tier
    fireEvent.contextMenu(band, { clientX: 200, clientY: 10 });
    const ctxMenu = screen.getByTestId("zone-context-menu-z1");
    const buildBtn = Array.from(ctxMenu.querySelectorAll("button")).find((b) =>
      /Build/i.test(b.textContent ?? ""),
    );
    if (buildBtn) fireEvent.click(buildBtn);

    fireEvent.contextMenu(band, { clientX: 200, clientY: 10 });
    const ctxMenu2 = screen.getByTestId("zone-context-menu-z1");
    const medBtn = Array.from(ctxMenu2.querySelectorAll("button")).find((b) =>
      /Medium/i.test(b.textContent ?? ""),
    );
    if (medBtn) fireEvent.click(medBtn);

    // Re-open -> Delete
    fireEvent.contextMenu(band, { clientX: 200, clientY: 10 });
    fireEvent.click(screen.getByRole("button", { name: /^Delete$/i }));
    expect(updateZonesSpy.mock.calls.length).toBeGreaterThanOrEqual(4);
  });

  it("covers crossfade transition handles, context menu presets/remove, and T shortcut", () => {
    seedRichTimeline();
    render(<TimelineEditor />);

    // Right-click transition badge -> apply preset
    const badge = screen.getByTestId("clip-transition-trk_fx-1");
    fireEvent.contextMenu(badge, { clientX: 210, clientY: 80 });
    expect(screen.getByTestId("transition-context-menu-trk_fx-1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Crossfade 2\.0s/i }));

    // Drag left & right transition resize handles (use mouseMove/mouseUp for finite clientX in jsdom)
    const leftHandle = screen.getByTestId("transition-resize-left-trk_fx-1");
    act(() => {
      fireEvent.pointerDown(leftHandle, { button: 0, clientX: 180, clientY: 80 });
    });
    act(() => {
      fireEvent.mouseMove(window, { clientX: 175, clientY: 80 });
    });
    act(() => {
      fireEvent.mouseUp(window, { clientX: 175, clientY: 80 });
    });

    act(() => {
      seedRichTimeline();
    });
    const rightHandle = screen.getByTestId("transition-resize-right-trk_fx-1");
    act(() => {
      fireEvent.pointerDown(rightHandle, { button: 0, clientX: 220, clientY: 80 });
    });
    act(() => {
      fireEvent.mouseMove(window, { clientX: 225, clientY: 80 });
    });
    act(() => {
      fireEvent.mouseUp(window, { clientX: 225, clientY: 80 });
    });

    // Press T while transition is selected to remove it
    fireEvent.keyDown(window, { key: "t" });

    // Re-seed transition and remove via context menu
    act(() => {
      seedRichTimeline();
    });
    const badge2 = screen.getByTestId("clip-transition-trk_fx-1");
    fireEvent.contextMenu(badge2, { clientX: 210, clientY: 80 });
    fireEvent.click(screen.getByTestId("transition-ctx-remove"));
  });

  it("covers loop region In/Out drag handles, I/O shortcuts, and kicks popover outside click", () => {
    seedRichTimeline();
    render(<TimelineEditor />);

    // Drag loop In and Out handles
    const inHandle = screen.getByTestId("timeline-loop-handle-in");
    fireEvent.pointerDown(inHandle, { button: 0, clientX: 100, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 150, clientY: 10 });
    fireEvent.pointerUp(window, { clientX: 150, clientY: 10 });

    const outHandle = screen.getByTestId("timeline-loop-handle-out");
    fireEvent.pointerDown(outHandle, { button: 0, clientX: 500, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 600, clientY: 10 });
    fireEvent.pointerUp(window, { clientX: 600, clientY: 10 });

    // I / O keyboard shortcuts for loop In / Out
    fireEvent.keyDown(window, { key: "i" });
    fireEvent.keyDown(window, { key: "o" });

    // Open Kicks popover and click outside to close
    fireEvent.click(screen.getByTestId("timeline-auto-place-kicks-btn"));
    expect(screen.getByTestId("timeline-kicks-popover")).toBeInTheDocument();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByTestId("timeline-kicks-popover")).not.toBeInTheDocument();
  });
});
