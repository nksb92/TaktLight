import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { timelineAudioPlayer } from "../../lib/audioEngine";
import { AutoTimelinePanel } from "../AutoTimelinePanel";
import { TimelineEditor } from "../TimelineEditor";
import { useTaktStore } from "../../store/useTaktStore";

function setupTimeline(withMusic: boolean, withLoop = false) {
  useTaktStore.setState((s) => ({
    showState: {
      ...s.showState,
      bpm: 120,
      scenes: [
        {
          id: "sc_col",
          name: "Color Bed",
          bank: "Colors",
          target_group: "all",
          priority: 10,
          fade_in_sec: 0.2,
          fade_out_sec: 0.2,
          block_refs: [],
        },
        {
          id: "sc_fx",
          name: "FX Pulse",
          bank: "HighFX",
          target_group: "all",
          priority: 10,
          fade_in_sec: 0.2,
          fade_out_sec: 0.2,
          block_refs: [],
        },
      ],
      autopilot_color_banks: ["Colors"],
      bank_energy_tiers: { HighFX: "high" },
      timelines: [
        {
          id: "tl_ui",
          name: "UI Test",
          duration_sec: 32,
          grid_offset_sec: 0,
          tempo_map: [{ at_sec: 0, bpm: 120 }],
          audio_track: null,
          loop_region_enabled: withLoop,
          loop_in_sec: withLoop ? 8 : null,
          loop_out_sec: withLoop ? 24 : null,
          tracks: withMusic
            ? [
                {
                  id: "trk_m",
                  name: "Music",
                  track_type: "music",
                  target_group: null,
                  clips: [
                    {
                      ref_block: null,
                      audio_file: "demo.wav",
                      start_sec: 0,
                      duration_sec: 32,
                      fade_in_sec: 0,
                      fade_out_sec: 0,
                      inline_fx: [],
                    },
                  ],
                },
              ]
            : [],
        },
      ],
    },
    trackEnergyByTimeline: {},
    autoTimelineReport: null,
    autoTimelineBusy: false,
  }));
}

describe("Drop 3 Phase 10: AutoTimelinePanel Component", () => {
  it("renders disabled Analyze button when no music clip exists and disables Loop Region without loop", () => {
    setupTimeline(false, false);
    render(<AutoTimelinePanel timelineId="tl_ui" onClose={vi.fn()} />);

    const analyzeBtn = screen.getByTestId("auto-timeline-analyze-btn");
    expect(analyzeBtn).toBeDisabled();

    const loopRadio = screen.getByLabelText("Loop Region Scope");
    expect(loopRadio).toBeDisabled();
  });

  it("analyzes track, detects zones, marks user_edited on tier edit, and generates auto_color & auto_fx tracks", async () => {
    setupTimeline(true, false);
    render(<AutoTimelinePanel timelineId="tl_ui" onClose={vi.fn()} />);

    const analyzeBtn = screen.getByTestId("auto-timeline-analyze-btn");
    expect(analyzeBtn).not.toBeDisabled();
    fireEvent.click(analyzeBtn);

    await waitFor(() => {
      expect(
        screen.getByTestId("auto-timeline-analysis-summary"),
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("auto-timeline-detect-zones-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("auto-zone-row-z_1")).toBeInTheDocument();
    });

    // Edit zone tier -> sets user_edited = true
    const tierSelect = screen.getByLabelText("Zone z_1 Tier");
    fireEvent.change(tierSelect, { target: { value: "high" } });

    await waitFor(() => {
      const z1 = useTaktStore
        .getState()
        .showState.timelines[0].auto_zones?.find((z) => z.id === "z_1");
      expect(z1?.tier_override).toBe("high");
      expect(z1?.user_edited).toBe(true);
    });

    // Generate in browser fallback mode
    fireEvent.click(screen.getByTestId("auto-timeline-generate-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("auto-timeline-report")).toBeInTheDocument();
    });

    const tracks = useTaktStore.getState().showState.timelines[0].tracks;
    expect(tracks.some((t) => t.id === "auto_color")).toBe(true);
    expect(tracks.some((t) => t.id === "auto_fx")).toBe(true);
  });

  it("keeps timeline Web Audio playing when TimelineEditor unmounts on tab switch and stops when transport stops", async () => {
    setupTimeline(true, false);
    const startSpy = vi.spyOn(timelineAudioPlayer, "startFrom").mockImplementation(() => {});
    const stopSpy = vi.spyOn(timelineAudioPlayer, "stop").mockImplementation(() => {});

    const { unmount } = render(<TimelineEditor timelineId="tl_ui" />);
    await act(async () => {
      await useTaktStore.getState().setTimelineTransport("tl_ui", true, 0);
    });
    expect(startSpy).toHaveBeenCalledTimes(1);
    stopSpy.mockClear();

    // Switching tabs unmounts TimelineEditor — audio must NOT be stopped
    unmount();
    expect(stopSpy).not.toHaveBeenCalled();

    // Explicitly stopping transport stops audio even while TimelineEditor is unmounted
    await act(async () => {
      await useTaktStore.getState().setTimelineTransport("tl_ui", false, 0);
    });
    expect(stopSpy).toHaveBeenCalledTimes(1);

    startSpy.mockRestore();
    stopSpy.mockRestore();
  });

  it("toggles Electronic / Song vocabulary, lists all 11 sections, and allows deleting the final zone", async () => {
    setupTimeline(true, false);
    useTaktStore.setState((s) => ({
      showState: {
        ...s.showState,
        timelines: s.showState.timelines.map((tl) => ({
          ...tl,
          auto_zones: [
            {
              id: "z_only",
              start_sec: 0,
              end_sec: 8,
              section: "verse",
              detected_tier: "low",
              tier_override: null,
              user_edited: true,
            },
          ],
        })),
      },
    }));

    render(<AutoTimelinePanel timelineId="tl_ui" onClose={vi.fn()} />);

    // Vocabulary toggle switches to Song / Band
    const vocabToggle = screen.getByTestId("auto-timeline-vocabulary-toggle");
    const songBtn = vocabToggle.querySelectorAll("button")[1];
    fireEvent.click(songBtn);
    await waitFor(() => {
      expect(
        useTaktStore.getState().showState.timelines[0].auto_settings?.vocabulary,
      ).toBe("song");
    });

    // All 11 section categories appear in the dropdown
    const secSelect = screen.getByLabelText("Zone z_only Section") as HTMLSelectElement;
    expect(secSelect.options).toHaveLength(11);
    fireEvent.change(secSelect, { target: { value: "pre_chorus" } });
    await waitFor(() => {
      expect(
        useTaktStore.getState().showState.timelines[0].auto_zones?.[0].section,
      ).toBe("pre_chorus");
    });

    // Deleting the final remaining zone clears auto_zones to []
    fireEvent.click(screen.getByLabelText("Delete zone z_only"));
    await waitFor(() => {
      expect(
        useTaktStore.getState().showState.timelines[0].auto_zones ?? [],
      ).toHaveLength(0);
    });
  });
});
