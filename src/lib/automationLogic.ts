import type {
  AutomationCurveDef,
  AutomationKeyframeDef,
  AutomationTarget,
  KeyframeInterpolation,
  SectionKind,
  TempoPointDef,
  TimelineMarkerDef,
} from "./mixerLogic";

export const SPEED_LANE_MIN = 0.0;
export const SPEED_LANE_MAX = 4.0;
export const SPEED_VALUE_MAX = 8.0;
export const DIMMER_LANE_MIN = 0.0;
export const DIMMER_LANE_MAX = 1.0;

export const ALL_SECTION_KINDS: ReadonlyArray<SectionKind> = [
  "intro",
  "verse",
  "pre_chorus",
  "chorus",
  "build",
  "fill",
  "drop",
  "breakdown",
  "bridge",
  "solo",
  "outro",
];

export const SECTION_LABELS: Record<SectionKind, string> = {
  intro: "Intro",
  verse: "Verse",
  pre_chorus: "Pre-Chorus",
  chorus: "Chorus",
  build: "Build",
  fill: "Fill / Riser",
  drop: "Drop",
  breakdown: "Breakdown",
  bridge: "Bridge",
  solo: "Solo",
  outro: "Outro",
};

export const SECTION_COLORS: Record<SectionKind, string> = {
  intro: "#2255AA",
  verse: "#38BDF8",
  pre_chorus: "#A855F7",
  chorus: "#F97316",
  build: "#8833AA",
  fill: "#F59E0B",
  drop: "#FF5500",
  breakdown: "#1E6B35",
  bridge: "#14B8A6",
  solo: "#EC4899",
  outro: "#4A5A6A",
};

export interface MarkerPreset {
  label: string;
  color: string;
}

export const SECTION_MARKER_PRESETS: ReadonlyArray<MarkerPreset> =
  ALL_SECTION_KINDS.map((kind) => ({
    label: SECTION_LABELS[kind],
    color: SECTION_COLORS[kind],
  }));

export function presetBezierHandles(
  interp: KeyframeInterpolation,
): [[number, number], [number, number]] {
  switch (interp) {
    case "ease_in":
      return [
        [0.42, 0.0],
        [1.0, 1.0],
      ];
    case "ease_out":
      return [
        [0.0, 0.0],
        [0.58, 1.0],
      ];
    case "ease_in_out":
      return [
        [0.42, 0.0],
        [0.58, 1.0],
      ];
    case "bezier":
      return [
        [0.33, 0.33],
        [0.67, 0.67],
      ];
    case "linear":
    default:
      return [
        [1 / 3, 1 / 3],
        [2 / 3, 2 / 3],
      ];
  }
}

export function clampAutomationValue(
  target: AutomationTarget,
  value: number,
): number {
  if (!Number.isFinite(value)) return 1.0;
  if (target === "dimmer") {
    return Math.max(0, Math.min(1, value));
  }
  return Math.max(0, Math.min(SPEED_VALUE_MAX, value));
}

function cubicBezierCoord(s: number, p1: number, p2: number): number {
  const inv = 1 - s;
  return 3 * inv * inv * s * p1 + 3 * inv * s * s * p2 + s * s * s;
}

function cubicBezierDeriv(s: number, p1: number, p2: number): number {
  const inv = 1 - s;
  return 3 * inv * inv * p1 + 6 * inv * s * (p2 - p1) + 3 * s * s * (1 - p2);
}

/**
 * Evaluates Y of a unit cubic Bezier curve (0,0)->(1,1) at horizontal parameter u in [0,1].
 * Matches Rust `eval_unit_cubic_bezier` in `crates/taktlight-engine/src/fx/automation.rs`.
 */
export function evalUnitCubicBezier(
  uRaw: number,
  p1: [number, number],
  p2: [number, number],
): number {
  const u = Math.max(0, Math.min(1, uRaw));
  if (u <= 0) return 0;
  if (u >= 1) return 1;

  const x1 = Math.max(0, Math.min(1, p1[0]));
  const y1 = Math.max(-1, Math.min(2, p1[1]));
  const x2 = Math.max(0, Math.min(1, p2[0]));
  const y2 = Math.max(-1, Math.min(2, p2[1]));

  let lo = 0;
  let hi = 1;
  let s = u;
  for (let i = 0; i < 8; i++) {
    const x = cubicBezierCoord(s, x1, x2) - u;
    if (Math.abs(x) < 1e-7) {
      return cubicBezierCoord(s, y1, y2);
    }
    if (x < 0) lo = s;
    else hi = s;
    const d = cubicBezierDeriv(s, x1, x2);
    if (Math.abs(d) > 1e-7) {
      const next = s - x / d;
      if (next > lo && next < hi) {
        s = next;
        continue;
      }
    }
    s = 0.5 * (lo + hi);
  }
  for (let i = 0; i < 16; i++) {
    const x = cubicBezierCoord(s, x1, x2) - u;
    if (Math.abs(x) < 1e-7) break;
    if (x < 0) lo = s;
    else hi = s;
    s = 0.5 * (lo + hi);
  }
  return cubicBezierCoord(s, y1, y2);
}

