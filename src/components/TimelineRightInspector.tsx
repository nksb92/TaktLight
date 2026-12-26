import { Activity, AudioWaveform, Crosshair, Loader2, Settings, Sliders, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { reanalyzeAudioClip } from "../lib/audioEngine";
import type { ClipDef, TimelineDef } from "../lib/mixerLogic";
import {
  applySingleTrackOverwrite,
  clampTrimEndNonOverlapping,
  clampTrimStartNonOverlapping,
  computeRolledCutPair,
  computeTimelineContentDurationSec,
  durationBeatsToSec,
  getEffectiveTransitionSec,
  gridBeatsToSec,
  isAbuttingClipPair,
  maxTransitionSecForPair,
  sanitizeTrackTransitions,
  secToDurationBeats,
  secToGridBeats,
} from "../lib/timelineLogic";
import { useTaktStore } from "../store/useTaktStore";
import { HelpTooltip } from "./HelpTooltip";

export function TimelineRightInspector({
  timelineId,
}: {
  timelineId: string;
}) {
  const showState = useTaktStore((s) => s.showState);
  const selectedTimelineClip = useTaktStore((s) => s.selectedTimelineClip);
  const setSelectedTimelineClip = useTaktStore((s) => s.setSelectedTimelineClip);
  const selectedTimelineTransition = useTaktStore(
    (s) => s.selectedTimelineTransition,
  );
  const setSelectedTimelineTransition = useTaktStore(
    (s) => s.setSelectedTimelineTransition,
  );
  const timelineTimeUnit = useTaktStore((s) => s.timelineTimeUnit);
  const timelineSensitivity = useTaktStore((s) => s.timelineSensitivity);
  const setTimelineSensitivity = useTaktStore((s) => s.setTimelineSensitivity);
  const timelineShowTransients = useTaktStore((s) => s.timelineShowTransients);
  const setTimelineShowTransients = useTaktStore(
    (s) => s.setTimelineShowTransients,
  );
  const timelineProjectTransients = useTaktStore(
    (s) => s.timelineProjectTransients,
  );
  const setTimelineProjectTransients = useTaktStore(
    (s) => s.setTimelineProjectTransients,
  );
  const latencyOffsetMs = useTaktStore((s) => s.latencyOffsetMs);
  const setLatencyOffsetMs = useTaktStore((s) => s.setLatencyOffsetMs);
  const timelinePlayheadSec = useTaktStore((s) => s.timelinePlayheadSec);
  const upsertTimeline = useTaktStore((s) => s.upsertTimeline);
  const applyBeatGridCorrection = useTaktStore(
    (s) => s.applyBeatGridCorrection,
  );
  const setClipAudioAnalysis = useTaktStore((s) => s.setClipAudioAnalysis);
  const trackEnergyByTimeline = useTaktStore((s) => s.trackEnergyByTimeline);
  const autoTimelineBusy = useTaktStore((s) => s.autoTimelineBusy);
  const analyzeTrackEnergy = useTaktStore((s) => s.analyzeTrackEnergy);

  const [tab, setTab] = useState<"clip" | "settings">("clip");
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (selectedTimelineTransition) {
      setTab("clip");
    }
  }, [selectedTimelineTransition]);

  const currentTimeline: TimelineDef | null = useMemo(
    () => showState.timelines.find((t) => t.id === timelineId) ?? null,
    [showState.timelines, timelineId],
  );

  const resolvedClip = useMemo(() => {
    if (!currentTimeline || !selectedTimelineClip) return null;
    const trk = currentTimeline.tracks.find(
      (t) => t.id === selectedTimelineClip.trackId,
    );
    const clip = trk?.clips[selectedTimelineClip.clipIndex];
    if (trk && clip) {
      return {
        trackId: trk.id,
        clipIndex: selectedTimelineClip.clipIndex,
        track: trk,
        clip,
      };
    }
    return null;
  }, [currentTimeline, selectedTimelineClip]);

  const resolvedTransition = useMemo(() => {
    if (!currentTimeline || !selectedTimelineTransition) return null;
    const trk = currentTimeline.tracks.find(
      (t) => t.id === selectedTimelineTransition.trackId,
    );
    const idx = selectedTimelineTransition.clipIndex;
    if (!trk || idx <= 0) return null;
    const prevClip = trk.clips[idx - 1];
    const curClip = trk.clips[idx];
    if (!prevClip || !curClip || !isAbuttingClipPair(prevClip, curClip)) {
      return null;
    }
    const effSec = getEffectiveTransitionSec(prevClip, curClip);
    if (effSec <= 1e-4) return null;
    return {
      trackId: trk.id,
      clipIndex: idx,
      track: trk,
      prevClip,
      curClip,
      effSec,
      maxSec: maxTransitionSecForPair(prevClip, curClip),
    };
  }, [currentTimeline, selectedTimelineTransition]);

  if (!currentTimeline) return null;

  const effectiveBpm =
    currentTimeline.tempo_map[0]?.bpm ?? (showState.bpm > 0 ? showState.bpm : 120);
  const gridOffsetSec = currentTimeline.grid_offset_sec ?? 0;
  const beatSec = 60 / Math.max(20, effectiveBpm);
  const trackEnergy = trackEnergyByTimeline[currentTimeline.id];
  const secToPosBeats = (sec: number) =>
    secToGridBeats(sec, effectiveBpm, gridOffsetSec);
  const posBeatsToSec = (beats: number) =>
    gridBeatsToSec(beats, effectiveBpm, gridOffsetSec);
  const secToDurBeats = (sec: number) => secToDurationBeats(sec, effectiveBpm);
  const durBeatsToSec = (beats: number) =>
    durationBeatsToSec(beats, effectiveBpm);

  const updateSelectedClip = (updater: (clip: ClipDef) => ClipDef) => {
    if (!resolvedClip) return;
    const { trackId, clipIndex, track, clip: srcClip } = resolvedClip;
    const otherClips = track.clips.filter((_, idx) => idx !== clipIndex);
    const raw = updater(srcClip);
    const nextClip: ClipDef = {
      ...raw,
      start_sec: Math.max(0, raw.start_sec),
      duration_sec: Math.max(0.1, raw.duration_sec),
    };

    const startChanged = Math.abs(nextClip.start_sec - srcClip.start_sec) > 1e-4;
    const durChanged = Math.abs(nextClip.duration_sec - srcClip.duration_sec) > 1e-4;

    let nextTrackClips: ClipDef[];
    let nextIdx = clipIndex;

    if (startChanged && !durChanged) {
      const res = applySingleTrackOverwrite(nextClip, otherClips);
      nextTrackClips = res.clips;
      nextIdx = res.insertedIndex;
    } else if (durChanged && !startChanged) {
      const clampedEnd = clampTrimEndNonOverlapping(
        nextClip.start_sec,
        nextClip.start_sec + nextClip.duration_sec,
        otherClips,
        Number.POSITIVE_INFINITY,
      );
      const safeDur = Number(
        Math.max(0.1, clampedEnd - nextClip.start_sec).toFixed(6),
      );
      const preservedStretch =
        srcClip.time_stretch &&
        srcClip.source_duration_sec &&
        srcClip.duration_sec > 0.05
          ? {
              source_duration_sec: Number(
                (safeDur * (srcClip.source_duration_sec / srcClip.duration_sec)).toFixed(6),
              ),
            }
          : {};
      const trimmed: ClipDef = {
        ...nextClip,
        duration_sec: safeDur,
        fade_in_sec: Math.min(nextClip.fade_in_sec, safeDur * 0.5),
        fade_out_sec: Math.min(nextClip.fade_out_sec, safeDur * 0.5),
        ...preservedStretch,
      };
      nextTrackClips = track.clips.map((c, idx) =>
        idx === clipIndex ? trimmed : c,
      );
    } else if (startChanged && durChanged) {
      const origEnd = srcClip.start_sec + srcClip.duration_sec;
      const safeStart = clampTrimStartNonOverlapping(
        nextClip.start_sec,
        origEnd,
        otherClips,
      );
      const safeDur = Number(Math.max(0.1, origEnd - safeStart).toFixed(6));
      const trimmed: ClipDef = {
        ...nextClip,
        start_sec: safeStart,
        duration_sec: safeDur,
        fade_in_sec: Math.min(nextClip.fade_in_sec, safeDur * 0.5),
        fade_out_sec: Math.min(nextClip.fade_out_sec, safeDur * 0.5),
      };
      nextTrackClips = track.clips.map((c, idx) =>
        idx === clipIndex ? trimmed : c,
      );
    } else {
      nextTrackClips = track.clips.map((c, idx) =>
        idx === clipIndex ? nextClip : c,
      );
    }

    const nextTracks = currentTimeline.tracks.map((tr) =>
      tr.id === trackId
        ? { ...tr, clips: sanitizeTrackTransitions(nextTrackClips) }
        : tr,
    );
    const contentDur = computeTimelineContentDurationSec(nextTracks);
    void upsertTimeline({
      ...currentTimeline,
      duration_sec: Math.max(32, contentDur),
      tracks: nextTracks,
    });
    setSelectedTimelineClip({ trackId, clipIndex: nextIdx });
  };

  const getClipDisplayName = (clip: ClipDef): string => {
    if (clip.audio_file) return clip.audio_file;
    if (clip.ref_scene) {
      const sc = showState.scenes.find((s) => s.id === clip.ref_scene);
      if (sc) return sc.name;
    }
    if (clip.ref_block) {
      const sc = showState.scenes.find(
        (s) => !s.timeline_ref && s.block_refs.includes(clip.ref_block!),
      );
      if (sc) return sc.name;
      const blk = showState.fx_library.find((b) => b.id === clip.ref_block);
      if (blk) return blk.name;
      return clip.ref_block;
    }
    return "Clip";
  };

  const updateSelectedTransitionDuration = (rawSec: number) => {
    if (!resolvedTransition) return;
    const { trackId, clipIndex, track, maxSec } = resolvedTransition;
    const clamped =
      rawSec > 0.01 ? Number(Math.min(maxSec, rawSec).toFixed(3)) : 0;
    const nextClips = track.clips.map((c, idx) => {
      if (idx === clipIndex - 1 && clamped > 0) {
        return { ...c, fade_out_sec: 0 };
      }
      if (idx === clipIndex) {
        return {
          ...c,
          transition_in_sec: clamped,
          ...(clamped > 0 ? { fade_in_sec: 0 } : {}),
        };
      }
      return c;
    });
    const nextTracks = currentTimeline.tracks.map((tr) =>
      tr.id === trackId
        ? { ...tr, clips: sanitizeTrackTransitions(nextClips) }
        : tr,
    );
    void upsertTimeline({
      ...currentTimeline,
      tracks: nextTracks,
    });
    if (clamped <= 0) {
      setSelectedTimelineTransition(null);
    }
  };

  const rollSelectedTransitionCut = (desiredCutSec: number) => {
    if (!resolvedTransition) return;
    const { trackId, clipIndex, track, prevClip, curClip, effSec } =
      resolvedTransition;
    const rolled = computeRolledCutPair(prevClip, curClip, desiredCutSec, effSec);
    const nextClips = track.clips.map((c, idx) => {
      if (idx === clipIndex - 1) return rolled.prev;
      if (idx === clipIndex) return rolled.cur;
      return c;
    });
    const nextTracks = currentTimeline.tracks.map((tr) =>
      tr.id === trackId
        ? { ...tr, clips: sanitizeTrackTransitions(nextClips) }
        : tr,
    );
    void upsertTimeline({
      ...currentTimeline,
      tracks: nextTracks,
    });
  };

  const handleAnalyzeMusic = async () => {
    const selectedAudioKey = resolvedClip?.clip.audio_file ?? null;
    const audioKeys: string[] = selectedAudioKey
      ? [selectedAudioKey]
      : Array.from(
          new Set(
            currentTimeline.tracks.flatMap((tr) =>
              tr.clips
                .map((c) => c.audio_file)
                .filter((k): k is string => Boolean(k)),
            ),
          ),
        );

    if (audioKeys.length === 0) {
      setNotice("Drop or add a music file onto the timeline first.");
      return;
    }

    let firstRes = null;
    let firstClipStart = 0;
    for (const key of audioKeys) {
      const res = reanalyzeAudioClip(key, timelineSensitivity);
      if (res) {
        setClipAudioAnalysis(key, res, currentTimeline.id);
        if (!firstRes) {
          firstRes = res;
          for (const tr of currentTimeline.tracks) {
            const c = tr.clips.find((cl) => cl.audio_file === key);
            if (c) {
              firstClipStart = c.start_sec;
              break;
            }
          }
        }
      }
    }

    if (firstRes) {
      const syncedBpm = Math.max(20, Math.min(300, Math.round(firstRes.estimated_bpm)));
      const syncedOffset = Number(
        Math.max(0, firstClipStart + firstRes.grid_offset_sec).toFixed(3),
      );
      await applyBeatGridCorrection(currentTimeline.id, {
        bpm: syncedBpm,
        gridOffsetSec: syncedOffset,
      });
      setNotice(null);
    }

    // Also run whole-track energy analysis so Auto Timeline shares the same pipeline
    try {
      await analyzeTrackEnergy(currentTimeline.id);
      setNotice(null);
    } catch (err) {
      if (!firstRes) {
        setNotice(
          err instanceof Error
            ? err.message
            : "Audio buffer not in memory. Re-drop the music file.",
        );
      }
    }
  };

  return (
    <div
      data-testid="timeline-right-inspector"
      className="flex-1 min-h-0 flex flex-col gap-2"
    >
      {/* Compact Tab Switcher: Clip Inspector | Timeline Settings */}
      <div className="flex items-center gap-1 bg-pitch border border-steel rounded p-0.5 font-mono text-[10px]">
        <button
          type="button"
          data-testid="timeline-inspector-tab-clip"
          aria-pressed={tab === "clip"}
          onClick={() => setTab("clip")}
          className={`flex-1 flex items-center justify-center gap-1 py-1 rounded transition-colors ${
            tab === "clip"
              ? "bg-slate text-frost font-semibold border border-steel"
              : "text-fog hover:text-mist"
          }`}
        >
          <Sliders className="w-3 h-3" />
          <span>{resolvedTransition ? "Crossfade" : "Clip"}</span>
        </button>
        <button
          type="button"
          data-testid="timeline-inspector-tab-settings"
          aria-pressed={tab === "settings"}
          onClick={() => setTab("settings")}
          className={`flex-1 flex items-center justify-center gap-1 py-1 rounded transition-colors ${
            tab === "settings"
              ? "bg-slate text-frost font-semibold border border-steel"
              : "text-fog hover:text-mist"
          }`}
        >
          <Settings className="w-3 h-3" />
          <span>Timeline</span>
        </button>
      </div>

      {notice && (
        <div className="flex items-center justify-between gap-1 bg-amber-950/50 border border-amber-500/60 rounded px-2 py-1 font-mono text-[10px] text-amber-200">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-amber-300 hover:text-frost"
          >
            ×
          </button>
        </div>
      )}

      {tab === "clip" ? (
        resolvedTransition ? (
          (() => {
            const { track, prevClip, curClip, effSec, maxSec } =
              resolvedTransition;
            const cutSec = curClip.start_sec;
            const halfSec = effSec * 0.5;
            const fadeStartSec = cutSec - halfSec;
            const fadeEndSec = cutSec + halfSec;
            const prevLabel = getClipDisplayName(prevClip);
            const curLabel = getClipDisplayName(curClip);
            const inBeats = timelineTimeUnit === "beats";
            const durVal = inBeats
              ? Number(secToDurBeats(effSec).toFixed(2))
              : Number(effSec.toFixed(2));
            const maxDurVal = inBeats
              ? Number(secToDurBeats(maxSec).toFixed(2))
              : Number(maxSec.toFixed(2));
            const cutVal = inBeats
              ? Number(secToPosBeats(cutSec).toFixed(2))
              : Number(cutSec.toFixed(3));
            const fadeStartVal = inBeats
              ? Number(secToPosBeats(fadeStartSec).toFixed(2))
              : Number(fadeStartSec.toFixed(3));
            const fadeEndVal = inBeats
              ? Number(secToPosBeats(fadeEndSec).toFixed(2))
              : Number(fadeEndSec.toFixed(3));
            return (
              <section
                data-testid="transition-inspector"
                className="flex flex-col gap-2 font-mono text-[10px]"
              >
                <div className="flex flex-col gap-0.5">
                  <div className="text-amber-400 font-semibold truncate">
                    {track.name} • Crossfade
                  </div>
                  <div
                    className="text-fog truncate"
                    title={`${prevLabel} → ${curLabel}`}
                  >
                    {prevLabel} → {curLabel}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <label
                    className="flex flex-col gap-1"
                    title="Total crossfade duration centered on the cut point"
                  >
                    <span className="text-fog">
                      {inBeats ? "Duration (beats)" : "Duration (s)"}
                    </span>
                    <input
                      aria-label="Crossfade Duration"
                      data-testid="transition-duration-input"
                      type="number"
                      min={0}
                      max={maxDurVal}
                      step={inBeats ? 0.5 : 0.1}
                      value={durVal}
                      onChange={(e) => {
                        const raw = Math.max(0, Number(e.target.value) || 0);
                        const nextSec = inBeats ? durBeatsToSec(raw) : raw;
                        updateSelectedTransitionDuration(nextSec);
                      }}
                      className="w-full min-w-0 bg-ink border border-steel rounded px-1.5 py-1 text-xs text-frost"
                    />
                  </label>

                  <label
                    className="flex flex-col gap-1"
                    title="Cutting point between the two clips (moves the crossfade center)"
                  >
                    <span className="text-fog">
                      {inBeats ? "Cut Point (beats)" : "Cut Point (s)"}
                    </span>
                    <input
                      aria-label="Crossfade Cut Point"
                      data-testid="transition-cut-input"
                      type="number"
                      min={0}
                      step={inBeats ? 0.5 : 0.1}
                      value={cutVal}
                      onChange={(e) => {
                        const raw = Math.max(0, Number(e.target.value) || 0);
                        const nextCut = inBeats ? posBeatsToSec(raw) : raw;
                        rollSelectedTransitionCut(nextCut);
                      }}
                      className="w-full min-w-0 bg-ink border border-steel rounded px-1.5 py-1 text-xs text-frost"
                    />
                  </label>

                  <label
                    className="flex flex-col gap-1"
                    title="Where the crossfade starts (shifts the cutting point)"
                  >
                    <span className="text-fog">
                      {inBeats ? "Fade Start (beats)" : "Fade Start (s)"}
                    </span>
                    <input
                      aria-label="Crossfade Start"
                      data-testid="transition-start-input"
                      type="number"
                      min={0}
                      step={inBeats ? 0.5 : 0.1}
                      value={fadeStartVal}
                      onChange={(e) => {
                        const raw = Math.max(0, Number(e.target.value) || 0);
                        const nextStart = inBeats ? posBeatsToSec(raw) : raw;
                        rollSelectedTransitionCut(nextStart + halfSec);
                      }}
                      className="w-full min-w-0 bg-ink border border-steel rounded px-1.5 py-1 text-xs text-frost"
                    />
                  </label>

                  <label
                    className="flex flex-col gap-1"
                    title="Where the crossfade ends (shifts the cutting point)"
                  >
                    <span className="text-fog">
                      {inBeats ? "Fade End (beats)" : "Fade End (s)"}
                    </span>
                    <input
                      aria-label="Crossfade End"
                      data-testid="transition-end-input"
                      type="number"
                      min={0}
                      step={inBeats ? 0.5 : 0.1}
                      value={fadeEndVal}
                      onChange={(e) => {
                        const raw = Math.max(0, Number(e.target.value) || 0);
                        const nextEnd = inBeats ? posBeatsToSec(raw) : raw;
                        rollSelectedTransitionCut(nextEnd - halfSec);
                      }}
                      className="w-full min-w-0 bg-ink border border-steel rounded px-1.5 py-1 text-xs text-frost"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-4 gap-1">
                  {[
                    { label: "1b", sec: beatSec },
                    { label: "2b", sec: beatSec * 2 },
                    { label: "1s", sec: 1 },
                    { label: "2s", sec: 2 },
                  ].map((p) => {
                    const active =
                      Math.abs(effSec - Math.min(maxSec, p.sec)) < 0.02;
                    return (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => updateSelectedTransitionDuration(p.sec)}
                        className={`py-1 rounded border transition-colors ${
                          active
                            ? "border-amber-400 bg-amber-500/20 text-frost font-semibold"
                            : "border-steel bg-ink text-mist hover:bg-slate"
                        }`}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  data-testid="transition-remove-btn"
                  onClick={() => updateSelectedTransitionDuration(0)}
                  className="mt-1 flex items-center justify-center gap-1.5 py-1.5 rounded border border-rose-500/50 bg-rose-950/30 text-rose-300 hover:bg-rose-950/60 transition-colors"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Remove Crossfade</span>
                </button>
              </section>
            );
          })()
        ) : (
        <section
          data-testid="selected-clip-inspector"
          className="flex flex-col gap-2 font-mono text-[10px]"
        >
          {!resolvedClip ? (
            <p className="text-fog leading-relaxed">
              Click a clip or crossfade on any timeline track to inspect its properties.
            </p>
          ) : (
            <>
              <div className="text-ember truncate">
                {resolvedClip.track.name} • Clip #{resolvedClip.clipIndex + 1}
              </div>

              {!resolvedClip.clip.audio_file ? (
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-fog flex items-center gap-1">
                      <span>Source</span>
                      <HelpTooltip text="Scene clips play all blocks in a Scene; Block clips play a single FX Block." />
                    </span>
                    <select
                      aria-label="Selected Clip Source Mode"
                      value={resolvedClip.clip.ref_scene ? "scene" : "block"}
                      onChange={(e) => {
                        const mode = e.target.value;
                        if (mode === "scene") {
                          const matchingScene =
                            showState.scenes.find(
                              (s) =>
                                resolvedClip.clip.ref_block &&
                                s.block_refs.includes(resolvedClip.clip.ref_block),
                            ) ?? showState.scenes[0];
                          updateSelectedClip((c) => ({
                            ...c,
                            ref_scene: matchingScene?.id ?? null,
                            ref_block: null,
                          }));
                        } else {
                          const curScene = showState.scenes.find(
                            (s) => s.id === resolvedClip.clip.ref_scene,
                          );
                          const fallbackBlock =
                            curScene?.block_refs[0] ?? showState.fx_library[0]?.id ?? null;
                          updateSelectedClip((c) => ({
                            ...c,
                            ref_scene: null,
                            ref_block: fallbackBlock,
                          }));
                        }
                      }}
                      className="bg-ink border border-steel rounded px-1.5 py-0.5 text-[10px] text-frost"
                    >
                      <option value="scene">Scene</option>
                      <option value="block">Block</option>
                    </select>
                  </div>

                  {resolvedClip.clip.ref_scene ? (
                    <label
                      className="flex flex-col gap-1"
                      title="Scene played by this timeline clip"
                    >
                      <span className="text-fog">Scene</span>
                      <select
                        aria-label="Selected Clip Scene Ref"
                        value={resolvedClip.clip.ref_scene ?? ""}
                        onChange={(e) =>
                          updateSelectedClip((c) => ({
                            ...c,
                            ref_scene: e.target.value || null,
                            ref_block: null,
                          }))
                        }
                        className="w-full min-w-0 bg-ink border border-steel rounded px-2 py-1 text-xs text-frost"
                      >
                        {showState.scenes
                          .filter((s) => !s.timeline_ref)
                          .map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                      </select>
                    </label>
                  ) : (
                    <label
                      className="flex flex-col gap-1"
                      title="FX Block or Scene Look played by this timeline clip"
                    >
                      <span className="text-fog">FX Block</span>
                      <select
                        aria-label="Selected Clip Block Ref"
                        value={resolvedClip.clip.ref_block ?? ""}
                        onChange={(e) =>
                          updateSelectedClip((c) => ({
                            ...c,
                            ref_scene: null,
                            ref_block: e.target.value || null,
                          }))
                        }
                        className="w-full min-w-0 bg-ink border border-steel rounded px-2 py-1 text-xs text-frost"
                      >
                        {showState.fx_library.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}

                  <label
                    className="flex flex-col gap-1"
                    title="Re-skin palette_ref elements on this clip without editing the underlying FX block"
                  >
                    <span className="text-fog flex items-center gap-1">
                      <span>Palette Override</span>
                      <HelpTooltip text="Re-skins palette references on this clip while leaving explicit hex colors untouched." />
                    </span>
                    <select
                      aria-label="Selected Clip Palette Override"
                      value={resolvedClip.clip.palette_override ?? ""}
                      onChange={(e) =>
                        updateSelectedClip((c) => ({
                          ...c,
                          palette_override: e.target.value || null,
                        }))
                      }
                      className="w-full min-w-0 bg-ink border border-steel rounded px-2 py-1 text-xs text-frost"
                    >
                      <option value="">None</option>
                      {showState.color_palettes.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              ) : (
                <div
                  className="flex flex-col gap-1"
                  title={resolvedClip.clip.audio_file}
                >
                  <span className="text-fog">Audio File</span>
                  <div
                    className="bg-pitch border border-cobalt/50 rounded px-2 py-1 text-xs text-frost truncate"
                    title={resolvedClip.clip.audio_file}
                  >
                    {resolvedClip.clip.audio_file}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-1.5">
                <label
                  className="flex flex-col gap-1"
                  title="Clip start position on the timeline (arrows step by whole beats; type decimals for 1/2 or 1/4 beats)"
                >
                  <span className="text-fog">
                    {timelineTimeUnit === "beats" ? "Start (beats)" : "Start (s)"}
                  </span>
                  <input
                    aria-label="Selected Clip Start Sec"
                    type="number"
                    min={0}
                    step={timelineTimeUnit === "beats" ? 1 : 0.05}
                    value={
                      timelineTimeUnit === "beats"
                        ? Number(secToPosBeats(resolvedClip.clip.start_sec).toFixed(2))
                        : Number(resolvedClip.clip.start_sec.toFixed(3))
                    }
                    onChange={(e) => {
                      const raw = Math.max(0, Number(e.target.value) || 0);
                      const nextSec =
                        timelineTimeUnit === "beats" ? posBeatsToSec(raw) : raw;
                      updateSelectedClip((c) => ({
                        ...c,
                        start_sec: Math.max(0, nextSec),
                      }));
                    }}
                    className="w-full min-w-0 bg-ink border border-steel rounded px-1.5 py-1 text-xs text-frost"
                  />
                </label>

                <label
                  className="flex flex-col gap-1"
                  title="Clip duration on the timeline (arrows step by whole beats; type decimals for 1/2 or 1/4 beats)"
                >
                  <span className="text-fog">
                    {timelineTimeUnit === "beats"
                      ? "Duration (beats)"
                      : "Duration (s)"}
                  </span>
                  <input
                    aria-label="Selected Clip Duration Sec"
                    type="number"
                    min={timelineTimeUnit === "beats" ? 0.125 : 0.1}
                    step={timelineTimeUnit === "beats" ? 0.25 : 0.05}
                    value={
                      timelineTimeUnit === "beats"
                        ? Number(
                            Math.max(
                              0.125,
                              secToDurBeats(resolvedClip.clip.duration_sec),
                            ).toFixed(3),
                          )
                        : Number(resolvedClip.clip.duration_sec.toFixed(3))
                    }
                    onChange={(e) => {
                      const parsed = Number(e.target.value);
                      const raw =
                        timelineTimeUnit === "beats"
                          ? Math.max(0.125, Number.isFinite(parsed) && parsed > 0 ? parsed : 0.25)
                          : Math.max(0.1, Number.isFinite(parsed) && parsed > 0 ? parsed : 0.1);
                      const nextSec =
                        timelineTimeUnit === "beats" ? durBeatsToSec(raw) : raw;
                      updateSelectedClip((c) => ({
                        ...c,
                        duration_sec: Math.max(0.1, nextSec),
                      }));
                    }}
                    className="w-full min-w-0 bg-ink border border-steel rounded px-1.5 py-1 text-xs text-frost"
                  />
                </label>

                <label
                  className="flex flex-col gap-1"
                  title="Fade-in duration at the start of the clip in seconds"
                >
                  <span className="text-fog">Fade In (s)</span>
                  <input
                    aria-label="Selected Clip Fade In Sec"
                    type="number"
                    min={0}
                    step={0.05}
                    value={resolvedClip.clip.fade_in_sec}
                    onChange={(e) =>
                      updateSelectedClip((c) => ({
                        ...c,
                        fade_in_sec: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="w-full min-w-0 bg-ink border border-steel rounded px-1.5 py-1 text-xs text-frost"
                  />
                </label>

                <label
                  className="flex flex-col gap-1"
                  title="Fade-out duration at the end of the clip in seconds"
                >
                  <span className="text-fog">Fade Out (s)</span>
                  <input
                    aria-label="Selected Clip Fade Out Sec"
                    type="number"
                    min={0}
                    step={0.05}
                    value={resolvedClip.clip.fade_out_sec}
                    onChange={(e) =>
                      updateSelectedClip((c) => ({
                        ...c,
                        fade_out_sec: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="w-full min-w-0 bg-ink border border-steel rounded px-1.5 py-1 text-xs text-frost"
                  />
                </label>
              </div>

              {!resolvedClip.clip.audio_file && (
                <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-steel/40">
                  <label
                    className="flex items-center gap-1.5"
                    title="Time-stretch factor for this clip's effect cycle (1.0 = natural speed, 2.0 = half speed / 2x longer cycle). Adjustable even when Stretch mode is off."
                  >
                    <span className="text-fog">Stretch (×)</span>
                    <input
                      aria-label="Clip Stretch Factor"
                      data-testid="clip-stretch-factor-input"
                      type="number"
                      min={0.1}
                      max={16}
                      step={0.1}
                      value={
                        resolvedClip.clip.time_stretch &&
                        resolvedClip.clip.source_duration_sec &&
                        resolvedClip.clip.source_duration_sec > 1e-6 &&
                        resolvedClip.clip.duration_sec > 1e-6
                          ? Number(
                              (
                                resolvedClip.clip.duration_sec /
                                resolvedClip.clip.source_duration_sec
                              ).toFixed(2),
                            )
                          : 1
                      }
                      onChange={(e) => {
                        const factor = Number(e.target.value);
                        if (Number.isNaN(factor) || factor <= 0.05) return;
                        const clamped = Math.max(0.1, Math.min(16, factor));
                        if (Math.abs(clamped - 1) < 0.005) {
                          updateSelectedClip((c) => ({
                            ...c,
                            time_stretch: false,
                            source_duration_sec: null,
                          }));
                        } else {
                          updateSelectedClip((c) => ({
                            ...c,
                            time_stretch: true,
                            source_duration_sec: Number(
                              (c.duration_sec / clamped).toFixed(6),
                            ),
                          }));
                        }
                      }}
                      className="w-16 bg-ink border border-steel rounded px-1.5 py-0.5 text-xs text-frost"
                    />
                  </label>
                  {resolvedClip.clip.time_stretch && (
                    <button
                      type="button"
                      data-testid="reset-clip-stretch-btn"
                      title="Reset clip speed back to its natural 1.0x cycle duration"
                      onClick={() =>
                        updateSelectedClip((c) => ({
                          ...c,
                          time_stretch: false,
                          source_duration_sec: null,
                        }))
                      }
                      className="px-1.5 py-0.5 rounded bg-ink border border-amber-400/70 text-amber-200 hover:bg-amber-500/20"
                    >
                      Reset 1.0×
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </section>
        )
      ) : (
        <section
          data-testid="timeline-settings-inspector"
          className="flex flex-col gap-2 font-mono text-[10px]"
        >
          {/* Unified Beat Grid Controls (sole Beat Grid surface) */}
          <div className="flex flex-col gap-1.5">
            <span className="text-fog">Tempo (BPM)</span>
            <div className="flex items-center gap-1">
              <input
                aria-label="Timeline Tempo BPM"
                type="number"
                min={20}
                max={300}
                step={0.1}
                value={effectiveBpm}
                onChange={(e) => {
                  const bpm = Number(e.target.value);
                  if (Number.isNaN(bpm)) return;
                  const clamped = Math.max(20, Math.min(300, bpm));
                  const nextMap =
                    currentTimeline.tempo_map.length > 0
                      ? currentTimeline.tempo_map.map((pt, idx) =>
                          idx === 0 ? { ...pt, bpm: clamped } : pt,
                        )
                      : [{ at_sec: 0, bpm: clamped }];
                  void upsertTimeline(
                    { ...currentTimeline, tempo_map: nextMap },
                    `tl_bpm_${currentTimeline.id}`,
                  );
                }}
                className="flex-1 min-w-0 bg-ink border border-steel rounded px-2 py-1 text-xs text-frost"
              />
              <button
                type="button"
                data-testid="beat-grid-half-bpm-btn"
                title="Halve beat grid BPM"
                onClick={() =>
                  void applyBeatGridCorrection(currentTimeline.id, {
                    bpm: Math.max(20, Number((effectiveBpm * 0.5).toFixed(2))),
                    gridOffsetSec,
                  })
                }
                className="px-2 py-1 rounded border border-steel bg-ink text-mist hover:bg-slate shrink-0"
              >
                ×0.5
              </button>
              <button
                type="button"
                data-testid="beat-grid-double-bpm-btn"
                title="Double beat grid BPM"
                onClick={() =>
                  void applyBeatGridCorrection(currentTimeline.id, {
                    bpm: Math.min(300, Number((effectiveBpm * 2).toFixed(2))),
                    gridOffsetSec,
                  })
                }
                className="px-2 py-1 rounded border border-steel bg-ink text-mist hover:bg-slate shrink-0"
              >
                ×2
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              className="flex flex-col gap-1"
              title="Shifts Beat 1.1 in seconds to align the beat grid with the song's first downbeat"
            >
              <span className="text-fog">Beat Grid Offset (s)</span>
              <input
                aria-label="Grid Offset Sec"
                type="number"
                min={0}
                step={0.01}
                value={currentTimeline.grid_offset_sec}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isNaN(val)) return;
                  void upsertTimeline(
                    { ...currentTimeline, grid_offset_sec: Math.max(0, val) },
                    `tl_grid_${currentTimeline.id}`,
                  );
                }}
                className="w-full min-w-0 bg-ink border border-steel rounded px-2 py-1 text-xs text-frost"
              />
            </label>
            <div className="grid grid-cols-4 gap-1">
              <button
                type="button"
                onClick={() =>
                  void applyBeatGridCorrection(currentTimeline.id, {
                    bpm: effectiveBpm,
                    gridOffsetSec: Math.max(
                      0,
                      Number((gridOffsetSec - beatSec).toFixed(3)),
                    ),
                  })
                }
                className="py-0.5 rounded border border-steel bg-ink text-mist hover:bg-slate"
              >
                −1b
              </button>
              <button
                type="button"
                onClick={() =>
                  void applyBeatGridCorrection(currentTimeline.id, {
                    bpm: effectiveBpm,
                    gridOffsetSec: Number((gridOffsetSec + beatSec).toFixed(3)),
                  })
                }
                className="py-0.5 rounded border border-steel bg-ink text-mist hover:bg-slate"
              >
                +1b
              </button>
              <button
                type="button"
                onClick={() =>
                  void applyBeatGridCorrection(currentTimeline.id, {
                    bpm: effectiveBpm,
                    gridOffsetSec: Math.max(
                      0,
                      Number((gridOffsetSec - 0.01).toFixed(3)),
                    ),
                  })
                }
                className="py-0.5 rounded border border-steel bg-ink text-mist hover:bg-slate"
              >
                −10ms
              </button>
              <button
                type="button"
                onClick={() =>
                  void applyBeatGridCorrection(currentTimeline.id, {
                    bpm: effectiveBpm,
                    gridOffsetSec: Number((gridOffsetSec + 0.01).toFixed(3)),
                  })
                }
                className="py-0.5 rounded border border-steel bg-ink text-mist hover:bg-slate"
              >
                +10ms
              </button>
            </div>
          </div>

          <button
            type="button"
            data-testid="align-grid-to-playhead-btn"
            title="Set Beat 1.1 of the beat grid to the current playhead position"
            onClick={() =>
              void applyBeatGridCorrection(currentTimeline.id, {
                bpm: effectiveBpm,
                gridOffsetSec: Number(Math.max(0, timelinePlayheadSec).toFixed(3)),
              })
            }
            className="flex items-center justify-center gap-1.5 px-2 py-1 rounded border border-plum/70 bg-plum/15 hover:bg-plum/30 text-frost"
          >
            <Crosshair className="w-3 h-3 text-plum" />
            <span>Align Grid to Playhead</span>
          </button>

          {trackEnergy && trackEnergy.downbeat_confidence < 0.3 && (
            <div className="text-amber-400 text-[10px]">
              Low downbeat confidence ({Math.round(trackEnergy.downbeat_confidence * 100)}%). Verify offset.
            </div>
          )}

          <label className="flex flex-col gap-1">
            <span className="text-fog flex items-center gap-1">
              <span>Transient Sensitivity (0–1)</span>
              <HelpTooltip text="Audio beat/transient detection threshold (0.0 = loudest peaks only, 1.0 = detects softer hits). Re-run Analyze Track to apply." />
            </span>
            <input
              aria-label="Transient Sensitivity"
              type="number"
              min={0}
              max={1}
              step={0.05}
              value={timelineSensitivity}
              onChange={(e) =>
                setTimelineSensitivity(Number(e.target.value) || 0)
              }
              className="w-full min-w-0 bg-ink border border-steel rounded px-2 py-1 text-xs text-frost"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-fog flex items-center gap-1">
              <span>Audio Latency Offset (ms)</span>
              <HelpTooltip text="Compensates for audio output vs DMX network latency (-500 to +500 ms)." />
            </span>
            <input
              aria-label="Latency Offset Ms"
              type="number"
              min={-500}
              max={500}
              step={1}
              value={latencyOffsetMs}
              onChange={(e) =>
                void setLatencyOffsetMs(Number(e.target.value) || 0)
              }
              className="w-full min-w-0 bg-ink border border-steel rounded px-2 py-1 text-xs text-frost"
            />
          </label>

          <label
            className="flex items-center gap-2 px-2 py-1 rounded bg-pitch border border-steel text-mist cursor-pointer"
            title="Show or hide detected Kick and Snare transient markers inside music clips"
          >
            <input
              type="checkbox"
              data-testid="toggle-show-transients"
              checked={timelineShowTransients}
              onChange={(e) => setTimelineShowTransients(e.target.checked)}
              className="accent-amber-400"
            />
            <span>Show Transients in Music</span>
          </label>

          <label
            className="flex items-center gap-2 px-2 py-1 rounded bg-pitch border border-steel text-mist cursor-pointer"
            title="Project enabled Kick and Snare transient markers vertically across all lighting tracks"
          >
            <input
              type="checkbox"
              data-testid="toggle-project-transients"
              checked={timelineProjectTransients}
              onChange={(e) => setTimelineProjectTransients(e.target.checked)}
              className="accent-amber-400"
            />
            <span>Project Transients to FX</span>
          </label>

          <button
            type="button"
            data-testid="timeline-analyze-audio-btn"
            disabled={autoTimelineBusy}
            title="Analyze music track for BPM, downbeat, transients, and Auto Timeline energy"
            onClick={() => void handleAnalyzeMusic()}
            className="flex items-center justify-center gap-1.5 px-2 py-1.5 rounded border border-cobalt bg-cobalt/20 hover:bg-cobalt/35 disabled:opacity-40 text-frost font-semibold"
          >
            {autoTimelineBusy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-cobalt" />
            ) : (
              <Activity className="w-3.5 h-3.5 text-cobalt" />
            )}
            <span>Analyze Track &amp; Sync Grid</span>
          </button>

          {trackEnergy && (
            <div className="bg-ink border border-steel/70 rounded px-2 py-1 text-[10px] text-mist">
              {trackEnergy.estimated_bpm.toFixed(1)} BPM · confidence{" "}
              {Math.round(trackEnergy.downbeat_confidence * 100)}%
            </div>
          )}

          <div className="flex items-center gap-1 text-[9px] text-fog pt-1 border-t border-steel/40">
            <AudioWaveform className="w-3 h-3 text-cobalt shrink-0" />
            <span>Ctrl+Wheel zoom · Alt+Drag duplicate</span>
          </div>
        </section>
      )}
    </div>
  );
}
