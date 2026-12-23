import { describe, expect, it } from "vitest";
import {
  ALL_SECTION_KINDS,
  buildBeatGrid,
  canPunchFourBeatZone,
  computeFourBeatBarAtTime,
  deleteZone,
  detectAutoZonesFallback,
  insertOrPunchZone,
  moveZoneBoundary,
  resizeZoneEdge,
  splitZone,
  syncAutoMarkersWithZones,
} from "../../lib/autoTimelineLogic";
import { createDefaultEnergyProfile } from "../../lib/liveControlLogic";
import { DEFAULT_AUTO_TIMELINE_SETTINGS } from "../../lib/mixerLogic";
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

  it("supports Song vocabulary detection, gap-preserving delete, free-edge resize, 4-beat punch-in, and auto_mk_* sync", () => {
    expect(ALL_SECTION_KINDS).toHaveLength(11);
    const profile = createDefaultEnergyProfile("ep_1", "Default");
    const tl = {
      id: "tl_song",
      name: "Band Song",
      duration_sec: 128,
      grid_offset_sec: 0,
      tempo_map: [{ at_sec: 0, bpm: 120 }],
      audio_track: null,
      tracks: [],
    };
    // Build synthetic 8-bar sections at 120 BPM (16s each):
    // Low (Intro), Med (Pre-Chorus), High (Chorus), Low (Verse), High (Chorus), Low (Bridge), High (Chorus), Low (Outro)
    const hop = 0.1;
    const segments: Array<[number, number, number]> = [
      [16, 0.2, -22],
      [16, 0.5, -14],
      [16, 0.9, -6],
      [16, 0.2, -22],
      [16, 0.9, -6],
      [16, 0.2, -22],
      [16, 0.9, -6],
      [16, 0.2, -22],
    ];
    const energy: number[] = [];
    const rms_dbfs: number[] = [];
    for (const [dur, e, db] of segments) {
      const frames = Math.round(dur / hop);
      for (let i = 0; i < frames; i++) {
        energy.push(e);
        rms_dbfs.push(db);
      }
    }
    const analysis = {
      cache_key: "song_test",
      sample_rate: 44100,
      duration_sec: 128,
      frame_hop_sec: hop,
      energy,
      rms_dbfs,
      estimated_bpm: 120,
      grid_offset_sec: 0,
      downbeat_confidence: 0.9,
      phrase_offset_bars: 0,
      transients: [],
      waveform_peaks: [],
    };

    const songZones = detectAutoZonesFallback(
      analysis,
      tl,
      120,
      0,
      profile,
      4,
      8,
      "song",
    );
    expect(songZones.map((z) => z.section)).toContain("intro");
    expect(songZones.map((z) => z.section)).toContain("pre_chorus");
    expect(songZones.map((z) => z.section)).toContain("chorus");
    expect(songZones.map((z) => z.section)).toContain("outro");

    // 4-beat bar lookup (at 120 BPM, 4 beats = 2.0s)
    const bar = computeFourBeatBarAtTime(tl, 120, 4.3, 128);
    expect(bar).toEqual({ startSec: 4, endSec: 6 });

    // Insert into empty timeline
    const ins1 = insertOrPunchZone({
      zones: [],
      startSec: 4,
      endSec: 6,
      section: "verse",
      detectedTier: "low",
    });
    expect(ins1?.zones).toHaveLength(1);
    expect(ins1?.zones[0]).toMatchObject({ start_sec: 4, end_sec: 6, section: "verse" });

    // Suppress hover-add when overlapping zone is already <= 4 beats
    expect(canPunchFourBeatZone(ins1!.zones, 4, 6, 5)).toBeNull();

    // Free-edge resize right edge out to 16s
    const beatGrid = buildBeatGrid(tl, 120);
    const expanded = resizeZoneEdge(ins1!.zones, ins1!.createdZoneId, "end", 16.05, beatGrid, 128);
    expect(expanded[0].end_sec).toBeCloseTo(16, 4);

    // Free-edge resize left edge to 2s
    const expandedLeft = resizeZoneEdge(expanded, ins1!.createdZoneId, "start", 2.02, beatGrid, 128);
    expect(expandedLeft[0].start_sec).toBeCloseTo(2, 4);

    // Punch a 4-beat bar [6, 8] out of [2, 16] -> splits into 3 zones
    const punchCheck = canPunchFourBeatZone(expandedLeft, 6, 8, 7);
    expect(punchCheck).not.toBeNull();
    const punched = insertOrPunchZone({
      zones: expandedLeft,
      startSec: 6,
      endSec: 8,
      section: "fill",
      detectedTier: "high",
    });
    expect(punched?.zones).toHaveLength(3);
    expect(punched?.zones.map((z) => [z.start_sec, z.end_sec])).toEqual([
      [2, 6],
      [6, 8],
      [8, 16],
    ]);

    // Gap-preserving delete removes middle zone without expanding neighbors
    const afterDel = deleteZone(punched!.zones, punched!.createdZoneId);
    expect(afterDel).toHaveLength(2);
    expect(afterDel[0].end_sec).toBe(6);
    expect(afterDel[1].start_sec).toBe(8);

    // Delete down to 0 zones
    const empty = deleteZone(deleteZone(afterDel, afterDel[0].id), afterDel[1].id);
    expect(empty).toHaveLength(0);

    // Sync auto_mk_* markers preserves manual markers
    const synced = syncAutoMarkersWithZones(
      [
        { id: "mk_manual", time_sec: 1, label: "Cue", color: "#fff" },
        { id: "auto_mk_old", time_sec: 0, label: "Old", color: "#000" },
      ],
      afterDel,
      DEFAULT_AUTO_TIMELINE_SETTINGS,
    );
    expect(synced.some((m) => m.id === "mk_manual")).toBe(true);
    expect(synced.some((m) => m.id === "auto_mk_old")).toBe(false);
    expect(synced.filter((m) => m.id.startsWith("auto_mk_"))).toHaveLength(2);
  });
});
