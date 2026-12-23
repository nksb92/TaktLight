import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useTaktStore } from "../../store/useTaktStore";
import { TimelineEditor } from "../TimelineEditor";

function ptr(
  target: Window | Document | Node | Element,
  type: "pointerdown" | "pointermove" | "pointerup" | "pointerleave",
  opts: MouseEventInit = {},
) {
  fireEvent(target, new MouseEvent(type, { bubbles: true, button: 0, ...opts }));
}

function seedTimelineForZonesAndHeights() {
  useTaktStore.setState((s) => ({
    showState: {
      ...s.showState,
      bpm: 120,
      timelines: [
        {
          id: "tl_enh",
          name: "Enhanced Timeline",
          duration_sec: 32,
          grid_offset_sec: 0,
          tempo_map: [{ at_sec: 0, bpm: 120 }],
          audio_track: null,
          markers: [{ id: "mk_user", time_sec: 1, label: "Cue", color: "#fff" }],
          auto_settings: {
            profile_id: null,
            seed: 1,
            excluded_tiers: [],
            scope: "full",
            track_mode: "replace_generated",
            beats_per_bar: 4,
            phrase_bars: 8,
            color_underlay: true,
            role_split: true,
            generate_markers: true,
            automation_curves: true,
            accents_enabled: false,
            accent_density: 0.5,
            snare_accents: false,
            drop_hits: true,
            vocabulary: "electronic",
          },
          auto_zones: [],
          tracks: [
            {
              id: "trk_music",
              name: "Music",
              track_type: "music",
              target_group: null,
              clips: [],
            },
            {
              id: "trk_fx",
              name: "Main FX",
              track_type: "effect",
              target_group: null,
              clips: [],
            },
          ],
        },
      ],
    },
    trackEnergyByTimeline: {},
  }));
}

