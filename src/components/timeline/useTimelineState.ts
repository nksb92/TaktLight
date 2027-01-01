import {
useCallback,
useEffect,
useMemo,
useRef,
useState
} from "react";
import {
buildBeatGrid,
resizeZoneEdge
} from "../../lib/autoTimelineLogic";
import {
type EnergyTier
} from "../../lib/liveControlLogic";
import {
type AutoZoneDef,
type ClipDef,
computeBeatGridMarkers,
computeSceneSequenceDurationSec,
type FxElementDef,
type SectionKind,
type TimelineDef
} from "../../lib/mixerLogic";
import {
type AutoFillCadence,
buildTimelineSnapTargets,
clampTrackHeightPx,
computeSnapThresholdSec,
computeTimelineContentDurationSec,
computeTimelineViewportDurationSec,
secToGridBeats,
type SnapGridSubdivision,
type SnapTarget
} from "../../lib/timelineLogic";
import { useTaktStore } from "../../store/useTaktStore";

import type { ClipDragState } from "./AudioTrackLane";

export interface TimelineEditorProps {
  hideUndoRedo?: boolean;
  timelineId?: string;
  expanded?: boolean;
  onToggleExpand?: () => void;
}

export function useTimelineState(props: TimelineEditorProps) {
  const {
    hideUndoRedo = false,
    timelineId,
    expanded = false,
    onToggleExpand,
  } = props;

  const showState = useTaktStore((s) => s.showState);
  const bankColors = useTaktStore((s) => s.bankColors);
  const waveformRenderMode = useTaktStore((s) => s.waveformRenderMode);
  const cycleWaveformRenderMode = useTaktStore((s) => s.cycleWaveformRenderMode);
  const activeTimelineId = useTaktStore((s) => s.activeTimelineId);
  const timelinePlaying = useTaktStore((s) => s.timelinePlaying);
  const timelinePlayheadSec = useTaktStore((s) => s.timelinePlayheadSec);
  const timelinePlayheadAnchorMs = useTaktStore(
    (s) => s.timelinePlayheadAnchorMs,
  );
  const audioAnalysisByClipKey = useTaktStore((s) => s.audioAnalysisByClipKey);
  const audioAnalysisByTimeline = useTaktStore(
    (s) => s.audioAnalysisByTimeline,
  );
  const selectedClip = useTaktStore((s) => s.selectedTimelineClip);
  const setSelectedClip = useTaktStore((s) => s.setSelectedTimelineClip);
  const selectedTransition = useTaktStore((s) => s.selectedTimelineTransition);
  const setSelectedTransition = useTaktStore(
    (s) => s.setSelectedTimelineTransition,
  );
  const timeUnit = useTaktStore((s) => s.timelineTimeUnit);
  const setTimeUnit = useTaktStore((s) => s.setTimelineTimeUnit);
  const sensitivity = useTaktStore((s) => s.timelineSensitivity);
  const showTransients = useTaktStore((s) => s.timelineShowTransients);
  const projectTransients = useTaktStore((s) => s.timelineProjectTransients);
  const showBeats = useTaktStore((s) => s.timelineShowBeats);
  const setShowBeats = useTaktStore((s) => s.setTimelineShowBeats);
  const showKicks = useTaktStore((s) => s.timelineShowKicks);
  const setShowKicks = useTaktStore((s) => s.setTimelineShowKicks);
  const showSnares = useTaktStore((s) => s.timelineShowSnares);
  const setShowSnares = useTaktStore((s) => s.setTimelineShowSnares);
  const showEnergyOverlay = useTaktStore((s) => s.timelineShowEnergyOverlay);
  const setShowEnergyOverlay = useTaktStore((s) => s.setTimelineShowEnergyOverlay);
  const trackEnergyByTimeline = useTaktStore((s) => s.trackEnergyByTimeline);
  const updateAutoZones = useTaktStore((s) => s.updateAutoZones);
  const autoPanelOpen = useTaktStore((s) => s.timelineAutoPanelOpen);
  const setAutoPanelOpen = useTaktStore((s) => s.setTimelineAutoPanelOpen);
  const [zoneContextMenu, setZoneContextMenu] = useState<{
    zoneId: string;
    atSec: number;
    x: number;
    y: number;
  } | null>(null);
  const [draggingZoneEdge, setDraggingZoneEdge] = useState<{
    zoneId: string;
    edge: "start" | "end";
  } | null>(null);
  const [zoneDragPreviewZones, setZoneDragPreviewZones] = useState<
    AutoZoneDef[] | null
  >(null);
  const zoneDragInitialZonesRef = useRef<AutoZoneDef[]>([]);
  const zoneDragPreviewZonesRef = useRef<AutoZoneDef[] | null>(null);
  zoneDragPreviewZonesRef.current = zoneDragPreviewZones;
  const [hoveredZoneAddBar, setHoveredZoneAddBar] = useState<{
    startSec: number;
    endSec: number;
    parentZoneId: string | null;
  } | null>(null);
  const [zoneQuickPicker, setZoneQuickPicker] = useState<{
    zoneId: string;
    x: number;
    y: number;
  } | null>(null);
  const [pendingNewZone, setPendingNewZone] = useState<{
    startSec: number;
    endSec: number;
    parentZoneId: string | null;
    detectedTier: EnergyTier;
    defaultSection: SectionKind;
    x: number;
    y: number;
  } | null>(null);
  const [trackResizeDrag, setTrackResizeDrag] = useState<{
    trackId: string;
    startClientY: number;
    initialHeightPx: number;
    currentHeightPx: number;
  } | null>(null);
  const trackResizeDragRef = useRef(trackResizeDrag);
  trackResizeDragRef.current = trackResizeDrag;
  const automationDrawerOpen = useTaktStore(
    (s) => s.timelineAutomationDrawerOpen,
  );
  const setAutomationDrawerOpen = useTaktStore(
    (s) => s.setTimelineAutomationDrawerOpen,
  );
  const automationTarget = useTaktStore((s) => s.timelineAutomationTarget);
  const setAutomationTarget = useTaktStore(
    (s) => s.setTimelineAutomationTarget,
  );
  const canUndo = useTaktStore((s) => s.canUndo);
  const canRedo = useTaktStore((s) => s.canRedo);

  const upsertTimeline = useTaktStore((s) => s.upsertTimeline);
  const upsertFxBlock = useTaktStore((s) => s.upsertFxBlock);
  const upsertScene = useTaktStore((s) => s.upsertScene);
  const setTimelineTransport = useTaktStore((s) => s.setTimelineTransport);
  const setClipAudioAnalysis = useTaktStore((s) => s.setClipAudioAnalysis);
  const pickNativeAudioFile = useTaktStore((s) => s.pickNativeAudioFile);
  const loadAudioFileFromPath = useTaktStore((s) => s.loadAudioFileFromPath);
  const releaseScene = useTaktStore((s) => s.releaseScene);
  const undoShow = useTaktStore((s) => s.undoShow);
  const redoShow = useTaktStore((s) => s.redoShow);
  const draggingSceneId = useTaktStore((s) => s.draggingSceneId);
  const setDraggingSceneId = useTaktStore((s) => s.setDraggingSceneId);

  const [magneticSnap, setMagneticSnap] = useState(true);
  const [snapGrid, setSnapGrid] = useState<SnapGridSubdivision>("beat");
  const [stretchToolActive, setStretchToolActive] = useState(false);
  const [timelineZoom, setTimelineZoom] = useState(1.0);
  const [clipDragState, setClipDragState] = useState<ClipDragState | null>(
    null,
  );
  const [isFileDragOver, setIsFileDragOver] = useState(false);
  const lastHandledAudioDropAtRef = useRef<number>(0);
  const redactedDropTimerRef = useRef<number | null>(null);

  const [clipDurationSec] = useState(4.0);
  const [paletteSelectedSceneId, setPaletteSelectedSceneId] = useState(
    showState.scenes[0]?.id ?? "",
  );
  const [kicksPopoverOpen, setKicksPopoverOpen] = useState(false);
  const [toolsPopoverOpen, setToolsPopoverOpen] = useState(false);
  const [kicksPopoverPos, setKicksPopoverPos] = useState<{
    left: number;
    top: number;
  } | null>(null);
  const [toolsPopoverPos, setToolsPopoverPos] = useState<{
    left: number;
    top: number;
  } | null>(null);
  const kicksBtnRef = useRef<HTMLButtonElement | null>(null);
  const toolsPopoverRef = useRef<HTMLDivElement | null>(null);
  const toolsBtnRef = useRef<HTMLButtonElement | null>(null);
  const [kicksSelectedBlockId, setKicksSelectedBlockId] = useState<string>("");
  const [kicksTriggerBand, setKicksTriggerBand] = useState<
    "kick" | "snare" | "beat"
  >("kick");
  const [kicksAutoDuration, setKicksAutoDuration] = useState(true);
  const [kicksCustomDurationSec, setKicksCustomDurationSec] = useState(0.2);
  const [kicksTrackMode, setKicksTrackMode] = useState<"update" | "new">(
    "update",
  );
  const [kicksCadence, setKicksCadence] = useState<AutoFillCadence>(1);
  const [kicksCadenceOffset, setKicksCadenceOffset] = useState<number>(0);
  const [kicksCountMode, setKicksCountMode] = useState<
    "all" | "4" | "8" | "16" | "32" | "custom"
  >("all");
  const [kicksCustomCount, setKicksCustomCount] = useState<number>(8);
  const kicksPopoverRef = useRef<HTMLDivElement | null>(null);
  const [timelineNotice, setTimelineNotice] = useState<string | null>(null);
  const [trackContextMenu, setTrackContextMenu] = useState<{
    trackId: string;
    x: number;
    y: number;
  } | null>(null);
  const [clipContextMenu, setClipContextMenu] = useState<{
    trackId: string;
    clipIndex: number;
    isMusic: boolean;
    x: number;
    y: number;
  } | null>(null);
  const [transitionContextMenu, setTransitionContextMenu] = useState<{
    trackId: string;
    clipIndex: number;
    maxSec: number;
    hasTransition: boolean;
    x: number;
    y: number;
  } | null>(null);
  const [expandedInspectorOpen, setExpandedInspectorOpen] = useState(true);
  const [displayPlayheadSec, setDisplayPlayheadSec] = useState(
    timelinePlayheadSec,
  );
  const livePlayheadSecRef = useRef<number>(timelinePlayheadSec);
  livePlayheadSecRef.current = timelinePlaying
    ? livePlayheadSecRef.current
    : displayPlayheadSec;

  const musicInputRef = useRef<HTMLInputElement | null>(null);
  const lanesScrollRef = useRef<HTMLDivElement | null>(null);
  const trackHeaderColRef = useRef<HTMLDivElement | null>(null);
  const lanesViewportRef = useRef<HTMLDivElement | null>(null);
  const playheadLineRef = useRef<HTMLDivElement | null>(null);
  const playheadHitboxRef = useRef<HTMLDivElement | null>(null);
  const playheadHandleRef = useRef<HTMLDivElement | null>(null);
  const playheadInputRef = useRef<HTMLInputElement | null>(null);
  const lastPlayheadInputSyncMsRef = useRef<number>(0);
  const localClipOverrideRef = useRef<{
    trackId: string;
    clipIndex: number;
    targetTrackId?: string;
    isDuplicate?: boolean;
    patch: Partial<ClipDef>;
    prevClipPatch?: Partial<ClipDef>;
  } | null>(null);
  // Hold optimistic clip override until store commits (prevents drop flicker!)
  const pendingCommitTimelineRef = useRef<TimelineDef | null>(null);
  const dragRafRef = useRef<number | null>(null);
  const scrubLastIpcMsRef = useRef<number>(0);
  const scrubLatestSecRef = useRef<number | null>(null);
  const activeSnapGuideRef = useRef<SnapTarget | null>(null);
  const [, setClipDragTick] = useState(0);

  const currentTimeline: TimelineDef | null = useMemo(() => {
    const preferredId = timelineId ?? activeTimelineId;
    if (preferredId) {
      const found = showState.timelines.find((t) => t.id === preferredId);
      if (found) return found;
    }
    return showState.timelines[0] ?? null;
  }, [timelineId, activeTimelineId, showState.timelines]);

  // Clear pending optimistic override once store commits the new timeline reference
  useEffect(() => {
    if (
      pendingCommitTimelineRef.current &&
      currentTimeline &&
      currentTimeline !== pendingCommitTimelineRef.current
    ) {
      pendingCommitTimelineRef.current = null;
      localClipOverrideRef.current = null;
      setClipDragTick((t) => t + 1);
    }
  }, [currentTimeline]);

  // Activate the viewed timeline immediately on mount or switch so it outputs at the playhead before Play is pressed
  useEffect(() => {
    if (!currentTimeline) return;
    const state = useTaktStore.getState();
    if (state.activeTimelineId !== currentTimeline.id && !state.timelinePlaying) {
      void setTimelineTransport(
        currentTimeline.id,
        false,
        state.activeTimelineId === null ? state.timelinePlayheadSec : 0,
      );
    }
  }, [currentTimeline?.id, setTimelineTransport]);

  // Dynamic infinite-canvas duration
  const contentDurationSec = useMemo(
    () =>
      currentTimeline
        ? computeTimelineContentDurationSec(currentTimeline.tracks)
        : 0,
    [currentTimeline],
  );
  const viewportDurationSec = useMemo(
    () =>
      currentTimeline
        ? computeTimelineViewportDurationSec(currentTimeline.tracks, 32, 8)
        : 32,
    [currentTimeline],
  );
  const pxPerSec = 24 * timelineZoom;
  const viewportWidthPx = Math.max(640, Math.round(viewportDurationSec * pxPerSec));
  const timelineZoomRef = useRef(timelineZoom);
  timelineZoomRef.current = timelineZoom;
  const viewportDurationSecRef = useRef(viewportDurationSec);
  viewportDurationSecRef.current = viewportDurationSec;

  useEffect(() => {
    if (!draggingZoneEdge || !currentTimeline) return;
    const prevCursor = document.body.style.cursor;
    document.body.style.cursor = "ew-resize";
    const grid = buildBeatGrid(
      {
        ...currentTimeline,
        duration_sec: Math.max(currentTimeline.duration_sec, viewportDurationSec),
      },
      showState.bpm || 120,
    );
    const handleMove = (e: PointerEvent) => {
      const viewportEl = lanesViewportRef.current;
      if (!viewportEl) return;
      const rect = viewportEl.getBoundingClientRect();
      if (rect.width <= 0) return;
      const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const rawSec = frac * viewportDurationSec;
      const next = resizeZoneEdge(
        zoneDragInitialZonesRef.current,
        draggingZoneEdge.zoneId,
        draggingZoneEdge.edge,
        rawSec,
        grid,
        viewportDurationSec,
      );
      zoneDragPreviewZonesRef.current = next;
      setZoneDragPreviewZones(next);
    };
    const handleUp = () => {
      const finalZones = zoneDragPreviewZonesRef.current;
      zoneDragPreviewZonesRef.current = null;
      setZoneDragPreviewZones(null);
      setDraggingZoneEdge(null);
      if (finalZones) {
        void updateAutoZones(
          currentTimeline.id,
          finalZones,
          `auto-zone-drag-${draggingZoneEdge.zoneId}-${draggingZoneEdge.edge}`,
        );
      }
    };
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    return () => {
      document.body.style.cursor = prevCursor;
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
    };
  }, [
    draggingZoneEdge,
    currentTimeline?.id,
    currentTimeline?.duration_sec,
    currentTimeline?.grid_offset_sec,
    currentTimeline?.tempo_map,
    viewportDurationSec,
    showState.bpm,
    updateAutoZones,
  ]);

  const handleSetTrackHeight = useCallback(
    async (trackId: string, heightPx: number | null) => {
      if (!currentTimeline) return;
      const nextTracks = currentTimeline.tracks.map((t) => {
        if (t.id !== trackId) return t;
        if (heightPx == null) {
          const rest = { ...t };
          delete rest.height_px;
          return rest;
        }
        return { ...t, height_px: clampTrackHeightPx(heightPx) };
      });
      await upsertTimeline(
        { ...currentTimeline, tracks: nextTracks },
        `track-height-${trackId}`,
      );
    },
    [currentTimeline, upsertTimeline],
  );

  const handleResetAllTrackHeights = useCallback(async () => {
    if (!currentTimeline) return;
    const nextTracks = currentTimeline.tracks.map((t) => {
      if (t.height_px == null) return t;
      const rest = { ...t };
      delete rest.height_px;
      return rest;
    });
    await upsertTimeline({ ...currentTimeline, tracks: nextTracks });
  }, [currentTimeline, upsertTimeline]);

  useEffect(() => {
    if (!trackResizeDrag) return;
    const onMove = (e: PointerEvent) => {
      const drag = trackResizeDragRef.current;
      if (!drag) return;
      const nextH = clampTrackHeightPx(
        drag.initialHeightPx + (e.clientY - drag.startClientY),
      );
      if (nextH !== drag.currentHeightPx) {
        setTrackResizeDrag({ ...drag, currentHeightPx: nextH });
      }
    };
    const onUp = () => {
      const drag = trackResizeDragRef.current;
      setTrackResizeDrag(null);
      if (drag && drag.currentHeightPx !== drag.initialHeightPx) {
        void handleSetTrackHeight(drag.trackId, drag.currentHeightPx);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [Boolean(trackResizeDrag), handleSetTrackHeight]);

  useEffect(() => {
    if (!zoneQuickPicker && !pendingNewZone) return;
    const onPointerDown = () => {
      setZoneQuickPicker(null);
      setPendingNewZone(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setZoneQuickPicker(null);
        setPendingNewZone(null);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [zoneQuickPicker, pendingNewZone]);
  const viewportWidthPxRef = useRef(viewportWidthPx);
  viewportWidthPxRef.current = viewportWidthPx;
  const pendingZoomAnchorRef = useRef<{
    timeSec: number;
    anchorOffsetX: number;
  } | null>(null);

  const effectiveBpm =
    currentTimeline?.tempo_map[0]?.bpm ?? (showState.bpm > 0 ? showState.bpm : 120);
  const gridOffsetSec = currentTimeline?.grid_offset_sec ?? 0;
  const secToBeats = useCallback(
    (sec: number) => secToGridBeats(sec, effectiveBpm, gridOffsetSec),
    [effectiveBpm, gridOffsetSec],
  );

  // Keep selectedClip valid when set; null means explicitly deselected (no clip highlighted)
  const resolvedSelectedClip = useMemo(() => {
    if (!currentTimeline || !selectedClip) return null;
    const trk = currentTimeline.tracks.find(
      (t) => t.id === selectedClip.trackId,
    );
    const clp = trk?.clips[selectedClip.clipIndex];
    if (trk && clp) {
      return {
        trackId: trk.id,
        clipIndex: selectedClip.clipIndex,
        clip: clp,
        track: trk,
      };
    }
    return null;
  }, [currentTimeline, selectedClip]);

  // Smooth 60fps playhead interpolation + auto-follow scroll (direct DOM ref updates: 0 React re-renders during playback)
  useEffect(() => {
    const syncPlayheadDom = (sec: number, nowMs: number, forceInput: boolean) => {
      livePlayheadSecRef.current = sec;
      const pct = Math.max(
        0,
        Math.min(100, (sec / Math.max(0.1, viewportDurationSec)) * 100),
      );
      const leftCss = `${pct}%`;
      if (playheadLineRef.current) {
        playheadLineRef.current.style.left = leftCss;
      }
      if (playheadHitboxRef.current) {
        playheadHitboxRef.current.style.left = leftCss;
      }
      if (playheadHandleRef.current) {
        playheadHandleRef.current.style.left = leftCss;
      }
      if (
        playheadInputRef.current &&
        document.activeElement !== playheadInputRef.current &&
        (forceInput || nowMs - lastPlayheadInputSyncMsRef.current >= 100)
      ) {
        lastPlayheadInputSyncMsRef.current = nowMs;
        playheadInputRef.current.value = String(Number(sec.toFixed(2)));
      }
    };

    if (
      !timelinePlaying ||
      !currentTimeline ||
      activeTimelineId !== currentTimeline.id
    ) {
      if (clipDragState?.mode !== "scrub") {
        livePlayheadSecRef.current = timelinePlayheadSec;
        setDisplayPlayheadSec(timelinePlayheadSec);
        syncPlayheadDom(timelinePlayheadSec, 0, true);
      }
      return;
    }

    let rafId: number | null = null;
    const step = () => {
      const nowMs =
        typeof performance !== "undefined" ? performance.now() : Date.now();
      const elapsed = Math.max(0, (nowMs - timelinePlayheadAnchorMs) / 1000);
      const rawHead = timelinePlayheadSec + elapsed;

      const hasLoopRegion =
        Boolean(currentTimeline.loop_region_enabled) &&
        currentTimeline.loop_in_sec != null &&
        currentTimeline.loop_out_sec != null &&
        currentTimeline.loop_out_sec > currentTimeline.loop_in_sec + 0.05;

      if (hasLoopRegion && rawHead >= currentTimeline.loop_out_sec!) {
        const loopIn = currentTimeline.loop_in_sec!;
        const loopLen = currentTimeline.loop_out_sec! - loopIn;
        const wrapped = loopIn + ((rawHead - loopIn) % loopLen);
        syncPlayheadDom(wrapped, nowMs, true);
        setDisplayPlayheadSec(wrapped);
        void setTimelineTransport(currentTimeline.id, true, wrapped);
        return;
      }

      if (contentDurationSec > 0 && rawHead >= contentDurationSec) {
        if (currentTimeline.loop_timeline) {
          const wrapped = rawHead % contentDurationSec;
          syncPlayheadDom(wrapped, nowMs, true);
          setDisplayPlayheadSec(wrapped);
          void setTimelineTransport(currentTimeline.id, true, wrapped);
          return;
        } else {
          syncPlayheadDom(contentDurationSec, nowMs, true);
          setDisplayPlayheadSec(contentDurationSec);
          void setTimelineTransport(currentTimeline.id, false, contentDurationSec);
          const ownerScene = showState.scenes.find(
            (s) => s.timeline_ref === currentTimeline.id,
          );
          if (ownerScene) {
            void releaseScene(ownerScene.id);
          }
          return;
        }
      }

      syncPlayheadDom(rawHead, nowMs, false);

      // Auto-follow playhead so it stays inside the scrollable viewport
      const scroller = lanesScrollRef.current;
      const headerWidth = trackHeaderColRef.current?.offsetWidth ?? 0;
      const visibleLanesW = scroller ? scroller.clientWidth - headerWidth : 0;
      if (scroller && visibleLanesW > 50) {
        const headX =
          (rawHead / Math.max(0.1, viewportDurationSec)) *
          viewportWidthPxRef.current;
        const leftEdge = scroller.scrollLeft;
        const rightEdge = leftEdge + visibleLanesW;
        const margin = Math.min(80, visibleLanesW * 0.15);
        if (headX > rightEdge - margin || headX < leftEdge) {
          scroller.scrollLeft = Math.max(0, headX - visibleLanesW * 0.25);
        }
      }

      if (typeof requestAnimationFrame === "function") {
        rafId = requestAnimationFrame(step);
      }
    };

    if (typeof requestAnimationFrame === "function") {
      rafId = requestAnimationFrame(step);
    } else {
      syncPlayheadDom(timelinePlayheadSec, 0, true);
      setDisplayPlayheadSec(timelinePlayheadSec);
    }

    return () => {
      if (rafId !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(rafId);
      }
    };
  }, [
    activeTimelineId,
    clipDragState?.mode,
    contentDurationSec,
    currentTimeline,
    releaseScene,
    setTimelineTransport,
    showState.scenes,
    timelinePlayheadAnchorMs,
    timelinePlayheadSec,
    timelinePlaying,
    viewportDurationSec,
  ]);

  const effectiveBlockRef = useMemo(() => {
    if (resolvedSelectedClip?.clip.ref_block) {
      return resolvedSelectedClip.clip.ref_block;
    }
    const nonTlScene = showState.scenes.find(
      (s) => !s.timeline_ref && s.block_refs.length > 0,
    );
    return nonTlScene?.block_refs[0] ?? showState.fx_library[0]?.id ?? "";
  }, [resolvedSelectedClip, showState.fx_library, showState.scenes]);

  // Collect transients across music clips on this timeline (shifted by clip start_sec)
  const timelineTransients = useMemo(() => {
    if (!currentTimeline) return [];
    const markers: Array<{ time_sec: number; band: "kick" | "snare"; strength: number }> = [];
    for (const trk of currentTimeline.tracks) {
      for (const clip of trk.clips) {
        if (!clip.audio_file) continue;
        const clipAnalysis = audioAnalysisByClipKey[clip.audio_file];
        if (!clipAnalysis) continue;
        for (const m of clipAnalysis.transients) {
          if (m.time_sec <= clip.duration_sec) {
            markers.push({
              time_sec: Number((clip.start_sec + m.time_sec).toFixed(3)),
              band: m.band,
              strength: m.strength,
            });
          }
        }
      }
    }
    if (markers.length === 0) {
      const fallback = audioAnalysisByTimeline[currentTimeline.id];
      if (fallback) return fallback.transients;
    }
    return markers.sort((a, b) => a.time_sec - b.time_sec);
  }, [audioAnalysisByClipKey, audioAnalysisByTimeline, currentTimeline]);

  const beatGridMarkers = useMemo(() => {
    if (!currentTimeline) return [];
    return computeBeatGridMarkers({
      durationSec: viewportDurationSec,
      gridOffsetSec: currentTimeline.grid_offset_sec,
      tempoMap: currentTimeline.tempo_map,
      defaultBpm: showState.bpm || 120,
    });
  }, [currentTimeline, showState.bpm, viewportDurationSec]);

  const snapThresholdSec = computeSnapThresholdSec(pxPerSec, 10);
  const scrubSnapThresholdSec = computeSnapThresholdSec(pxPerSec, 8);
  const transientsEnabled = showTransients || projectTransients;

  const baseSnapTargets = useMemo(() => {
    return buildTimelineSnapTargets({
      viewportDurationSec,
      effectiveBpm,
      gridOffsetSec,
      snapGrid,
      showBeats,
      showKicks: transientsEnabled && showKicks,
      showSnares: transientsEnabled && showSnares,
      transients: timelineTransients,
      tracks: currentTimeline?.tracks ?? [],
      markers: currentTimeline?.markers ?? [],
      excludeClip: null,
    });
  }, [
    currentTimeline,
    effectiveBpm,
    gridOffsetSec,
    showBeats,
    showKicks,
    showSnares,
    snapGrid,
    timelineTransients,
    transientsEnabled,
    viewportDurationSec,
  ]);

  const excludeDraggedClips = useMemo(() => {
    if (
      !clipDragState ||
      !clipDragState.trackId ||
      clipDragState.clipIndex === undefined
    ) {
      return null;
    }
    if (
      clipDragState.mode === "move" ||
      clipDragState.mode === "trim_start" ||
      clipDragState.mode === "trim_end"
    ) {
      return [
        {
          trackId: clipDragState.trackId,
          clipIndex: clipDragState.clipIndex,
        },
      ];
    }
    if (clipDragState.mode === "roll_cut") {
      const list = [
        {
          trackId: clipDragState.trackId,
          clipIndex: clipDragState.clipIndex,
        },
      ];
      if (clipDragState.clipIndex > 0) {
        list.push({
          trackId: clipDragState.trackId,
          clipIndex: clipDragState.clipIndex - 1,
        });
      }
      return list;
    }
    return null;
  }, [clipDragState]);

  const dragSnapTargets = useMemo(() => {
    if (!excludeDraggedClips) return baseSnapTargets;
    return buildTimelineSnapTargets({
      viewportDurationSec,
      effectiveBpm,
      gridOffsetSec,
      snapGrid,
      showBeats,
      showKicks: transientsEnabled && showKicks,
      showSnares: transientsEnabled && showSnares,
      transients: timelineTransients,
      tracks: currentTimeline?.tracks ?? [],
      markers: currentTimeline?.markers ?? [],
      excludeClips: excludeDraggedClips,
    });
  }, [
    baseSnapTargets,
    currentTimeline,
    effectiveBpm,
    excludeDraggedClips,
    gridOffsetSec,
    showBeats,
    showKicks,
    showSnares,
    snapGrid,
    timelineTransients,
    transientsEnabled,
    viewportDurationSec,
  ]);

  useEffect(() => {
    if (!trackContextMenu && !clipContextMenu && !transitionContextMenu) return;
    const close = () => {
      setTrackContextMenu(null);
      setClipContextMenu(null);
      setTransitionContextMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("click", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [trackContextMenu, clipContextMenu, transitionContextMenu]);

  const getClipNaturalCycleSec = useCallback(
    (clip: ClipDef): number => {
      const resolveBlockCycleSec = (blockId: string): number => {
        const blk = showState.fx_library.find((b) => b.id === blockId);
        if (!blk) return 0;
        const seqEl = blk.elements.find(
          (el): el is Extract<FxElementDef, { kind: "scene_sequence" }> =>
            el.kind === "scene_sequence",
        );
        if (seqEl && seqEl.steps.length > 0) {
          return computeSceneSequenceDurationSec(seqEl.steps, effectiveBpm);
        }
        if (blk.duration_sec && blk.duration_sec > 0.05) return blk.duration_sec;
        return ((blk.duration_beats || 4) * 60) / Math.max(20, effectiveBpm);
      };
      if (clip.ref_block) {
        return resolveBlockCycleSec(clip.ref_block);
      }
      if (clip.ref_scene) {
        const sc = showState.scenes.find((s) => s.id === clip.ref_scene);
        if (!sc) return 0;
        let maxBlockSec = 0;
        for (const bid of sc.block_refs) {
          maxBlockSec = Math.max(maxBlockSec, resolveBlockCycleSec(bid));
        }
        if (maxBlockSec > 0.05) return maxBlockSec;
        if (sc.duration_value && sc.duration_value > 0.05) {
          return sc.duration_unit === "seconds"
            ? sc.duration_value
            : (sc.duration_value * 60) / Math.max(20, effectiveBpm);
        }
      }
      return 0;
    },
    [effectiveBpm, showState.fx_library, showState.scenes],
  );

  const getClipEffectiveCycleSec = useCallback(
    (clip: ClipDef): number => {
      const nat = getClipNaturalCycleSec(clip);
      if (nat <= 0.05) return 0;
      if (
        clip.time_stretch &&
        clip.source_duration_sec &&
        clip.source_duration_sec > 1e-6 &&
        clip.duration_sec > 1e-6
      ) {
        const phaseScale = Math.max(
          0.01,
          clip.source_duration_sec / clip.duration_sec,
        );
        return nat / phaseScale;
      }
      return nat;
    },
    [getClipNaturalCycleSec],
  );


  return {
    hideUndoRedo,
    timelineId,
    expanded,
    onToggleExpand,
    showState,
    bankColors,
    waveformRenderMode,
    cycleWaveformRenderMode,
    activeTimelineId,
    timelinePlaying,
    timelinePlayheadSec,
    timelinePlayheadAnchorMs,
    audioAnalysisByClipKey,
    audioAnalysisByTimeline,
    selectedClip,
    setSelectedClip,
    selectedTransition,
    setSelectedTransition,
    timeUnit,
    setTimeUnit,
    sensitivity,
    showTransients,
    projectTransients,
    showBeats,
    setShowBeats,
    showKicks,
    setShowKicks,
    showSnares,
    setShowSnares,
    showEnergyOverlay,
    setShowEnergyOverlay,
    trackEnergyByTimeline,
    updateAutoZones,
    autoPanelOpen,
    setAutoPanelOpen,
    zoneContextMenu,
    setZoneContextMenu,
    draggingZoneEdge,
    setDraggingZoneEdge,
    zoneDragPreviewZones,
    setZoneDragPreviewZones,
    zoneDragInitialZonesRef,
    zoneDragPreviewZonesRef,
    hoveredZoneAddBar,
    setHoveredZoneAddBar,
    zoneQuickPicker,
    setZoneQuickPicker,
    pendingNewZone,
    setPendingNewZone,
    trackResizeDrag,
    setTrackResizeDrag,
    trackResizeDragRef,
    automationDrawerOpen,
    setAutomationDrawerOpen,
    automationTarget,
    setAutomationTarget,
    canUndo,
    canRedo,
    upsertTimeline,
    upsertFxBlock,
    upsertScene,
    setTimelineTransport,
    setClipAudioAnalysis,
    pickNativeAudioFile,
    loadAudioFileFromPath,
    releaseScene,
    undoShow,
    redoShow,
    draggingSceneId,
    setDraggingSceneId,
    magneticSnap,
    setMagneticSnap,
    snapGrid,
    setSnapGrid,
    stretchToolActive,
    setStretchToolActive,
    timelineZoom,
    setTimelineZoom,
    clipDragState,
    setClipDragState,
    isFileDragOver,
    setIsFileDragOver,
    lastHandledAudioDropAtRef,
    redactedDropTimerRef,
    paletteSelectedSceneId,
    setPaletteSelectedSceneId,
    kicksPopoverOpen,
    setKicksPopoverOpen,
    toolsPopoverOpen,
    setToolsPopoverOpen,
    kicksPopoverPos,
    setKicksPopoverPos,
    toolsPopoverPos,
    setToolsPopoverPos,
    kicksBtnRef,
    toolsPopoverRef,
    toolsBtnRef,
    kicksSelectedBlockId,
    setKicksSelectedBlockId,
    kicksTriggerBand,
    setKicksTriggerBand,
    kicksAutoDuration,
    setKicksAutoDuration,
    kicksCustomDurationSec,
    setKicksCustomDurationSec,
    kicksTrackMode,
    setKicksTrackMode,
    kicksCadence,
    setKicksCadence,
    kicksCadenceOffset,
    setKicksCadenceOffset,
    kicksCountMode,
    setKicksCountMode,
    kicksCustomCount,
    setKicksCustomCount,
    kicksPopoverRef,
    timelineNotice,
    setTimelineNotice,
    trackContextMenu,
    setTrackContextMenu,
    clipContextMenu,
    setClipContextMenu,
    transitionContextMenu,
    setTransitionContextMenu,
    expandedInspectorOpen,
    setExpandedInspectorOpen,
    displayPlayheadSec,
    setDisplayPlayheadSec,
    livePlayheadSecRef,
    musicInputRef,
    lanesScrollRef,
    trackHeaderColRef,
    lanesViewportRef,
    playheadLineRef,
    playheadHitboxRef,
    playheadHandleRef,
    playheadInputRef,
    lastPlayheadInputSyncMsRef,
    localClipOverrideRef,
    pendingCommitTimelineRef,
    dragRafRef,
    scrubLastIpcMsRef,
    scrubLatestSecRef,
    activeSnapGuideRef,
    currentTimeline,
    clipDurationSec,
    setClipDragTick,
    contentDurationSec,
    viewportDurationSec,
    pxPerSec,
    viewportWidthPx,
    timelineZoomRef,
    viewportDurationSecRef,
    handleSetTrackHeight,
    handleResetAllTrackHeights,
    viewportWidthPxRef,
    pendingZoomAnchorRef,
    effectiveBpm,
    gridOffsetSec,
    secToBeats,
    resolvedSelectedClip,
    effectiveBlockRef,
    timelineTransients,
    beatGridMarkers,
    snapThresholdSec,
    scrubSnapThresholdSec,
    transientsEnabled,
    baseSnapTargets,
    excludeDraggedClips,
    dragSnapTargets,
    getClipNaturalCycleSec,
    getClipEffectiveCycleSec,
  };
}

export type TimelineStateApi = ReturnType<typeof useTimelineState>;
