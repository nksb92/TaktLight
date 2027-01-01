import {
Orbit
} from "lucide-react";
import { type OrderRuleStr } from "../../lib/patchLogic";
import { NumericSlider } from "../NumericSlider";
import type { SceneFxEditorApi } from "./useSceneFxEditor";


export function Motion2DInspector({ editor }: { editor: SceneFxEditorApi }) {
  const {
    setFxTimingMode,
    fxRateBeats,
    setFxRateBeats,
    fxPhaseSpreadDeg,
    setFxPhaseSpreadDeg,
    fxOrder,
    setFxOrder,
    fxMotionShape,
    setFxMotionShape,
    fxMotionCenterPan,
    setFxMotionCenterPan,
    fxMotionCenterTilt,
    setFxMotionCenterTilt,
    fxMotionPanAmp,
    setFxMotionPanAmp,
    fxMotionTiltAmp,
    setFxMotionTiltAmp,
    fxMotionLissajousX,
    setFxMotionLissajousX,
    fxMotionLissajousY,
    setFxMotionLissajousY,
    fxMotionLissajousPhaseDeg,
    setFxMotionLissajousPhaseDeg,
    activeSubmenu,
    syncSelectedSceneBlock,
  } = editor;

  return (
    <>
                        {activeSubmenu === "motion_2d" && (
                          <div
                            data-testid="motion-2d-inspector"
                            className="bg-pitch border border-steel rounded p-2.5 flex flex-col gap-2.5 font-mono text-[10px]"
                          >
                            <div className="flex items-center gap-1.5">
                              <Orbit className="w-3.5 h-3.5 text-ember" />
                              <span className="text-frost font-semibold">
                                Motion 2D Shape
                              </span>
                            </div>

                            <div className="grid grid-cols-3 gap-1">
                              {(
                                [
                                  { id: "circle", label: "Circle" },
                                  { id: "figure8", label: "Figure-8" },
                                  { id: "lissajous", label: "Lissajous" },
                                ] as const
                              ).map((sh) => (
                                <button
                                  key={sh.id}
                                  type="button"
                                  data-testid={`fx-motion-shape-${sh.id}`}
                                  aria-pressed={fxMotionShape === sh.id}
                                  onClick={() => {
                                    setFxMotionShape(sh.id);
                                    void syncSelectedSceneBlock({
                                      kind: "motion_2d",
                                      motionShape: sh.id,
                                    });
                                  }}
                                  className={`h-7 rounded border font-mono text-[10px] transition-colors ${
                                    fxMotionShape === sh.id
                                      ? "bg-ember/25 border-ember text-frost font-semibold"
                                      : "bg-ink border-steel text-fog hover:text-mist"
                                  }`}
                                >
                                  {sh.label}
                                </button>
                              ))}
                            </div>

                            <div className="flex flex-col gap-2">
                              <NumericSlider
                                label="Rate (Beats)"
                                ariaLabel="Motion 2D Rate Beats"
                                layout="stacked"
                                value={fxRateBeats}
                                min={0.5}
                                max={32}
                                step={0.5}
                                defaultValue={8}
                                precision={1}
                                unit="b"
                                onChange={(v) => {
                                  setFxTimingMode("beats");
                                  setFxRateBeats(v);
                                  void syncSelectedSceneBlock({
                                    kind: "motion_2d",
                                    timingMode: "beats",
                                    rateBeats: v,
                                  });
                                }}
                              />
                              <NumericSlider
                                label="Phase Spread"
                                ariaLabel="Motion 2D Phase Spread"
                                layout="stacked"
                                value={fxPhaseSpreadDeg}
                                min={0}
                                max={360}
                                step={5}
                                defaultValue={90}
                                precision={0}
                                unit="°"
                                onChange={(v) => {
                                  setFxPhaseSpreadDeg(v);
                                  void syncSelectedSceneBlock({
                                    kind: "motion_2d",
                                    phaseSpreadDeg: v,
                                  });
                                }}
                              />
                              <NumericSlider
                                label="Center Pan"
                                ariaLabel="Motion 2D Center Pan"
                                layout="stacked"
                                value={fxMotionCenterPan}
                                min={0}
                                max={1}
                                step={0.01}
                                defaultValue={0.5}
                                displayMultiplier={100}
                                precision={0}
                                unit="%"
                                onChange={(v) => {
                                  setFxMotionCenterPan(v);
                                  void syncSelectedSceneBlock({
                                    kind: "motion_2d",
                                    motionCenterPan: v,
                                  });
                                }}
                              />
                              <NumericSlider
                                label="Center Tilt"
                                ariaLabel="Motion 2D Center Tilt"
                                layout="stacked"
                                value={fxMotionCenterTilt}
                                min={0}
                                max={1}
                                step={0.01}
                                defaultValue={0.5}
                                displayMultiplier={100}
                                precision={0}
                                unit="%"
                                onChange={(v) => {
                                  setFxMotionCenterTilt(v);
                                  void syncSelectedSceneBlock({
                                    kind: "motion_2d",
                                    motionCenterTilt: v,
                                  });
                                }}
                              />
                              <NumericSlider
                                label="Pan Amp"
                                ariaLabel="Motion 2D Pan Amplitude"
                                layout="stacked"
                                value={fxMotionPanAmp}
                                min={0}
                                max={0.5}
                                step={0.01}
                                defaultValue={0.25}
                                displayMultiplier={200}
                                precision={0}
                                unit="%"
                                onChange={(v) => {
                                  setFxMotionPanAmp(v);
                                  void syncSelectedSceneBlock({
                                    kind: "motion_2d",
                                    motionPanAmp: v,
                                  });
                                }}
                              />
                              <NumericSlider
                                label="Tilt Amp"
                                ariaLabel="Motion 2D Tilt Amplitude"
                                layout="stacked"
                                value={fxMotionTiltAmp}
                                min={0}
                                max={0.5}
                                step={0.01}
                                defaultValue={0.2}
                                displayMultiplier={200}
                                precision={0}
                                unit="%"
                                onChange={(v) => {
                                  setFxMotionTiltAmp(v);
                                  void syncSelectedSceneBlock({
                                    kind: "motion_2d",
                                    motionTiltAmp: v,
                                  });
                                }}
                              />
                            </div>

                            {fxMotionShape === "lissajous" && (
                              <div className="flex flex-col gap-2 pt-1 border-t border-steel/60">
                                <NumericSlider
                                  label="Ratio X"
                                  ariaLabel="Motion 2D Lissajous X"
                                  layout="stacked"
                                  value={fxMotionLissajousX}
                                  min={1}
                                  max={6}
                                  step={1}
                                  defaultValue={2}
                                  precision={0}
                                  onChange={(v) => {
                                    setFxMotionLissajousX(v);
                                    void syncSelectedSceneBlock({
                                      kind: "motion_2d",
                                      motionLissajousX: v,
                                    });
                                  }}
                                />
                                <NumericSlider
                                  label="Ratio Y"
                                  ariaLabel="Motion 2D Lissajous Y"
                                  layout="stacked"
                                  value={fxMotionLissajousY}
                                  min={1}
                                  max={6}
                                  step={1}
                                  defaultValue={3}
                                  precision={0}
                                  onChange={(v) => {
                                    setFxMotionLissajousY(v);
                                    void syncSelectedSceneBlock({
                                      kind: "motion_2d",
                                      motionLissajousY: v,
                                    });
                                  }}
                                />
                                <NumericSlider
                                  label="Liss. Phase"
                                  ariaLabel="Motion 2D Lissajous Phase"
                                  layout="stacked"
                                  value={fxMotionLissajousPhaseDeg}
                                  min={0}
                                  max={360}
                                  step={15}
                                  defaultValue={90}
                                  precision={0}
                                  unit="°"
                                  onChange={(v) => {
                                    setFxMotionLissajousPhaseDeg(v);
                                    void syncSelectedSceneBlock({
                                      kind: "motion_2d",
                                      motionLissajousPhaseDeg: v,
                                    });
                                  }}
                                />
                              </div>
                            )}

                            <label className="flex items-center justify-between gap-2 pt-1 border-t border-steel/60">
                              <span className="text-fog">Order</span>
                              <select
                                aria-label="Motion 2D Order"
                                data-testid="fx-motion-order-select"
                                value={fxOrder}
                                onChange={(e) => {
                                  const ord = e.target.value as OrderRuleStr;
                                  setFxOrder(ord);
                                  void syncSelectedSceneBlock({
                                    kind: "motion_2d",
                                    order: ord,
                                  });
                                }}
                                className="bg-ink border border-steel rounded px-1.5 py-0.5 text-[10px] text-frost"
                              >
                                <option value="linear">Linear</option>
                                <option value="reverse">Reverse</option>
                                <option value="center_out">Center Out</option>
                                <option value="mirror">Mirror</option>
                                <option value="odd_even">Odd / Even</option>
                                <option value="blocks(2)">Blocks (2)</option>
                                <option value="blocks(4)">Blocks (4)</option>
                                <option value="random">Random</option>
                              </select>
                            </label>
                          </div>
                        )}

    </>
  );
}
