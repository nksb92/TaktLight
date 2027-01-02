import type { LiveAudioConfig, LiveAudioMetrics } from "./liveControlLogic";
import {
  type ActiveSceneInstance,
  type ColorPaletteDef,
  type FxBlockDef,
  type SceneDef,
  type StepPhaserStepDef,
  type Waveform1D,
  snapSoftwareStrobeHz,
} from "./mixerLogic";
import {
  type MotionShape2D,
  evaluateMotion2DPhase,
} from "./movingHeadLogic";
import { type OrderRuleStr, computeOrderU } from "./patchLogic";

export interface LiveSceneClockInput {
  selectedSceneId: string | null;
  selectedScene: SceneDef | null;
  selectedBlock: FxBlockDef | null;
  activeScenes: ReadonlyArray<ActiveSceneInstance>;
  studioBlindMode: boolean;
  liveBpm: number;
  speedMultiplier: number;
  speedFrozen: boolean;
  beatAnchorValue: number;
  beatAnchorPerfMs: number;
  telemetryTSec: number;
  nowPerfMs: number;
}

export interface LiveSceneClockSample {
  playing: boolean;
  isBlind: boolean;
  tLocal: number;
  bLocal: number;
  bBlock: number;
  cycleCycles: number;
}

function remEuclid(value: number, mod: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(mod) || mod <= 0) return 0;
  return ((value % mod) + mod) % mod;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

/** Deterministic 32-bit hash matching Rust `show::spatial::hash_u32` bit-for-bit. */
export function hashU32(x: number): number {
  let h = (x >>> 0) ^ ((x >>> 0) >>> 16);
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h >>> 0;
}

export function sampleLiveSceneClock(
  input: LiveSceneClockInput,
): LiveSceneClockSample {
  const {
    selectedSceneId,
    selectedScene,
    selectedBlock,
    activeScenes,
    studioBlindMode,
    liveBpm,
    speedMultiplier,
    speedFrozen,
    beatAnchorValue,
    beatAnchorPerfMs,
    telemetryTSec,
    nowPerfMs,
  } = input;

  const activeInst = selectedSceneId
    ? activeScenes.find(
        (a) => a.scene_id === selectedSceneId && a.release_t_sec === null,
      ) ?? null
    : null;
  const isBlind = Boolean(studioBlindMode && selectedSceneId);
  const playing = Boolean(activeInst || isBlind);

  if (!playing) {
    return {
      playing: false,
      isBlind: false,
      tLocal: 0,
      bLocal: 0,
      bBlock: 0,
      cycleCycles: 0,
    };
  }

  const effBpm = speedFrozen ? 0 : liveBpm * Math.max(0, speedMultiplier);
  const dtSinceAnchor = Math.max(0, (nowPerfMs - beatAnchorPerfMs) / 1000);
  const bNow = beatAnchorValue + dtSinceAnchor * (effBpm / 60);
  const tNow = telemetryTSec + dtSinceAnchor;

  const tLocal = activeInst
    ? Math.max(0, tNow - activeInst.trigger_t_sec)
    : Math.max(0, nowPerfMs / 1000);
  const bLocal = activeInst ? Math.max(0, bNow - activeInst.trigger_beat) : Math.max(0, bNow);

  const loopBlock = selectedBlock?.loop_block ?? true;
  const durBeats = Math.max(
    0.05,
    selectedScene?.duration_unit === "beats"
      ? (selectedScene.duration_value ?? selectedBlock?.duration_beats ?? 4)
      : (selectedBlock?.duration_beats ?? 4),
  );
  const bBlock = loopBlock
    ? remEuclid(bLocal, durBeats)
    : Math.min(bLocal, durBeats);

  let cycleCycles: number;
  if (selectedScene?.duration_unit === "seconds") {
    const durSec = Math.max(0.05, selectedScene.duration_value ?? 4);
    cycleCycles = loopBlock ? tLocal / durSec : Math.min(1, tLocal / durSec);
  } else if (selectedBlock?.duration_sec != null && selectedBlock.duration_sec > 0) {
    const durSec = Math.max(0.05, selectedBlock.duration_sec);
    cycleCycles = loopBlock ? tLocal / durSec : Math.min(1, tLocal / durSec);
  } else {
    cycleCycles = loopBlock ? bLocal / durBeats : Math.min(1, bLocal / durBeats);
  }

  return {
    playing: true,
    isBlind: isBlind && !activeInst,
    tLocal,
    bLocal,
    bBlock,
    cycleCycles,
  };
}

