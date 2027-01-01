import { listen } from "@tauri-apps/api/event";
import {
useCallback,
useEffect,
useRef,
useState
} from "react";
import {
decodeAudioFile,
type DecodedAudioAsset
} from "../../lib/audioEngine";
import {
findAdjacentMarker,
SECTION_MARKER_PRESETS,
sliceAutomationCurvesForTrim
} from "../../lib/automationLogic";
import {
type AudioAnalysisResult,
type AutomationCurveDef,
type ClipDef,
computeSceneSequenceDurationSec,
type FxElementDef,
type TimelineMarkerDef,
type TrackDef,
type TrackType
} from "../../lib/mixerLogic";
import {
applySingleTrackOverwrite,
resolveNativeAudioDropTarget,
snapTimeSecToTargets
} from "../../lib/timelineLogic";
import { isTauriEnvironment } from "../../store/useTaktStore";

import type { TimelineDragApi } from "./useTimelineDragAndKeys";
import type { TimelineStateApi } from "./useTimelineState";

export function useTimelineClipActions(
  state: TimelineStateApi,
  drag: TimelineDragApi,
) {
  const combined = { ...state, ...drag };
  const {
    clipDurationSec,
    showState,
    timelinePlaying,
    setSelectedClip,
    sensitivity,
    upsertTimeline,
    upsertFxBlock,
    upsertScene,
    setTimelineTransport,
    setClipAudioAnalysis,
    pickNativeAudioFile,
    loadAudioFileFromPath,
    setDraggingSceneId,
    magneticSnap,
    setIsFileDragOver,
    lastHandledAudioDropAtRef,
    redactedDropTimerRef,
    setPaletteSelectedSceneId,
    setTimelineNotice,
    displayPlayheadSec,
    setDisplayPlayheadSec,
    livePlayheadSecRef,
    musicInputRef,
    lanesViewportRef,
    currentTimeline,
    contentDurationSec,
    viewportDurationSec,
    viewportWidthPx,
    effectiveBpm,
    resolvedSelectedClip,
    effectiveBlockRef,
    snapThresholdSec,
    baseSnapTargets,
    saveTimelineTracks,
  } = combined;

  const handleToggleLoop = () => {
    if (!currentTimeline) return;
    void upsertTimeline({
      ...currentTimeline,
      loop_timeline: !currentTimeline.loop_timeline,
    });
  };

  const handleSetLoopIn = useCallback(
    (atSec?: number) => {
      if (!currentTimeline) return;
      const t = Number(Math.max(0, atSec ?? livePlayheadSecRef.current).toFixed(3));
      const existingOut = currentTimeline.loop_out_sec;
      const nextOut =
        existingOut != null && existingOut > t + 0.1
          ? existingOut
          : Number(Math.max(t + 4, contentDurationSec || t + 4).toFixed(3));
      void upsertTimeline({
        ...currentTimeline,
        loop_region_enabled: true,
        loop_in_sec: t,
        loop_out_sec: nextOut,
      });
    },
    [contentDurationSec, currentTimeline, upsertTimeline],
  );

  const handleSetLoopOut = useCallback(
    (atSec?: number) => {
      if (!currentTimeline) return;
      const t = Number(Math.max(0.1, atSec ?? livePlayheadSecRef.current).toFixed(3));
      const existingIn = currentTimeline.loop_in_sec;
      const nextIn =
        existingIn != null && existingIn < t - 0.1
          ? existingIn
          : Number(Math.max(0, t - 4).toFixed(3));
      void upsertTimeline({
        ...currentTimeline,
        loop_region_enabled: true,
        loop_in_sec: nextIn,
        loop_out_sec: t,
      });
    },
    [currentTimeline, upsertTimeline],
  );

  const handleToggleLoopRegion = useCallback(() => {
    if (!currentTimeline) return;
    const nextEnabled = !currentTimeline.loop_region_enabled;
    const hasBounds =
      currentTimeline.loop_in_sec != null &&
      currentTimeline.loop_out_sec != null &&
      currentTimeline.loop_out_sec > currentTimeline.loop_in_sec + 0.05;
    void upsertTimeline({
      ...currentTimeline,
      loop_region_enabled: nextEnabled,
      loop_in_sec: hasBounds ? currentTimeline.loop_in_sec : 0,
      loop_out_sec: hasBounds
        ? currentTimeline.loop_out_sec
        : Number(Math.max(4, Math.min(16, contentDurationSec || 8)).toFixed(3)),
    });
  }, [contentDurationSec, currentTimeline, upsertTimeline]);

  const handleClearLoopRegion = useCallback(() => {
    if (!currentTimeline) return;
    void upsertTimeline({
      ...currentTimeline,
      loop_region_enabled: false,
      loop_in_sec: null,
      loop_out_sec: null,
    });
  }, [currentTimeline, upsertTimeline]);

  const handleAddMarker = useCallback(
    (label?: string, color?: string, atSec?: number) => {
      if (!currentTimeline) return;
      const t = Number(Math.max(0, atSec ?? livePlayheadSecRef.current).toFixed(3));
      const existing = currentTimeline.markers ?? [];
      const preset = SECTION_MARKER_PRESETS[existing.length % SECTION_MARKER_PRESETS.length];
      const nextMarker: TimelineMarkerDef = {
        id: `mk_${Date.now().toString(36)}_${existing.length + 1}`,
        time_sec: t,
        label: label ?? preset.label,
        color: color ?? preset.color,
      };
      const nextMarkers = [...existing, nextMarker].sort((a, b) => a.time_sec - b.time_sec);
      void upsertTimeline({
        ...currentTimeline,
        markers: nextMarkers,
      });
    },
    [currentTimeline, upsertTimeline],
  );

  const handleDeleteMarker = useCallback(
    (markerId: string) => {
      if (!currentTimeline) return;
      void upsertTimeline({
        ...currentTimeline,
        markers: (currentTimeline.markers ?? []).filter((m) => m.id !== markerId),
      });
    },
    [currentTimeline, upsertTimeline],
  );

  const handleJumpMarker = useCallback(
    (direction: "prev" | "next") => {
      if (!currentTimeline) return;
      const target = findAdjacentMarker(
        currentTimeline.markers,
        livePlayheadSecRef.current,
        direction,
      );
      if (!target) return;
      livePlayheadSecRef.current = target.time_sec;
      setDisplayPlayheadSec(target.time_sec);
      void setTimelineTransport(currentTimeline.id, timelinePlaying, target.time_sec);
    },
    [currentTimeline, setTimelineTransport, timelinePlaying],
  );

  const handleUpdateSelectedClipCurves = useCallback(
    (nextCurves: AutomationCurveDef[]) => {
      if (!currentTimeline || !resolvedSelectedClip) return;
      const { trackId, clipIndex } = resolvedSelectedClip;
      const nextTracks = currentTimeline.tracks.map((tr) =>
        tr.id !== trackId
          ? tr
          : {
              ...tr,
              clips: tr.clips.map((c, idx) =>
                idx === clipIndex ? { ...c, automation_curves: nextCurves } : c,
              ),
            },
      );
      void upsertTimeline(
        {
          ...currentTimeline,
          tracks: nextTracks,
        },
        "clip_automation_edit",
      );
    },
    [currentTimeline, resolvedSelectedClip, upsertTimeline],
  );

  const [pendingDeleteTrack, setPendingDeleteTrack] = useState<{
    id: string;
    name: string;
    clipCount: number;
  } | null>(null);

  const handleDeleteTrack = async (trackId: string, forceConfirmed = false) => {
    if (!currentTimeline) return;
    const target = currentTimeline.tracks.find((tr) => tr.id === trackId);
    if (!forceConfirmed && target && target.clips.length > 0) {
      setPendingDeleteTrack({
        id: target.id,
        name: target.name,
        clipCount: target.clips.length,
      });
      return;
    }
    await saveTimelineTracks(
      currentTimeline.tracks.filter((tr) => tr.id !== trackId),
    );
  };

  const handleAddClipAt = async (
    trackId: string,
    startSec: number,
    durationSec = clipDurationSec,
    overrideBlockRef?: string,
    sourceDurationSec?: number,
  ) => {
    const blockToUse = overrideBlockRef || effectiveBlockRef;
    if (!currentTimeline || !trackId || !blockToUse) return;
    const snappedStart = magneticSnap
      ? snapTimeSecToTargets(startSec, baseSnapTargets, snapThresholdSec).time_sec
      : startSec;
    const clip: ClipDef = {
      ref_block: blockToUse,
      start_sec: Math.max(0, Number(snappedStart.toFixed(3))),
      duration_sec: Math.max(0.1, Number(durationSec.toFixed(3))),
      fade_in_sec: 0,
      fade_out_sec: 0,
      inline_fx: [],
      ...(sourceDurationSec !== undefined
        ? { source_duration_sec: Number(sourceDurationSec.toFixed(6)) }
        : {}),
    };
    const lastTrack = currentTimeline.tracks[currentTimeline.tracks.length - 1];
    const trailingEmptyTrack =
      lastTrack &&
      lastTrack.clips.length === 0 &&
      (lastTrack.track_type ?? "untyped") === "untyped"
        ? lastTrack
        : null;
    const targetTrack =
      trackId === "__new__"
        ? trailingEmptyTrack
        : currentTimeline.tracks.find((t) => t.id === trackId) ?? null;

    if (!targetTrack || (targetTrack.track_type ?? "untyped") === "music") {
      if (targetTrack && targetTrack.track_type === "music") {
        setTimelineNotice(
          "Music track cannot hold Effect clips; created a new Effect track.",
        );
      }
      const newTrackId = `trk_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      const newTrack: TrackDef = {
        id: newTrackId,
        name: `Track ${currentTimeline.tracks.length + 1}`,
        track_type: "effect",
        target_group: "all",
        clips: [clip],
      };
      await saveTimelineTracks(
        [...currentTimeline.tracks, newTrack],
        undefined,
        undefined,
        true,
      );
      setSelectedClip({ trackId: newTrackId, clipIndex: 0 });
      return;
    }

    const { clips: nextClips, insertedIndex } = applySingleTrackOverwrite(
      clip,
      targetTrack.clips,
    );
    await saveTimelineTracks(
      currentTimeline.tracks.map((tr) =>
        tr.id === targetTrack.id
          ? {
              ...tr,
              track_type:
                (tr.track_type ?? "untyped") === "untyped"
                  ? "effect"
                  : tr.track_type,
              clips: nextClips,
            }
          : tr,
      ),
      undefined,
      undefined,
      true,
    );
    setSelectedClip({ trackId: targetTrack.id, clipIndex: insertedIndex });
  };

  const insertDecodedAudioClip = async (
    asset: DecodedAudioAsset,
    analysis: AudioAnalysisResult,
    trackId: string,
    atSec: number,
  ) => {
    if (!currentTimeline) return;
    setClipAudioAnalysis(asset.key, analysis, currentTimeline.id);

    const hasExistingMusic = currentTimeline.tracks.some((tr) =>
      tr.clips.some((c) => Boolean(c.audio_file)),
    );
    const snappedStart = magneticSnap
      ? snapTimeSecToTargets(atSec, baseSnapTargets, snapThresholdSec).time_sec
      : atSec;
    // Place the first song in an empty timeline cleanly at 0.0s
    const clipStart = !hasExistingMusic
      ? 0
      : Math.max(0, Number(snappedStart.toFixed(3)));
    const audioClip: ClipDef = {
      ref_block: null,
      start_sec: clipStart,
      duration_sec: asset.durationSec,
      fade_in_sec: 0,
      fade_out_sec: 0,
      inline_fx: [],
      audio_file: asset.key,
      source_duration_sec: asset.durationSec,
    };

    // Auto-sync Timeline BPM & beat-grid phase offset to the dropped song
    const syncedBpm = Math.max(
      20,
      Math.min(300, Math.round(analysis.estimated_bpm)),
    );
    const syncedOffset = Number(
      Math.max(0, clipStart + analysis.grid_offset_sec).toFixed(3),
    );
    const syncedTempoMap =
      currentTimeline.tempo_map.length > 0
        ? currentTimeline.tempo_map.map((pt, idx) =>
            idx === 0 ? { ...pt, bpm: syncedBpm } : pt,
          )
        : [{ at_sec: 0, bpm: syncedBpm }];

    const lastTrack = currentTimeline.tracks[currentTimeline.tracks.length - 1];
    const trailingEmptyTrack =
      lastTrack &&
      lastTrack.clips.length === 0 &&
      (lastTrack.track_type ?? "untyped") === "untyped"
        ? lastTrack
        : null;
    const targetTrack =
      trackId === "__new__"
        ? trailingEmptyTrack
        : currentTimeline.tracks.find((t) => t.id === trackId) ?? null;

    if (
      !targetTrack ||
      (targetTrack.track_type ?? "untyped") === "effect" ||
      (targetTrack.track_type ?? "untyped") === "color"
    ) {
      if (
        targetTrack &&
        (targetTrack.track_type === "effect" || targetTrack.track_type === "color")
      ) {
        setTimelineNotice(
          `${targetTrack.track_type === "color" ? "Color" : "Effect"} track cannot hold Music clips; created a new Music track.`,
        );
      }
      const newTrackId = `trk_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      const newTrack: TrackDef = {
        id: newTrackId,
        name: `Music ${currentTimeline.tracks.length + 1}`,
        track_type: "music",
        target_group: null,
        clips: [audioClip],
      };
      await saveTimelineTracks(
        [...currentTimeline.tracks, newTrack],
        undefined,
        {
          tempo_map: syncedTempoMap,
          grid_offset_sec: syncedOffset,
        },
        true,
      );
      setSelectedClip({ trackId: newTrackId, clipIndex: 0 });
    } else {
      const { clips: nextClips, insertedIndex } = applySingleTrackOverwrite(
        audioClip,
        targetTrack.clips,
      );
      await saveTimelineTracks(
        currentTimeline.tracks.map((tr) =>
          tr.id === targetTrack.id
            ? { ...tr, track_type: "music", clips: nextClips }
            : tr,
        ),
        undefined,
        {
          tempo_map: syncedTempoMap,
          grid_offset_sec: syncedOffset,
        },
        true,
      );
      setSelectedClip({ trackId: targetTrack.id, clipIndex: insertedIndex });
    }
  };

  const dropAudioFileToTrack = async (
    file: File,
    trackId: string,
    atSec: number,
  ) => {
    if (!currentTimeline) return;
    setTimelineNotice(null);
    const { asset, analysis } = await decodeAudioFile(file, sensitivity);
    await insertDecodedAudioClip(asset, analysis, trackId, atSec);
  };

  const nativeDropHandlerRef = useRef<
    (payload: { paths: string[]; x: number; y: number }) => void
  >(() => {});
  nativeDropHandlerRef.current = ({ paths, x, y }) => {
    if (!currentTimeline || paths.length === 0) return;
    const now = Date.now();
    if (now - lastHandledAudioDropAtRef.current < 300) return;
    const resolved = resolveNativeAudioDropTarget(
      paths,
      x,
      y,
      viewportWidthPx,
      viewportDurationSec,
      livePlayheadSecRef.current,
    );
    if (!resolved) return;
    lastHandledAudioDropAtRef.current = now;
    if (redactedDropTimerRef.current !== null) {
      window.clearTimeout(redactedDropTimerRef.current);
      redactedDropTimerRef.current = null;
    }
    setIsFileDragOver(false);
    setDraggingSceneId(null);
    void (async () => {
      try {
        setTimelineNotice(null);
        const { asset, analysis } = await loadAudioFileFromPath(
          resolved.audioPath,
          sensitivity,
        );
        await insertDecodedAudioClip(
          asset,
          analysis,
          resolved.targetTrackId,
          resolved.dropSec,
        );
      } catch (err) {
        setTimelineNotice(
          err instanceof Error
            ? `Failed to load dropped audio file: ${err.message}`
            : "Failed to load dropped audio file.",
        );
      }
    })();
  };

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | null = null;
    if (isTauriEnvironment()) {
      void listen<{ paths: string[]; x: number; y: number }>(
        "taktlight://native-file-drop",
        (event) => {
          if (!active || !event.payload) return;
          nativeDropHandlerRef.current(event.payload);
        },
      ).then((fn) => {
        if (!active) fn();
        else unlisten = fn;
      });
    }
    return () => {
      active = false;
      if (unlisten) unlisten();
      if (redactedDropTimerRef.current !== null) {
        window.clearTimeout(redactedDropTimerRef.current);
        redactedDropTimerRef.current = null;
      }
    };
  }, []);

  const handleAddMusicClick = async () => {
    if (!currentTimeline) return;
    if (isTauriEnvironment()) {
      setTimelineNotice(null);
      const pickedPath = await pickNativeAudioFile("Select Music File");
      if (!pickedPath) return;
      try {
        const { asset, analysis } = await loadAudioFileFromPath(
          pickedPath,
          sensitivity,
        );
        await insertDecodedAudioClip(
          asset,
          analysis,
          "__new__",
          displayPlayheadSec,
        );
      } catch (err) {
        setTimelineNotice(
          err instanceof Error
            ? err.message
            : "Failed to load selected audio file.",
        );
      }
      return;
    }
    musicInputRef.current?.click();
  };

  const switchTrackType = async (trackId: string, nextType: TrackType) => {
    if (!currentTimeline) return;
    const track = currentTimeline.tracks.find((t) => t.id === trackId);
    if (!track) return;
    const curType: TrackType = track.track_type ?? "untyped";
    if (curType === nextType) return;
    if (track.clips.length > 0 && nextType !== "untyped") {
      const incompatible = track.clips.filter((c) =>
        nextType === "music" ? !c.audio_file : Boolean(c.audio_file),
      );
      if (incompatible.length > 0) {
        const ok = window.confirm(
          `Track "${track.name}" has ${incompatible.length} incompatible clip(s). Switching to ${nextType} will remove them. Continue?`,
        );
        if (!ok) return;
      }
    }
    await saveTimelineTracks(
      currentTimeline.tracks.map((tr) =>
        tr.id === trackId
          ? {
              ...tr,
              track_type: nextType,
              clips:
                nextType === "music"
                  ? tr.clips.filter((c) => Boolean(c.audio_file))
                  : nextType === "effect" || nextType === "color"
                    ? tr.clips.filter((c) => !c.audio_file)
                    : tr.clips,
            }
          : tr,
      ),
    );
  };

  const dropSceneToTrack = async (
    sceneId: string,
    trackId: string,
    atSec: number,
    durationSec?: number,
  ) => {
    const scene = showState.scenes.find((s) => s.id === sceneId);
    if (scene?.timeline_ref) {
      setTimelineNotice("Cannot nest a Timeline Super-Scene inside another Timeline.");
      return;
    }
    let blockId = scene?.block_refs[0] ?? "";
    if (!blockId && scene) {
      blockId = `blk_scene_${scene.id}`;
      await upsertFxBlock({
        id: blockId,
        name: `${scene.name} Look`,
        target_group: scene.target_group ?? "all",
        duration_beats:
          scene.duration_unit === "seconds" ? 4 : (scene.duration_value ?? 4),
        duration_sec:
          scene.duration_unit === "seconds" ? (scene.duration_value ?? 2) : null,
        loop_block: true,
        elements: [],
      });
      await upsertScene({
        ...scene,
        block_refs: [blockId],
      });
    }
    if (!blockId) blockId = effectiveBlockRef;
    if (!blockId) return;
    const blockDef = showState.fx_library.find((b) => b.id === blockId);
    const seqElem = blockDef?.elements.find(
      (el): el is Extract<FxElementDef, { kind: "scene_sequence" }> =>
        el.kind === "scene_sequence",
    );
    const seqNaturalSec =
      seqElem && seqElem.steps.length > 0
        ? computeSceneSequenceDurationSec(seqElem.steps, effectiveBpm)
        : undefined;
    const resolvedDurationSec =
      durationSec ?? (seqNaturalSec && seqNaturalSec > 0.05 ? seqNaturalSec : clipDurationSec);
    setPaletteSelectedSceneId(sceneId);
    await handleAddClipAt(
      trackId,
      atSec,
      resolvedDurationSec,
      blockId,
      seqNaturalSec && seqNaturalSec > 0.05 ? seqNaturalSec : undefined,
    );
  };

  useEffect(() => {
    const onSceneDrop = (ev: Event) => {
      const ce = ev as CustomEvent<{
        sceneId: string;
        trackId: string;
        clientX: number;
      }>;
      if (!currentTimeline || !ce.detail?.sceneId) return;
      const targetEl = ev.target as HTMLElement | null;
      const rect = (
        lanesViewportRef.current ?? targetEl
      )?.getBoundingClientRect();
      const frac =
        rect && rect.width > 10 && Number.isFinite(ce.detail.clientX)
          ? Math.max(0, Math.min(1, (ce.detail.clientX - rect.left) / rect.width))
          : displayPlayheadSec / Math.max(0.1, viewportDurationSec);
      const dropSec = Number((frac * viewportDurationSec).toFixed(3));
      void dropSceneToTrack(ce.detail.sceneId, ce.detail.trackId, dropSec);
    };
    window.addEventListener("takt:scene-drop", onSceneDrop);
    return () => window.removeEventListener("takt:scene-drop", onSceneDrop);
  });

  const handleSplitClipAtPlayhead = async () => {
    if (!currentTimeline) return;
    const tSplit = livePlayheadSecRef.current;

    let targetTrackId = resolvedSelectedClip?.trackId ?? "";
    let targetClipIdx = resolvedSelectedClip?.clipIndex ?? -1;
    let targetClip = resolvedSelectedClip?.clip ?? null;

    if (
      !targetClip ||
      tSplit <= targetClip.start_sec + 0.05 ||
      tSplit >= targetClip.start_sec + targetClip.duration_sec - 0.05
    ) {
      targetClip = null;
      for (const trk of currentTimeline.tracks) {
        const idx = trk.clips.findIndex(
          (c) =>
            tSplit > c.start_sec + 0.05 &&
            tSplit < c.start_sec + c.duration_sec - 0.05,
        );
        if (idx !== -1) {
          targetTrackId = trk.id;
          targetClipIdx = idx;
          targetClip = trk.clips[idx];
          break;
        }
      }
    }

    if (!targetClip || targetClipIdx < 0) return;

    const leftDur = Number((tSplit - targetClip.start_sec).toFixed(3));
    const rightDur = Number(
      (targetClip.start_sec + targetClip.duration_sec - tSplit).toFixed(3),
    );
    const leftClip: ClipDef = {
      ...targetClip,
      duration_sec: leftDur,
      fade_in_sec: Math.min(targetClip.fade_in_sec, leftDur),
      fade_out_sec: 0,
      ...(targetClip.automation_curves
        ? {
            automation_curves: sliceAutomationCurvesForTrim(
              targetClip.automation_curves,
              0,
              leftDur,
            ),
          }
        : {}),
    };
    const rightClip: ClipDef = {
      ...targetClip,
      start_sec: Number(tSplit.toFixed(3)),
      duration_sec: rightDur,
      fade_in_sec: 0,
      fade_out_sec: Math.min(targetClip.fade_out_sec, rightDur),
      ...(targetClip.automation_curves
        ? {
            automation_curves: sliceAutomationCurvesForTrim(
              targetClip.automation_curves,
              leftDur,
              rightDur,
            ),
          }
        : {}),
    };

    await saveTimelineTracks(
      currentTimeline.tracks.map((tr) => {
        if (tr.id !== targetTrackId) return tr;
        const nextClips = [...tr.clips];
        nextClips.splice(targetClipIdx, 1, leftClip, rightClip);
        return { ...tr, clips: nextClips };
      }),
    );
    setSelectedClip({ trackId: targetTrackId, clipIndex: targetClipIdx + 1 });
  };

  const handleDuplicateSelectedClip = async () => {
    if (!currentTimeline || !resolvedSelectedClip) return;
    const { trackId, clip } = resolvedSelectedClip;
    const desiredStart = Number((clip.start_sec + clip.duration_sec).toFixed(3));
    const copy: ClipDef = {
      ...clip,
      start_sec: desiredStart,
    };
    const trk = currentTimeline.tracks.find((t) => t.id === trackId);
    if (!trk) return;
    const { clips: nextClips, insertedIndex } = applySingleTrackOverwrite(
      copy,
      trk.clips,
    );
    await saveTimelineTracks(
      currentTimeline.tracks.map((tr) =>
        tr.id === trackId ? { ...tr, clips: nextClips } : tr,
      ),
    );
    setSelectedClip({ trackId, clipIndex: insertedIndex });
  };


  return {
    handleToggleLoop,
    handleSetLoopIn,
    handleSetLoopOut,
    handleToggleLoopRegion,
    handleClearLoopRegion,
    handleAddMarker,
    handleDeleteMarker,
    handleJumpMarker,
    handleUpdateSelectedClipCurves,
    pendingDeleteTrack,
    setPendingDeleteTrack,
    handleDeleteTrack,
    handleAddClipAt,
    insertDecodedAudioClip,
    dropAudioFileToTrack,
    nativeDropHandlerRef,
    handleAddMusicClick,
    switchTrackType,
    dropSceneToTrack,
    handleSplitClipAtPlayhead,
    handleDuplicateSelectedClip,
  };
}

export type TimelineClipActionsApi = ReturnType<typeof useTimelineClipActions>;