export function evaluateAutomationCurve(
  curve: AutomationCurveDef,
  tLocalSec: number,
  defaultVal = 1.0,
): number {
  const rawKfs = curve.keyframes;
  if (!rawKfs || rawKfs.length === 0) return defaultVal;
  if (rawKfs.length === 1) {
    return clampAutomationValue(curve.target, rawKfs[0].value);
  }

  let kfs = rawKfs;
  let sorted = true;
  for (let i = 1; i < rawKfs.length; i++) {
    if (rawKfs[i - 1].time_sec > rawKfs[i].time_sec) {
      sorted = false;
      break;
    }
  }
  if (!sorted) {
    kfs = [...rawKfs].sort((a, b) => a.time_sec - b.time_sec);
  }

  if (tLocalSec <= kfs[0].time_sec) {
    return clampAutomationValue(curve.target, kfs[0].value);
  }
  const last = kfs.length - 1;
  if (tLocalSec >= kfs[last].time_sec) {
    return clampAutomationValue(curve.target, kfs[last].value);
  }

  // Binary search for segment [k0, k1]
  let lo = 0;
  let hi = last;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (kfs[mid].time_sec <= tLocalSec) lo = mid + 1;
    else hi = mid;
  }
  const right = Math.min(last, lo);
  const left = Math.max(0, right - 1);
  const k0 = kfs[left];
  const k1 = kfs[right];

  const span = k1.time_sec - k0.time_sec;
  if (span <= 1e-9) {
    return clampAutomationValue(curve.target, k1.value);
  }

  const u = Math.max(0, Math.min(1, (tLocalSec - k0.time_sec) / span));
  let eased = u;
  const interp = k0.interpolation ?? "linear";
  if (interp === "ease_in" || interp === "ease_out" || interp === "ease_in_out") {
    const [p1, p2] = presetBezierHandles(interp);
    eased = evalUnitCubicBezier(u, p1, p2);
  } else if (interp === "bezier") {
    const [defP1, defP2] = presetBezierHandles("bezier");
    const p1 = k0.out_handle ?? defP1;
    const p2 = k1.in_handle ?? defP2;
    eased = evalUnitCubicBezier(u, p1, p2);
  }

  const raw = k0.value + (k1.value - k0.value) * eased;
  return clampAutomationValue(curve.target, raw);
}

/**
 * Integrates a Speed automation curve over [0, tLocalSec] using trapezoidal integration,
 * returning both effective time (seconds) and effective beats.
 * Matches Rust `CompiledClipPhaseLut` so browser simulation and 44 Hz Rust engine stay in parity.
 */
export function integrateSpeedCurvePhase(
  speedCurve: AutomationCurveDef,
  clipStartSec: number,
  tLocalSec: number,
  tempoMap: ReadonlyArray<TempoPointDef>,
  defaultBpm: number,
): { effTimeSec: number; effBeats: number } {
  const tEnd = Math.max(0, tLocalSec);
  if (tEnd <= 1e-9) {
    return { effTimeSec: 0, effBeats: 0 };
  }

  const steps = Math.max(4, Math.min(2000, Math.ceil(tEnd * 100)));
  const dt = tEnd / steps;
  const fallbackBpm = Math.max(20, Math.min(300, defaultBpm || 120));
  const sortedTempo =
    tempoMap.length > 1
      ? [...tempoMap].sort((a, b) => a.at_sec - b.at_sec)
      : tempoMap;

  const bpmAt = (tAbs: number): number => {
    let active = fallbackBpm;
    for (const pt of sortedTempo) {
      if (pt.at_sec <= tAbs) {
        active = Math.max(20, Math.min(300, pt.bpm || fallbackBpm));
      } else {
        break;
      }
    }
    return active;
  };

  let accT = 0;
  let accB = 0;
  let prevS = Math.max(0, evaluateAutomationCurve(speedCurve, 0, 1.0));
  let prevBps = bpmAt(clipStartSec) / 60;

  for (let i = 1; i <= steps; i++) {
    const t = i * dt;
    const curS = Math.max(0, evaluateAutomationCurve(speedCurve, t, 1.0));
    const curBps = bpmAt(clipStartSec + t) / 60;
    accT += 0.5 * (prevS + curS) * dt;
    accB += 0.5 * (prevS * prevBps + curS * curBps) * dt;
    prevS = curS;
    prevBps = curBps;
  }

  return { effTimeSec: accT, effBeats: accB };
}

/**
 * Returns the automation curve for `target` on a clip, or undefined if none exists.
 */
export function getClipAutomationCurve(
  curves: ReadonlyArray<AutomationCurveDef> | undefined,
  target: AutomationTarget,
): AutomationCurveDef | undefined {
  return curves?.find((c) => c.target === target && c.keyframes.length > 0);
}