export function resolveElementBasePhase(params: {
  bBlock: number;
  tLocal: number;
  cycleCycles: number;
  timingMode: "cycles" | "beats" | "hz";
  rateCycles: number;
  rateBeats: number;
  speedHz: number;
}): number {
  if (params.timingMode === "hz" && params.speedHz > 0) {
    return params.tLocal * params.speedHz;
  }
  if (params.timingMode === "beats" && params.rateBeats > 0) {
    return params.bBlock / Math.max(1e-4, params.rateBeats);
  }
  if (params.rateCycles <= 0) return 0;
  return params.cycleCycles * params.rateCycles;
}

export interface StepChaseLiveCell {
  index: number;
  level: number;
  active: boolean;
  colorCss: string;
}

export function evaluateStepChasePreviewFrame(params: {
  basePhaseCycles: number;
  cellCount: number;
  pixelsOn: number;
  oneWay: boolean;
  fade: number;
  leadFade: number | null;
  tailFade: number | null;
  order: OrderRuleStr;
  trait: string;
  chaseColorHex: string;
  bgColorHex: string;
  chaseColors: ReadonlyArray<string>;
  chaseColorMode: string;
}): StepChaseLiveCell[] {
  const total = Math.max(1, Math.min(16, Math.round(params.cellCount) || 8));
  const px = Math.max(1, Math.min(total, Math.round(params.pixelsOn) || 1));
  const ratio = clamp01(px / total);
  const halfW = 0.5 * ratio;
  const isRandom = params.order === "random";
  const stepFloat = params.basePhaseCycles * total;
  const stepIdx = Math.floor(stepFloat);
  const stepFrac = stepFloat - stepIdx;
  const p = remEuclid(params.basePhaseCycles, 1);

  const isRandomActive = (stepS: number, idx: number): boolean => {
    if (px >= total) return true;
    const sU32 = stepS >>> 0;
    if (px === 1) {
      return hashU32(Math.imul(sU32, 0x9e3779b1) >>> 0) % total === idx;
    }
    const myScore = hashU32(
      ((Math.imul(sU32, 0x9e3779b1) >>> 0) ^ ((idx + 1) >>> 0)) >>> 0,
    );
    let smaller = 0;
    for (let j = 0; j < total; j++) {
      if (j === idx) continue;
      const sc = hashU32(
        ((Math.imul(sU32, 0x9e3779b1) >>> 0) ^ ((j + 1) >>> 0)) >>> 0,
      );
      if (sc < myScore || (sc === myScore && j < idx)) {
        smaller += 1;
        if (smaller >= px) return false;
      }
    }
    return true;
  };

  const resolveColorHex = (cellPos: number): string => {
    if (params.chaseColors.length > 0) {
      const len = params.chaseColors.length;
      if (params.chaseColorMode === "random_step") {
        const idx = hashU32(Math.imul(stepIdx >>> 0, 0x9e3779b1) ^ 0x517cc1b7) % len;
        return params.chaseColors[idx] ?? "#FF5500";
      }
      if (params.chaseColorMode === "random_fixture") {
        const idx =
          hashU32(
            (Math.imul(stepIdx >>> 0, 0x9e3779b1) ^ ((cellPos + 1) * 0x45d9f3b)) >>>
              0,
          ) % len;
        return params.chaseColors[idx] ?? "#FF5500";
      }
      return params.chaseColors[remEuclid(stepIdx + cellPos, len)] ?? "#FF5500";
    }
    return params.chaseColorHex || "#FF5500";
  };

  const cells: StepChaseLiveCell[] = [];
  for (let i = 0; i < total; i++) {
    let level = 0;
    if (isRandom) {
      const curOn = isRandomActive(stepIdx, i);
      const prevOn = isRandomActive(stepIdx - 1, i);
      const lf = clamp01(params.leadFade ?? params.fade);
      const tf = clamp01(params.tailFade ?? params.fade);
      const curVal = curOn
        ? lf > 1e-4 && !prevOn
          ? clamp01(stepFrac / lf)
          : 1
        : 0;
      const prevVal =
        prevOn && !curOn ? (tf > 1e-4 ? clamp01(1 - stepFrac / tf) : 0) : 0;
      level = Math.max(curVal, prevVal);
    } else {
      const u = computeOrderU(params.order, i, total);
      let signedD: number;
      if (params.oneWay) {
        signedD = remEuclid(u - p + 0.5, 1) - 0.5;
      } else {
        const forward = p < 0.5;
        const phiChase = forward ? p * 2 : (1 - p) * 2;
        signedD = forward ? u - phiChase : phiChase - u;
      }
      const absD = Math.abs(signedD);
      if (params.leadFade === null && params.tailFade === null) {
        const rampW = clamp01(params.fade) * halfW;
        const flatHalf = halfW - rampW;
        if (absD <= flatHalf + 1e-6) {
          level = 1;
        } else if (absD < halfW && rampW > 1e-6) {
          level = clamp01((halfW - absD) / rampW);
        }
      } else if (signedD >= 0) {
        const lf = clamp01(params.leadFade ?? params.fade);
        const rampW = lf * halfW;
        const flatHalf = halfW - rampW;
        if (absD <= flatHalf + 1e-6) {
          level = 1;
        } else if (absD < halfW && rampW > 1e-6) {
          level = clamp01((halfW - absD) / rampW);
        }
      } else {
        const tf = clamp01(params.tailFade ?? params.fade);
        const tailReach = Math.min(0.5, halfW + tf * 0.5);
        const rampW = Math.max(0, tailReach - halfW * (1 - tf));
        const flatHalf = Math.max(0, tailReach - rampW);
        if (absD <= flatHalf + 1e-6) {
          level = 1;
        } else if (absD < tailReach && rampW > 1e-6) {
          level = clamp01((tailReach - absD) / rampW);
        }
      }
    }

    let colorCss: string;
    if (params.trait === "color" && (params.chaseColorHex || params.chaseColors.length > 0)) {
      const fg = resolveColorHex(i);
      const bg = params.bgColorHex || "#0D1117";
      colorCss = blendHexToCss(bg, fg, level);
    } else {
      colorCss = `rgba(255, 85, 0, ${(0.1 + level * 0.9).toFixed(3)})`;
    }

    cells.push({
      index: i + 1,
      level,
      active: level > 0.12,
      colorCss,
    });
  }
  return cells;
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace(/^#/, "").trim();
  if (clean.length === 6) {
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [r, g, b];
    }
  }
  return [255, 85, 0];
}

