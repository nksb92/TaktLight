import { useRef } from "react";
import { evaluateAudioMeterPreviewBars } from "../../lib/fxPreviewLogic";
import { type OrderRuleStr } from "../../lib/patchLogic";
import { useTaktStore } from "../../store/useTaktStore";
import { NumericSlider } from "../NumericSlider";
import { Switch } from "../Switch";
import type { SceneFxEditorApi } from "./useSceneFxEditor";
import { useLiveFxRaf } from "./useLiveFxRaf";

const METER_BAR_COUNT = 16;

export function AudioMeterInspector({ editor }: { editor: SceneFxEditorApi }) {
  const {
    showState,
    selectedSceneId,
    selectedScene,
    selectedScenePrimaryBlock,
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

  const liveAudioEnabled = useTaktStore((s) => s.liveAudioConfig.enabled);
  const barRefs = useRef<Array<HTMLDivElement | null>>([]);
  const peakRefs = useRef<Array<HTMLDivElement | null>>([]);
  const peakLevelsRef = useRef<number[]>(new Array(METER_BAR_COUNT).fill(0));
  const lastPerfMsRef = useRef<number>(0);
  const sourceBadgeRef = useRef<HTMLSpanElement | null>(null);
  const isVisible = activeSubmenu === "audio_meter";

  const selectedPalette =
    showState.color_palettes.find((p) => p.id === fxPaletteRef) ??
    showState.color_palettes[0] ??
    null;

  const { isLivePlaying } = useLiveFxRaf(
    {
      enabled: isVisible,
      alwaysAnimate: liveAudioEnabled,
      selectedSceneId,
      selectedScene: selectedScene ?? null,
      selectedBlock: selectedScenePrimaryBlock ?? null,
    },
    (clock, nowPerfMs) => {
      const st = useTaktStore.getState();
      const dtSec =
        lastPerfMsRef.current > 0
          ? Math.max(0, Math.min(0.1, (nowPerfMs - lastPerfMsRef.current) / 1000))
          : 0.016;
      lastPerfMsRef.current = nowPerfMs;

      const { bars, activeSourceLabel } = evaluateAudioMeterPreviewBars({
        barCount: METER_BAR_COUNT,
        playing: clock.playing,
        bBlock: clock.bBlock,
        source: fxAudioSource,
        colorMode: fxAudioColorMode,
        colorHex: fxAudioColorHex,
        palette: selectedPalette,
        sensitivity: fxAudioSensitivity,
        studioPreview: fxAudioStudioPreview,
        order: fxOrder,
        liveAudioConfig: st.liveAudioConfig,
        liveAudioMetrics: st.liveAudioMetrics,
      });

      if (sourceBadgeRef.current) {
        sourceBadgeRef.current.textContent = activeSourceLabel;
      }

      const peaks = peakLevelsRef.current;
      const decay = dtSec * 0.85;
      for (let i = 0; i < METER_BAR_COUNT; i++) {
        const sample = bars[i];
        const barEl = barRefs.current[i];
        const peakEl = peakRefs.current[i];
        const lvl = sample ? (sample.lit ? sample.level : 0.05) : 0.05;
        if (sample && sample.lit && sample.level > peaks[i]) {
          peaks[i] = sample.level;
        } else {
          peaks[i] = Math.max(0, peaks[i] - decay);
        }

        if (barEl && sample) {
          barEl.style.height = `${Math.round(lvl * 100)}%`;
          barEl.style.backgroundColor = sample.lit
            ? sample.colorCss
            : "rgba(74, 90, 106, 0.3)";
          barEl.dataset.lit = sample.lit ? "true" : "false";
        }
        if (peakEl) {
          const showPeak = fxAudioPeakHold && peaks[i] > 0.08;
          peakEl.style.opacity = showPeak ? "1" : "0";
          peakEl.style.bottom = `${Math.min(96, Math.round(peaks[i] * 100))}%`;
        }
      }
    },
  );

  return (
    <>
                        {activeSubmenu === "audio_meter" && (
                          <div
                            data-testid="audio-meter-fx-inspector"
                            className="bg-pitch border border-steel rounded p-2.5 flex flex-col gap-2 font-mono text-[10px]"
                          >
                            <div
                              data-testid="audio-meter-live-preview"
                              data-live={
                                isLivePlaying || liveAudioEnabled
                                  ? "true"
                                  : "false"
                              }
                              className="bg-void border border-steel/60 rounded p-1.5 flex flex-col gap-1"
                            >
                              <div className="flex items-center justify-between gap-1 text-[9px]">
                                <span className="text-fog uppercase tracking-wider">
                                  {fxAudioSource === "spectrum"
                                    ? "Spectrum Preview"
                                    : "Meter Preview"}
                                </span>
                                <span
                                  ref={sourceBadgeRef}
                                  data-testid="audio-meter-live-badge"
                                  className={`h-4 px-1.5 rounded border inline-flex items-center ${
                                    liveAudioEnabled ||
                                    (isLivePlaying && fxAudioStudioPreview)
                                      ? "bg-ember/20 border-ember/60 text-frost"
                                      : "bg-ink border-steel/60 text-fog"
                                  }`}
                                >
                                  {liveAudioEnabled
                                    ? "LIVE AUDIO"
                                    : isLivePlaying && fxAudioStudioPreview
                                      ? "BEAT SIM"
                                      : "SILENT"}
                                </span>
                              </div>
                              <div className="h-11 flex items-end gap-0.5 pt-1">
                                {Array.from({ length: METER_BAR_COUNT }).map(
                                  (_, idx) => (
                                    <div
                                      key={idx}
                                      className="relative flex-1 h-full flex items-end bg-ink/50 rounded-xs overflow-hidden"
                                    >
                                      <div
                                        ref={(node) => {
                                          barRefs.current[idx] = node;
                                        }}
                                        data-testid={`audio-meter-bar-${idx}`}
                                        data-lit="false"
                                        className="w-full rounded-t-xs"
                                        style={{
                                          height: "5%",
                                          backgroundColor:
                                            "rgba(74, 90, 106, 0.3)",
                                        }}
                                      />
                                      <div
                                        ref={(node) => {
                                          peakRefs.current[idx] = node;
                                        }}
                                        className="absolute left-0 right-0 h-0.5 bg-frost pointer-events-none"
                                        style={{ bottom: "0%", opacity: 0 }}
                                      />
                                    </div>
                                  ),
                                )}
                              </div>
                            </div>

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