/**
 * Replaces or removes a target curve in a clip's `automation_curves` array.
 */
export function upsertClipAutomationCurve(
  curves: ReadonlyArray<AutomationCurveDef> | undefined,
  target: AutomationTarget,
  keyframes: AutomationKeyframeDef[],
): AutomationCurveDef[] {
  const others = (curves ?? []).filter((c) => c.target !== target);
  if (keyframes.length === 0) {
    return others;
  }
  const sorted = [...keyframes]
    .map((kf) => ({
      ...kf,
      time_sec: Number(Math.max(0, kf.time_sec).toFixed(4)),
      value: Number(clampAutomationValue(target, kf.value).toFixed(4)),
    }))
    .sort((a, b) => a.time_sec - b.time_sec);
  return [...others, { target, keyframes: sorted }];
}

/**
 * Shifts and slices clip-local automation keyframes when a clip is head-trimmed or split.
 * `trimDeltaSec` is the amount removed from the start of the clip (positive when head moves right),
 * and `newDurationSec` is the resulting clip duration.
 */
export function sliceAutomationCurvesForTrim(
  curves: ReadonlyArray<AutomationCurveDef> | undefined,
  trimDeltaSec: number,
  newDurationSec: number,
): AutomationCurveDef[] | undefined {
  if (!curves || curves.length === 0) return curves as AutomationCurveDef[] | undefined;
  const dur = Math.max(0.05, newDurationSec);
  const out: AutomationCurveDef[] = [];

  for (const curve of curves) {
    if (curve.keyframes.length === 0) continue;
    const shifted: AutomationKeyframeDef[] = [];
    for (const kf of curve.keyframes) {
      const tNew = Number((kf.time_sec - trimDeltaSec).toFixed(4));
      if (tNew >= -1e-4 && tNew <= dur + 1e-4) {
        shifted.push({
          ...kf,
          time_sec: Math.max(0, Math.min(dur, tNew)),
        });
      }
    }
    // Preserve boundary values if keyframes existed outside the trimmed window
    const hadBefore = curve.keyframes.some((kf) => kf.time_sec < trimDeltaSec - 1e-4);
    const hadAfter = curve.keyframes.some((kf) => kf.time_sec > trimDeltaSec + dur + 1e-4);
    if (hadBefore && !shifted.some((kf) => kf.time_sec <= 1e-4)) {
      shifted.unshift({
        time_sec: 0,
        value: Number(evaluateAutomationCurve(curve, trimDeltaSec, 1.0).toFixed(4)),
        interpolation: "linear",
      });
    }
    if (hadAfter && !shifted.some((kf) => Math.abs(kf.time_sec - dur) <= 1e-4)) {
      shifted.push({
        time_sec: Number(dur.toFixed(4)),
        value: Number(evaluateAutomationCurve(curve, trimDeltaSec + dur, 1.0).toFixed(4)),
        interpolation: "linear",
      });
    }
    if (shifted.length > 0) {
      shifted.sort((a, b) => a.time_sec - b.time_sec);
      out.push({ target: curve.target, keyframes: shifted });
    }
  }
  return out;
}

/**
 * Generates an SVG polyline points string for rendering a curve in a box of width `w` x height `h`.
 */
export function buildCurveSvgPoints(
  curve: AutomationCurveDef,
  clipDurationSec: number,
  widthPx: number,
  heightPx: number,
  samples = 64,
): string {
  const dur = Math.max(0.05, clipDurationSec);
  const yMax = curve.target === "dimmer" ? DIMMER_LANE_MAX : SPEED_LANE_MAX;
  const pts: string[] = [];
  const n = Math.max(8, samples);
  for (let i = 0; i <= n; i++) {
    const frac = i / n;
    const t = frac * dur;
    const val = evaluateAutomationCurve(curve, t, 1.0);
    const normY = Math.max(0, Math.min(1, val / yMax));
    const x = (frac * widthPx).toFixed(1);
    const y = ((1 - normY) * heightPx).toFixed(1);
    pts.push(`${x},${y}`);
  }
  return pts.join(" ");
}

/**
 * Finds the previous or next section marker relative to `playheadSec`.
 */
export function findAdjacentMarker(
  markers: ReadonlyArray<TimelineMarkerDef> | undefined,
  playheadSec: number,
  direction: "prev" | "next",
  eps = 0.05,
): TimelineMarkerDef | null {
  if (!markers || markers.length === 0) return null;
  const sorted = [...markers].sort((a, b) => a.time_sec - b.time_sec);
  if (direction === "next") {
    return sorted.find((m) => m.time_sec > playheadSec + eps) ?? null;
  }
  for (let i = sorted.length - 1; i >= 0; i--) {
    if (sorted[i].time_sec < playheadSec - eps) {
      return sorted[i];
    }
  }
  return null;
}