function blendHexToCss(bgHex: string, fgHex: string, t: number): string {
  const k = clamp01(t);
  const [br, bg, bb] = parseHexRgb(bgHex);
  const [fr, fg, fb] = parseHexRgb(fgHex);
  const r = Math.round(br + (fr - br) * k);
  const g = Math.round(bg + (fg - bg) * k);
  const b = Math.round(bb + (fb - bb) * k);
  return `rgb(${r}, ${g}, ${b})`;
}

export interface StepPhaserPreviewState {
  activeIdx: number;
  nextIdx: number;
  blend: number;
  localProgress: number;
}

export function evaluateStepPhaserPreview(params: {
  basePhaseCycles: number;
  phaseDeg: number;
  steps: ReadonlyArray<StepPhaserStepDef>;
}): StepPhaserPreviewState | null {
  const n = params.steps.length;
  if (n === 0) return null;
  if (n === 1) {
    return { activeIdx: 0, nextIdx: 0, blend: 0, localProgress: 0 };
  }
  const totalW = params.steps.reduce(
    (sum, s) => sum + Math.max(0.05, s.width || 1),
    0,
  );
  const phi = remEuclid(params.basePhaseCycles + params.phaseDeg / 360, 1);
  const targetW = phi * totalW;
  let acc = 0;
  let idx = n - 1;
  let localF = 0;
  for (let i = 0; i < n; i++) {
    const sw = Math.max(0.05, params.steps[i].width || 1);
    if (targetW < acc + sw || i === n - 1) {
      idx = i;
      localF = clamp01((targetW - acc) / sw);
      break;
    }
    acc += sw;
  }
  const nextIdx = (idx + 1) % n;
  const step = params.steps[idx];
  const h = Math.max(0, Math.min(0.95, step.hold ?? 0));
  let blend = 0;
  if (step.transition !== "snap" && localF > h) {
    const raw = clamp01((localF - h) / Math.max(1e-4, 1 - h));
    blend =
      step.transition === "linear"
        ? raw
        : clamp01(0.5 - 0.5 * Math.cos(Math.PI * raw));
  }
  return {
    activeIdx: idx,
    nextIdx,
    blend,
    localProgress: localF,
  };
}

