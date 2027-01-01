import {
useCallback,
useEffect
} from "react";
import {
type ClipDef,
type TimelineDef,
type TrackDef,
type TrackType
} from "../../lib/mixerLogic";
import {
applySingleTrackOverwrite,
clampTrimEndNonOverlapping,
clampTrimStartNonOverlapping,
computeRolledCutPair,
computeTimelineContentDurationSec,
ensureTrailingEmptyTrack,
isAbuttingClipPair,
maxTransitionSecForPair,
sanitizeTrackTransitions,
type SnapTarget,
snapTimeSecToTargets
} from "../../lib/timelineLogic";

import type { TimelineStateApi } from "./useTimelineState";

export function useTimelineDragAndKeys(state: TimelineStateApi) {
  const {
    setClipDragTick,
    timelinePlaying,
    setSelectedClip,
    setSelectedTransition,
    upsertTimeline,
    setTimelineTransport,
    magneticSnap,
    stretchToolActive,
    clipDragState,
    setClipDragState,
    setTimelineNotice,
    setDisplayPlayheadSec,
    lanesScrollRef,
    trackHeaderColRef,
    lanesViewportRef,
    localClipOverrideRef,
    pendingCommitTimelineRef,
    dragRafRef,
    scrubLastIpcMsRef,
    scrubLatestSecRef,
    activeSnapGuideRef,
    currentTimeline,
    viewportDurationSec,
    viewportWidthPx,
    snapThresholdSec,
    scrubSnapThresholdSec,
    baseSnapTargets,
    dragSnapTargets,
    getClipNaturalCycleSec,
  } = state;

  const saveTimelineTracks = useCallback(
    async (
      nextTracks: TrackDef[],
      coalesceKey?: string,
      extraPatch?: Partial<TimelineDef>,
      ensureFreeTrackBelow = false,
    ) => {
      if (!currentTimeline) return;
      const finalTracks = ensureFreeTrackBelow
        ? ensureTrailingEmptyTrack(nextTracks)
        : nextTracks;
      const nextContentDur = computeTimelineContentDurationSec(finalTracks);
      await upsertTimeline(
        {
          ...currentTimeline,
          ...extraPatch,
          duration_sec: Math.max(32, nextContentDur),
          tracks: finalTracks,
        },
        coalesceKey,
      );
    },
    [currentTimeline, upsertTimeline],
  );

  const commitClipUpdate = useCallback(
    (
      trackId: string,
      clipIndex: number,
      updater: (clip: ClipDef) => ClipDef,
      coalesceKey?: string,
      targetTrackId?: string,
      isDuplicate = false,
    ) => {
      if (!currentTimeline) return;
      pendingCommitTimelineRef.current = currentTimeline;

      if (targetTrackId === "__new__") {
        const srcTrack = currentTimeline.tracks.find((t) => t.id === trackId);
        const srcClip = srcTrack?.clips[clipIndex];
        if (!srcTrack || !srcClip) return;
        const clipType: TrackType = srcClip.audio_file ? "music" : "effect";
        const movedClip = updater(srcClip);
        const safeStart = Math.max(0, Number(movedClip.start_sec.toFixed(3)));
        const lastTrack = currentTimeline.tracks[currentTimeline.tracks.length - 1];
        const trailingEmptyTrack =
          lastTrack &&
          lastTrack.id !== trackId &&
          lastTrack.clips.length === 0 &&
          (lastTrack.track_type ?? "untyped") === "untyped"
            ? lastTrack
            : null;
        if (trailingEmptyTrack) {
          const nextTracks = currentTimeline.tracks.map((tr) => {
            if (tr.id === trackId && !isDuplicate) {
              return { ...tr, clips: tr.clips.filter((_, idx) => idx !== clipIndex) };
            }
            if (tr.id === trailingEmptyTrack.id) {
              return {
                ...tr,
                track_type: clipType,
                target_group: clipType === "music" ? null : "all",
                clips: [{ ...movedClip, start_sec: safeStart }],
              };
            }
            return tr;
          });
          void saveTimelineTracks(nextTracks, coalesceKey, undefined, true);
          setSelectedClip({ trackId: trailingEmptyTrack.id, clipIndex: 0 });
          return;
        }
        const newTrackId = `trk_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
        const newTrack: TrackDef = {
          id: newTrackId,
          name:
            clipType === "music"
              ? `Music ${currentTimeline.tracks.length + 1}`
              : `Track ${currentTimeline.tracks.length + 1}`,
          track_type: clipType,
          target_group: clipType === "music" ? null : "all",
          clips: [{ ...movedClip, start_sec: safeStart }],
        };
        const nextTracks = [
          ...currentTimeline.tracks.map((tr) =>
            tr.id === trackId && !isDuplicate
              ? { ...tr, clips: tr.clips.filter((_, idx) => idx !== clipIndex) }
              : tr,
          ),
          newTrack,
        ];
        void saveTimelineTracks(nextTracks, coalesceKey, undefined, true);
        setSelectedClip({ trackId: newTrackId, clipIndex: 0 });
        return;
      }

      if (targetTrackId && targetTrackId !== trackId) {
        const srcTrack = currentTimeline.tracks.find((t) => t.id === trackId);
        const dstTrack = currentTimeline.tracks.find((t) => t.id === targetTrackId);
        const srcClip = srcTrack?.clips[clipIndex];
        if (!srcTrack || !dstTrack || !srcClip) return;
        const clipType: TrackType = srcClip.audio_file ? "music" : "effect";
        const dstType: TrackType = dstTrack.track_type ?? "untyped";
        const isCompatible =
          dstType === "untyped" ||
          dstType === clipType ||
          (clipType === "effect" && dstType === "color");
        if (!isCompatible) {
          setTimelineNotice(`Cannot move ${clipType} clip onto a ${dstType} track.`);
          pendingCommitTimelineRef.current = null;
          localClipOverrideRef.current = null;
          return;
        }
        const rawMoved = updater(srcClip);
        const { clips: overwrittenDst, insertedIndex } = applySingleTrackOverwrite(
          { ...rawMoved, start_sec: Math.max(0, rawMoved.start_sec) },
          dstTrack.clips,
        );
        const nextTracks = currentTimeline.tracks.map((tr) => {
          if (tr.id === trackId && !isDuplicate) {
            return { ...tr, clips: tr.clips.filter((_, idx) => idx !== clipIndex) };
          }
          if (tr.id === targetTrackId) {
            return {
              ...tr,
              track_type: dstType === "untyped" ? clipType : dstType,
              clips: overwrittenDst,
            };
          }
          return tr;
        });
        void saveTimelineTracks(nextTracks, coalesceKey, undefined, true);
        setSelectedClip({
          trackId: targetTrackId,
          clipIndex: insertedIndex,
        });
        return;
      }

      const srcTrack = currentTimeline.tracks.find((t) => t.id === trackId);
      const srcClip = srcTrack?.clips[clipIndex];
      if (!srcTrack || !srcClip) return;
      const otherClips = isDuplicate
        ? srcTrack.clips
        : srcTrack.clips.filter((_, idx) => idx !== clipIndex);
      const rawUpdated = updater(srcClip);
      const nextClip: ClipDef = {
        ...rawUpdated,
        start_sec: Math.max(0, rawUpdated.start_sec),
        duration_sec: Math.max(0.1, rawUpdated.duration_sec),
      };

      const startChanged = Math.abs(nextClip.start_sec - srcClip.start_sec) > 1e-4;
      const durChanged = Math.abs(nextClip.duration_sec - srcClip.duration_sec) > 1e-4;

      let nextTrackClips: ClipDef[];
      let nextSelectedIdx = clipIndex;

      if (isDuplicate || (startChanged && !durChanged)) {
        const { clips, insertedIndex } = applySingleTrackOverwrite(
          nextClip,
          otherClips,
        );
        nextTrackClips = clips;
        nextSelectedIdx = insertedIndex;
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
        const trimmed: ClipDef = {
          ...nextClip,
          duration_sec: safeDur,
          fade_in_sec: Math.min(nextClip.fade_in_sec, safeDur * 0.5),
          fade_out_sec: Math.min(nextClip.fade_out_sec, safeDur * 0.5),
        };
        nextTrackClips = srcTrack.clips.map((c, idx) =>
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
        nextTrackClips = srcTrack.clips.map((c, idx) =>
          idx === clipIndex ? trimmed : c,
        );
      } else {
        nextTrackClips = srcTrack.clips.map((c, idx) =>
          idx === clipIndex ? nextClip : c,
        );
      }

      const nextTracks = currentTimeline.tracks.map((tr) =>
        tr.id === trackId
          ? { ...tr, clips: sanitizeTrackTransitions(nextTrackClips) }
          : tr,
      );
      void saveTimelineTracks(nextTracks, coalesceKey);
      setSelectedClip({ trackId, clipIndex: nextSelectedIdx });
    },
    [currentTimeline, saveTimelineTracks, setSelectedClip],
  );

  const setClipTransitionIn = useCallback(
    (trackId: string, clipIndex: number, rawDurationSec: number) => {
      if (!currentTimeline || clipIndex <= 0) return;
      const track = currentTimeline.tracks.find((t) => t.id === trackId);
      if (!track) return;
      const prev = track.clips[clipIndex - 1];
      const cur = track.clips[clipIndex];
      if (!prev || !cur || !isAbuttingClipPair(prev, cur)) return;
      const maxSec = maxTransitionSecForPair(prev, cur);
      const nextSec =
        rawDurationSec > 0.02
          ? Number(Math.min(maxSec, rawDurationSec).toFixed(3))
          : 0;
      const nextClips = track.clips.map((c, idx) => {
        if (idx === clipIndex - 1 && nextSec > 0) {
          return { ...c, fade_out_sec: 0 };
        }
        if (idx === clipIndex) {
          return {
            ...c,
            transition_in_sec: nextSec,
            ...(nextSec > 0 ? { fade_in_sec: 0 } : {}),
          };
        }
        return c;
      });
      void saveTimelineTracks(
        currentTimeline.tracks.map((tr) =>
          tr.id === trackId
            ? { ...tr, clips: sanitizeTrackTransitions(nextClips) }
            : tr,
        ),
      );
      if (nextSec > 0) {
        setSelectedTransition({ trackId, clipIndex });
      } else {
        setSelectedTransition(null);
      }
    },
    [currentTimeline, saveTimelineTracks, setSelectedTransition],
  );

  const commitRollCut = useCallback(
    (
      trackId: string,
      clipIndex: number,
      prevPatch: Partial<ClipDef>,
      curPatch: Partial<ClipDef>,
    ) => {
      if (!currentTimeline || clipIndex <= 0) return;
      const track = currentTimeline.tracks.find((t) => t.id === trackId);
      if (!track) return;
      const prev = track.clips[clipIndex - 1];
      const cur = track.clips[clipIndex];
      if (!prev || !cur) return;
      const nextPrev: ClipDef = { ...prev, ...prevPatch };
      const nextCur: ClipDef = { ...cur, ...curPatch };
      const nextClips = track.clips.map((c, idx) => {
        if (idx === clipIndex - 1) return nextPrev;
        if (idx === clipIndex) return nextCur;
        return c;
      });
      void saveTimelineTracks(
        currentTimeline.tracks.map((tr) =>
          tr.id === trackId
            ? { ...tr, clips: sanitizeTrackTransitions(nextClips) }
            : tr,
        ),
      );
      if ((nextCur.transition_in_sec ?? 0) > 1e-4) {
        setSelectedTransition({ trackId, clipIndex });
      }
    },
    [currentTimeline, saveTimelineTracks, setSelectedTransition],
  );

  // Global pointer drag handler (move, duplicate_move, trim_start, trim_end, fade_in, fade_out, scrub)
  useEffect(() => {
    if (!clipDragState || !currentTimeline) return;

    const getViewportWidth = () => {
      const rect = lanesViewportRef.current?.getBoundingClientRect();
      return rect && rect.width > 10 ? rect.width : viewportWidthPx;
    };

    let committed = false;
    let rollActivated = false;

    const prevBodyCursor =
      typeof document !== "undefined" ? document.body.style.cursor : "";
    if (typeof document !== "undefined") {
      document.body.style.cursor =
        clipDragState.mode === "roll_cut"
          ? "col-resize"
          : clipDragState.mode === "move" ||
              clipDragState.mode === "duplicate_move"
            ? "grabbing"
            : "ew-resize";
    }

    const onPointerMove = (e: PointerEvent | globalThis.MouseEvent) => {
      if (committed) return;
      if (
        !Number.isFinite(e.clientX) ||
        !Number.isFinite(clipDragState.initialClientX)
      ) {
        return;
      }
      const vw = getViewportWidth();
      const dxSec =
        ((e.clientX - clipDragState.initialClientX) / vw) * viewportDurationSec;

      if (clipDragState.mode === "scrub") {
        const rect = lanesViewportRef.current?.getBoundingClientRect();
        const headerRect = trackHeaderColRef.current?.getBoundingClientRect();
        const left = rect?.left ?? 0;
        let effectiveClientX = e.clientX;
        if (headerRect && headerRect.width > 0 && e.clientX < headerRect.right) {
          const scroller = lanesScrollRef.current;
          if (scroller && scroller.scrollLeft > 0) {
            const delta = Math.max(4, Math.min(24, (headerRect.right - e.clientX) * 0.25));
            scroller.scrollLeft = Math.max(0, scroller.scrollLeft - delta);
          }
          effectiveClientX = headerRect.right;
        }
        const refreshedLeft =
          lanesViewportRef.current?.getBoundingClientRect().left ?? left;
        const frac = Math.max(0, Math.min(1, (effectiveClientX - refreshedLeft) / vw));
        const rawSec = frac * viewportDurationSec;
        const snapRes = magneticSnap
          ? snapTimeSecToTargets(rawSec, baseSnapTargets, scrubSnapThresholdSec)
          : { time_sec: Number(rawSec.toFixed(3)), snappedTo: null };
        activeSnapGuideRef.current = snapRes.snappedTo;
        const sec = snapRes.time_sec;
        // Instant local update + throttled backend IPC (eliminates scrub lag!)
        setDisplayPlayheadSec(sec);
        scrubLatestSecRef.current = sec;
        const nowMs =
          typeof performance !== "undefined" ? performance.now() : Date.now();
        if (nowMs - scrubLastIpcMsRef.current >= 35) {
          scrubLastIpcMsRef.current = nowMs;
          void setTimelineTransport(currentTimeline.id, timelinePlaying, sec);
        }
        return;
      }

      if (clipDragState.mode === "loop_in" || clipDragState.mode === "loop_out") {
        const rect = lanesViewportRef.current?.getBoundingClientRect();
        const left = rect?.left ?? 0;
        const frac = Math.max(0, Math.min(1, (e.clientX - left) / vw));
        const rawSec = frac * viewportDurationSec;
        const snapRes = magneticSnap
          ? snapTimeSecToTargets(rawSec, baseSnapTargets, scrubSnapThresholdSec)
          : { time_sec: Number(rawSec.toFixed(3)), snappedTo: null };
        activeSnapGuideRef.current = snapRes.snappedTo;
        const sec = Math.max(0, Number(snapRes.time_sec.toFixed(3)));
        if (clipDragState.mode === "loop_in") {
          const curOut = currentTimeline.loop_out_sec ?? Math.max(sec + 2, 4);
          const nextIn = Math.min(sec, Math.max(0, curOut - 0.1));
          void upsertTimeline(
            {
              ...currentTimeline,
              loop_region_enabled: true,
              loop_in_sec: Number(nextIn.toFixed(3)),
              loop_out_sec: curOut,
            },
            "loop_bracket_drag",
          );
        } else {
          const curIn = currentTimeline.loop_in_sec ?? 0;
          const nextOut = Math.max(sec, curIn + 0.1);
          void upsertTimeline(
            {
              ...currentTimeline,
              loop_region_enabled: true,
              loop_in_sec: curIn,
              loop_out_sec: Number(nextOut.toFixed(3)),
            },
            "loop_bracket_drag",
          );
        }
        return;
      }

      const { trackId, clipIndex } = clipDragState;
      if (!trackId || clipIndex === undefined) return;

      const scheduleClipOverride = (
        patch: Partial<ClipDef>,
        targetTrackId?: string,
        isDuplicate = false,
        prevClipPatch?: Partial<ClipDef>,
      ) => {
        localClipOverrideRef.current = {
          trackId,
          clipIndex,
          targetTrackId,
          isDuplicate,
          patch,
          prevClipPatch,
        };
        if (dragRafRef.current !== null) return;
        dragRafRef.current = requestAnimationFrame(() => {
          dragRafRef.current = null;
          setClipDragTick((t) => t + 1);
        });
      };

      if (
        clipDragState.mode === "move" ||
        clipDragState.mode === "duplicate_move"
      ) {
        const isDuplicate = clipDragState.mode === "duplicate_move";
        const rawStart = Math.max(0, clipDragState.initialStartSec + dxSec);
        const snapRes = magneticSnap
          ? snapTimeSecToTargets(rawStart, dragSnapTargets, snapThresholdSec)
          : { time_sec: Number(rawStart.toFixed(3)), snappedTo: null };
        activeSnapGuideRef.current = snapRes.snappedTo;
        const snappedStart = snapRes.time_sec;

        let hoveredTrackId = trackId;
        if (Number.isFinite(e.clientY)) {
          const laneEls = document.querySelectorAll<HTMLElement>(
            "[data-track-lane-id]",
          );
          laneEls.forEach((el) => {
            const r = el.getBoundingClientRect();
            if (r.height > 1 && e.clientY >= r.top && e.clientY <= r.bottom) {
              const tid = el.getAttribute("data-track-lane-id");
              if (tid) hoveredTrackId = tid;
            }
          });
          const newTrackZone = document.querySelector<HTMLElement>(
            '[data-testid="timeline-new-track-dropzone"]',
          );
          if (newTrackZone) {
            const zr = newTrackZone.getBoundingClientRect();
            if (zr.height > 1 && e.clientY >= zr.top && e.clientY <= zr.bottom + 40) {
              hoveredTrackId = "__new__";
            }
          }
        }

        let resolvedTarget = hoveredTrackId;
        if (hoveredTrackId !== "__new__") {
          const srcTrk = currentTimeline.tracks.find((t) => t.id === trackId);
          const srcClip = srcTrk?.clips[clipIndex];
          const clipType: TrackType = srcClip?.audio_file ? "music" : "effect";
          const targetTrk = currentTimeline.tracks.find(
            (t) => t.id === hoveredTrackId,
          );
          const dstType: TrackType = targetTrk?.track_type ?? "untyped";
          const isCompatible =
            dstType === "untyped" ||
            dstType === clipType ||
            (clipType === "effect" && dstType === "color");
          if (!isCompatible) {
            resolvedTarget = trackId;
          }
        }

        scheduleClipOverride(
          { start_sec: Math.max(0, snappedStart) },
          resolvedTarget,
          isDuplicate,
        );
      } else if (clipDragState.mode === "trim_start") {
        const origEnd =
          clipDragState.initialStartSec + clipDragState.initialDurationSec;
        const srcTrk = currentTimeline.tracks.find((t) => t.id === trackId);
        const srcClip = srcTrk?.clips[clipIndex];
        const otherClips = srcTrk
          ? srcTrk.clips.filter((_, idx) => idx !== clipIndex)
          : [];
        const rawStart = Math.max(
          0,
          Math.min(origEnd - 0.1, clipDragState.initialStartSec + dxSec),
        );
        const snapRes = magneticSnap
          ? snapTimeSecToTargets(rawStart, dragSnapTargets, snapThresholdSec)
          : { time_sec: Number(rawStart.toFixed(6)), snappedTo: null };
        activeSnapGuideRef.current = snapRes.snappedTo;
        const snappedStart = snapRes.time_sec;
        const safeStart = clampTrimStartNonOverlapping(
          snappedStart,
          origEnd,
          otherClips,
        );
        const nextDur = Number(Math.max(0.1, origEnd - safeStart).toFixed(6));
        const isFxClip = Boolean(srcClip && !srcClip.audio_file);
        const prevCycleSec =
          clipDragState.naturalCycleSec || clipDragState.initialDurationSec;
        const baseNatSec = srcClip ? getClipNaturalCycleSec(srcClip) : prevCycleSec;
        let stretchPatch: Partial<ClipDef> = {};
        if (isFxClip && stretchToolActive && baseNatSec > 0.05) {
          // Rate-Stretch: scale cycle length proportionally with dragged clip length
          const stretchedCycle =
            prevCycleSec * (nextDur / Math.max(0.05, clipDragState.initialDurationSec));
          const phaseScale = baseNatSec / Math.max(0.05, stretchedCycle);
          stretchPatch = {
            time_stretch: true,
            source_duration_sec: Number((nextDur * phaseScale).toFixed(6)),
          };
        } else if (
          isFxClip &&
          srcClip?.time_stretch &&
          srcClip.source_duration_sec &&
          clipDragState.initialDurationSec > 0.05
        ) {
          // Normal Trim on a stretched clip: preserve stretched speed & loop cleanly
          const preservedPhaseScale =
            srcClip.source_duration_sec / clipDragState.initialDurationSec;
          stretchPatch = {
            time_stretch: true,
            source_duration_sec: Number((nextDur * preservedPhaseScale).toFixed(6)),
          };
        }
        scheduleClipOverride({
          start_sec: safeStart,
          duration_sec: nextDur,
          fade_in_sec: Math.min(clipDragState.initialFadeInSec, nextDur * 0.5),
          fade_out_sec: Math.min(clipDragState.initialFadeOutSec, nextDur * 0.5),
          ...stretchPatch,
        });
      } else if (clipDragState.mode === "trim_end") {
        const srcTrk = currentTimeline.tracks.find((t) => t.id === trackId);
        const srcClip = srcTrk?.clips[clipIndex];
        const otherClips = srcTrk
          ? srcTrk.clips.filter((_, idx) => idx !== clipIndex)
          : [];
        const rawEnd = Math.max(
          clipDragState.initialStartSec + 0.1,
          clipDragState.initialStartSec +
            clipDragState.initialDurationSec +
            dxSec,
        );
        const snapRes = magneticSnap
          ? snapTimeSecToTargets(rawEnd, dragSnapTargets, snapThresholdSec)
          : { time_sec: Number(rawEnd.toFixed(6)), snappedTo: null };
        activeSnapGuideRef.current = snapRes.snappedTo;
        const snappedEnd = snapRes.time_sec;
        const clampedEnd = clampTrimEndNonOverlapping(
          clipDragState.initialStartSec,
          snappedEnd,
          otherClips,
          Number.POSITIVE_INFINITY,
        );
        const nextDur = Number(
          Math.max(0.1, clampedEnd - clipDragState.initialStartSec).toFixed(6),
        );
        const isFxClip = Boolean(srcClip && !srcClip.audio_file);
        const prevCycleSec =
          clipDragState.naturalCycleSec || clipDragState.initialDurationSec;
        const baseNatSec = srcClip ? getClipNaturalCycleSec(srcClip) : prevCycleSec;
        let stretchPatch: Partial<ClipDef> = {};
        if (isFxClip && stretchToolActive && baseNatSec > 0.05) {
          // Rate-Stretch: scale cycle length proportionally with dragged clip length
          const stretchedCycle =
            prevCycleSec * (nextDur / Math.max(0.05, clipDragState.initialDurationSec));
          const phaseScale = baseNatSec / Math.max(0.05, stretchedCycle);
          stretchPatch = {
            time_stretch: true,
            source_duration_sec: Number((nextDur * phaseScale).toFixed(6)),
          };
        } else if (
          isFxClip &&
          srcClip?.time_stretch &&
          srcClip.source_duration_sec &&
          clipDragState.initialDurationSec > 0.05
        ) {
          // Normal Trim on a stretched clip: preserve stretched speed & loop cleanly
          const preservedPhaseScale =
            srcClip.source_duration_sec / clipDragState.initialDurationSec;
          stretchPatch = {
            time_stretch: true,
            source_duration_sec: Number((nextDur * preservedPhaseScale).toFixed(6)),
          };
        }
        scheduleClipOverride({
          duration_sec: nextDur,
          fade_in_sec: Math.min(clipDragState.initialFadeInSec, nextDur * 0.5),
          fade_out_sec: Math.min(clipDragState.initialFadeOutSec, nextDur * 0.5),
          ...stretchPatch,
        });
      } else if (clipDragState.mode === "fade_in") {
        const maxFade = Math.max(
          0,
          clipDragState.initialDurationSec - clipDragState.initialFadeOutSec,
        );
        const nextFade = Number(
          Math.max(
            0,
            Math.min(maxFade, clipDragState.initialFadeInSec + dxSec),
          ).toFixed(2),
        );
        scheduleClipOverride({ fade_in_sec: nextFade });
      } else if (clipDragState.mode === "fade_out") {
        const maxFade = Math.max(
          0,
          clipDragState.initialDurationSec - clipDragState.initialFadeInSec,
        );
        const nextFade = Number(
          Math.max(
            0,
            Math.min(maxFade, clipDragState.initialFadeOutSec - dxSec),
          ).toFixed(2),
        );
        scheduleClipOverride({ fade_out_sec: nextFade });
      } else if (
        clipDragState.mode === "transition_left" ||
        clipDragState.mode === "transition_right"
      ) {
        // Symmetric Resolve-style transition resize centered on the cut seam
        const base = clipDragState.initialTransitionInSec ?? 0;
        const maxT = clipDragState.maxTransitionSec ?? clipDragState.initialDurationSec;
        const delta =
          clipDragState.mode === "transition_right" ? dxSec * 2 : -dxSec * 2;
        const raw = base + delta;
        const nextTrans =
          raw < 0.05 ? 0 : Number(Math.max(0, Math.min(maxT, raw)).toFixed(2));
        scheduleClipOverride({
          transition_in_sec: nextTrans,
          ...(nextTrans > 0 ? { fade_in_sec: 0 } : {}),
        });
      } else if (clipDragState.mode === "roll_cut") {
        // DaVinci Resolve-style rolling edit: slide cut point (and crossfade) between abutting clips
        if (!rollActivated) {
          if (Math.abs(e.clientX - clipDragState.initialClientX) < 3) {
            return;
          }
          rollActivated = true;
        }
        const srcTrk = currentTimeline.tracks.find((t) => t.id === trackId);
        const rawPrev = clipIndex > 0 ? srcTrk?.clips[clipIndex - 1] : undefined;
        const rawCur = srcTrk?.clips[clipIndex];
        if (!rawPrev || !rawCur) return;

        const baseTrans = clipDragState.initialTransitionInSec ?? 0;
        const rawCut = clipDragState.initialStartSec + dxSec;

        let targetCut = Number(rawCut.toFixed(4));
        let snapGuide: SnapTarget | null = null;
        if (magneticSnap) {
          const snapCut = snapTimeSecToTargets(
            rawCut,
            dragSnapTargets,
            snapThresholdSec,
          );
          let bestDist = snapCut.snappedTo
            ? Math.abs(snapCut.time_sec - rawCut)
            : Number.POSITIVE_INFINITY;
          if (snapCut.snappedTo) {
            targetCut = snapCut.time_sec;
            snapGuide = snapCut.snappedTo;
          }
          if (baseTrans > 0.01) {
            const availPrev = Math.max(0.1, rawCut - rawPrev.start_sec);
            const availCur = Math.max(
              0.1,
              rawCur.start_sec + rawCur.duration_sec - rawCut,
            );
            const half = Math.min(baseTrans, Math.min(availPrev, availCur)) * 0.5;
            const snapStart = snapTimeSecToTargets(
              rawCut - half,
              dragSnapTargets,
              snapThresholdSec * 0.85,
            );
            if (snapStart.snappedTo) {
              const dStart = Math.abs(snapStart.time_sec - (rawCut - half));
              if (dStart < bestDist * 0.85) {
                bestDist = dStart;
                targetCut = snapStart.time_sec + half;
                snapGuide = snapStart.snappedTo;
              }
            }
            const snapEnd = snapTimeSecToTargets(
              rawCut + half,
              dragSnapTargets,
              snapThresholdSec * 0.85,
            );
            if (snapEnd.snappedTo) {
              const dEnd = Math.abs(snapEnd.time_sec - (rawCut + half));
              if (dEnd < bestDist * 0.85) {
                bestDist = dEnd;
                targetCut = snapEnd.time_sec - half;
                snapGuide = snapEnd.snappedTo;
              }
            }
          }
        }
        activeSnapGuideRef.current = snapGuide;
        const rolled = computeRolledCutPair(rawPrev, rawCur, targetCut, baseTrans);
        scheduleClipOverride(rolled.cur, undefined, false, rolled.prev);
      }
    };

    const onPointerUp = () => {
      if (committed) return;
      committed = true;
      activeSnapGuideRef.current = null;

      if (dragRafRef.current !== null) {
        cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }

      if (clipDragState.mode === "scrub") {
        if (scrubLatestSecRef.current !== null) {
          void setTimelineTransport(
            currentTimeline.id,
            timelinePlaying,
            scrubLatestSecRef.current,
          );
          scrubLatestSecRef.current = null;
        }
        setClipDragState(null);
        return;
      }

      const ov = localClipOverrideRef.current;
      if (ov) {
        // Hold optimistic override until store commits the new timeline (prevents drop flicker)
        pendingCommitTimelineRef.current = currentTimeline;
        if (
          clipDragState.mode === "transition_left" ||
          clipDragState.mode === "transition_right"
        ) {
          setClipTransitionIn(
            ov.trackId,
            ov.clipIndex,
            ov.patch.transition_in_sec ?? 0,
          );
        } else if (clipDragState.mode === "roll_cut" && ov.prevClipPatch) {
          commitRollCut(ov.trackId, ov.clipIndex, ov.prevClipPatch, ov.patch);
        } else {
          commitClipUpdate(
            ov.trackId,
            ov.clipIndex,
            (c) => ({
              ...c,
              ...ov.patch,
            }),
            undefined,
            ov.targetTrackId,
            Boolean(ov.isDuplicate),
          );
        }
      }
      setClipDragState(null);
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("mousemove", onPointerMove);
    window.addEventListener("mouseup", onPointerUp);
    return () => {
      activeSnapGuideRef.current = null;
      if (typeof document !== "undefined") {
        document.body.style.cursor = prevBodyCursor;
      }
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("mousemove", onPointerMove);
      window.removeEventListener("mouseup", onPointerUp);
    };
  }, [
    baseSnapTargets,
    clipDragState,
    commitClipUpdate,
    commitRollCut,
    currentTimeline,
    dragSnapTargets,
    magneticSnap,
    scrubSnapThresholdSec,
    setClipTransitionIn,
    setTimelineTransport,
    snapThresholdSec,
    stretchToolActive,
    timelinePlaying,
    viewportDurationSec,
    viewportWidthPx,
  ]);


  return {
    saveTimelineTracks,
    commitClipUpdate,
    setClipTransitionIn,
    commitRollCut,
  };
}

export type TimelineDragApi = ReturnType<typeof useTimelineDragAndKeys>;
