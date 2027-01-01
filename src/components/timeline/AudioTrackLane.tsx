import {
memo,
useEffect,
useLayoutEffect,
useRef,
useState
} from "react";
import {
getDecodedAudioAsset
} from "../../lib/audioEngine";
import {
classifyEnergyTier,
TIER_COLORS
} from "../../lib/autoTimelineLogic";
import {
createDefaultEnergyProfile,
type EnergyProfileDef
} from "../../lib/liveControlLogic";
import {
type AudioAnalysisResult
} from "../../lib/mixerLogic";
import {
computeRgbWaveformColor,
sampleBandPeaksForColumn,
type WaveformRenderMode
} from "../../lib/timelineLogic";


export type DragMode =
  | "move"
  | "duplicate_move"
  | "trim_start"
  | "trim_end"
  | "fade_in"
  | "fade_out"
  | "transition_left"
  | "transition_right"
  | "roll_cut"
  | "scrub"
  | "loop_in"
  | "loop_out";

export interface ClipDragState {
  mode: DragMode;
  trackId?: string;
  clipIndex?: number;
  initialClientX: number;
  initialStartSec: number;
  initialDurationSec: number;
  initialFadeInSec: number;
  initialFadeOutSec: number;
  initialTransitionInSec?: number;
  maxTransitionSec?: number;
  naturalCycleSec?: number;
}

export function quantizeWaveformBackingWidth(clipWidthPx: number, dpr: number): number {
  const safeWidth = Number.isFinite(clipWidthPx) ? clipWidthPx : 64;
  const desired = Math.max(64, Math.round(safeWidth * dpr));
  // Power-of-2 buckets (256..8192) let the GPU scale smoothly during zooming
  // without wiping/reallocating the canvas texture on every single zoom step.
  const pow2 = 1 << Math.ceil(Math.log2(desired));
  return Math.min(8192, Math.max(256, pow2));
}