export function synthesize24BandsFrom3Band(
  low: number,
  mid: number,
  high: number,
): number[] {
  const out: number[] = new Array(24);
  for (let i = 0; i < 24; i++) {
    const wLow = Math.exp(-((i - 3) ** 2) / 18);
    const wMid = Math.exp(-((i - 11.5) ** 2) / 22);
    const wHigh = Math.exp(-((i - 19.5) ** 2) / 18);
    const wSum = Math.max(1e-5, wLow + wMid + wHigh);
    out[i] = clamp01((low * wLow + mid * wMid + high * wHigh) / wSum);
  }
  return out;
}

export interface AudioMeterBarSample {
  level: number;
  colorCss: string;
  lit: boolean;
}

export function evaluateAudioMeterPreviewBars(params: {
  barCount: number;
  playing: boolean;
  bBlock: number;
  source: string;
  colorMode: string;
  colorHex: string;
  palette: ColorPaletteDef | null;
  sensitivity: number;
  studioPreview: boolean;
  order: OrderRuleStr;
  liveAudioConfig: LiveAudioConfig;
  liveAudioMetrics: LiveAudioMetrics;
}): { bars: AudioMeterBarSample[]; scalarLevel: number; activeSourceLabel: string } {
  const count = Math.max(4, Math.min(24, params.barCount));
  let rms = 0;
  let bass = 0;
  let mid = 0;
  let high = 0;
  let bands: number[] = new Array(24).fill(0);
  let activeSourceLabel = "SILENT";

  if (params.liveAudioConfig.enabled) {
    rms = clamp01(params.liveAudioMetrics.rms_level);
    bass = clamp01(params.liveAudioMetrics.bass_energy);
    mid = clamp01(params.liveAudioMetrics.mid_energy ?? rms * 0.7);
    high = clamp01(params.liveAudioMetrics.high_energy);
    bands =
      params.liveAudioMetrics.spectrum_bands &&
      params.liveAudioMetrics.spectrum_bands.length >= 24
        ? params.liveAudioMetrics.spectrum_bands.slice(0, 24).map(clamp01)
        : synthesize24BandsFrom3Band(bass, mid, high);
    activeSourceLabel = "LIVE AUDIO";
  } else if (params.playing && params.studioPreview) {
    const beatFrac = remEuclid(params.bBlock, 1);
    const barBeat = Math.floor(remEuclid(Math.floor(params.bBlock), 4));
    const kick = Math.exp(-beatFrac * 5);
    const snare =
      barBeat === 1 || barBeat === 3 ? Math.exp(-beatFrac * 7) * 0.85 : 0.15;
    const synthMid = 0.25 + 0.5 * (0.5 + 0.5 * Math.sin(params.bBlock * 1.5));
    const synthRms = clamp01(kick * 0.5 + synthMid * 0.3 + snare * 0.2);
    rms = synthRms;
    bass = kick;
    mid = synthMid;
    high = snare;
    bands = synthesize24BandsFrom3Band(kick, synthMid, snare);
    activeSourceLabel = "BEAT SIM";
  }

  const sens = Math.max(0.2, Math.min(4, params.sensitivity || 1));
  const colorAtPos = (pos: number): string => {
    if (params.colorMode === "single_color") {
      return params.colorHex || "#00FF88";
    }
    if (params.colorMode === "palette" && params.palette) {
      const stops =
        params.palette.colors && params.palette.colors.length >= 2
          ? params.palette.colors
          : [params.palette.hex_start, params.palette.hex_end];
      const u = clamp01(pos) * (stops.length - 1);
      const lo = Math.min(stops.length - 1, Math.floor(u));
      const hi = Math.min(stops.length - 1, lo + 1);
      return blendHexToCss(stops[lo] ?? "#00FF88", stops[hi] ?? "#00FF88", u - lo);
    }
    if (pos >= 0.85) return "#FF2222";
    if (pos >= 0.6) return "#FFBB00";
    return "#1EE63A";
  };

  if (params.source === "spectrum") {
    const bars: AudioMeterBarSample[] = [];
    let sum = 0;
    for (let i = 0; i < count; i++) {
      const u = computeOrderU(params.order, i, count);
      const binSpan = 24 / count;
      const centerCell = Math.round(u * (count - 1));
      const start = Math.floor(centerCell * binSpan);
      const end = Math.min(24, Math.max(start + 1, Math.ceil((centerCell + 1) * binSpan)));
      let peak = 0;
      for (let bIdx = Math.min(23, start); bIdx < end; bIdx++) {
        peak = Math.max(peak, bands[bIdx] ?? 0);
      }
      const level = clamp01(peak * sens);
      sum += level;
      bars.push({
        level,
        colorCss: colorAtPos(level),
        lit: level > 0.04,
      });
    }
    return { bars, scalarLevel: sum / count, activeSourceLabel };
  }

  const rawScalar =
    params.source === "rms"
      ? rms
      : params.source === "mid"
        ? mid
        : params.source === "high"
          ? high
          : bass;
  const scalarLevel = clamp01(rawScalar * sens);

  const bars: AudioMeterBarSample[] = [];
  for (let i = 0; i < count; i++) {
    const u = computeOrderU(params.order, i, count);
    const cellFrac = (i + 0.5) / count;
    const lit = scalarLevel >= u + 0.02;
    bars.push({
      level: lit ? Math.max(0.2, cellFrac) : 0.06,
      colorCss: colorAtPos(u),
      lit,
    });
  }
  return { bars, scalarLevel, activeSourceLabel };
}

