import type { DragEvent } from "react";
import { ClipAutomationDrawer } from "./ClipAutomationDrawer";
import { TimelineClipInspector } from "./timeline/TimelineClipInspector";
import { TimelineContextMenus } from "./timeline/TimelineContextMenus";
import { TimelineRulerAndZones } from "./timeline/TimelineRulerAndZones";
import { TimelineToolbar } from "./timeline/TimelineToolbar";
import { TimelineTrackHeaders } from "./timeline/TimelineTrackHeaders";
import { TimelineTrackLanes } from "./timeline/TimelineTrackLanes";
import { useTimelineEditor } from "./timeline/useTimelineEditor";

export function TimelineEditor({
  hideUndoRedo = false,
  timelineId,
  expanded = false,
  onToggleExpand,
}: {
  hideUndoRedo?: boolean;
  timelineId?: string;
  expanded?: boolean;
  onToggleExpand?: () => void;
}) {
  const editor = useTimelineEditor({
    hideUndoRedo,
    timelineId,
    expanded,
    onToggleExpand,
  });
  const {
    currentTimeline,
    showState,
    timeUnit,
    automationDrawerOpen,
    setAutomationDrawerOpen,
    automationTarget,
    setAutomationTarget,
    isFileDragOver,
    setIsFileDragOver,
    timelineNotice,
    setTimelineNotice,
    displayPlayheadSec,
    lanesScrollRef,
    lanesViewportRef,
    viewportWidthPx,
    effectiveBpm,
    resolvedSelectedClip,
    handleUpdateSelectedClipCurves,
  } = editor;

  if (!currentTimeline) {
    return (
      <div className="bg-slate-dark border border-steel rounded-panel p-4 font-mono text-xs text-fog">
        No timelines in show.
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-slate-dark border border-steel rounded overflow-hidden">
      <TimelineToolbar editor={editor} />

      {/* Multi-Track Infinite-Canvas NLE Area + Collapsible Fullscreen Inspector */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
      <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
      <section
        onDragOver={(e: DragEvent<HTMLElement>) => {
          const types = e.dataTransfer?.types;
          if (types?.includes("Files") || types?.includes("text/uri-list")) {
            e.preventDefault();
            setIsFileDragOver(true);
          }
        }}
        onDragLeave={() => setIsFileDragOver(false)}
        onDrop={() => setIsFileDragOver(false)}
        className={`flex-1 min-h-0 flex flex-col overflow-hidden transition-colors ${
          isFileDragOver ? "ring-2 ring-inset ring-cobalt" : ""
        }`}
      >
        {timelineNotice && (
          <div className="shrink-0 flex items-center justify-between gap-2 bg-amber-950/60 border-b border-amber-500/60 px-2.5 py-1 font-mono text-[10px] text-amber-200">
            <span>{timelineNotice}</span>
            <button
              type="button"
              onClick={() => setTimelineNotice(null)}
              className="text-amber-300 hover:text-frost"
            >
              ×
            </button>
          </div>
        )}

        {/* Single Unified 2D Scroll Viewport (Sticky Track Headers + Sticky Ruler) */}
        <div
          ref={lanesScrollRef}
          data-testid="timeline-scroll-container"
          className="flex-1 min-h-0 overflow-auto bg-pitch"
        >
          <div className="flex min-w-full min-h-full w-max">
            <TimelineTrackHeaders editor={editor} />
          {/* Right Time-Aligned Viewport (Ctrl+Wheel Zoom) */}
          <div
            ref={lanesViewportRef}
            style={{
              width: `${viewportWidthPx}px`,
              minWidth: `${viewportWidthPx}px`,
            }}
            className="relative grow shrink-0 flex flex-col overflow-x-clip"
          >
              <TimelineRulerAndZones editor={editor} />
              <TimelineTrackLanes editor={editor} />
            </div>
          </div>
        </div>
      </section>

      {automationDrawerOpen && (
        <ClipAutomationDrawer
          clip={
            resolvedSelectedClip && !resolvedSelectedClip.clip.audio_file
              ? resolvedSelectedClip.clip
              : null
          }
          clipLabel={
            resolvedSelectedClip && !resolvedSelectedClip.clip.audio_file
              ? (showState.scenes.find(
                  (s) => s.id === resolvedSelectedClip.clip.ref_scene,
                )?.name ??
                showState.fx_library.find(
                  (b) => b.id === resolvedSelectedClip.clip.ref_block,
                )?.name ??
                resolvedSelectedClip.clip.ref_scene ??
                resolvedSelectedClip.clip.ref_block ??
                "Inline FX Clip")
              : ""
          }
          target={automationTarget}
          onTargetChange={setAutomationTarget}
          onUpdateCurves={handleUpdateSelectedClipCurves}
          onClose={() => setAutomationDrawerOpen(false)}
          playheadSec={displayPlayheadSec}
          bpm={effectiveBpm}
          timeUnit={timeUnit}
        />
      )}
      </div>
      <TimelineClipInspector editor={editor} />
      </div>

      <TimelineContextMenus editor={editor} />
    </div>
  );
}