describe("TimelineEditor — Interactive 4-Beat Energy Zones & Track Heights", () => {
  it("renders always-visible zone strip, creates 4-beat zone on hover '+', opens quick picker, resizes free edges, and syncs auto_mk_*", async () => {
    seedTimelineForZonesAndHeights();
    render(<TimelineEditor timelineId="tl_enh" />);

    expect(screen.getByTestId("timeline-zones-header-cell")).toBeInTheDocument();
    const strip = screen.getByTestId("timeline-auto-zones-strip");
    Object.defineProperty(strip, "getBoundingClientRect", {
      value: () => ({
        left: 0,
        top: 28,
        right: 640,
        bottom: 48,
        width: 640,
        height: 20,
      }),
    });

    // Hover around 4.5s (4-beat bar [4, 6] at 120 BPM)
    ptr(strip, "pointermove", { clientX: (4.5 / 32) * 640, clientY: 38 });
    const hoverAdd = await screen.findByTestId("timeline-zone-hover-add");
    expect(hoverAdd).toBeInTheDocument();

    // Click '+' -> opens New 4-Beat Segment picker WITHOUT creating yet, keeping 4-beat highlight visible
    fireEvent.click(hoverAdd);
    const picker = await screen.findByTestId("zone-quick-picker-popover");
    expect(picker).toBeInTheDocument();
    expect(screen.getByTestId("timeline-zone-pending-highlight")).toBeInTheDocument();
    expect(useTaktStore.getState().showState.timelines[0].auto_zones ?? []).toHaveLength(0);

    // Pick "solo" from the 11-category quick picker -> creates 4-beat zone and syncs auto_mk_*
    fireEvent.click(screen.getByTestId("zone-quick-picker-section-solo"));
    await waitFor(() => {
      const tl = useTaktStore.getState().showState.timelines[0];
      expect(tl.auto_zones).toHaveLength(1);
      expect(tl.auto_zones?.[0].section).toBe("solo");
      expect(tl.markers?.some((m) => m.id.startsWith("auto_mk_"))).toBe(true);
      expect(tl.markers?.some((m) => m.id === "mk_user")).toBe(true);
      expect(screen.queryByTestId("zone-quick-picker-popover")).not.toBeInTheDocument();
      expect(screen.queryByTestId("timeline-zone-pending-highlight")).not.toBeInTheDocument();
    });

    // Hovering over the newly created 4-beat zone suppresses '+'
    ptr(strip, "pointermove", { clientX: (5.0 / 32) * 640, clientY: 38 });
    expect(screen.queryByTestId("timeline-zone-hover-add")).not.toBeInTheDocument();

    // Clicking the existing zone band re-opens Quick-Picker; Escape closes it
    const band = screen.getByTestId("timeline-zone-band-z_1");
    fireEvent.click(band);
    expect(await screen.findByTestId("zone-quick-picker-popover")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByTestId("zone-quick-picker-popover")).not.toBeInTheDocument();
    });

    // Free-edge handles exist on both start and end of standalone zone
    const startHandle = screen.getByTestId("timeline-zone-handle-start-z_1");
    const endHandle = screen.getByTestId("timeline-zone-handle-z_1");
    expect(startHandle).toBeInTheDocument();
    expect(endHandle).toBeInTheDocument();

    // Drag right free edge out to 10s, then left free edge to 2s
    const viewport = strip.parentElement!;
    Object.defineProperty(viewport, "getBoundingClientRect", {
      value: () => ({
        left: 0,
        top: 0,
        right: 640,
        bottom: 300,
        width: 640,
        height: 300,
      }),
    });
    ptr(endHandle, "pointerdown", { clientX: (6 / 32) * 640, clientY: 38 });
    ptr(window, "pointermove", { clientX: (10 / 32) * 640, clientY: 38 });
    ptr(window, "pointerup", { clientX: (10 / 32) * 640, clientY: 38 });
    await waitFor(() => {
      expect(useTaktStore.getState().showState.timelines[0].auto_zones?.[0].end_sec).toBeCloseTo(10, 1);
    });

    ptr(startHandle, "pointerdown", { clientX: (4 / 32) * 640, clientY: 38 });
    ptr(window, "pointermove", { clientX: (2 / 32) * 640, clientY: 38 });
    ptr(window, "pointerup", { clientX: (2 / 32) * 640, clientY: 38 });
    await waitFor(() => {
      expect(useTaktStore.getState().showState.timelines[0].auto_zones?.[0].start_sec).toBeCloseTo(2, 1);
    });

    // Quick-picker tier override + delete button
    fireEvent.click(screen.getByTestId("timeline-zone-band-z_1"));
    const picker2 = await screen.findByTestId("zone-quick-picker-popover");
    fireEvent.click(picker2.querySelectorAll("button")[13]); // "high" tier button
    await waitFor(() => {
      expect(useTaktStore.getState().showState.timelines[0].auto_zones?.[0].tier_override).not.toBeUndefined();
    });
    fireEvent.click(screen.getByLabelText("Delete zone z_1"));
    await waitFor(() => {
      expect(useTaktStore.getState().showState.timelines[0].auto_zones ?? []).toHaveLength(0);
    });

    // Pointer leave clears hover preview
    ptr(strip, "pointermove", { clientX: (4.5 / 32) * 640, clientY: 38 });
    expect(await screen.findByTestId("timeline-zone-hover-add")).toBeInTheDocument();
    fireEvent.pointerLeave(strip);
    await waitFor(() => {
      expect(screen.queryByTestId("timeline-zone-hover-add")).not.toBeInTheDocument();
    });
  });

  it("classifies energy tier from trackEnergyByTimeline when creating a 4-beat zone in Song vocabulary and supports narrow floating pill", async () => {
    seedTimelineForZonesAndHeights();
    useTaktStore.setState((s) => ({
      showState: {
        ...s.showState,
        timelines: s.showState.timelines.map((tl) => ({
          ...tl,
          duration_sec: 320,
          auto_settings: { ...tl.auto_settings!, vocabulary: "song" as const },
          tracks: tl.tracks.map((tr) =>
            tr.id === "trk_music"
              ? {
                  ...tr,
                  clips: [
                    {
                      ref_block: null,
                      audio_file: "song.wav",
                      start_sec: 0,
                      duration_sec: 320,
                      fade_in_sec: 0,
                      fade_out_sec: 0,
                      inline_fx: [],
                    },
                  ],
                }
              : tr,
          ),
        })),
      },
      trackEnergyByTimeline: {
        tl_enh: {
          cache_key: "k1",
          sample_rate: 44100,
          duration_sec: 320,
          frame_hop_sec: 0.1,
          energy: Array(3200).fill(0.95),
          rms_dbfs: Array(3200).fill(-5),
          estimated_bpm: 120,
          grid_offset_sec: 0,
          downbeat_confidence: 0.9,
          phrase_offset_bars: 0,
          transients: [],
          waveform_peaks: [],
        },
      },
    }));

    render(<TimelineEditor timelineId="tl_enh" />);
    const strip = screen.getByTestId("timeline-auto-zones-strip");
    Object.defineProperty(strip, "getBoundingClientRect", {
      value: () => ({
        left: 0,
        top: 28,
        right: 640,
        bottom: 48,
        width: 640,
        height: 20,
      }),
    });

    // Zoom out so 4-beat bar renders < 18px wide -> shows floating pill
    const zoomOutBtn = screen.getByTitle(/Zoom Out/i);
    for (let i = 0; i < 6; i++) fireEvent.click(zoomOutBtn);

    // At zoomed-out scale, a 2s 4-beat bar is < 18px -> renders floating pill
    ptr(strip, "pointermove", { clientX: (10.5 / 320) * 640, clientY: 38 });
    const hoverAdd = await screen.findByTestId("timeline-zone-hover-add");
    expect(screen.getByTestId("timeline-zone-hover-add-pill")).toBeInTheDocument();

    fireEvent.click(hoverAdd);
    expect(await screen.findByTestId("timeline-zone-pending-highlight")).toBeInTheDocument();
    // Clicking Auto tier creates the zone with detected_tier ("high") and Song default section ("chorus")
    fireEvent.click(await screen.findByTestId("zone-quick-picker-tier-auto"));
    await waitFor(() => {
      const z = useTaktStore.getState().showState.timelines[0].auto_zones?.[0];
      expect(z?.detected_tier).toBe("high");
      expect(z?.section).toBe("chorus");
    });
  });

  it("renders Music tracks at 84px (1.5x) and FX tracks at 56px, supports header drag resize, dblclick reset, and context menu reset", async () => {
    seedTimelineForZonesAndHeights();
    render(<TimelineEditor timelineId="tl_enh" />);

    const musicHeader = screen.getByTestId("track-header-trk_music");
    const musicLane = screen.getByTestId("track-lane-trk_music");
    const fxHeader = screen.getByTestId("track-header-trk_fx");
    const fxLane = screen.getByTestId("track-lane-trk_fx");

    expect(musicHeader.style.height).toBe("84px");
    expect(musicLane.style.height).toBe("84px");
    expect(fxHeader.style.height).toBe("56px");
    expect(fxLane.style.height).toBe("56px");

    // Drag FX track resize handle down by +44px -> 100px
    const fxHandle = screen.getByTestId("track-resize-handle-trk_fx");
    ptr(fxHandle, "pointerdown", { button: 0, clientY: 100 });
    ptr(window, "pointermove", { clientY: 144 });
    expect(fxHeader.style.height).toBe("100px");
    expect(fxLane.style.height).toBe("100px");
    ptr(window, "pointerup", { clientY: 144 });

    await waitFor(() => {
      const fxTrack = useTaktStore
        .getState()
        .showState.timelines[0].tracks.find((t) => t.id === "trk_fx");
      expect(fxTrack?.height_px).toBe(100);
    });

    // Right-click FX track header -> Reset Track Height
    fireEvent.contextMenu(fxHeader, { clientX: 40, clientY: 100 });
    const resetOne = await screen.findByTestId("track-ctx-reset-height");
    expect(resetOne).not.toBeDisabled();
    fireEvent.click(resetOne);

    await waitFor(() => {
      const fxTrack = useTaktStore
        .getState()
        .showState.timelines[0].tracks.find((t) => t.id === "trk_fx");
      expect(fxTrack?.height_px).toBeUndefined();
      expect(fxHeader.style.height).toBe("56px");
    });

    // Resize Music track then double-click handle to reset back to 84px
    const musicHandle = screen.getByTestId("track-resize-handle-trk_music");
    ptr(musicHandle, "pointerdown", { button: 0, clientY: 50 });
    ptr(window, "pointermove", { clientY: 110 });
    ptr(window, "pointerup", { clientY: 110 });
    await waitFor(() => {
      const mTrack = useTaktStore
        .getState()
        .showState.timelines[0].tracks.find((t) => t.id === "trk_music");
      expect(mTrack?.height_px).toBe(144);
    });

    fireEvent.doubleClick(musicHandle);
    await waitFor(() => {
      const mTrack = useTaktStore
        .getState()
        .showState.timelines[0].tracks.find((t) => t.id === "trk_music");
      expect(mTrack?.height_px).toBeUndefined();
      expect(musicHeader.style.height).toBe("84px");
    });

    // Resize FX track and use Reset All Track Heights
    ptr(fxHandle, "pointerdown", { button: 0, clientY: 100 });
    ptr(window, "pointermove", { clientY: 160 });
    ptr(window, "pointerup", { clientY: 160 });
    await waitFor(() => {
      expect(
        useTaktStore
          .getState()
          .showState.timelines[0].tracks.find((t) => t.id === "trk_fx")?.height_px,
      ).toBe(116);
    });
    fireEvent.contextMenu(fxHeader, { clientX: 40, clientY: 100 });
    fireEvent.click(await screen.findByTestId("track-ctx-reset-all-heights"));
    await waitFor(() => {
      expect(
        useTaktStore
          .getState()
          .showState.timelines[0].tracks.every((t) => t.height_px == null),
      ).toBe(true);
    });
  });

  it("preserves Auto Timeline panel open state when remounting between docked and expanded timeline modes", () => {
    seedTimelineForZonesAndHeights();
    useTaktStore.setState({ timelineAutoPanelOpen: false });

    const { unmount } = render(<TimelineEditor timelineId="tl_enh" expanded={false} />);
    expect(screen.queryByTestId("auto-timeline-panel")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("timeline-auto-panel-toggle"));
    expect(screen.getByTestId("auto-timeline-panel")).toBeInTheDocument();

    // Simulate switching from normal docked timeline to expanded large timeline (unmount + remount)
    unmount();
    render(<TimelineEditor timelineId="tl_enh" expanded={true} />);
    expect(screen.getByTestId("auto-timeline-panel")).toBeInTheDocument();
  });

  it("covers deferred tier-override creation, cancel button, right-click over existing zone hover-add, and windowed waveform scroll", async () => {
    seedTimelineForZonesAndHeights();
    useTaktStore.setState((s) => ({
      showState: {
        ...s.showState,
        timelines: s.showState.timelines.map((tl) => ({
          ...tl,
          auto_zones: [
            {
              id: "z_big",
              start_sec: 0,
              end_sec: 16,
              section: "intro" as const,
              detected_tier: "low" as const,
              tier_override: null,
              user_edited: false,
            },
          ],
          tracks: tl.tracks.map((tr) =>
            tr.id === "trk_music"
              ? {
                  ...tr,
                  clips: [
                    {
                      ref_block: null,
                      audio_file: "track.wav",
                      start_sec: 0,
                      duration_sec: 32,
                      fade_in_sec: 0,
                      fade_out_sec: 0,
                      inline_fx: [],
                    },
                  ],
                }
              : tr,
          ),
        })),
      },
      audioAnalysisByClipKey: {
        "track.wav": {
          sha256: "x",
          sample_rate: 44100,
          duration_sec: 32,
          estimated_bpm: 120,
          grid_offset_sec: 0,
          transients: [
            { time_sec: 1, band: "kick" as const, strength: 0.9 },
            { time_sec: 1.5, band: "snare" as const, strength: 0.8 },
          ],
          waveform_peaks: Array.from({ length: 64 }, () => ({ min: -0.6, max: 0.6 })),
          waveform_band_peaks: Array.from({ length: 64 }, () => ({
            low: 0.5,
            mid: 0.4,
            high: 0.3,
          })),
        },
      },
    }));

    render(<TimelineEditor timelineId="tl_enh" />);

    // Exercise viewport-windowed waveform scroll path
    const scroller = screen.getByTestId("timeline-scroll-container");
    Object.defineProperty(scroller, "clientWidth", { value: 400, configurable: true });
    Object.defineProperty(scroller, "scrollLeft", { value: 120, configurable: true });
    fireEvent.scroll(scroller);

    const strip = screen.getByTestId("timeline-auto-zones-strip");
    Object.defineProperty(strip, "getBoundingClientRect", {
      value: () => ({
        left: 0,
        top: 28,
        right: 640,
        bottom: 48,
        width: 640,
        height: 20,
      }),
    });

    // Hover inside existing 16s zone (bar [4, 6]) -> right-click opens existing zone context menu
    ptr(strip, "pointermove", { clientX: (5.0 / 32) * 640, clientY: 38 });
    const hoverAdd = await screen.findByTestId("timeline-zone-hover-add");
    fireEvent.contextMenu(hoverAdd, { clientX: 120, clientY: 38 });
    expect(await screen.findByTestId("zone-context-menu-z_big")).toBeInTheDocument();

    // Left-click -> opens New 4-Beat Segment popover -> click '×' cancel button
    fireEvent.click(hoverAdd);
    expect(await screen.findByTestId("zone-quick-picker-popover")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Cancel new energy segment"));
    await waitFor(() => {
      expect(screen.queryByTestId("zone-quick-picker-popover")).not.toBeInTheDocument();
    });

    // Re-open -> click explicit "high" tier button -> creates punched-in zone with tier_override = "high"
    ptr(strip, "pointermove", { clientX: (5.0 / 32) * 640, clientY: 38 });
    fireEvent.click(await screen.findByTestId("timeline-zone-hover-add"));
    fireEvent.click(await screen.findByTestId("zone-quick-picker-tier-high"));
    await waitFor(() => {
      const zs = useTaktStore.getState().showState.timelines[0].auto_zones ?? [];
      expect(zs.some((z) => z.tier_override === "high")).toBe(true);
    });
  });
});