export function evaluateStrobePreviewCells(params: {
  cellCount: number;
  playing: boolean;
  tLocal: number;
  bBlock: number;
  rateHz: number;
  duty: number;
  mode: "sync" | "async_random";
  hardwareShutter: boolean;
}): boolean[] {
  const count = Math.max(1, Math.min(16, params.cellCount));
  if (!params.playing) {
    return new Array(count).fill(false);
  }
  const effDuty = Math.max(0.05, Math.min(0.95, params.duty || 0.25));
  const effHz = params.hardwareShutter
    ? Math.max(0.5, Math.min(25, params.rateHz || 8))
    : snapSoftwareStrobeHz(params.rateHz || 8);
  const asyncRandom = params.mode === "async_random";
  const out: boolean[] = new Array(count);

  for (let fxPos = 0; fxPos < count; fxPos++) {
    if (!params.hardwareShutter && effHz > 11) {
      const periodFrames = Math.max(2, Math.min(4, Math.round(44 / effHz)));
      const frameIdx = Math.floor(params.tLocal * 44);
      const onFrames = Math.max(
        1,
        Math.min(periodFrames - 1, Math.round(effDuty * periodFrames)),
      );
      if (asyncRandom) {
        const cycle = Math.floor(frameIdx / periodFrames);
        const h = hashU32(
          ((Math.imul(cycle >>> 0, 0x9e3779b1) >>> 0) ^ ((fxPos + 7) >>> 0)) >>> 0,
        );
        const offset = h % periodFrames;
        const localF = remEuclid(frameIdx + offset, periodFrames);
        out[fxPos] = localF < onFrames && ((h >>> 8) & 1) === 0;
      } else {
        out[fxPos] = remEuclid(frameIdx, periodFrames) < onFrames;
      }
      continue;
    }

    const phase = params.tLocal * effHz;
    if (asyncRandom) {
      const seedPhase =
        hashU32(Math.imul((fxPos + 1) >>> 0, 0x45d9f3b) >>> 0) / 0xffffffff;
      const shifted = phase + seedPhase;
      const cycle = Math.floor(shifted);
      const frac = shifted - cycle;
      const fireHash = hashU32(
        ((Math.imul(cycle >>> 0, 0x9e3779b1) >>> 0) ^ ((fxPos + 19) >>> 0)) >>> 0,
      );
      out[fxPos] = fireHash % 100 < 65 && frac < effDuty;
    } else {
      out[fxPos] = remEuclid(phase, 1) < effDuty;
    }
  }
  return out;
}

function evalUnipolarWaveformLocal(
  waveform: Waveform1D,
  phi: number,
  duty: number | null,
): number {
  const p = remEuclid(phi, 1);
  switch (waveform) {
    case "sine":
      return clamp01(0.5 + 0.5 * Math.sin(Math.PI * 2 * p));
    case "triangle":
      return clamp01(1 - Math.abs(2 * p - 1));
    case "saw":
      return clamp01(p);
    case "reverse_saw":
      return clamp01(1 - p);
    case "exp_decay": {
      const d = Math.max(0.05, Math.min(0.95, duty ?? 0.3));
      const k = Math.max(1, Math.min(25, 2.5 / d));
      const eEnd = Math.exp(-k);
      return clamp01((Math.exp(-k * p) - eEnd) / Math.max(1e-6, 1 - eEnd));
    }
    case "square":
      return p < 0.5 ? 1 : 0;
    case "pulse": {
      const d = Math.max(0.01, Math.min(0.99, duty ?? 0.2));
      return p < d ? 1 : 0;
    }
  }
}

