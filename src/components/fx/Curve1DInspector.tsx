import { useRef } from "react";
import {
  evaluateCurve1DPlayhead,
  resolveElementBasePhase,
} from "../../lib/fxPreviewLogic";
import {
type MergeOp,
rangePctToAmplitudeOffset,
sampleValueStops,
type Waveform1D
} from "../../lib/mixerLogic";
import { type OrderRuleStr } from "../../lib/patchLogic";
import { NumericSlider } from "../NumericSlider";
import type { SceneFxEditorApi } from "./useSceneFxEditor";
import { useLiveFxRaf } from "./useLiveFxRaf";


export function Curve1DInspector({ editor }: { editor: SceneFxEditorApi }) {
  const {
    selectedSceneId,
    selectedScene,
    selectedScenePrimaryBlock,
    fxOp,
    setFxOp,
    fxWaveform,
    setFxWaveform,
    fxAmplitude,
    setFxAmplitude,
    fxOffset,
    setFxOffset,
    fxTimingMode,
    setFxTimingMode,
    fxRateCycles,
    setFxRateCycles,
    fxRateBeats,
    fxSpeedHz,
    fxPhaseDeg,
    setFxPhaseDeg,
    fxPhaseSpreadDeg,
    setFxPhaseSpreadDeg,
    fxDuty,
    setFxDuty,
    fxValueStops,
    setFxValueStops,
    selectedValueStopIdx,
    setSelectedValueStopIdx,
    fxGradient,
    setFxGradient,
    fxOrder,
    setFxOrder,
    activeSubmenu,
    syncSelectedSceneBlock,
    isBipolarAdd,
    curveRange,
    curveSvg,
  } = editor;

  const playheadLineRef = useRef<SVGLineElement | null>(null);
  const playheadDotRef = useRef<SVGCircleElement | null>(null);
  const fixtureDotRefs = useRef<Array<SVGCircleElement | null>>([]);
  const valuePlayheadRef = useRef<HTMLDivElement | null>(null);
  const isVisible = activeSubmenu === "curve_fx" || activeSubmenu === "value_fx";

  const { isLivePlaying } = useLiveFxRaf(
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
        : 0;

      if (activeSubmenu === "value_fx") {
        if (valuePlayheadRef.current) {
          const norm = (((basePhase + fxPhaseDeg / 360) % 1) + 1) % 1;
          valuePlayheadRef.current.style.left = `${(norm * 100).toFixed(1)}%`;
          valuePlayheadRef.current.style.opacity = clock.playing ? "1" : "0";
        }
        return;
      }

      const ph = evaluateCurve1DPlayhead({
        waveform: fxWaveform,
        basePhaseCycles: basePhase,
        phaseDeg: fxPhaseDeg,
        phaseSpreadDeg: fxPhaseSpreadDeg,
        duty: fxDuty,
        amplitude: fxAmplitude,
        offset: fxOffset,
        isBipolarAdd,
        fixtureCount: curveSvg.fixtureDots.length,
        order: fxOrder,
        width: 260,
        height: 64,
      });

      if (playheadLineRef.current) {
        playheadLineRef.current.setAttribute("x1", ph.playheadX.toFixed(1));
        playheadLineRef.current.setAttribute("x2", ph.playheadX.toFixed(1));
        playheadLineRef.current.style.opacity = clock.playing ? "0.7" : "0";
      }
      if (playheadDotRef.current) {
        playheadDotRef.current.setAttribute("cx", ph.playheadX.toFixed(1));
        playheadDotRef.current.setAttribute("cy", ph.playheadY.toFixed(1));
        playheadDotRef.current.dataset.live = clock.playing ? "true" : "false";
        playheadDotRef.current.style.opacity = clock.playing ? "1" : "0";
      }
      if (clock.playing) {
        for (let i = 0; i < ph.dots.length; i++) {
          const c = fixtureDotRefs.current[i];
          const pt = ph.dots[i];
          if (!c || !pt) continue;
          c.setAttribute("cx", pt.x.toFixed(1));
          c.setAttribute("cy", pt.y.toFixed(1));
        }
      } else {
        for (let i = 0; i < curveSvg.fixtureDots.length; i++) {
          const c = fixtureDotRefs.current[i];
          const dot = curveSvg.fixtureDots[i];
          if (!c || !dot) continue;
          c.setAttribute("cx", String(dot.x));
          c.setAttribute("cy", String(dot.y));
        }
      }
    },
  );

  return (
    <>
                        {/* LOCKED SUBMENU 4: VALUE FX */}
                        {activeSubmenu === "value_fx" && (
                          <div className="bg-pitch border border-steel rounded p-2 flex flex-col gap-2 font-mono text-[10px]">
                            {(() => {
                              const stops =
                                fxValueStops.length > 0
                                  ? fxValueStops
                                  : [1, 0.5, 0];
                              const safeIdx = Math.max(
                                0,
                                Math.min(
                                  selectedValueStopIdx,
                                  stops.length - 1,
                                ),
                              );
                              return (
                                <>
                                  <div className="relative flex h-4 w-full rounded overflow-hidden border border-steel">
                                    {Array.from({ length: 16 }).map((_, i) => {
                                      const v = sampleValueStops(
                                        stops,
                                        i / 15,
                                        fxGradient,
                                        true,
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
                                    <div
                                      ref={valuePlayheadRef}
                                      data-testid="value-fx-live-playhead"
                                      className="absolute top-0 bottom-0 w-0.5 bg-ember pointer-events-none"
                                      style={{ left: "0%", opacity: 0 }}
                                    />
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

                            <label className="flex flex-col gap-0.5">
                              <span className="text-fog">Transform</span>
                              <select
                                aria-label="Effect Run Order"
                                value={fxOrder}
                                onChange={(e) => {
                                  const ord = e.target.value as OrderRuleStr;
                                  setFxOrder(ord);
                                  void syncSelectedSceneBlock({ order: ord });
                                }}
                                className="bg-ink border border-steel rounded px-1.5 py-0.5 text-xs text-frost"
                              >
                                <option value="linear">None (1→N)</option>
                                <option value="reverse">Reverse (N→1)</option>
                                <option value="center_out">Center Out</option>
                                <option value="mirror">Mirror</option>
                                <option value="odd_even">Odd / Even</option>
                                <option value="blocks(2)">Blocks (2)</option>
                              </select>
                            </label>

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

                            <NumericSlider
                              layout="stacked"
                              label="Phase"
                              ariaLabel="FX Phase"
                              value={fxPhaseDeg}
                              defaultValue={0}
                              min={0}
                              max={360}
                              step={5}
                              unit="°"
                              precision={0}
                              onChange={(ph) => {
                                setFxPhaseDeg(ph);
                                void syncSelectedSceneBlock({ phaseDeg: ph });
                              }}
                            />

                            <NumericSlider
                              layout="stacked"
                              label="Phasing"
                              ariaLabel="Curve Phasing"
                              value={fxPhaseSpreadDeg}
                              defaultValue={360}
                              min={0}
                              max={720}
                              step={15}
                              unit="°"
                              precision={0}
                              onChange={(deg) => {
                                setFxPhaseSpreadDeg(deg);
                                void syncSelectedSceneBlock({
                                  phaseSpreadDeg: deg,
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
                          </div>
                        )}

                        {/* LOCKED SUBMENU 5: CURVE FX */}
                        {activeSubmenu === "curve_fx" && (
                          <div className="bg-pitch border border-steel rounded p-2 flex flex-col gap-2 font-mono text-[10px]">
                            <label className="flex flex-col gap-0.5">
                              <span className="text-fog">Wave</span>
                              <select
                                aria-label="FX Waveform"
                                value={fxWaveform}
                                onChange={(e) => {
                                  const wf = e.target.value as Waveform1D;
                                  setFxWaveform(wf);
                                  void syncSelectedSceneBlock({ waveform: wf });
                                }}
                                className="bg-ink border border-steel rounded px-1.5 py-1 text-xs text-frost"
                              >
                                <option value="sine">Sinus</option>
                                <option value="triangle">Triangle</option>
                                <option value="saw">Saw</option>
                                <option value="reverse_saw">Reverse Saw</option>
                                <option value="exp_decay">Exp Decay</option>
                                <option value="square">Square</option>
                                <option value="pulse">Strobe Pulse</option>
                              </select>
                            </label>

                            <svg
                              data-testid="curve-1d-svg-preview"
                              data-live={isLivePlaying ? "true" : "false"}
                              viewBox="0 0 260 64"
                              preserveAspectRatio="xMidYMid meet"
                              className="w-full h-16 bg-void rounded border border-steel/60"
                            >
                              <line
                                x1="8"
                                y1={curveSvg.baselineY}
                                x2="252"
                                y2={curveSvg.baselineY}
                                stroke="#2A374C"
                                strokeDasharray="3 3"
                              />
                              <path
                                d={curveSvg.pathD}
                                fill="none"
                                stroke="#FF5500"
                                strokeWidth="2.5"
                              />
                              <line
                                ref={playheadLineRef}
                                data-testid="curve-1d-live-playhead-line"
                                x1="8"
                                y1="6"
                                x2="8"
                                y2="58"
                                stroke="#F2F6FB"
                                strokeWidth="1"
                                strokeDasharray="2 2"
                                style={{ opacity: 0 }}
                              />
                              {curveSvg.fixtureDots.map((dot, idx) => (
                                <circle
                                  key={dot.index}
                                  ref={(node) => {
                                    fixtureDotRefs.current[idx] = node;
                                  }}
                                  cx={dot.x}
                                  cy={dot.y}
                                  r="3.5"
                                  fill="#2255AA"
                                  stroke="#F2F6FB"
                                  strokeWidth="1"
                                />
                              ))}
                              <circle
                                ref={playheadDotRef}
                                data-testid="curve-1d-live-playhead"
                                data-live={isLivePlaying ? "true" : "false"}
                                cx="8"
                                cy={curveSvg.baselineY}
                                r="5"
                                fill="#FF5500"
                                stroke="#F2F6FB"
                                strokeWidth="1.5"
                                style={{ opacity: 0 }}
                              />
                            </svg>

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

                            <NumericSlider
                              layout="stacked"
                              label="Size"
                              ariaLabel="Curve Output Max Pct"
                              value={curveRange.maxPct}
                              defaultValue={100}
                              min={0}
                              max={100}
                              step={1}
                              unit="%"
                              precision={0}
                              onChange={(maxPct) => {
                                const { amplitude, offset } =
                                  rangePctToAmplitudeOffset(
                                    curveRange.minPct,
                                    maxPct,
                                    isBipolarAdd,
                                  );
                                setFxAmplitude(amplitude);
                                setFxOffset(offset);
                                void syncSelectedSceneBlock({
                                  amplitude,
                                  offset,
                                });
                              }}
                            />

                            <NumericSlider
                              layout="stacked"
                              label="Phase"
                              ariaLabel="Curve Phase"
                              value={fxPhaseDeg}
                              defaultValue={0}
                              min={0}
                              max={360}
                              step={5}
                              unit="°"
                              precision={0}
                              onChange={(ph) => {
                                setFxPhaseDeg(ph);
                                void syncSelectedSceneBlock({ phaseDeg: ph });
                              }}
                            />

                            <NumericSlider
                              layout="stacked"
                              label="Offset"
                              ariaLabel="Curve Output Min Pct"
                              value={curveRange.minPct}
                              defaultValue={0}
                              min={0}
                              max={100}
                              step={1}
                              unit="%"
                              precision={0}
                              onChange={(minPct) => {
                                const { amplitude, offset } =
                                  rangePctToAmplitudeOffset(
                                    minPct,
                                    curveRange.maxPct,
                                    isBipolarAdd,
                                  );
                                setFxAmplitude(amplitude);
                                setFxOffset(offset);
                                void syncSelectedSceneBlock({
                                  amplitude,
                                  offset,
                                });
                              }}
                            />

                            <NumericSlider
                              layout="stacked"
                              label="Phasing"
                              ariaLabel="Curve Phasing"
                              value={fxPhaseSpreadDeg}
                              defaultValue={360}
                              min={0}
                              max={720}
                              step={15}
                              unit="°"
                              precision={0}
                              onChange={(deg) => {
                                setFxPhaseSpreadDeg(deg);
                                void syncSelectedSceneBlock({
                                  phaseSpreadDeg: deg,
                                });
                              }}
                            />

                            {(fxWaveform === "pulse" ||
                              fxWaveform === "square" ||
                              fxWaveform === "exp_decay") && (
                              <NumericSlider
                                layout="stacked"
                                label={
                                  fxWaveform === "exp_decay" ? "Decay" : "Duty"
                                }
                                ariaLabel={
                                  fxWaveform === "exp_decay"
                                    ? "Curve Exp Decay Steepness Pct"
                                    : "Curve Duty Pct"
                                }
                                value={Math.round(fxDuty * 100)}
                                defaultValue={
                                  fxWaveform === "exp_decay" ? 30 : 50
                                }
                                min={5}
                                max={95}
                                step={5}
                                unit="%"
                                precision={0}
                                onChange={(pct) => {
                                  const dt = pct / 100;
                                  setFxDuty(dt);
                                  void syncSelectedSceneBlock({ duty: dt });
                                }}
                              />
                            )}

                            <div className="grid grid-cols-2 gap-1.5">
                              <label className="flex flex-col gap-0.5">
                                <span className="text-fog">
                                  Attribute value
                                </span>
                                <select
                                  aria-label="Attribute Value Mode"
                                  value={fxOp}
                                  onChange={(e) => {
                                    const op = e.target.value as MergeOp;
                                    setFxOp(op);
                                    void syncSelectedSceneBlock({ op });
                                  }}
                                  className="bg-ink border border-steel rounded px-1.5 py-0.5 text-xs text-frost"
                                >
                                  <option value="ltp">Absolute</option>
                                  <option value="htp">HTP</option>
                                  <option value="add">Relative</option>
                                </select>
                              </label>

                              <label className="flex flex-col gap-0.5">
                                <span className="text-fog">Order</span>
                                <select
                                  aria-label="Effect Run Order"
                                  value={fxOrder}
                                  onChange={(e) => {
                                    const ord = e.target.value as OrderRuleStr;
                                    setFxOrder(ord);
                                    void syncSelectedSceneBlock({ order: ord });
                                  }}
                                  className="bg-ink border border-steel rounded px-1.5 py-0.5 text-xs text-frost"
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
                          </div>
                        )}

    </>
  );
}
