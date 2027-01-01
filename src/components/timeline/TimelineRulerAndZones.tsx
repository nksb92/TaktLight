import {
Plus
} from "lucide-react";
import {
canPunchFourBeatZone,
classifyEnergyTier,
computeFourBeatBarAtTime,
SECTION_COLORS,
SECTION_LABELS
} from "../../lib/autoTimelineLogic";
import {
createDefaultEnergyProfile,
type EnergyTier
} from "../../lib/liveControlLogic";
import {
type SectionKind
} from "../../lib/mixerLogic";

import type { TimelineEditorApi } from "./useTimelineEditor";


export function TimelineRulerAndZones({ editor }: { editor: TimelineEditorApi }) {
  const {
    showState,
    timelinePlaying,
    trackEnergyByTimeline,
    setZoneContextMenu,
    draggingZoneEdge,
    setDraggingZoneEdge,
    zoneDragPreviewZones,
    zoneDragInitialZonesRef,
    zoneDragPreviewZonesRef,
    hoveredZoneAddBar,
    setHoveredZoneAddBar,
    setZoneQuickPicker,
    pendingNewZone,
    setPendingNewZone,
    setTimelineTransport,
    clipDragState,
    setClipDragState,
    setDisplayPlayheadSec,
    livePlayheadSecRef,
    lanesViewportRef,
    playheadLineRef,
    playheadHitboxRef,
    playheadHandleRef,
    activeSnapGuideRef,
    currentTimeline,
    viewportDurationSec,
    viewportWidthPx,
    handleDeleteMarker,
    scrubFromClientX,
    playheadPct,
    rulerTicks,
  } = editor;
  if (!currentTimeline) return null;

  return (
    <>
              {/* Full-Height Vertical Playhead Cursor */}
              <div
                ref={playheadLineRef}
                data-testid="nle-playhead-line"
                style={{ left: `${playheadPct}%` }}
                className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-ember z-20"
              />

              {/* Active Magnetic Snap Guide Line */}
              {activeSnapGuideRef.current && (
                <div
                  data-testid="timeline-active-snap-guide"
                  data-snap-kind={activeSnapGuideRef.current.kind}
                  style={{
                    left: `${(activeSnapGuideRef.current.time_sec / viewportDurationSec) * 100}%`,
                  }}
                  className={`pointer-events-none absolute top-0 bottom-0 w-0.5 z-30 ${
                    activeSnapGuideRef.current.kind === "snare"
                      ? "bg-cobalt"
                      : activeSnapGuideRef.current.kind === "kick"
                        ? "bg-ember"
                        : activeSnapGuideRef.current.kind === "beat"
                          ? "bg-frost/80"
                          : "bg-plum"
                  }`}
                />
              )}

              {/* Interactive Zoom-Adaptive Time Ruler */}
              <div
                data-testid="timeline-ruler"
                onPointerDown={(e) => {
                  if (e.button === 2) return;
                  scrubFromClientX(e.clientX);
                  setClipDragState({
                    mode: "scrub",
                    initialClientX: Number.isFinite(e.clientX) ? e.clientX : 0,
                    initialStartSec: 0,
                    initialDurationSec: 0,
                    initialFadeInSec: 0,
                    initialFadeOutSec: 0,
                  });
                }}
                className={`sticky top-0 z-[25] h-7 shrink-0 border-b border-steel bg-ink select-none ${
                  clipDragState?.mode === "scrub"
                    ? "cursor-ew-resize"
                    : "cursor-pointer"
                }`}
              >
                {rulerTicks.map((tick, idx) => (
                  <div
                    key={`${tick.timeSec}-${idx}`}
                    data-testid="timeline-ruler-tick"
                    style={{ left: `${(tick.timeSec / viewportDurationSec) * 100}%` }}
                    className={`absolute top-0 bottom-0 pl-1 font-mono text-[9px] flex items-center whitespace-nowrap ${
                      tick.isMajor
                        ? "border-l border-fog/60 text-mist"
                        : "border-l border-steel/60 text-fog"
                    }`}
                  >
                    {tick.label}
                  </div>
                ))}

                {/* A/B Loop Region Bracket Overlay */}
                {currentTimeline.loop_in_sec != null &&
                  currentTimeline.loop_out_sec != null &&
                  currentTimeline.loop_out_sec > currentTimeline.loop_in_sec + 0.05 && (
                    <div
                      data-testid="timeline-loop-region-bracket"
                      style={{
                        left: `${(currentTimeline.loop_in_sec / viewportDurationSec) * 100}%`,
                        width: `${((currentTimeline.loop_out_sec - currentTimeline.loop_in_sec) / viewportDurationSec) * 100}%`,
                      }}
                      className={`absolute top-0 bottom-0 z-[12] border-y-2 ${
                        currentTimeline.loop_region_enabled
                          ? "bg-ember/20 border-ember"
                          : "bg-steel/20 border-steel"
                      }`}
                    >
                      <div
                        data-testid="timeline-loop-handle-in"
                        onPointerDown={(e) => {
                          if (e.button === 2) return;
                          e.stopPropagation();
                          setClipDragState({
                            mode: "loop_in",
                            initialClientX: e.clientX,
                            initialStartSec: currentTimeline.loop_in_sec ?? 0,
                            initialDurationSec: 0,
                            initialFadeInSec: 0,
                            initialFadeOutSec: 0,
                          });
                        }}
                        title={`Loop In: ${currentTimeline.loop_in_sec.toFixed(2)}s (drag to adjust)`}
                        className="absolute left-0 top-0 bottom-0 w-2 -translate-x-1/2 cursor-ew-resize bg-ember/90 hover:bg-ember"
                      />
                      <div
                        data-testid="timeline-loop-handle-out"
                        onPointerDown={(e) => {
                          if (e.button === 2) return;
                          e.stopPropagation();
                          setClipDragState({
                            mode: "loop_out",
                            initialClientX: e.clientX,
                            initialStartSec: currentTimeline.loop_out_sec ?? 0,
                            initialDurationSec: 0,
                            initialFadeInSec: 0,
                            initialFadeOutSec: 0,
                          });
                        }}
                        title={`Loop Out: ${currentTimeline.loop_out_sec.toFixed(2)}s (drag to adjust)`}
                        className="absolute right-0 top-0 bottom-0 w-2 translate-x-1/2 cursor-ew-resize bg-ember/90 hover:bg-ember"
                      />
                    </div>
                  )}

                {/* Color-Coded Section Markers */}
                {(currentTimeline.markers ?? []).map((mk) => (
                  <button
                    key={mk.id}
                    type="button"
                    data-testid={`timeline-marker-flag-${mk.id}`}
                    style={{
                      left: `${(mk.time_sec / viewportDurationSec) * 100}%`,
                      borderColor: mk.color,
                      backgroundColor: `${mk.color}33`,
                    }}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      livePlayheadSecRef.current = mk.time_sec;
                      setDisplayPlayheadSec(mk.time_sec);
                      void setTimelineTransport(
                        currentTimeline.id,
                        timelinePlaying,
                        mk.time_sec,
                      );
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      handleDeleteMarker(mk.id);
                    }}
                    title={`${mk.label} (${mk.time_sec.toFixed(2)}s) — Click to jump, Right-click to delete`}
                    className="absolute bottom-0 z-[18] px-1 py-0 border-l-2 rounded-tr text-[8px] font-mono font-bold text-frost whitespace-nowrap hover:brightness-125"
                  >
                    {mk.label}
                  </button>
                ))}
                <div
                  ref={playheadHitboxRef}
                  style={{ left: `${playheadPct}%` }}
                  className="absolute top-0 bottom-0 w-3 -translate-x-1/2 cursor-ew-resize z-10"
                />
                <div
                  ref={playheadHandleRef}
                  data-testid="timeline-playhead-handle"
                  style={{ left: `${playheadPct}%` }}
                  title="Drag to scrub playhead"
                  className="absolute top-0 -translate-x-1/2 w-3 h-3.5 flex items-start justify-center cursor-ew-resize z-20"
                >
                  <svg
                    viewBox="0 0 12 14"
                    className="w-3 h-3.5 text-ember drop-shadow-[0_1px_2px_rgba(0,0,0,0.65)] pointer-events-none"
                  >
                    <path d="M1 0 H11 V8 L6 14 L1 8 Z" fill="currentColor" />
                  </svg>
                </div>
              </div>

              {/* Auto Timeline Structural Zone Band Strip (always visible below ruler) */}
              <div
                data-testid="timeline-auto-zones-strip"
                onPointerMove={(e) => {
                  if (draggingZoneEdge || pendingNewZone) {
                    setHoveredZoneAddBar(null);
                    return;
                  }
                  const rect = e.currentTarget.getBoundingClientRect();
                  const w = rect.width > 0 ? rect.width : viewportWidthPx;
                  if (w <= 0) return;
                  const relX = e.clientX - rect.left;
                  const frac = Math.max(0, Math.min(1, relX / w));
                  const atSec = frac * viewportDurationSec;
                  const zones =
                    zoneDragPreviewZones ?? currentTimeline.auto_zones ?? [];
                  // Suppress hover-add when cursor is within 10px of any existing zone edge handle
                  for (const z of zones) {
                    const sx = (z.start_sec / viewportDurationSec) * w;
                    const ex = (z.end_sec / viewportDurationSec) * w;
                    if (Math.abs(relX - sx) <= 10 || Math.abs(relX - ex) <= 10) {
                      setHoveredZoneAddBar(null);
                      return;
                    }
                  }
                  const bar = computeFourBeatBarAtTime(
                    currentTimeline,
                    showState.bpm || 120,
                    atSec,
                    viewportDurationSec,
                  );
                  if (!bar) {
                    setHoveredZoneAddBar(null);
                    return;
                  }
                  const punch = canPunchFourBeatZone(
                    zones,
                    bar.startSec,
                    bar.endSec,
                    atSec,
                  );
                  if (!punch) {
                    setHoveredZoneAddBar(null);
                    return;
                  }
                  setHoveredZoneAddBar({
                    startSec: punch.startSec,
                    endSec: punch.endSec,
                    parentZoneId: punch.parentZone?.id ?? null,
                  });
                }}
                onPointerLeave={() => setHoveredZoneAddBar(null)}
                className="relative h-5 shrink-0 border-b border-steel/60 bg-pitch/80 select-none pointer-events-auto"
              >
                {(zoneDragPreviewZones ?? currentTimeline.auto_zones ?? []).map((z) => {
                  const leftPct = (z.start_sec / viewportDurationSec) * 100;
                  const widthPct = Math.max(
                    0.2,
                    ((z.end_sec - z.start_sec) / viewportDurationSec) * 100,
                  );
                  const color = SECTION_COLORS[z.section];
                  return (
                    <div
                      key={z.id}
                      data-testid={`timeline-zone-band-${z.id}`}
                      style={{
                        left: `${leftPct}%`,
                        width: `${widthPct}%`,
                        backgroundColor: `${color}38`,
                        borderColor: color,
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (draggingZoneEdge) return;
                        const stripRect =
                          e.currentTarget.parentElement?.getBoundingClientRect();
                        setZoneQuickPicker({
                          zoneId: z.id,
                          x: e.clientX,
                          y: (stripRect?.bottom ?? e.clientY) + 4,
                        });
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        const viewportEl = lanesViewportRef.current;
                        let atSec = (z.start_sec + z.end_sec) * 0.5;
                        if (viewportEl) {
                          const rect = viewportEl.getBoundingClientRect();
                          if (rect.width > 0) {
                            atSec =
                              Math.max(
                                0,
                                Math.min(1, (e.clientX - rect.left) / rect.width),
                              ) * viewportDurationSec;
                          }
                        }
                        setZoneContextMenu({
                          zoneId: z.id,
                          atSec,
                          x: e.clientX,
                          y: e.clientY,
                        });
                      }}
                      className="pointer-events-auto absolute top-0 bottom-0 border-l-2 px-1 flex items-center overflow-hidden cursor-pointer"
                    >
                      <span className="font-mono text-[8px] font-semibold text-frost truncate pointer-events-none">
                        {SECTION_LABELS[z.section]}
                      </span>
                    </div>
                  );
                })}
                {/* Unclipped 12px-wide zone edge/seam resize handles rendered above bands */}
                {(zoneDragPreviewZones ?? currentTimeline.auto_zones ?? []).map(
                  (z, idx, arr) => {
                    const startPct = (z.start_sec / viewportDurationSec) * 100;
                    const endPct = (z.end_sec / viewportDurationSec) * 100;
                    const hasFreeLeftEdge =
                      idx === 0 ||
                      Math.abs(z.start_sec - arr[idx - 1].end_sec) > 1e-3;
                    const isStartActive =
                      draggingZoneEdge?.zoneId === z.id &&
                      draggingZoneEdge.edge === "start";
                    const isEndActive =
                      draggingZoneEdge?.zoneId === z.id &&
                      draggingZoneEdge.edge === "end";
                    return (
                      <div key={`handles-${z.id}`} className="contents">
                        {hasFreeLeftEdge && (
                          <div
                            data-testid={`timeline-zone-handle-start-${z.id}`}
                            style={{ left: `${startPct}%` }}
                            onPointerDown={(e) => {
                              if (e.button != null && e.button !== 0) return;
                              e.preventDefault();
                              e.stopPropagation();
                              setHoveredZoneAddBar(null);
                              setZoneQuickPicker(null);
                              zoneDragInitialZonesRef.current =
                                currentTimeline.auto_zones ?? [];
                              zoneDragPreviewZonesRef.current =
                                currentTimeline.auto_zones ?? [];
                              setDraggingZoneEdge({
                                zoneId: z.id,
                                edge: "start",
                              });
                            }}
                            onClick={(e) => e.stopPropagation()}
                            title="Drag to resize zone start (beat snapped)"
                            className="group pointer-events-auto absolute top-0 bottom-0 w-3 -translate-x-1/2 cursor-ew-resize z-30 flex items-stretch justify-center"
                          >
                            <span
                              className={`w-[2px] h-full transition-colors ${
                                isStartActive
                                  ? "bg-frost shadow-[0_0_6px_rgba(242,246,251,0.9)]"
                                  : "bg-transparent group-hover:bg-frost/85"
                              }`}
                            />
                          </div>
                        )}
                        <div
                          data-testid={`timeline-zone-handle-${z.id}`}
                          style={{ left: `${endPct}%` }}
                          onPointerDown={(e) => {
                            if (e.button != null && e.button !== 0) return;
                            e.preventDefault();
                            e.stopPropagation();
                            setHoveredZoneAddBar(null);
                            setZoneQuickPicker(null);
                            zoneDragInitialZonesRef.current =
                              currentTimeline.auto_zones ?? [];
                            zoneDragPreviewZonesRef.current =
                              currentTimeline.auto_zones ?? [];
                            setDraggingZoneEdge({ zoneId: z.id, edge: "end" });
                          }}
                          onClick={(e) => e.stopPropagation()}
                          title="Drag to move zone boundary (beat snapped)"
                          className="group pointer-events-auto absolute top-0 bottom-0 w-3 -translate-x-1/2 cursor-ew-resize z-30 flex items-stretch justify-center"
                        >
                          <span
                            className={`w-[2px] h-full transition-colors ${
                              isEndActive
                                ? "bg-frost shadow-[0_0_6px_rgba(242,246,251,0.9)]"
                                : "bg-transparent group-hover:bg-frost/85"
                            }`}
                          />
                        </div>
                      </div>
                    );
                  },
                )}
                {pendingNewZone && (
                  <div
                    data-testid="timeline-zone-pending-highlight"
                    style={{
                      left: `${(pendingNewZone.startSec / viewportDurationSec) * 100}%`,
                      width: `${((pendingNewZone.endSec - pendingNewZone.startSec) / viewportDurationSec) * 100}%`,
                    }}
                    className="pointer-events-none absolute top-0 bottom-0 bg-frost/30 border-2 border-frost rounded-[2px] z-[25] shadow-[0_0_8px_rgba(242,246,251,0.55)]"
                  />
                )}
                {!pendingNewZone && hoveredZoneAddBar && (() => {
                  const leftPct =
                    (hoveredZoneAddBar.startSec / viewportDurationSec) * 100;
                  const widthPct =
                    ((hoveredZoneAddBar.endSec - hoveredZoneAddBar.startSec) /
                      viewportDurationSec) *
                    100;
                  const barWidthPx =
                    ((hoveredZoneAddBar.endSec - hoveredZoneAddBar.startSec) /
                      viewportDurationSec) *
                    viewportWidthPx;
                  const isNarrow = barWidthPx < 18;
                  const openNewZonePicker = (
                    e: React.MouseEvent<HTMLButtonElement>,
                  ) => {
                    e.stopPropagation();
                    const zones = currentTimeline.auto_zones ?? [];
                    const parent = hoveredZoneAddBar.parentZoneId
                      ? zones.find(
                          (z) => z.id === hoveredZoneAddBar.parentZoneId,
                        ) ?? null
                      : null;
                    const analysis =
                      trackEnergyByTimeline[currentTimeline.id];
                    let detectedTier: EnergyTier =
                      parent?.detected_tier ?? "medium";
                    if (analysis && analysis.energy.length > 0) {
                      let audioStart = 0;
                      for (const tr of currentTimeline.tracks) {
                        if ((tr.track_type ?? "untyped") === "music") {
                          const c = tr.clips.find((cl) =>
                            Boolean(cl.audio_file),
                          );
                          if (c) {
                            audioStart = c.start_sec;
                            break;
                          }
                        }
                      }
                      const hop = Math.max(1e-4, analysis.frame_hop_sec);
                      const f0 = Math.min(
                        analysis.energy.length,
                        Math.floor(
                          Math.max(
                            0,
                            hoveredZoneAddBar.startSec - audioStart,
                          ) / hop,
                        ),
                      );
                      const f1 = Math.min(
                        analysis.energy.length,
                        Math.ceil(
                          Math.max(
                            0,
                            hoveredZoneAddBar.endSec - audioStart,
                          ) / hop,
                        ),
                      );
                      if (f1 > f0) {
                        let sum = 0;
                        let maxDb = -120;
                        for (let f = f0; f < f1; f++) {
                          sum += analysis.energy[f];
                          if ((analysis.rms_dbfs[f] ?? -120) > maxDb) {
                            maxDb = analysis.rms_dbfs[f];
                          }
                        }
                        const profs = showState.energy_profiles ?? [];
                        const prof =
                          profs.find(
                            (p) =>
                              p.id ===
                              currentTimeline.auto_settings?.profile_id,
                          ) ??
                          profs[0] ??
                          createDefaultEnergyProfile(
                            "ep_default",
                            "Default",
                          );
                        detectedTier = classifyEnergyTier(
                          sum / (f1 - f0),
                          maxDb,
                          prof,
                        );
                      }
                    }
                    const vocab =
                      currentTimeline.auto_settings?.vocabulary ??
                      "electronic";
                    const defaultSection: SectionKind = parent
                      ? parent.section
                      : hoveredZoneAddBar.startSec < 1e-3 &&
                          zones.length === 0
                        ? "intro"
                        : detectedTier === "high"
                          ? vocab === "song"
                            ? "chorus"
                            : "drop"
                          : detectedTier === "silence"
                            ? "breakdown"
                            : vocab === "song"
                              ? "verse"
                              : "build";
                    const stripEl = e.currentTarget.closest(
                      '[data-testid="timeline-auto-zones-strip"]',
                    );
                    const stripRect = stripEl?.getBoundingClientRect();
                    setZoneQuickPicker(null);
                    setHoveredZoneAddBar(null);
                    setPendingNewZone({
                      startSec: hoveredZoneAddBar.startSec,
                      endSec: hoveredZoneAddBar.endSec,
                      parentZoneId: hoveredZoneAddBar.parentZoneId,
                      detectedTier,
                      defaultSection,
                      x: e.clientX,
                      y: (stripRect?.bottom ?? e.clientY) + 4,
                    });
                  };

                  return (
                    <button
                      type="button"
                      data-testid="timeline-zone-hover-add"
                      aria-label="Add 4-beat energy zone"
                      title={
                        hoveredZoneAddBar.parentZoneId
                          ? "Click to create a 4-beat segment here; right-click to edit existing group"
                          : "Click to create a 4-beat energy segment"
                      }
                      style={{
                        left: `${leftPct}%`,
                        width: `${widthPct}%`,
                      }}
                      onClick={openNewZonePicker}
                      onContextMenu={(e) => {
                        if (!hoveredZoneAddBar.parentZoneId) return;
                        e.preventDefault();
                        e.stopPropagation();
                        setZoneContextMenu({
                          zoneId: hoveredZoneAddBar.parentZoneId,
                          atSec:
                            (hoveredZoneAddBar.startSec +
                              hoveredZoneAddBar.endSec) *
                            0.5,
                          x: e.clientX,
                          y: e.clientY,
                        });
                      }}
                      className="absolute top-0 bottom-0 bg-frost/25 border border-frost/90 rounded-[2px] cursor-pointer z-[15] flex items-center justify-center p-0"
                    >
                      {isNarrow ? (
                        <span
                          data-testid="timeline-zone-hover-add-pill"
                          className="absolute left-1/2 -translate-x-1/2 -top-0.5 w-5 h-5 rounded bg-frost text-void shadow-md flex items-center justify-center"
                        >
                          <Plus className="w-3 h-3 stroke-[2.5]" />
                        </span>
                      ) : (
                        <Plus className="w-3 h-3 text-frost drop-shadow" />
                      )}
                    </button>
                  );
                })()}
              </div>
    </>
  );
}
