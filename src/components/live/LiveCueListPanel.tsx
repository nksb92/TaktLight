import { ArrowLeft, ListOrdered, Play, Square } from "lucide-react";
import { useEffect, useMemo } from "react";
import type { MidiTarget } from "../../lib/liveControlLogic";
import type { SceneSequenceStepDef } from "../../lib/mixerLogic";
import { useTaktStore } from "../../store/useTaktStore";
import { ScrollArea } from "../ui/ScrollArea";

interface LiveCueListPanelProps {
  keyMappingActive: boolean;
  midiMappingActive: boolean;
  selectedMappingTarget: string | null;
  midiLearnTarget: MidiTarget | null;
  onSelectKeyTarget: (target: string) => void;
  onSelectMidiTarget: (target: MidiTarget) => void;
  keyBindings: Record<string, string>;
  spaceGoActive: boolean;
}

export function LiveCueListPanel({
  keyMappingActive,
  midiMappingActive,
  selectedMappingTarget,
  midiLearnTarget,
  onSelectKeyTarget,
  onSelectMidiTarget,
  keyBindings,
  spaceGoActive,
}: LiveCueListPanelProps) {
  const showState = useTaktStore((s) => s.showState);
  const cueList = useTaktStore((s) => s.cueList);
  const cueListLoad = useTaktStore((s) => s.cueListLoad);
  const cueListGo = useTaktStore((s) => s.cueListGo);
  const cueListBack = useTaktStore((s) => s.cueListBack);
  const cueListJump = useTaktStore((s) => s.cueListJump);
  const cueListStop = useTaktStore((s) => s.cueListStop);

  // Collect all scenes whose primary block is a SceneSequence (prioritizing manual_go first)
  const cueListCandidates = useMemo(() => {
    const out: Array<{
      sceneId: string;
      name: string;
      isManualGo: boolean;
      clearColorMixOnGo: boolean;
      steps: SceneSequenceStepDef[];
    }> = [];
    for (const sc of showState.scenes) {
      for (const bid of sc.block_refs) {
        const blk = showState.fx_library.find((b) => b.id === bid);
        if (!blk) continue;
        const seq = blk.elements.find((e) => e.kind === "scene_sequence");
        if (seq && seq.kind === "scene_sequence") {
          out.push({
            sceneId: sc.id,
            name: sc.name,
            isManualGo: seq.playback_mode === "manual_go",
            clearColorMixOnGo: Boolean(seq.clear_color_mix_on_go),
            steps: seq.steps,
          });
          break;
        }
      }
    }
    return out.sort((a, b) => Number(b.isManualGo) - Number(a.isManualGo));
  }, [showState.scenes, showState.fx_library]);

  const loadedCueList = useMemo(
    () =>
      cueListCandidates.find((c) => c.sceneId === cueList.loaded_scene_id) ??
      null,
    [cueListCandidates, cueList.loaded_scene_id],
  );

  // Auto-select the first manual_go cue list if none is loaded yet
  useEffect(() => {
    if (cueList.loaded_scene_id) return;
    const firstManual = cueListCandidates.find((c) => c.isManualGo);
    if (firstManual) {
      void cueListLoad(firstManual.sceneId);
    }
  }, [cueList.loaded_scene_id, cueListCandidates, cueListLoad]);

  // Capture-phase Space = GO guard (Issue #76): prevents double-triggering focused Live buttons
  useEffect(() => {
    if (!spaceGoActive || !loadedCueList || keyMappingActive || midiMappingActive) {
      return;
    }
    const onKeyDownCapture = (e: KeyboardEvent) => {
      if (e.code !== "Space" && e.key !== " ") return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      e.stopPropagation();
      void cueListGo();
    };
    window.addEventListener("keydown", onKeyDownCapture, { capture: true });
    return () =>
      window.removeEventListener("keydown", onKeyDownCapture, { capture: true });
  }, [spaceGoActive, loadedCueList, keyMappingActive, midiMappingActive, cueListGo]);

  const sceneNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const sc of showState.scenes) map.set(sc.id, sc.name);
    return map;
  }, [showState.scenes]);

  const goKeyBind = keyBindings["cue:go"] || undefined;
  const backKeyBind = keyBindings["cue:back"] || undefined;

  const curIdx = cueList.current_step_index;
  const totalSteps = loadedCueList?.steps.length ?? 0;
  const nextIdx =
    curIdx === null || curIdx === undefined
      ? totalSteps > 0
        ? 0
        : null
      : curIdx + 1 < totalSteps
        ? curIdx + 1
        : null;

  return (
    <div
      data-testid="live-cue-list-panel"
      className="flex flex-col gap-2.5 min-h-0 flex-1 overflow-hidden"
    >
      {/* Selector & Sticky GO / BACK / STOP Transport Bar */}
      <div className="rounded border border-steel/70 bg-pitch p-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <ListOrdered className="w-4 h-4 text-fog shrink-0" />
          <select
            aria-label="Loaded Cue List"
            data-testid="cue-list-selector"
            value={cueList.loaded_scene_id ?? ""}
            onChange={(e) => {
              e.currentTarget.blur();
              void cueListLoad(e.target.value || null);
            }}
            className="h-8 max-w-[240px] rounded border border-steel bg-ink px-2 font-sans text-xs text-frost focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember"
          >
            <option value="">Select Cue List…</option>
            {cueListCandidates.map((c) => (
              <option key={c.sceneId} value={c.sceneId}>
                {c.name} {c.isManualGo ? "(GO)" : "(Seq)"}
              </option>
            ))}
          </select>
          {loadedCueList && (
            <span
              data-testid="cue-list-counter"
              className="font-mono text-[11px] text-mist px-1.5"
            >
              {curIdx !== null && curIdx !== undefined
                ? `Cue ${curIdx + 1} / ${totalSteps}`
                : `Ready (${totalSteps})`}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="cue-list-back-btn"
            disabled={!loadedCueList || totalSteps === 0}
            onClick={(e) => {
              e.currentTarget.blur();
              if (keyMappingActive) {
                onSelectKeyTarget("cue:back");
                return;
              }
              if (midiMappingActive) {
                onSelectMidiTarget({ type: "cue_back" });
                return;
              }
              void cueListBack();
            }}
            className={`h-8 inline-flex items-center justify-center gap-1 rounded border px-3 font-mono text-xs font-semibold transition-colors disabled:opacity-40 ${
              (keyMappingActive && selectedMappingTarget === "cue:back") ||
              (midiMappingActive && midiLearnTarget?.type === "cue_back")
                ? "border-ember bg-ember/20 text-frost ring-2 ring-ember"
                : "border-steel bg-ink text-mist hover:border-ember hover:text-frost"
            }`}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            BACK
            {backKeyBind && (
              <span className="ml-1 px-1 rounded bg-pitch text-[9px] text-frost">
                {backKeyBind.toUpperCase()}
              </span>
            )}
          </button>

          <button
            type="button"
            data-testid="cue-list-go-btn"
            disabled={!loadedCueList || totalSteps === 0}
            onClick={(e) => {
              e.currentTarget.blur();
              if (keyMappingActive) {
                onSelectKeyTarget("cue:go");
                return;
              }
              if (midiMappingActive) {
                onSelectMidiTarget({ type: "cue_go" });
                return;
              }
              void cueListGo();
            }}
            className={`h-8 inline-flex items-center justify-center gap-1.5 rounded border px-4 font-mono text-xs font-bold transition-colors disabled:opacity-40 ${
              (keyMappingActive && selectedMappingTarget === "cue:go") ||
              (midiMappingActive && midiLearnTarget?.type === "cue_go")
                ? "border-frost bg-ember text-void ring-2 ring-frost"
                : "border-ember bg-ember text-void hover:bg-burnt"
            }`}
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            GO (Space)
            {goKeyBind && (
              <span className="ml-1 px-1 rounded bg-void/30 text-[9px] text-void">
                {goKeyBind.toUpperCase()}
              </span>
            )}
          </button>

          <button
            type="button"
            data-testid="cue-list-stop-btn"
            disabled={curIdx === null || curIdx === undefined}
            onClick={(e) => {
              e.currentTarget.blur();
              void cueListStop();
            }}
            className="h-8 inline-flex items-center justify-center gap-1 rounded border border-steel bg-ink px-2.5 font-mono text-xs text-mist hover:border-signal hover:text-signal disabled:opacity-40"
          >
            <Square className="w-3 h-3 fill-current" />
            STOP
          </button>
        </div>
      </div>

      {/* Cue Table */}
      <ScrollArea className="flex-1 min-h-0 rounded border border-steel/70 bg-pitch">
        {!loadedCueList ? (
          <div className="h-full flex items-center justify-center p-6 font-mono text-xs text-fog">
            No Cue List loaded. Create a Sequence with Manual (GO) mode in Studio.
          </div>
        ) : loadedCueList.steps.length === 0 ? (
          <div className="h-full flex items-center justify-center p-6 font-mono text-xs text-fog">
            Cue List has no steps yet.
          </div>
        ) : (
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-steel/60 bg-slate-dark font-mono text-[10px] uppercase tracking-wider text-fog">
                <th className="py-1.5 px-2.5 w-12">#</th>
                <th className="py-1.5 px-2.5">Cue Scene</th>
                <th className="py-1.5 px-2.5">Note</th>
                <th className="py-1.5 px-2.5 w-20 text-right">Fade</th>
                <th className="py-1.5 px-2.5 w-20 text-right">Status</th>
              </tr>
            </thead>
            <tbody>
              {loadedCueList.steps.map((step, idx) => {
                const isActive = curIdx === idx;
                const isNext = nextIdx === idx;
                const scName = sceneNameById.get(step.scene_id) ?? step.scene_id;
                return (
                  <tr
                    key={`${idx}-${step.scene_id}`}
                    data-testid={`cue-list-row-${idx}`}
                    onClick={() => void cueListJump(idx)}
                    className={`cursor-pointer border-b border-steel/30 transition-colors ${
                      isActive
                        ? "bg-ember/20 text-frost"
                        : isNext
                          ? "bg-cobalt/15 text-mist hover:bg-cobalt/25"
                          : "text-mist hover:bg-ink/80"
                    }`}
                  >
                    <td className="py-2 px-2.5 font-mono text-xs font-semibold">
                      {idx + 1}
                    </td>
                    <td className="py-2 px-2.5 font-sans text-xs font-medium">
                      {scName}
                    </td>
                    <td className="py-2 px-2.5 font-sans text-xs text-fog">
                      {step.note || "—"}
                    </td>
                    <td className="py-2 px-2.5 font-mono text-[11px] text-right">
                      {step.fade_sec.toFixed(1)}s
                    </td>
                    <td className="py-2 px-2.5 font-mono text-[10px] text-right">
                      {isActive ? (
                        <span className="px-1.5 py-0.5 rounded bg-ember text-void font-bold">
                          LIVE
                        </span>
                      ) : isNext ? (
                        <span className="px-1.5 py-0.5 rounded border border-cobalt text-frost">
                          NEXT
                        </span>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </ScrollArea>
    </div>
  );
}