export const ClipWaveformCanvas = memo(function ClipWaveformCanvas({
  audioFile,
  analysis,
  clipDurationSec,
  backingWidthPx,
  clipLeftPx = 0,
  clipWidthPx = 0,
  scrollContainerRef,
  waveformMode = "three_band",
  showTransients,
  showKicks = true,
  showSnares = true,
  energyAnalysis,
  activeProfile,
  showEnergyOverlay = true,
  clipStartSec = 0,
  bpm = 120,
  beatGridMarkers,
  clipBorderPx = 1,
  testId,
}: {
  audioFile: string;
  analysis?: AudioAnalysisResult;
  clipDurationSec: number;
  backingWidthPx: number;
  clipLeftPx?: number;
  clipWidthPx?: number;
  scrollContainerRef?: React.RefObject<HTMLDivElement | null>;
  waveformMode?: WaveformRenderMode;
  showTransients: boolean;
  showKicks?: boolean;
  showSnares?: boolean;
  energyAnalysis?: import("../../lib/mixerLogic").TrackEnergyAnalysis;
  activeProfile?: EnergyProfileDef;
  showEnergyOverlay?: boolean;
  clipStartSec?: number;
  bpm?: number;
  beatGridMarkers?: ReadonlyArray<number>;
  clipBorderPx?: number;
  testId: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [sizeTick, setSizeTick] = useState(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    const scroller = scrollContainerRef?.current ?? null;
    const observers: ResizeObserver[] = [];
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(() => setSizeTick((t) => t + 1));
      if (canvas) ro.observe(canvas);
      if (scroller) ro.observe(scroller);
      observers.push(ro);
    }
    let rafId: number | null = null;
    const onScroll = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        setSizeTick((t) => t + 1);
      });
    };
    if (scroller) {
      scroller.addEventListener("scroll", onScroll, { passive: true });
    }
    return () => {
      for (const ro of observers) ro.disconnect();
      if (scroller) scroller.removeEventListener("scroll", onScroll);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [scrollContainerRef]);

  // Compute viewport-windowed horizontal slice inside this clip so the canvas never exceeds
  // GPU texture limits or stretches when zoomed in on long songs.
  const scroller = scrollContainerRef?.current ?? null;
  const scrollerW = scroller?.clientWidth ?? 0;
  const scrollLeft = scroller?.scrollLeft ?? 0;
  const totalClipW = clipWidthPx > 0 ? clipWidthPx : 0;
  const useWindowing = totalClipW > 0 && scrollerW > 0;
  let winStartPx = 0;
  let winEndPx = totalClipW;
  if (useWindowing) {
    const overscanPx = 160;
    const trackHeaderPx = 144;
    winStartPx = Math.max(
      0,
      Math.floor(scrollLeft - trackHeaderPx - clipLeftPx - overscanPx),
    );
    winEndPx = Math.min(
      Math.ceil(totalClipW),
      Math.ceil(scrollLeft + scrollerW - clipLeftPx + overscanPx),
    );
  }
  const winWidthPx = useWindowing ? Math.max(0, winEndPx - winStartPx) : 0;
  const effWinStartPx = useWindowing ? winStartPx : 0;
  const effWinEndPx = useWindowing ? winEndPx : 0;
  const effTotalClipW = useWindowing ? totalClipW : 0;

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (useWindowing && winWidthPx <= 0) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext("2d");
    } catch {
      ctx = null;
    }
    if (!ctx) return;

    const dpr =
      typeof window !== "undefined"
        ? Math.min(3, Math.max(1, window.devicePixelRatio || 1))
        : 1;
    const measuredW = useWindowing ? winWidthPx : canvas.clientWidth;
    const measuredH = canvas.clientHeight;
    const targetW =
      measuredW > 0 ? Math.round(measuredW * dpr) : Math.round(backingWidthPx);
    const targetH =
      measuredH > 0 ? Math.round(measuredH * dpr) : Math.round(44 * dpr);
    const backingW = Math.max(32, Math.min(8192, targetW));
    const backingH = Math.max(20, targetH);

    if (canvas.width !== backingW) canvas.width = backingW;
    if (canvas.height !== backingH) canvas.height = backingH;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, backingW, backingH);

    const midY = backingH / 2;
    const halfH = backingH * 0.44;
    const safeClipDur = Math.max(0.05, clipDurationSec);
    const winStartFrac = useWindowing && effTotalClipW > 0 ? effWinStartPx / effTotalClipW : 0;
    const winEndFrac = useWindowing && effTotalClipW > 0 ? Math.min(1, effWinEndPx / effTotalClipW) : 1;
    const winStartSec = winStartFrac * safeClipDur;
    const winEndSec = Math.max(winStartSec + 1e-4, winEndFrac * safeClipDur);
    const winDurSec = winEndSec - winStartSec;
    const timeToX = (tSec: number) => ((tSec - winStartSec) / winDurSec) * backingW;

    // Subtle center zero-crossing line
    ctx.fillStyle = "rgba(148, 163, 184, 0.22)";
    ctx.fillRect(0, Math.round(midY), backingW, Math.max(1, Math.round(dpr * 0.5)));

    const drawRect = (x: number, y: number, w: number, h: number) => {
      if (typeof ctx.rect === "function") {
        ctx.rect(x, y, w, h);
      } else {
        ctx.fillRect(x, y, w, h);
      }
    };

    const asset = getDecodedAudioAsset(audioFile);
    const monoPcm = asset?.monoPcm;
    const bandPeaks = analysis?.waveform_band_peaks;
    const hasBands = Boolean(bandPeaks && bandPeaks.length > 0);
    const assetDur = Math.max(0.05, analysis?.duration_sec || clipDurationSec);

    if (waveformMode === "three_band" && hasBands && bandPeaks) {
      // Club-standard DJ 3-Band layered waveform: Blue (Bass) -> Amber (Mid) -> Frost White (High)
      const startBin = (winStartSec / assetDur) * bandPeaks.length;
      const endBin = (winEndSec / assetDur) * bandPeaks.length;
      const binsPerCol = (endBin - startBin) / backingW;

      const drawBandLayer = (
        selector: (bp: { low: number; mid: number; high: number }) => number,
        scale: number,
        fillStyle: string,
      ) => {
        ctx.fillStyle = fillStyle;
        ctx.beginPath();
        for (let x = 0; x < backingW; x++) {
          const bp = sampleBandPeaksForColumn(
            bandPeaks,
            startBin + x * binsPerCol,
            startBin + (x + 1) * binsPerCol,
          );
          const amp = selector(bp) * scale;
          if (amp <= 0.005) continue;
          const h = Math.max(1, Math.round(amp * halfH * 2));
          drawRect(x, Math.round(midY - h / 2), 1, h);
        }
        ctx.fill();
      };

      drawBandLayer((bp) => bp.low, 1.0, "rgba(37, 99, 235, 0.88)");
      drawBandLayer((bp) => bp.mid, 0.82, "rgba(245, 158, 11, 0.84)");
      drawBandLayer((bp) => bp.high, 0.62, "rgba(242, 246, 251, 0.94)");
    } else if (waveformMode === "rgb" && hasBands && bandPeaks) {
      // DJ RGB frequency-blended waveform tinted per column by Low/Mid/High energy ratios
      const startBin = (winStartSec / assetDur) * bandPeaks.length;
      const endBin = (winEndSec / assetDur) * bandPeaks.length;
      const binsPerCol = (endBin - startBin) / backingW;
      const peaks = analysis?.waveform_peaks ?? [];
      const peakStart = (winStartSec / assetDur) * peaks.length;
      const peakSpan = ((winEndSec - winStartSec) / assetDur) * peaks.length;
      const hasPcm = Boolean(monoPcm && monoPcm.length > 0 && asset && asset.sampleRate > 0);
      const pcmStart = hasPcm ? Math.floor(winStartSec * asset!.sampleRate) : 0;
      const pcmPerCol = hasPcm ? (winDurSec * asset!.sampleRate) / backingW : 0;

      for (let x = 0; x < backingW; x++) {
        const bp = sampleBandPeaksForColumn(
          bandPeaks,
          startBin + x * binsPerCol,
          startBin + (x + 1) * binsPerCol,
        );
        let env: number;
        if (hasPcm && monoPcm) {
          const s0 = Math.max(0, Math.min(monoPcm.length - 1, Math.floor(pcmStart + x * pcmPerCol)));
          const s1 = Math.min(monoPcm.length, Math.max(s0 + 1, Math.floor(pcmStart + (x + 1) * pcmPerCol)));
          const stride = Math.max(1, Math.floor((s1 - s0) / 32));
          let maxAmp = 0;
          for (let i = s0; i < s1; i += stride) {
            const a = Math.abs(monoPcm[i]);
            if (a > maxAmp) maxAmp = a;
          }
          env = maxAmp;
        } else if (peaks.length > 0) {
          const pIdx = Math.max(
            0,
            Math.min(peaks.length - 1, Math.floor(peakStart + (x / backingW) * peakSpan)),
          );
          const pk = peaks[pIdx];
          env = pk
            ? Math.max(Math.abs(pk.max), Math.abs(pk.min))
            : Math.max(bp.low, bp.mid, bp.high);
        } else {
          env = Math.max(bp.low, bp.mid, bp.high);
        }
        const h = Math.max(1, Math.round(env * halfH * 2));
        ctx.fillStyle = computeRgbWaveformColor(bp.low, bp.mid, bp.high);
        ctx.fillRect(x, Math.round(midY - h / 2), 1, h);
      }
    } else if (monoPcm && monoPcm.length > 0 && asset.sampleRate > 0) {
      // Sample directly from decoded PCM at native 1:1 physical pixel resolution (batched path fills)
      const sWinStart = Math.max(0, Math.min(monoPcm.length, Math.floor(winStartSec * asset.sampleRate)));
      const sWinEnd = Math.min(monoPcm.length, Math.max(sWinStart + 1, Math.ceil(winEndSec * asset.sampleRate)));
      const samplesPerCol = (sWinEnd - sWinStart) / backingW;

      const rmsBars: Array<[number, number, number]> = [];

      ctx.fillStyle = "rgba(56, 189, 248, 0.48)";
      ctx.beginPath();
      for (let x = 0; x < backingW; x++) {
        const sStart = Math.floor(sWinStart + x * samplesPerCol);
        const sEnd = Math.min(
          sWinEnd,
          Math.max(sStart + 1, Math.floor(sWinStart + (x + 1) * samplesPerCol)),
        );
        const stride = Math.max(1, Math.floor((sEnd - sStart) / 64));
        let min = 1;
        let max = -1;
        let sumSq = 0;
        let count = 0;
        for (let i = sStart; i < sEnd; i += stride) {
          const s = monoPcm[i];
          if (s < min) min = s;
          if (s > max) max = s;
          sumSq += s * s;
          count += 1;
        }
        if (count === 0) continue;
        const yTop = Math.floor(midY - Math.max(0, max) * halfH);
        const yBot = Math.ceil(midY - Math.min(0, min) * halfH);
        const h = Math.max(1, yBot - yTop);
        ctx.rect(x, yTop, 1, h);

        const rms = Math.sqrt(sumSq / count);
        const rmsH = Math.max(1, Math.round(rms * halfH * 2));
        rmsBars.push([x, Math.round(midY - rmsH / 2), rmsH]);
      }
      ctx.fill();

      ctx.fillStyle = "rgba(125, 211, 252, 0.85)";
      ctx.beginPath();
      for (const [x, y, h] of rmsBars) {
        ctx.rect(x, y, 1, h);
      }
      ctx.fill();
    } else if (analysis && analysis.waveform_peaks.length > 0) {
      const peaks = analysis.waveform_peaks;
      const peakStart = (winStartSec / assetDur) * peaks.length;
      const peakSpan = (winDurSec / assetDur) * peaks.length;

      ctx.fillStyle = "rgba(56, 189, 248, 0.65)";
      ctx.beginPath();
      for (let x = 0; x < backingW; x++) {
        const pIdx = Math.max(
          0,
          Math.min(peaks.length - 1, Math.floor(peakStart + (x / backingW) * peakSpan)),
        );
        const pk = peaks[pIdx];
        if (!pk) continue;
        const yTop = Math.floor(midY - Math.max(0, pk.max) * halfH);
        const yBot = Math.ceil(midY - Math.min(0, pk.min) * halfH);
        ctx.rect(x, yTop, 1, Math.max(1, yBot - yTop));
      }
      ctx.fill();
    }

    // Crisp color-coded transient tick markers with dark halo for legibility over dense 3-band waveforms
    if (showTransients && analysis && analysis.transients.length > 0) {
      const pipH = Math.max(4, Math.round(backingH * 0.24));
      const kickW = Math.max(1, Math.round(dpr));
      const snareH = Math.round(pipH * 0.65);

      if (showKicks) {
        ctx.fillStyle = "rgba(10, 15, 24, 0.78)";
        ctx.beginPath();
        for (const m of analysis.transients) {
          if (m.band !== "kick" || m.time_sec < winStartSec - 0.05 || m.time_sec > winEndSec + 0.05) continue;
          const x = Math.round(timeToX(m.time_sec));
          drawRect(x - 1, 0, kickW + 2, pipH + 1);
          drawRect(x - 1, backingH - pipH - 1, kickW + 2, pipH + 1);
        }
        ctx.fill();

        ctx.fillStyle = "rgba(255, 85, 0, 0.98)";
        ctx.beginPath();
        for (const m of analysis.transients) {
          if (m.band !== "kick" || m.time_sec < winStartSec - 0.05 || m.time_sec > winEndSec + 0.05) continue;
          const x = Math.round(timeToX(m.time_sec));
          drawRect(x, 0, kickW, pipH);
          drawRect(x, backingH - pipH, kickW, pipH);
        }
        ctx.fill();
      }

      if (showSnares) {
        ctx.fillStyle = "rgba(34, 211, 238, 0.85)";
        ctx.beginPath();
        for (const m of analysis.transients) {
          if (m.band !== "snare" || m.time_sec < winStartSec - 0.05 || m.time_sec > winEndSec + 0.05) continue;
          const x = Math.round(timeToX(m.time_sec));
          drawRect(x, backingH - snareH, 1, snareH);
        }
        ctx.fill();
      }
    }

    // Crisp beat & downbeat bar grid lines synced 1:1 with the Timeline's beatGridMarkers
    if (beatGridMarkers && beatGridMarkers.length > 0 && clipDurationSec > 0.25) {
      const beatSec = 60 / Math.max(20, Math.min(300, bpm || 120));
      const pxPerBeat = (beatSec / winDurSec) * backingW;
      const barLineW = Math.max(1, Math.round(dpr));
      const borderOffsetPx = clipBorderPx * dpr;
      const showSubBeats = pxPerBeat >= 18;
      const majorBarMod = pxPerBeat * 4 < 24 ? 16 : 4;

      const subBeatXs: number[] = [];
      const barXs: number[] = [];
      for (let bIdx = 0; bIdx < beatGridMarkers.length; bIdx++) {
        const tLocal = beatGridMarkers[bIdx] - clipStartSec;
        if (tLocal < winStartSec - 0.05) continue;
        if (tLocal > winEndSec + 0.05) break;
        const x = Math.round(timeToX(tLocal) - borderOffsetPx);
        if (x < -2 || x > backingW + 2) continue;
        if (bIdx % majorBarMod === 0) {
          barXs.push(x);
        } else if (showSubBeats && bIdx % 4 !== 0) {
          subBeatXs.push(x);
        } else if (showSubBeats && bIdx % 4 === 0) {
          subBeatXs.push(x);
        }
      }

      if (subBeatXs.length > 0) {
        ctx.fillStyle = "rgba(232, 238, 246, 0.14)";
        ctx.beginPath();
        for (const x of subBeatXs) drawRect(x, 0, 1, backingH);
        ctx.fill();
      }

      if (barXs.length > 0) {
        ctx.fillStyle = "rgba(10, 15, 24, 0.55)";
        ctx.beginPath();
        for (const x of barXs) drawRect(x - 1, 0, barLineW + 2, backingH);
        ctx.fill();
        ctx.fillStyle = "rgba(242, 246, 251, 0.42)";
        ctx.beginPath();
        for (const x of barXs) drawRect(x, 0, barLineW, backingH);
        ctx.fill();
      }
    }

    // Whole-track energy curve polyline + 4px tier ribbon
    if (
      showEnergyOverlay &&
      energyAnalysis &&
      energyAnalysis.energy.length > 0 &&
      clipDurationSec > 0.05
    ) {
      const hop = Math.max(0.01, energyAnalysis.frame_hop_sec || 0.1);
      const ribbonH = Math.max(2, Math.round(4 * dpr));
      const curveTop = Math.round(3 * dpr);
      const curveH = Math.max(4, backingH - ribbonH - curveTop - Math.round(2 * dpr));
      const prof = activeProfile ?? createDefaultEnergyProfile("ep_disp", "Display");

      // 4px tier ribbon along the bottom
      const frameCount = energyAnalysis.energy.length;
      const iStart = Math.max(0, Math.floor(winStartSec / hop) - 1);
      for (let i = iStart; i < frameCount; i++) {
        const tAudio = i * hop;
        if (tAudio > winEndSec + hop) break;
        const x0 = Math.floor(timeToX(tAudio));
        const x1 = Math.max(x0 + 1, Math.ceil(timeToX(tAudio + hop)));
        const tier = classifyEnergyTier(
          energyAnalysis.energy[i],
          energyAnalysis.rms_dbfs[i] ?? -20,
          prof,
        );
        ctx.fillStyle = TIER_COLORS[tier];
        ctx.fillRect(x0, backingH - ribbonH, x1 - x0, ribbonH);
      }

      // Energy polyline (mist #E8EEF6 at 70% opacity)
      ctx.strokeStyle = "rgba(232, 238, 246, 0.7)";
      ctx.lineWidth = Math.max(1, Math.round(1.5 * dpr));
      ctx.beginPath();
      let started = false;
      for (let i = iStart; i < frameCount; i++) {
        const tAudio = i * hop;
        if (tAudio > winEndSec + hop) break;
        const x = timeToX(tAudio);
        const y = curveTop + (1 - Math.max(0, Math.min(1, energyAnalysis.energy[i]))) * curveH;
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.stroke();
    }
  }, [
    audioFile,
    analysis,
    clipDurationSec,
    backingWidthPx,
    useWindowing,
    effWinStartPx,
    effWinEndPx,
    winWidthPx,
    effTotalClipW,
    waveformMode,
    showTransients,
    showKicks,
    showSnares,
    energyAnalysis,
    activeProfile,
    showEnergyOverlay,
    clipStartSec,
    bpm,
    beatGridMarkers,
    clipBorderPx,
    sizeTick,
  ]);

  return (
    <canvas
      ref={canvasRef}
      data-testid={testId}
      style={
        useWindowing
          ? { left: `${winStartPx}px`, width: `${winWidthPx}px`, top: 0, height: "100%" }
          : undefined
      }
      className={
        useWindowing
          ? "pointer-events-none absolute"
          : "pointer-events-none absolute inset-0 w-full h-full"
      }
    />
  );
});

