import {
Orbit
} from "lucide-react";
import { useMemo, useRef } from "react";
import {
  evaluateMotion2DPreviewCursor,
  resolveElementBasePhase,
} from "../../lib/fxPreviewLogic";
import { sampleMotion2DPreviewPoints } from "../../lib/movingHeadLogic";
import { type OrderRuleStr } from "../../lib/patchLogic";
import { NumericSlider } from "../NumericSlider";
import type { SceneFxEditorApi } from "./useSceneFxEditor";
import { useLiveFxRaf } from "./useLiveFxRaf";

const MOTION_PREVIEW_SIZE = 160;
const MOTION_PREVIEW_PAD = 10;

export function Motion2DInspector({ editor }: { editor: SceneFxEditorApi }) {
  const {
    compiledCells,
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

  const cursorRef = useRef<SVGCircleElement | null>(null);
  const spreadDotRefs = useRef<Array<SVGCircleElement | null>>([]);
  const isVisible = activeSubmenu === "motion_2d";
  const spreadCount = Math.max(1, Math.min(6, compiledCells.length || 4));

  const previewPathD = useMemo(() => {
    const inner = MOTION_PREVIEW_SIZE - MOTION_PREVIEW_PAD * 2;
    const pts = sampleMotion2DPreviewPoints(
      fxMotionShape,
      fxMotionCenterPan,
      fxMotionCenterTilt,
      fxMotionPanAmp,
      fxMotionTiltAmp,
      56,
      fxMotionLissajousX,
      fxMotionLissajousY,
      fxMotionLissajousPhaseDeg,
    );
    return pts
      .map(
        ([px, py], idx) =>
          `${idx === 0 ? "M" : "L"} ${(MOTION_PREVIEW_PAD + px * inner).toFixed(1)} ${(MOTION_PREVIEW_PAD + (1 - py) * inner).toFixed(1)}`,
      )
      .join(" ");
  }, [
    fxMotionShape,
    fxMotionCenterPan,
    fxMotionCenterTilt,
    fxMotionPanAmp,
    fxMotionTiltAmp,
    fxMotionLissajousX,
    fxMotionLissajousY,
    fxMotionLissajousPhaseDeg,
  ]);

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
            timingMode: fxTimingMode === "cycles" ? "beats" : fxTimingMode,
            rateCycles: fxRateCycles,
            rateBeats: fxRateBeats,
            speedHz: fxSpeedHz,
          })
        : 0;
      const cur = evaluateMotion2DPreviewCursor({
        shape: fxMotionShape,
        basePhaseCycles: basePhase,
        phaseDeg: fxPhaseDeg,
        phaseSpreadDeg: fxPhaseSpreadDeg,
        centerPan: fxMotionCenterPan,
        centerTilt: fxMotionCenterTilt,
        panAmp: fxMotionPanAmp,
        tiltAmp: fxMotionTiltAmp,
        lissajousX: fxMotionLissajousX,
        lissajousY: fxMotionLissajousY,
        lissajousPhaseDeg: fxMotionLissajousPhaseDeg,
        fixtureCount: spreadCount,
        order: fxOrder,
        size: MOTION_PREVIEW_SIZE,
      });

      if (cursorRef.current) {
        cursorRef.current.setAttribute("cx", cur.headX.toFixed(1));
        cursorRef.current.setAttribute("cy", cur.headY.toFixed(1));
        cursorRef.current.dataset.live = clock.playing ? "true" : "false";
      }
      for (let i = 0; i < cur.spreadDots.length; i++) {
        const dotEl = spreadDotRefs.current[i];
        const pt = cur.spreadDots[i];
        if (!dotEl || !pt) continue;
        dotEl.setAttribute("cx", pt.x.toFixed(1));
        dotEl.setAttribute("cy", pt.y.toFixed(1));
        dotEl.style.opacity = clock.playing ? "0.75" : "0.35";
      }
    },
  );

  const centerSvgX =
    MOTION_PREVIEW_PAD +
    fxMotionCenterPan * (MOTION_PREVIEW_SIZE - MOTION_PREVIEW_PAD * 2);
  const centerSvgY =
    MOTION_PREVIEW_PAD +
    (1 - fxMotionCenterTilt) * (MOTION_PREVIEW_SIZE - MOTION_PREVIEW_PAD * 2);

  return (
    <>
                        {activeSubmenu === "motion_2d" && (
                          <div
                            data-testid="motion-2d-inspector"
                            className="bg-pitch border border-steel rounded p-2.5 flex flex-col gap-2.5 font-mono text-[10px]"
                          >
                            <div className="flex items-center justify-between gap-1.5">
                              <div className="flex items-center gap-1.5">
                                <Orbit className="w-3.5 h-3.5 text-ember" />
                                <span className="text-frost font-semibold">
                                  Motion 2D Shape
                                </span>
                              </div>
                              <span
                                data-testid="motion-2d-live-badge"
                                className={`h-4 px-1.5 rounded border text-[9px] inline-flex items-center ${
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

                            <svg
                              data-testid="motion-2d-live-preview"
                              data-live={isLivePlaying ? "true" : "false"}
                              viewBox={`0 0 ${MOTION_PREVIEW_SIZE} ${MOTION_PREVIEW_SIZE}`}
                              className="w-full max-w-[160px] aspect-square mx-auto bg-void rounded border border-steel/60"
                            >
                              <line
                                x1={MOTION_PREVIEW_SIZE / 2}
                                y1={MOTION_PREVIEW_PAD}
                                x2={MOTION_PREVIEW_SIZE / 2}
                                y2={MOTION_PREVIEW_SIZE - MOTION_PREVIEW_PAD}
                                stroke="#4A5A6A"
                                strokeOpacity="0.35"
                                strokeDasharray="3 3"
                              />
                              <line
                                x1={MOTION_PREVIEW_PAD}
                                y1={MOTION_PREVIEW_SIZE / 2}
                                x2={MOTION_PREVIEW_SIZE - MOTION_PREVIEW_PAD}
                                y2={MOTION_PREVIEW_SIZE / 2}
                                stroke="#4A5A6A"
                                strokeOpacity="0.35"
                                strokeDasharray="3 3"
                              />
                              <circle
                                cx={centerSvgX}
                                cy={centerSvgY}
                                r="2.5"
                                fill="#4A5A6A"
                              />
                              <path
                                data-testid="motion-2d-trajectory-path"
                                d={previewPathD}
                                fill="none"
                                stroke="#2255AA"
                                strokeWidth="2"
                              />
                              {Array.from({
                                length: Math.max(0, spreadCount - 1),
                              }).map((_, idx) => (
                                <circle
                                  key={idx}
                                  ref={(node) => {
                                    spreadDotRefs.current[idx] = node;
                                  }}
                                  cx={centerSvgX}
                                  cy={centerSvgY}
                                  r="3"
                                  fill="#8898A8"
                                  opacity="0.35"
                                />
                              ))}
                              <circle
                                ref={cursorRef}
                                data-testid="motion-2d-live-cursor"
                                data-live={isLivePlaying ? "true" : "false"}
                                cx={centerSvgX}
                                cy={centerSvgY}
                                r="5"
                                fill="#FF5500"
                                stroke="#F2F6FB"
                                strokeWidth="1.5"
                              />
                            </svg>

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
                                className="h-7 bg-ink border border-steel rounded px-1.5 text-xs text-frost focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember"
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
