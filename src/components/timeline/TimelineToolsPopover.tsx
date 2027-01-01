import {
Copy,
Flag,
Magnet,
MoveHorizontal,
Wrench
} from "lucide-react";
import {
SECTION_MARKER_PRESETS
} from "../../lib/automationLogic";
import {
type SnapGridSubdivision
} from "../../lib/timelineLogic";
import { useTaktStore } from "../../store/useTaktStore";

import type { TimelineEditorApi } from "./useTimelineEditor";


export function TimelineToolsPopover({ editor }: { editor: TimelineEditorApi }) {
  const timelineShowTransients = useTaktStore((s) => s.timelineShowTransients);
  const setTimelineShowTransients = useTaktStore(
    (s) => s.setTimelineShowTransients,
  );
  const timelineProjectTransients = useTaktStore(
    (s) => s.timelineProjectTransients,
  );
  const setTimelineProjectTransients = useTaktStore(
    (s) => s.setTimelineProjectTransients,
  );
  const {
    showBeats,
    setShowBeats,
    showKicks,
    setShowKicks,
    showSnares,
    setShowSnares,
    showEnergyOverlay,
    setShowEnergyOverlay,
    magneticSnap,
    setMagneticSnap,
    snapGrid,
    setSnapGrid,
    stretchToolActive,
    setStretchToolActive,
    setKicksPopoverOpen,
    toolsPopoverOpen,
    setToolsPopoverOpen,
    toolsPopoverPos,
    setToolsPopoverPos,
    toolsPopoverRef,
    toolsBtnRef,
    displayPlayheadSec,
    currentTimeline,
    resolvedSelectedClip,
    handleSetLoopIn,
    handleSetLoopOut,
    handleToggleLoopRegion,
    handleClearLoopRegion,
    handleAddMarker,
    handleJumpMarker,
    handleDuplicateSelectedClip,
  } = editor;
  if (!currentTimeline) return null;

  return (
    <>
            {/* Compact Tools Popover: Snap, Guides, Stretch, Duplicate, A/B Loop, Markers */}
            <div ref={toolsPopoverRef} className="relative">
              <button
                ref={toolsBtnRef}
                type="button"
                data-testid="timeline-tools-popover-btn"
                aria-expanded={toolsPopoverOpen}
                onClick={() => {
                  if (!toolsPopoverOpen) {
                    const rect = toolsBtnRef.current?.getBoundingClientRect();
                    if (rect) {
                      const vw =
                        typeof window !== "undefined" ? window.innerWidth : 1280;
                      setToolsPopoverPos({
                        left: Math.max(8, Math.min(rect.right - 288, vw - 296)),
                        top: Math.max(8, rect.bottom + 4),
                      });
                    }
                    setKicksPopoverOpen(false);
                  }
                  setToolsPopoverOpen((v) => !v);
                }}
                title="Snap, Guides, Stretch, A/B Loop Region & Section Markers"
                className={`h-7 inline-flex items-center justify-center gap-1 px-2 rounded border font-mono text-[10px] transition-colors ${
                  toolsPopoverOpen ||
                  currentTimeline.loop_region_enabled ||
                  stretchToolActive
                    ? "border-cobalt bg-cobalt/20 text-frost font-semibold"
                    : "border-steel bg-ink text-fog hover:text-mist"
                }`}
              >
                <Wrench className="w-3 h-3 text-cobalt" />
                <span>Tools ▾</span>
              </button>

              {toolsPopoverOpen && (
                <div
                  data-testid="timeline-tools-popover"
                  style={
                    toolsPopoverPos
                      ? {
                          left: toolsPopoverPos.left,
                          top: toolsPopoverPos.top,
                        }
                      : undefined
                  }
                  className="fixed z-50 w-72 max-h-[80vh] overflow-y-auto rounded border border-steel bg-slate-dark shadow-2xl p-2.5 flex flex-col gap-2.5 font-mono text-[10px] text-mist"
                >
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-1.5 cursor-pointer text-mist">
                      <input
                        aria-label="Magnetic Snap"
                        type="checkbox"
                        checked={magneticSnap}
                        onChange={(e) => setMagneticSnap(e.target.checked)}
                      />
                      <Magnet className="w-3 h-3 text-plum" />
                      <span>Magnetic Snap</span>
                    </label>
                    <select
                      aria-label="Snap Grid Subdivision"
                      data-testid="timeline-snap-grid-select"
                      disabled={!magneticSnap || !showBeats}
                      value={snapGrid}
                      onChange={(e) =>
                        setSnapGrid(e.target.value as SnapGridSubdivision)
                      }
                      className="bg-pitch border border-steel rounded px-1.5 py-0.5 text-[10px] text-frost disabled:opacity-40"
                    >
                      <option value="bar">Bar</option>
                      <option value="beat">Beat</option>
                      <option value="half">1/2</option>
                      <option value="quarter">1/4</option>
                    </select>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-1 border-t border-steel/60 pt-2">
                    <span className="text-fog">Guides:</span>
                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        data-testid="timeline-toggle-beats"
                        aria-pressed={showBeats}
                        onClick={() => setShowBeats(!showBeats)}
                        className={`px-1.5 py-0.5 rounded border transition-colors ${
                          showBeats
                            ? "bg-slate border-frost/70 text-frost font-semibold"
                            : "bg-ink border-steel text-fog hover:text-mist"
                        }`}
                      >
                        Beats
                      </button>
                      <button
                        type="button"
                        data-testid="timeline-toggle-kicks"
                        aria-pressed={showKicks}
                        onClick={() => setShowKicks(!showKicks)}
                        className={`px-1.5 py-0.5 rounded border transition-colors ${
                          showKicks
                            ? "bg-amber-500/20 border-amber-400 text-amber-300 font-semibold"
                            : "bg-ink border-steel text-fog hover:text-mist"
                        }`}
                      >
                        Kicks
                      </button>
                      <button
                        type="button"
                        data-testid="timeline-toggle-snares"
                        aria-pressed={showSnares}
                        onClick={() => setShowSnares(!showSnares)}
                        className={`px-1.5 py-0.5 rounded border transition-colors ${
                          showSnares
                            ? "bg-cyan-500/20 border-cyan-400 text-cyan-300 font-semibold"
                            : "bg-ink border-steel text-fog hover:text-mist"
                        }`}
                      >
                        Snares
                      </button>
                      <button
                        type="button"
                        data-testid="timeline-toggle-energy-overlay"
                        aria-pressed={showEnergyOverlay}
                        onClick={() => setShowEnergyOverlay(!showEnergyOverlay)}
                        className={`px-1.5 py-0.5 rounded border transition-colors ${
                          showEnergyOverlay
                            ? "bg-ember/20 border-ember text-frost font-semibold"
                            : "bg-ink border-steel text-fog hover:text-mist"
                        }`}
                      >
                        Energy overlay
                      </button>
                      <button
                        type="button"
                        data-testid="toggle-show-transients"
                        aria-pressed={timelineShowTransients}
                        onClick={() =>
                          setTimelineShowTransients(!timelineShowTransients)
                        }
                        className={`px-1.5 py-0.5 rounded border transition-colors ${
                          timelineShowTransients
                            ? "bg-amber-500/20 border-amber-400 text-amber-200 font-semibold"
                            : "bg-ink border-steel text-fog hover:text-mist"
                        }`}
                      >
                        Transients
                      </button>
                      <button
                        type="button"
                        data-testid="toggle-project-transients"
                        aria-pressed={timelineProjectTransients}
                        onClick={() =>
                          setTimelineProjectTransients(
                            !timelineProjectTransients,
                          )
                        }
                        className={`px-1.5 py-0.5 rounded border transition-colors ${
                          timelineProjectTransients
                            ? "bg-plum/25 border-plum text-frost font-semibold"
                            : "bg-ink border-steel text-fog hover:text-mist"
                        }`}
                      >
                        Project to FX
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-1 border-t border-steel/60 pt-2">
                    <span className="text-fog">Clip:</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        data-testid="timeline-stretch-tool-toggle"
                        aria-pressed={stretchToolActive}
                        onClick={() => setStretchToolActive((v) => !v)}
                        className={`flex items-center gap-1 px-1.5 py-0.5 rounded border transition-colors ${
                          stretchToolActive
                            ? "border-ember bg-ember/25 text-frost font-semibold"
                            : "border-steel bg-ink text-fog hover:text-mist"
                        }`}
                      >
                        <MoveHorizontal className="w-3 h-3" />
                        <span>Stretch</span>
                      </button>
                      <button
                        type="button"
                        data-testid="timeline-duplicate-clip-btn"
                        disabled={!resolvedSelectedClip}
                        onClick={() => void handleDuplicateSelectedClip()}
                        className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-ink border border-steel hover:border-cobalt text-frost disabled:opacity-40"
                      >
                        <Copy className="w-3 h-3 text-cobalt" />
                        <span>Duplicate</span>
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-1 border-t border-steel/60 pt-2">
                    <span className="text-fog">A/B Loop (I / O):</span>
                    <div className="flex items-center rounded border border-steel bg-pitch overflow-hidden">
                      <button
                        type="button"
                        data-testid="timeline-loop-region-toggle"
                        aria-pressed={Boolean(currentTimeline.loop_region_enabled)}
                        onClick={handleToggleLoopRegion}
                        className={`px-1.5 py-0.5 transition-colors ${
                          currentTimeline.loop_region_enabled
                            ? "bg-amber-500/25 text-amber-300 font-semibold"
                            : "text-fog hover:text-mist"
                        }`}
                      >
                        A/B
                      </button>
                      <button
                        type="button"
                        data-testid="timeline-loop-set-in"
                        onClick={() => handleSetLoopIn()}
                        className="px-1.5 py-0.5 border-l border-steel/70 text-fog hover:text-amber-300"
                      >
                        I
                      </button>
                      <button
                        type="button"
                        data-testid="timeline-loop-set-out"
                        onClick={() => handleSetLoopOut()}
                        className="px-1.5 py-0.5 border-l border-steel/70 text-fog hover:text-amber-300"
                      >
                        O
                      </button>
                      {currentTimeline.loop_in_sec != null &&
                        currentTimeline.loop_out_sec != null && (
                          <button
                            type="button"
                            data-testid="timeline-loop-clear"
                            onClick={handleClearLoopRegion}
                            className="px-1.5 py-0.5 border-l border-steel/70 text-fog hover:text-rose-300"
                          >
                            ×
                          </button>
                        )}
                    </div>
                  </div>

                  <div className="flex flex-col gap-1 border-t border-steel/60 pt-2">
                    <div className="flex items-center justify-between">
                      <span className="text-fog flex items-center gap-1">
                        <Flag className="w-3 h-3 text-sky-400" />
                        Markers at {displayPlayheadSec.toFixed(1)}s (M)
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          data-testid="timeline-marker-prev"
                          onClick={() => handleJumpMarker("prev")}
                          className="px-1.5 py-0.5 rounded border border-steel bg-pitch text-fog hover:text-mist"
                        >
                          [
                        </button>
                        <button
                          type="button"
                          data-testid="timeline-marker-next"
                          onClick={() => handleJumpMarker("next")}
                          className="px-1.5 py-0.5 rounded border border-steel bg-pitch text-fog hover:text-mist"
                        >
                          ]
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-1">
                      {SECTION_MARKER_PRESETS.map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          data-testid={`timeline-marker-preset-${preset.label.toLowerCase()}`}
                          onClick={() => {
                            handleAddMarker(preset.label, preset.color);
                            setToolsPopoverOpen(false);
                          }}
                          className="flex items-center gap-1.5 px-2 py-1 rounded border border-steel/70 bg-ink hover:border-sky-400/60 text-left text-mist"
                        >
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: preset.color }}
                          />
                          <span>{preset.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
    </>
  );
}
