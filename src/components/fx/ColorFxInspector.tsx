import {
DEFAULT_COLOR_PALETTES,
linearRgbToSrgbHex,
patternScaleToSpatialFreq,
sampleOklabStopsLinear,
type Shader2DKind
} from "../../lib/mixerLogic";
import { type OrderRuleStr } from "../../lib/patchLogic";
import { NumericSlider } from "../NumericSlider";
import { Switch } from "../Switch";
import {
type DaslightFxSubmenu,
submenuLabel
} from "./sceneFxHelpers";
import type { SceneFxEditorApi } from "./useSceneFxEditor";


export function ColorFxInspector({ editor }: { editor: SceneFxEditorApi }) {
  const {
    showState,
    setPaletteBuilderOpen,
    fxTrait,
    setFxTrait,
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
    fxPaletteRef,
    setFxPaletteRef,
    fxInlineColors,
    setFxInlineColors,
    fxGrayscale,
    setFxGrayscale,
    fxColorWidth,
    setFxColorWidth,
    fxGradient,
    setFxGradient,
    fxAngleDeg,
    setFxAngleDeg,
    fxTransform,
    setFxTransform,
    fxOrder,
    setFxOrder,
    availableFxTraitOptions,
    activeSubmenu,
    syncSelectedSceneBlock,
    pickDaslightFxTile,
    patternScaleValue,
  } = editor;

  return (
    <>
                        {/* Non-Destructive FX Type Switcher + [2D Stage | 1D Order] Switcher */}
                        <div className="flex items-center justify-between gap-2 px-0.5">
                          <div
                            data-testid={`fx-submenu-header-${activeSubmenu}`}
                            className="flex items-center gap-1 min-w-0 flex-1"
                          >
                            <span className="sr-only">
                              {submenuLabel(activeSubmenu)}
                            </span>
                            <select
                              aria-label="Change Active FX Type"
                              data-testid="fx-type-switcher"
                              value={activeSubmenu}
                              onChange={(e) =>
                                void pickDaslightFxTile(
                                  e.target.value as DaslightFxSubmenu,
                                  false,
                                  true,
                                )
                              }
                              className="h-6 min-w-0 max-w-full truncate bg-ink border border-steel hover:border-ember rounded px-1 font-mono text-[10px] font-semibold tracking-wide text-ember focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember cursor-pointer"
                            >
                              <option value="color_mappings">
                                2D COLOR MAP
                              </option>
                              <option value="color_fx">1D COLOR WAVE</option>
                              <option value="mappings">2D DIMMER WAVE</option>
                              <option value="curve_fx">1D DIMMER WAVE</option>
                              <option value="chaser_fx">STEP CHASER</option>
                              <option value="value_fx">DIMMER STEP</option>
                              <option value="motion_2d">MOTION 2D</option>
                              <option value="strobe">STROBE</option>
                              <option value="audio_meter">AUDIO METER</option>
                              <option value="step_phaser">STEP PHASER</option>
                              <option value="scene_sequence">SEQUENCE</option>
                              <option value="scene_stack">SCENE STACK</option>
                            </select>
                          </div>
                          {(activeSubmenu === "color_mappings" ||
                            activeSubmenu === "color_fx" ||
                            activeSubmenu === "mappings" ||
                            activeSubmenu === "curve_fx") && (
                            <div
                              data-testid="fx-dimension-switcher"
                              className="shrink-0 inline-flex rounded border border-steel bg-ink overflow-hidden font-mono text-[9px]"
                            >
                              <button
                                type="button"
                                data-testid="fx-mode-2d-btn"
                                aria-pressed={
                                  activeSubmenu === "color_mappings" ||
                                  activeSubmenu === "mappings"
                                }
                                onClick={() =>
                                  void pickDaslightFxTile(
                                    activeSubmenu === "color_fx" ||
                                      activeSubmenu === "color_mappings"
                                      ? "color_mappings"
                                      : "mappings",
                                    false,
                                    true,
                                  )
                                }
                                className={`h-6 inline-flex items-center justify-center px-2 ${
                                  activeSubmenu === "color_mappings" ||
                                  activeSubmenu === "mappings"
                                    ? "bg-ember/25 text-frost font-semibold"
                                    : "text-fog hover:text-mist"
                                }`}
                              >
                                2D Stage
                              </button>
                              <button
                                type="button"
                                data-testid="fx-mode-1d-btn"
                                aria-pressed={
                                  activeSubmenu === "color_fx" ||
                                  activeSubmenu === "curve_fx"
                                }
                                onClick={() =>
                                  void pickDaslightFxTile(
                                    activeSubmenu === "color_fx" ||
                                      activeSubmenu === "color_mappings"
                                      ? "color_fx"
                                      : "curve_fx",
                                    false,
                                    true,
                                  )
                                }
                                className={`h-6 inline-flex items-center justify-center px-2 border-l border-steel ${
                                  activeSubmenu === "color_fx" ||
                                  activeSubmenu === "curve_fx"
                                    ? "bg-ember/30 text-frost font-semibold"
                                    : "text-fog hover:text-mist"
                                }`}
                              >
                                1D Order
                              </button>
                            </div>
                          )}
                        </div>

                        {/* Dynamic Target Channel / Trait Selector for Scalar FX & Mappings */}
                        {(activeSubmenu === "curve_fx" ||
                          activeSubmenu === "chaser_fx" ||
                          activeSubmenu === "value_fx" ||
                          activeSubmenu === "mappings") && (
                          <div className="bg-pitch border border-steel rounded px-2 py-1.5 flex items-center justify-between gap-2 font-mono text-[10px]">
                            <span
                              className="text-fog shrink-0"
                              title="Choose which fixture channel or trait this effect modulates"
                            >
                              Target Channel
                            </span>
                            <select
                              aria-label="FX Target Channel"
                              data-testid="fx-target-trait-select"
                              value={fxTrait}
                              onChange={(e) => {
                                const tr = e.target.value;
                                setFxTrait(tr);
                                void syncSelectedSceneBlock({ trait: tr });
                              }}
                              className="flex-1 min-w-0 bg-ink border border-steel rounded px-1.5 py-0.5 text-xs text-frost"
                            >
                              {availableFxTraitOptions.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}

                        {/* SHARED MULTI-STOP COLOR EDITOR FOR COLOR FX & COLOR MAPPINGS */}
                        {(activeSubmenu === "color_fx" ||
                          activeSubmenu === "color_mappings") && (
                          <div className="bg-pitch border border-steel rounded p-2 flex flex-col gap-2 font-mono text-[10px]">
                            <div className="flex flex-col gap-0.5">
                              <div className="flex items-center justify-between">
                                <span className="text-fog">Color Preset</span>
                                <button
                                  type="button"
                                  data-testid="open-palette-builder-fx-btn"
                                  onClick={() => setPaletteBuilderOpen(true)}
                                  title="Create or edit multi-stop color palettes"
                                  className="px-1.5 py-0.5 rounded bg-ink border border-steel hover:border-ember text-[9px] text-mist hover:text-frost"
                                >
                                  + Palette Builder
                                </button>
                              </div>
                              <select
                                aria-label="Color Preset"
                                value={fxPaletteRef}
                                onChange={(e) => {
                                  const pool =
                                    showState.color_palettes.length > 0
                                      ? showState.color_palettes
                                      : DEFAULT_COLOR_PALETTES;
                                  const pal = pool.find(
                                    (p) => p.id === e.target.value,
                                  );
                                  if (!pal) return;
                                  const stops = [
                                    ...(pal.colors ?? [
                                      pal.hex_start,
                                      pal.hex_end,
                                    ]),
                                  ];
                                  setFxPaletteRef(pal.id);
                                  setFxInlineColors(stops);
                                  void syncSelectedSceneBlock({
                                    paletteRef: pal.id,
                                    inlineColors: stops,
                                  });
                                }}
                                className="bg-ink border border-steel rounded px-1.5 py-1 text-xs text-frost"
                              >
                                {(showState.color_palettes.length > 0
                                  ? showState.color_palettes
                                  : DEFAULT_COLOR_PALETTES
                                ).map((pal) => (
                                  <option key={pal.id} value={pal.id}>
                                    {pal.name}
                                  </option>
                                ))}
                              </select>
                            </div>

                            {(() => {
                              const stops =
                                fxInlineColors.length > 0
                                  ? fxInlineColors
                                  : ["#FF0000", "#0044FF"];
                              return (
                                <>
                                  <div className="flex h-4 w-full rounded overflow-hidden border border-steel">
                                    {Array.from({ length: 16 }).map((_, i) => (
                                      <div
                                        key={i}
                                        className="flex-1 border-r border-pitch/40 last:border-r-0"
                                        style={{
                                          backgroundColor: linearRgbToSrgbHex(
                                            sampleOklabStopsLinear(
                                              stops,
                                              i / 15,
                                              fxGradient,
                                              fxGrayscale,
                                              true,
                                            ),
                                          ),
                                        }}
                                      />
                                    ))}
                                  </div>

                                  <div className="flex flex-wrap items-center gap-1">
                                    <span className="text-fog mr-1">
                                      Color Palette
                                    </span>
                                    {stops.map((hex, idx) => (
                                      <div
                                        key={`${idx}-${hex}`}
                                        className="relative flex items-center"
                                      >
                                        <input
                                          type="color"
                                          aria-label={`Color Stop ${idx + 1}`}
                                          value={hex}
                                          onChange={(e) => {
                                            const next = stops.map((c, i) =>
                                              i === idx ? e.target.value : c,
                                            );
                                            setFxInlineColors(next);
                                            void syncSelectedSceneBlock({
                                              inlineColors: next,
                                            });
                                          }}
                                          className="w-5 h-5 rounded border border-steel bg-ink p-0 cursor-pointer"
                                        />
                                        {stops.length > 1 && (
                                          <button
                                            type="button"
                                            aria-label={`Remove Color Stop ${idx + 1}`}
                                            onClick={() => {
                                              const next = stops.filter(
                                                (_, i) => i !== idx,
                                              );
                                              setFxInlineColors(next);
                                              void syncSelectedSceneBlock({
                                                inlineColors: next,
                                              });
                                            }}
                                            className="ml-0.5 text-[9px] text-fog hover:text-signal"
                                            title="Remove Color Stop"
                                          >
                                            ×
                                          </button>
                                        )}
                                      </div>
                                    ))}
                                    <button
                                      type="button"
                                      data-testid="add-color-stop-btn"
                                      aria-label="Add Color Stop"
                                      onClick={() => {
                                        const next = [...stops, "#FFFFFF"];
                                        setFxInlineColors(next);
                                        void syncSelectedSceneBlock({
                                          inlineColors: next,
                                        });
                                      }}
                                      className="w-5 h-5 rounded border border-steel bg-ink text-mist hover:border-ember flex items-center justify-center"
                                      title="Add Color Stop"
                                    >
                                      +
                                    </button>
                                  </div>
                                </>
                              );
                            })()}

                            <div className="flex items-center justify-between gap-2">
                              <span className="text-fog">Grayscale</span>
                              <Switch
                                ariaLabel="Grayscale"
                                checked={fxGrayscale}
                                onChange={(gs) => {
                                  setFxGrayscale(gs);
                                  void syncSelectedSceneBlock({
                                    grayscale: gs,
                                  });
                                }}
                              />
                            </div>

                            {activeSubmenu === "color_fx" && (
                              <>
                                <label className="flex flex-col gap-0.5">
                                  <span className="text-fog">Transform</span>
                                  <select
                                    aria-label="Color FX Transform"
                                    value={fxOrder}
                                    onChange={(e) => {
                                      const ord = e.target
                                        .value as OrderRuleStr;
                                      setFxOrder(ord);
                                      void syncSelectedSceneBlock({
                                        order: ord,
                                      });
                                    }}
                                    className="bg-ink border border-steel rounded px-1.5 py-1 text-xs text-frost"
                                  >
                                    <option value="linear">None (1→N)</option>
                                    <option value="reverse">Reverse (N→1)</option>
                                    <option value="center_out">
                                      Center Out
                                    </option>
                                    <option value="mirror">Mirror</option>
                                    <option value="odd_even">
                                      Odd / Even
                                    </option>
                                    <option value="blocks(2)">
                                      Blocks (2)
                                    </option>
                                  </select>
                                </label>

                                <NumericSlider
                                  layout="stacked"
                                  label="Color Width"
                                  ariaLabel="Color Width"
                                  value={fxColorWidth}
                                  defaultValue={1}
                                  min={0.1}
                                  max={4}
                                  step={0.05}
                                  precision={2}
                                  onChange={(cw) => {
                                    setFxColorWidth(cw);
                                    void syncSelectedSceneBlock({
                                      colorWidth: cw,
                                    });
                                  }}
                                />

                                <NumericSlider
                                  layout="stacked"
                                  label="Angle"
                                  ariaLabel="Color FX Angle"
                                  value={fxAngleDeg}
                                  defaultValue={0}
                                  min={0}
                                  max={360}
                                  step={5}
                                  unit="°"
                                  precision={0}
                                  onChange={(deg) => {
                                    setFxAngleDeg(deg);
                                    void syncSelectedSceneBlock({
                                      angleDeg: deg,
                                    });
                                  }}
                                />
                              </>
                            )}

                            {activeSubmenu === "color_mappings" && (
                              <>
                                <div className="grid grid-cols-2 gap-1.5">
                                  <label className="flex flex-col gap-0.5">
                                    <span className="text-fog">2D Pattern</span>
                                    <select
                                      aria-label="FX Shader Kind"
                                      value={fxShader}
                                      onChange={(e) => {
                                        const sh = e.target
                                          .value as Shader2DKind;
                                        setFxShader(sh);
                                        void syncSelectedSceneBlock({
                                          shader: sh,
                                        });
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
                                  label="Color Width"
                                  ariaLabel="Color Width"
                                  value={fxColorWidth}
                                  defaultValue={1}
                                  min={0.1}
                                  max={4}
                                  step={0.05}
                                  precision={2}
                                  onChange={(cw) => {
                                    setFxColorWidth(cw);
                                    void syncSelectedSceneBlock({
                                      colorWidth: cw,
                                    });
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
                              </>
                            )}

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
