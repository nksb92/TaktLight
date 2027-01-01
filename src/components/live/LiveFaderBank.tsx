import {
  ChevronLeft,
  ChevronRight,
  Pencil,
  Sliders,
  Trash2,
} from "lucide-react";
import { useMemo } from "react";
import {
  clampPriority,
  DEFAULT_SCENE_PRIORITY,
  formatMidiBindingSummary,
  formatRawDmxChannels,
  type LiveFaderDef,
  OVERRIDE_PRIORITY_THRESHOLD,
} from "../../lib/liveControlLogic";
import { useTaktStore } from "../../store/useTaktStore";

interface LiveFaderBankProps {
  fohShowLock: boolean;
  surfaceMidiLearn: boolean;
  onEditFader: (fader: LiveFaderDef) => void;
}

export function LiveFaderBank({
  fohShowLock,
  surfaceMidiLearn,
  onEditFader,
}: LiveFaderBankProps) {
  const showState = useTaktStore((s) => s.showState);
  const liveFaderValues = useTaktStore((s) => s.liveFaderValues);
  const setLiveFader = useTaktStore((s) => s.setLiveFader);
  const deleteLiveFader = useTaktStore((s) => s.deleteLiveFader);
  const reorderLiveFaders = useTaktStore((s) => s.reorderLiveFaders);
  const midiLearnTarget = useTaktStore((s) => s.midiLearnTarget);
  const setMidiLearnTarget = useTaktStore((s) => s.setMidiLearnTarget);

  const faders = showState.live_faders ?? [];

  const midiSummaryByFaderId = useMemo(() => {
    const map: Record<string, string> = {};
    for (const b of showState.midi_mappings ?? []) {
      if (b.target.type === "live_fader" && !map[b.target.fader_id]) {
        map[b.target.fader_id] = formatMidiBindingSummary(b);
      }
    }
    return map;
  }, [showState.midi_mappings]);

  if (faders.length === 0) {
    return null;
  }

  const moveFader = (index: number, delta: number) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= faders.length) return;
    const ids = faders.map((f) => f.id);
    const [item] = ids.splice(index, 1);
    ids.splice(nextIdx, 0, item);
    void reorderLiveFaders(ids);
  };

  return (
    <div
      data-testid="live-fader-bank"
      className="shrink-0 border-t border-steel/80 pt-2 flex flex-col gap-1.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Sliders className="w-3.5 h-3.5 text-ember" />
          <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-mist">
            Fader Bank ({faders.length})
          </span>
        </div>
      </div>

      <div className="flex items-stretch gap-2 overflow-x-auto pb-1">
        {faders.map((fader, idx) => {
          const isGroup = fader.source.kind === "group_dimmer";
          const defaultVal = isGroup ? 1.0 : 0.0;
          const level = liveFaderValues[fader.id] ?? defaultVal;
          const pct = Math.round(level * 100);
          const isActive = isGroup ? level < 0.999 : level > 1e-4;

          const src = fader.source;
          const effectivePrio =
            src.kind === "scene_intensity"
              ? clampPriority(
                  showState.scenes.find((s) => s.id === src.scene_id)
                    ?.priority ?? fader.priority,
                )
              : clampPriority(fader.priority);
          const isOverride = effectivePrio >= OVERRIDE_PRIORITY_THRESHOLD;

          const sourceMeta =
            src.kind === "raw_dmx"
              ? `${formatRawDmxChannels(src.channels)} (${src.merge_mode.toUpperCase()})`
              : src.kind === "scene_intensity"
                ? `Scene: ${showState.scenes.find((s) => s.id === src.scene_id)?.name ?? src.scene_id}`
                : `Group: ${showState.groups.find((g) => g.id === src.group_id)?.name ?? src.group_id}`;

          const midiSummary = midiSummaryByFaderId[fader.id];
          const isMidiTargeted =
            surfaceMidiLearn &&
            midiLearnTarget?.type === "live_fader" &&
            midiLearnTarget.fader_id === fader.id;

          const applyPointerY = (
            e: React.PointerEvent<HTMLDivElement>,
          ) => {
            const rect = e.currentTarget.getBoundingClientRect();
            if (rect.height <= 1) return;
            const rel = 1 - (e.clientY - rect.top) / rect.height;
            const clamped = Math.max(0, Math.min(1, rel));
            void setLiveFader(fader.id, clamped);
          };

          return (
            <div
              key={fader.id}
              data-testid={`live-fader-strip-${fader.id}`}
              onClick={() => {
                if (surfaceMidiLearn) {
                  void setMidiLearnTarget({
                    type: "live_fader",
                    fader_id: fader.id,
                  });
                }
              }}
              className={`w-[104px] shrink-0 rounded-md border bg-pitch p-2 flex flex-col gap-1.5 transition-colors select-none ${
                isMidiTargeted
                  ? "border-frost ring-1 ring-ember bg-ember/15"
                  : surfaceMidiLearn
                    ? "border-ember/70 cursor-pointer hover:border-ember"
                    : isActive
                      ? "border-ember/80 bg-ink"
                      : "border-steel"
              }`}
              title={sourceMeta}
            >
              {/* Header: Name + Priority Badge */}
              <div className="flex items-center justify-between gap-1 min-w-0">
                <span className="font-sans text-[11px] font-semibold text-frost truncate">
                  {fader.name}
                </span>
                {effectivePrio !== DEFAULT_SCENE_PRIORITY && (
                  <span
                    data-testid={`live-fader-prio-badge-${fader.id}`}
                    title={
                      isOverride
                        ? `Priority ${effectivePrio} (Pass 2 Override)`
                        : `Priority ${effectivePrio}`
                    }
                    className={`px-1 py-[1px] rounded border font-mono text-[9px] font-semibold shrink-0 ${
                      isOverride
                        ? "bg-ember/20 border-ember text-ember"
                        : "bg-slate-dark border-steel text-fog"
                    }`}
                  >
                    P{effectivePrio}
                  </span>
                )}
              </div>

              {/* Vertical Fader Track (~140px tall) */}
              <div className="flex items-center justify-center py-0.5">
                <div
                  role="slider"
                  tabIndex={0}
                  aria-label={`${fader.name} Fader`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={pct}
                  data-testid={`live-fader-track-${fader.id}`}
                  onPointerDown={(e) => {
                    if (surfaceMidiLearn) return;
                    if (e.pointerType === "mouse" && e.button !== 0) return;
                    e.stopPropagation();
                    try {
                      e.currentTarget.setPointerCapture(e.pointerId);
                    } catch {
                      // jsdom
                    }
                    applyPointerY(e);
                  }}
                  onPointerMove={(e) => {
                    if (surfaceMidiLearn) return;
                    if ((e.buttons & 1) === 0 && e.pointerType === "mouse") {
                      return;
                    }
                    e.stopPropagation();
                    applyPointerY(e);
                  }}
                  onDoubleClick={(e) => {
                    if (surfaceMidiLearn) return;
                    e.stopPropagation();
                    void setLiveFader(fader.id, defaultVal);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowUp" || e.key === "ArrowRight") {
                      e.preventDefault();
                      void setLiveFader(fader.id, Math.min(1, level + 0.05));
                    } else if (e.key === "ArrowDown" || e.key === "ArrowLeft") {
                      e.preventDefault();
                      void setLiveFader(fader.id, Math.max(0, level - 0.05));
                    } else if (e.key === "Home") {
                      e.preventDefault();
                      void setLiveFader(fader.id, 1);
                    } else if (e.key === "End") {
                      e.preventDefault();
                      void setLiveFader(fader.id, 0);
                    }
                  }}
                  className="relative w-8 h-[136px] rounded bg-void border border-steel cursor-ns-resize touch-none flex items-end justify-center overflow-hidden"
                >
                  {/* Fill bar */}
                  <div
                    className="w-full transition-[height] duration-75"
                    style={{
                      height: `${pct}%`,
                      backgroundColor: fader.color || (isOverride ? "#FF5500" : "#2255AA"),
                      opacity: isActive ? 0.55 : 0.25,
                    }}
                  />
                  {/* Fader cap */}
                  <div
                    className="absolute left-0.5 right-0.5 h-3.5 rounded-sm border border-frost/80 bg-slate shadow pointer-events-none"
                    style={{
                      bottom: `calc(${pct}% - 7px)`,
                    }}
                  />
                </div>
              </div>

              {/* Percentage + Source Tag */}
              <div className="flex items-center justify-between gap-1 font-mono text-[10px]">
                <span
                  data-testid={`live-fader-pct-${fader.id}`}
                  className={isActive ? "text-frost font-semibold" : "text-fog"}
                >
                  {!isGroup && pct === 0 ? "REL" : `${pct}%`}
                </span>
                <span className="text-[9px] text-fog uppercase">
                  {fader.source.kind === "raw_dmx"
                    ? "DMX"
                    : fader.source.kind === "scene_intensity"
                      ? "SCN"
                      : "GRP"}
                </span>
              </div>

              {midiSummary && (
                <div className="font-mono text-[9px] text-cobalt truncate">
                  {midiSummary}
                </div>
              )}

              {/* Edit / Reorder / Delete actions (disabled under FOH Lock) */}
              {!fohShowLock && (
                <div className="flex items-center justify-between gap-0.5 pt-0.5 border-t border-steel/50">
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={(e) => {
                        e.stopPropagation();
                        moveFader(idx, -1);
                      }}
                      title="Move fader left"
                      aria-label={`Move ${fader.name} left`}
                      className="h-5 w-5 inline-flex items-center justify-center rounded border border-steel bg-ink text-fog hover:text-frost disabled:opacity-35"
                    >
                      <ChevronLeft className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === faders.length - 1}
                      onClick={(e) => {
                        e.stopPropagation();
                        moveFader(idx, 1);
                      }}
                      title="Move fader right"
                      aria-label={`Move ${fader.name} right`}
                      className="h-5 w-5 inline-flex items-center justify-center rounded border border-steel bg-ink text-fog hover:text-frost disabled:opacity-35"
                    >
                      <ChevronRight className="w-3 h-3" />
                    </button>
                  </div>
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      data-testid={`edit-live-fader-${fader.id}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onEditFader(fader);
                      }}
                      title="Edit fader"
                      aria-label={`Edit ${fader.name}`}
                      className="h-5 w-5 inline-flex items-center justify-center rounded border border-steel bg-ink text-fog hover:text-frost"
                    >
                      <Pencil className="w-2.5 h-2.5" />
                    </button>
                    <button
                      type="button"
                      data-testid={`delete-live-fader-${fader.id}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void deleteLiveFader(fader.id);
                      }}
                      title="Remove fader"
                      aria-label={`Delete ${fader.name}`}
                      className="h-5 w-5 inline-flex items-center justify-center rounded border border-steel bg-ink text-fog hover:text-signal hover:border-signal"
                    >
                      <Trash2 className="w-2.5 h-2.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
