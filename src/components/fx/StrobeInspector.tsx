import { useRef } from "react";
import { evaluateStrobePreviewCells } from "../../lib/fxPreviewLogic";
import {
snapSoftwareStrobeHz
} from "../../lib/mixerLogic";
import { NumericSlider } from "../NumericSlider";
import { Switch } from "../Switch";
import type { SceneFxEditorApi } from "./useSceneFxEditor";
import { useLiveFxRaf } from "./useLiveFxRaf";

const STROBE_CELL_COUNT = 8;

export function StrobeInspector({ editor }: { editor: SceneFxEditorApi }) {
  const {
    selectedSceneId,
    selectedScene,
    selectedScenePrimaryBlock,
    fxAmplitude,
    setFxAmplitude,
    fxStrobeMode,
    setFxStrobeMode,
    fxStrobeHardware,
    setFxStrobeHardware,
    fxStrobeRateHz,
    setFxStrobeRateHz,
    fxStrobeDuty,
    setFxStrobeDuty,
    fxStrobeFlashColor,
    setFxStrobeFlashColor,
    activeSubmenu,
    syncSelectedSceneBlock,
  } = editor;

  const cellRefs = useRef<Array<HTMLDivElement | null>>([]);
  const isVisible = activeSubmenu === "strobe";

  const { isLivePlaying, isBlindPreview } = useLiveFxRaf(
    {
      enabled: isVisible,
      selectedSceneId,
      selectedScene: selectedScene ?? null,
      selectedBlock: selectedScenePrimaryBlock ?? null,
    },
    (clock) => {
      const states = evaluateStrobePreviewCells({
        cellCount: STROBE_CELL_COUNT,
        playing: clock.playing,
        tLocal: clock.tLocal,
        bBlock: clock.bBlock,
        rateHz: fxStrobeRateHz,
        duty: fxStrobeDuty,
        mode: fxStrobeMode,
        hardwareShutter: fxStrobeHardware,
      });
      const flashHex = fxStrobeFlashColor || "#FFFFFF";
      const alpha = Math.max(0.15, Math.min(1, fxAmplitude));
      for (let i = 0; i < states.length; i++) {
        const el = cellRefs.current[i];
        if (!el) continue;
        const on = states[i];
        el.dataset.flash = on ? "true" : "false";
        el.style.backgroundColor = on ? flashHex : "#0D1117";
        el.style.opacity = on ? String(alpha) : "0.45";
        el.style.borderColor = on ? "#FF5500" : "rgba(74, 90, 106, 0.6)";
        el.style.boxShadow = on ? `0 0 8px ${flashHex}` : "none";
      }
    },
  );

  return (
    <>
                        {activeSubmenu === "strobe" && (
                          <div
                            data-testid="strobe-fx-inspector"
                            className="bg-pitch border border-steel rounded p-2.5 flex flex-col gap-2.5 font-mono text-[10px]"
                          >
                            <div
                              data-testid="strobe-live-preview"
                              data-live={isLivePlaying ? "true" : "false"}
                              className="bg-void border border-steel/60 rounded p-1.5 flex flex-col gap-1.5"
                            >
                              <div className="flex items-center justify-between gap-1 text-[9px]">
                                <span className="text-fog uppercase tracking-wider">
                                  Flash Preview
                                </span>
                                <span
                                  data-testid="strobe-live-badge"
                                  className={`h-4 px-1.5 rounded border inline-flex items-center ${
                                    isLivePlaying
                                      ? "bg-ember/20 border-ember/60 text-frost"
                                      : "bg-ink border-steel/60 text-fog"
                                  }`}
                                >
                                  {isLivePlaying
                                    ? isBlindPreview
                                      ? "BLIND"
                                      : "LIVE"
                                    : "IDLE"}
                                </span>
                              </div>
                              <div className="flex gap-1">
                                {Array.from({ length: STROBE_CELL_COUNT }).map(
                                  (_, idx) => (
                                    <div
                                      key={idx}
                                      ref={(node) => {
                                        cellRefs.current[idx] = node;
                                      }}
                                      data-testid={`strobe-preview-cell-${idx}`}
                                      data-flash="false"
                                      className="flex-1 h-4 rounded-sm border border-steel/60 bg-pitch"
                                    />
                                  ),
                                )}
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-2">
                              <span className="text-fog">Mode</span>
                              <div className="inline-flex h-7 items-center gap-0.5 px-0.5 rounded border border-steel bg-ink">
                                {(
                                  [
                                    { id: "sync", label: "Sync" },
                                    { id: "async_random", label: "Async Rand" },
                                  ] as const
                                ).map((m) => (
                                  <button
                                    key={m.id}
                                    type="button"
                                    data-testid={`strobe-mode-${m.id}`}
                                    aria-pressed={fxStrobeMode === m.id}
                                    onClick={() => {
                                      setFxStrobeMode(m.id);
                                      void syncSelectedSceneBlock({
                                        kind: "strobe",
                                        strobeMode: m.id,
                                      });
                                    }}
                                    className={`h-5 px-2 rounded inline-flex items-center justify-center transition-colors ${
                                      fxStrobeMode === m.id
                                        ? "bg-ember/25 text-frost font-semibold"
                                        : "text-fog hover:text-mist"
                                    }`}
                                  >
                                    {m.label}
                                  </button>
                                ))}
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-2">
                              <span className="text-fog">Hardware Shutter</span>
                              <Switch
                                testId="strobe-hardware-toggle"
                                ariaLabel="Use Hardware Shutter Channel"
                                checked={fxStrobeHardware}
                                onChange={(hw) => {
                                  setFxStrobeHardware(hw);
                                  void syncSelectedSceneBlock({
                                    kind: "strobe",
                                    strobeHardware: hw,
                                  });
                                }}
                              />
                            </div>

                            <div className="flex flex-col gap-1">
                              <NumericSlider
                                layout="stacked"
                                label="Rate"
                                ariaLabel="Strobe Rate Hz"
                                value={fxStrobeRateHz}
                                defaultValue={8}
                                min={0.5}
                                max={fxStrobeHardware ? 25 : 22}
                                step={0.5}
                                unit="Hz"
                                precision={1}
                                onChange={(hz) => {
                                  setFxStrobeRateHz(hz);
                                  void syncSelectedSceneBlock({
                                    kind: "strobe",
                                    strobeRateHz: hz,
                                  });
                                }}
                              />
                              {!fxStrobeHardware && fxStrobeRateHz > 11 && (
                                <div
                                  data-testid="strobe-snapped-hz-hint"
                                  className="text-[9px] text-amber-300"
                                >
                                  44 Hz divisor:{" "}
                                  {snapSoftwareStrobeHz(fxStrobeRateHz).toFixed(
                                    2,
                                  )}{" "}
                                  Hz
                                </div>
                              )}
                            </div>

                            <div className="flex flex-col gap-1.5">
                              <NumericSlider
                                layout="stacked"
                                label="Duty"
                                ariaLabel="Strobe Duty Pct"
                                value={Math.round(fxStrobeDuty * 100)}
                                defaultValue={25}
                                min={5}
                                max={95}
                                step={5}
                                unit="%"
                                precision={0}
                                onChange={(pct) => {
                                  const dt = pct / 100;
                                  setFxStrobeDuty(dt);
                                  void syncSelectedSceneBlock({
                                    kind: "strobe",
                                    strobeDuty: dt,
                                  });
                                }}
                              />
                              <NumericSlider
                                layout="stacked"
                                label="Intensity"
                                ariaLabel="Strobe Amplitude Pct"
                                value={Math.round(fxAmplitude * 100)}
                                defaultValue={100}
                                min={0}
                                max={100}
                                step={5}
                                unit="%"
                                precision={0}
                                onChange={(pct) => {
                                  const amp = pct / 100;
                                  setFxAmplitude(amp);
                                  void syncSelectedSceneBlock({
                                    kind: "strobe",
                                    amplitude: amp,
                                  });
                                }}
                              />
                            </div>

                            <div className="flex items-center justify-between gap-2 pt-1 border-t border-steel/60">
                              <span className="text-fog">Flash Color</span>
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="color"
                                  aria-label="Strobe Flash Color"
                                  data-testid="strobe-flash-color-input"
                                  value={fxStrobeFlashColor || "#FFFFFF"}
                                  onChange={(e) => {
                                    const hex = e.target.value.toUpperCase();
                                    setFxStrobeFlashColor(hex);
                                    void syncSelectedSceneBlock({
                                      kind: "strobe",
                                      strobeFlashColor: hex,
                                    });
                                  }}
                                  className="w-6 h-6 bg-transparent border border-steel rounded cursor-pointer"
                                />
                                {fxStrobeFlashColor ? (
                                  <button
                                    type="button"
                                    data-testid="strobe-clear-flash-color-btn"
                                    onClick={() => {
                                      setFxStrobeFlashColor("");
                                      void syncSelectedSceneBlock({
                                        kind: "strobe",
                                        strobeFlashColor: null,
                                      });
                                    }}
                                    className="h-6 px-1.5 rounded bg-ink border border-steel text-[9px] text-fog hover:text-frost"
                                  >
                                    Clear
                                  </button>
                                ) : (
                                  <span className="text-[9px] text-fog">
                                    Inherit
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        )}

    </>
  );
}
