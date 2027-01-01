import {
ArrowDown,
ArrowUp,
Copy,
Pencil,
Trash2
} from "lucide-react";
import { useState } from "react";
import {
computeSceneSequenceDurationSec,
type DurationUnit,
type SequencePlaybackMode
} from "../../lib/mixerLogic";
import { useTaktStore } from "../../store/useTaktStore";
import { Switch } from "../Switch";
import {
ContextMenu,
ContextMenuItem,
ContextMenuSeparator,
} from "../ui";
import type { SceneFxEditorApi } from "./useSceneFxEditor";


export function SceneSequenceEditor({ editor }: { editor: SceneFxEditorApi }) {
  const {
    showState,
    liveBpm,
    draggingSceneId,
    seqDefaultUnit,
    setSeqDefaultUnit,
    seqDefaultDuration,
    setSeqDefaultDuration,
    seqDefaultFadeSec,
    setSeqDefaultFadeSec,
    fxSeqPlaybackMode,
    fxSeqRandomNextScene,
    fxSeqClearColorMixOnGo,
    fxSeqSteps,
    seqDropNotice,
    seqAddSceneId,
    setSeqAddSceneId,
    selectedScene,
    selectedScenePrimaryBlock,
    activeSubmenu,
    commitSequenceSteps,
    addSceneStepToSequence,
    getScenePaletteColors,
  } = editor;

  const [seqCtxMenu, setSeqCtxMenu] = useState<{
    stepIdx: number;
    x: number;
    y: number;
  } | null>(null);

  return (
    <>
                        {activeSubmenu === "scene_sequence" && (
                          <div
                            data-testid="scene-sequence-editor"
                            className="bg-pitch border border-steel rounded p-2 flex flex-col gap-2 font-mono text-[10px]"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <label className="flex items-center gap-1.5 flex-1 min-w-0">
                                <span className="text-fog shrink-0">Mode</span>
                                <select
                                  aria-label="Sequence Playback Mode"
                                  data-testid="seq-playback-mode-select"
                                  value={fxSeqPlaybackMode}
                                  onChange={(e) => {
                                    const mode = e.target
                                      .value as SequencePlaybackMode;
                                    void commitSequenceSteps(fxSeqSteps, mode);
                                  }}
                                  className="flex-1 min-w-0 bg-ink border border-steel rounded px-1.5 py-0.5 text-xs text-frost"
                                >
                                  <option value="loop">Loop</option>
                                  <option value="one_shot">One-Shot</option>
                                  <option value="bounce">Bounce</option>
                                  <option value="random">Random (Seeded)</option>
                                  <option value="manual_go">Manual Cue List (GO)</option>
                                </select>
                              </label>
                              <span
                                data-testid="seq-total-duration"
                                className="text-fog shrink-0"
                              >
                                {computeSceneSequenceDurationSec(
                                  fxSeqSteps,
                                  liveBpm || showState.bpm || 120,
                                ).toFixed(2)}
                                s
                              </span>
                            </div>

                            {fxSeqPlaybackMode === "manual_go" && (
                              <div className="flex items-center justify-between gap-2 text-[9px] text-mist px-1">
                                <span>Clear Color Mix overrides on GO</span>
                                <Switch
                                  checked={fxSeqClearColorMixOnGo}
                                  testId="seq-clear-color-mix-on-go-toggle"
                                  ariaLabel="Clear Color Mix overrides on GO"
                                  onChange={(checked) =>
                                    void commitSequenceSteps(
                                      fxSeqSteps,
                                      fxSeqPlaybackMode,
                                      undefined,
                                      fxSeqRandomNextScene,
                                      checked,
                                    )
                                  }
                                />
                              </div>
                            )}

                            {fxSeqPlaybackMode === "one_shot" && (
                              <div className="flex items-center justify-between gap-2 text-[9px] text-mist px-1">
                                <span>Random next scene on completion</span>
                                <Switch
                                  checked={fxSeqRandomNextScene}
                                  testId="seq-random-next-scene-toggle"
                                  ariaLabel="Random next scene on completion"
                                  onChange={(checked) =>
                                    void commitSequenceSteps(
                                      fxSeqSteps,
                                      fxSeqPlaybackMode,
                                      undefined,
                                      checked,
                                    )
                                  }
                                />
                              </div>
                            )}

                            {/* Sequence-Level Timing Defaults (Beats / Seconds + Default Dur/Fade) */}
                            <div
                              data-testid="seq-defaults-bar"
                              className="rounded border border-steel/70 bg-slate-dark px-2 py-1.5 flex flex-wrap items-center justify-between gap-1.5"
                            >
                              <div className="inline-flex rounded border border-steel bg-ink overflow-hidden text-[9px]">
                                <button
                                  type="button"
                                  data-testid="seq-unit-beats-btn"
                                  aria-pressed={seqDefaultUnit === "beats"}
                                  onClick={() => setSeqDefaultUnit("beats")}
                                  className={`px-1.5 py-0.5 ${
                                    seqDefaultUnit === "beats"
                                      ? "bg-ember/25 text-frost font-semibold"
                                      : "text-fog hover:text-mist"
                                  }`}
                                >
                                  Beats
                                </button>
                                <button
                                  type="button"
                                  data-testid="seq-unit-seconds-btn"
                                  aria-pressed={seqDefaultUnit === "seconds"}
                                  onClick={() => setSeqDefaultUnit("seconds")}
                                  className={`px-1.5 py-0.5 border-l border-steel ${
                                    seqDefaultUnit === "seconds"
                                      ? "bg-ember/25 text-frost font-semibold"
                                      : "text-fog hover:text-mist"
                                  }`}
                                >
                                  Seconds
                                </button>
                              </div>
                              <label className="flex items-center gap-1 text-[9px] text-fog">
                                <span>Dur</span>
                                <input
                                  type="number"
                                  aria-label="Default Step Duration"
                                  min={0.25}
                                  step={0.5}
                                  value={seqDefaultDuration}
                                  onChange={(e) =>
                                    setSeqDefaultDuration(
                                      Math.max(0.25, Number(e.target.value) || 4),
                                    )
                                  }
                                  className="w-11 bg-ink border border-steel rounded px-1 py-0.5 text-[10px] text-frost"
                                />
                              </label>
                              <label className="flex items-center gap-1 text-[9px] text-fog">
                                <span>Fade</span>
                                <input
                                  type="number"
                                  aria-label="Default Step Fade"
                                  min={0}
                                  step={0.1}
                                  value={seqDefaultFadeSec}
                                  onChange={(e) =>
                                    setSeqDefaultFadeSec(
                                      Math.max(0, Number(e.target.value) || 0),
                                    )
                                  }
                                  className="w-11 bg-ink border border-steel rounded px-1 py-0.5 text-[10px] text-frost"
                                />
                              </label>
                              {fxSeqSteps.length > 0 && (
                                <button
                                  type="button"
                                  data-testid="seq-apply-defaults-btn"
                                  onClick={() =>
                                    void commitSequenceSteps(
                                      fxSeqSteps.map((st) => ({
                                        ...st,
                                        duration_unit: seqDefaultUnit,
                                        duration_value: seqDefaultDuration,
                                        fade_sec: seqDefaultFadeSec,
                                      })),
                                      fxSeqPlaybackMode,
                                    )
                                  }
                                  className="px-1.5 py-0.5 rounded border border-steel bg-ink text-mist hover:border-ember text-[9px]"
                                >
                                  Apply All
                                </button>
                              )}
                            </div>

                            {seqDropNotice && (
                              <div
                                data-testid="seq-drop-notice"
                                className="px-2 py-1 rounded bg-signal/15 border border-signal/60 text-signal text-[10px]"
                              >
                                {seqDropNotice}
                              </div>
                            )}

                            {/* Drag-and-Drop Dropzone */}
                            <div
                              data-scene-sequence-dropzone="true"
                              data-target-block-id={
                                selectedScenePrimaryBlock?.id ?? ""
                              }
                              data-testid="scene-sequence-dropzone"
                              onDragOver={(e) => {
                                e.preventDefault();
                              }}
                              onDrop={(e) => {
                                e.preventDefault();
                                const sid =
                                  e.dataTransfer.getData("text/takt-scene") ||
                                  e.dataTransfer.getData("text/plain");
                                if (sid) {
                                  void addSceneStepToSequence(
                                    sid,
                                    selectedScenePrimaryBlock?.id,
                                  );
                                }
                              }}
                              className={`rounded border border-dashed px-2 py-2 text-center transition-colors ${
                                draggingSceneId
                                  ? "border-ember bg-ember/15 text-frost"
                                  : "border-steel/80 bg-ink/60 text-fog"
                              }`}
                            >
                              {draggingSceneId
                                ? "Drop scene here to append step"
                                : "Drag scenes from the Scene List here"}
                            </div>

                            {/* Quick Add Scene Dropdown */}
                            <div className="flex items-center gap-1">
                              <select
                                aria-label="Add Scene to Sequence"
                                data-testid="seq-add-scene-select"
                                value={seqAddSceneId}
                                onChange={(e) =>
                                  setSeqAddSceneId(e.target.value)
                                }
                                className="flex-1 min-w-0 h-7 bg-ink border border-steel rounded px-1.5 text-xs text-frost"
                              >
                                <option value="">Select scene to add…</option>
                                {showState.scenes
                                  .filter(
                                    (s) =>
                                      !s.timeline_ref &&
                                      s.id !== selectedScene?.id,
                                  )
                                  .map((s) => (
                                    <option key={s.id} value={s.id}>
                                      {s.name}
                                    </option>
                                  ))}
                              </select>
                              <button
                                type="button"
                                data-testid="seq-add-scene-btn"
                                disabled={!seqAddSceneId}
                                onClick={() => {
                                  if (!seqAddSceneId) return;
                                  void addSceneStepToSequence(
                                    seqAddSceneId,
                                    selectedScenePrimaryBlock?.id,
                                  );
                                }}
                                className="h-7 inline-flex items-center justify-center px-2.5 rounded bg-ink border border-steel hover:border-ember text-frost disabled:opacity-40"
                              >
                                + Add
                              </button>
                            </div>

                            {/* Ordered Step List */}
                            <div className="flex flex-col gap-1">
                              {fxSeqSteps.length === 0 ? (
                                <div className="text-fog text-center py-2">
                                  No steps yet.
                                </div>
                              ) : (
                                fxSeqSteps.map((step, stepIdx) => {
                                  const refScene = showState.scenes.find(
                                    (s) => s.id === step.scene_id,
                                  );
                                  const swatchColors = refScene
                                    ? getScenePaletteColors(refScene)
                                    : null;
                                  const swatchHex = swatchColors
                                    ? swatchColors[0]
                                    : "#FF5500";
                                  return (
                                    <div
                                      key={`${step.scene_id}-${stepIdx}`}
                                      data-testid={`seq-step-row-${stepIdx}`}
                                      data-scene-sequence-dropzone="true"
                                      data-target-block-id={
                                        selectedScenePrimaryBlock?.id ?? ""
                                      }
                                      data-insert-index={stepIdx}
                                      title="Right-click to Reorder, Duplicate, Jump to Scene, or Remove"
                                      onContextMenu={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        setSeqCtxMenu({
                                          stepIdx,
                                          x: e.clientX,
                                          y: e.clientY,
                                        });
                                      }}
                                      className="bg-ink border border-steel/80 rounded px-1.5 py-1 flex flex-col gap-1"
                                    >
                                      <div className="flex items-center justify-between gap-1">
                                        <div className="flex items-center gap-1.5 min-w-0">
                                          <span className="text-fog shrink-0">
                                            #{stepIdx + 1}
                                          </span>
                                          <span
                                            className="w-2.5 h-2.5 rounded-sm shrink-0 border border-frost/30"
                                            style={{ backgroundColor: swatchHex }}
                                          />
                                          <span className="text-frost truncate font-semibold">
                                            {refScene?.name ?? step.scene_id}
                                          </span>
                                        </div>
                                      </div>

                                      <div className="flex items-center gap-1.5">
                                        <label className="flex items-center gap-1">
                                          <span className="text-fog">Dur</span>
                                          <input
                                            type="number"
                                            min={
                                              step.duration_unit === "beats"
                                                ? 1
                                                : 0.05
                                            }
                                            step={
                                              step.duration_unit === "beats"
                                                ? 1
                                                : 0.25
                                            }
                                            aria-label={`Step ${stepIdx + 1} duration`}
                                            data-testid={`seq-step-duration-${stepIdx}`}
                                            value={
                                              step.duration_unit === "beats"
                                                ? Math.max(
                                                    1,
                                                    Math.round(
                                                      step.duration_value,
                                                    ),
                                                  )
                                                : step.duration_value
                                            }
                                            onChange={(e) => {
                                              const parsed = Number(
                                                e.target.value,
                                              );
                                              const v =
                                                step.duration_unit === "beats"
                                                  ? Math.max(
                                                      1,
                                                      Math.round(parsed || 1),
                                                    )
                                                  : Math.max(
                                                      0.05,
                                                      parsed || 0.05,
                                                    );
                                              const next = fxSeqSteps.map(
                                                (st, i) =>
                                                  i === stepIdx
                                                    ? {
                                                        ...st,
                                                        duration_value: v,
                                                      }
                                                    : st,
                                              );
                                              void commitSequenceSteps(next);
                                            }}
                                            className="w-12 bg-pitch border border-steel rounded px-1 py-0.5 text-[10px] text-frost"
                                          />
                                        </label>
                                        <button
                                          type="button"
                                          data-testid={`seq-step-unit-${stepIdx}`}
                                          onClick={() => {
                                            const nextUnit: DurationUnit =
                                              step.duration_unit === "beats"
                                                ? "seconds"
                                                : "beats";
                                            const next = fxSeqSteps.map(
                                              (st, i) =>
                                                i === stepIdx
                                                  ? {
                                                      ...st,
                                                      duration_unit: nextUnit,
                                                      duration_value:
                                                        nextUnit === "beats"
                                                          ? Math.max(
                                                              1,
                                                              Math.round(
                                                                st.duration_value,
                                                              ),
                                                            )
                                                          : st.duration_value,
                                                    }
                                                  : st,
                                            );
                                            void commitSequenceSteps(next);
                                          }}
                                          className="px-1.5 py-0.5 rounded bg-pitch border border-steel hover:border-ember text-[9px] text-mist"
                                        >
                                          {step.duration_unit === "beats"
                                            ? "beats"
                                            : "sec"}
                                        </button>
                                        <label className="flex items-center gap-1 ml-auto">
                                          <span className="text-fog">Fade</span>
                                          <input
                                            type="number"
                                            min={0}
                                            step={0.1}
                                            aria-label={`Step ${stepIdx + 1} crossfade seconds`}
                                            data-testid={`seq-step-fade-${stepIdx}`}
                                            value={step.fade_sec}
                                            onChange={(e) => {
                                              const v = Math.max(
                                                0,
                                                Number(e.target.value) || 0,
                                              );
                                              const next = fxSeqSteps.map(
                                                (st, i) =>
                                                  i === stepIdx
                                                    ? { ...st, fade_sec: v }
                                                    : st,
                                              );
                                              void commitSequenceSteps(next);
                                            }}
                                            className="w-11 bg-pitch border border-steel rounded px-1 py-0.5 text-[10px] text-frost"
                                          />
                                          <span className="text-fog">s</span>
                                        </label>
                                      </div>
                                      {fxSeqPlaybackMode === "manual_go" && (
                                        <input
                                          type="text"
                                          aria-label={`Step ${stepIdx + 1} cue note`}
                                          data-testid={`seq-step-note-${stepIdx}`}
                                          value={step.note ?? ""}
                                          placeholder="Cue note…"
                                          onChange={(e) => {
                                            const val = e.target.value;
                                            const next = fxSeqSteps.map(
                                              (st, i) =>
                                                i === stepIdx
                                                  ? { ...st, note: val }
                                                  : st,
                                            );
                                            void commitSequenceSteps(next);
                                          }}
                                          className="h-6 w-full mt-1 bg-pitch border border-steel/70 rounded px-1.5 text-[10px] font-sans text-frost placeholder:text-fog/60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember"
                                        />
                                      )}
                                    </div>
                                  );
                                })
                              )}
                            </div>
                            {seqCtxMenu && fxSeqSteps[seqCtxMenu.stepIdx] && (
                              <ContextMenu
                                x={seqCtxMenu.x}
                                y={seqCtxMenu.y}
                                testId={`seq-step-context-menu-${seqCtxMenu.stepIdx}`}
                                onClose={() => setSeqCtxMenu(null)}
                              >
                                <ContextMenuItem
                                  testId={`seq-step-jump-${seqCtxMenu.stepIdx}`}
                                  icon={<Pencil className="w-3.5 h-3.5" />}
                                  onClick={() => {
                                    const st = fxSeqSteps[seqCtxMenu.stepIdx];
                                    setSeqCtxMenu(null);
                                    if (st) {
                                      useTaktStore.setState({
                                        selectedSceneId: st.scene_id,
                                      });
                                    }
                                  }}
                                >
                                  Jump to Child Scene
                                </ContextMenuItem>
                                <ContextMenuItem
                                  testId={`seq-step-duplicate-${seqCtxMenu.stepIdx}`}
                                  icon={<Copy className="w-3.5 h-3.5" />}
                                  onClick={() => {
                                    const i = seqCtxMenu.stepIdx;
                                    setSeqCtxMenu(null);
                                    const target = fxSeqSteps[i];
                                    if (!target) return;
                                    const next = [...fxSeqSteps];
                                    next.splice(i + 1, 0, { ...target });
                                    void commitSequenceSteps(next);
                                  }}
                                >
                                  Duplicate Step
                                </ContextMenuItem>
                                <ContextMenuSeparator />
                                <ContextMenuItem
                                  testId={`seq-step-up-${seqCtxMenu.stepIdx}`}
                                  ariaLabel={`Move step ${seqCtxMenu.stepIdx + 1} up`}
                                  icon={<ArrowUp className="w-3.5 h-3.5" />}
                                  disabled={seqCtxMenu.stepIdx <= 0}
                                  onClick={() => {
                                    const i = seqCtxMenu.stepIdx;
                                    setSeqCtxMenu(null);
                                    if (i <= 0) return;
                                    const next = [...fxSeqSteps];
                                    const [item] = next.splice(i, 1);
                                    next.splice(i - 1, 0, item);
                                    void commitSequenceSteps(next);
                                  }}
                                >
                                  Move Step Up
                                </ContextMenuItem>
                                <ContextMenuItem
                                  testId={`seq-step-down-${seqCtxMenu.stepIdx}`}
                                  ariaLabel={`Move step ${seqCtxMenu.stepIdx + 1} down`}
                                  icon={<ArrowDown className="w-3.5 h-3.5" />}
                                  disabled={
                                    seqCtxMenu.stepIdx >= fxSeqSteps.length - 1
                                  }
                                  onClick={() => {
                                    const i = seqCtxMenu.stepIdx;
                                    setSeqCtxMenu(null);
                                    if (i >= fxSeqSteps.length - 1) return;
                                    const next = [...fxSeqSteps];
                                    const [item] = next.splice(i, 1);
                                    next.splice(i + 1, 0, item);
                                    void commitSequenceSteps(next);
                                  }}
                                >
                                  Move Step Down
                                </ContextMenuItem>
                                <ContextMenuSeparator />
                                <ContextMenuItem
                                  testId={`seq-step-remove-${seqCtxMenu.stepIdx}`}
                                  ariaLabel={`Remove step ${seqCtxMenu.stepIdx + 1}`}
                                  icon={<Trash2 className="w-3.5 h-3.5" />}
                                  danger
                                  onClick={() => {
                                    const i = seqCtxMenu.stepIdx;
                                    setSeqCtxMenu(null);
                                    void commitSequenceSteps(
                                      fxSeqSteps.filter((_, idx) => idx !== i),
                                    );
                                  }}
                                >
                                  Remove Step
                                </ContextMenuItem>
                              </ContextMenu>
                            )}
                          </div>
                        )}
    </>
  );
}
