import { BarChart3, SlidersHorizontal } from "lucide-react";
import { useId, useRef, useState } from "react";
import {
  type EnergyTier,
  formatEnergyTierLabel,
  type LiveAudioMetrics,
} from "../lib/liveControlLogic";

const SPECTRUM_MODE_KEY = "taktlight.liveSpectrumMode";
const BAND_COUNT = 24;
const FFT_MIN_HZ = 40;
const FFT_MAX_HZ = 12_000;
const FFT_LOG_RATIO = Math.log(FFT_MAX_HZ / FFT_MIN_HZ);

const FREQ_GRID_TICKS: ReadonlyArray<{ hz: number; label: string; normX: number }> = [
  { hz: 100, label: "100" },
  { hz: 250, label: "250" },
  { hz: 500, label: "500" },
  { hz: 1_000, label: "1k" },
  { hz: 2_000, label: "2k" },
  { hz: 5_000, label: "5k" },
  { hz: 10_000, label: "10k" },
].map((t) => ({
  ...t,
  normX: Math.log(t.hz / FFT_MIN_HZ) / FFT_LOG_RATIO,
}));

const DB_GRID_TICKS: ReadonlyArray<{ label: string; normY: number }> = [
  { label: "-10", normY: 0.22 },
  { label: "-30", normY: 0.5 },
  { label: "-50", normY: 0.78 },
];

export interface EnergyTierCurvePalette {
  stroke: string;
  fillTop: string;
  fillBottom: string;
  peakStroke: string;
}

export function getEnergyTierCurveColors(
  tier: EnergyTier,
): EnergyTierCurvePalette {
  switch (tier) {
    case "high":
      return {
        stroke: "#FF5500",
        fillTop: "rgba(255, 85, 0, 0.24)",
        fillBottom: "rgba(255, 85, 0, 0.01)",
        peakStroke: "rgba(255, 85, 0, 0.58)",
      };
    case "medium":
      return {
        stroke: "#8833AA",
        fillTop: "rgba(136, 51, 170, 0.28)",
        fillBottom: "rgba(136, 51, 170, 0.01)",
        peakStroke: "rgba(136, 51, 170, 0.62)",
      };
    case "low":
      return {
        stroke: "#2255AA",
        fillTop: "rgba(34, 85, 170, 0.30)",
        fillBottom: "rgba(34, 85, 170, 0.01)",
        peakStroke: "rgba(34, 85, 170, 0.65)",
      };
    default:
      return {
        stroke: "#8898A8",
        fillTop: "rgba(136, 152, 168, 0.14)",
        fillBottom: "rgba(136, 152, 168, 0.01)",
        peakStroke: "rgba(136, 152, 168, 0.42)",
      };
  }
}

export function bandIndexToHz(idx: number, count = BAND_COUNT): number {
  const norm = (idx + 0.5) / Math.max(1, count);
  return FFT_MIN_HZ * Math.exp(norm * FFT_LOG_RATIO);
}

export function formatFrequencyHz(hz: number): string {
  if (hz >= 1_000) {
    return `${(hz / 1_000).toFixed(hz >= 10_000 ? 0 : 1)} kHz`;
  }
  return `${Math.round(hz)} Hz`;
}

/**
 * Builds a smooth Catmull-Rom cubic Bezier SVG path clamped within `[yMin, yMax]`
 * so the FFT curve flows organically without overshooting floor or ceiling bounds.
 */
