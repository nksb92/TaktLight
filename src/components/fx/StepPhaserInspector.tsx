import {
Plus
} from "lucide-react";
import { useRef } from "react";
import {
  evaluateStepPhaserPreview,
  resolveElementBasePhase,
} from "../../lib/fxPreviewLogic";
import {
type StepPhaserStepDef
} from "../../lib/mixerLogic";
import { type OrderRuleStr } from "../../lib/patchLogic";
import { NumericSlider } from "../NumericSlider";
import { Switch } from "../Switch";
import type { SceneFxEditorApi } from "./useSceneFxEditor";
import { useLiveFxRaf } from "./useLiveFxRaf";


export function StepPhaserInspector({ editor }: { editor: SceneFxEditorApi }) {
  const {
    selectedSceneId,
    selectedScene,
    selectedScenePrimaryBlock,
    fxTimingMode,
    setFxTimingMode,
    fxRateCycles,
    fxRateBeats,
    setFxRateBeats,
    fxSpeedHz,
    fxPhaseDeg,
    fxPhaseSpreadDeg,
    setFxPhaseSpreadDeg,
    fxPhaserSteps,
    setFxPhaserSteps,
    selectedPhaserStepIdx,
    setSelectedPhaserStepIdx,
    fxOrder,
    setFxOrder,
    activeSubmenu,
    syncSelectedSceneBlock,
  } = editor;

  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const dotRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const activeStepLabelRef = useRef<HTMLSpanElement | null>(null);
  const isVisible = activeSubmenu === "step_phaser";

  const { isLivePlaying, isBlindPreview } = useLiveFxRaf(
    {
      enabled: isVisible,
      selectedSceneId,
      selectedScene: selectedScene ?? null,
      selectedBlock: selectedScenePrimaryBlock ?? null,
    },
    (clock) => {
      if (!clock.playing) {
        for (let i = 0; i < fxPhaserSteps.length; i++) {
          const btn = tabRefs.current[i];
          const dot = dotRefs.current[i];
          if (btn) {
            btn.dataset.liveActive = "false";
            btn.style.boxShadow = "";
          }
          if (dot) {
            dot.style.opacity = "0";
          }
        }
        if (progressBarRef.current) {
          progressBarRef.current.style.width = "0%";
        }
        if (activeStepLabelRef.current) {
          activeStepLabelRef.current.textContent = "IDLE";
        }
        return;
      }

      const basePhase = resolveElementBasePhase({
        bBlock: clock.bBlock,
        tLocal: clock.tLocal,
        cycleCycles: clock.cycleCycles,
        timingMode: fxTimingMode === "cycles" ? "beats" : fxTimingMode,
        rateCycles: fxRateCycles,
        rateBeats: fxRateBeats,
        speedHz: fxSpeedHz,
      });
      const res = evaluateStepPhaserPreview({
        basePhaseCycles: basePhase,
        phaseDeg: fxPhaseDeg,
        steps: fxPhaserSteps,
      });
      if (!res) return;

      for (let i = 0; i < fxPhaserSteps.length; i++) {
        const isCur = i === res.activeIdx;
        const btn = tabRefs.current[i];
        const dot = dotRefs.current[i];
        if (btn) {
          btn.dataset.liveActive = isCur ? "true" : "false";
          btn.style.boxShadow = isCur
            ? "0 0 0 1px rgba(255, 85, 0, 0.9)"
            : "";
        }
        if (dot) {
          dot.style.opacity = isCur ? "1" : "0";
        }
      }
      if (progressBarRef.current) {
        progressBarRef.current.style.width = `${Math.round(res.localProgress * 100)}%`;
      }
      if (activeStepLabelRef.current) {
        activeStepLabelRef.current.textContent = `S${res.activeIdx + 1}`;
      }
    },
  );

  return (
    <>
                        {activeSubmenu === "step_phaser" && (
                          <div
                            data-testid="step-phaser-fx-inspector"
                            className="bg-pitch border border-steel rounded p-2.5 flex flex-col gap-2 font-mono text-[10px]"
                          >
                            <div
                              data-testid="step-phaser-live-preview"
                              data-live={isLivePlaying ? "true" : "false"}
                              className="bg-void border border-steel/60 rounded px-2 py-1.5 flex flex-col gap-1"
                            >
                              <div className="flex items-center justify-between gap-2 text-[9px]">
                                <span className="text-fog uppercase tracking-wider">
                                  Active Step
                                </span>
                                <div className="flex items-center gap-1.5">
                                  <span
                                    ref={activeStepLabelRef}
                                    data-testid="step-phaser-live-step-label"
                                    className="text-frost font-semibold"
                                  >
                                    {isLivePlaying ? "S1" : "IDLE"}
                                  </span>
                                  <span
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
                              </div>
                              <div className="h-1.5 w-full rounded-full bg-ink overflow-hidden">
                                <div
                                  ref={progressBarRef}
                                  data-testid="step-phaser-live-progress"
                                  className="h-full bg-ember"
                                  style={{ width: "0%" }}
                                />
                              </div>
                            </div>

                            <NumericSlider
                              layout="stacked"
                              label="Rate (Beats)"
                              ariaLabel="Step Phaser Rate Beats"
                              value={fxRateBeats}
                              defaultValue={4}
                              min={0.5}
                              max={32}
                              step={0.5}
                              unit="b"
                              precision={1}
                              onChange={(v) => {
                                setFxTimingMode("beats");
                                setFxRateBeats(v);
                                void syncSelectedSceneBlock({
                                  kind: "step_phaser",
                                  timingMode: "beats",
                                  rateBeats: v,
                                });
                              }}
                            />

                            <NumericSlider
                              layout="stacked"
                              label="Phase Spread"
                              ariaLabel="Step Phaser Phase Spread"
                              value={fxPhaseSpreadDeg}
                              defaultValue={90}
                              min={0}
                              max={360}
                              step={15}
                              unit="°"
                              precision={0}
                              onChange={(v) => {
                                setFxPhaseSpreadDeg(v);
                                void syncSelectedSceneBlock({
                                  kind: "step_phaser",
                                  phaseSpreadDeg: v,
                                });
                              }}
                            />

                            <label className="flex items-center justify-between gap-2">
                              <span className="text-fog">Order</span>
                              <select
                                aria-label="Step Phaser Order"
                                data-testid="step-phaser-order-select"
                                value={fxOrder}
                                onChange={(e) => {
                                  const ord = e.target.value as OrderRuleStr;
                                  setFxOrder(ord);
                                  void syncSelectedSceneBlock({
                                    kind: "step_phaser",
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
                                <option value="random">Random</option>
                              </select>
                            </label>

                            <div className="border-t border-steel/60 pt-2 flex flex-col gap-1.5">
                              <div className="flex items-center justify-between">
                                <span className="text-fog uppercase text-[9px]">
                                  Steps ({fxPhaserSteps.length})
                                </span>
                                <button
                                  type="button"
                                  data-testid="step-phaser-add-step-btn"
                                  onClick={() => {
                                    const next: StepPhaserStepDef[] = [
                                      ...fxPhaserSteps,
                                      {
                                        width: 1,
                                        hold: 0,
                                        transition: "smooth",
                                        dimmer: 1,
                                        color: "#FFFFFF",
                                      },
                                    ];
                                    setFxPhaserSteps(next);
                                    setSelectedPhaserStepIdx(next.length - 1);
                                    void syncSelectedSceneBlock({
                                      kind: "step_phaser",
                                      phaserSteps: next,
                                    });
                                  }}
                                  className="h-5 px-1.5 rounded bg-ink border border-steel hover:border-ember text-[9px] text-frost inline-flex items-center gap-0.5"
                                >
                                  <Plus className="w-2.5 h-2.5" />
                                  <span>Step</span>
                                </button>
                              </div>

                              <div className="flex flex-wrap gap-1">
                                {fxPhaserSteps.map((_, idx) => (
                                  <button
                                    key={idx}
                                    ref={(node) => {
                                      tabRefs.current[idx] = node;
                                    }}
                                    type="button"
                                    data-testid={`step-phaser-tab-${idx}`}
                                    data-live-active="false"
                                    onClick={() => setSelectedPhaserStepIdx(idx)}
                                    className={`h-6 px-2 rounded border text-[10px] inline-flex items-center gap-1 ${
                                      selectedPhaserStepIdx === idx
                                        ? "bg-ember/25 border-ember text-frost font-semibold"
                                        : "bg-ink border-steel text-fog hover:text-mist"
                                    }`}
                                  >
                                    <span
                                      ref={(node) => {
                                        dotRefs.current[idx] = node;
                                      }}
                                      className="w-1.5 h-1.5 rounded-full bg-ember transition-opacity"
                                      style={{ opacity: 0 }}
                                    />
                                    <span>S{idx + 1}</span>
                                  </button>
                                ))}
                              </div>

                              {(() => {
                                const safeIdx = Math.min(
                                  selectedPhaserStepIdx,
                                  Math.max(0, fxPhaserSteps.length - 1),
                                );
                                const curStep = fxPhaserSteps[safeIdx];
                                if (!curStep) return null;
                                const patchStep = (
                                  patch: Partial<StepPhaserStepDef>,
                                ) => {
                                  const next = fxPhaserSteps.map((s, i) =>
                                    i === safeIdx ? { ...s, ...patch } : s,
                                  );
                                  setFxPhaserSteps(next);
                                  void syncSelectedSceneBlock({
                                    kind: "step_phaser",
                                    phaserSteps: next,
                                  });
                                };
                                return (
                                  <div className="bg-ink/70 border border-steel/70 rounded p-2 flex flex-col gap-2">
                                    <div className="flex items-center justify-between gap-1">
                                      <span className="text-frost font-semibold">
                                        Step {safeIdx + 1}
                                      </span>
                                      {fxPhaserSteps.length > 2 && (
                                        <button
                                          type="button"
                                          data-testid="step-phaser-remove-step-btn"
                                          onClick={() => {
                                            const next = fxPhaserSteps.filter(
                                              (_, i) => i !== safeIdx,
                                            );
                                            setFxPhaserSteps(next);
                                            setSelectedPhaserStepIdx(
                                              Math.max(0, safeIdx - 1),
                                            );
                                            void syncSelectedSceneBlock({
                                              kind: "step_phaser",
                                              phaserSteps: next,
                                            });
                                          }}
                                          className="h-5 px-1.5 rounded border border-steel hover:border-signal text-[9px] text-fog hover:text-signal"
                                        >
                                          Remove
                                        </button>
                                      )}
                                    </div>

                                    <label className="flex items-center justify-between gap-2">
                                      <span className="text-fog">Transition</span>
                                      <select
                                        aria-label="Phaser Step Transition"
                                        data-testid="step-phaser-transition-select"
                                        value={curStep.transition}
                                        onChange={(e) =>
                                          patchStep({
                                            transition: e.target.value,
                                          })
                                        }
                                        className="h-6 bg-ink border border-steel rounded px-1.5 text-[10px] text-frost"
                                      >
                                        <option value="smooth">Smooth (Sine)</option>
                                        <option value="linear">Linear</option>
                                        <option value="snap">Snap</option>
                                      </select>
                                    </label>

                                    <NumericSlider
                                      layout="stacked"
                                      label="Width"
                                      ariaLabel="Phaser Step Width"
                                      value={curStep.width}
                                      defaultValue={1}
                                      min={0.25}
                                      max={4}
                                      step={0.25}
                                      unit="×"
                                      precision={2}
                                      onChange={(v) => patchStep({ width: v })}
                                    />

                                    <NumericSlider
                                      layout="stacked"
                                      label="Hold"
                                      ariaLabel="Phaser Step Hold Pct"
                                      value={Math.round((curStep.hold ?? 0) * 100)}
                                      defaultValue={0}
                                      min={0}
                                      max={95}
                                      step={5}
                                      unit="%"
                                      precision={0}
                                      onChange={(pct) =>
                                        patchStep({ hold: pct / 100 })
                                      }
                                    />

                                    {/* Dimmer attribute */}
                                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-steel/40">
                                      <span className="text-fog">Dimmer</span>
                                      <Switch
                                        testId="step-phaser-dimmer-toggle"
                                        ariaLabel="Phaser Step Dimmer Enabled"
                                        checked={curStep.dimmer != null}
                                        onChange={(on) =>
                                          patchStep({ dimmer: on ? 1 : null })
                                        }
                                      />
                                    </div>
                                    {curStep.dimmer != null && (
                                      <NumericSlider
                                        layout="stacked"
                                        label="Dimmer Level"
                                        ariaLabel="Phaser Step Dimmer Level"
                                        value={Math.round(curStep.dimmer * 100)}
                                        defaultValue={100}
                                        min={0}
                                        max={100}
                                        step={5}
                                        unit="%"
                                        precision={0}
                                        onChange={(pct) =>
                                          patchStep({ dimmer: pct / 100 })
                                        }
                                      />
                                    )}

                                    {/* Color attribute (Hex or var:main / var:accent) */}
                                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-steel/40">
                                      <span className="text-fog">Color</span>
                                      <div className="flex items-center gap-1">
                                        <button
                                          type="button"
                                          data-testid="step-phaser-color-var-main"
                                          onClick={() =>
                                            patchStep({ color: "var:main" })
                                          }
                                          className={`h-5 px-1.5 rounded border text-[9px] ${
                                            curStep.color === "var:main"
                                              ? "bg-ember/25 border-ember text-frost"
                                              : "bg-ink border-steel text-fog"
                                          }`}
                                        >
                                          MAIN
                                        </button>
                                        <button
                                          type="button"
                                          data-testid="step-phaser-color-var-accent"
                                          onClick={() =>
                                            patchStep({ color: "var:accent" })
                                          }
                                          className={`h-5 px-1.5 rounded border text-[9px] ${
                                            curStep.color === "var:accent"
                                              ? "bg-ember/25 border-ember text-frost"
                                              : "bg-ink border-steel text-fog"
                                          }`}
                                        >
                                          ACCENT
                                        </button>
                                        <input
                                          type="color"
                                          aria-label="Phaser Step Color"
                                          value={
                                            curStep.color?.startsWith("#")
                                              ? curStep.color
                                              : "#FF5500"
                                          }
                                          onChange={(e) =>
                                            patchStep({
                                              color: e.target.value.toUpperCase(),
                                            })
                                          }
                                          className="w-5 h-5 bg-transparent border border-steel rounded cursor-pointer"
                                        />
                                        {curStep.color && (
                                          <button
                                            type="button"
                                            aria-label="Clear Phaser Step Color"
                                            onClick={() =>
                                              patchStep({ color: null })
                                            }
                                            className="text-[9px] text-fog hover:text-signal"
                                          >
                                            ×
                                          </button>
                                        )}
                                      </div>
                                    </div>

                                    {/* Pan / Tilt attribute */}
                                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-steel/40">
                                      <span className="text-fog">Pan / Tilt</span>
                                      <Switch
                                        testId="step-phaser-pos-toggle"
                                        ariaLabel="Phaser Step Position Enabled"
                                        checked={
                                          curStep.pan != null ||
                                          curStep.tilt != null
                                        }
                                        onChange={(on) =>
                                          patchStep(
                                            on
                                              ? { pan: 0.5, tilt: 0.5 }
                                              : {
                                                  pan: null,
                                                  tilt: null,
                                                  position_palette_ref: null,
                                                },
                                          )
                                        }
                                      />
                                    </div>
                                    {(curStep.pan != null ||
                                      curStep.tilt != null) && (
                                      <div className="flex flex-col gap-1.5">
                                        <NumericSlider
                                          layout="stacked"
                                          label="Pan"
                                          ariaLabel="Phaser Step Pan"
                                          value={Math.round(
                                            (curStep.pan ?? 0.5) * 100,
                                          )}
                                          defaultValue={50}
                                          min={0}
                                          max={100}
                                          step={1}
                                          unit="%"
                                          precision={0}
                                          onChange={(pct) =>
                                            patchStep({ pan: pct / 100 })
                                          }
                                        />
                                        <NumericSlider
                                          layout="stacked"
                                          label="Tilt"
                                          ariaLabel="Phaser Step Tilt"
                                          value={Math.round(
                                            (curStep.tilt ?? 0.5) * 100,
                                          )}
                                          defaultValue={50}
                                          min={0}
                                          max={100}
                                          step={1}
                                          unit="%"
                                          precision={0}
                                          onChange={(pct) =>
                                            patchStep({ tilt: pct / 100 })
                                          }
                                        />
                                      </div>
                                    )}
                                  </div>
                                );
                              })()}
                            </div>
                          </div>
                        )}

    </>
  );
}
