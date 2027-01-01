import {
Activity,
AudioWaveform,
BarChart3,
Layers,
ListOrdered,
Orbit,
Palette,
Sliders,
Sparkles,
Volume2,
Zap
} from "lucide-react";
import type { SceneFxEditorApi } from "./useSceneFxEditor";


export function FxPickerGrid({ editor }: { editor: SceneFxEditorApi }) {
  const {
    createQuickSceneInBank,
    convertSceneToTimeline,
    setFxPickerMode,
    fxAppendMode,
    setFxAppendMode,
    selectedScene,
    proceduralElements,
    allBanks,
    pickDaslightFxTile,
  } = editor;

  return (
    <>
                      <div className="flex flex-col gap-2 pt-1">
                        <div
                          data-testid="daslight-fx-picker-grid"
                          className="flex flex-col gap-2"
                        >
                          <div className="font-mono text-[9px] uppercase tracking-wider text-fog">
                            FX Generators
                          </div>
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              data-testid="fx-picker-tile-color_mappings"
                              onClick={() =>
                                void pickDaslightFxTile(
                                  "color_mappings",
                                  fxAppendMode,
                                )
                              }
                              className="h-9 rounded bg-ink border border-steel hover:border-ember hover:bg-slate-dark font-mono text-[11px] font-semibold text-frost inline-flex items-center gap-1.5 px-2.5 transition-colors"
                            >
                              <Palette className="w-3.5 h-3.5 text-ember shrink-0" />
                              <span className="truncate">COLOR FX</span>
                            </button>

                            <button
                              type="button"
                              data-testid="fx-picker-tile-mappings"
                              onClick={() =>
                                void pickDaslightFxTile("mappings", fxAppendMode)
                              }
                              className="h-9 rounded bg-ink border border-steel hover:border-ember hover:bg-slate-dark font-mono text-[11px] font-semibold text-frost inline-flex items-center gap-1.5 px-2.5 transition-colors"
                            >
                              <Activity className="w-3.5 h-3.5 text-ember shrink-0" />
                              <span className="truncate">DIMMER WAVE</span>
                            </button>

                            <button
                              type="button"
                              data-testid="fx-picker-tile-chaser_fx"
                              onClick={() =>
                                void pickDaslightFxTile("chaser_fx", fxAppendMode)
                              }
                              className="h-9 rounded bg-ink border border-steel hover:border-ember hover:bg-slate-dark font-mono text-[11px] font-semibold text-frost inline-flex items-center gap-1.5 px-2.5 transition-colors"
                            >
                              <Sparkles className="w-3.5 h-3.5 text-ember shrink-0" />
                              <span className="truncate">STEP CHASER</span>
                            </button>

                            <button
                              type="button"
                              data-testid="fx-picker-tile-value_fx"
                              onClick={() =>
                                void pickDaslightFxTile("value_fx", fxAppendMode)
                              }
                              className="h-9 rounded bg-ink border border-steel hover:border-ember hover:bg-slate-dark font-mono text-[11px] font-semibold text-frost inline-flex items-center gap-1.5 px-2.5 transition-colors"
                            >
                              <BarChart3 className="w-3.5 h-3.5 text-ember shrink-0" />
                              <span className="truncate">DIMMER STEP</span>
                            </button>

                            <button
                              type="button"
                              data-testid="fx-picker-tile-motion_2d"
                              title="Procedural Circle, Figure-8, and Lissajous Pan/Tilt motion for Moving Heads"
                              onClick={() =>
                                void pickDaslightFxTile("motion_2d", fxAppendMode)
                              }
                              className="h-9 rounded bg-ink border border-steel hover:border-ember hover:bg-slate-dark font-mono text-[11px] font-semibold text-frost inline-flex items-center gap-1.5 px-2.5 transition-colors"
                            >
                              <Orbit className="w-3.5 h-3.5 text-ember shrink-0" />
                              <span className="truncate">MOTION 2D</span>
                            </button>

                            <button
                              type="button"
                              data-testid="fx-picker-tile-strobe"
                              title="Dedicated Strobe FX with Software 44 Hz sync, Async Random, and Hardware Shutter opt-in"
                              onClick={() =>
                                void pickDaslightFxTile("strobe", fxAppendMode)
                              }
                              className="h-9 rounded bg-ink border border-steel hover:border-ember hover:bg-slate-dark font-mono text-[11px] font-semibold text-frost inline-flex items-center gap-1.5 px-2.5 transition-colors"
                            >
                              <Zap className="w-3.5 h-3.5 text-ember shrink-0" />
                              <span className="truncate">STROBE</span>
                            </button>

                            <button
                              type="button"
                              data-testid="fx-picker-tile-audio_meter"
                              title="Audio-reactive VU / Bass / 24-Band Spectrum meter FX"
                              onClick={() =>
                                void pickDaslightFxTile(
                                  "audio_meter",
                                  fxAppendMode,
                                )
                              }
                              className="h-9 rounded bg-ink border border-steel hover:border-ember hover:bg-slate-dark font-mono text-[11px] font-semibold text-frost inline-flex items-center gap-1.5 px-2.5 transition-colors"
                            >
                              <Volume2 className="w-3.5 h-3.5 text-ember shrink-0" />
                              <span className="truncate">AUDIO METER</span>
                            </button>

                            <button
                              type="button"
                              data-testid="fx-picker-tile-step_phaser"
                              title="Multi-attribute 2..N step phaser (Dimmer, Color, Pan/Tilt, Beam, Shutter)"
                              onClick={() =>
                                void pickDaslightFxTile(
                                  "step_phaser",
                                  fxAppendMode,
                                )
                              }
                              className="h-9 rounded bg-ink border border-steel hover:border-ember hover:bg-slate-dark font-mono text-[11px] font-semibold text-frost inline-flex items-center gap-1.5 px-2.5 transition-colors"
                            >
                              <Sliders className="w-3.5 h-3.5 text-ember shrink-0" />
                              <span className="truncate">STEP PHASER</span>
                            </button>
                          </div>

                          <div className="border-t border-steel/50 pt-1.5 font-mono text-[9px] uppercase tracking-wider text-fog">
                            Composite Scenes
                          </div>
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              data-testid="fx-picker-tile-scene_sequence"
                              title="Chain existing scenes into a timeline-compatible step sequence"
                              onClick={() =>
                                void pickDaslightFxTile(
                                  "scene_sequence",
                                  fxAppendMode,
                                )
                              }
                              className="h-9 rounded bg-ink border border-steel hover:border-ember hover:bg-slate-dark font-mono text-[11px] font-semibold text-frost inline-flex items-center gap-1.5 px-2.5 transition-colors"
                            >
                              <ListOrdered className="w-3.5 h-3.5 text-ember shrink-0" />
                              <span className="truncate">SEQUENCE</span>
                            </button>

                            <button
                              type="button"
                              data-testid="fx-picker-tile-scene_stack"
                              title="Layer multiple scenes in parallel with isolated bottom-overrides-top LTP"
                              onClick={() =>
                                void pickDaslightFxTile(
                                  "scene_stack",
                                  fxAppendMode,
                                )
                              }
                              className="h-9 rounded bg-ink border border-steel hover:border-ember hover:bg-slate-dark font-mono text-[11px] font-semibold text-frost inline-flex items-center gap-1.5 px-2.5 transition-colors"
                            >
                              <Layers className="w-3.5 h-3.5 text-ember shrink-0" />
                              <span className="truncate">SCENE STACK</span>
                            </button>

                            {!fxAppendMode && (
                              <button
                                type="button"
                                data-testid="fx-picker-tile-timeline"
                                title="Convert this scene into a multi-track audio and lighting Timeline"
                                onClick={() => {
                                  void (async () => {
                                    const sc =
                                      selectedScene ??
                                      (await createQuickSceneInBank(
                                        allBanks[0] ?? "Bank 1",
                                      ));
                                    await convertSceneToTimeline(sc.id);
                                  })();
                                }}
                                className="h-9 rounded bg-ink border border-steel hover:border-ember hover:bg-slate-dark font-mono text-[11px] font-semibold text-frost inline-flex items-center gap-1.5 px-2.5 transition-colors"
                              >
                                <AudioWaveform className="w-3.5 h-3.5 text-ember shrink-0" />
                                <span className="truncate">TIMELINE</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {fxAppendMode && proceduralElements.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setFxAppendMode(false);
                              setFxPickerMode(false);
                            }}
                            className="py-1 rounded border border-steel bg-pitch font-mono text-[10px] text-fog hover:text-frost"
                          >
                            Cancel
                          </button>
                        )}
                      </div>
    </>
  );
}
