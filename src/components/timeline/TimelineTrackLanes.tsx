import {
type DragEvent,
type PointerEvent as ReactPointerEvent
} from "react";
import {
type ClipDef
} from "../../lib/mixerLogic";
import {
extractDroppedAudioPaths,
extractDroppedFile,
getEffectiveTransitionSec,
isAbuttingClipPair,
isRedactedExternalFileDrop,
maxTransitionSecForPair,
resolveTrackHeightPx
} from "../../lib/timelineLogic";

import { TimelineTrackClips } from "./TimelineTrackClips";
import type { TimelineEditorApi } from "./useTimelineEditor";

export function TimelineTrackLanes({ editor }: { editor: TimelineEditorApi }) {
  const {
    showState,
    setSelectedClip,
    selectedTransition,
    setSelectedTransition,
    timeUnit,
    sensitivity,
    projectTransients,
    showBeats,
    showKicks,
    showSnares,
    trackResizeDrag,
    loadAudioFileFromPath,
    draggingSceneId,
    setDraggingSceneId,
    setClipDragState,
    lastHandledAudioDropAtRef,
    redactedDropTimerRef,
    paletteSelectedSceneId,
    setTimelineNotice,
    setTransitionContextMenu,
    displayPlayheadSec,
    livePlayheadSecRef,
    localClipOverrideRef,
    currentTimeline,
    viewportDurationSec,
    pxPerSec,
    viewportWidthPx,
    effectiveBpm,
    timelineTransients,
    beatGridMarkers,
    setClipTransitionIn,
    insertDecodedAudioClip,
    dropAudioFileToTrack,
    dropSceneToTrack,
  } = editor;
  if (!currentTimeline) return null;

  return (
    <>
              {/* Track Clip Lanes + Shared Full-Height Beat & Transient Backdrop */}
              <div className="relative flex flex-col bg-void">
                {(showBeats || projectTransients) && (
                  <div className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
                    {/* Beat Grid Vertical Lines (rendered once across all tracks) */}
                    {showBeats &&
                      beatGridMarkers.map((bt, bIdx) => {
                        const isBar = bIdx % 4 === 0;
                        if (!isBar && pxPerSec < 18) return null;
                        return (
                          <div
                            key={`bg-${bIdx}`}
                            data-testid={isBar ? "beat-grid-bar" : "beat-grid-sub"}
                            style={{ left: `${(bt / viewportDurationSec) * 100}%` }}
                            className={`pointer-events-none absolute top-0 bottom-0 ${
                              isBar
                                ? "border-l-2 border-frost/35"
                                : "border-l border-steel/45"
                            }`}
                          />
                        );
                      })}

                    {/* Optional Projected Transient Guidelines (Amber = Kick, Cyan = Snare) */}
                    {projectTransients &&
                      timelineTransients
                        .filter((m) =>
                          m.band === "kick" ? showKicks : showSnares,
                        )
                        .map((m, mIdx) => (
                          <div
                            key={`tr-${mIdx}`}
                            data-testid={`projected-transient-${m.band}`}
                            style={{
                              left: `${(m.time_sec / viewportDurationSec) * 100}%`,
                            }}
                            className={`pointer-events-none absolute top-0 bottom-0 border-l ${
                              m.band === "kick"
                                ? "border-amber-400/55"
                                : "border-cyan-400/35"
                            }`}
                          />
                        ))}
                  </div>
                )}

                {currentTimeline.tracks.map((track) => {
                  const effectiveHeightPx =
                    trackResizeDrag?.trackId === track.id
                      ? trackResizeDrag.currentHeightPx
                      : resolveTrackHeightPx(track);
                  return (
                <div
                  key={track.id}
                  data-testid={`track-lane-${track.id}`}
                  data-track-lane-id={track.id}
                  style={{ height: `${effectiveHeightPx}px` }}
                  onClick={(e) => {
                    if (e.target === e.currentTarget) {
                      setSelectedTransition(null);
                      setSelectedClip(null);
                    }
                  }}
                  onDragOver={(e: DragEvent<HTMLDivElement>) => {
                    e.preventDefault();
                    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
                  }}
                  onDrop={(e: DragEvent<HTMLDivElement>) => {
                    e.preventDefault();
                    const rect = e.currentTarget.getBoundingClientRect();
                    const vw = rect.width > 10 ? rect.width : viewportWidthPx;
                    const frac =
                      rect.width > 10 && Number.isFinite(e.clientX)
                        ? Math.max(0, Math.min(1, (e.clientX - rect.left) / vw))
                        : livePlayheadSecRef.current / Math.max(0.1, viewportDurationSec);
                    const dropSec = Number((frac * viewportDurationSec).toFixed(3));

                    const droppedFile = extractDroppedFile(e.dataTransfer);
                    if (droppedFile) {
                      lastHandledAudioDropAtRef.current = Date.now();
                      setDraggingSceneId(null);
                      void dropAudioFileToTrack(droppedFile, track.id, dropSec);
                      return;
                    }

                    const droppedAudioPaths = extractDroppedAudioPaths(e.dataTransfer);
                    if (droppedAudioPaths.length > 0) {
                      lastHandledAudioDropAtRef.current = Date.now();
                      setDraggingSceneId(null);
                      void (async () => {
                        try {
                          setTimelineNotice(null);
                          const { asset, analysis } = await loadAudioFileFromPath(
                            droppedAudioPaths[0],
                            sensitivity,
                          );
                          await insertDecodedAudioClip(asset, analysis, track.id, dropSec);
                        } catch (err) {
                          setTimelineNotice(
                            err instanceof Error
                              ? `Failed to load dropped audio file: ${err.message}`
                              : "Failed to load dropped audio file.",
                          );
                        }
                      })();
                      return;
                    }

                    if (isRedactedExternalFileDrop(e.dataTransfer)) {
                      setDraggingSceneId(null);
                      const droppedAt = Date.now();
                      if (redactedDropTimerRef.current !== null) {
                        window.clearTimeout(redactedDropTimerRef.current);
                      }
                      redactedDropTimerRef.current = window.setTimeout(() => {
                        redactedDropTimerRef.current = null;
                        if (lastHandledAudioDropAtRef.current >= droppedAt - 250) return;
                        setTimelineNotice(
                          "File drop payload was blocked by the OS WebView — click '+ Add Music' to pick the audio file.",
                        );
                      }, 150);
                      return;
                    }

                    const isExternalFileDrag =
                      e.dataTransfer?.types?.includes("Files") ||
                      e.dataTransfer?.types?.includes("text/uri-list") ||
                      e.dataTransfer?.types?.includes("x-special/gnome-copied-files");
                    if (isExternalFileDrag) {
                      setDraggingSceneId(null);
                      setTimelineNotice(
                        "Unsupported file drop. Drop an audio file (MP3, WAV, OGG, FLAC).",
                      );
                      return;
                    }

                    const sid =
                      e.dataTransfer?.getData("text/takt-scene-id") ||
                      e.dataTransfer?.getData("text/plain") ||
                      draggingSceneId ||
                      paletteSelectedSceneId;
                    setDraggingSceneId(null);
                    if (!sid) return;
                    void dropSceneToTrack(sid, track.id, dropSec);
                  }}
                  className="relative z-[1] shrink-0 border-b border-steel/70 bg-transparent overflow-hidden select-none"
                  title="Double-click or drop a Scene / Audio file here; drag clip to move, Alt+Drag to duplicate, or drag edges to trim/stretch"
                >
                  <TimelineTrackClips editor={editor} track={track} />
                  {/* DaVinci Resolve-style Centered Crossfade Transitions & Abutting Cut Seams */}
                  {track.clips.map((rawCurClip, idx) => {
                    if (idx === 0) return null;
                    const ov = localClipOverrideRef.current;
                    const applyPreview = (cIdx: number, raw: ClipDef): ClipDef => {
                      if (!ov || ov.isDuplicate || ov.trackId !== track.id) {
                        return raw;
                      }
                      if (ov.clipIndex === cIdx) return { ...raw, ...ov.patch };
                      if (ov.prevClipPatch && ov.clipIndex - 1 === cIdx) {
                        return { ...raw, ...ov.prevClipPatch };
                      }
                      return raw;
                    };
                    const prevClip = applyPreview(idx - 1, track.clips[idx - 1]);
                    const curClip = applyPreview(idx, rawCurClip);
                    if (!isAbuttingClipPair(prevClip, curClip)) return null;

                    const cutSec = curClip.start_sec;
                    const maxSec = maxTransitionSecForPair(prevClip, curClip);
                    const effTransSec = getEffectiveTransitionSec(prevClip, curClip);
                    const isTransSelected =
                      selectedTransition?.trackId === track.id &&
                      selectedTransition?.clipIndex === idx;

                    if (effTransSec > 1e-4) {
                      const cutPct = (cutSec / viewportDurationSec) * 100;
                      const tWidthPct =
                        (effTransSec / viewportDurationSec) * 100;
                      const approxWidthPx = (tWidthPct / 100) * viewportWidthPx;
                      const edgeHandleWidthClass =
                        approxWidthPx < 36 ? "w-1" : "w-1.5";
                      const showLabel = approxWidthPx >= 34;
                      const labelText =
                        timeUnit === "beats"
                          ? `${Number(((effTransSec * effectiveBpm) / 60).toFixed(1))}b`
                          : `${effTransSec.toFixed(1)}s`;
                      return (
                        <div
                          key={`${track.id}-transition-${idx}`}
                          data-testid={`clip-transition-${track.id}-${idx}`}
                          style={{
                            left: `${cutPct}%`,
                            width: `${tWidthPct}%`,
                            minWidth: "28px",
                          }}
                          title={`Crossfade ${effTransSec.toFixed(2)}s (drag cut point to move fade start, drag edges to resize, Delete to remove, right-click for presets)`}
                          onPointerDown={(e: ReactPointerEvent) => {
                            if (e.button !== undefined && e.button !== 0) return;
                            e.stopPropagation();
                            setSelectedTransition({
                              trackId: track.id,
                              clipIndex: idx,
                            });
                            setClipDragState({
                              mode: "roll_cut",
                              trackId: track.id,
                              clipIndex: idx,
                              initialClientX: Number.isFinite(e.clientX)
                                ? e.clientX
                                : 0,
                              initialStartSec: curClip.start_sec,
                              initialDurationSec: curClip.duration_sec,
                              initialFadeInSec: curClip.fade_in_sec,
                              initialFadeOutSec: curClip.fade_out_sec,
                              initialTransitionInSec: effTransSec,
                              maxTransitionSec: maxSec,
                            });
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedTransition({
                              trackId: track.id,
                              clipIndex: idx,
                            });
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setSelectedTransition({
                              trackId: track.id,
                              clipIndex: idx,
                            });
                            setTransitionContextMenu({
                              trackId: track.id,
                              clipIndex: idx,
                              maxSec,
                              hasTransition: true,
                              x: e.clientX,
                              y: e.clientY,
                            });
                          }}
                          className={`group absolute top-6 bottom-1 -translate-x-1/2 rounded-sm border bg-pitch/90 backdrop-blur-[1px] flex items-center justify-center overflow-hidden z-[25] cursor-col-resize transition-colors ${
                            isTransSelected
                              ? "border-ember ring-1 ring-ember shadow-[0_0_8px_rgba(255,85,0,0.4)]"
                              : "border-amber-400/80 hover:border-ember"
                          }`}
                        >
                          {/* Crossfade X-ramps SVG */}
                          <svg
                            viewBox="0 0 100 40"
                            preserveAspectRatio="none"
                            className="pointer-events-none absolute inset-0 w-full h-full"
                          >
                            <polygon
                              points="0,4 100,36 0,36"
                              fill="#FF5500"
                              fillOpacity="0.22"
                            />
                            <polygon
                              points="0,36 100,4 100,36"
                              fill="#38BDF8"
                              fillOpacity="0.22"
                            />
                            <line
                              x1="0"
                              y1="4"
                              x2="100"
                              y2="36"
                              stroke="#FF5500"
                              strokeWidth="1.5"
                              vectorEffect="non-scaling-stroke"
                            />
                            <line
                              x1="0"
                              y1="36"
                              x2="100"
                              y2="4"
                              stroke="#38BDF8"
                              strokeWidth="1.5"
                              vectorEffect="non-scaling-stroke"
                            />
                            <line
                              x1="50"
                              y1="0"
                              x2="50"
                              y2="40"
                              stroke="#E2E8F0"
                              strokeOpacity="0.65"
                              strokeDasharray="2 2"
                              strokeWidth="1"
                              vectorEffect="non-scaling-stroke"
                            />
                          </svg>

                          {/* Center Cut-Point Roll Highlight */}
                          <div
                            data-testid={`transition-cut-handle-${track.id}-${idx}`}
                            className="pointer-events-none absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-0.5 bg-transparent group-hover:bg-amber-400/90 transition-colors z-[4]"
                          />

                          {/* Left Symmetric Resize Handle */}
                          <div
                            data-testid={`transition-resize-left-${track.id}-${idx}`}
                            onPointerDown={(e: ReactPointerEvent) => {
                              if (e.button !== undefined && e.button !== 0) return;
                              e.stopPropagation();
                              setSelectedTransition({
                                trackId: track.id,
                                clipIndex: idx,
                              });
                              setClipDragState({
                                mode: "transition_left",
                                trackId: track.id,
                                clipIndex: idx,
                                initialClientX: Number.isFinite(e.clientX)
                                  ? e.clientX
                                  : 0,
                                initialStartSec: curClip.start_sec,
                                initialDurationSec: curClip.duration_sec,
                                initialFadeInSec: curClip.fade_in_sec,
                                initialFadeOutSec: curClip.fade_out_sec,
                                initialTransitionInSec: effTransSec,
                                maxTransitionSec: maxSec,
                              });
                            }}
                            title="Drag to resize Crossfade symmetrically"
                            className={`absolute left-0 top-0 bottom-0 ${edgeHandleWidthClass} cursor-ew-resize hover:bg-ember/70 z-10`}
                          />

                          {showLabel && (
                            <span className="relative z-[5] px-1 rounded bg-void/80 font-mono text-[9px] text-frost leading-tight select-none pointer-events-none truncate">
                              {labelText}
                            </span>
                          )}

                          {/* Right Symmetric Resize Handle */}
                          <div
                            data-testid={`transition-resize-right-${track.id}-${idx}`}
                            onPointerDown={(e: ReactPointerEvent) => {
                              if (e.button !== undefined && e.button !== 0) return;
                              e.stopPropagation();
                              setSelectedTransition({
                                trackId: track.id,
                                clipIndex: idx,
                              });
                              setClipDragState({
                                mode: "transition_right",
                                trackId: track.id,
                                clipIndex: idx,
                                initialClientX: Number.isFinite(e.clientX)
                                  ? e.clientX
                                  : 0,
                                initialStartSec: curClip.start_sec,
                                initialDurationSec: curClip.duration_sec,
                                initialFadeInSec: curClip.fade_in_sec,
                                initialFadeOutSec: curClip.fade_out_sec,
                                initialTransitionInSec: effTransSec,
                                maxTransitionSec: maxSec,
                              });
                            }}
                            title="Drag to resize Crossfade symmetrically"
                            className={`absolute right-0 top-0 bottom-0 ${edgeHandleWidthClass} cursor-ew-resize hover:bg-ember/70 z-10`}
                          />
                        </div>
                      );
                    }

                    // Abutting seam with no transition yet: drag to roll cut point, double-click/right-click to add Crossfade
                    const cutPct = (cutSec / viewportDurationSec) * 100;
                    const defaultXfade = Math.min(
                      maxSec,
                      timeUnit === "beats" ? 60 / Math.max(20, effectiveBpm) : 0.5,
                    );
                    return (
                      <div
                        key={`${track.id}-seam-${idx}`}
                        data-testid={`clip-seam-${track.id}-${idx}`}
                        style={{ left: `${cutPct}%` }}
                        title="Drag to move cut point; double-click or right-click to add Crossfade"
                        onPointerDown={(e: ReactPointerEvent) => {
                          if (e.button !== undefined && e.button !== 0) return;
                          e.stopPropagation();
                          setClipDragState({
                            mode: "roll_cut",
                            trackId: track.id,
                            clipIndex: idx,
                            initialClientX: Number.isFinite(e.clientX)
                              ? e.clientX
                              : 0,
                            initialStartSec: curClip.start_sec,
                            initialDurationSec: curClip.duration_sec,
                            initialFadeInSec: curClip.fade_in_sec,
                            initialFadeOutSec: curClip.fade_out_sec,
                            initialTransitionInSec: 0,
                            maxTransitionSec: maxSec,
                          });
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          setClipTransitionIn(track.id, idx, defaultXfade);
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setTransitionContextMenu({
                            trackId: track.id,
                            clipIndex: idx,
                            maxSec,
                            hasTransition: false,
                            x: e.clientX,
                            y: e.clientY,
                          });
                        }}
                        className="group absolute top-6 bottom-1 w-3 -translate-x-1/2 z-[24] flex items-center justify-center cursor-col-resize"
                      >
                        <div className="w-0.5 h-full bg-transparent group-hover:bg-amber-400 transition-colors" />
                        <span className="pointer-events-none opacity-0 group-hover:opacity-100 absolute px-1 py-0.5 rounded bg-pitch border border-amber-400 text-[8px] font-mono text-amber-300 shadow transition-opacity">
                          ×
                        </span>
                      </div>
                    );
                  })}

                  {/* Live Cross-Track or Alt+Drag Duplicate Preview inside Target Lane */}
                  {(() => {
                    const ov = localClipOverrideRef.current;
                    if (!ov) return null;
                    const showPreviewHere =
                      (ov.isDuplicate && (ov.targetTrackId ?? ov.trackId) === track.id) ||
                      (!ov.isDuplicate &&
                        ov.targetTrackId === track.id &&
                        ov.trackId !== track.id);
                    if (!showPreviewHere) return null;
                    const srcClip = currentTimeline.tracks.find(
                      (t) => t.id === ov.trackId,
                    )?.clips[ov.clipIndex];
                    if (!srcClip) return null;
                    const clip = { ...srcClip, ...ov.patch };
                    const leftPct = (clip.start_sec / viewportDurationSec) * 100;
                    const widthPct =
                      (clip.duration_sec / viewportDurationSec) * 100;
                    const label =
                      clip.audio_file ??
                      showState.scenes.find(
                        (s) =>
                          clip.ref_block && s.block_refs.includes(clip.ref_block),
                      )?.name ??
                      clip.ref_block ??
                      "Clip";
                    return (
                      <div
                        data-testid="timeline-clip-drag-preview"
                        style={{
                          left: `${Math.max(0, leftPct)}%`,
                          width: `${widthPct}%`,
                          minWidth: "4px",
                        }}
                        className="pointer-events-none absolute top-1 bottom-1 rounded border-2 border-frost ring-2 ring-cyan-400 bg-slate/90 shadow-[0_0_12px_rgba(34,211,238,0.45)] px-1.5 py-0.5 flex items-center z-20"
                      >
                        <span className="truncate text-[10px] font-mono text-frost">
                          {ov.isDuplicate ? "+ Copy: " : ""}
                          {label} ({clip.start_sec.toFixed(2)}s ·{" "}
                          {clip.duration_sec.toFixed(2)}s)
                        </span>
                      </div>
                    );
                  })()}
                </div>
                  );
                })}
              </div>

              {/* Drop Zone Below Last Track */}
              <div
                data-testid="timeline-new-track-dropzone"
                onDragOver={(e: DragEvent<HTMLDivElement>) => {
                  e.preventDefault();
                  if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
                }}
                onDrop={(e: DragEvent<HTMLDivElement>) => {
                  e.preventDefault();
                  const rect = e.currentTarget.getBoundingClientRect();
                  const vw = rect.width > 10 ? rect.width : viewportWidthPx;
                  const frac =
                    rect.width > 10 && Number.isFinite(e.clientX)
                      ? Math.max(0, Math.min(1, (e.clientX - rect.left) / vw))
                      : displayPlayheadSec / Math.max(0.1, viewportDurationSec);
                  const dropSec = Number((frac * viewportDurationSec).toFixed(3));

                  const droppedFile = extractDroppedFile(e.dataTransfer);
                  if (droppedFile) {
                    lastHandledAudioDropAtRef.current = Date.now();
                    setDraggingSceneId(null);
                    void dropAudioFileToTrack(droppedFile, "__new__", dropSec);
                    return;
                  }
                  const droppedAudioPaths = extractDroppedAudioPaths(e.dataTransfer);
                  if (droppedAudioPaths.length > 0) {
                    lastHandledAudioDropAtRef.current = Date.now();
                    setDraggingSceneId(null);
                    void (async () => {
                      try {
                        setTimelineNotice(null);
                        const { asset, analysis } = await loadAudioFileFromPath(
                          droppedAudioPaths[0],
                          sensitivity,
                        );
                        await insertDecodedAudioClip(asset, analysis, "__new__", dropSec);
                      } catch (err) {
                        setTimelineNotice(
                          err instanceof Error
                            ? `Failed to load dropped audio file: ${err.message}`
                            : "Failed to load dropped audio file.",
                        );
                      }
                    })();
                    return;
                  }
                  if (isRedactedExternalFileDrop(e.dataTransfer)) {
                    setDraggingSceneId(null);
                    const droppedAt = Date.now();
                    if (redactedDropTimerRef.current !== null) {
                      window.clearTimeout(redactedDropTimerRef.current);
                    }
                    redactedDropTimerRef.current = window.setTimeout(() => {
                      redactedDropTimerRef.current = null;
                      if (lastHandledAudioDropAtRef.current >= droppedAt - 250) return;
                      setTimelineNotice(
                        "File drop payload was blocked by the OS WebView — click '+ Add Music' to pick the audio file.",
                      );
                    }, 150);
                    return;
                  }
                  const isExternalFileDrag =
                    e.dataTransfer?.types?.includes("Files") ||
                    e.dataTransfer?.types?.includes("text/uri-list") ||
                    e.dataTransfer?.types?.includes("x-special/gnome-copied-files");
                  if (isExternalFileDrag) {
                    setDraggingSceneId(null);
                    setTimelineNotice(
                      "Unsupported file drop. Drop an audio file (MP3, WAV, OGG, FLAC).",
                    );
                    return;
                  }
                  const sid =
                    e.dataTransfer?.getData("text/takt-scene-id") ||
                    e.dataTransfer?.getData("text/plain") ||
                    draggingSceneId ||
                    paletteSelectedSceneId;
                  setDraggingSceneId(null);
                  if (!sid) return;
                  void dropSceneToTrack(sid, "__new__", dropSec);
                }}
                className={`relative h-10 shrink-0 border-t border-dashed flex items-center justify-center font-mono text-[10px] overflow-hidden transition-colors ${
                  localClipOverrideRef.current?.targetTrackId === "__new__"
                    ? "border-ember bg-ember/15 text-frost font-semibold"
                    : "border-steel/60 bg-ink/40 text-fog hover:border-ember hover:text-mist"
                }`}
              >
                Drop Scene or Audio to add track
              </div>
    </>
  );
}
