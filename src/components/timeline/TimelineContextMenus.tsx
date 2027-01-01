import {
Trash2
} from "lucide-react";
import {
ALL_SECTION_KINDS,
buildBeatGrid,
deleteZone,
insertOrPunchZone,
mergeWithNextZone,
SECTION_COLORS,
SECTION_LABELS,
splitZone
} from "../../lib/autoTimelineLogic";
import {
type EnergyTier
} from "../../lib/liveControlLogic";
import {
getEffectiveTransitionSec,
isAbuttingClipPair
} from "../../lib/timelineLogic";
import { ConfirmModal } from "../ConfirmModal";

import type { TimelineEditorApi } from "./useTimelineEditor";


export function TimelineContextMenus({ editor }: { editor: TimelineEditorApi }) {
  const {
    showState,
    timeUnit,
    updateAutoZones,
    zoneContextMenu,
    setZoneContextMenu,
    zoneQuickPicker,
    setZoneQuickPicker,
    pendingNewZone,
    setPendingNewZone,
    setAutomationDrawerOpen,
    setAutomationTarget,
    trackContextMenu,
    setTrackContextMenu,
    clipContextMenu,
    setClipContextMenu,
    transitionContextMenu,
    setTransitionContextMenu,
    currentTimeline,
    handleSetTrackHeight,
    handleResetAllTrackHeights,
    effectiveBpm,
    setClipTransitionIn,
    pendingDeleteTrack,
    setPendingDeleteTrack,
    handleDeleteTrack,
    switchTrackType,
    handleSplitClipAtPlayhead,
    handleDuplicateSelectedClip,
    handleDeleteSelectedClip,
  } = editor;
  if (!currentTimeline) return null;

  return (
    <>
      {clipContextMenu && (
        <div
          data-testid={`clip-context-menu-${clipContextMenu.trackId}-${clipContextMenu.clipIndex}`}
          onClick={(e) => e.stopPropagation()}
          style={{
            left: Math.max(
              8,
              Math.min(
                clipContextMenu.x,
                (typeof window !== "undefined" ? window.innerWidth : 1280) - 200,
              ),
            ),
            top: Math.max(
              8,
              Math.min(
                clipContextMenu.y,
                (typeof window !== "undefined" ? window.innerHeight : 720) - 210,
              ),
            ),
          }}
          className="fixed z-50 bg-slate-dark border border-steel rounded shadow-2xl py-1 min-w-[180px] font-mono text-xs"
        >
          {!clipContextMenu.isMusic && (
            <>
              <button
                type="button"
                data-testid="clip-ctx-speed-curve"
                onClick={() => {
                  setAutomationTarget("speed");
                  setAutomationDrawerOpen(true);
                  setClipContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left text-amber-300 hover:bg-ink"
              >
                Edit Speed Curve
              </button>
              <button
                type="button"
                data-testid="clip-ctx-dimmer-curve"
                onClick={() => {
                  setAutomationTarget("dimmer");
                  setAutomationDrawerOpen(true);
                  setClipContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left text-sky-300 hover:bg-ink border-b border-steel/50"
              >
                Edit Dimmer Curve
              </button>
            </>
          )}
          <button
            type="button"
            data-testid="clip-ctx-duplicate"
            onClick={() => {
              void handleDuplicateSelectedClip();
              setClipContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left text-mist hover:bg-ink"
          >
            Duplicate Clip
          </button>
          <button
            type="button"
            data-testid="clip-ctx-split"
            onClick={() => {
              void handleSplitClipAtPlayhead();
              setClipContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left text-mist hover:bg-ink"
          >
            Split at Playhead
          </button>
          {!clipContextMenu.isMusic &&
            (() => {
              const trk = currentTimeline.tracks.find(
                (t) => t.id === clipContextMenu.trackId,
              );
              const idx = clipContextMenu.clipIndex;
              if (
                !trk ||
                idx <= 0 ||
                !isAbuttingClipPair(trk.clips[idx - 1], trk.clips[idx])
              ) {
                return null;
              }
              const curT = getEffectiveTransitionSec(
                trk.clips[idx - 1],
                trk.clips[idx],
              );
              const defaultSec =
                timeUnit === "beats" ? 60 / Math.max(20, effectiveBpm) : 0.5;
              return (
                <button
                  type="button"
                  data-testid="clip-ctx-toggle-crossfade"
                  onClick={() => {
                    setClipTransitionIn(
                      clipContextMenu.trackId,
                      idx,
                      curT > 1e-4 ? 0 : defaultSec,
                    );
                    setClipContextMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left text-amber-300 hover:bg-ink"
                >
                  {curT > 1e-4 ? "Remove Crossfade" : "Add Crossfade"}
                </button>
              );
            })()}
          <button
            type="button"
            data-testid="clip-ctx-delete"
            onClick={() => {
              void handleDeleteSelectedClip();
              setClipContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left text-rose-400 hover:bg-ink border-t border-steel/50"
          >
            Delete Clip
          </button>
        </div>
      )}

      {transitionContextMenu && currentTimeline && (
        <div
          data-testid={`transition-context-menu-${transitionContextMenu.trackId}-${transitionContextMenu.clipIndex}`}
          onClick={(e) => e.stopPropagation()}
          style={{
            left: Math.max(
              8,
              Math.min(
                transitionContextMenu.x,
                (typeof window !== "undefined" ? window.innerWidth : 1280) - 200,
              ),
            ),
            top: Math.max(
              8,
              Math.min(
                transitionContextMenu.y,
                (typeof window !== "undefined" ? window.innerHeight : 720) - 220,
              ),
            ),
          }}
          className="fixed z-50 bg-slate-dark border border-steel rounded shadow-2xl py-1 min-w-[175px] font-mono text-xs"
        >
          <div className="px-3 py-1 text-[10px] text-fog border-b border-steel/50">
            Crossfade Transition
          </div>
          {[
            { label: "1 Beat", sec: 60 / Math.max(20, effectiveBpm) },
            { label: "2 Beats", sec: (2 * 60) / Math.max(20, effectiveBpm) },
            { label: "0.5s", sec: 0.5 },
            { label: "1.0s", sec: 1.0 },
            { label: "2.0s", sec: 2.0 },
          ].map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => {
                setClipTransitionIn(
                  transitionContextMenu.trackId,
                  transitionContextMenu.clipIndex,
                  Math.min(transitionContextMenu.maxSec, preset.sec),
                );
                setTransitionContextMenu(null);
              }}
              className="w-full px-3 py-1 text-left text-mist hover:bg-ink"
            >
              Crossfade {preset.label}
            </button>
          ))}
          {transitionContextMenu.hasTransition && (
            <button
              type="button"
              data-testid="transition-ctx-remove"
              onClick={() => {
                setClipTransitionIn(
                  transitionContextMenu.trackId,
                  transitionContextMenu.clipIndex,
                  0,
                );
                setTransitionContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left text-rose-400 hover:bg-ink border-t border-steel/50"
            >
              Remove Transition
            </button>
          )}
        </div>
      )}

      {zoneContextMenu && currentTimeline && (
        <div
          data-testid={`zone-context-menu-${zoneContextMenu.zoneId}`}
          onClick={(e) => e.stopPropagation()}
          onMouseLeave={() => setZoneContextMenu(null)}
          style={{
            left: Math.max(
              8,
              Math.min(
                zoneContextMenu.x,
                (typeof window !== "undefined" ? window.innerWidth : 1280) - 220,
              ),
            ),
            top: Math.max(
              8,
              Math.min(
                zoneContextMenu.y,
                (typeof window !== "undefined" ? window.innerHeight : 720) - 260,
              ),
            ),
          }}
          className="fixed z-50 bg-slate-dark border border-steel rounded shadow-2xl py-1 min-w-[180px] font-mono text-[10px]"
        >
          <button
            type="button"
            onClick={() => {
              const grid = buildBeatGrid(currentTimeline, showState.bpm || 120);
              void updateAutoZones(
                currentTimeline.id,
                splitZone(
                  currentTimeline.auto_zones ?? [],
                  zoneContextMenu.zoneId,
                  zoneContextMenu.atSec,
                  grid,
                ),
              );
              setZoneContextMenu(null);
            }}
            className="w-full px-3 py-1 text-left text-mist hover:bg-ink"
          >
            Split here
          </button>
          <button
            type="button"
            onClick={() => {
              void updateAutoZones(
                currentTimeline.id,
                mergeWithNextZone(
                  currentTimeline.auto_zones ?? [],
                  zoneContextMenu.zoneId,
                ),
              );
              setZoneContextMenu(null);
            }}
            className="w-full px-3 py-1 text-left text-mist hover:bg-ink"
          >
            Merge with next
          </button>
          <button
            type="button"
            onClick={() => {
              void updateAutoZones(
                currentTimeline.id,
                deleteZone(
                  currentTimeline.auto_zones ?? [],
                  zoneContextMenu.zoneId,
                ),
              );
              setZoneContextMenu(null);
            }}
            className="w-full px-3 py-1 text-left text-signal hover:bg-ink border-b border-steel/60"
          >
            Delete
          </button>
          <div className="px-2 py-1 text-[9px] text-fog">Section</div>
          <div className="px-2 pb-1 flex flex-wrap gap-1 max-w-[240px]">
            {ALL_SECTION_KINDS.map((sec) => (
              <button
                key={sec}
                type="button"
                onClick={() => {
                  const next = (currentTimeline.auto_zones ?? []).map((z) =>
                    z.id === zoneContextMenu.zoneId
                      ? { ...z, section: sec, user_edited: true }
                      : z,
                  );
                  void updateAutoZones(currentTimeline.id, next);
                  setZoneContextMenu(null);
                }}
                className="px-1.5 py-0.5 rounded border border-steel bg-ink text-frost hover:bg-slate flex items-center gap-1"
              >
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: SECTION_COLORS[sec] }}
                />
                <span>{SECTION_LABELS[sec]}</span>
              </button>
            ))}
          </div>
          <div className="px-2 py-1 text-[9px] text-fog border-t border-steel/60">
            Tier
          </div>
          <div className="px-2 pb-1 flex flex-wrap gap-1">
            <button
              type="button"
              onClick={() => {
                const next = (currentTimeline.auto_zones ?? []).map((z) =>
                  z.id === zoneContextMenu.zoneId
                    ? { ...z, tier_override: null, user_edited: true }
                    : z,
                );
                void updateAutoZones(currentTimeline.id, next);
                setZoneContextMenu(null);
              }}
              className="px-1.5 py-0.5 rounded border border-steel bg-ink text-frost hover:bg-slate"
            >
              Auto
            </button>
            {(["silence", "low", "medium", "high"] as EnergyTier[]).map(
              (tier) => (
                <button
                  key={tier}
                  type="button"
                  onClick={() => {
                    const next = (currentTimeline.auto_zones ?? []).map((z) =>
                      z.id === zoneContextMenu.zoneId
                        ? { ...z, tier_override: tier, user_edited: true }
                        : z,
                    );
                    void updateAutoZones(currentTimeline.id, next);
                    setZoneContextMenu(null);
                  }}
                  className="px-1.5 py-0.5 rounded border border-steel bg-ink text-frost hover:bg-slate capitalize"
                >
                  {tier}
                </button>
              ),
            )}
          </div>
        </div>
      )}

      {pendingNewZone && currentTimeline && (
        <div
          data-testid="zone-quick-picker-popover"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          style={{
            left: Math.max(
              8,
              Math.min(
                pendingNewZone.x,
                (typeof window !== "undefined" ? window.innerWidth : 1280) -
                  270,
              ),
            ),
            top: Math.max(
              8,
              Math.min(
                pendingNewZone.y,
                (typeof window !== "undefined" ? window.innerHeight : 720) -
                  220,
              ),
            ),
          }}
          className="fixed z-50 bg-slate-dark border border-steel rounded shadow-2xl p-2 w-[260px] font-mono text-[10px] flex flex-col gap-1.5"
        >
          <div className="flex items-center justify-between gap-1">
            <span className="text-[9px] text-frost uppercase tracking-wider font-semibold">
              New 4-Beat Segment
            </span>
            <button
              type="button"
              aria-label="Cancel new energy segment"
              onClick={() => setPendingNewZone(null)}
              className="px-1 rounded text-fog hover:text-frost hover:bg-ink"
            >
              ×
            </button>
          </div>
          <div className="flex flex-wrap gap-1">
            {ALL_SECTION_KINDS.map((sec) => {
              const isSuggested = pendingNewZone.defaultSection === sec;
              return (
                <button
                  key={sec}
                  type="button"
                  data-testid={`zone-quick-picker-section-${sec}`}
                  onClick={() => {
                    const res = insertOrPunchZone({
                      zones: currentTimeline.auto_zones ?? [],
                      startSec: pendingNewZone.startSec,
                      endSec: pendingNewZone.endSec,
                      section: sec,
                      detectedTier: pendingNewZone.detectedTier,
                    });
                    if (res) {
                      void updateAutoZones(currentTimeline.id, res.zones);
                    }
                    setPendingNewZone(null);
                  }}
                  style={{
                    borderColor: isSuggested ? SECTION_COLORS[sec] : undefined,
                  }}
                  className="px-1.5 py-0.5 rounded border border-steel bg-ink text-mist hover:bg-slate hover:text-frost flex items-center gap-1 transition-colors"
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: SECTION_COLORS[sec] }}
                  />
                  <span>{SECTION_LABELS[sec]}</span>
                </button>
              );
            })}
          </div>
          <div className="pt-1 border-t border-steel/60 flex items-center gap-1 flex-wrap">
            <span className="text-[9px] text-fog mr-1">Tier:</span>
            <button
              type="button"
              data-testid="zone-quick-picker-tier-auto"
              onClick={() => {
                const res = insertOrPunchZone({
                  zones: currentTimeline.auto_zones ?? [],
                  startSec: pendingNewZone.startSec,
                  endSec: pendingNewZone.endSec,
                  section: pendingNewZone.defaultSection,
                  detectedTier: pendingNewZone.detectedTier,
                });
                if (res) {
                  void updateAutoZones(currentTimeline.id, res.zones);
                }
                setPendingNewZone(null);
              }}
              className="px-1.5 py-0.5 rounded border border-steel bg-ink text-mist hover:bg-slate hover:text-frost"
            >
              Auto ({pendingNewZone.detectedTier})
            </button>
            {(["silence", "low", "medium", "high"] as EnergyTier[]).map(
              (tier) => (
                <button
                  key={tier}
                  type="button"
                  data-testid={`zone-quick-picker-tier-${tier}`}
                  onClick={() => {
                    const res = insertOrPunchZone({
                      zones: currentTimeline.auto_zones ?? [],
                      startSec: pendingNewZone.startSec,
                      endSec: pendingNewZone.endSec,
                      section: pendingNewZone.defaultSection,
                      detectedTier: pendingNewZone.detectedTier,
                    });
                    if (res) {
                      const withTier = res.zones.map((z) =>
                        z.id === res.createdZoneId
                          ? { ...z, tier_override: tier }
                          : z,
                      );
                      void updateAutoZones(currentTimeline.id, withTier);
                    }
                    setPendingNewZone(null);
                  }}
                  className="px-1.5 py-0.5 rounded border border-steel bg-ink text-mist hover:bg-slate hover:text-frost capitalize"
                >
                  {tier}
                </button>
              ),
            )}
          </div>
        </div>
      )}

      {zoneQuickPicker &&
        currentTimeline &&
        (() => {
          const activeZone = (currentTimeline.auto_zones ?? []).find(
            (z) => z.id === zoneQuickPicker.zoneId,
          );
          if (!activeZone) return null;
          return (
            <div
              data-testid="zone-quick-picker-popover"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              style={{
                left: Math.max(
                  8,
                  Math.min(
                    zoneQuickPicker.x,
                    (typeof window !== "undefined" ? window.innerWidth : 1280) -
                      270,
                  ),
                ),
                top: Math.max(
                  8,
                  Math.min(
                    zoneQuickPicker.y,
                    (typeof window !== "undefined" ? window.innerHeight : 720) -
                      220,
                  ),
                ),
              }}
              className="fixed z-50 bg-slate-dark border border-steel rounded shadow-2xl p-2 w-[260px] font-mono text-[10px] flex flex-col gap-1.5"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[9px] text-fog uppercase tracking-wider">
                  Section
                </span>
                <button
                  type="button"
                  aria-label={`Delete zone ${activeZone.id}`}
                  title="Delete zone"
                  onClick={() => {
                    void updateAutoZones(
                      currentTimeline.id,
                      deleteZone(currentTimeline.auto_zones ?? [], activeZone.id),
                    );
                    setZoneQuickPicker(null);
                  }}
                  className="p-0.5 rounded text-signal hover:bg-ink"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
              <div className="flex flex-wrap gap-1">
                {ALL_SECTION_KINDS.map((sec) => {
                  const isActive = activeZone.section === sec;
                  return (
                    <button
                      key={sec}
                      type="button"
                      data-testid={`zone-quick-picker-section-${sec}`}
                      aria-pressed={isActive}
                      onClick={() => {
                        const next = (currentTimeline.auto_zones ?? []).map(
                          (z) =>
                            z.id === activeZone.id
                              ? { ...z, section: sec, user_edited: true }
                              : z,
                        );
                        void updateAutoZones(currentTimeline.id, next);
                        setZoneQuickPicker(null);
                      }}
                      style={{
                        borderColor: isActive
                          ? SECTION_COLORS[sec]
                          : undefined,
                        backgroundColor: isActive
                          ? `${SECTION_COLORS[sec]}33`
                          : undefined,
                      }}
                      className={`px-1.5 py-0.5 rounded border flex items-center gap-1 transition-colors ${
                        isActive
                          ? "text-frost font-semibold"
                          : "border-steel bg-ink text-mist hover:bg-slate"
                      }`}
                    >
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: SECTION_COLORS[sec] }}
                      />
                      <span>{SECTION_LABELS[sec]}</span>
                    </button>
                  );
                })}
              </div>
              <div className="pt-1 border-t border-steel/60 flex items-center gap-1 flex-wrap">
                <span className="text-[9px] text-fog mr-1">Tier:</span>
                <button
                  type="button"
                  onClick={() => {
                    const next = (currentTimeline.auto_zones ?? []).map((z) =>
                      z.id === activeZone.id
                        ? { ...z, tier_override: null, user_edited: true }
                        : z,
                    );
                    void updateAutoZones(currentTimeline.id, next);
                  }}
                  className={`px-1.5 py-0.5 rounded border ${
                    activeZone.tier_override == null
                      ? "border-ember bg-ember/20 text-frost"
                      : "border-steel bg-ink text-fog hover:text-mist"
                  }`}
                >
                  Auto
                </button>
                {(["silence", "low", "medium", "high"] as EnergyTier[]).map(
                  (tier) => (
                    <button
                      key={tier}
                      type="button"
                      onClick={() => {
                        const next = (currentTimeline.auto_zones ?? []).map(
                          (z) =>
                            z.id === activeZone.id
                              ? {
                                  ...z,
                                  tier_override: tier,
                                  user_edited: true,
                                }
                              : z,
                        );
                        void updateAutoZones(currentTimeline.id, next);
                      }}
                      className={`px-1.5 py-0.5 rounded border capitalize ${
                        activeZone.tier_override === tier
                          ? "border-ember bg-ember/20 text-frost"
                          : "border-steel bg-ink text-fog hover:text-mist"
                      }`}
                    >
                      {tier}
                    </button>
                  ),
                )}
              </div>
            </div>
          );
        })()}

      {trackContextMenu && (
        <div
          data-testid={`track-context-menu-${trackContextMenu.trackId}`}
          onClick={(e) => e.stopPropagation()}
          style={{
            left: Math.max(
              8,
              Math.min(
                trackContextMenu.x,
                (typeof window !== "undefined" ? window.innerWidth : 1280) - 200,
              ),
            ),
            top: Math.max(
              8,
              Math.min(
                trackContextMenu.y,
                (typeof window !== "undefined" ? window.innerHeight : 720) - 180,
              ),
            ),
          }}
          className="fixed z-50 bg-slate-dark border border-steel rounded shadow-2xl py-1 min-w-[180px] font-mono text-xs"
        >
          <button
            type="button"
            onClick={() => {
              void switchTrackType(trackContextMenu.trackId, "effect");
              setTrackContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left text-mist hover:bg-ink"
          >
            Set Type: Effect Track
          </button>
          <button
            type="button"
            onClick={() => {
              void switchTrackType(trackContextMenu.trackId, "color");
              setTrackContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left text-mist hover:bg-ink"
          >
            Set Type: Color Track
          </button>
          <button
            type="button"
            onClick={() => {
              void switchTrackType(trackContextMenu.trackId, "music");
              setTrackContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left text-mist hover:bg-ink"
          >
            Set Type: Music Track
          </button>
          <button
            type="button"
            onClick={() => {
              void switchTrackType(trackContextMenu.trackId, "untyped");
              setTrackContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left text-fog hover:bg-ink border-t border-steel/50"
          >
            Set Type: Untyped
          </button>
          {(() => {
            const targetTrack = currentTimeline?.tracks.find(
              (t) => t.id === trackContextMenu.trackId,
            );
            const hasAnyCustomHeight = Boolean(
              currentTimeline?.tracks.some((t) => t.height_px != null),
            );
            return (
              <>
                <button
                  type="button"
                  data-testid="track-ctx-reset-height"
                  disabled={!targetTrack || targetTrack.height_px == null}
                  onClick={() => {
                    void handleSetTrackHeight(trackContextMenu.trackId, null);
                    setTrackContextMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left text-mist hover:bg-ink disabled:opacity-40 disabled:cursor-not-allowed border-t border-steel/50"
                >
                  Reset Track Height
                </button>
                <button
                  type="button"
                  data-testid="track-ctx-reset-all-heights"
                  disabled={!hasAnyCustomHeight}
                  onClick={() => {
                    void handleResetAllTrackHeights();
                    setTrackContextMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left text-mist hover:bg-ink disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Reset All Track Heights
                </button>
              </>
            );
          })()}
        </div>
      )}

      <ConfirmModal
        open={pendingDeleteTrack !== null}
        title={`Delete Track "${pendingDeleteTrack?.name ?? ""}"?`}
        message={`This track contains ${pendingDeleteTrack?.clipCount ?? 0} clip(s) that will be removed. You can undo afterward with Ctrl+Z.`}
        confirmLabel="Delete Track"
        onCancel={() => setPendingDeleteTrack(null)}
        onConfirm={() => {
          const t = pendingDeleteTrack;
          setPendingDeleteTrack(null);
          if (t) void handleDeleteTrack(t.id, true);
        }}
      />
    </>
  );
}