export function buildSmoothSpectrumCurve(
  points: ReadonlyArray<{ x: number; y: number }>,
  yMin: number,
  yMax: number,
): string {
  if (points.length === 0) return "";
  if (points.length === 1) {
    return `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  }
  const clampY = (y: number) => Math.max(yMin, Math.min(yMax, y));
  let d = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = clampY(p1.y + (p2.y - p0.y) / 6);
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = clampY(p2.y - (p3.y - p1.y) / 6);
    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return d;
}

function readInitialMode(): "spectrum" | "classic" {
  try {
    if (typeof window !== "undefined") {
      const saved = window.localStorage.getItem(SPECTRUM_MODE_KEY);
      if (saved === "classic") return "classic";
    }
  } catch {
    // ignore storage errors
  }
  return "spectrum";
}

function tierBadgeClass(tier: EnergyTier): string {
  switch (tier) {
    case "high":
      return "bg-ember/25 border-ember text-frost";
    case "medium":
      return "bg-plum/25 border-plum text-frost";
    case "low":
      return "bg-cobalt/25 border-cobalt text-frost";
    default:
      return "bg-ink border-steel text-fog";
  }
}

const SVG_W = 320;
const SVG_H = 96;
const PLOT_TOP = 15;
const PLOT_BOTTOM = 92;
const PLOT_SPAN = PLOT_BOTTOM - PLOT_TOP;

export function LiveSpectrumDisplay({
  metrics,
  tier,
  compact = false,
  embedded = false,
}: {
  metrics: LiveAudioMetrics;
  tier: EnergyTier;
  compact?: boolean;
  embedded?: boolean;
}) {
  const [mode, setMode] = useState<"spectrum" | "classic">(readInitialMode);
  const gradId = useId().replace(/:/g, "");
  const peakHoldRef = useRef<number[]>(new Array(BAND_COUNT).fill(0));
  const lastPeakUpdateMsRef = useRef<number>(Date.now());

  const toggleMode = () => {
    const next = mode === "spectrum" ? "classic" : "spectrum";
    setMode(next);
    try {
      window.localStorage.setItem(SPECTRUM_MODE_KEY, next);
    } catch {
      // ignore storage errors
    }
  };

  const rawBands = metrics.spectrum_bands;
  const bands: number[] =
    rawBands && rawBands.length > 0
      ? rawBands.slice(0, BAND_COUNT).map((v) => Math.max(0, Math.min(1, v || 0)))
      : Array.from({ length: BAND_COUNT }, (_, idx) => {
          const t = idx / (BAND_COUNT - 1);
          const bass = Math.max(0, Math.min(1, metrics.bass_energy || 0));
          const mid = Math.max(
            0,
            Math.min(1, metrics.mid_energy ?? metrics.rms_level ?? 0),
          );
          const high = Math.max(0, Math.min(1, metrics.high_energy || 0));
          if (t < 0.35) return bass * (1 - t * 0.4);
          if (t < 0.7) return mid * (0.85 + 0.15 * Math.sin(idx * 1.1));
          return high * (0.8 + 0.2 * Math.cos(idx * 0.9));
        });

  // Maintain time-based decaying peak-hold envelope (~1.5 s release) for the dashed secondary curve
  const nowMs = Date.now();
  const dtSec = Math.max(
    0,
    Math.min(0.25, (nowMs - lastPeakUpdateMsRef.current) / 1000),
  );
  lastPeakUpdateMsRef.current = nowMs;
  const decayFactor = Math.exp(-dtSec / 1.5);
  const peakBands = peakHoldRef.current;
  for (let i = 0; i < BAND_COUNT; i++) {
    const v = bands[i] ?? 0;
    const decayed = (peakBands[i] ?? 0) * decayFactor;
    peakBands[i] = v >= decayed ? v : decayed < 0.004 ? 0 : decayed;
  }

  const curveColors = getEnergyTierCurveColors(tier);
  const toPoint = (level: number, idx: number) => ({
    x: (idx / (BAND_COUNT - 1)) * SVG_W,
    y: PLOT_BOTTOM - level * PLOT_SPAN,
  });

  const livePoints = bands.map(toPoint);
  const peakPoints = peakBands.map(toPoint);
  const liveCurvePath = buildSmoothSpectrumCurve(
    livePoints,
    PLOT_TOP,
    PLOT_BOTTOM,
  );
  const areaFillPath = `${liveCurvePath} L ${SVG_W} ${PLOT_BOTTOM} L 0 ${PLOT_BOTTOM} Z`;
  const peakCurvePath = buildSmoothSpectrumCurve(
    peakPoints,
    PLOT_TOP,
    PLOT_BOTTOM,
  );

  // Locate dominant live spectral peak for the HOFA-style peak ring & Hz readout
  let dominantIdx = 0;
  let dominantVal = 0;
  for (let i = 0; i < bands.length; i++) {
    if (bands[i] > dominantVal) {
      dominantVal = bands[i];
      dominantIdx = i;
    }
  }
  const hasActivePeak = dominantVal >= 0.12;
  const peakPoint = livePoints[dominantIdx] ?? { x: 0, y: PLOT_BOTTOM };
  const peakNormX = peakPoint.x / SVG_W;
  const peakNormY = peakPoint.y / SVG_H;
  const peakHzLabel = formatFrequencyHz(bandIndexToHz(dominantIdx, BAND_COUNT));

  return (
    <div
      data-testid="live-spectrum-display"
      className={
        embedded
          ? "flex flex-col gap-1.5"
          : "bg-pitch border border-steel/80 rounded p-2 flex flex-col gap-1.5"
      }
    >
      <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
        <div className="flex items-center gap-1.5">
          <span className="text-fog uppercase">
            {mode === "spectrum" ? "FFT Spectrum" : "Audio Meters"}
          </span>
          {!embedded && (
            <span
              data-testid="live-spectrum-tier-badge"
              className={`px-1.5 py-0.5 rounded border text-[9px] font-semibold uppercase ${tierBadgeClass(tier)}`}
            >
              {formatEnergyTierLabel(tier)}
            </span>
          )}
        </div>
        <button
          type="button"
          data-testid="live-spectrum-mode-toggle"
          onClick={toggleMode}
          title={
            mode === "spectrum"
              ? "Switch to classic 3-band meter"
              : "Switch to curved FFT spectrum"
          }
          className="px-1.5 py-0.5 rounded border border-steel bg-ink text-mist hover:border-fog flex items-center gap-1 text-[9px]"
        >
          {mode === "spectrum" ? (
            <>
              <SlidersHorizontal className="w-2.5 h-2.5" />
              <span>Classic</span>
            </>
          ) : (
            <>
              <BarChart3 className="w-2.5 h-2.5" />
              <span>Spectrum</span>
            </>
          )}
        </button>
      </div>

      {mode === "spectrum" ? (
        <div
          data-testid="live-spectrum-bars"
          data-energy-tier={tier}
          aria-label="Real-time 24-band FFT spectrum"
          className={`relative w-full bg-void rounded border border-steel/60 overflow-hidden select-none ${
            compact ? "h-24" : "h-28"
          }`}
        >
          {/* SVG Logarithmic Grid + Smooth Peak-Hold Dashed Trace + Live Energy-Tier Spline */}
          <svg
            viewBox={`0 0 ${SVG_W} ${SVG_H}`}
            preserveAspectRatio="none"
            className="w-full h-full block"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={curveColors.fillTop} />
                <stop offset="100%" stopColor={curveColors.fillBottom} />
              </linearGradient>
            </defs>

            {/* Vertical logarithmic frequency gridlines */}
            {FREQ_GRID_TICKS.map((tick) => {
              const x = tick.normX * SVG_W;
              return (
                <line
                  key={tick.label}
                  x1={x}
                  y1={0}
                  x2={x}
                  y2={SVG_H}
                  stroke="#4A5A6A"
                  strokeOpacity={0.22}
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}

            {/* Horizontal dB gridlines */}
            {DB_GRID_TICKS.map((tick) => {
              const y = PLOT_TOP + tick.normY * PLOT_SPAN;
              return (
                <line
                  key={tick.label}
                  x1={0}
                  y1={y}
                  x2={SVG_W}
                  y2={y}
                  stroke="#4A5A6A"
                  strokeOpacity={0.2}
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}

            {/* Soft gradient fill under live FFT spline */}
            <path d={areaFillPath} fill={`url(#${gradId})`} />

            {/* Dashed peak-hold curve (HOFA secondary trace) */}
            <path
              data-testid="live-spectrum-peak-curve"
              d={peakCurvePath}
              fill="none"
              stroke={curveColors.peakStroke}
              strokeWidth={1.15}
              strokeDasharray="3 2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              style={{ transition: "stroke 220ms ease" }}
            />

            {/* Primary curved FFT spline colored by active Energy Tier */}
            <path
              data-testid="live-spectrum-curve"
              d={liveCurvePath}
              fill="none"
              stroke={curveColors.stroke}
              strokeWidth={1.9}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              style={{
                transition: "stroke 220ms ease",
                filter: `drop-shadow(0 0 3px ${curveColors.fillTop})`,
              }}
            />
          </svg>

          {/* Crisp non-stretched logarithmic Hz labels across top axis */}
          <div className="pointer-events-none absolute inset-x-0 top-0.5 h-3 font-mono text-[8px] leading-none text-fog/75">
            {FREQ_GRID_TICKS.map((tick) => (
              <span
                key={tick.label}
                className="absolute -translate-x-1/2"
                style={{ left: `${tick.normX * 100}%` }}
              >
                {tick.label}
              </span>
            ))}
          </div>

          {/* Crisp right-edge dB scale labels */}
          <div className="pointer-events-none absolute inset-y-0 right-1 font-mono text-[7px] leading-none text-fog/55">
            {DB_GRID_TICKS.map((tick) => {
              const topPct =
                ((PLOT_TOP + tick.normY * PLOT_SPAN) / SVG_H) * 100;
              return (
                <span
                  key={tick.label}
                  className="absolute right-0 -translate-y-1/2"
                  style={{ top: `${topPct}%` }}
                >
                  {tick.label}
                </span>
              );
            })}
          </div>

          {/* Dominant spectral peak ring + compact Hz callout (shown when signal is active) */}
          {hasActivePeak && (
            <>
              <span
                data-testid="live-spectrum-peak-dot"
                className="pointer-events-none absolute w-2.5 h-2.5 rounded-full border-[1.5px] -translate-x-1/2 -translate-y-1/2"
                style={{
                  left: `${peakNormX * 100}%`,
                  top: `${peakNormY * 100}%`,
                  borderColor: curveColors.stroke,
                  boxShadow: `0 0 6px ${curveColors.fillTop}`,
                }}
              />
              <span
                data-testid="live-spectrum-peak-label"
                className="pointer-events-none absolute top-3.5 px-1.5 py-0.5 rounded bg-pitch/90 border font-mono text-[8px] leading-none text-frost whitespace-nowrap -translate-x-1/2"
                style={{
                  left: `${Math.max(16, Math.min(82, peakNormX * 100))}%`,
                  borderColor: curveColors.stroke,
                }}
              >
                {peakHzLabel}
              </span>
            </>
          )}
        </div>
      ) : (
        <div
          data-testid="live-classic-meters"
          className="grid grid-cols-3 gap-1.5 font-mono text-[10px]"
        >
          {[
            { label: "BASS", value: metrics.bass_energy, bar: "bg-cobalt" },
            {
              label: "MID",
              value: metrics.mid_energy ?? metrics.rms_level,
              bar: "bg-plum",
            },
            { label: "HIGH", value: metrics.high_energy, bar: "bg-ember" },
          ].map((m) => (
            <div key={m.label} className="flex flex-col gap-0.5">
              <div className="flex items-center justify-between text-[9px] text-fog">
                <span>{m.label}</span>
                <span className="text-mist">
                  {Math.round(Math.max(0, Math.min(1, m.value || 0)) * 100)}%
                </span>
              </div>
              <div className="h-2 rounded bg-ink border border-steel/60 overflow-hidden">
                <div
                  className={`h-full transition-all duration-75 ${m.bar}`}
                  style={{
                    width: `${Math.round(Math.max(0, Math.min(1, m.value || 0)) * 100)}%`,
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
