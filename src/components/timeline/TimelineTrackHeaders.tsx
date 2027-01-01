import {
Trash2
} from "lucide-react";
import {
resolveTrackHeightPx
} from "../../lib/timelineLogic";

import type { TimelineEditorApi } from "./useTimelineEditor";


export function TimelineTrackHeaders({ editor }: { editor: TimelineEditorApi }) {
  const {
    timeUnit,
    trackResizeDrag,
    setTrackResizeDrag,
    setTrackContextMenu,
    trackHeaderColRef,
    currentTimeline,
    viewportDurationSec,
    handleSetTrackHeight,
    secToBeats,
    handleDeleteTrack,
  } = editor;
  if (!currentTimeline) return null;

  return (
    <>
            {/* Left Sticky Track Header Column */}
            <div
              ref={trackHeaderColRef}
              className="sticky left-0 z-30 w-36 shrink-0 border-r border-steel bg-slate-dark flex flex-col"
            >
              <div className="sticky top-0 z-40 h-7 border-b border-steel bg-slate-dark px-2 flex items-center justify-between font-mono text-[9px] text-fog shrink-0">
              <span>
                {timeUnit === "beats"
                  ? `BARS (${Math.ceil(secToBeats(viewportDurationSec) / 4)})`
                  : `TIME (${viewportDurationSec}s)`}
              </span>
            </div>
            <div
              data-testid="timeline-zones-header-cell"
              className="h-5 shrink-0 border-b border-steel/60 bg-pitch/90 px-2 flex items-center justify-between font-mono text-[8px] text-fog tracking-wider uppercase"
            >
              <span>ENERGY</span>
              {currentTimeline.auto_zones &&
                currentTimeline.auto_zones.length > 0 && (
                  <span className="text-mist">
                    {currentTimeline.auto_zones.length}
                  </span>
                )}
            </div>

            {currentTimeline.tracks.map((track) => {
              const tType = track.track_type ?? "untyped";
              const effectiveHeightPx =
                trackResizeDrag?.trackId === track.id
                  ? trackResizeDrag.currentHeightPx
                  : resolveTrackHeightPx(track);
              const typeBadge =
                tType === "music"
                  ? "MUSIC"
                  : tType === "color"
                    ? "Color"
                    : tType === "effect"
                      ? "FX"
                      : "ANY";
              const typeClass =
                tType === "music"
                  ? "text-cobalt border-cobalt/60 bg-cobalt/15"
                  : tType === "color"
                    ? "text-plum border-plum/60 bg-plum/15"
                    : tType === "effect"
                      ? "text-ember border-ember/60 bg-ember/15"
                      : "text-fog border-steel bg-ink";
              return (
                <div
                  key={track.id}
                  data-testid={`track-header-${track.id}`}
                  style={{ height: `${effectiveHeightPx}px` }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setTrackContextMenu({
                      trackId: track.id,
                      x: e.clientX,
                      y: e.clientY,
                    });
                  }}
                  title="Right-click to switch track type or reset track height"
                  className="relative shrink-0 border-b border-steel/70 px-2 py-1 flex items-center justify-between gap-1 cursor-context-menu"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1">
                      {tType === "color" && (
                        <span
                          aria-hidden="true"
                          className="w-2.5 h-2.5 rounded-sm shrink-0 border border-frost/30"
                          style={{
                            background:
                              "linear-gradient(135deg, #FF5500 0%, #8833AA 50%, #2255AA 100%)",
                          }}
                        />
                      )}
                      <span
                        title={track.name}
                        className="font-sans text-[11px] font-semibold text-frost truncate"
                      >
                        {track.name}
                      </span>
                      <span
                        className={`px-1 rounded border font-mono text-[8px] shrink-0 ${typeClass}`}
                      >
                        {typeBadge}
                      </span>
                    </div>
                    <div className="font-mono text-[9px] text-fog truncate">
                      {track.clips.length}{" "}
                      {track.clips.length === 1 ? "clip" : "clips"}
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label={`Delete Track ${track.name}`}
                    onClick={() => void handleDeleteTrack(track.id)}
                    className="p-1 rounded border border-steel bg-ink text-signal hover:bg-slate-dark shrink-0"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                  <div
                    data-testid={`track-resize-handle-${track.id}`}
                    title="Drag to adjust track height (double-click to reset)"
                    onPointerDown={(e) => {
                      if (e.button !== 0) return;
                      e.preventDefault();
                      e.stopPropagation();
                      const startH = resolveTrackHeightPx(track);
                      setTrackResizeDrag({
                        trackId: track.id,
                        startClientY: e.clientY,
                        initialHeightPx: startH,
                        currentHeightPx: startH,
                      });
                    }}
                    onDoubleClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setTrackResizeDrag(null);
                      void handleSetTrackHeight(track.id, null);
                    }}
                    className="absolute left-0 right-0 bottom-0 h-1.5 cursor-ns-resize hover:bg-ember/70 active:bg-ember transition-colors z-20"
                  />
                </div>
              );
            })}

            <div className="h-10 shrink-0 px-2 flex items-center font-mono text-[9px] text-fog">
              + Drop Scene / Music
            </div>
          </div>
    </>
  );
}
