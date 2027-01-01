import {
patternScaleToSpatialFreq,
sampleValueStops,
type Shader2DKind
} from "../../lib/mixerLogic";
import { NumericSlider } from "../NumericSlider";
import type { SceneFxEditorApi } from "./useSceneFxEditor";


export function SpatialShader2DInspector({ editor }: { editor: SceneFxEditorApi }) {
  const {
    setFxTimingMode,
    fxRateCycles,
    setFxRateCycles,
    fxPhaseOffset,
    setFxPhaseOffset,
    lastNonZeroRateRef,
    fxShader,
    setFxShader,
    setFxSpatialFreq,
    fxDirectionDeg,
    setFxDirectionDeg,
    fxValueStops,
    setFxValueStops,
    selectedValueStopIdx,
    setSelectedValueStopIdx,
    fxColorWidth,
    setFxColorWidth,
    fxGradient,
    setFxGradient,
    fxTransform,
    setFxTransform,
    activeSubmenu,
    syncSelectedSceneBlock,
    patternScaleValue,
  } = editor;

  return (
    <>
                        {/* LOCKED SUBMENU 6: MAPPINGS (2D GRAYSCALE / DIMMER) */}
                        {activeSubmenu === "mappings" && (
                          <div className="bg-pitch border border-steel rounded p-2 flex flex-col gap-2 font-mono text-[10px]">
                            {(() => {
                              const stops =
                                fxValueStops.length > 0 ? fxValueStops : [1, 0];
                              const safeIdx = Math.max(
                                0,
                                Math.min(
                                  selectedValueStopIdx,
                                  stops.length - 1,
                                ),
                              );
                              return (
                                <>
                                  <div className="flex h-4 w-full rounded overflow-hidden border border-steel">
                                    {Array.from({ length: 16 }).map((_, i) => {
                                      const v = sampleValueStops(
                                        stops,
                                        i / 15,
                                        fxGradient,
                                        false,
                                      );
                                      const ch = Math.round(v * 255);
                                      return (
                                        <div
                                          key={i}
                                          className="flex-1 border-r border-pitch/40 last:border-r-0"
                                          style={{
                                            backgroundColor: `rgb(${ch}, ${ch}, ${ch})`,
                                          }}
                                        />
                                      );
                                    })}
                                  </div>

                                  <div className="flex flex-wrap items-center gap-1">
                                    <span className="text-fog mr-1">
                                      Values
                                    </span>
                                    {stops.map((val, idx) => {
                                      const ch = Math.round(val * 255);
                                      return (
                                        <div
                                          key={`${idx}-${val}`}
                                          className="flex items-center"
                                        >
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setSelectedValueStopIdx(idx)
                                            }
                                            className={`px-1.5 h-5 rounded border text-[9px] font-semibold ${
                                              safeIdx === idx
                                                ? "border-ember ring-1 ring-ember"
                                                : "border-steel"
                                            }`}
                                            style={{
                                              backgroundColor: `rgb(${ch}, ${ch}, ${ch})`,
                                              color:
                                                val > 0.5
                                                  ? "#111827"
                                                  : "#F2F6FB",
                                            }}
                                          >
                                            {Math.round(val * 100)}
                                          </button>
                                          {stops.length > 2 && (
                                            <button
                                              type="button"
                                              aria-label={`Remove Value Stop ${idx + 1}`}
                                              onClick={() => {
                                                const next = stops.filter(
                                                  (_, i) => i !== idx,
                                                );
                                                setFxValueStops(next);
                                                setSelectedValueStopIdx(
                                                  Math.max(0, safeIdx - 1),
                                                );
                                                void syncSelectedSceneBlock({
                                                  valueStops: next,
                                                });
                                              }}
                                              className="ml-0.5 text-[9px] text-fog hover:text-signal"
                                            >
                                              ×
                                            </button>
                                          )}
                                        </div>
                                      );
                                    })}
                                    <button
                                      type="button"
                                      data-testid="add-value-stop-btn"
                                      aria-label="Add Value Stop"
                                      onClick={() => {
                                        const next = [...stops, 0.5];
                                        setFxValueStops(next);
                                        setSelectedValueStopIdx(
                                          next.length - 1,
                                        );
                                        void syncSelectedSceneBlock({
                                          valueStops: next,
                                        });
                                      }}
                                      className="w-5 h-5 rounded border border-steel bg-ink text-mist hover:border-ember flex items-center justify-center"
                                    >
                                      +
                                    </button>
                                  </div>

                                  <NumericSlider
                                    layout="stacked"
                                    label="Stop Level"
                                    ariaLabel="Value Stop Level"
                                    value={Math.round(stops[safeIdx] * 100)}
                                    defaultValue={100}
                                    min={0}
                                    max={100}
                                    step={1}
                                    unit="%"
                                    precision={0}
                                    onChange={(pct) => {
                                      const next = stops.map((v, i) =>
                                        i === safeIdx
                                          ? Math.max(0, Math.min(1, pct / 100))
                                          : v,
                                      );
                                      setFxValueStops(next);
                                      void syncSelectedSceneBlock({
                                        valueStops: next,
                                      });
                                    }}
                                  />
                                </>
                              );
                            })()}

                            <div className="grid grid-cols-2 gap-1.5">
                              <label className="flex flex-col gap-0.5">
                                <span className="text-fog">2D Pattern</span>
                                <select
                                  aria-label="FX Shader Kind"
                                  value={fxShader}
                                  onChange={(e) => {
                                    const sh = e.target.value as Shader2DKind;
                                    setFxShader(sh);
                                    void syncSelectedSceneBlock({ shader: sh });
                                  }}
                                  className="bg-ink border border-steel rounded px-1.5 py-1 text-xs text-frost"
                                >
                                  <option value="linear_sweep">
                                    Linear Sweep
                                  </option>
                                  <option value="radial_wave">
                                    Radial Wave
                                  </option>
                                  <option value="pinwheel">Pinwheel</option>
                                  <option value="plasma">Plasma</option>
                                </select>
                              </label>

                              <label className="flex flex-col gap-0.5">
                                <span className="text-fog">Transform</span>
                                <select
                                  aria-label="Mapping Transform"
                                  value={fxTransform}
                                  onChange={(e) => {
                                    const tr = e.target.value;
                                    setFxTransform(tr);
                                    void syncSelectedSceneBlock({
                                      transform: tr,
                                    });
                                  }}
                                  className="bg-ink border border-steel rounded px-1.5 py-1 text-xs text-frost"
                                >
                                  <option value="">None</option>
                                  <option value="mirror_x">Mirror X</option>
                                  <option value="mirror_y">Mirror Y</option>
                                  <option value="invert">Invert</option>
                                </select>
                              </label>
                            </div>

                            <NumericSlider
                              layout="stacked"
                              label="Rotation"
                              ariaLabel="Mapping Rotation"
                              value={fxDirectionDeg}
                              defaultValue={0}
                              min={0}
                              max={360}
                              step={5}
                              unit="°"
                              precision={0}
                              onChange={(deg) => {
                                setFxDirectionDeg(deg);
                                void syncSelectedSceneBlock({
                                  directionDeg: deg,
                                });
                              }}
                            />

                            <NumericSlider
                              layout="stacked"
                              label="Width"
                              ariaLabel="Color Width"
                              value={fxColorWidth}
                              defaultValue={1}
                              min={0.1}
                              max={4}
                              step={0.05}
                              precision={2}
                              onChange={(cw) => {
                                setFxColorWidth(cw);
                                void syncSelectedSceneBlock({ colorWidth: cw });
                              }}
                            />

                            <NumericSlider
                              layout="stacked"
                              label="Scale"
                              ariaLabel="Pattern Scale Slider"
                              value={patternScaleValue}
                              defaultValue={1}
                              min={0.25}
                              max={10}
                              step={0.05}
                              unit="×"
                              precision={2}
                              onChange={(ps) => {
                                const sf = patternScaleToSpatialFreq(ps);
                                setFxSpatialFreq(sf);
                                void syncSelectedSceneBlock({
                                  spatialFreq: sf,
                                });
                              }}
                            />

                            <NumericSlider
                              layout="stacked"
                              label="Gradient"
                              ariaLabel="Gradient"
                              value={Math.round(fxGradient * 100)}
                              defaultValue={100}
                              min={0}
                              max={100}
                              step={1}
                              unit="%"
                              precision={0}
                              onChange={(pct) => {
                                const gr = pct / 100;
                                setFxGradient(gr);
                                void syncSelectedSceneBlock({ gradient: gr });
                              }}
                            />

                            <NumericSlider
                              layout="stacked"
                              label="Rate"
                              ariaLabel="FX Rate Cycles"
                              value={fxRateCycles}
                              defaultValue={1}
                              min={0}
                              max={8}
                              step={0.25}
                              unit="×"
                              precision={2}
                              headerExtra={
                                <button
                                  type="button"
                                  data-testid="spatial-static-toggle"
                                  aria-pressed={fxRateCycles === 0}
                                  onClick={() => {
                                    const nextRate =
                                      fxRateCycles === 0
                                        ? Math.max(0.25, lastNonZeroRateRef.current || 1)
                                        : 0;
                                    if (fxRateCycles > 0) {
                                      lastNonZeroRateRef.current = fxRateCycles;
                                    }
                                    setFxTimingMode("cycles");
                                    setFxRateCycles(nextRate);
                                    void syncSelectedSceneBlock({
                                      timingMode: "cycles",
                                      rateCycles: nextRate,
                                    });
                                  }}
                                  className={`h-5 inline-flex items-center justify-center px-1.5 rounded border text-[9px] font-mono shrink-0 ${
                                    fxRateCycles === 0
                                      ? "bg-ember/20 border-ember text-ember"
                                      : "bg-ink border-steel text-fog hover:text-frost"
                                  }`}
                                >
                                  Static
                                </button>
                              }
                              onChange={(rc) => {
                                if (rc > 0) {
                                  lastNonZeroRateRef.current = rc;
                                }
                                setFxTimingMode("cycles");
                                setFxRateCycles(rc);
                                void syncSelectedSceneBlock({
                                  timingMode: "cycles",
                                  rateCycles: rc,
                                });
                              }}
                            />

                            <NumericSlider
                              layout="stacked"
                              label="Phase Offset"
                              ariaLabel="Spatial Phase Offset"
                              value={Math.round(fxPhaseOffset * 100)}
                              defaultValue={0}
                              min={0}
                              max={100}
                              step={1}
                              unit="%"
                              precision={0}
                              onChange={(pct) => {
                                const po = pct / 100;
                                setFxPhaseOffset(po);
                                void syncSelectedSceneBlock({
                                  phaseOffset: po,
                                });
                              }}
                            />
                          </div>
                        )}

    </>
  );
}
