import { describe, expect, it } from "vitest";
import {
  buildBeatGrid,
  moveZoneBoundary,
  splitZone,
} from "../../lib/autoTimelineLogic";
import { useTaktStore } from "../useTaktStore";

function seedAutoTimelineShow() {
  useTaktStore.setState((s) => ({
    showState: {
      ...s.showState,
      bpm: 120,
      scenes: [
        {
          id: "sc_col",
          name: "Warm Bed",
          bank: "Colors",
          target_group: "all",
          priority: 10,
          fade_in_sec: 0.2,
          fade_out_sec: 0.2,
          block_refs: [],
        },
        {
          id: "sc_fx",
          name: "Pulse FX",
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
          id: "tl_auto",
          name: "Song",
          duration_sec: 32,
          grid_offset_sec: 0,
          tempo_map: [
            { at_sec: 0, bpm: 120 },
            { at_sec: 16, bpm: 140 },
          ],
          audio_track: null,
          tracks: [
            {
              id: "trk_music",
              name: "Music",
              track_type: "music",
              target_group: null,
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
            },
          ],
        },
      ],
    },
    audioAnalysisByTimeline: {
      tl_auto: {
        sha256: "abc",
        sample_rate: 44100,
        duration_sec: 32,
        estimated_bpm: 120,
        grid_offset_sec: 0,
        transients: [],
        waveform_peaks: Array.from({ length: 320 }, (_, i) => {
          const amp = i < 160 ? 0.2 : 0.95;
          return { min: -amp, max: amp };
        }),
      },
    },
    trackEnergyByTimeline: {},
    _simUndo: [],
    _simRedo: [],
    canUndo: false,
    canRedo: false,
  }));
}

describe("Drop 3 Phase 9: useTaktStore Auto Timeline Actions (Browser Fallback)", () => {
  it("fallback analysis produces ceil(duration / 0.1) frames", async () => {
    seedAutoTimelineShow();
    const res = await useTaktStore.getState().analyzeTrackEnergy("tl_auto");
    expect(res).not.toBeNull();
    expect(res!.energy.length).toBe(Math.ceil(32 / 0.1));
    expect(useTaktStore.getState().trackEnergyByTimeline.tl_auto).toEqual(res);
  });

  it("detectAutoZones writes zones and is undoable", async () => {
    seedAutoTimelineShow();
    await useTaktStore.getState().analyzeTrackEnergy("tl_auto");
    const zones = await useTaktStore.getState().detectAutoZones("tl_auto");
    expect(zones.length).toBeGreaterThan(0);
    expect(
      useTaktStore.getState().showState.timelines[0].auto_zones?.length,
    ).toBe(zones.length);

    await useTaktStore.getState().undoShow();
    expect(
      useTaktStore.getState().showState.timelines[0].auto_zones ?? [],
    ).toHaveLength(0);
  });

  it("generateAutoTimeline fallback adds auto_color and auto_fx clips with one undo entry", async () => {
    seedAutoTimelineShow();
    await useTaktStore.getState().analyzeTrackEnergy("tl_auto");
    await useTaktStore.getState().detectAutoZones("tl_auto");
    const undoBefore = useTaktStore.getState()._simUndo.length;

    const report = await useTaktStore.getState().generateAutoTimeline("tl_auto");
    expect(report).not.toBeNull();
    expect(report!.clips_created).toBeGreaterThan(0);
    expect(useTaktStore.getState()._simUndo.length).toBe(undoBefore + 1);

    const tl = useTaktStore.getState().showState.timelines[0];
    expect(tl.tracks.some((t) => t.id === "auto_color")).toBe(true);
    expect(tl.tracks.some((t) => t.id === "auto_fx")).toBe(true);

    await useTaktStore.getState().undoShow();
    expect(useTaktStore.getState().showState.timelines[0].tracks).toHaveLength(1);
  });

  it("applyBeatGridCorrection scales multi-point tempo maps proportionally", async () => {
    seedAutoTimelineShow();
    await useTaktStore.getState().applyBeatGridCorrection("tl_auto", {
      bpm: 60,
      gridOffsetSec: 0.25,
    });
    const tl = useTaktStore.getState().showState.timelines[0];
    expect(tl.grid_offset_sec).toBeCloseTo(0.25, 5);
    expect(tl.tempo_map[0].bpm).toBeCloseTo(60, 2);
    expect(tl.tempo_map[1].bpm).toBeCloseTo(70, 2);
  });

  it("splitZone and moveZoneBoundary snap to every individual beat via buildBeatGrid", () => {
    seedAutoTimelineShow();
    const tl = useTaktStore.getState().showState.timelines[0];
    // At 120 BPM, each beat is 0.5s (bars are 2.0s)
    const beatGrid = buildBeatGrid(tl, 120);
    const initial = [
      {
        id: "z_1",
        start_sec: 0,
        end_sec: 8,
        section: "intro" as const,
        detected_tier: "low" as const,
        tier_override: null,
        user_edited: false,
      },
    ];
    // Split near beat 1 (0.5s) -> snaps to 0.5s, NOT 0 or 2.0s
    const split = splitZone(initial, "z_1", 0.48, beatGrid);
    expect(split).toHaveLength(2);
    expect(split[0].end_sec).toBeCloseTo(0.5, 5);
    expect(split[1].start_sec).toBeCloseTo(0.5, 5);

    // Move boundary near beat 3 (1.5s) -> snaps to 1.5s
    const moved = moveZoneBoundary(split, "z_1", 1.52, beatGrid);
    expect(moved[0].end_sec).toBeCloseTo(1.5, 5);
    expect(moved[1].start_sec).toBeCloseTo(1.5, 5);
  });
});
