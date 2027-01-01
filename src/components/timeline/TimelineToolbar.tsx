import {
Activity,
AudioWaveform,
Clock,
Maximize2,
Minimize2,
Music,
PanelRight,
Pause,
Play,
Redo2,
Repeat,
Scissors,
SkipBack,
Sparkles,
Undo2,
ZoomIn,
ZoomOut
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
formatWaveformRenderModeLabel
} from "../../lib/timelineLogic";
import { useTaktStore } from "../../store/useTaktStore";
import { HelpLink } from "../HelpLink";

import { TimelineKicksPopover } from "./TimelineKicksPopover";
import { TimelineToolsPopover } from "./TimelineToolsPopover";
import type { TimelineEditorApi } from "./useTimelineEditor";

export function TimelineToolbar({ editor }: { editor: TimelineEditorApi }) {
  const applyBeatGridCorrection = useTaktStore(
    (s) => s.applyBeatGridCorrection,
  );
  const [bpmPopoverOpen, setBpmPopoverOpen] = useState(false);
  const bpmPopoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!bpmPopoverOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        bpmPopoverRef.current &&
        !bpmPopoverRef.current.contains(e.target as Node)
      ) {
        setBpmPopoverOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setBpmPopoverOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [bpmPopoverOpen]);
  const {
    hideUndoRedo,
    expanded,
    onToggleExpand,
    waveformRenderMode,
    cycleWaveformRenderMode,
    timelinePlaying,
    timeUnit,
    setTimeUnit,
    autoPanelOpen,
    setAutoPanelOpen,
    automationDrawerOpen,
    setAutomationDrawerOpen,
    canUndo,
    canRedo,
    setTimelineTransport,
    undoShow,
    redoShow,
    timelineZoom,
    expandedInspectorOpen,
    setExpandedInspectorOpen,
    displayPlayheadSec,
    setDisplayPlayheadSec,
    livePlayheadSecRef,
    playheadInputRef,
    currentTimeline,
    contentDurationSec,
    effectiveBpm,
    secToBeats,
    handleToggleLoop,
    handleAddMusicClick,
    handleSplitClipAtPlayhead,
    requestZoomChange,
  } = editor;
  if (!currentTimeline) return null;

  return (
    <>
      {/* Single-Row NLE Primary Toolbar + Compact Tools Popover */}
      <div className="shrink-0 bg-slate border-b border-steel flex flex-col">
        <div
          data-testid="timeline-toolbar-row-1"
          className="flex flex-wrap items-center justify-between gap-1.5 px-2.5 py-1"
        >
          <div className="flex flex-wrap items-center gap-1 min-w-0">
            <AudioWaveform className="w-3.5 h-3.5 text-cobalt shrink-0" />
            <h2
              className="font-sans text-xs font-semibold text-frost truncate max-w-[120px]"
              title={`${currentTimeline.name} · ${contentDurationSec.toFixed(1)}s · ${effectiveBpm} BPM`}
            >
              {currentTimeline.name}
            </h2>
            <span data-testid="timeline-content-length" className="sr-only">
              {contentDurationSec.toFixed(1)}s
            </span>
            <div ref={bpmPopoverRef} className="relative shrink-0">
              <button
                type="button"
                data-testid="timeline-header-bpm"
                aria-expanded={bpmPopoverOpen}
                onClick={() => setBpmPopoverOpen((v) => !v)}
                className="h-7 inline-flex items-center font-mono text-[10px] text-plum bg-pitch border border-steel/70 hover:border-plum rounded px-2 cursor-pointer"
                title="Click for quick BPM & Beat Grid controls"
              >
                {effectiveBpm} BPM
              </button>
              {bpmPopoverOpen && (
                <div
                  data-testid="timeline-bpm-popover"
                  className="absolute left-0 top-full mt-1 z-50 w-56 rounded border border-steel bg-slate-dark p-2 shadow-2xl flex flex-col gap-1.5 font-mono text-[10px]"
                >
                  <div className="flex items-center gap-1">
                    <input
                      aria-label="Quick Timeline BPM"
                      type="number"
                      min={20}
                      max={300}
                      step={0.5}
                      value={effectiveBpm}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (!Number.isNaN(val) && val >= 20 && val <= 300) {
                          void applyBeatGridCorrection(currentTimeline.id, {
                            bpm: val,
                            gridOffsetSec: currentTimeline.grid_offset_sec,
                          });
                        }
                      }}
                      className="flex-1 min-w-0 h-7 bg-ink border border-steel rounded px-1.5 text-frost"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        void applyBeatGridCorrection(currentTimeline.id, {
                          bpm: Math.max(
                            20,
                            Number((effectiveBpm * 0.5).toFixed(2)),
                          ),
                          gridOffsetSec: currentTimeline.grid_offset_sec,
                        })
                      }
                      className="h-7 px-2 rounded border border-steel bg-ink text-mist hover:border-plum"
                    >
                      ×0.5
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void applyBeatGridCorrection(currentTimeline.id, {
                          bpm: Math.min(
                            300,
                            Number((effectiveBpm * 2).toFixed(2)),
                          ),
                          gridOffsetSec: currentTimeline.grid_offset_sec,
                        })
                      }
                      className="h-7 px-2 rounded border border-steel bg-ink text-mist hover:border-plum"
                    >
                      ×2
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      void applyBeatGridCorrection(currentTimeline.id, {
                        bpm: effectiveBpm,
                        gridOffsetSec: Number(
                          Math.max(0, displayPlayheadSec).toFixed(3),
                        ),
                      });
                      setBpmPopoverOpen(false);
                    }}
                    className="h-7 px-2 rounded border border-plum/70 bg-plum/15 hover:bg-plum/30 text-frost inline-flex items-center justify-center"
                  >
                    Align Beat 1.1 to Playhead
                  </button>
                </div>
              )}
            </div>

            <span className="h-4 w-px bg-steel/60 mx-0.5" />

            <button
              type="button"
              onClick={() =>
                void setTimelineTransport(currentTimeline.id, false, 0)
              }
              title="Return to Start (Home)"
              aria-label="Return to Start"
              className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-ink hover:border-fog text-mist"
            >
              <SkipBack className="w-3 h-3" />
            </button>

            <button
              type="button"
              onClick={() =>
                void setTimelineTransport(
                  currentTimeline.id,
                  !timelinePlaying,
                )
              }
              title="Play or Pause Timeline (Space)"
              className="h-7 inline-flex items-center justify-center gap-1 px-2.5 rounded bg-ember hover:bg-burnt text-frost font-mono text-[11px] font-semibold transition-colors"
            >
              {timelinePlaying ? (
                <>
                  <Pause className="w-3 h-3" />
                  <span>Pause</span>
                </>
              ) : (
                <>
                  <Play className="w-3 h-3" />
                  <span>Play</span>
                </>
              )}
            </button>

            <button
              type="button"
              data-testid="timeline-loop-toggle"
              aria-pressed={Boolean(currentTimeline.loop_timeline)}
              onClick={handleToggleLoop}
              title={
                currentTimeline.loop_timeline
                  ? "Loop Enabled: wraps back to 0s at end of last clip"
                  : "One-Shot: stops and releases at end of last clip"
              }
              className={`h-7 w-7 inline-flex items-center justify-center rounded border font-mono text-[10px] transition-colors ${
                currentTimeline.loop_timeline
                  ? "border-pine bg-pine/25 text-frost font-semibold"
                  : "border-steel bg-ink text-fog hover:text-mist"
              }`}
            >
              <Repeat className="w-3 h-3" />
            </button>

            <label
              className="h-7 inline-flex items-center gap-1 bg-pitch border border-steel focus-within:border-ember rounded px-1.5 transition-colors"
              title={`Playhead: ${displayPlayheadSec.toFixed(2)}s (${secToBeats(displayPlayheadSec).toFixed(1)}b)`}
            >
              <Clock className="w-3 h-3 text-ember shrink-0" />
              <input
                ref={playheadInputRef}
                aria-label="Timeline Playhead Sec"
                type="number"
                min={0}
                step={0.1}
                value={Number(displayPlayheadSec.toFixed(2))}
                onChange={(e) => {
                  const next = Math.max(0, Number(e.target.value) || 0);
                  livePlayheadSecRef.current = next;
                  setDisplayPlayheadSec(next);
                  void setTimelineTransport(
                    currentTimeline.id,
                    timelinePlaying,
                    next,
                  );
                }}
                className="no-spinner w-14 bg-transparent text-right font-mono text-[10px] tabular-nums text-frost focus:outline-none"
              />
              <span className="font-mono text-[10px] text-fog select-none">
                s
              </span>
            </label>

            <span className="h-4 w-px bg-steel/60 mx-0.5" />

            <button
              type="button"
              data-testid="timeline-add-music-btn"
              onClick={() => void handleAddMusicClick()}
              title="Add Music Track from Audio File (or drag and drop MP3/WAV/OGG/FLAC onto any track)"
              className="h-7 inline-flex items-center justify-center gap-1 px-2 rounded border border-steel bg-ink hover:border-cobalt font-mono text-[10px] text-frost"
            >
              <Music className="w-3 h-3 text-cobalt" />
              <span>Music</span>
            </button>

            <button
              type="button"
              data-testid="timeline-auto-panel-toggle"
              aria-pressed={autoPanelOpen}
              onClick={() => {
                const next = !autoPanelOpen;
                setAutoPanelOpen(next);
                if (next && expanded) setExpandedInspectorOpen(true);
              }}
              title="Auto Timeline: analyze song, detect musical zones, and generate editable Color, FX, and Accent tracks"
              className={`h-7 inline-flex items-center justify-center gap-1 px-2 rounded border font-mono text-[10px] transition-colors ${
                autoPanelOpen
                  ? "border-ember bg-ember/25 text-frost font-semibold"
                  : "border-steel bg-ink text-fog hover:text-mist hover:border-ember/60"
              }`}
            >
              <Sparkles className="w-3 h-3 text-ember" />
              <span>Auto Timeline</span>
            </button>

            <TimelineKicksPopover editor={editor} />
            <button
              type="button"
              data-testid="timeline-split-clip-btn"
              onClick={() => void handleSplitClipAtPlayhead()}
              title="Split selected or hovered clip at the playhead (S)"
              className="h-7 inline-flex items-center justify-center gap-1 px-2 rounded bg-ink border border-steel hover:border-ember font-mono text-[10px] text-frost"
            >
              <Scissors className="w-3 h-3 text-ember" />
              <span>Split</span>
            </button>

            <button
              type="button"
              data-testid="timeline-curves-drawer-toggle"
              aria-pressed={automationDrawerOpen}
              onClick={() => setAutomationDrawerOpen(!automationDrawerOpen)}
              title="Curves: animate Speed or Dimmer over time inside a selected FX clip"
              className={`h-7 inline-flex items-center justify-center gap-1 px-2 rounded border font-mono text-[10px] transition-colors ${
                automationDrawerOpen
                  ? "border-amber-400 bg-amber-500/20 text-amber-200 font-semibold"
                  : "border-steel bg-ink text-fog hover:text-mist hover:border-amber-400/60"
              }`}
            >
              <Activity className="w-3 h-3 text-amber-400" />
              <span>Curves</span>
            </button>

            <button
              type="button"
              data-testid="timeline-waveform-mode-btn"
              onClick={cycleWaveformRenderMode}
              title={`DJ Waveform Mode: ${formatWaveformRenderModeLabel(waveformRenderMode)} (click or press W to cycle 3-Band / RGB / Mono)`}
              className={`h-7 inline-flex items-center justify-center gap-1 px-2 rounded border font-mono text-[10px] transition-colors ${
                waveformRenderMode === "three_band"
                  ? "border-cobalt bg-cobalt/20 text-frost font-semibold"
                  : waveformRenderMode === "rgb"
                    ? "border-ember bg-ember/20 text-frost font-semibold"
                    : "border-steel bg-ink text-mist hover:border-cobalt"
              }`}
            >
              <AudioWaveform className="w-3 h-3 text-cobalt" />
              <span>{formatWaveformRenderModeLabel(waveformRenderMode)}</span>
            </button>

            <TimelineToolsPopover editor={editor} />
          </div>
          {/* Right: Units, Zoom, Undo/Redo, Inspector, Expand */}
          <div className="flex flex-wrap items-center gap-1">
            <div
              className="h-7 inline-flex items-center gap-0.5 bg-ink border border-steel rounded px-0.5 font-mono text-[10px]"
              title="Switch ruler and clip inspector between Beats and Seconds"
            >
              <button
                type="button"
                data-testid="timeline-unit-beats"
                aria-pressed={timeUnit === "beats"}
                onClick={() => setTimeUnit("beats")}
                className={`h-5 inline-flex items-center justify-center px-1.5 rounded ${
                  timeUnit === "beats"
                    ? "bg-plum/30 text-frost font-semibold"
                    : "text-fog hover:text-mist"
                }`}
              >
                Beats
              </button>
              <button
                type="button"
                data-testid="timeline-unit-seconds"
                aria-pressed={timeUnit === "seconds"}
                onClick={() => setTimeUnit("seconds")}
                className={`h-5 inline-flex items-center justify-center px-1.5 rounded ${
                  timeUnit === "seconds"
                    ? "bg-cobalt/30 text-frost font-semibold"
                    : "text-fog hover:text-mist"
                }`}
              >
                Sec
              </button>
            </div>

            <div
              className="h-7 inline-flex items-center gap-0.5 bg-ink border border-steel rounded px-0.5 font-mono text-[10px]"
              title="Zoom timeline horizontally (or hold Ctrl + Mousewheel)"
            >
              <button
                type="button"
                data-testid="timeline-zoom-out"
                onClick={() => requestZoomChange((z) => z - 0.25)}
                title="Zoom Out"
                className="h-5 w-5 inline-flex items-center justify-center text-mist hover:text-ember"
              >
                <ZoomOut className="w-3 h-3" />
              </button>
              <button
                type="button"
                data-testid="timeline-zoom-reset"
                onClick={() => requestZoomChange(() => 1.0)}
                title="Reset Zoom to 1.0x"
                className="h-5 inline-flex items-center justify-center px-1 text-frost"
              >
                {timelineZoom.toFixed(1)}×
              </button>
              <button
                type="button"
                data-testid="timeline-zoom-in"
                onClick={() => requestZoomChange((z) => z + 0.5)}
                title="Zoom In"
                className="h-5 w-5 inline-flex items-center justify-center text-mist hover:text-ember"
              >
                <ZoomIn className="w-3 h-3" />
              </button>
            </div>

            {!hideUndoRedo && (
              <>
                <button
                  type="button"
                  disabled={!canUndo}
                  onClick={() => void undoShow()}
                  className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-ink text-mist disabled:opacity-40"
                >
                  <Undo2 className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  disabled={!canRedo}
                  onClick={() => void redoShow()}
                  className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-ink text-mist disabled:opacity-40"
                >
                  <Redo2 className="w-3 h-3" />
                </button>
              </>
            )}

            {expanded && (
              <button
                type="button"
                data-testid="timeline-expanded-inspector-toggle"
                aria-pressed={expandedInspectorOpen}
                onClick={() => {
                  setExpandedInspectorOpen((v) => {
                    const next = !v;
                    if (next) setAutoPanelOpen(false);
                    return next;
                  });
                }}
                title="Toggle Clip & Timeline Properties Inspector"
                className={`h-7 inline-flex items-center justify-center gap-1 px-2 rounded border font-mono text-[10px] transition-colors ${
                  expandedInspectorOpen
                    ? "border-cobalt bg-cobalt/20 text-frost font-semibold"
                    : "border-steel bg-ink text-fog hover:text-mist"
                }`}
              >
                <PanelRight className="w-3 h-3" />
                <span>Inspector</span>
              </button>
            )}

            <HelpLink topic="timeline" />

            {onToggleExpand && (
              <button
                type="button"
                data-testid="timeline-expand-toggle"
                aria-pressed={expanded}
                onClick={onToggleExpand}
                title={
                  expanded
                    ? "Collapse Timeline to Bottom-Right Dock"
                    : "Expand Timeline to Full Bottom Width"
                }
                className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-ink text-mist hover:border-ember hover:text-frost"
              >
                {expanded ? (
                  <Minimize2 className="w-3.5 h-3.5" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" />
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
