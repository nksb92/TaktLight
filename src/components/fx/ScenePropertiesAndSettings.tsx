import {
Copy,
RotateCcw,
Trash2,
Zap
} from "lucide-react";
import {
type DurationUnit
} from "../../lib/mixerLogic";
import { useTaktStore } from "../../store/useTaktStore";
import type { SceneFxEditorApi } from "./useSceneFxEditor";


export function ScenePropertiesAndSettings({ editor }: { editor: SceneFxEditorApi }) {
  const {
    showState,
    flashSceneIds,
    keyBindings,
    derivedMidiBindings,
    upsertFxBlock,
    upsertScene,
    deleteScene,
    duplicateScene,
    toggleSceneFlashMode,
    inspectorRailTab,
    selectedScene,
    selectedScenePrimaryBlock,
    allBanks,
  } = editor;

  return (
    <>
                {/* RAIL TAB 2: SCENE PROPERTIES */}
                {selectedScene && inspectorRailTab === "properties" && (
                  <div className="bg-pitch border border-steel rounded p-2.5 flex flex-col gap-2 font-mono text-[10px]">
                    <label className="flex flex-col gap-0.5">
                      <span className="text-fog">Scene Name</span>
                      <input
                        aria-label="Inspector Scene Name"
                        type="text"
                        value={selectedScene.name}
                        onChange={(e) =>
                          void upsertScene({
                            ...selectedScene,
                            name: e.target.value,
                          })
                        }
                        className="bg-ink border border-steel rounded px-2 py-1 text-xs font-sans text-frost"
                      />
                    </label>

                    <div className="grid grid-cols-2 gap-1.5">
                      <label className="flex flex-col gap-0.5">
                        <span className="text-fog">Bank</span>
                        <select
                          aria-label="Inspector Scene Bank"
                          value={selectedScene.bank ?? allBanks[0]}
                          onChange={(e) =>
                            void upsertScene({
                              ...selectedScene,
                              bank: e.target.value || allBanks[0],
                            })
                          }
                          className="bg-ink border border-steel rounded px-1.5 py-1 text-xs text-frost"
                        >
                          {allBanks.map((b) => (
                            <option key={b} value={b}>
                              {b}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="flex flex-col gap-0.5">
                        <span className="text-fog">Fade</span>
                        <select
                          aria-label="Inspector Fade Sec"
                          value={String(selectedScene.fade_in_sec)}
                          onChange={(e) => {
                            const sec = Number(e.target.value) || 0;
                            void upsertScene({
                              ...selectedScene,
                              fade_in_sec: sec,
                              fade_out_sec: sec,
                            });
                          }}
                          className="bg-ink border border-steel rounded px-1.5 py-1 text-xs text-frost"
                        >
                          <option value="0">0s Snap</option>
                          <option value="0.5">0.5s</option>
                          <option value="1">1s</option>
                          <option value="2">2s</option>
                        </select>
                      </label>
                    </div>

                    {(() => {
                      const curDurVal = selectedScene.duration_value ?? 4;
                      const curDurUnit: DurationUnit =
                        selectedScene.duration_unit ?? "beats";
                      const applyDuration = (
                        val?: number,
                        unit?: DurationUnit,
                      ) => {
                        const latestScene =
                          useTaktStore
                            .getState()
                            .showState.scenes.find(
                              (s) => s.id === selectedScene.id,
                            ) ?? selectedScene;
                        const nextUnit: DurationUnit =
                          unit ?? latestScene.duration_unit ?? "beats";
                        const rawNextVal =
                          val ?? latestScene.duration_value ?? 4;
                        const nextVal =
                          nextUnit === "beats"
                            ? Math.max(1, Math.round(rawNextVal))
                            : Math.max(0.1, rawNextVal);
                        void upsertScene({
                          ...latestScene,
                          duration_value: nextVal,
                          duration_unit: nextUnit,
                        });
                        const blkRefId = latestScene.block_refs[0];
                        const latestBlock = blkRefId
                          ? useTaktStore
                              .getState()
                              .showState.fx_library.find(
                                (b) => b.id === blkRefId,
                              )
                          : selectedScenePrimaryBlock;
                        if (latestBlock) {
                          void upsertFxBlock({
                            ...latestBlock,
                            duration_beats:
                              nextUnit === "beats"
                                ? nextVal
                                : latestBlock.duration_beats,
                            duration_sec:
                              nextUnit === "seconds" ? nextVal : null,
                          });
                        }
                      };
                      if (selectedScene.timeline_ref) {
                        const linkedTl = showState.timelines.find(
                          (t) => t.id === selectedScene.timeline_ref,
                        );
                        const dynLen = linkedTl
                          ? linkedTl.tracks.reduce(
                              (acc, tr) =>
                                Math.max(
                                  acc,
                                  ...tr.clips.map((c) => c.start_sec + c.duration_sec),
                                ),
                              0,
                            )
                          : 0;
                        return (
                          <div className="flex flex-col gap-1">
                            <span className="text-fog">Duration</span>
                            <div
                              data-testid="timeline-dynamic-duration-readout"
                              className="bg-ink border border-steel/70 rounded px-2 py-1 text-xs text-mist"
                              title="Timeline length is calculated dynamically from the end of its last clip"
                            >
                              Dynamic ({dynLen.toFixed(1)}s)
                            </div>
                          </div>
                        );
                      }
                      return (
                        <div className="flex flex-col gap-1">
                          <span className="text-fog">Duration</span>
                          <div className="flex items-center gap-1">
                            <input
                              aria-label="Scene Duration Value"
                              data-testid="scene-duration-input"
                              type="number"
                              min={curDurUnit === "beats" ? 1 : 0.1}
                              step={curDurUnit === "beats" ? 1 : 0.1}
                              value={
                                curDurUnit === "beats"
                                  ? Math.max(1, Math.round(curDurVal))
                                  : curDurVal
                              }
                              onChange={(e) => {
                                const parsed = Number(e.target.value);
                                if (!Number.isNaN(parsed) && parsed > 0) {
                                  applyDuration(parsed, undefined);
                                }
                              }}
                              className="h-7 w-16 bg-ink border border-steel rounded px-1.5 text-xs text-frost"
                            />
                            <button
                              type="button"
                              data-testid="scene-duration-unit-beats"
                              aria-pressed={curDurUnit === "beats"}
                              onClick={() => applyDuration(undefined, "beats")}
                              className={`h-7 inline-flex items-center justify-center px-2 rounded border text-[10px] font-semibold ${
                                curDurUnit === "beats"
                                  ? "bg-cobalt text-frost border-cobalt"
                                  : "bg-ink border-steel text-fog hover:text-mist"
                              }`}
                            >
                              Beats
                            </button>
                            <button
                              type="button"
                              data-testid="scene-duration-unit-seconds"
                              aria-pressed={curDurUnit === "seconds"}
                              onClick={() =>
                                applyDuration(undefined, "seconds")
                              }
                              className={`h-7 inline-flex items-center justify-center px-2 rounded border text-[10px] font-semibold ${
                                curDurUnit === "seconds"
                                  ? "bg-cobalt text-frost border-cobalt"
                                  : "bg-ink border-steel text-fog hover:text-mist"
                              }`}
                            >
                              Sec
                            </button>
                            <button
                              type="button"
                              data-testid="scene-duration-reset"
                              aria-label="Reset Scene Duration"
                              title="Reset to 4 Beats"
                              onClick={() => applyDuration(4, "beats")}
                              className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-ink text-fog hover:text-amber-400"
                            >
                              <RotateCcw className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })()}

                    <div className="flex flex-col gap-0.5 justify-end">
                      <button
                        type="button"
                        data-testid={`toggle-flash-${selectedScene.id}`}
                        aria-pressed={Boolean(flashSceneIds[selectedScene.id])}
                        onClick={() => toggleSceneFlashMode(selectedScene.id)}
                        className={`h-7 px-2 rounded border text-xs font-semibold inline-flex items-center justify-center gap-1 ${
                          flashSceneIds[selectedScene.id]
                            ? "bg-amber-500/25 border-amber-500 text-amber-300"
                            : "bg-ink border-steel text-fog hover:text-mist"
                        }`}
                      >
                        <Zap className="w-3 h-3" />
                        <span>Flash Mode</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* RAIL TAB 3: SETTINGS */}
                {selectedScene && inspectorRailTab === "settings" && (
                  <div className="bg-pitch border border-steel rounded p-2.5 flex flex-col gap-2 font-mono text-[10px]">
                    <div className="flex items-center justify-between text-fog">
                      <span>Key Trigger</span>
                      <span className="text-frost">
                        {keyBindings[selectedScene.id] ?? "None"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-fog">
                      <span>MIDI Trigger</span>
                      <span className="text-frost">
                        {derivedMidiBindings[selectedScene.id] ?? "None"}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 pt-2 border-t border-steel/60">
                      <button
                        type="button"
                        onClick={() => void duplicateScene(selectedScene.id)}
                        className="flex-1 h-7 inline-flex items-center justify-center gap-1 rounded bg-ink border border-steel text-mist hover:border-cobalt"
                      >
                        <Copy className="w-3 h-3" />
                        <span>Duplicate</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteScene(selectedScene.id)}
                        className="flex-1 h-7 inline-flex items-center justify-center gap-1 rounded bg-ink border border-steel text-signal hover:border-signal"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Delete</span>
                      </button>
                    </div>
                  </div>
                )}
    </>
  );
}
