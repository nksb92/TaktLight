import {
Sparkles
} from "lucide-react";
import {
type AutoFillCadence
} from "../../lib/timelineLogic";

import type { TimelineEditorApi } from "./useTimelineEditor";


export function TimelineKicksPopover({ editor }: { editor: TimelineEditorApi }) {
  const {
    kicksPopoverOpen,
    setKicksPopoverOpen,
    setToolsPopoverOpen,
    kicksPopoverPos,
    setKicksPopoverPos,
    kicksBtnRef,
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
    setKicksCadenceOffset,
    kicksCountMode,
    setKicksCountMode,
    kicksCustomCount,
    setKicksCustomCount,
    kicksPopoverRef,
    displayPlayheadSec,
    musicInputRef,
    resolvedSelectedClip,
    dropAudioFileToTrack,
    autoFillSceneOptions,
    resolvedKicksBlockId,
    kicksPreviewTimes,
    resolvedKicksMaxCount,
    resolvedKicksOffset,
    kicksFillTimes,
    handleAutoPlaceOnKicks,
  } = editor;

  return (
    <>
            {/* Kicks / Auto-Fill Popover */}
            <div ref={kicksPopoverRef} className="relative">
              <button
                ref={kicksBtnRef}
                type="button"
                data-testid="timeline-auto-place-kicks-btn"
                aria-expanded={kicksPopoverOpen}
                onClick={() => {
                  if (!kicksPopoverOpen) {
                    if (resolvedSelectedClip?.clip.ref_block) {
                      setKicksSelectedBlockId(resolvedSelectedClip.clip.ref_block);
                    }
                    const rect = kicksBtnRef.current?.getBoundingClientRect();
                    if (rect) {
                      const vw =
                        typeof window !== "undefined" ? window.innerWidth : 1280;
                      setKicksPopoverPos({
                        left: Math.max(8, Math.min(rect.left, vw - 296)),
                        top: Math.max(8, rect.bottom + 4),
                      });
                    }
                    setToolsPopoverOpen(false);
                  }
                  setKicksPopoverOpen((v) => !v);
                }}
                title="Auto-place a chosen Scene/FX on detected Kicks, Snares, or Beats"
                className={`h-7 inline-flex items-center justify-center gap-1 px-2 rounded border font-mono text-[10px] transition-colors ${
                  kicksPopoverOpen
                    ? "bg-plum/35 border-plum text-frost font-semibold"
                    : "bg-plum/20 border-plum text-frost hover:bg-plum/30"
                }`}
              >
                <Sparkles className="w-3 h-3 text-plum" />
                <span>Kicks ▾</span>
              </button>

              {kicksPopoverOpen && (
                <div
                  data-testid="timeline-kicks-popover"
                  style={
                    kicksPopoverPos
                      ? {
                          left: kicksPopoverPos.left,
                          top: kicksPopoverPos.top,
                        }
                      : undefined
                  }
                  className="fixed z-50 w-72 max-h-[80vh] overflow-y-auto rounded-md border border-steel bg-slate-dark p-2.5 shadow-2xl font-mono text-[10px] flex flex-col gap-2"
                >
                  <div className="flex items-center justify-between text-frost font-semibold border-b border-steel/60 pb-1">
                    <span>Auto-Fill Hits</span>
                    <span className="text-[9px] text-fog">
                      {kicksFillTimes.length} / {kicksPreviewTimes.length} hits
                    </span>
                  </div>

                  <label className="flex flex-col gap-0.5">
                    <span className="text-fog">Scene / FX Clip</span>
                    <select
                      aria-label="Auto-Fill Scene"
                      value={resolvedKicksBlockId}
                      onChange={(e) => setKicksSelectedBlockId(e.target.value)}
                      className="bg-ink border border-steel rounded px-1.5 py-1 text-xs text-frost"
                    >
                      {autoFillSceneOptions.length === 0 ? (
                        <option value="">No FX scenes available</option>
                      ) : (
                        autoFillSceneOptions.map((opt) => (
                          <option key={opt.blockId} value={opt.blockId}>
                            {opt.label}
                          </option>
                        ))
                      )}
                    </select>
                  </label>

                  <div className="grid grid-cols-2 gap-1.5">
                    <label className="flex flex-col gap-0.5">
                      <span className="text-fog">Trigger On</span>
                      <select
                        aria-label="Auto-Fill Trigger"
                        value={kicksTriggerBand}
                        onChange={(e) =>
                          setKicksTriggerBand(
                            e.target.value as "kick" | "snare" | "beat",
                          )
                        }
                        className="bg-ink border border-steel rounded px-1.5 py-1 text-xs text-frost"
                      >
                        <option value="kick">Kicks</option>
                        <option value="snare">Snares</option>
                        <option value="beat">Beats</option>
                      </select>
                    </label>

                    <label className="flex flex-col gap-0.5">
                      <span className="text-fog">Track Mode</span>
                      <select
                        aria-label="Auto-Fill Track Mode"
                        value={kicksTrackMode}
                        onChange={(e) =>
                          setKicksTrackMode(
                            e.target.value as "update" | "new",
                          )
                        }
                        className="bg-ink border border-steel rounded px-1.5 py-1 text-xs text-frost"
                      >
                        <option value="update">Update Track</option>
                        <option value="new">New Track</option>
                      </select>
                    </label>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    <label className="flex flex-col gap-0.5">
                      <span className="text-fog">Cadence</span>
                      <select
                        aria-label="Auto-Fill Cadence"
                        data-testid="timeline-kicks-cadence-select"
                        value={String(kicksCadence)}
                        onChange={(e) =>
                          setKicksCadence(
                            (Number(e.target.value) as AutoFillCadence) || 1,
                          )
                        }
                        className="bg-ink border border-steel rounded px-1.5 py-1 text-xs text-frost"
                      >
                        <option value="1">Every Hit</option>
                        <option value="2">Every 2nd (1 of 2)</option>
                        <option value="4">Every 4th (1 of 4)</option>
                      </select>
                    </label>

                    <label className="flex flex-col gap-0.5">
                      <span className="text-fog">Fill Count</span>
                      <select
                        aria-label="Auto-Fill Count"
                        data-testid="timeline-kicks-count-select"
                        value={kicksCountMode}
                        onChange={(e) =>
                          setKicksCountMode(
                            e.target.value as
                              | "all"
                              | "4"
                              | "8"
                              | "16"
                              | "32"
                              | "custom",
                          )
                        }
                        className="bg-ink border border-steel rounded px-1.5 py-1 text-xs text-frost"
                      >
                        <option value="all">All</option>
                        <option value="4">4 hits</option>
                        <option value="8">8 hits</option>
                        <option value="16">16 hits</option>
                        <option value="32">32 hits</option>
                        <option value="custom">Custom…</option>
                      </select>
                    </label>
                  </div>

                  {kicksCadence > 1 && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-mist">Hit Position</span>
                      <select
                        aria-label="Auto-Fill Hit Offset"
                        data-testid="timeline-kicks-offset-select"
                        value={String(resolvedKicksOffset)}
                        onChange={(e) =>
                          setKicksCadenceOffset(
                            Math.max(0, Math.floor(Number(e.target.value) || 0)),
                          )
                        }
                        className="w-28 bg-ink border border-steel rounded px-1.5 py-0.5 text-xs text-frost"
                      >
                        {Array.from({ length: kicksCadence }, (_, idx) => {
                          const ord =
                            idx === 0
                              ? "1st"
                              : idx === 1
                                ? "2nd"
                                : idx === 2
                                  ? "3rd"
                                  : "4th";
                          return (
                            <option key={idx} value={String(idx)}>
                              {ord} of {kicksCadence}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                  )}

                  {kicksCountMode === "custom" && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-mist">Custom Count</span>
                      <input
                        aria-label="Auto-Fill Custom Count"
                        data-testid="timeline-kicks-custom-count-input"
                        type="number"
                        min={1}
                        max={512}
                        step={1}
                        value={kicksCustomCount}
                        onChange={(e) =>
                          setKicksCustomCount(
                            Math.max(1, Math.floor(Number(e.target.value) || 1)),
                          )
                        }
                        className="w-20 bg-ink border border-steel rounded px-1.5 py-0.5 text-xs text-frost"
                      />
                    </div>
                  )}

                  {resolvedKicksMaxCount !== null && (
                    <div className="text-[9px] text-fog">
                      Counting from playhead ({displayPlayheadSec.toFixed(2)}s) forward
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-1 text-mist cursor-pointer">
                      <input
                        type="checkbox"
                        checked={kicksAutoDuration}
                        onChange={(e) =>
                          setKicksAutoDuration(e.target.checked)
                        }
                        className="accent-plum"
                      />
                      <span>Auto Dur</span>
                    </label>
                    <input
                      aria-label="Auto-Fill Duration"
                      type="number"
                      min={0.05}
                      max={4}
                      step={0.05}
                      disabled={kicksAutoDuration}
                      value={kicksCustomDurationSec}
                      onChange={(e) =>
                        setKicksCustomDurationSec(
                          Math.max(0.05, Number(e.target.value) || 0.2),
                        )
                      }
                      className="w-20 bg-ink border border-steel rounded px-1.5 py-0.5 text-xs text-frost disabled:opacity-40"
                    />
                  </div>

                  <button
                    type="button"
                    data-testid="timeline-kicks-confirm-btn"
                    disabled={
                      !resolvedKicksBlockId || kicksFillTimes.length === 0
                    }
                    onClick={() => void handleAutoPlaceOnKicks()}
                    className="w-full py-1.5 rounded bg-plum hover:bg-plum/90 text-frost font-semibold disabled:opacity-40 transition-colors"
                  >
                    Fill {kicksFillTimes.length}{" "}
                    {kicksFillTimes.length === 1 ? "Hit" : "Hits"}
                  </button>
                </div>
              )}
            </div>

            <input
              ref={musicInputRef}
              type="file"
              accept="audio/*,.wav,.mp3,.ogg,.flac,.m4a"
              aria-label="Add Music File"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  void dropAudioFileToTrack(file, "__new__", displayPlayheadSec);
                }
                e.target.value = "";
              }}
            />
    </>
  );
}
