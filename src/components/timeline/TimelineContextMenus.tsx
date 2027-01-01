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
import {
  ContextMenu,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  Popover,
} from "../ui";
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
        <ContextMenu
          x={clipContextMenu.x}
          y={clipContextMenu.y}
          onClose={() => setClipContextMenu(null)}
          testId={`clip-context-menu-${clipContextMenu.trackId}-${clipContextMenu.clipIndex}`}
          minWidthClassName="min-w-[180px]"
        >
          {!clipContextMenu.isMusic && (
            <>
              <ContextMenuItem
                testId="clip-ctx-speed-curve"
                onClick={() => {
                  setAutomationTarget("speed");
                  setAutomationDrawerOpen(true);
                  setClipContextMenu(null);
                }}
              >
                <span className="text-ember">Edit Speed Curve</span>
              </ContextMenuItem>
              <ContextMenuItem
                testId="clip-ctx-dimmer-curve"
                onClick={() => {
                  setAutomationTarget("dimmer");
                  setAutomationDrawerOpen(true);
                  setClipContextMenu(null);
                }}
              >
                <span className="text-cobalt">Edit Dimmer Curve</span>
              </ContextMenuItem>
              <ContextMenuSeparator />
            </>
          )}
          <ContextMenuItem
            testId="clip-ctx-duplicate"
            onClick={() => {
              void handleDuplicateSelectedClip();
              setClipContextMenu(null);
            }}
          >
            Duplicate Clip
          </ContextMenuItem>
          <ContextMenuItem
            testId="clip-ctx-split"
            onClick={() => {
              void handleSplitClipAtPlayhead();
              setClipContextMenu(null);
            }}
          >
            Split at Playhead
          </ContextMenuItem>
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
                <ContextMenuItem
                  testId="clip-ctx-toggle-crossfade"
                  onClick={() => {
                    setClipTransitionIn(
                      clipContextMenu.trackId,
                      idx,
                      curT > 1e-4 ? 0 : defaultSec,
                    );
                    setClipContextMenu(null);
                  }}
                >
                  <span className="text-ember">
                    {curT > 1e-4 ? "Remove Crossfade" : "Add Crossfade"}
                  </span>
                </ContextMenuItem>
              );
            })()}
          <ContextMenuSeparator />
          <ContextMenuItem
            testId="clip-ctx-delete"
            danger
            icon={<Trash2 className="w-3.5 h-3.5" />}
            onClick={() => {
              void handleDeleteSelectedClip();
              setClipContextMenu(null);
            }}
          >
            Delete Clip
          </ContextMenuItem>
        </ContextMenu>
      )}

      {transitionContextMenu && currentTimeline && (
        <ContextMenu
          x={transitionContextMenu.x}
          y={transitionContextMenu.y}
          onClose={() => setTransitionContextMenu(null)}
          testId={`transition-context-menu-${transitionContextMenu.trackId}-${transitionContextMenu.clipIndex}`}
          minWidthClassName="min-w-[175px]"
        >
          <ContextMenuLabel>Crossfade Transition</ContextMenuLabel>
          {[
            { label: "1 Beat", sec: 60 / Math.max(20, effectiveBpm) },
            { label: "2 Beats", sec: (2 * 60) / Math.max(20, effectiveBpm) },
            { label: "0.5s", sec: 0.5 },
            { label: "1.0s", sec: 1.0 },
            { label: "2.0s", sec: 2.0 },
          ].map((preset) => (
            <ContextMenuItem
              key={preset.label}
              onClick={() => {
                setClipTransitionIn(
                  transitionContextMenu.trackId,
                  transitionContextMenu.clipIndex,
                  Math.min(transitionContextMenu.maxSec, preset.sec),
                );
                setTransitionContextMenu(null);
              }}
            >
              Crossfade {preset.label}
            </ContextMenuItem>
          ))}
          {transitionContextMenu.hasTransition && (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem
                testId="transition-ctx-remove"
                danger
                onClick={() => {
                  setClipTransitionIn(
                    transitionContextMenu.trackId,
                    transitionContextMenu.clipIndex,
                    0,
                  );
                  setTransitionContextMenu(null);
                }}
              >
                Remove Transition
              </ContextMenuItem>
            </>
          )}
        </ContextMenu>
      )}

      {zoneContextMenu && currentTimeline && (
        <ContextMenu
          x={zoneContextMenu.x}
          y={zoneContextMenu.y}
          onClose={() => setZoneContextMenu(null)}
          testId={`zone-context-menu-${zoneContextMenu.zoneId}`}
          minWidthClassName="min-w-[200px]"
        >
          <ContextMenuItem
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
          >
            Split here
          </ContextMenuItem>
          <ContextMenuItem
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
          >
            Merge with next
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuLabel>Section</ContextMenuLabel>
          <div className="px-2 pb-1 flex flex-wrap gap-1 max-w-[240px] text-[10px]">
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
                className="h-6 px-1.5 rounded border border-steel bg-ink text-frost hover:bg-slate inline-flex items-center gap-1"
              >
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: SECTION_COLORS[sec] }}
                />
                <span>{SECTION_LABELS[sec]}</span>
              </button>
            ))}
          </div>
          <ContextMenuSeparator />
          <ContextMenuLabel>Tier</ContextMenuLabel>
          <div className="px-2 pb-1 flex flex-wrap gap-1 text-[10px]">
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
              className="h-6 px-1.5 rounded border border-steel bg-ink text-frost hover:bg-slate inline-flex items-center justify-center"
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
                  className="h-6 px-1.5 rounded border border-steel bg-ink text-frost hover:bg-slate capitalize inline-flex items-center justify-center"
                >
                  {tier}
                </button>
              ),
            )}
          </div>
          <ContextMenuSeparator />
          <ContextMenuItem
            danger
            icon={<Trash2 className="w-3.5 h-3.5" />}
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
          >
            Delete
          </ContextMenuItem>
        </ContextMenu>
      )}

      {pendingNewZone && currentTimeline && (
        <Popover
          open
          x={pendingNewZone.x}
          y={pendingNewZone.y}
          onClose={() => setPendingNewZone(null)}
          testId="zone-quick-picker-popover"
          className="w-[260px] font-mono text-[10px] flex flex-col gap-1.5"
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
        </Popover>
      )}

      {zoneQuickPicker &&
        currentTimeline &&
        (() => {
          const activeZone = (currentTimeline.auto_zones ?? []).find(
            (z) => z.id === zoneQuickPicker.zoneId,
          );
          if (!activeZone) return null;
          return (
            <Popover
              open
              x={zoneQuickPicker.x}
              y={zoneQuickPicker.y}
              onClose={() => setZoneQuickPicker(null)}
              testId="zone-quick-picker-popover"
              className="w-[260px] font-mono text-[10px] flex flex-col gap-1.5"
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
            </Popover>
          );
        })()}

      {trackContextMenu && (
        <ContextMenu
          x={trackContextMenu.x}
          y={trackContextMenu.y}
          onClose={() => setTrackContextMenu(null)}
          testId={`track-context-menu-${trackContextMenu.trackId}`}
          minWidthClassName="min-w-[180px]"
        >
          <ContextMenuItem
            onClick={() => {
              void switchTrackType(trackContextMenu.trackId, "effect");
              setTrackContextMenu(null);
            }}
          >
            Set Type: Effect Track
          </ContextMenuItem>
          <ContextMenuItem
            onClick={() => {
              void switchTrackType(trackContextMenu.trackId, "color");
              setTrackContextMenu(null);
            }}
          >
            Set Type: Color Track
          </ContextMenuItem>
          <ContextMenuItem
            onClick={() => {
              void switchTrackType(trackContextMenu.trackId, "music");
              setTrackContextMenu(null);
            }}
          >
            Set Type: Music Track
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            onClick={() => {
              void switchTrackType(trackContextMenu.trackId, "untyped");
              setTrackContextMenu(null);
            }}
          >
            Set Type: Untyped
          </ContextMenuItem>
          {(() => {
            const targetTrack = currentTimeline?.tracks.find(
              (t) => t.id === trackContextMenu.trackId,
            );
            const hasAnyCustomHeight = Boolean(
              currentTimeline?.tracks.some((t) => t.height_px != null),
            );
            return (
              <>
                <ContextMenuSeparator />
                <ContextMenuItem
                  testId="track-ctx-reset-height"
                  disabled={!targetTrack || targetTrack.height_px == null}
                  onClick={() => {
                    void handleSetTrackHeight(trackContextMenu.trackId, null);
                    setTrackContextMenu(null);
                  }}
                >
                  Reset Track Height
                </ContextMenuItem>
                <ContextMenuItem
                  testId="track-ctx-reset-all-heights"
                  disabled={!hasAnyCustomHeight}
                  onClick={() => {
                    void handleResetAllTrackHeights();
                    setTrackContextMenu(null);
                  }}
                >
                  Reset All Track Heights
                </ContextMenuItem>
                {targetTrack && (
                  <>
                    <ContextMenuSeparator />
                    <ContextMenuItem
                      testId="track-ctx-delete"
                      ariaLabel={`Delete Track ${targetTrack.name}`}
                      danger
                      icon={<Trash2 className="w-3.5 h-3.5" />}
                      onClick={() => {
                        const id = targetTrack.id;
                        setTrackContextMenu(null);
                        void handleDeleteTrack(id);
                      }}
                    >
                      Delete Track
                    </ContextMenuItem>
                  </>
                )}
              </>
            );
          })()}
        </ContextMenu>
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
