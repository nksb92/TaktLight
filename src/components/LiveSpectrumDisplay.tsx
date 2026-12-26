import { BarChart3, SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import {
  type EnergyTier,
  formatEnergyTierLabel,
  type LiveAudioMetrics,
} from "../lib/liveControlLogic";

const SPECTRUM_MODE_KEY = "taktlight.liveSpectrumMode";
const BAND_COUNT = 24;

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
              : "Switch to 24-band FFT spectrum"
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
          aria-label="Real-time 24-band FFT spectrum"
          className={`flex items-end gap-[2px] w-full bg-void/70 rounded px-1.5 py-1 border border-steel/50 ${
            compact ? "h-12" : "h-16"
          }`}
        >
          {bands.map((level, idx) => {
            const pct = Math.max(4, Math.round(level * 100));
            const colorClass =
              idx < 8
                ? "bg-cobalt"
                : idx < 16
                  ? "bg-plum"
                  : level > 0.72
                    ? "bg-ember"
                    : "bg-ember/80";
            return (
              <div
                key={idx}
                className="flex-1 h-full flex items-end"
              >
                <div
                  className={`w-full rounded-t-[1px] transition-all duration-75 ${colorClass}`}
                  style={{ height: `${pct}%` }}
                />
              </div>
            );
          })}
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
