import {
useCallback,
useEffect,
useLayoutEffect,
useMemo
} from "react";
import {
type ClipDef,
type TrackDef
} from "../../lib/mixerLogic";
import {
applySingleTrackOverwrite,
computeZoomAdaptiveRulerTicks,
getEffectiveTransitionSec,
isAbuttingClipPair,
sanitizeTrackTransitions,
selectAutoFillHitTimes,
snapTimeSecToTargets
} from "../../lib/timelineLogic";

import { useTaktStore } from "../../store/useTaktStore";
import { useTimelineClipActions } from "./useTimelineClipActions";
import { useTimelineDragAndKeys } from "./useTimelineDragAndKeys";
import { type TimelineEditorProps,useTimelineState } from "./useTimelineState";

export function useTimelineEditor(props: TimelineEditorProps) {
  const state = useTimelineState(props);
  const drag = useTimelineDragAndKeys(state);
  const clipActions = useTimelineClipActions(state, drag);
  const combined = { ...state, ...drag, ...clipActions };
  const {
    showState,
    cycleWaveformRenderMode,
    timelinePlaying,
    setSelectedClip,
    selectedTransition,
    setSelectedTransition,
    timeUnit,
    setTimelineTransport,
    undoShow,
    redoShow,
    magneticSnap,
    timelineZoom,
    setTimelineZoom,
    kicksPopoverOpen,
    setKicksPopoverOpen,
    toolsPopoverOpen,
    setToolsPopoverOpen,
    toolsPopoverRef,
    kicksSelectedBlockId,
    kicksTriggerBand,
    kicksAutoDuration,
    kicksCustomDurationSec,
    kicksTrackMode,
    kicksCadence,
    kicksCadenceOffset,
    kicksCountMode,
    kicksCustomCount,
    kicksPopoverRef,
    setTimelineNotice,
    displayPlayheadSec,
    setDisplayPlayheadSec,
    lanesScrollRef,
    trackHeaderColRef,
    lanesViewportRef,
    scrubLatestSecRef,
    currentTimeline,
    viewportDurationSec,
    pxPerSec,
    viewportWidthPx,
    timelineZoomRef,
    viewportDurationSecRef,
    viewportWidthPxRef,
    pendingZoomAnchorRef,
    effectiveBpm,
    resolvedSelectedClip,
    effectiveBlockRef,
    timelineTransients,
    beatGridMarkers,
    scrubSnapThresholdSec,
    baseSnapTargets,
    saveTimelineTracks,
    setClipTransitionIn,
    handleSetLoopIn,
    handleSetLoopOut,
    handleAddMarker,
    handleJumpMarker,
    handleDuplicateSelectedClip,
  } = combined;

  useEffect(() => {
    const onToggleCurves = () => {
      const cur = useTaktStore.getState().timelineAutomationDrawerOpen;
      useTaktStore.getState().setTimelineAutomationDrawerOpen(!cur);
    };
    window.addEventListener("taktlight:toggle-clip-curves", onToggleCurves);
    return () =>
      window.removeEventListener("taktlight:toggle-clip-curves", onToggleCurves);
  }, []);

  const handleDeleteSelectedClip = useCallback(async () => {
    if (!currentTimeline || !resolvedSelectedClip) return;
    const { trackId, clipIndex } = resolvedSelectedClip;
    await saveTimelineTracks(
      currentTimeline.tracks.map((tr) =>
        tr.id === trackId
          ? {
              ...tr,
              clips: sanitizeTrackTransitions(
                tr.clips.filter((_, idx) => idx !== clipIndex),
              ),
            }
          : tr,
      ),
    );
    setSelectedTransition(null);
    setSelectedClip(null);
  }, [currentTimeline, resolvedSelectedClip, saveTimelineTracks, setSelectedClip]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (!currentTimeline) return;

      if (e.code === "Space") {
        e.preventDefault();
        void setTimelineTransport(currentTimeline.id, !timelinePlaying);
      } else if (e.key === "Home") {
        e.preventDefault();
        setDisplayPlayheadSec(0);
        void setTimelineTransport(currentTimeline.id, false, 0);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (selectedTransition) {
          e.preventDefault();
          setClipTransitionIn(
            selectedTransition.trackId,
            selectedTransition.clipIndex,
            0,
          );
        } else if (resolvedSelectedClip) {
          e.preventDefault();
          void handleDeleteSelectedClip();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
        if (resolvedSelectedClip) {
          e.preventDefault();
          void handleDuplicateSelectedClip();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) {
          void redoShow();
        } else {
          void undoShow();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        void redoShow();
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        const lower = e.key.toLowerCase();
        if (lower === "i") {
          e.preventDefault();
          handleSetLoopIn();
        } else if (lower === "o") {
          e.preventDefault();
          handleSetLoopOut();
        } else if (lower === "m") {
          e.preventDefault();
          handleAddMarker();
        } else if (lower === "t") {
          if (selectedTransition) {
            e.preventDefault();
            setClipTransitionIn(
              selectedTransition.trackId,
              selectedTransition.clipIndex,
              0,
            );
          } else if (resolvedSelectedClip) {
            const { trackId, clipIndex } = resolvedSelectedClip;
            const trk = currentTimeline.tracks.find((t) => t.id === trackId);
            const targetIdx =
              trk &&
              clipIndex > 0 &&
              isAbuttingClipPair(trk.clips[clipIndex - 1], trk.clips[clipIndex])
                ? clipIndex
                : trk &&
                    clipIndex + 1 < trk.clips.length &&
                    isAbuttingClipPair(
                      trk.clips[clipIndex],
                      trk.clips[clipIndex + 1],
                    )
                  ? clipIndex + 1
                  : -1;
            if (trk && targetIdx > 0) {
              e.preventDefault();
              const curT = getEffectiveTransitionSec(
                trk.clips[targetIdx - 1],
                trk.clips[targetIdx],
              );
              const defaultSec =
                timeUnit === "beats" ? 60 / Math.max(20, effectiveBpm) : 0.5;
              setClipTransitionIn(trackId, targetIdx, curT > 1e-4 ? 0 : defaultSec);
            }
          }
        } else if (e.key === "[") {
          e.preventDefault();
          handleJumpMarker("prev");
        } else if (e.key === "]") {
          e.preventDefault();
          handleJumpMarker("next");
        } else if (e.key === "w" || e.key === "W") {
          e.preventDefault();
          cycleWaveformRenderMode();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    currentTimeline,
    cycleWaveformRenderMode,
    effectiveBpm,
    handleAddMarker,
    handleDeleteSelectedClip,
    handleJumpMarker,
    handleSetLoopIn,
    handleSetLoopOut,
    redoShow,
    resolvedSelectedClip,
    selectedTransition,
    setClipTransitionIn,
    setTimelineTransport,
    timeUnit,
    timelinePlaying,
    undoShow,
  ]);

  useEffect(() => {
    if (!kicksPopoverOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        kicksPopoverRef.current &&
        !kicksPopoverRef.current.contains(e.target as Node)
      ) {
        setKicksPopoverOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setKicksPopoverOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointerDown, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [kicksPopoverOpen]);

  useEffect(() => {
    if (!toolsPopoverOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        toolsPopoverRef.current &&
        !toolsPopoverRef.current.contains(e.target as Node)
      ) {
        setToolsPopoverOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setToolsPopoverOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointerDown, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [toolsPopoverOpen]);

  const autoFillSceneOptions = useMemo(() => {
    const opts: Array<{ blockId: string; label: string }> = [];
    const seen = new Set<string>();
    for (const sc of showState.scenes) {
      if (sc.timeline_ref || sc.block_refs.length === 0) continue;
      const blkId = sc.block_refs[0];
      if (!blkId || seen.has(blkId)) continue;
      seen.add(blkId);
      opts.push({
        blockId: blkId,
        label: sc.bank ? `${sc.name} (${sc.bank})` : sc.name,
      });
    }
    for (const blk of showState.fx_library) {
      if (seen.has(blk.id)) continue;
      if (blk.elements.some((el) => el.kind === "scene_sequence")) continue;
      seen.add(blk.id);
      opts.push({ blockId: blk.id, label: blk.name });
    }
    return opts;
  }, [showState.fx_library, showState.scenes]);

  const resolvedKicksBlockId = useMemo(() => {
    if (
      kicksSelectedBlockId &&
      autoFillSceneOptions.some((o) => o.blockId === kicksSelectedBlockId)
    ) {
      return kicksSelectedBlockId;
    }
    if (
      resolvedSelectedClip?.clip.ref_block &&
      autoFillSceneOptions.some(
        (o) => o.blockId === resolvedSelectedClip.clip.ref_block,
      )
    ) {
      return resolvedSelectedClip.clip.ref_block;
    }
    return autoFillSceneOptions[0]?.blockId ?? effectiveBlockRef;
  }, [
    autoFillSceneOptions,
    effectiveBlockRef,
    kicksSelectedBlockId,
    resolvedSelectedClip,
  ]);

  const kicksPreviewTimes = useMemo(() => {
    if (kicksTriggerBand === "beat") {
      return beatGridMarkers;
    }
    const allBand = timelineTransients.filter(
      (m) => m.band === kicksTriggerBand,
    );
    const strong = allBand.filter((m) => m.strength >= 0.35);
    const chosen = strong.length > 0 ? strong : allBand;
    if (chosen.length > 0) {
      return chosen.map((m) => m.time_sec);
    }
    return kicksTriggerBand === "kick"
      ? beatGridMarkers.filter((_, i) => i % 2 === 0)
      : [];
  }, [beatGridMarkers, kicksTriggerBand, timelineTransients]);

  const resolvedKicksMaxCount =
    kicksCountMode === "all"
      ? null
      : kicksCountMode === "custom"
        ? Math.max(1, Math.floor(kicksCustomCount) || 1)
        : Number(kicksCountMode);

  const resolvedKicksHitDur = kicksAutoDuration
    ? Number(
        Math.min(0.25, Math.max(0.1, (60 / Math.max(20, effectiveBpm)) * 0.45)).toFixed(3),
      )
    : Math.max(0.05, Number(kicksCustomDurationSec) || 0.2);

  const resolvedKicksOffset = Math.max(
    0,
    Math.min(kicksCadence - 1, kicksCadenceOffset),
  );

  const kicksFillTimes = useMemo(() => {
    return selectAutoFillHitTimes({
      hitTimes: kicksPreviewTimes,
      startFromSec: displayPlayheadSec,
      cadence: kicksCadence,
      offset: resolvedKicksOffset,
      maxCount: resolvedKicksMaxCount,
      minGapSec: resolvedKicksHitDur,
    });
  }, [
    displayPlayheadSec,
    kicksCadence,
    kicksPreviewTimes,
    resolvedKicksHitDur,
    resolvedKicksMaxCount,
    resolvedKicksOffset,
  ]);

  // Auto-Fill Kicks/Snares/Beats: places the chosen FX scene on detected hits
  const handleAutoPlaceOnKicks = async () => {
    const targetBlockId = resolvedKicksBlockId;
    if (!currentTimeline || !targetBlockId) {
      setTimelineNotice("Create or select an FX scene before filling hits.");
      return;
    }
    if (kicksFillTimes.length === 0) {
      setTimelineNotice(
        kicksPreviewTimes.length === 0
          ? `No ${kicksTriggerBand} markers available. Add/analyze audio or choose Beats.`
          : `No ${kicksTriggerBand} markers found at or after playhead (${displayPlayheadSec.toFixed(2)}s).`,
      );
      return;
    }

    const generated: ClipDef[] = kicksFillTimes.map((t) => ({
      ref_block: targetBlockId,
      start_sec: Number(Math.max(0, t).toFixed(3)),
      duration_sec: resolvedKicksHitDur,
      fade_in_sec: 0,
      fade_out_sec: 0,
      inline_fx: [],
    }));

    const defaultTrackName =
      kicksTriggerBand === "snare"
        ? "Snare Hits"
        : kicksTriggerBand === "beat"
          ? "Beat Hits"
          : "Kick Hits";

    const existingTrack =
      kicksTrackMode === "update"
        ? currentTimeline.tracks.find(
            (t) => t.name === defaultTrackName && t.track_type === "effect",
          )
        : undefined;

    if (existingTrack) {
      let nextTrackClips: ClipDef[];
      if (resolvedKicksMaxCount === null) {
        nextTrackClips = generated;
      } else {
        nextTrackClips = [...existingTrack.clips];
        for (const clip of generated) {
          nextTrackClips = applySingleTrackOverwrite(clip, nextTrackClips).clips;
        }
      }
      await saveTimelineTracks(
        currentTimeline.tracks.map((tr) =>
          tr.id === existingTrack.id ? { ...tr, clips: nextTrackClips } : tr,
        ),
        undefined,
        undefined,
        true,
      );
      setSelectedClip({ trackId: existingTrack.id, clipIndex: 0 });
    } else {
      const newTrackId = `trk_${kicksTriggerBand}_${Date.now()}`;
      const newTrack: TrackDef = {
        id: newTrackId,
        name: defaultTrackName,
        track_type: "effect",
        target_group: "all",
        clips: generated,
      };
      await saveTimelineTracks(
        [...currentTimeline.tracks, newTrack],
        undefined,
        undefined,
        true,
      );
      setSelectedClip({ trackId: newTrackId, clipIndex: 0 });
    }
    setKicksPopoverOpen(false);
    setTimelineNotice(null);
  };

  const requestZoomChange = useCallback(
    (computeNextZoom: (prevZoom: number) => number, anchorOffsetX?: number) => {
      const prevZoom = timelineZoomRef.current;
      const nextZoom = Math.max(
        0.2,
        Math.min(8.0, Number(computeNextZoom(prevZoom).toFixed(2))),
      );
      if (nextZoom === prevZoom) return;

      const scroller = lanesScrollRef.current;
      const viewportEl = lanesViewportRef.current;
      if (scroller) {
        const headerWidth = trackHeaderColRef.current?.offsetWidth ?? 0;
        const visibleLanesW = Math.max(0, scroller.clientWidth - headerWidth);
        const resolvedOffsetX =
          anchorOffsetX !== undefined && Number.isFinite(anchorOffsetX)
            ? anchorOffsetX
            : visibleLanesW / 2;
        const measuredViewportW = viewportEl?.getBoundingClientRect().width ?? 0;
        const curViewportW =
          measuredViewportW > 10
            ? measuredViewportW
            : Math.max(visibleLanesW, viewportWidthPxRef.current);
        const curDur = Math.max(0.1, viewportDurationSecRef.current);
        const timeSec =
          ((scroller.scrollLeft + resolvedOffsetX) / Math.max(1, curViewportW)) *
          curDur;
        pendingZoomAnchorRef.current = {
          timeSec,
          anchorOffsetX: resolvedOffsetX,
        };
      }

      timelineZoomRef.current = nextZoom;
      setTimelineZoom(nextZoom);
    },
    [],
  );

  // Synchronously adjust scrollLeft before browser paint so zooming never flashes 1 frame at the old scroll offset
  useLayoutEffect(() => {
    const anchor = pendingZoomAnchorRef.current;
    if (!anchor) return;
    pendingZoomAnchorRef.current = null;

    const scroller = lanesScrollRef.current;
    if (!scroller) return;
    const headerWidth = trackHeaderColRef.current?.offsetWidth ?? 0;
    const visibleLanesW = Math.max(0, scroller.clientWidth - headerWidth);
    const viewportEl = lanesViewportRef.current;
    const measuredW = viewportEl?.getBoundingClientRect().width ?? 0;
    const nextViewportW =
      measuredW > 10 ? measuredW : Math.max(visibleLanesW, viewportWidthPx);
    const curDur = Math.max(0.1, viewportDurationSec);
    scroller.scrollLeft = Math.max(
      0,
      (anchor.timeSec / curDur) * nextViewportW - anchor.anchorOffsetX,
    );
  }, [timelineZoom, viewportWidthPx, viewportDurationSec]);

  // Attach a non-passive wheel listener so Ctrl/Cmd+Wheel cleanly prevents native WebView/browser zoom
  const hasCurrentTimeline = Boolean(currentTimeline);
  useEffect(() => {
    const scroller = lanesScrollRef.current;
    if (!scroller) return;

    const onWheel = (e: globalThis.WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (e.deltaY === 0) return;
      const rect = scroller.getBoundingClientRect();
      const headerWidth = trackHeaderColRef.current?.offsetWidth ?? 0;
      const visibleLanesW = Math.max(0, scroller.clientWidth - headerWidth);
      const cursorOffsetX = Number.isFinite(e.clientX)
        ? e.clientX - (rect.left + headerWidth)
        : visibleLanesW / 2;
      const factor = e.deltaY < 0 ? 1.25 : 0.8;
      requestZoomChange((prevZoom) => prevZoom * factor, cursorOffsetX);
    };

    // Forward WebKitGTK / Safari trackpad pinch gestures (gesturestart/gesturechange) to Timeline zoom
    let gestureBaseZoom = 1;
    let gestureLastScale = 1;
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      gestureBaseZoom = timelineZoomRef.current;
      gestureLastScale = 1;
    };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      const scale = (e as unknown as { scale?: number }).scale;
      if (typeof scale !== "number" || !Number.isFinite(scale) || scale <= 0) {
        return;
      }
      const delta = scale / Math.max(0.01, gestureLastScale);
      gestureLastScale = scale;
      if (Math.abs(delta - 1) < 0.002) return;
      const rect = scroller.getBoundingClientRect();
      const headerWidth = trackHeaderColRef.current?.offsetWidth ?? 0;
      const visibleLanesW = Math.max(0, scroller.clientWidth - headerWidth);
      const clientX = (e as unknown as { clientX?: number }).clientX;
      const cursorOffsetX =
        typeof clientX === "number" && Number.isFinite(clientX)
          ? clientX - (rect.left + headerWidth)
          : visibleLanesW / 2;
      requestZoomChange(() => gestureBaseZoom * scale, cursorOffsetX);
    };

    scroller.addEventListener("wheel", onWheel, { passive: false });
    scroller.addEventListener("gesturestart", onGestureStart, { passive: false });
    scroller.addEventListener("gesturechange", onGestureChange, { passive: false });
    return () => {
      scroller.removeEventListener("wheel", onWheel);
      scroller.removeEventListener("gesturestart", onGestureStart);
      scroller.removeEventListener("gesturechange", onGestureChange);
    };
  }, [hasCurrentTimeline, requestZoomChange]);

  const scrubFromClientX = (clientX: number) => {
    if (!currentTimeline || !Number.isFinite(clientX)) return;
    const rect = lanesViewportRef.current?.getBoundingClientRect();
    const headerRect = trackHeaderColRef.current?.getBoundingClientRect();
    const vw = rect && rect.width > 10 ? rect.width : viewportWidthPx;
    const left = rect?.left ?? 0;
    const effectiveClientX =
      headerRect && headerRect.width > 0
        ? Math.max(clientX, headerRect.right)
        : clientX;
    const frac = Math.max(0, Math.min(1, (effectiveClientX - left) / vw));
    const rawSec = frac * viewportDurationSec;
    const sec = magneticSnap
      ? snapTimeSecToTargets(rawSec, baseSnapTargets, scrubSnapThresholdSec).time_sec
      : Number(rawSec.toFixed(3));
    setDisplayPlayheadSec(sec);
    scrubLatestSecRef.current = sec;
    void setTimelineTransport(currentTimeline.id, timelinePlaying, sec);
  };

  const blockColorsById = useMemo(() => {
    const palById = new Map(showState.color_palettes.map((p) => [p.id, p]));
    const map = new Map<string, [string, string]>();
    for (const blk of showState.fx_library) {
      for (const el of blk.elements) {
        if (
          el.kind === "scene_sequence" ||
          el.kind === "scene_stack" ||
          el.kind === "strobe" ||
          el.kind === "step_phaser"
        ) {
          continue;
        }
        if (el.palette_ref) {
          const pal = palById.get(el.palette_ref);
          if (pal) {
            map.set(blk.id, [pal.hex_start, pal.hex_end]);
            break;
          }
        }
        if (el.kind === "static_trait" && el.trait === "color" && el.hex_start) {
          map.set(blk.id, [el.hex_start, el.hex_end ?? el.hex_start]);
          break;
        }
      }
    }
    return map;
  }, [showState.color_palettes, showState.fx_library]);

  const ownerSceneByBlockId = useMemo(() => {
    const map = new Map<string, (typeof showState.scenes)[number]>();
    for (const sc of showState.scenes) {
      for (const ref of sc.block_refs) {
        if (!map.has(ref)) {
          map.set(ref, sc);
        }
      }
    }
    return map;
  }, [showState.scenes]);

  const getBlockColors = (blockId: string | null): [string, string] | null => {
    if (!blockId) return null;
    return blockColorsById.get(blockId) ?? null;
  };

  const playheadPct = Math.max(
    0,
    Math.min(100, (displayPlayheadSec / Math.max(0.1, viewportDurationSec)) * 100),
  );

  // Zoom-adaptive ruler ticks (automatically switches between 30s/15s/10s/5s/2s/1s or bars/beats)
  const rulerTicks = useMemo(
    () =>
      computeZoomAdaptiveRulerTicks(
        viewportDurationSec,
        pxPerSec,
        timeUnit,
        effectiveBpm,
        currentTimeline?.grid_offset_sec ?? 0,
      ),
    [
      currentTimeline?.grid_offset_sec,
      effectiveBpm,
      pxPerSec,
      timeUnit,
      viewportDurationSec,
    ],
  );


  return {
    ...combined,
    handleDeleteSelectedClip,
    autoFillSceneOptions,
    resolvedKicksBlockId,
    kicksPreviewTimes,
    resolvedKicksMaxCount,
    resolvedKicksHitDur,
    resolvedKicksOffset,
    kicksFillTimes,
    handleAutoPlaceOnKicks,
    requestZoomChange,
    hasCurrentTimeline,
    scrubFromClientX,
    blockColorsById,
    ownerSceneByBlockId,
    getBlockColors,
    playheadPct,
    rulerTicks,
  };
}

export type TimelineEditorApi = ReturnType<typeof useTimelineEditor>;
