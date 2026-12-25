import { describe, expect, it } from "vitest";
import {
  applySingleTrackOverwrite,
  buildTimelineSnapTargets,
  clampTrackHeightPx,
  clampTrimEndNonOverlapping,
  clampTrimStartNonOverlapping,
  cleanBeatValue,
  clipsOverlap,
  computeEffectCycleBoundaries,
  computeRolledCutPair,
  computeSnapGridMarkers,
  computeSnapThresholdSec,
  computeTimelineContentDurationSec,
  computeTimelineViewportDurationSec,
  computeZoomAdaptiveRulerTicks,
  DEFAULT_MUSIC_TRACK_HEIGHT_PX,
  DEFAULT_TRACK_HEIGHT_PX,
  durationBeatsToSec,
  ensureTrailingEmptyTrack,
  extractDroppedAudioPaths,
  getDefaultTrackHeightPx,
  gridBeatsToSec,
  MAX_TRACK_HEIGHT_PX,
  MIN_TRACK_HEIGHT_PX,
  resolveNonOverlappingStart,
  resolveTrackHeightPx,
  sampleBandPeaksForColumn,
  secToDurationBeats,
  secToGridBeats,
  selectAutoFillHitTimes,
  snapTimeSecToTargets,
  type TimeInterval,
} from "../timelineLogic";

