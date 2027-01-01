import { AutoTimelinePanel } from "../AutoTimelinePanel";
import { TimelineRightInspector } from "../TimelineRightInspector";
import { ScrollArea } from "../ui";

import type { TimelineEditorApi } from "./useTimelineEditor";


export function TimelineClipInspector({ editor }: { editor: TimelineEditorApi }) {
  const {
    expanded,
    autoPanelOpen,
    setAutoPanelOpen,
    expandedInspectorOpen,
    currentTimeline,
  } = editor;
  if (!currentTimeline) return null;

  return (
    <>
      {expanded && (expandedInspectorOpen || autoPanelOpen) && (
        <aside
          data-testid="timeline-expanded-inspector-sidebar"
          className="w-[300px] shrink-0 border-l border-steel bg-slate-dark/95 flex flex-col min-h-0"
        >
          <ScrollArea className="flex-1 min-h-0 p-2">
            <TimelineRightInspector
              timelineId={currentTimeline.id}
              initialTab={autoPanelOpen ? "auto" : undefined}
            />
          </ScrollArea>
        </aside>
      )}

      {!expanded && autoPanelOpen && (
        <AutoTimelinePanel
          timelineId={currentTimeline.id}
          onClose={() => setAutoPanelOpen(false)}
        />
      )}
    </>
  );
}
