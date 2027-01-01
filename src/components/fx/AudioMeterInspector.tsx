import { type OrderRuleStr } from "../../lib/patchLogic";
import { NumericSlider } from "../NumericSlider";
import { Switch } from "../Switch";
import type { SceneFxEditorApi } from "./useSceneFxEditor";


export function AudioMeterInspector({ editor }: { editor: SceneFxEditorApi }) {
  const {
    showState,
    fxAudioSource,
    setFxAudioSource,
    fxAudioColorMode,
    setFxAudioColorMode,
    fxAudioColorHex,
    setFxAudioColorHex,
    fxAudioSensitivity,
    setFxAudioSensitivity,
    fxAudioPeakHold,
    setFxAudioPeakHold,
    fxAudioStudioPreview,
    setFxAudioStudioPreview,
    fxPaletteRef,
    setFxPaletteRef,
    fxOrder,
    setFxOrder,
    activeSubmenu,
    syncSelectedSceneBlock,
  } = editor;

  return (
    <>
                        {activeSubmenu === "audio_meter" && (
                          <div
                            data-testid="audio-meter-fx-inspector"
                            className="bg-pitch border border-steel rounded p-2.5 flex flex-col gap-2 font-mono text-[10px]"
                          >
                            <label className="flex flex-col gap-0.5">
                              <span className="text-fog">Audio Source</span>
                              <select
                                aria-label="Audio Meter Source"
                                data-testid="audio-meter-source-select"
                                value={fxAudioSource}
                                onChange={(e) => {
                                  const src = e.target.value;
                                  setFxAudioSource(src);
                                  void syncSelectedSceneBlock({
                                    kind: "audio_meter",
                                    audioSource: src,
                                  });
                                }}
                                className="h-7 bg-ink border border-steel rounded px-1.5 text-xs text-frost"
                              >
                                <option value="bass">Bass (Sub/Kick)</option>
                                <option value="rms">Full (RMS)</option>
                                <option value="mid">Mid</option>
                                <option value="high">High (Treble)</option>
                                <option value="spectrum">Spectrum (24-Band)</option>
                              </select>
                            </label>

                            <label className="flex flex-col gap-0.5">
                              <span className="text-fog">Color Mode</span>
                              <select
                                aria-label="Audio Meter Color Mode"
                                data-testid="audio-meter-color-mode-select"
                                value={fxAudioColorMode}
                                onChange={(e) => {
                                  const cm = e.target.value;
                                  setFxAudioColorMode(cm);
                                  void syncSelectedSceneBlock({
                                    kind: "audio_meter",
                                    audioColorMode: cm,
                                  });
                                }}
                                className="h-7 bg-ink border border-steel rounded px-1.5 text-xs text-frost"
                              >
                                <option value="classic_vu">Classic VU (G/Y/R)</option>
                                <option value="single_color">Single Color</option>
                                <option value="palette">Palette</option>
                              </select>
                            </label>

                            {fxAudioColorMode === "single_color" && (
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-fog">Meter Color</span>
                                <input
                                  type="color"
                                  aria-label="Audio Meter Single Color"
                                  data-testid="audio-meter-single-color-input"
                                  value={fxAudioColorHex || "#00FF88"}
                                  onChange={(e) => {
                                    const hex = e.target.value.toUpperCase();
                                    setFxAudioColorHex(hex);
                                    void syncSelectedSceneBlock({
                                      kind: "audio_meter",
                                      audioColorHex: hex,
                                    });
                                  }}
                                  className="w-6 h-6 bg-transparent border border-steel rounded cursor-pointer"
                                />
                              </div>
                            )}

                            {fxAudioColorMode === "palette" && (
                              <label className="flex flex-col gap-0.5">
                                <span className="text-fog">Palette</span>
                                <select
                                  aria-label="Audio Meter Palette"
                                  value={fxPaletteRef}
                                  onChange={(e) => {
                                    setFxPaletteRef(e.target.value);
                                    void syncSelectedSceneBlock({
                                      kind: "audio_meter",
                                      paletteRef: e.target.value,
                                    });
                                  }}
                                  className="h-7 bg-ink border border-steel rounded px-1.5 text-xs text-frost"
                                >
                                  {showState.color_palettes.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {p.name}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            )}

                            <NumericSlider
                              layout="stacked"
                              label="Sensitivity"
                              ariaLabel="Audio Meter Sensitivity"
                              value={fxAudioSensitivity}
                              defaultValue={1}
                              min={0.2}
                              max={4}
                              step={0.1}
                              unit="×"
                              precision={1}
                              onChange={(v) => {
                                setFxAudioSensitivity(v);
                                void syncSelectedSceneBlock({
                                  kind: "audio_meter",
                                  audioSensitivity: v,
                                });
                              }}
                            />

                            <div className="flex items-center justify-between gap-2">
                              <span className="text-fog">Peak Hold</span>
                              <Switch
                                testId="audio-meter-peak-hold-toggle"
                                ariaLabel="Audio Meter Peak Hold"
                                checked={fxAudioPeakHold}
                                onChange={(ph) => {
                                  setFxAudioPeakHold(ph);
                                  void syncSelectedSceneBlock({
                                    kind: "audio_meter",
                                    audioPeakHold: ph,
                                  });
                                }}
                              />
                            </div>

                            <div className="flex items-center justify-between gap-2">
                              <span className="text-fog">Studio Beat Preview</span>
                              <Switch
                                testId="audio-meter-studio-preview-toggle"
                                ariaLabel="Audio Meter Studio Preview"
                                checked={fxAudioStudioPreview}
                                onChange={(sp) => {
                                  setFxAudioStudioPreview(sp);
                                  void syncSelectedSceneBlock({
                                    kind: "audio_meter",
                                    audioStudioPreview: sp,
                                  });
                                }}
                              />
                            </div>

                            <label className="flex items-center justify-between gap-2 pt-1 border-t border-steel/60">
                              <span className="text-fog">Order</span>
                              <select
                                aria-label="Audio Meter Order"
                                data-testid="audio-meter-order-select"
                                value={fxOrder}
                                onChange={(e) => {
                                  const ord = e.target.value as OrderRuleStr;
                                  setFxOrder(ord);
                                  void syncSelectedSceneBlock({
                                    kind: "audio_meter",
                                    order: ord,
                                  });
                                }}
                                className="h-6 bg-ink border border-steel rounded px-1.5 text-[10px] text-frost"
                              >
                                <option value="linear">1→N Forward</option>
                                <option value="reverse">N→1 Reverse</option>
                                <option value="center_out">Center Out</option>
                                <option value="mirror">Mirror</option>
                                <option value="odd_even">Odd / Even</option>
                                <option value="blocks(2)">Blocks (2)</option>
                              </select>
                            </label>
                          </div>
                        )}

    </>
  );
}