describe("timelineLogic", () => {
  it("detects clip overlaps accurately with boundary tolerance", () => {
    expect(clipsOverlap(0, 4, 4, 4)).toBe(false);
    expect(clipsOverlap(0, 4, 3.9, 4)).toBe(true);
    expect(clipsOverlap(2, 2, 0, 1)).toBe(false);
  });

  it("overwrites, trims, deletes, and splits underlying clips on single-track drop/move", () => {
    // 1. Tail & head trim
    const existing = [
      { id: "a", start_sec: 0, duration_sec: 6, fade_in_sec: 0.5, fade_out_sec: 0.5 },
      { id: "b", start_sec: 8, duration_sec: 6, fade_in_sec: 0.5, fade_out_sec: 0.5 },
    ];
    const incoming = { id: "c", start_sec: 4, duration_sec: 6, fade_in_sec: 0, fade_out_sec: 0 };
    const { clips, insertedIndex } = applySingleTrackOverwrite(incoming, existing);
    expect(clips.map((c) => [c.id, c.start_sec, c.duration_sec])).toEqual([
      ["a", 0, 4],
      ["c", 4, 6],
      ["b", 10, 4],
    ]);
    expect(insertedIndex).toBe(1);

    // 2. Fully covered clip is deleted
    const covered = [{ id: "small", start_sec: 5, duration_sec: 2 }];
    const big = { id: "big", start_sec: 2, duration_sec: 8 };
    const resCovered = applySingleTrackOverwrite(big, covered);
    expect(resCovered.clips).toEqual([big]);

    // 3. Encompassing clip is split into left and right segments
    const wide = [{ id: "wide", start_sec: 0, duration_sec: 12, fade_in_sec: 1, fade_out_sec: 1 }];
    const mid = { id: "mid", start_sec: 4, duration_sec: 3, fade_in_sec: 0, fade_out_sec: 0 };
    const resSplit = applySingleTrackOverwrite(mid, wide);
    expect(resSplit.clips.map((c) => [c.id, c.start_sec, c.duration_sec])).toEqual([
      ["wide", 0, 4],
      ["mid", 4, 3],
      ["wide", 7, 5],
    ]);
    expect(resSplit.clips[0].fade_out_sec).toBe(0);
    expect(resSplit.clips[2].fade_in_sec).toBe(0);
  });

  it("computes dynamic content duration and infinite-canvas viewport duration beyond 32s", () => {
    expect(computeTimelineContentDurationSec([])).toBe(0);
    expect(computeTimelineViewportDurationSec([], 32, 8)).toBe(32);

    const longTracks = [
      { clips: [{ start_sec: 0, duration_sec: 10 }] },
      { clips: [{ start_sec: 5, duration_sec: 42.5 }] },
    ];
    expect(computeTimelineContentDurationSec(longTracks)).toBe(47.5);
    expect(computeTimelineViewportDurationSec(longTracks, 32, 8)).toBe(56);
  });

  it("clamps dragged clip to nearest non-overlapping edge and jumps across when closer", () => {
    const others = [{ start_sec: 4, duration_sec: 4 }];
    expect(resolveNonOverlappingStart(3.2, 2, others, 16)).toBe(2);
    expect(resolveNonOverlappingStart(6.8, 2, others, 16)).toBe(8);
    expect(resolveNonOverlappingStart(10, 2, others, 16)).toBe(10);
  });

  it("returns null when no gap on the track fits the clip duration", () => {
    const others = [
      { start_sec: 0, duration_sec: 6 },
      { start_sec: 7, duration_sec: 9 },
    ];
    expect(resolveNonOverlappingStart(2, 4, others, 16)).toBeNull();
  });

  it("clamps trim start and trim end at adjacent clip boundaries", () => {
    const others = [
      { start_sec: 0, duration_sec: 2 },
      { start_sec: 8, duration_sec: 4 },
    ];
    expect(clampTrimStartNonOverlapping(1.0, 6.0, others)).toBe(2);
    expect(clampTrimEndNonOverlapping(4.0, 10.0, others, 16)).toBe(8);
  });

  it("adapts ruler tick spacing dynamically as zoom (pxPerSec) changes", () => {
    const zoomedOut = computeZoomAdaptiveRulerTicks(180, 6, "seconds", 120, 0);
    const zoomedMid = computeZoomAdaptiveRulerTicks(180, 24, "seconds", 120, 0);
    const zoomedIn = computeZoomAdaptiveRulerTicks(180, 120, "seconds", 120, 0);
    expect(zoomedOut[1].timeSec - zoomedOut[0].timeSec).toBe(15);
    expect(zoomedMid[1].timeSec - zoomedMid[0].timeSec).toBe(5);
    expect(zoomedIn[1].timeSec - zoomedIn[0].timeSec).toBe(1);

    const beatTicks = computeZoomAdaptiveRulerTicks(32, 60, "beats", 120, 0.25);
    expect(beatTicks[0].timeSec).toBeCloseTo(0.25, 2);
    expect(beatTicks[0].label).toBe("1.1");
    expect(beatTicks[0].isMajor).toBe(true);
  });

  it("computes effect cycle-repeat boundaries and suppresses them in time-stretch mode", () => {
    expect(computeEffectCycleBoundaries(8, 2, false)).toEqual([2, 4, 6]);
    expect(computeEffectCycleBoundaries(8, 2, true)).toEqual([]);
  });

  it("aligns beat positions with gridOffsetSec so 32.0b matches bar 9.1 exactly and snaps to whole beats", () => {
    const bpm = 130;
    const gridOffsetSec = 0.35;
    // Beat 0 = 0.35s (Bar 1.1); Beat 32 = 0.35 + 32*60/130 = 15.119s (Bar 9.1)
    const bar9Sec = gridBeatsToSec(32, bpm, gridOffsetSec);
    expect(bar9Sec).toBeCloseTo(gridOffsetSec + (32 * 60) / bpm, 2);
    expect(secToGridBeats(bar9Sec, bpm, gridOffsetSec)).toBeCloseTo(32, 2);

    const ruler = computeZoomAdaptiveRulerTicks(20, 60, "beats", bpm, gridOffsetSec);
    const bar9Tick = ruler.find((t) => t.label === "9.1");
    expect(bar9Tick).toBeDefined();
    expect(bar9Tick!.timeSec).toBeCloseTo(bar9Sec, 2);

    const wholeBeatSnaps = computeSnapGridMarkers(10, 120, 0.2, "beat");
    expect(wholeBeatSnaps.slice(0, 4)).toEqual([0, 0.2, 0.7, 1.2]);
    const barSnaps = computeSnapGridMarkers(10, 120, 0.2, "bar");
    expect(barSnaps.slice(0, 4)).toEqual([0, 0.2, 2.2, 4.2]);

    // Exact beat round-trip at non-integer BPM (130 BPM) with zero 15.999 artifacts
    const dur16Sec = durationBeatsToSec(16, 130);
    expect(secToDurationBeats(dur16Sec, 130)).toBe(16);
    expect(cleanBeatValue(15.9987)).toBe(16);
    expect(cleanBeatValue(0.0012)).toBe(0);
  });

  it("ensures exactly one empty untyped trailing track below the lowest used track", () => {
    const emptyOnly = [
      { id: "trk_1", name: "Track 1", track_type: "untyped" as const, target_group: "all", clips: [] },
    ];
    expect(ensureTrailingEmptyTrack(emptyOnly)).toEqual(emptyOnly);

    const afterMusicOnTrack1 = ensureTrailingEmptyTrack([
      {
        id: "trk_1",
        name: "Track 1",
        track_type: "music" as const,
        target_group: null,
        clips: [{ ref_block: null, start_sec: 0, duration_sec: 4, fade_in_sec: 0, fade_out_sec: 0, inline_fx: [], audio_file: "song.wav" }],
      },
    ]);
    expect(afterMusicOnTrack1).toHaveLength(2);
    expect(afterMusicOnTrack1[1]).toMatchObject({
      name: "Track 2",
      track_type: "untyped",
      clips: [],
    });

    // Adding a clip on Track 2 creates Track 3
    const afterSceneOnTrack2 = ensureTrailingEmptyTrack([
      afterMusicOnTrack1[0],
      {
        ...afterMusicOnTrack1[1],
        track_type: "effect" as const,
        clips: [{ ref_block: "blk_1", start_sec: 0, duration_sec: 2, fade_in_sec: 0, fade_out_sec: 0, inline_fx: [] }],
      },
    ]);
    expect(afterSceneOnTrack2).toHaveLength(3);
    expect(afterSceneOnTrack2[2]).toMatchObject({
      name: "Track 3",
      track_type: "untyped",
      clips: [],
    });

    // Calling again when Track 3 is already empty below does not create Track 4
    expect(ensureTrailingEmptyTrack(afterSceneOnTrack2)).toHaveLength(3);
  });

  it("builds snap targets strictly from active Beats/Kicks/Snares toggles, excludes dragged clip, and breaks ties in favor of transients", () => {
    const tracks = [
      {
        id: "trk_1",
        name: "Track 1",
        track_type: "effect" as const,
        target_group: "all",
        clips: [
          {
            ref_block: "blk_1",
            start_sec: 1.0,
            duration_sec: 1.0,
            fade_in_sec: 0,
            fade_out_sec: 0,
            inline_fx: [],
          },
          {
            ref_block: "blk_1",
            start_sec: 3.0,
            duration_sec: 1.0,
            fade_in_sec: 0,
            fade_out_sec: 0,
            inline_fx: [],
          },
        ],
      },
    ];
    const transients = [
      { time_sec: 0.5, band: "kick" as const },
      { time_sec: 1.23, band: "snare" as const },
      { time_sec: 1.5, band: "kick" as const },
      { time_sec: 2.37, band: "snare" as const },
    ];

    // Beats OFF, Kicks OFF, Snares ON -> beats (0.5/1.0/1.5) and kicks omitted; snares kept; dragged clip 0 (1.0..2.0) omitted
    const targetsSnaresOnly = buildTimelineSnapTargets({
      viewportDurationSec: 8,
      effectiveBpm: 120,
      gridOffsetSec: 0,
      snapGrid: "beat",
      showBeats: false,
      showKicks: false,
      showSnares: true,
      transients,
      tracks,
      excludeClip: { trackId: "trk_1", clipIndex: 0 },
    });

    expect(targetsSnaresOnly.some((t) => t.kind === "beat")).toBe(false);
    expect(targetsSnaresOnly.some((t) => t.kind === "kick")).toBe(false);
    expect(targetsSnaresOnly.filter((t) => t.kind === "snare").map((t) => t.time_sec)).toEqual([
      1.23, 2.37,
    ]);
    // Own edges (1.0, 2.0) excluded, other clip edges (3.0, 4.0) preserved
    expect(targetsSnaresOnly.filter((t) => t.kind === "clip").map((t) => t.time_sec)).toEqual([
      3.0, 4.0,
    ]);

    // Near 1.05s: would have snapped to Beat 1.0 or own start 1.0 before; now does NOT snap to 1.0
    const resNearOldBeat = snapTimeSecToTargets(1.05, targetsSnaresOnly, 0.15);
    expect(resNearOldBeat.snappedTo).toBeNull();
    expect(resNearOldBeat.time_sec).toBe(1.05);

    // Near 1.15s: snaps directly to 1.23s Snare
    const resNearSnare = snapTimeSecToTargets(1.15, targetsSnaresOnly, 0.15);
    expect(resNearSnare.snappedTo).toEqual({ time_sec: 1.23, kind: "snare" });
    expect(resNearSnare.time_sec).toBe(1.23);

    // Tie-breaking: when a clip edge and snare are at identical 3.0s, transient wins over clip edge
    const tieTargets = buildTimelineSnapTargets({
      viewportDurationSec: 8,
      effectiveBpm: 120,
      gridOffsetSec: 0,
      snapGrid: "beat",
      showBeats: true,
      showKicks: false,
      showSnares: true,
      transients: [{ time_sec: 3.0, band: "snare" }],
      tracks,
      excludeClip: null,
    });
    const tieRes = snapTimeSecToTargets(3.01, tieTargets, 0.15);
    expect(tieRes.snappedTo).toEqual({ time_sec: 3.0, kind: "snare" });

    // Zoom-adaptive snap tolerance clamped cleanly between 0.04s and 0.22s
    expect(computeSnapThresholdSec(24, 10)).toBe(0.22);
    expect(computeSnapThresholdSec(100, 10)).toBe(0.1);
    expect(computeSnapThresholdSec(400, 10)).toBe(0.04);
  });

  it("selects auto-fill hit times with cadence and optional playhead-forward count limits", () => {
    const hits = [0.5, 1.0, 1.5, 1.55, 2.0, 2.5, 3.0, 3.5, 4.0];

    // All hits (maxCount: null) keeps every non-overlapping hit even if playhead > 0
    expect(
      selectAutoFillHitTimes({
        hitTimes: hits,
        startFromSec: 2.0,
        cadence: 1,
        maxCount: null,
        minGapSec: 0.2,
      }),
    ).toEqual([0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0]);

    // Every 2nd / 4th hit across full range
    expect(
      selectAutoFillHitTimes({
        hitTimes: hits,
        startFromSec: 0,
        cadence: 2,
        maxCount: null,
        minGapSec: 0.2,
      }),
    ).toEqual([0.5, 1.5, 2.5, 3.5]);

    expect(
      selectAutoFillHitTimes({
        hitTimes: hits,
        startFromSec: 0,
        cadence: 4,
        maxCount: null,
        minGapSec: 0.2,
      }),
    ).toEqual([0.5, 2.5]);

    expect(
      selectAutoFillHitTimes({
        hitTimes: hits,
        startFromSec: 0,
        cadence: 4,
        offset: 1,
        maxCount: null,
        minGapSec: 0.2,
      }),
    ).toEqual([1.0, 3.0]);

    // Limited count (maxCount: 3) + cadence 2 from playhead 2.0s forward
    expect(
      selectAutoFillHitTimes({
        hitTimes: hits,
        startFromSec: 2.0,
        cadence: 2,
        maxCount: 3,
        minGapSec: 0.2,
      }),
    ).toEqual([2.0, 3.0, 4.0]);
  });

  it("rolls abutting cut points without overlap or gap while clamping crossfade & preserving stretch ratio", () => {
    const prev: TimeInterval = {
      start_sec: 1.0,
      duration_sec: 4.0,
      fade_in_sec: 0.5,
      fade_out_sec: 0,
      time_stretch: true,
      source_duration_sec: 2.0,
    };
    const cur: TimeInterval = {
      start_sec: 5.0,
      duration_sec: 4.0,
      fade_in_sec: 0,
      fade_out_sec: 0.4,
      transition_in_sec: 2.0,
    };

    // Roll left from 5.0s -> 3.5s: prev=2.5s, cur=5.5s, transition stays 2.0s
    const r1 = computeRolledCutPair(prev, cur, 3.5, 2.0);
    expect(r1.cutSec).toBeCloseTo(3.5, 4);
    expect(r1.prev.start_sec).toBe(1.0);
    expect(r1.prev.duration_sec).toBeCloseTo(2.5, 4);
    expect(r1.prev.source_duration_sec).toBeCloseTo(1.25, 4); // preserves 0.5x phase scale
    expect(r1.cur.start_sec).toBeCloseTo(3.5, 4);
    expect(r1.cur.duration_sec).toBeCloseTo(5.5, 4);
    expect(r1.cur.transition_in_sec).toBeCloseTo(2.0, 3);

    // Roll near prev edge (1.8s): prev=0.8s -> transition clamps to 0.8s
    const r2 = computeRolledCutPair(prev, cur, 1.8, 2.0);
    expect(r2.prev.duration_sec).toBeCloseTo(0.8, 4);
    expect(r2.cur.start_sec).toBeCloseTo(1.8, 4);
    expect(r2.cur.duration_sec).toBeCloseTo(7.2, 4);
    expect(r2.cur.transition_in_sec).toBeCloseTo(0.8, 3);

    // Clamp to minDur (0.1s) when dragged past outer boundary
    const r3 = computeRolledCutPair(prev, cur, 0.0, 2.0, 0.1);
    expect(r3.cutSec).toBeCloseTo(1.1, 4);
    expect(r3.prev.duration_sec).toBeCloseTo(0.1, 4);
    expect(r3.cur.duration_sec).toBeCloseTo(7.9, 4);
    expect(r3.cur.transition_in_sec).toBeCloseTo(0.1, 3);
  });

  it("preserves time_stretch speed, clears right-split transition_in_sec, and avoids micro-overlaps at 140 BPM", () => {
    const existing: TimeInterval[] = [
      {
        start_sec: 0,
        duration_sec: 4,
        fade_in_sec: 0,
        fade_out_sec: 0,
        transition_in_sec: 1.0,
        time_stretch: true,
        source_duration_sec: 8,
      },
    ];
    // 140 BPM beat boundary: 1 beat = 60/140 = 3/7 ~= 0.428571428571s
    const incoming: TimeInterval = {
      start_sec: 3 / 7,
      duration_sec: 6 / 7,
      fade_in_sec: 0,
      fade_out_sec: 0,
    };

    const { clips } = applySingleTrackOverwrite(incoming, existing);
    expect(clips).toHaveLength(3);
    const [left, mid, right] = clips;

    // 1. Adjacent segments must not overlap even at sub-millisecond beat grid times
    expect(clipsOverlap(left.start_sec, left.duration_sec, mid.start_sec, mid.duration_sec)).toBe(false);
    expect(clipsOverlap(mid.start_sec, mid.duration_sec, right.start_sec, right.duration_sec)).toBe(false);

    // 2. Right-hand split segment must not inherit transition_in_sec from the original clip head
    expect(right.transition_in_sec ?? 0).toBe(0);

    // 3. time_stretch ratio (source_duration_sec / duration_sec == 2.0) must be preserved on split fragments
    expect((left.source_duration_sec ?? 0) / left.duration_sec).toBeCloseTo(2.0, 3);
    expect((right.source_duration_sec ?? 0) / right.duration_sec).toBeCloseTo(2.0, 3);
  });

  it("resolves default and custom track heights with 1.5x Music default and 56..196 clamping", () => {
    expect(DEFAULT_TRACK_HEIGHT_PX).toBe(56);
    expect(DEFAULT_MUSIC_TRACK_HEIGHT_PX).toBe(84);
    expect(MIN_TRACK_HEIGHT_PX).toBe(56);
    expect(MAX_TRACK_HEIGHT_PX).toBe(196);

    expect(getDefaultTrackHeightPx("effect")).toBe(56);
    expect(getDefaultTrackHeightPx("color")).toBe(56);
    expect(getDefaultTrackHeightPx("untyped")).toBe(56);
    expect(getDefaultTrackHeightPx(undefined)).toBe(56);
    expect(getDefaultTrackHeightPx("music")).toBe(84);

    expect(clampTrackHeightPx(10)).toBe(56);
    expect(clampTrackHeightPx(120.4)).toBe(120);
    expect(clampTrackHeightPx(999)).toBe(196);

    // Uncustomized tracks follow track_type dynamically
    expect(resolveTrackHeightPx({ track_type: "untyped" })).toBe(56);
    expect(resolveTrackHeightPx({ track_type: "music" })).toBe(84);
    expect(resolveTrackHeightPx({ track_type: "music", height_px: null })).toBe(84);
    // Custom height_px overrides default and clamps
    expect(resolveTrackHeightPx({ track_type: "effect", height_px: 140 })).toBe(140);
    expect(resolveTrackHeightPx({ track_type: "music", height_px: 20 })).toBe(56);
    expect(resolveTrackHeightPx({ track_type: "music", height_px: 400 })).toBe(196);
  });

  it("sampleBandPeaksForColumn aggregates max when zoomed out and linearly interpolates when zoomed in", () => {
    const bins = [
      { low: 0.2, mid: 0.4, high: 0.0 },
      { low: 0.8, mid: 0.6, high: 1.0 },
      { low: 0.4, mid: 0.2, high: 0.2 },
    ];
    // Zoomed out (>= 1 bin per column): max envelope across [0, 2)
    expect(sampleBandPeaksForColumn(bins, 0, 2)).toEqual({
      low: 0.8,
      mid: 0.6,
      high: 1.0,
    });
    // Zoomed in (< 1 bin per column): linear interpolation at center = 0.5
    const interp = sampleBandPeaksForColumn(bins, 0.4, 0.6);
    expect(interp.low).toBeCloseTo(0.5, 5);
    expect(interp.mid).toBeCloseTo(0.5, 5);
    expect(interp.high).toBeCloseTo(0.5, 5);
  });

  it("extractDroppedAudioPaths parses Linux/Windows file:// text/uri-list payloads and filters non-audio", () => {
    const mockTransfer = (uriList: string, plain = "") => ({
      getData: (type: string) =>
        type === "text/uri-list" ? uriList : type === "text/plain" ? plain : "",
    });
    expect(
      extractDroppedAudioPaths(
        mockTransfer(
          "# comment\r\nfile:///home/dj/My%20Set%20Track.mp3\r\nfile://localhost/tmp/beat.wav\r\nfile:///home/dj/notes.txt",
        ),
      ),
    ).toEqual(["/home/dj/My Set Track.mp3", "/tmp/beat.wav"]);

    expect(
      extractDroppedAudioPaths(
        mockTransfer("file:///C:/Users/dj/Track%201.flac"),
      ),
    ).toEqual(["C:/Users/dj/Track 1.flac"]);

    expect(extractDroppedAudioPaths(null)).toEqual([]);
  });
});