export function evaluateCurve1DPlayhead(params: {
  waveform: Waveform1D;
  basePhaseCycles: number;
  phaseDeg: number;
  phaseSpreadDeg: number;
  duty: number | null;
  amplitude: number;
  offset: number;
  isBipolarAdd: boolean;
  fixtureCount: number;
  order?: OrderRuleStr | null;
  width?: number;
  height?: number;
}): {
  playheadX: number;
  playheadY: number;
  phaseNorm: number;
  dots: Array<{ x: number; y: number }>;
} {
  const width = params.width ?? 260;
  const height = params.height ?? 64;
  const padX = 8;
  const padY = 8;
  const plotW = Math.max(10, width - padX * 2);
  const plotH = Math.max(10, height - padY * 2);
  const isImpulse =
    params.waveform === "reverse_saw" || params.waveform === "exp_decay";
  const effBipolar = params.isBipolarAdd && !isImpulse;

  const evalY = (phi: number): number => {
    const wUni = evalUnipolarWaveformLocal(params.waveform, phi, params.duty);
    const w = effBipolar ? 2 * wUni - 1 : wUni;
    const raw = params.offset + params.amplitude * w;
    const norm = effBipolar ? clamp01(0.5 + raw * 0.5) : clamp01(raw);
    return padY + (1 - norm) * plotH;
  };

  const phaseNorm = remEuclid(params.basePhaseCycles + params.phaseDeg / 360, 1);
  const playheadX = padX + phaseNorm * plotW;
  const playheadY = evalY(phaseNorm);

  const count = Math.max(1, Math.min(12, params.fixtureCount));
  const spreadTurns = params.phaseSpreadDeg / 360;
  const rule = params.order ?? "linear";
  const dots: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < count; i++) {
    const u = computeOrderU(rule, i, count);
    const dotPhi = remEuclid(phaseNorm + u * spreadTurns, 1);
    dots.push({
      x: padX + dotPhi * plotW,
      y: evalY(dotPhi),
    });
  }

  return { playheadX, playheadY, phaseNorm, dots };
}

export function evaluateMotion2DPreviewCursor(params: {
  shape: MotionShape2D;
  basePhaseCycles: number;
  phaseDeg: number;
  phaseSpreadDeg: number;
  centerPan: number;
  centerTilt: number;
  panAmp: number;
  tiltAmp: number;
  lissajousX: number;
  lissajousY: number;
  lissajousPhaseDeg: number;
  fixtureCount: number;
  order?: OrderRuleStr | null;
  size?: number;
}): {
  headX: number;
  headY: number;
  spreadDots: Array<{ x: number; y: number }>;
} {
  const size = params.size ?? 160;
  const pad = 10;
  const inner = Math.max(10, size - pad * 2);
  const toSvg = (pan: number, tilt: number) => ({
    x: pad + clamp01(pan) * inner,
    y: pad + (1 - clamp01(tilt)) * inner,
  });

  const count = Math.max(1, Math.min(8, params.fixtureCount));
  const rule = params.order ?? "linear";
  const headU = computeOrderU(rule, 0, count);
  const [headPan, headTilt] = evaluateMotion2DPhase(
    params.shape,
    params.basePhaseCycles,
    headU,
    params.phaseDeg,
    params.phaseSpreadDeg,
    params.centerPan,
    params.centerTilt,
    params.panAmp,
    params.tiltAmp,
    params.lissajousX,
    params.lissajousY,
    params.lissajousPhaseDeg,
  );
  const head = toSvg(headPan, headTilt);

  const spreadDots: Array<{ x: number; y: number }> = [];
  for (let i = 1; i < count; i++) {
    const u = computeOrderU(rule, i, count);
    const [p, t] = evaluateMotion2DPhase(
      params.shape,
      params.basePhaseCycles,
      u,
      params.phaseDeg,
      params.phaseSpreadDeg,
      params.centerPan,
      params.centerTilt,
      params.panAmp,
      params.tiltAmp,
      params.lissajousX,
      params.lissajousY,
      params.lissajousPhaseDeg,
    );
    spreadDots.push(toSvg(p, t));
  }

  return { headX: head.x, headY: head.y, spreadDots };
}
