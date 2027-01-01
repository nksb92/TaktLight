import {
type PointerEvent as ReactPointerEvent
} from "react";
import {
extractAudioFileName
} from "../../lib/audioEngine";
import {
buildCurveSvgPoints,
getClipAutomationCurve
} from "../../lib/automationLogic";
import {
type FxElementDef,
sampleOklabGradientHex,
type TrackDef
} from "../../lib/mixerLogic";
import {
computeEffectCycleBoundaries
} from "../../lib/timelineLogic";

import {
  ClipWaveformCanvas,
  quantizeWaveformBackingWidth,
} from "./AudioTrackLane";
import type { TimelineEditorApi } from "./useTimelineEditor";

export function TimelineTrackClips({
  editor,
  track,
}: {
  editor: TimelineEditorApi;
  track: TrackDef;
}) {
  const {
    showState,
    bankColors,
    waveformRenderMode,
    audioAnalysisByClipKey,
    setSelectedClip,
    setSelectedTransition,
    showTransients,
    showBeats,
    showKicks,
    showSnares,
    showEnergyOverlay,
    trackEnergyByTimeline,
    stretchToolActive,
    setClipDragState,
    setTrackContextMenu,
    setClipContextMenu,
    lanesScrollRef,
    localClipOverrideRef,
    currentTimeline,
    viewportDurationSec,
    viewportWidthPx,
    effectiveBpm,
    resolvedSelectedClip,
    beatGridMarkers,
    getClipNaturalCycleSec,
    getClipEffectiveCycleSec,
    ownerSceneByBlockId,
    getBlockColors,
  } = editor;
  if (!currentTimeline) return null;

  return (
    <>
                  {/* Interactive Clip Blocks */}
                  {track.clips.map((rawClip, idx) => {
                    const ov = localClipOverrideRef.current;
                    const isBeingDragged =
                      ov !== null &&
                      ov.trackId === track.id &&
                      ov.clipIndex === idx &&
                      !ov.isDuplicate;
                    const isPrevRolled =
                      ov !== null &&
                      !ov.isDuplicate &&
                      ov.trackId === track.id &&
                      ov.prevClipPatch !== undefined &&
                      ov.clipIndex - 1 === idx;
                    if (
                      isBeingDragged &&
                      ov.targetTrackId &&
                      ov.targetTrackId !== track.id
                    ) {
                      return null;
                    }
                    const clip = isBeingDragged
                      ? { ...rawClip, ...ov.patch }
                      : isPrevRolled
                        ? { ...rawClip, ...ov.prevClipPatch }
                        : rawClip;
                    const leftPct = (clip.start_sec / viewportDurationSec) * 100;
                    const widthPct =
                      (clip.duration_sec / viewportDurationSec) * 100;
                    const isSelected =
                      resolvedSelectedClip?.trackId === track.id &&
                      resolvedSelectedClip?.clipIndex === idx;
                    const isMusicClip = Boolean(clip.audio_file);
                    const clipAudioAnalysis = clip.audio_file
                      ? audioAnalysisByClipKey[clip.audio_file]
                      : undefined;
                    const ownerScene = !isMusicClip
                      ? clip.ref_scene
                        ? showState.scenes.find((s) => s.id === clip.ref_scene)
                        : clip.ref_block
                          ? ownerSceneByBlockId.get(clip.ref_block)
                          : undefined
                      : undefined;
                    const primaryBlockId =
                      clip.ref_block ?? ownerScene?.block_refs[0] ?? null;
                    const colors = getBlockColors(primaryBlockId);
                    const bankColor = ownerScene?.bank
                      ? bankColors[ownerScene.bank.trim()]
                      : undefined;
                    const rawFadeInPct = Math.max(
                      0,
                      Math.min(
                        100,
                        (clip.fade_in_sec / Math.max(0.01, clip.duration_sec)) *
                          100,
                      ),
                    );
                    const rawFadeOutPct = Math.max(
                      0,
                      Math.min(
                        100,
                        (clip.fade_out_sec /
                          Math.max(0.01, clip.duration_sec)) *
                          100,
                      ),
                    );
                    const fadeSum = rawFadeInPct + rawFadeOutPct;
                    const fadeScale = fadeSum > 100 ? 100 / fadeSum : 1;
                    const fadeInPct = rawFadeInPct * fadeScale;
                    const fadeOutPct = rawFadeOutPct * fadeScale;
                    const naturalCycleSec = isMusicClip
                      ? 0
                      : getClipNaturalCycleSec(clip);
                    const effectiveCycleSec = isMusicClip
                      ? 0
                      : getClipEffectiveCycleSec(clip);
                    const cycleBoundaries = isMusicClip
                      ? []
                      : computeEffectCycleBoundaries(
                          clip.duration_sec,
                          effectiveCycleSec,
                          false,
                        );

                    return (
                      <div
                        key={`${track.id}-clip-${idx}`}
                        data-testid={`timeline-clip-${track.id}-${idx}`}
                        style={{
                          left: `${Math.max(0, leftPct)}%`,
                          width: `${widthPct}%`,
                          minWidth: "4px",
                          ...(!isMusicClip && bankColor
                            ? {
                                ...(isSelected ? {} : { borderColor: bankColor }),
                                backgroundColor: isSelected
                                  ? `${bankColor}33`
                                  : `${bankColor}20`,
                              }
                            : {}),
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedTransition(null);
                          setSelectedClip({
                            trackId: track.id,
                            clipIndex: idx,
                          });
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setSelectedClip({
                            trackId: track.id,
                            clipIndex: idx,
                          });
                          setTrackContextMenu(null);
                          setClipContextMenu({
                            trackId: track.id,
                            clipIndex: idx,
                            isMusic: isMusicClip,
                            x: e.clientX,
                            y: e.clientY,
                          });
                        }}
                        className={`absolute top-1 bottom-1 rounded border flex items-stretch overflow-hidden transition-shadow ${
                          isSelected
                            ? "border-frost ring-1 ring-cobalt/80 bg-slate shadow-[0_0_10px_rgba(34,85,170,0.45)] z-10"
                            : isMusicClip
                              ? "border-cobalt/80 bg-cobalt/15 hover:border-frost/70"
                              : "border-steel/80 bg-slate-dark/85 opacity-85 hover:opacity-100 hover:border-frost/70"
                        }`}
                      >
                        {/* Per-clip Audio Waveform for Music Clips */}
                        {isMusicClip && clip.audio_file && (
                          <ClipWaveformCanvas
                            audioFile={clip.audio_file}
                            analysis={clipAudioAnalysis}
                            clipDurationSec={clip.duration_sec}
                            backingWidthPx={quantizeWaveformBackingWidth(
                              (widthPct / 100) * viewportWidthPx,
                              typeof window !== "undefined"
                                ? Math.min(2, window.devicePixelRatio || 1)
                                : 1,
                            )}
                            clipLeftPx={(leftPct / 100) * viewportWidthPx}
                            clipWidthPx={(widthPct / 100) * viewportWidthPx}
                            scrollContainerRef={lanesScrollRef}
                            waveformMode={waveformRenderMode}
                            showTransients={showTransients}
                            showKicks={showKicks}
                            showSnares={showSnares}
                            energyAnalysis={trackEnergyByTimeline[currentTimeline.id]}
                            activeProfile={
                              (showState.energy_profiles ?? []).find(
                                (p) => p.id === currentTimeline.auto_settings?.profile_id,
                              ) ?? showState.energy_profiles?.[0]
                            }
                            showEnergyOverlay={showEnergyOverlay}
                            clipStartSec={clip.start_sec}
                            bpm={effectiveBpm}
                            beatGridMarkers={showBeats ? beatGridMarkers : undefined}
                            clipBorderPx={isSelected ? 2 : 1}
                            testId={`clip-waveform-${track.id}-${idx}`}
                          />
                        )}

                        {/* Alternating Cycle Shading + Crisp 2px Beat-Aligned Cycle Dividers inside FX Clips */}
                        {!isMusicClip &&
                          effectiveCycleSec > 0.05 &&
                          (() => {
                            const totalDur = Math.max(0.05, clip.duration_sec);
                            const segStarts = [0, ...cycleBoundaries];
                            return (
                              <>
                                {segStarts.map((segStart, sIdx) => {
                                  if (sIdx % 2 === 0) return null;
                                  const segEnd =
                                    segStarts[sIdx + 1] ?? totalDur;
                                  const segLeftPct =
                                    (segStart / totalDur) * 100;
                                  const segWidthPct =
                                    ((segEnd - segStart) / totalDur) * 100;
                                  return (
                                    <div
                                      key={`cyc-bg-${sIdx}`}
                                      style={{
                                        left: `${segLeftPct}%`,
                                        width: `${segWidthPct}%`,
                                      }}
                                      className="pointer-events-none absolute top-0 bottom-0 bg-white/[0.09] z-[5]"
                                    />
                                  );
                                })}
                                {cycleBoundaries.map((offsetSec, cIdx) => (
                                  <div
                                    key={`cyc-${cIdx}`}
                                    data-testid={`clip-cycle-notch-${track.id}-${idx}-${cIdx}`}
                                    style={{
                                      left: `${(offsetSec / totalDur) * 100}%`,
                                    }}
                                    className="pointer-events-none absolute top-0 bottom-0 border-l-2 border-frost/75 z-10"
                                  />
                                ))}
                              </>
                            );
                          })()}

                        {/* Mini Automation Curve Preview Lines (Speed = Amber, Dimmer = Sky) */}
                        {!isMusicClip &&
                          clip.automation_curves &&
                          clip.automation_curves.length > 0 &&
                          (() => {
                            const speedCurve = getClipAutomationCurve(
                              clip.automation_curves,
                              "speed",
                            );
                            const dimmerCurve = getClipAutomationCurve(
                              clip.automation_curves,
                              "dimmer",
                            );
                            if (!speedCurve && !dimmerCurve) return null;
                            return (
                              <svg
                                data-testid={`clip-automation-preview-${track.id}-${idx}`}
                                viewBox="0 0 100 40"
                                preserveAspectRatio="none"
                                className="pointer-events-none absolute inset-0 w-full h-full z-[11]"
                              >
                                {dimmerCurve && (
                                  <polyline
                                    fill="none"
                                    stroke="#38bdf8"
                                    strokeWidth="1.5"
                                    strokeOpacity="0.9"
                                    vectorEffect="non-scaling-stroke"
                                    points={buildCurveSvgPoints(
                                      dimmerCurve,
                                      clip.duration_sec,
                                      100,
                                      40,
                                      32,
                                    )}
                                  />
                                )}
                                {speedCurve && (
                                  <polyline
                                    fill="none"
                                    stroke="#f59e0b"
                                    strokeWidth="1.75"
                                    strokeOpacity="0.95"
                                    vectorEffect="non-scaling-stroke"
                                    points={buildCurveSvgPoints(
                                      speedCurve,
                                      clip.duration_sec,
                                      100,
                                      40,
                                      32,
                                    )}
                                  />
                                )}
                              </svg>
                            );
                          })()}

                        {/* Scene Sequence Step Boundaries, Colors & Labels */}
                        {!isMusicClip &&
                          clip.ref_block &&
                          (() => {
                            const blk = showState.fx_library.find(
                              (b) => b.id === clip.ref_block,
                            );
                            const seqEl = blk?.elements.find(
                              (
                                el,
                              ): el is Extract<
                                FxElementDef,
                                { kind: "scene_sequence" }
                              > => el.kind === "scene_sequence",
                            );
                            if (!seqEl || seqEl.steps.length === 0) return null;
                            const totalDur = Math.max(0.05, clip.duration_sec);
                            const phaseScale =
                              clip.time_stretch &&
                              clip.source_duration_sec &&
                              clip.source_duration_sec > 1e-6 &&
                              clip.duration_sec > 1e-6
                                ? Math.max(
                                    0.01,
                                    clip.source_duration_sec / clip.duration_sec,
                                  )
                                : 1;
                            const secPerBeat = 60 / Math.max(20, effectiveBpm);
                            const stepDurs = seqEl.steps.map((st) =>
                              (st.duration_unit === "seconds"
                                ? Math.max(0.05, st.duration_value)
                                : Math.max(0.05, st.duration_value) *
                                  secPerBeat) / phaseScale,
                            );
                            const order: number[] = [];
                            const n = seqEl.steps.length;
                            if (seqEl.playback_mode === "bounce" && n >= 2) {
                              for (let i = 0; i < n; i++) order.push(i);
                              for (let i = n - 2; i >= 1; i--) order.push(i);
                            } else {
                              for (let i = 0; i < n; i++) order.push(i);
                            }
                            const segments: Array<{
                              startSec: number;
                              endSec: number;
                              stepIdx: number;
                              name: string;
                              color: string;
                            }> = [];
                            let cursor = 0;
                            let ordPos = 0;
                            while (cursor < totalDur - 1e-4 && segments.length < 64) {
                              const stepIdx = order[ordPos];
                              const dur = stepDurs[stepIdx];
                              const segEnd = Math.min(totalDur, cursor + dur);
                              const refScene = showState.scenes.find(
                                (s) => s.id === seqEl.steps[stepIdx].scene_id,
                              );
                              const stColors = refScene?.block_refs[0]
                                ? getBlockColors(refScene.block_refs[0])
                                : null;
                              segments.push({
                                startSec: cursor,
                                endSec: segEnd,
                                stepIdx,
                                name:
                                  refScene?.name ?? seqEl.steps[stepIdx].scene_id,
                                color: stColors ? stColors[0] : "#FF5500",
                              });
                              cursor = segEnd;
                              ordPos += 1;
                              if (ordPos >= order.length) {
                                if (seqEl.playback_mode === "one_shot") break;
                                ordPos = 0;
                              }
                            }
                            return (
                              <div
                                data-testid={`clip-seq-overlay-${track.id}-${idx}`}
                                className="pointer-events-none absolute inset-0 z-[8]"
                              >
                                {segments.map((seg, sIdx) => {
                                  const leftP = (seg.startSec / totalDur) * 100;
                                  const widthP =
                                    ((seg.endSec - seg.startSec) / totalDur) *
                                    100;
                                  return (
                                    <div
                                      key={`seq-seg-${sIdx}`}
                                      style={{
                                        left: `${leftP}%`,
                                        width: `${widthP}%`,
                                      }}
                                      className="absolute top-0 bottom-0 overflow-hidden"
                                    >
                                      <div
                                        className="h-1.5 w-full opacity-90"
                                        style={{ backgroundColor: seg.color }}
                                      />
                                      {sIdx > 0 && (
                                        <div
                                          data-testid={`clip-seq-step-boundary-${track.id}-${idx}-${sIdx}`}
                                          className="absolute left-0 top-0 bottom-0 border-l border-ember/80"
                                        />
                                      )}
                                      {widthP >= 10 && (
                                        <span
                                          data-testid={`clip-seq-step-label-${track.id}-${idx}-${sIdx}`}
                                          className="absolute bottom-0.5 left-1 right-1 truncate font-mono text-[8px] text-frost/85 drop-shadow"
                                        >
                                          {seg.name}
                                        </span>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            );
                          })()}

                        {/* Visual Fade-In / Fade-Out Envelope SVG */}
                        {!isMusicClip && (
                          <svg
                            viewBox="0 0 100 100"
                            preserveAspectRatio="none"
                            className="pointer-events-none absolute inset-0 w-full h-full opacity-35"
                          >
                            <polygon
                              points={`0,100 ${fadeInPct},0 ${100 - fadeOutPct},0 100,100`}
                              fill={bankColor ?? "#FF5500"}
                            />
                          </svg>
                        )}

                        {/* Left Trim / Stretch Handle */}
                        <div
                          data-testid={`clip-trim-start-${track.id}-${idx}`}
                          onPointerDown={(e: ReactPointerEvent) => {
                            if (e.button === 2) return;
                            e.stopPropagation();
                            setSelectedClip({
                              trackId: track.id,
                              clipIndex: idx,
                            });
                            setClipDragState({
                              mode: "trim_start",
                              trackId: track.id,
                              clipIndex: idx,
                              initialClientX: Number.isFinite(e.clientX)
                                ? e.clientX
                                : 0,
                              initialStartSec: clip.start_sec,
                              initialDurationSec: clip.duration_sec,
                              initialFadeInSec: clip.fade_in_sec,
                              initialFadeOutSec: clip.fade_out_sec,
                              naturalCycleSec: effectiveCycleSec,
                            });
                          }}
                          title={
                            stretchToolActive
                              ? "Drag to time-stretch clip start"
                              : "Drag to trim clip start"
                          }
                          style={
                            !stretchToolActive && !isMusicClip && bankColor
                              ? { backgroundColor: `${bankColor}99` }
                              : undefined
                          }
                          className={`w-2 shrink-0 cursor-ew-resize z-10 ${
                            stretchToolActive
                              ? "bg-plum/80 hover:bg-plum"
                              : "bg-ember/60 hover:bg-ember"
                          }`}
                        />

                        {/* Top-Left Fade-In Handle (tracks fade-in end vertex) */}
                        <div
                          data-testid={`clip-fade-in-${track.id}-${idx}`}
                          style={{
                            left:
                              fadeInPct > 0.01
                                ? `clamp(8px, calc(${fadeInPct}% - 5px), calc(100% - 18px))`
                                : "8px",
                          }}
                          onPointerDown={(e: ReactPointerEvent) => {
                            if (e.button === 2) return;
                            e.stopPropagation();
                            setSelectedClip({
                              trackId: track.id,
                              clipIndex: idx,
                            });
                            setClipDragState({
                              mode: "fade_in",
                              trackId: track.id,
                              clipIndex: idx,
                              initialClientX: Number.isFinite(e.clientX)
                                ? e.clientX
                                : 0,
                              initialStartSec: clip.start_sec,
                              initialDurationSec: clip.duration_sec,
                              initialFadeInSec: clip.fade_in_sec,
                              initialFadeOutSec: clip.fade_out_sec,
                            });
                          }}
                          title={`Fade In: ${clip.fade_in_sec.toFixed(2)}s — drag to adjust`}
                          className={`absolute top-0 w-2.5 h-2.5 bg-frost/85 hover:bg-ember cursor-ew-resize z-20 ${
                            fadeInPct > 0.01 ? "rounded-b" : "rounded-br"
                          }`}
                        />

                        {/* Draggable Clip Body (Alt+Drag duplicates!) */}
                        <div
                          data-testid={`clip-body-${track.id}-${idx}`}
                          onPointerDown={(e: ReactPointerEvent) => {
                            if (e.button === 2) return;
                            e.stopPropagation();
                            setSelectedClip({
                              trackId: track.id,
                              clipIndex: idx,
                            });
                            setClipDragState({
                              mode: e.altKey ? "duplicate_move" : "move",
                              trackId: track.id,
                              clipIndex: idx,
                              initialClientX: Number.isFinite(e.clientX)
                                ? e.clientX
                                : 0,
                              initialStartSec: clip.start_sec,
                              initialDurationSec: clip.duration_sec,
                              initialFadeInSec: clip.fade_in_sec,
                              initialFadeOutSec: clip.fade_out_sec,
                            });
                          }}
                          className="relative flex-1 min-w-0 px-1.5 py-0.5 flex flex-col justify-start gap-0.5 cursor-grab active:cursor-grabbing z-10"
                        >
                          <div
                            className="h-1 w-full rounded-sm shrink-0"
                            style={{
                              background: isMusicClip
                                ? "#38BDF8"
                                : colors
                                  ? `linear-gradient(90deg, ${colors[0]}, ${sampleOklabGradientHex(
                                      colors[0],
                                      colors[1],
                                      0.5,
                                    )}, ${colors[1]})`
                                  : (bankColor ?? "#2255AA"),
                            }}
                          />
                          <div className="flex items-center gap-1 text-[10px] font-mono text-frost bg-void/65 rounded px-1 max-w-full">
                            {isMusicClip ? (
                              <span
                                className="truncate"
                                title={clip.audio_file ?? undefined}
                              >
                                {extractAudioFileName(clip.audio_file ?? "")} (
                                {clip.duration_sec.toFixed(1)}s
                                {clipAudioAnalysis
                                  ? ` · ${Math.round(clipAudioAnalysis.estimated_bpm)} BPM`
                                  : ""}
                                )
                              </span>
                            ) : (
                              (() => {
                                const clipBlock = clip.ref_block
                                  ? showState.fx_library.find(
                                      (b) => b.id === clip.ref_block,
                                    )
                                  : null;
                                const label =
                                  ownerScene?.name ??
                                  clipBlock?.name ??
                                  clip.ref_scene ??
                                  clip.ref_block ??
                                  "Inline";
                                const cycleBadge =
                                  clip.time_stretch && naturalCycleSec > 0.05
                                    ? `${(effectiveCycleSec / naturalCycleSec).toFixed(2)}× (${effectiveCycleSec.toFixed(1)}s/cyc)`
                                    : effectiveCycleSec > 0.05
                                      ? `${effectiveCycleSec.toFixed(1)}s/cyc`
                                      : `${clip.duration_sec.toFixed(1)}s`;
                                return (
                                  <span
                                    className="truncate"
                                    title={`${label} (${cycleBadge})`}
                                  >
                                    {label} ({cycleBadge})
                                  </span>
                                );
                              })()
                            )}
                          </div>
                        </div>

                        {/* Top-Right Fade-Out Handle (tracks fade-out start vertex) */}
                        <div
                          data-testid={`clip-fade-out-${track.id}-${idx}`}
                          style={{
                            right:
                              fadeOutPct > 0.01
                                ? `clamp(8px, calc(${fadeOutPct}% - 5px), calc(100% - 18px))`
                                : "8px",
                          }}
                          onPointerDown={(e: ReactPointerEvent) => {
                            if (e.button === 2) return;
                            e.stopPropagation();
                            setSelectedClip({
                              trackId: track.id,
                              clipIndex: idx,
                            });
                            setClipDragState({
                              mode: "fade_out",
                              trackId: track.id,
                              clipIndex: idx,
                              initialClientX: Number.isFinite(e.clientX)
                                ? e.clientX
                                : 0,
                              initialStartSec: clip.start_sec,
                              initialDurationSec: clip.duration_sec,
                              initialFadeInSec: clip.fade_in_sec,
                              initialFadeOutSec: clip.fade_out_sec,
                            });
                          }}
                          title={`Fade Out: ${clip.fade_out_sec.toFixed(2)}s — drag to adjust`}
                          className={`absolute top-0 w-2.5 h-2.5 bg-frost/85 hover:bg-ember cursor-ew-resize z-20 ${
                            fadeOutPct > 0.01 ? "rounded-b" : "rounded-bl"
                          }`}
                        />

                        {/* Right Trim / Stretch Handle */}
                        <div
                          data-testid={`clip-trim-end-${track.id}-${idx}`}
                          onPointerDown={(e: ReactPointerEvent) => {
                            if (e.button === 2) return;
                            e.stopPropagation();
                            setSelectedClip({
                              trackId: track.id,
                              clipIndex: idx,
                            });
                            setClipDragState({
                              mode: "trim_end",
                              trackId: track.id,
                              clipIndex: idx,
                              initialClientX: Number.isFinite(e.clientX)
                                ? e.clientX
                                : 0,
                              initialStartSec: clip.start_sec,
                              initialDurationSec: clip.duration_sec,
                              initialFadeInSec: clip.fade_in_sec,
                              initialFadeOutSec: clip.fade_out_sec,
                              naturalCycleSec: effectiveCycleSec,
                            });
                          }}
                          title={
                            stretchToolActive
                              ? "Drag to time-stretch clip end"
                              : "Drag to trim clip end"
                          }
                          style={
                            !stretchToolActive && !isMusicClip && bankColor
                              ? { backgroundColor: `${bankColor}99` }
                              : undefined
                          }
                          className={`w-2 shrink-0 cursor-ew-resize z-10 ${
                            stretchToolActive
                              ? "bg-plum/80 hover:bg-plum"
                              : "bg-ember/60 hover:bg-ember"
                          }`}
                        />
                      </div>
                    );
                  })}

    </>
  );
}
