import {
Plus
} from "lucide-react";
import { useRef } from "react";
import {
  evaluateStepChasePreviewFrame,
  resolveElementBasePhase,
} from "../../lib/fxPreviewLogic";
import { type OrderRuleStr } from "../../lib/patchLogic";
import { NumericSlider } from "../NumericSlider";
import { Switch } from "../Switch";
import type { SceneFxEditorApi } from "./useSceneFxEditor";
import { useLiveFxRaf } from "./useLiveFxRaf";


export function StepChaseInspector({ editor }: { editor: SceneFxEditorApi }) {
  const {
    compiledCells,
    selectedSceneId,
    selectedScene,
    selectedScenePrimaryBlock,
    fxTrait,
    setFxTrait,
    fxTimingMode,
    setFxTimingMode,
    fxRateCycles,
    setFxRateCycles,
    fxRateBeats,
    fxSpeedHz,
    fxOneWay,
    setFxOneWay,
    fxPixelsOn,
    setFxPixelsOn,
    fxFade,
    setFxFade,
    fxChaseColorHex,
    setFxChaseColorHex,
    fxBgColorHex,
    setFxBgColorHex,
    fxChaseColors,
    setFxChaseColors,
    fxChaseColorMode,
    setFxChaseColorMode,
    fxLeadFade,
    setFxLeadFade,
    fxTailFade,
    setFxTailFade,
    fxOrder,
    setFxOrder,
    activeSubmenu,
    syncSelectedSceneBlock,
    stepPreview,
  } = editor;

  const blockRefs = useRef<Array<HTMLDivElement | null>>([]);
  const isVisible = activeSubmenu === "chaser_fx";

  const { isLivePlaying, isBlindPreview } = useLiveFxRaf(
    {
      enabled: isVisible,
      selectedSceneId,
      selectedScene: selectedScene ?? null,
      selectedBlock: selectedScenePrimaryBlock ?? null,
    },
    (clock) => {
      const basePhase = clock.playing
        ? resolveElementBasePhase({
            bBlock: clock.bBlock,
            tLocal: clock.tLocal,
            cycleCycles: clock.cycleCycles,
            timingMode: fxTimingMode,
            rateCycles: fxRateCycles,
            rateBeats: fxRateBeats,
            speedHz: fxSpeedHz,
          })
        : 0.25;
      const cells = evaluateStepChasePreviewFrame({
        basePhaseCycles: basePhase,
        cellCount: stepPreview.blocks.length,
        pixelsOn: fxPixelsOn,
        oneWay: fxOneWay,
        fade: fxFade,
        leadFade: fxLeadFade,
        tailFade: fxTailFade,
        order: fxOrder,
        trait: fxTrait,
        chaseColorHex: fxChaseColorHex,
        bgColorHex: fxBgColorHex,
        chaseColors: fxChaseColors,
        chaseColorMode: fxChaseColorMode,
      });
      for (let i = 0; i < cells.length; i++) {
        const el = blockRefs.current[i];
        const cell = cells[i];
        if (!el || !cell) continue;
        el.style.backgroundColor = cell.colorCss;
        el.style.borderColor = cell.active
          ? "#FF5500"
          : "rgba(74, 90, 106, 0.6)";
        el.dataset.active = cell.active ? "true" : "false";
        el.dataset.level = cell.level.toFixed(2);
      }
    },
  );

  return (
    <>
                        {/* LOCKED SUBMENU 3: CHASER FX */}
                        {activeSubmenu === "chaser_fx" && (
                          <div className="bg-pitch border border-steel rounded p-2 flex flex-col gap-2 font-mono text-[10px]">
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[9px] uppercase tracking-wider text-fog">
                                Step Preview (1–{stepPreview.blocks.length})
                              </span>
                              <span
                                data-testid="step-chase-live-badge"
                                className={`h-4 px-1.5 rounded text-[9px] inline-flex items-center border ${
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
                            <div
                              data-testid="step-chase-preview-bar"
                              data-live={isLivePlaying ? "true" : "false"}
                              className="flex gap-1 bg-void p-1 rounded border border-steel/60"
                            >
                              {stepPreview.blocks.map((blk, idx) => (
                                <div
                                  key={blk.index}
                                  ref={(node) => {
                                    blockRefs.current[idx] = node;
                                  }}
                                  data-testid={`step-chase-cell-${blk.index}`}
                                  data-active={blk.level > 0.12 ? "true" : "false"}
                                  data-level={blk.level.toFixed(2)}
                                  className="flex-1 h-5 rounded-sm border border-steel/60 flex items-center justify-center font-mono text-[9px] text-frost"
                                  style={{
                                    backgroundColor:
                                      fxTrait === "color" && fxChaseColorHex
                                        ? blk.level > 0.1
                                          ? fxChaseColorHex
                                          : fxBgColorHex || "#0D1117"
                                        : `rgba(255, 85, 0, ${0.12 + blk.level * 0.88})`,
                                  }}
                                >
                                  {blk.index}
                                </div>
                              ))}
                            </div>

                            {/* Trait-Space Step Chaser Color / Background Mode (#38.1) */}
                            <div className="rounded border border-steel/70 bg-slate-dark p-1.5 flex flex-col gap-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-fog">Color Chase Mode</span>
                                <button
                                  type="button"
                                  data-testid="step-chase-color-mode-toggle"
                                  aria-pressed={fxTrait === "color"}
                                  onClick={() => {
                                    if (fxTrait === "color") {
                                      setFxTrait("dimmer");
                                      setFxChaseColorHex("");
                                      setFxBgColorHex("");
                                      void syncSelectedSceneBlock({
                                        trait: "dimmer",
                                        chaseColorHex: null,
                                        bgColorHex: null,
                                      });
                                    } else {
                                      const nextChase =
                                        fxChaseColorHex || "#FF5500";
                                      setFxTrait("color");
                                      setFxChaseColorHex(nextChase);
                                      void syncSelectedSceneBlock({
                                        trait: "color",
                                        chaseColorHex: nextChase,
                                        bgColorHex: fxBgColorHex || null,
                                      });
                                    }
                                  }}
                                  className={`px-2 py-0.5 rounded border text-[9px] font-semibold ${
                                    fxTrait === "color"
                                      ? "bg-ember/25 border-ember text-frost"
                                      : "bg-ink border-steel text-fog hover:text-mist"
                                  }`}
                                >
                                  {fxTrait === "color" ? "Color ON" : "Dimmer Only"}
                                </button>
                              </div>
                              {fxTrait === "color" && (
                                <div className="flex items-center justify-between gap-2">
                                  <label className="flex items-center gap-1.5 text-fog">
                                    <span>Chase</span>
                                    <input
                                      type="color"
                                      aria-label="Step Chase Color"
                                      data-testid="step-chase-fg-color"
                                      value={fxChaseColorHex || "#FF5500"}
                                      onChange={(e) => {
                                        const hex = e.target.value.toUpperCase();
                                        setFxChaseColorHex(hex);
                                        void syncSelectedSceneBlock({
                                          trait: "color",
                                          chaseColorHex: hex,
                                        });
                                      }}
                                      className="w-6 h-5 bg-transparent border border-steel rounded cursor-pointer"
                                    />
                                  </label>
                                  <label className="flex items-center gap-1.5 text-fog">
                                    <span>Bg</span>
                                    <input
                                      type="color"
                                      aria-label="Step Chase Background Color"
                                      data-testid="step-chase-bg-color"
                                      value={fxBgColorHex || "#000000"}
                                      onChange={(e) => {
                                        const hex = e.target.value.toUpperCase();
                                        setFxBgColorHex(hex);
                                        void syncSelectedSceneBlock({
                                          trait: "color",
                                          bgColorHex: hex,
                                        });
                                      }}
                                      className="w-6 h-5 bg-transparent border border-steel rounded cursor-pointer"
                                    />
                                    {fxBgColorHex && (
                                      <button
                                        type="button"
                                        data-testid="step-chase-clear-bg-btn"
                                        onClick={() => {
                                          setFxBgColorHex("");
                                          void syncSelectedSceneBlock({
                                            trait: "color",
                                            bgColorHex: null,
                                          });
                                        }}
                                        className="text-[9px] text-fog hover:text-frost"
                                        title="Clear background color (blackout off cells)"
                                      >
                                        ×
                                      </button>
                                    )}
                                  </label>
                                </div>
                              )}
                              {fxTrait === "color" && (
                                <div
                                  data-testid="step-chase-multi-colors"
                                  className="flex flex-col gap-1.5 pt-1 border-t border-steel/40"
                                >
                                  <div className="flex items-center justify-between gap-1">
                                    <span className="text-[9px] text-fog uppercase">
                                      Multi-Color List
                                    </span>
                                    <button
                                      type="button"
                                      data-testid="step-chase-add-color-btn"
                                      onClick={() => {
                                        const defaults = [
                                          "#FF3300",
                                          "#00AAFF",
                                          "#00FF88",
                                          "#FFCC00",
                                        ];
                                        const next = [
                                          ...fxChaseColors,
                                          defaults[
                                            fxChaseColors.length %
                                              defaults.length
                                          ],
                                        ];
                                        setFxChaseColors(next);
                                        void syncSelectedSceneBlock({
                                          trait: "color",
                                          chaseColors: next,
                                        });
                                      }}
                                      className="h-5 px-1.5 rounded bg-ink border border-steel hover:border-ember text-[9px] text-frost inline-flex items-center gap-0.5"
                                    >
                                      <Plus className="w-2.5 h-2.5" />
                                      <span>Color</span>
                                    </button>
                                  </div>
                                  {fxChaseColors.length > 0 && (
                                    <>
                                      <div className="flex flex-wrap items-center gap-1">
                                        {fxChaseColors.map((hex, cIdx) => (
                                          <div
                                            key={cIdx}
                                            className="inline-flex items-center gap-0.5 bg-ink border border-steel rounded px-1 h-6"
                                          >
                                            <input
                                              type="color"
                                              aria-label={`Chase Color ${cIdx + 1}`}
                                              value={hex}
                                              onChange={(e) => {
                                                const next = fxChaseColors.map(
                                                  (c, i) =>
                                                    i === cIdx
                                                      ? e.target.value.toUpperCase()
                                                      : c,
                                                );
                                                setFxChaseColors(next);
                                                void syncSelectedSceneBlock({
                                                  trait: "color",
                                                  chaseColors: next,
                                                });
                                              }}
                                              className="w-4 h-4 bg-transparent border-0 cursor-pointer"
                                            />
                                            <button
                                              type="button"
                                              aria-label={`Remove Chase Color ${cIdx + 1}`}
                                              onClick={() => {
                                                const next =
                                                  fxChaseColors.filter(
                                                    (_, i) => i !== cIdx,
                                                  );
                                                setFxChaseColors(next);
                                                void syncSelectedSceneBlock({
                                                  trait: "color",
                                                  chaseColors: next,
                                                });
                                              }}
                                              className="text-[9px] text-fog hover:text-signal"
                                            >
                                              ×
                                            </button>
                                          </div>
                                        ))}
                                      </div>
                                      <label className="flex items-center justify-between gap-2">
                                        <span className="text-[9px] text-fog">
                                          Assign
                                        </span>
                                        <select
                                          aria-label="Step Chase Multi-Color Mode"
                                          data-testid="step-chase-color-mode-select"
                                          value={fxChaseColorMode}
                                          onChange={(e) => {
                                            const m = e.target.value;
                                            setFxChaseColorMode(m);
                                            void syncSelectedSceneBlock({
                                              trait: "color",
                                              chaseColorMode: m,
                                            });
                                          }}
                                          className="h-6 bg-ink border border-steel rounded px-1.5 text-[10px] text-frost"
                                        >
                                          <option value="cycle">Cycle</option>
                                          <option value="random_step">
                                            Random (per Step)
                                          </option>
                                          <option value="random_fixture">
                                            Random (per Fixture)
                                          </option>
                                        </select>
                                      </label>
                                    </>
                                  )}
                                </div>
                              )}
                            </div>

                            <div className="flex items-center justify-between gap-2">
                              <span className="text-fog">One Way Only</span>
                              <Switch
                                ariaLabel="One Way Only"
                                checked={fxOneWay}
                                onChange={(ow) => {
                                  setFxOneWay(ow);
                                  void syncSelectedSceneBlock({ oneWay: ow });
                                }}
                              />
                            </div>

                            <div className="flex items-center justify-between gap-2">
                              <span className="text-fog">Fading / Comet</span>
                              <Switch
                                ariaLabel="Chaser Fading"
                                checked={
                                  fxFade > 0 ||
                                  (fxLeadFade ?? 0) > 0 ||
                                  (fxTailFade ?? 0) > 0
                                }
                                onChange={(checked) => {
                                  const nextFade = checked ? 0.5 : 0;
                                  setFxFade(nextFade);
                                  setFxLeadFade(checked ? 0 : null);
                                  setFxTailFade(checked ? 0.65 : null);
                                  void syncSelectedSceneBlock({
                                    fade: nextFade,
                                    leadFade: checked ? 0 : null,
                                    tailFade: checked ? 0.65 : null,
                                  });
                                }}
                              />
                            </div>

                            {(fxFade > 0 ||
                              fxLeadFade !== null ||
                              fxTailFade !== null) && (
                              <div className="flex flex-col gap-1.5">
                                <NumericSlider
                                  layout="stacked"
                                  label="Lead Fade"
                                  ariaLabel="Step Chase Lead Fade Pct"
                                  value={Math.round(
                                    (fxLeadFade ?? fxFade) * 100,
                                  )}
                                  defaultValue={0}
                                  min={0}
                                  max={100}
                                  step={5}
                                  unit="%"
                                  precision={0}
                                  onChange={(pct) => {
                                    const lf = pct / 100;
                                    setFxLeadFade(lf);
                                    void syncSelectedSceneBlock({
                                      leadFade: lf,
                                      tailFade: fxTailFade ?? fxFade,
                                    });
                                  }}
                                />
                                <NumericSlider
                                  layout="stacked"
                                  label="Tail Fade"
                                  ariaLabel="Step Chase Tail Fade Pct"
                                  value={Math.round(
                                    (fxTailFade ?? fxFade) * 100,
                                  )}
                                  defaultValue={65}
                                  min={0}
                                  max={100}
                                  step={5}
                                  unit="%"
                                  precision={0}
                                  onChange={(pct) => {
                                    const tf = pct / 100;
                                    setFxTailFade(tf);
                                    void syncSelectedSceneBlock({
                                      leadFade: fxLeadFade ?? fxFade,
                                      tailFade: tf,
                                    });
                                  }}
                                />
                              </div>
                            )}

                            <NumericSlider
                              layout="stacked"
                              label="Pixels On"
                              ariaLabel="Pixels On"
                              value={fxPixelsOn}
                              defaultValue={1}
                              min={1}
                              max={Math.max(1, compiledCells.length || 8)}
                              step={1}
                              precision={0}
                              onChange={(px) => {
                                const clamped = Math.max(1, Math.round(px));
                                setFxPixelsOn(clamped);
                                void syncSelectedSceneBlock({
                                  pixelsOn: clamped,
                                });
                              }}
                            />

                            <NumericSlider
                              layout="stacked"
                              label="Rate"
                              ariaLabel="FX Rate Cycles"
                              value={fxRateCycles}
                              defaultValue={1}
                              min={0.25}
                              max={8}
                              step={0.25}
                              unit="×"
                              precision={2}
                              onChange={(rc) => {
                                setFxTimingMode("cycles");
                                setFxRateCycles(rc);
                                void syncSelectedSceneBlock({
                                  timingMode: "cycles",
                                  rateCycles: rc,
                                });
                              }}
                            />

                            <label className="flex items-center justify-between gap-2 pt-1 border-t border-steel/60">
                              <span className="text-fog shrink-0">Order</span>
                              <select
                                aria-label="Effect Run Order"
                                data-testid="step-chase-order-select"
                                value={fxOrder}
                                onChange={(e) => {
                                  const ord = e.target.value as OrderRuleStr;
                                  setFxOrder(ord);
                                  void syncSelectedSceneBlock({ order: ord });
                                }}
                                className="h-7 flex-1 min-w-0 max-w-[165px] bg-ink border border-steel rounded px-1.5 text-xs text-frost focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember"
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
                          </div>
                        )}

    </>
  );
}
