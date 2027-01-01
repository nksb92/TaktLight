import {
  evaluateAutomationCurve,
  getClipAutomationCurve,
  integrateSpeedCurvePhase,
} from "./automationLogic";
import type { ExpandedChannel, FixtureDetail } from "./oflBuilder";
import {
  type CompiledCell,
  computeOrderU,
  expandTargetRange,
  hashU32,
  type FixtureGroupDef,
  type FixtureInstance,
  type OrderRuleStr,
  type ShowStateDto,
  transformCellUv,
  type WhiteMode,
} from "./patchLogic";
import {
  applyStageBounds,
  evaluateMotion2DPhase,
  type LiveBeamOverride,
  type LivePositionOverride,
  type MotionShape2D,
  quantizeLinear16Bit,
} from "./movingHeadLogic";
import type { EnergyTier } from "./liveControlLogic";
import type { UniverseConfig } from "../store/useTaktStore";

export type Waveform1D =
  | "sine"
  | "triangle"
  | "saw"
  | "reverse_saw"
  | "exp_decay"
  | "square"
  | "pulse";
export type Shader2DKind =
  | "linear_sweep"
  | "radial_wave"
  | "pinwheel"
  | "plasma";
export type DurationUnit = "beats" | "seconds";
export type FxKindTag = "color_fx" | "value_fx" | "curve_fx";
export type SequencePlaybackMode = "loop" | "one_shot" | "bounce" | "random";

export interface SceneSequenceStepDef {
  scene_id: string;
  duration_value: number;
  duration_unit: DurationUnit;
  fade_sec: number;
}

export interface SceneStackEntryDef {
  scene_id: string;
  muted?: boolean;
  weight?: number;
}

export interface StepPhaserStepDef {
  width: number;
  hold: number;
  transition: "snap" | "linear" | "smooth" | string;
  dimmer?: number | null;
  color?: string | null;
  pan?: number | null;
  tilt?: number | null;
  position_palette_ref?: string | null;
  zoom?: number | null;
  focus?: number | null;
  shutter_mode?: string | null;
  shutter_hz?: number | null;
}

export type FxElementDef =
  | {
      kind: "static_trait";
      trait: string;
      op: MergeOp;
      target_group?: string | null;
      palette_ref: string | null;
      value_start: number | null;
      value_end: number | null;
      hex_start?: string | null;
      hex_end?: string | null;
      shutter_mode?: string | null;
      order: OrderRuleStr | null;
    }
  | {
      kind: "curve_1d";
      trait: string;
      op: MergeOp;
      waveform: Waveform1D;
      amplitude: number;
      offset: number;
      rate_beats: number | null;
      speed_hz: number | null;
      rate_cycles?: number | null;
      phase_deg?: number;
      phase_spread_deg: number;
      duty: number | null;
      grayscale?: boolean;
      color_width?: number;
      gradient?: number;
      angle_deg?: number;
      fx_kind_tag?: FxKindTag | null;
      inline_colors?: string[];
      value_stops?: number[];
      palette_ref: string | null;
      order: OrderRuleStr | null;
    }
  | {
      kind: "step_chase";
      trait: string;
      op: MergeOp;
      step_beats: number | null;
      speed_hz: number | null;
      rate_cycles?: number | null;
      one_way?: boolean;
      pixels_on?: number | null;
      active_ratio: number | null;
      fade: number;
      amplitude: number;
      palette_ref: string | null;
      chase_color_hex?: string | null;
      bg_color_hex?: string | null;
      chase_colors?: string[];
      color_mode?: "cycle" | "random_step" | "random_fixture" | string | null;
      lead_fade?: number | null;
      tail_fade?: number | null;
      order: OrderRuleStr | null;
    }
  | {
      kind: "spatial_shader_2d";
      trait: string;
      op: MergeOp;
      shader: Shader2DKind;
      palette_ref: string | null;
      rate_beats: number | null;
      speed_hz: number | null;
      rate_cycles?: number | null;
      phase_offset?: number | null;
      spatial_freq: number;
      color_width?: number;
      gradient?: number;
      grayscale?: boolean;
      transform?: string | null;
      inline_colors?: string[];
      value_stops?: number[];
      direction_deg: number;
      center_x: number;
      center_y: number;
      box_half_x?: number | null;
      box_half_y?: number | null;
    }
  | {
      kind: "scene_sequence";
      playback_mode: SequencePlaybackMode;
      steps: SceneSequenceStepDef[];
      random_next_scene?: boolean;
    }
  | {
      kind: "motion_2d";
      op: MergeOp;
      shape: MotionShape2D;
      center_pan: number;
      center_tilt: number;
      pan_amplitude: number;
      tilt_amplitude: number;
      rate_beats: number | null;
      speed_hz: number | null;
      rate_cycles?: number | null;
      phase_deg?: number;
      phase_spread_deg: number;
      lissajous_ratio_x?: number;
      lissajous_ratio_y?: number;
      lissajous_phase_deg?: number;
      palette_ref: string | null;
      order: OrderRuleStr | null;
    }
  | {
      kind: "strobe";
      op: MergeOp;
      mode?: "sync" | "async_random" | string;
      hardware_shutter?: boolean;
      rate_hz?: number | null;
      rate_beats?: number | null;
      duty?: number;
      amplitude?: number;
      flash_color_hex?: string | null;
      order: OrderRuleStr | null;
    }
  | {
      kind: "audio_meter";
      op: MergeOp;
      source?: "bass" | "rms" | "mid" | "high" | "spectrum" | string;
      color_mode?: "classic_vu" | "single_color" | "palette" | string;
      color_hex?: string | null;
      palette_ref?: string | null;
      sensitivity?: number;
      peak_hold?: boolean;
      studio_preview?: boolean;
      order: OrderRuleStr | null;
    }
  | {
      kind: "step_phaser";
      op: MergeOp;
      rate_beats?: number | null;
      speed_hz?: number | null;
      rate_cycles?: number | null;
      phase_deg?: number;
      phase_spread_deg?: number;
      order: OrderRuleStr | null;
      steps: StepPhaserStepDef[];
    }
  | {
      kind: "scene_stack";
      entries: SceneStackEntryDef[];
      inline_overrides?: FxElementDef[];
    };

export function computeSceneSequenceDurationSec(
  steps: SceneSequenceStepDef[],
  bpm: number,
): number {
  const safeBpm = Math.max(1, Number.isFinite(bpm) ? bpm : 120);
  const secPerBeat = 60 / safeBpm;
  let total = 0;
  for (const st of steps) {
    const val = Math.max(0.05, Number.isFinite(st.duration_value) ? st.duration_value : 0.05);
    total += st.duration_unit === "seconds" ? val : val * secPerBeat;
  }
  return total;
}

export interface ActiveSequenceStepInfo {
  activeIndex: number;
  prevIndex: number | null;
  stepLocalSec: number;
  stepDurationSec: number;
  fadeAlpha: number;
}

function seqSeededHash(seedStr: string, salt: number): number {
  let h = (2166136261 ^ Math.imul(salt | 0, 2654435761)) >>> 0;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  return h >>> 0;
}

function buildSeededRandomOrder(n: number, seedStr: string, cycle: number): number[] {
  const order = Array.from({ length: n }, (_, i) => i);
  if (n <= 1) return order;
  let state = seqSeededHash(seedStr, cycle + 1);
  for (let i = n - 1; i >= 1; i--) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = state % (i + 1);
    const tmp = order[i];
    order[i] = order[j];
    order[j] = tmp;
  }
  return order;
}

export function getActiveSequenceStepAt(
  steps: SceneSequenceStepDef[],
  playbackMode: SequencePlaybackMode,
  tSec: number,
  bpm: number,
  seedKey = "seq",
): ActiveSequenceStepInfo | null {
  const n = steps.length;
  if (n === 0) return null;
  const safeBpm = Math.max(1, Number.isFinite(bpm) ? bpm : 120);
  const secPerBeat = 60 / safeBpm;
  const stepDurs = steps.map((st) => {
    const val = Math.max(0.05, Number.isFinite(st.duration_value) ? st.duration_value : 0.05);
    return st.duration_unit === "seconds" ? val : val * secPerBeat;
  });
  const totalLinearDur = stepDurs.reduce((a, b) => a + b, 0);
  if (totalLinearDur <= 1e-9) return null;

  const tClamped = Math.max(0, Number.isFinite(tSec) ? tSec : 0);
  let activeIndex = 0;
  let prevIndex: number | null = null;
  let stepLocalSec = 0;

  if (playbackMode === "loop") {
    const tMod = remEuclid(tClamped, totalLinearDur);
    let acc = 0;
    activeIndex = n - 1;
    for (let i = 0; i < n; i++) {
      if (tMod < acc + stepDurs[i] || i === n - 1) {
        activeIndex = i;
        stepLocalSec = Math.max(0, tMod - acc);
        break;
      }
      acc += stepDurs[i];
    }
    if (n > 1 && (activeIndex > 0 || tClamped >= stepDurs[0])) {
      prevIndex = (activeIndex + n - 1) % n;
    }
  } else if (playbackMode === "one_shot") {
    if (tClamped >= totalLinearDur) {
      activeIndex = n - 1;
      stepLocalSec = stepDurs[n - 1];
      prevIndex = null;
    } else {
      let acc = 0;
      activeIndex = n - 1;
      for (let i = 0; i < n; i++) {
        if (tClamped < acc + stepDurs[i] || i === n - 1) {
          activeIndex = i;
          stepLocalSec = Math.max(0, tClamped - acc);
          break;
        }
        acc += stepDurs[i];
      }
      if (activeIndex > 0) {
        prevIndex = activeIndex - 1;
      }
    }
  } else if (playbackMode === "random") {
    if (n === 1) {
      activeIndex = 0;
      stepLocalSec = remEuclid(tClamped, stepDurs[0]);
      prevIndex = null;
    } else {
      const cycle = Math.max(0, Math.floor(tClamped / totalLinearDur));
      const order = buildSeededRandomOrder(n, seedKey, cycle);
      const tMod = remEuclid(tClamped, totalLinearDur);
      let acc = 0;
      let foundPos = n - 1;
      for (let pos = 0; pos < n; pos++) {
        const dur = stepDurs[order[pos]];
        if (tMod < acc + dur || pos === n - 1) {
          foundPos = pos;
          stepLocalSec = Math.max(0, tMod - acc);
          break;
        }
        acc += dur;
      }
      activeIndex = order[foundPos];
      if (foundPos > 0) {
        prevIndex = order[foundPos - 1];
      } else if (cycle > 0) {
        const prevOrder = buildSeededRandomOrder(n, seedKey, cycle - 1);
        prevIndex = prevOrder[prevOrder.length - 1];
      }
    }
  } else {
    // bounce
    if (n === 1) {
      activeIndex = 0;
      stepLocalSec = remEuclid(tClamped, stepDurs[0]);
      prevIndex = null;
    } else {
      const order: number[] = [];
      for (let i = 0; i < n; i++) order.push(i);
      for (let i = n - 2; i >= 1; i--) order.push(i);
      const cycleDur = order.reduce((sum, idx) => sum + stepDurs[idx], 0);
      const tMod = remEuclid(tClamped, cycleDur);
      let acc = 0;
      let foundPos = order.length - 1;
      for (let pos = 0; pos < order.length; pos++) {
        const dur = stepDurs[order[pos]];
        if (tMod < acc + dur || pos === order.length - 1) {
          foundPos = pos;
          stepLocalSec = Math.max(0, tMod - acc);
          break;
        }
        acc += dur;
      }
      activeIndex = order[foundPos];
      if (foundPos > 0 || tClamped >= stepDurs[order[0]]) {
        prevIndex = order[(foundPos + order.length - 1) % order.length];
      }
    }
  }

  const stepDurationSec = stepDurs[activeIndex];
  const fadeSec = Math.min(
    stepDurationSec,
    Math.max(0, steps[activeIndex].fade_sec || 0),
  );
  const fadeAlpha =
    fadeSec > 1e-6 &&
    stepLocalSec < fadeSec &&
    prevIndex !== null &&
    prevIndex !== activeIndex
      ? clamp01(stepLocalSec / fadeSec)
      : 1;

  return {
    activeIndex,
    prevIndex,
    stepLocalSec,
    stepDurationSec,
    fadeAlpha,
  };
}

export interface FxBlockDef {
  id: string;
  name: string;
  target_group: string | null;
  duration_beats: number;
  duration_sec?: number | null;
  loop_block: boolean;
  elements: FxElementDef[];
}

export interface SceneDef {
  id: string;
  name: string;
  bank: string | null;
  target_group: string | null;
  priority: number;
  fade_in_sec: number;
  fade_out_sec: number;
  duration_value?: number;
  duration_unit?: DurationUnit;
  block_refs: string[];
  timeline_ref?: string | null;
  flash_mode?: boolean;
}

export interface BeatClockAnchor {
  bpm: number;
  t_anchor_sec: number;
  beat_anchor: number;
}

export interface ActiveSceneInstance {
  scene_id: string;
  bank: string | null;
  trigger_t_sec: number;
  trigger_beat: number;
  trigger_order: number;
  fade_in_sec: number;
  fade_out_sec: number;
  release_t_sec: number | null;
  release_start_alpha: number;
}

export interface TempoPointDef {
  at_sec: number;
  bpm: number;
}

export interface AudioTrackDef {
  file: string;
  abs_fallback: string | null;
  sha256: string | null;
  offset_sec: number;
  transient_sensitivity: number;
}

export type TrackType = "untyped" | "effect" | "music" | "color";

export type SectionKind =
  | "intro"
  | "verse"
  | "pre_chorus"
  | "chorus"
  | "build"
  | "fill"
  | "drop"
  | "breakdown"
  | "bridge"
  | "solo"
  | "outro";

export type SectionVocabulary = "electronic" | "song";

export interface AutoZoneDef {
  id: string;
  start_sec: number;
  end_sec: number;
  section: SectionKind;
  detected_tier: EnergyTier;
  tier_override?: EnergyTier | null;
  user_edited?: boolean;
}

export type AutoScope = "full" | "loop_region";
export type AutoTrackMode = "replace_generated" | "new_tracks";

export interface AutoTimelineSettingsDef {
  profile_id?: string | null;
  seed: number;
  excluded_tiers: EnergyTier[];
  scope: AutoScope;
  track_mode: AutoTrackMode;
  beats_per_bar: number;
  phrase_bars: number;
  color_underlay: boolean;
  role_split: boolean;
  generate_markers: boolean;
  automation_curves: boolean;
  accents_enabled: boolean;
  accent_density: number;
  snare_accents: boolean;
  drop_hits: boolean;
  vocabulary?: SectionVocabulary;
}

export const DEFAULT_AUTO_TIMELINE_SETTINGS: AutoTimelineSettingsDef = {
  profile_id: null,
  seed: 1,
  excluded_tiers: [],
  scope: "full",
  track_mode: "replace_generated",
  beats_per_bar: 4,
  phrase_bars: 8,
  color_underlay: true,
  role_split: true,
  generate_markers: true,
  automation_curves: true,
  accents_enabled: false,
  accent_density: 0.5,
  snare_accents: false,
  drop_hits: true,
  vocabulary: "electronic",
};

export interface TrackEnergyAnalysis {
  cache_key: string;
  sample_rate: number;
  duration_sec: number;
  frame_hop_sec: number;
  energy: number[];
  rms_dbfs: number[];
  estimated_bpm: number;
  grid_offset_sec: number;
  downbeat_confidence: number;
  phrase_offset_bars: number;
  transients: TransientMarker[];
  waveform_peaks: WaveformPeak[];
}

export interface AutoTimelineReport {
  zones_used: number;
  clips_created: number;
  tracks_created: string[];
  tracks_updated: string[];
  materialized_scene_ids: string[];
  warnings: string[];
}

export type AutomationTarget = "speed" | "dimmer";

export type KeyframeInterpolation =
  | "linear"
  | "ease_in"
  | "ease_out"
  | "ease_in_out"
  | "bezier";

export interface AutomationKeyframeDef {
  time_sec: number;
  value: number;
  interpolation: KeyframeInterpolation;
  out_handle?: [number, number] | null;
  in_handle?: [number, number] | null;
}

export interface AutomationCurveDef {
  target: AutomationTarget;
  keyframes: AutomationKeyframeDef[];
}

export interface TimelineMarkerDef {
  id: string;
  time_sec: number;
  label: string;
  color: string;
}

export interface ClipDef {
  ref_scene?: string | null;
  ref_block: string | null;
  palette_override?: string | null;
  start_sec: number;
  duration_sec: number;
  fade_in_sec: number;
  fade_out_sec: number;
  /** Centered crossfade transition duration (seconds) straddling the seam with the preceding abutting clip on the same track. */
  transition_in_sec?: number;
  inline_fx: FxElementDef[];
  audio_file?: string | null;
  time_stretch?: boolean;
  source_duration_sec?: number | null;
  automation_curves?: AutomationCurveDef[];
}

export interface TrackDef {
  id: string;
  name: string;
  track_type?: TrackType;
  target_group: string | null;
  height_px?: number | null;
  clips: ClipDef[];
}

export interface TimelineDef {
  id: string;
  name: string;
  duration_sec: number;
  grid_offset_sec: number;
  tempo_map: TempoPointDef[];
  audio_track: AudioTrackDef | null;
  loop_timeline?: boolean;
  loop_region_enabled?: boolean;
  loop_in_sec?: number | null;
  loop_out_sec?: number | null;
  markers?: TimelineMarkerDef[];
  auto_zones?: AutoZoneDef[];
  auto_settings?: AutoTimelineSettingsDef | null;
  tracks: TrackDef[];
}

export type TransientBand = "kick" | "snare";

export interface TransientMarker {
  time_sec: number;
  band: TransientBand;
  strength: number;
}

export interface WaveformPeak {
  min: number;
  max: number;
}

export interface WaveformBandPeak {
  low: number;
  mid: number;
  high: number;
}

export interface AudioAnalysisResult {
  sha256: string;
  sample_rate: number;
  duration_sec: number;
  estimated_bpm: number;
  grid_offset_sec: number;
  transients: TransientMarker[];
  waveform_peaks: WaveformPeak[];
  waveform_band_peaks?: WaveformBandPeak[];
}

export interface ColorPaletteDef {
  id: string;
  name: string;
  hex_start: string;
  hex_end: string;
  colors?: string[];
}

export const DEFAULT_COLOR_PALETTES: ColorPaletteDef[] = [
  {
    id: "pal_rainbow",
    name: "Rainbow",
    hex_start: "#FF0000",
    hex_end: "#AA00FF",
    colors: ["#FF0000", "#FF8800", "#FFFF00", "#00FF00", "#00CCFF", "#0044FF", "#AA00FF"],
  },
  {
    id: "pal_cyber",
    name: "Cyberpunk Dual",
    hex_start: "#FF5500",
    hex_end: "#2255AA",
    colors: ["#FF5500", "#2255AA"],
  },
  {
    id: "pal_warm",
    name: "Warm Tungsten",
    hex_start: "#FFCC66",
    hex_end: "#CC4400",
    colors: ["#FFCC66", "#FF8822", "#CC4400"],
  },
  {
    id: "pal_fire",
    name: "Fire & Ember",
    hex_start: "#FF1100",
    hex_end: "#FFCC00",
    colors: ["#FF1100", "#FF6600", "#FFCC00"],
  },
  {
    id: "pal_ocean",
    name: "Ocean Ice",
    hex_start: "#001F66",
    hex_end: "#CCF9FF",
    colors: ["#001F66", "#0077CC", "#00EEFF", "#CCF9FF"],
  },
  {
    id: "pal_synthwave",
    name: "Neon Synthwave",
    hex_start: "#FF00AA",
    hex_end: "#00E5FF",
    colors: ["#FF00AA", "#8800FF", "#00E5FF"],
  },
  {
    id: "pal_sunset",
    name: "Sunset Glow",
    hex_start: "#FF2E63",
    hex_end: "#5E2BFF",
    colors: ["#FF2E63", "#FF7B25", "#FFD166", "#5E2BFF"],
  },
  {
    id: "pal_forest",
    name: "Forest Emerald",
    hex_start: "#004D25",
    hex_end: "#AEEA00",
    colors: ["#004D25", "#00C853", "#AEEA00"],
  },
  {
    id: "pal_police",
    name: "Emergency Red Blue",
    hex_start: "#FF0000",
    hex_end: "#0033FF",
    colors: ["#FF0000", "#0033FF"],
  },
  {
    id: "pal_uv",
    name: "UV Violet",
    hex_start: "#3A0088",
    hex_end: "#FF4DFF",
    colors: ["#3A0088", "#9D00FF", "#FF4DFF"],
  },
  {
    id: "pal_rgb",
    name: "RGB Primary",
    hex_start: "#FF0000",
    hex_end: "#0000FF",
    colors: ["#FF0000", "#00FF00", "#0000FF"],
  },
  {
    id: "pal_white_temp",
    name: "Warm to Cool White",
    hex_start: "#FFD28A",
    hex_end: "#B8DCFF",
    colors: ["#FFD28A", "#FFFFFF", "#B8DCFF"],
  },
];

export function getPaletteColors(pal: ColorPaletteDef): string[] {
  return pal.colors && pal.colors.length > 0 ? pal.colors : [pal.hex_start, pal.hex_end];
}

export interface DimmerPaletteDef {
  id: string;
  name: string;
  value_start: number;
  value_end: number;
}

export type MergeOp = "htp" | "ltp" | "add" | "scale";

export const MERGE_OP_LABELS: Record<
  MergeOp,
  { label: string; short: string; tooltip: string }
> = {
  htp: {
    label: "Highest Wins (HTP)",
    short: "Highest (HTP)",
    tooltip: "Takes the brighter value when overlapping scenes run.",
  },
  ltp: {
    label: "Override (LTP)",
    short: "Override (LTP)",
    tooltip: "Latest triggered or higher-priority layer replaces lower layers.",
  },
  add: {
    label: "Add (+/−)",
    short: "Add (+/−)",
    tooltip: "Adds or subtracts modulation around the underlying look.",
  },
  scale: {
    label: "Multiply (×)",
    short: "Multiply (×)",
    tooltip: "Proportionally scales underlying dimmer waves or chases.",
  },
};

export function rangePctToAmplitudeOffset(
  minPct: number,
  maxPct: number,
  isBipolarAdd: boolean,
): { amplitude: number; offset: number } {
  const minV = Math.max(0, Math.min(100, minPct)) / 100;
  const maxV = Math.max(0, Math.min(100, maxPct)) / 100;
  if (isBipolarAdd) {
    const halfSpan = (maxV - minV) / 2;
    const mid = (maxV + minV) / 2;
    return {
      amplitude: Number(halfSpan.toFixed(4)),
      offset: Number((mid - 0.5).toFixed(4)),
    };
  }
  return {
    amplitude: Number((maxV - minV).toFixed(4)),
    offset: Number(minV.toFixed(4)),
  };
}

export function amplitudeOffsetToRangePct(
  amplitude: number,
  offset: number,
  isBipolarAdd: boolean,
): { minPct: number; maxPct: number; inverted: boolean } {
  if (isBipolarAdd) {
    const vAtMinus = offset - amplitude + 0.5;
    const vAtPlus = offset + amplitude + 0.5;
    return {
      minPct: Math.round(Math.max(0, Math.min(1, vAtMinus)) * 100),
      maxPct: Math.round(Math.max(0, Math.min(1, vAtPlus)) * 100),
      inverted: amplitude < 0,
    };
  }
  const minV = Math.max(0, Math.min(1, offset));
  const maxV = Math.max(0, Math.min(1, offset + amplitude));
  return {
    minPct: Math.round(minV * 100),
    maxPct: Math.round(maxV * 100),
    inverted: amplitude < 0,
  };
}

export function patternScaleToSpatialFreq(scale: number): number {
  const clamped = Math.max(0.25, Math.min(10.0, scale || 1));
  return Number((1 / clamped).toFixed(3));
}

export function spatialFreqToPatternScale(freq: number): number {
  const clampedFreq = Math.max(0.05, freq || 1);
  return Number(Math.max(0.25, Math.min(10.0, 1 / clampedFreq)).toFixed(2));
}

/** Convert pattern scale (0.25..10.0) to normalized gizmo half-extent (0.08..2.0). */
export function patternScaleToBoxHalfNorm(patternScale: number): number {
  return Math.min(2.0, Math.max(0.08, 0.2 * patternScale));
}

/** Resolve independent `[boxHalfX, boxHalfY]` gizmo bounds, falling back to `spatialFreq`. */
export function resolveGizmoHalfExtents(
  spatialFreq: number,
  boxHalfX?: number | null,
  boxHalfY?: number | null,
): [number, number] {
  const fallback = patternScaleToBoxHalfNorm(spatialFreqToPatternScale(spatialFreq));
  const sanitize = (v?: number | null): number =>
    typeof v === "number" && Number.isFinite(v) ? Math.max(0.05, v) : Math.max(0.05, fallback);
  return [sanitize(boxHalfX), sanitize(boxHalfY)];
}

export interface TargetGizmoBounds {
  centerX: number;
  centerY: number;
  spatialFreq: number;
  boxHalfX: number;
  boxHalfY: number;
}

/**
 * Compute bounding-box gizmo parameters covering the targeted cells/fixtures
 * (or fallback fixture IDs / all patched fixtures).
 */
export function computeTargetGizmoBounds(params: {
  compiledCells: CompiledCell[];
  patch: FixtureInstance[];
  groups: FixtureGroupDef[];
  targetGroup?: string | null;
  fallbackFixtureIds?: string[];
}): TargetGizmoBounds {
  const { compiledCells, patch, groups, targetGroup, fallbackFixtureIds } = params;
  const rawTarget = (targetGroup ?? "").trim();

  const cellKeyFilter = new Set<string>();
  const fixtureIdFilter = new Set<string>();

  if (rawTarget === "all" || rawTarget === "*") {
    for (const fx of patch) fixtureIdFilter.add(fx.id);
  } else if (rawTarget) {
    const grp = groups.find((g) => g.id === rawTarget);
    const refs = grp
      ? grp.targets
      : rawTarget
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
    for (const ref of refs) {
      const trimmed = ref.trim();
      if (!trimmed) continue;
      const colonIdx = trimmed.indexOf(":");
      const fxId = colonIdx === -1 ? trimmed : trimmed.slice(0, colonIdx).trim();
      if (!fxId) continue;
      fixtureIdFilter.add(fxId);
      const fxCells = compiledCells.filter((c) => c.fixture_id === fxId);
      const cellCount = fxCells.length > 0 ? Math.max(...fxCells.map((c) => c.cell_index)) + 1 : 1;
      for (const cIdx of expandTargetRange(trimmed, cellCount)) {
        cellKeyFilter.add(`${fxId}:${cIdx}`);
      }
    }
  } else if (fallbackFixtureIds && fallbackFixtureIds.length > 0) {
    for (const id of fallbackFixtureIds) fixtureIdFilter.add(id);
  } else {
    for (const fx of patch) fixtureIdFilter.add(fx.id);
  }

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const cell of compiledCells) {
    if (cellKeyFilter.size > 0) {
      if (!cellKeyFilter.has(`${cell.fixture_id}:${cell.cell_index}`)) continue;
    } else if (!fixtureIdFilter.has(cell.fixture_id)) {
      continue;
    }
    minX = Math.min(minX, cell.canvas_xy[0]);
    maxX = Math.max(maxX, cell.canvas_xy[0]);
    minY = Math.min(minY, cell.canvas_xy[1]);
    maxY = Math.max(maxY, cell.canvas_xy[1]);
  }

  if (!Number.isFinite(minX)) {
    for (const fx of patch) {
      if (!fixtureIdFilter.has(fx.id)) continue;
      const hx = Math.max(0.02, fx.grid_pos.scale_x * 0.5);
      const hy = Math.max(0.02, fx.grid_pos.scale_y * 0.5);
      minX = Math.min(minX, fx.grid_pos.x - hx);
      maxX = Math.max(maxX, fx.grid_pos.x + hx);
      minY = Math.min(minY, fx.grid_pos.y - hy);
      maxY = Math.max(maxY, fx.grid_pos.y + hy);
    }
  }

  if (!Number.isFinite(minX)) {
    return {
      centerX: 0.5,
      centerY: 0.5,
      spatialFreq: 1.0,
      boxHalfX: 0.2,
      boxHalfY: 0.2,
    };
  }

  const centerX = Number(((minX + maxX) * 0.5).toFixed(3));
  const centerY = Number(((minY + maxY) * 0.5).toFixed(3));
  const boxHalfX = Number(
    Math.max(0.08, (maxX - minX) * 0.5 + 0.03).toFixed(3),
  );
  const boxHalfY = Number(
    Math.max(0.08, (maxY - minY) * 0.5 + 0.03).toFixed(3),
  );
  const neededHalf = Math.max(boxHalfX, boxHalfY);
  const patternScale = Math.min(10.0, Math.max(0.4, neededHalf / 0.2));
  const spatialFreq = Number(patternScaleToSpatialFreq(patternScale).toFixed(3));
  return { centerX, centerY, spatialFreq, boxHalfX, boxHalfY };
}

export function buildCurve1DSvgPreview(params: {
  waveform: Waveform1D;
  amplitude: number;
  offset: number;
  phaseSpreadDeg: number;
  duty: number | null;
  fixtureCount: number;
  isBipolarAdd: boolean;
  width?: number;
  height?: number;
}): {
  pathD: string;
  baselineY: number;
  minY: number;
  maxY: number;
  fixtureDots: Array<{ index: number; x: number; y: number; u: number }>;
} {
  const width = params.width ?? 260;
  const height = params.height ?? 72;
  const padX = 8;
  const padY = 8;
  const plotW = Math.max(10, width - padX * 2);
  const plotH = Math.max(10, height - padY * 2);
  const samples = 64;

  const evalNormalizedY = (phi: number): number => {
    const wUni = evalUnipolarWaveform(params.waveform, phi, params.duty);
    const effBipolar = params.isBipolarAdd && !isImpulseWaveform(params.waveform);
    const w = effBipolar ? 2 * wUni - 1 : wUni;
    const raw = params.offset + params.amplitude * w;
    const norm = effBipolar ? clamp01(0.5 + raw * 0.5) : clamp01(raw);
    return padY + (1 - norm) * plotH;
  };

  let pathD = "";
  for (let i = 0; i <= samples; i++) {
    const phi = i / samples;
    const x = padX + phi * plotW;
    const y = evalNormalizedY(phi);
    pathD += `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)} `;
  }

  const count = Math.max(1, Math.min(32, params.fixtureCount || 8));
  const fixtureDots: Array<{ index: number; x: number; y: number; u: number }> = [];
  for (let i = 0; i < count; i++) {
    const u = count <= 1 ? 0 : i / (count - 1);
    const phi = remEuclid((u * params.phaseSpreadDeg) / 360, 1);
    const x = padX + phi * plotW;
    const y = evalNormalizedY(phi);
    fixtureDots.push({ index: i + 1, x, y, u });
  }

  const range = amplitudeOffsetToRangePct(
    params.amplitude,
    params.offset,
    params.isBipolarAdd,
  );
  const loPct = Math.min(range.minPct, range.maxPct) / 100;
  const hiPct = Math.max(range.minPct, range.maxPct) / 100;

  return {
    pathD: pathD.trim(),
    baselineY: padY + plotH * 0.5,
    minY: padY + (1 - loPct) * plotH,
    maxY: padY + (1 - hiPct) * plotH,
    fixtureDots,
  };
}

export function buildStepChasePreviewBlocks(params: {
  cellCount: number;
  activeRatio: number;
  fade: number;
  order: OrderRuleStr;
  phase?: number;
}): {
  activePixelCount: number;
  blocks: Array<{ index: number; level: number; u: number }>;
} {
  const n = Math.max(1, Math.min(32, params.cellCount || 8));
  const ratio = Math.max(1e-4, Math.min(1, params.activeRatio || 1 / n));
  const activePixelCount = Math.max(1, Math.round(ratio * n));
  const phase = params.phase ?? 0.25;
  const blocks: Array<{ index: number; level: number; u: number }> = [];

  for (let i = 0; i < n; i++) {
    const u = computeOrderU(params.order, i, n);
    const level = clamp01(
      evaluateStepChaseScalar({
        bBlock: phase,
        tLocal: 0,
        u,
        cellCount: n,
        stepBeats: 1,
        speedHz: null,
        activeRatio: ratio,
        fade: params.fade,
        amplitude: 1,
      }),
    );
    blocks.push({ index: i + 1, level, u });
  }
  return { activePixelCount, blocks };
}

export type ShutterState =
  | { kind: "open" }
  | { kind: "closed" }
  | { kind: "strobe_hz"; hz: number }
  | { kind: "random_strobe"; hz: number };

export type SmartLayerTrait =
  | {
      trait_kind: "dimmer";
      op: MergeOp;
      palette_ref: string | null;
      value_start: number;
      value_end: number;
    }
  | {
      trait_kind: "color";
      op: MergeOp;
      palette_ref: string | null;
      hex_start: string;
      hex_end: string;
    }
  | {
      trait_kind: "master_dimmer";
      op: MergeOp;
      value: number;
    }
  | {
      trait_kind: "shutter";
      state: ShutterState;
    };

export interface SmartControlLayer {
  id: string;
  name: string;
  enabled: boolean;
  priority: number;
  trigger_order: number;
  alpha: number;
  target: string;
  order_override: OrderRuleStr | null;
  trait_spec: SmartLayerTrait;
}

export const SOFTWARE_STROBE_MAX_HZ = 11.0;

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function srgbChToLinear(c: number): number {
  const x = clamp01(c);
  return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
}

export function linearChToSrgb(c: number): number {
  if (c <= 0) return 0;
  if (c >= 1) return 1;
  return c <= 0.0031308
    ? 12.92 * c
    : Math.min(1, 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
}

export function dmxToPerceptualU8(val: number, gamma: number): number {
  if (val <= 0) return 0;
  if (val >= 255) return 255;
  const invG = 1 / Math.max(0.1, gamma || 2.2);
  return Math.round(Math.max(0, Math.min(255, Math.pow(val / 255, invG) * 255)));
}

export function srgbHexToLinearRgb(hex: string): [number, number, number] {
  const cleaned = hex.trim().replace(/^#/, "");
  let r = 0;
  let g = 0;
  let b = 0;
  if (cleaned.length === 6) {
    r = parseInt(cleaned.slice(0, 2), 16) || 0;
    g = parseInt(cleaned.slice(2, 4), 16) || 0;
    b = parseInt(cleaned.slice(4, 6), 16) || 0;
  } else if (cleaned.length === 3) {
    r = (parseInt(cleaned.slice(0, 1), 16) || 0) * 17;
    g = (parseInt(cleaned.slice(1, 2), 16) || 0) * 17;
    b = (parseInt(cleaned.slice(2, 3), 16) || 0) * 17;
  }
  return [
    srgbChToLinear(r / 255),
    srgbChToLinear(g / 255),
    srgbChToLinear(b / 255),
  ];
}

export function linearRgbToOklab(
  rgb: [number, number, number],
): [number, number, number] {
  const r = Math.max(0, rgb[0]);
  const g = Math.max(0, rgb[1]);
  const b = Math.max(0, rgb[2]);

  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;

  const l_ = Math.cbrt(Math.max(0, l));
  const m_ = Math.cbrt(Math.max(0, m));
  const s_ = Math.cbrt(Math.max(0, s));

  return [
    0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_,
    1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_,
    0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_,
  ];
}

export function oklabToLinearRgb(
  lab: [number, number, number],
): [number, number, number] {
  const l_ = lab[0] + 0.3963377774 * lab[1] + 0.2158037573 * lab[2];
  const m_ = lab[0] - 0.1055613458 * lab[1] - 0.0638541728 * lab[2];
  const s_ = lab[0] - 0.0894841775 * lab[1] - 1.291485548 * lab[2];

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  return [
    clamp01(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    clamp01(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    clamp01(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

export function linearRgbToSrgbHex(rgb: [number, number, number]): string {
  const bytes = rgb.map((c) =>
    Math.round(clamp01(linearChToSrgb(c)) * 255)
      .toString(16)
      .padStart(2, "0"),
  );
  return `#${bytes[0]}${bytes[1]}${bytes[2]}`.toUpperCase();
}

export function sampleOklabStopsLinear(
  hexStops: string[],
  w: number,
  gradient = 1,
  grayscale = false,
  cyclic = false,
): [number, number, number] {
  let rgb: [number, number, number] = [0, 0, 0];
  if (hexStops.length === 1) {
    rgb = srgbHexToLinearRgb(hexStops[0]);
  } else if (hexStops.length >= 2) {
    const g = clamp01(gradient);
    const n = hexStops.length;
    let idx = 0;
    let next = 1;
    let frac = 0;
    if (cyclic) {
      const t = remEuclid(w, 1);
      const pos = t * n;
      idx = Math.floor(pos) % n;
      next = (idx + 1) % n;
      frac = clamp01(pos - Math.floor(pos));
    } else {
      const t = clamp01(w);
      const pos = t * (n - 1);
      idx = Math.min(n - 2, Math.floor(pos));
      next = idx + 1;
      frac = clamp01(pos - idx);
    }
    const effFrac =
      g <= 1e-4 ? 0 : g >= 0.9999 ? frac : clamp01((frac - (1 - g)) / g);
    const labA = linearRgbToOklab(srgbHexToLinearRgb(hexStops[idx]));
    const labB = linearRgbToOklab(srgbHexToLinearRgb(hexStops[next]));
    rgb = oklabToLinearRgb([
      labA[0] + effFrac * (labB[0] - labA[0]),
      labA[1] + effFrac * (labB[1] - labA[1]),
      labA[2] + effFrac * (labB[2] - labA[2]),
    ]);
  }
  if (grayscale) {
    const y = clamp01(0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]);
    return [y, y, y];
  }
  return rgb;
}

export function sampleValueStops(
  stops: number[],
  w: number,
  gradient = 1,
  cyclic = false,
): number {
  if (stops.length === 0) return 0;
  if (stops.length === 1) return clamp01(stops[0]);
  const g = clamp01(gradient);
  const n = stops.length;
  let idx = 0;
  let next = 1;
  let frac = 0;
  if (cyclic) {
    const t = remEuclid(w, 1);
    const pos = t * n;
    idx = Math.floor(pos) % n;
    next = (idx + 1) % n;
    frac = clamp01(pos - Math.floor(pos));
  } else {
    const t = clamp01(w);
    const pos = t * (n - 1);
    idx = Math.min(n - 2, Math.floor(pos));
    next = idx + 1;
    frac = clamp01(pos - idx);
  }
  const effFrac =
    g <= 1e-4 ? 0 : g >= 0.9999 ? frac : clamp01((frac - (1 - g)) / g);
  const a = clamp01(stops[idx]);
  const b = clamp01(stops[next]);
  return clamp01(a + effFrac * (b - a));
}

export function sampleOklabGradientLinear(
  hexStart: string,
  hexEnd: string,
  w: number,
): [number, number, number] {
  return sampleOklabStopsLinear([hexStart, hexEnd], w, 1, false, false);
}

export function sampleOklabGradientHex(
  hexStart: string,
  hexEnd: string,
  w: number,
): string {
  return linearRgbToSrgbHex(sampleOklabGradientLinear(hexStart, hexEnd, w));
}

export function applyScalarMerge(
  op: MergeOp,
  current: number,
  layerVal: number,
  alpha: number,
): number {
  const a = clamp01(alpha);
  if (op === "htp") return clamp01(Math.max(current, a * layerVal));
  if (op === "ltp") return clamp01((1 - a) * current + a * layerVal);
  if (op === "add") return clamp01(current + a * layerVal);
  return clamp01(current * (1 - a + a * layerVal));
}

export function extractRgbw(
  r: number,
  g: number,
  b: number,
  whiteMode: WhiteMode,
  whiteGain: number,
  gamma: number,
): [number, number, number, number] {
  const rc = clamp01(r);
  const gc = clamp01(g);
  const bc = clamp01(b);
  const wRaw = Math.min(rc, gc, bc);
  const gain = Math.max(0, Math.min(2, whiteGain));

  if (whiteMode === "off") return [rc, gc, bc, 0];
  if (whiteMode === "add") return [rc, gc, bc, clamp01(wRaw * gain)];

  if (wRaw <= 1e-6) return [rc, gc, bc, 0];
  const r0 = Math.max(0, rc - wRaw);
  const g0 = Math.max(0, gc - wRaw);
  const b0 = Math.max(0, bc - wRaw);
  const m = Math.max(rc, gc, bc);
  if (m - wRaw <= 1e-6) {
    return [0, 0, 0, clamp01(wRaw * gain)];
  }
  const gExp = Math.max(0.1, gamma);
  const denom = Math.pow(m - wRaw, gExp) + Math.pow(wRaw, gExp);
  const k = denom > 1e-9 ? Math.pow(Math.pow(m, gExp) / denom, 1 / gExp) : 1;
  return [
    clamp01(r0 * k),
    clamp01(g0 * k),
    clamp01(b0 * k),
    clamp01(wRaw * k * gain),
  ];
}

export function quantizeChannelValue(
  v: number,
  gamma: number,
  minDmx: number,
  maxDmx: number,
  applyDeadzone: boolean,
): number {
  const vc = clamp01(v);
  if (vc <= 0) return 0;
  const vg = Math.pow(vc, Math.max(0.1, gamma));
  if (applyDeadzone) {
    const lo = Math.max(0, Math.min(254, minDmx));
    const hi = Math.max(lo, Math.min(255, maxDmx));
    return Math.round(lo + vg * (hi - lo));
  }
  return Math.round(vg * 255);
}

function remEuclid(val: number, modulus: number): number {
  return ((val % modulus) + modulus) % modulus;
}

export function isImpulseWaveform(waveform: Waveform1D): boolean {
  return waveform === "reverse_saw" || waveform === "exp_decay";
}

export function evalUnipolarWaveform(
  waveform: Waveform1D,
  phi: number,
  duty?: number | null,
): number {
  const p = remEuclid(phi, 1);
  if (waveform === "sine") {
    return clamp01(0.5 + 0.5 * Math.sin(Math.PI * 2 * p));
  }
  if (waveform === "triangle") {
    return clamp01(1 - Math.abs(2 * p - 1));
  }
  if (waveform === "saw") return clamp01(p);
  if (waveform === "reverse_saw") return clamp01(1 - p);
  if (waveform === "exp_decay") {
    const d = Math.max(0.05, Math.min(0.95, duty ?? 0.3));
    const k = Math.max(1.0, Math.min(25.0, 2.5 / d));
    const eEnd = Math.exp(-k);
    const denom = Math.max(1e-6, 1 - eEnd);
    return clamp01((Math.exp(-k * p) - eEnd) / denom);
  }
  if (waveform === "square") return p < 0.5 ? 1 : 0;
  const d = Math.max(0.01, Math.min(0.99, duty ?? 0.2));
  return p < d ? 1 : 0;
}

export function evaluateCurve1DPhase(args: {
  waveform: Waveform1D;
  basePhaseCycles: number;
  u: number;
  phaseDeg?: number;
  phaseSpreadDeg: number;
  duty?: number | null;
  amplitude: number;
  offset: number;
  isBipolarAddDimmer: boolean;
}): number {
  const {
    waveform,
    basePhaseCycles,
    u,
    phaseDeg = 0,
    phaseSpreadDeg,
    duty,
    amplitude,
    offset,
    isBipolarAddDimmer,
  } = args;
  const phi = remEuclid(
    basePhaseCycles + phaseDeg / 360 + (u * phaseSpreadDeg) / 360,
    1,
  );
  const wUni = evalUnipolarWaveform(waveform, phi, duty);
  const w = isBipolarAddDimmer && !isImpulseWaveform(waveform) ? 2 * wUni - 1 : wUni;
  return offset + amplitude * w;
}

export function evaluateCurve1DScalar(args: {
  waveform: Waveform1D;
  bBlock: number;
  tLocal: number;
  u: number;
  rateBeats?: number | null;
  speedHz?: number | null;
  phaseSpreadDeg: number;
  duty?: number | null;
  amplitude: number;
  offset: number;
  isBipolarAddDimmer: boolean;
}): number {
  const basePhaseCycles =
    args.speedHz && args.speedHz > 0
      ? args.tLocal * args.speedHz
      : args.bBlock / Math.max(1e-4, args.rateBeats ?? 1);
  return evaluateCurve1DPhase({
    waveform: args.waveform,
    basePhaseCycles,
    u: args.u,
    phaseDeg: 0,
    phaseSpreadDeg: args.phaseSpreadDeg,
    duty: args.duty,
    amplitude: args.amplitude,
    offset: args.offset,
    isBipolarAddDimmer: args.isBipolarAddDimmer,
  });
}

export function evaluateStepChasePhase(args: {
  basePhaseCycles: number;
  u: number;
  cellCount: number;
  activeRatio?: number | null;
  pixelsOn?: number | null;
  oneWay?: boolean;
  fade: number;
  leadFade?: number | null;
  tailFade?: number | null;
  amplitude: number;
}): number {
  const {
    basePhaseCycles,
    u,
    cellCount,
    activeRatio,
    pixelsOn,
    oneWay = true,
    fade,
    leadFade,
    tailFade,
    amplitude,
  } = args;
  const p = remEuclid(basePhaseCycles, 1);
  let signedD: number;
  if (oneWay) {
    signedD = remEuclid(u - p + 0.5, 1) - 0.5;
  } else {
    const forward = p < 0.5;
    const phiChase = forward ? p * 2 : (1 - p) * 2;
    signedD = forward ? u - phiChase : phiChase - u;
  }
  const ratio =
    pixelsOn !== undefined && pixelsOn !== null && cellCount > 0
      ? Math.max(1e-4, Math.min(1, Math.max(1, pixelsOn) / cellCount))
      : Math.max(1e-4, Math.min(1, activeRatio ?? 1 / Math.max(1, cellCount)));
  const halfW = 0.5 * ratio;
  const absD = Math.abs(signedD);

  if (
    (leadFade === undefined || leadFade === null) &&
    (tailFade === undefined || tailFade === null)
  ) {
    const rampW = clamp01(fade) * halfW;
    const flatHalf = halfW - rampW;
    let window = 0;
    if (absD <= flatHalf + 1e-6) window = 1;
    else if (absD < halfW && rampW > 1e-6) window = clamp01((halfW - absD) / rampW);
    return window * amplitude;
  }

  let window = 0;
  if (signedD >= 0) {
    const lf = clamp01(leadFade ?? fade);
    const rampW = lf * halfW;
    const flatHalf = halfW - rampW;
    if (absD <= flatHalf + 1e-6) window = 1;
    else if (absD < halfW && rampW > 1e-6) window = clamp01((halfW - absD) / rampW);
  } else {
    const tf = clamp01(tailFade ?? fade);
    const tailReach = Math.min(0.5, halfW + tf * 0.5);
    const rampW = Math.max(0, tailReach - halfW * (1 - tf));
    const flatHalf = Math.max(0, tailReach - rampW);
    if (absD <= flatHalf + 1e-6) window = 1;
    else if (absD < tailReach && rampW > 1e-6) {
      window = clamp01((tailReach - absD) / rampW);
    }
  }
  return window * amplitude;
}

/** Bit-identical TS twin of Rust `evaluate_step_chase_random_phase`. */
export function evaluateStepChaseRandomPhase(args: {
  basePhaseCycles: number;
  cellPos: number;
  cellCount: number;
  activeRatio?: number | null;
  pixelsOn?: number | null;
  fade: number;
  leadFade?: number | null;
  tailFade?: number | null;
  amplitude: number;
}): { value: number; stepIdx: number } {
  const total = Math.max(1, args.cellCount);
  const stepFloat = args.basePhaseCycles * total;
  const stepIdx = Math.floor(stepFloat);
  const stepFrac = stepFloat - stepIdx;

  const k =
    args.pixelsOn !== undefined && args.pixelsOn !== null
      ? Math.min(total, Math.max(1, Math.round(args.pixelsOn)))
      : Math.max(
          1,
          Math.min(
            total,
            Math.round(
              Math.max(1e-4, Math.min(1, args.activeRatio ?? 1 / total)) * total,
            ),
          ),
        );

  const isActiveInStep = (stepS: number, idx: number): boolean => {
    if (k >= total) return true;
    const sU32 = stepS >>> 0;
    if (k === 1) {
      return hashU32(Math.imul(sU32, 0x9e3779b1) >>> 0) % total === idx;
    }
    const myScore = hashU32(
      (Math.imul(sU32, 0x9e3779b1) ^ ((idx + 1) >>> 0)) >>> 0,
    );
    let smaller = 0;
    for (let j = 0; j < total; j++) {
      if (j === idx) continue;
      const sc = hashU32((Math.imul(sU32, 0x9e3779b1) ^ ((j + 1) >>> 0)) >>> 0);
      if (sc < myScore || (sc === myScore && j < idx)) {
        smaller += 1;
        if (smaller >= k) return false;
      }
    }
    return true;
  };

  const curOn = isActiveInStep(stepIdx, args.cellPos);
  const prevOn = isActiveInStep(stepIdx - 1, args.cellPos);
  const lf = clamp01(args.leadFade ?? args.fade);
  const tf = clamp01(args.tailFade ?? args.fade);

  const curVal = curOn ? (lf > 1e-4 && !prevOn ? clamp01(stepFrac / lf) : 1) : 0;
  const prevVal = prevOn && !curOn ? (tf > 1e-4 ? clamp01(1 - stepFrac / tf) : 0) : 0;
  return { value: Math.max(curVal, prevVal) * args.amplitude, stepIdx };
}

/** Snaps software strobe Hz > 11 to clean 44 Hz loop divisors (14.67 Hz / 22.0 Hz). */
export function snapSoftwareStrobeHz(hz: number): number {
  if (!Number.isFinite(hz)) return 8;
  const clamped = Math.max(0.25, Math.min(22, hz));
  if (clamped <= 11) return clamped;
  const periodFrames = Math.max(2, Math.min(4, Math.round(44 / clamped)));
  return 44 / periodFrames;
}

export function evaluateStrobeSoftwareOn(args: {
  tLocal: number;
  bBlock: number;
  rateHz?: number | null;
  rateBeats?: number | null;
  duty: number;
  asyncRandom: boolean;
  fxPos: number;
}): boolean {
  const effDuty = Math.max(0.05, Math.min(0.95, args.duty));
  let phase: number;
  if (args.rateHz !== undefined && args.rateHz !== null) {
    const snapped = snapSoftwareStrobeHz(args.rateHz);
    if (snapped > 11) {
      const periodFrames = Math.max(2, Math.min(4, Math.round(44 / snapped)));
      const frameIdx = Math.floor(args.tLocal * 44);
      const onFrames = Math.max(
        1,
        Math.min(periodFrames - 1, Math.round(effDuty * periodFrames)),
      );
      if (args.asyncRandom) {
        const cycle = Math.floor(frameIdx / periodFrames);
        const h = hashU32(
          (Math.imul(cycle >>> 0, 0x9e3779b1) ^ ((args.fxPos + 7) >>> 0)) >>> 0,
        );
        const offset = h % periodFrames;
        const localF = remEuclid(frameIdx + offset, periodFrames);
        return localF < onFrames && ((h >>> 8) & 1) === 0;
      }
      return remEuclid(frameIdx, periodFrames) < onFrames;
    }
    phase = args.tLocal * snapped;
  } else {
    phase = args.bBlock / Math.max(0.0625, args.rateBeats ?? 0.5);
  }

  if (args.asyncRandom) {
    const seedPhase =
      hashU32(Math.imul((args.fxPos + 1) >>> 0, 0x45d9f3b) >>> 0) / 0xffffffff;
    const shifted = phase + seedPhase;
    const cycle = Math.floor(shifted);
    const frac = shifted - cycle;
    const fireHash = hashU32(
      (Math.imul(cycle >>> 0, 0x9e3779b1) ^ ((args.fxPos + 19) >>> 0)) >>> 0,
    );
    const fires = fireHash % 100 < 65;
    return fires && frac < effDuty;
  }
  return remEuclid(phase, 1) < effDuty;
}

export function synthesize24BandsFrom3Band(
  low: number,
  mid: number,
  high: number,
): number[] {
  const out = new Array<number>(24);
  for (let i = 0; i < 24; i++) {
    const wLow = Math.exp(-((i - 3) ** 2) / 18);
    const wMid = Math.exp(-((i - 11.5) ** 2) / 22);
    const wHigh = Math.exp(-((i - 19.5) ** 2) / 18);
    const wSum = Math.max(1e-5, wLow + wMid + wHigh);
    out[i] = clamp01((low * wLow + mid * wMid + high * wHigh) / wSum);
  }
  return out;
}

export function sampleSpectrumBandMaxPool(
  bands: readonly number[],
  u: number,
  cellCount: number,
): number {
  const n = Math.max(1, cellCount);
  const uClamped = clamp01(u);
  if (n >= 24) {
    const idx = Math.min(23, Math.round(uClamped * 23));
    return clamp01(bands[idx] ?? 0);
  }
  const binSpan = 24 / n;
  const centerCell = Math.round(uClamped * (n - 1));
  const start = Math.floor(centerCell * binSpan);
  const end = Math.min(24, Math.max(start + 1, Math.ceil((centerCell + 1) * binSpan)));
  let peak = 0;
  for (let b = Math.min(23, start); b < end; b++) {
    peak = Math.max(peak, bands[b] ?? 0);
  }
  return clamp01(peak);
}

export function evaluateStepPhaserPosition(args: {
  basePhaseCycles: number;
  u: number;
  phaseDeg: number;
  phaseSpreadDeg: number;
  steps: readonly Pick<StepPhaserStepDef, "width" | "hold" | "transition">[];
}): { idx: number; nextIdx: number; blend: number } | null {
  const n = args.steps.length;
  if (n === 0) return null;
  if (n === 1) return { idx: 0, nextIdx: 0, blend: 0 };
  const totalW = args.steps.reduce((acc, s) => acc + Math.max(0.05, s.width || 1), 0);
  const phi = remEuclid(
    args.basePhaseCycles + args.phaseDeg / 360 + (args.u * args.phaseSpreadDeg) / 360,
    1,
  );
  const targetW = phi * totalW;
  let acc = 0;
  let idx = n - 1;
  let localF = 0;
  for (let i = 0; i < n; i++) {
    const sw = Math.max(0.05, args.steps[i].width || 1);
    if (targetW < acc + sw || i === n - 1) {
      idx = i;
      localF = clamp01((targetW - acc) / sw);
      break;
    }
    acc += sw;
  }
  const nextIdx = (idx + 1) % n;
  const st = args.steps[idx];
  const h = Math.max(0, Math.min(0.95, st.hold ?? 0));
  let blend = 0;
  if (st.transition !== "snap" && localF > h) {
    const raw = clamp01((localF - h) / Math.max(1e-4, 1 - h));
    blend =
      st.transition === "linear" ? raw : clamp01(0.5 - 0.5 * Math.cos(Math.PI * raw));
  }
  return { idx, nextIdx, blend };
}

export function evaluateStepChaseScalar(args: {
  bBlock: number;
  tLocal: number;
  u: number;
  cellCount: number;
  stepBeats?: number | null;
  speedHz?: number | null;
  activeRatio?: number | null;
  fade: number;
  amplitude: number;
}): number {
  const basePhaseCycles =
    args.speedHz && args.speedHz > 0
      ? args.tLocal * args.speedHz
      : args.bBlock / Math.max(1e-4, args.stepBeats ?? 1);
  return evaluateStepChasePhase({
    basePhaseCycles,
    u: args.u,
    cellCount: args.cellCount,
    activeRatio: args.activeRatio,
    fade: args.fade,
    amplitude: args.amplitude,
  });
}

export function evaluateSpatialShader2DPhase(args: {
  shader: Shader2DKind;
  normXy: [number, number];
  basePhaseCycles: number;
  spatialFreq: number;
  colorWidth?: number;
  directionDeg: number;
  centerX: number;
  centerY: number;
  transform?: string | null;
  boxHalfX?: number | null;
  boxHalfY?: number | null;
}): number {
  const {
    shader,
    normXy,
    basePhaseCycles,
    spatialFreq,
    colorWidth = 1,
    directionDeg,
    centerX,
    centerY,
    transform,
    boxHalfX,
    boxHalfY,
  } = args;
  const patternScale = Math.min(10, Math.max(0.25, 1 / Math.max(0.05, spatialFreq)));
  const boxHalfNorm = patternScaleToBoxHalfNorm(patternScale);
  const resolvedHalfX =
    typeof boxHalfX === "number" && Number.isFinite(boxHalfX)
      ? Math.max(0.05, Math.min(2, boxHalfX))
      : boxHalfNorm;
  const resolvedHalfY =
    typeof boxHalfY === "number" && Number.isFinite(boxHalfY)
      ? Math.max(0.05, Math.min(2, boxHalfY))
      : boxHalfNorm;
  let dx = normXy[0] - centerX;
  let dy = normXy[1] - centerY;
  if (transform === "mirror_x") {
    dx = Math.abs(dx) - 0.5 * resolvedHalfX;
  } else if (transform === "mirror_y") {
    dy = Math.abs(dy) - 0.5 * resolvedHalfY;
  } else if (transform === "invert") {
    dx = -dx;
    dy = -dy;
  }
  const phi = remEuclid(basePhaseCycles, 1);
  const k = spatialFreq / Math.max(0.1, Math.min(4, colorWidth || 1));
  const theta = (directionDeg * Math.PI) / 180;

  if (shader === "linear_sweep") {
    return clamp01(remEuclid(k * (dx * Math.cos(theta) + dy * Math.sin(theta)) - phi, 1));
  }
  if (shader === "radial_wave") {
    const base =
      0.5 + 0.5 * Math.sin(Math.PI * 2 * (k * Math.hypot(dx, dy) - phi));
    return clamp01(transform === "invert" ? 1 - base : base);
  }
  if (shader === "pinwheel") {
    return clamp01(
      remEuclid(
        (Math.atan2(dy, dx) / (Math.PI * 2)) * Math.max(1, Math.round(k)) - phi,
        1,
      ),
    );
  }
  return clamp01(
    0.5 +
      0.25 *
        (Math.sin(Math.PI * 2 * (k * dx + phi)) +
          Math.sin(Math.PI * 2 * (k * dy - phi))),
  );
}

export function evaluateSpatialShader2D(args: {
  shader: Shader2DKind;
  canvasXy: [number, number];
  bBlock: number;
  tLocal: number;
  rateBeats?: number | null;
  speedHz?: number | null;
  spatialFreq: number;
  directionDeg: number;
  centerX: number;
  centerY: number;
}): number {
  const basePhaseCycles =
    args.speedHz && args.speedHz > 0
      ? args.tLocal * args.speedHz
      : args.bBlock / Math.max(1e-4, args.rateBeats ?? 1);
  return evaluateSpatialShader2DPhase({
    shader: args.shader,
    normXy: args.canvasXy,
    basePhaseCycles,
    spatialFreq: args.spatialFreq,
    directionDeg: args.directionDeg,
    centerX: args.centerX,
    centerY: args.centerY,
  });
}

export function computeBeatAt(clock: BeatClockAnchor, tSec: number): number {
  return clock.beat_anchor + (tSec - clock.t_anchor_sec) * (clock.bpm / 60);
}

export function computeSceneAlphaAt(
  inst: ActiveSceneInstance,
  tNowSec: number,
): number {
  if (tNowSec < inst.trigger_t_sec) return 0;
  const dtIn = Math.max(0, tNowSec - inst.trigger_t_sec);
  const inAlpha =
    inst.fade_in_sec <= 1e-6 ? 1 : clamp01(dtIn / inst.fade_in_sec);
  if (inst.release_t_sec !== null) {
    const dtOut = Math.max(0, tNowSec - inst.release_t_sec);
    const outFactor =
      inst.fade_out_sec <= 1e-6 ? 0 : clamp01(1 - dtOut / inst.fade_out_sec);
    return clamp01(inst.release_start_alpha * outFactor);
  }
  return inAlpha;
}

function resolveTarget(
  target: string,
  orderOverride: OrderRuleStr | null,
  show: ShowStateDto,
  fixtureCellStarts: number[],
  fixtureCellCounts: number[],
  cellToFixture: number[],
  totalCells: number,
): { cells: Array<[number, number]>; fixtures: number[] } {
  const trimmed = target.trim();
  if (trimmed.toLowerCase() === "all" || trimmed === "*") {
    const rule = orderOverride ?? "linear";
    return {
      cells: Array.from({ length: totalCells }, (_, i) => [
        i,
        computeOrderU(rule, i, totalCells),
      ]),
      fixtures: show.patch.map((_, idx) => idx),
    };
  }

  if (trimmed.includes(",")) {
    const seenCells = new Set<number>();
    const rawCells: number[] = [];
    const fxSet = new Set<number>();
    for (const part of trimmed
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0)) {
      const sub = resolveTarget(
        part,
        null,
        show,
        fixtureCellStarts,
        fixtureCellCounts,
        cellToFixture,
        totalCells,
      );
      for (const [cIdx] of sub.cells) {
        if (!seenCells.has(cIdx)) {
          seenCells.add(cIdx);
          rawCells.push(cIdx);
        }
      }
      for (const fxIdx of sub.fixtures) {
        fxSet.add(fxIdx);
      }
    }
    const rule = orderOverride ?? "linear";
    return {
      cells: rawCells.map((cIdx, pos) => [
        cIdx,
        computeOrderU(rule, pos, rawCells.length),
      ]),
      fixtures: Array.from(fxSet.values()).sort((a, b) => a - b),
    };
  }

  const group = show.groups.find((g) => g.id === trimmed);
  if (group) {
    const rawCells: number[] = [];
    const fxSet = new Set<number>();
    for (const targetStr of group.targets) {
      const colonIdx = targetStr.indexOf(":");
      const fxId =
        colonIdx === -1 ? targetStr.trim() : targetStr.slice(0, colonIdx).trim();
      const fxIdx = show.patch.findIndex((f) => f.id === fxId);
      if (fxIdx === -1) continue;
      const cellCount = fixtureCellCounts[fxIdx] ?? 1;
      const start = fixtureCellStarts[fxIdx] ?? 0;
      for (const localIdx of expandTargetRange(targetStr, cellCount)) {
        const globalIdx = start + localIdx;
        if (globalIdx < totalCells) {
          rawCells.push(globalIdx);
          fxSet.add(fxIdx);
        }
      }
    }
    const rule = orderOverride ?? group.order;
    return {
      cells: rawCells.map((cIdx, pos) => [
        cIdx,
        computeOrderU(rule, pos, rawCells.length),
      ]),
      fixtures: Array.from(fxSet.values()),
    };
  }

  const colonIdx = trimmed.indexOf(":");
  const fxId = colonIdx === -1 ? trimmed : trimmed.slice(0, colonIdx).trim();
  const fxIdx = show.patch.findIndex((f) => f.id === fxId);
  if (fxIdx !== -1) {
    const cellCount = fixtureCellCounts[fxIdx] ?? 1;
    const start = fixtureCellStarts[fxIdx] ?? 0;
    const locals = expandTargetRange(trimmed, cellCount);
    const rule = orderOverride ?? "linear";
    return {
      cells: locals
        .map((localIdx, pos): [number, number] => [
          start + localIdx,
          computeOrderU(rule, pos, locals.length),
        ])
        .filter(([idx]) => idx < totalCells),
      fixtures: [fxIdx],
    };
  }

  void cellToFixture;
  return { cells: [], fixtures: [] };
}

export function hasSoftwareStrobeOverCap(
  layers: SmartControlLayer[],
  show: ShowStateDto,
  cache: Record<string, FixtureDetail>,
): boolean {
  if (show.patch.length === 0) return false;
  let totalCells = 0;
  const fixtureCellStarts: number[] = [];
  const fixtureCellCounts: number[] = [];
  const cellToFixture: number[] = [];
  const hasHardwareShutter: boolean[] = [];

  show.patch.forEach((inst, fxIdx) => {
    const detail = cache[inst.profile];
    const mode = detail?.expanded_modes.find((m) => m.name === inst.mode);
    const count = mode?.cells.length ?? 1;
    fixtureCellStarts.push(totalCells);
    fixtureCellCounts.push(count);
    for (let i = 0; i < count; i++) cellToFixture.push(fxIdx);
    totalCells += count;
    hasHardwareShutter.push(
      Boolean(mode?.channels.some((c) => c.role.kind === "shutter_strobe")),
    );
  });

  for (const layer of layers) {
    if (!layer.enabled || layer.alpha <= 0.5) continue;
    if (layer.trait_spec.trait_kind !== "shutter") continue;
    const st = layer.trait_spec.state;
    if (
      (st.kind === "strobe_hz" || st.kind === "random_strobe") &&
      st.hz > SOFTWARE_STROBE_MAX_HZ
    ) {
      const { fixtures } = resolveTarget(
        layer.target,
        layer.order_override,
        show,
        fixtureCellStarts,
        fixtureCellCounts,
        cellToFixture,
        totalCells,
      );
      if (fixtures.some((fxIdx) => !hasHardwareShutter[fxIdx])) {
        return true;
      }
    }
  }
  return false;
}

function softwareStrobeGateTs(
  shutter: ShutterState,
  tSec: number,
  fixtureIdx: number,
): [number, boolean] {
  if (shutter.kind === "open") return [1, false];
  if (shutter.kind === "closed") return [0, false];
  const clamped = shutter.hz > SOFTWARE_STROBE_MAX_HZ;
  const hz = Math.max(0.1, Math.min(SOFTWARE_STROBE_MAX_HZ, shutter.hz));
  if (shutter.kind === "strobe_hz") {
    const phase = (tSec * hz) % 1;
    return [phase < 0.5 ? 1 : 0, clamped];
  }
  const tick = Math.floor(tSec * hz * 2);
  const hash = (Math.imul(tick ^ (fixtureIdx * 2654435761), 1597334677) >>> 0) % 2;
  return [hash === 0 ? 1 : 0, clamped];
}

function mapShutterChannelTs(
  shutter: ShutterState,
  ch: ExpandedChannel,
): number {
  if (ch.role.kind !== "shutter_strobe") return ch.default_value;
  const caps = ch.role.capabilities;
  if (shutter.kind === "open") {
    const openCap = caps.find((c) => c.effect === "Open");
    return openCap
      ? Math.floor((openCap.dmx_range[0] + openCap.dmx_range[1]) / 2)
      : ch.default_value;
  }
  if (shutter.kind === "closed") {
    const closedCap = caps.find((c) => c.effect === "Closed");
    return closedCap
      ? Math.floor((closedCap.dmx_range[0] + closedCap.dmx_range[1]) / 2)
      : 0;
  }
  const isRand = shutter.kind === "random_strobe";
  const cap =
    caps.find(
      (c) =>
        c.effect !== "Open" &&
        c.effect !== "Closed" &&
        c.random_timing === isRand,
    ) ?? caps.find((c) => c.effect !== "Open" && c.effect !== "Closed");
  if (!cap) return ch.default_value;
  const f0 = cap.speed_start_hz ?? 1;
  const f1 = cap.speed_end_hz ?? 20;
  const d0 = cap.dmx_range[0];
  const d1 = cap.dmx_range[1];
  if (Math.abs(f1 - f0) < 1e-6) return Math.round((d0 + d1) / 2);
  const hzClamped = Math.max(Math.min(f0, f1), Math.min(Math.max(f0, f1), shutter.hz));
  const t = clamp01((hzClamped - f0) / (f1 - f0));
  return Math.round(d0 + t * (d1 - d0));
}

export function integrateTempoMapBeats(
  tempoMap: TempoPointDef[],
  defaultBpm: number,
  tStartSec: number,
  tEndSec: number,
): number {
  if (tEndSec <= tStartSec) return 0;
  const fallback = Math.max(20, Math.min(300, defaultBpm || 120));
  if (tempoMap.length === 0) {
    return ((tEndSec - tStartSec) * fallback) / 60;
  }

  const points = [...tempoMap].sort((a, b) => a.at_sec - b.at_sec);
  const bpmAt = (t: number): number => {
    let active = fallback;
    for (const pt of points) {
      if (pt.at_sec <= t) active = Math.max(20, Math.min(300, pt.bpm));
      else break;
    }
    return active;
  };

  let cur = tStartSec;
  let beats = 0;
  for (const pt of points) {
    if (pt.at_sec > cur && pt.at_sec < tEndSec) {
      beats += ((pt.at_sec - cur) * bpmAt(cur)) / 60;
      cur = pt.at_sec;
    }
  }
  if (tEndSec > cur) {
    beats += ((tEndSec - cur) * bpmAt(cur)) / 60;
  }
  return beats;
}

export function computeEffectiveTransitionSec(
  prev: Pick<ClipDef, "start_sec" | "duration_sec" | "audio_file">,
  next: Pick<ClipDef, "start_sec" | "duration_sec" | "audio_file" | "transition_in_sec">,
): number {
  const raw = next.transition_in_sec ?? 0;
  if (
    raw <= 1e-4 ||
    prev.audio_file ||
    next.audio_file ||
    prev.duration_sec <= 1e-4 ||
    next.duration_sec <= 1e-4
  ) {
    return 0;
  }
  const prevEnd = prev.start_sec + prev.duration_sec;
  if (Math.abs(next.start_sec - prevEnd) > 0.005) return 0;
  return Math.min(raw, prev.duration_sec, next.duration_sec);
}

function computeClipAlphaWithOverrides(
  clip: Pick<ClipDef, "start_sec" | "duration_sec" | "fade_in_sec" | "fade_out_sec">,
  tTimelineSec: number,
  skipFadeIn: boolean,
  skipFadeOut: boolean,
  allowExtendedBounds: boolean,
): number {
  if (clip.duration_sec <= 0) return 0;
  const clipEnd = clip.start_sec + clip.duration_sec;
  if (!allowExtendedBounds && (tTimelineSec < clip.start_sec || tTimelineSec >= clipEnd)) return 0;
  const dtIn = Math.max(0, tTimelineSec - clip.start_sec);
  const dtRem = Math.max(0, clipEnd - tTimelineSec);
  const smoothstep = (u: number) => {
    const t = clamp01(u);
    return t * t * (3 - 2 * t);
  };
  const inAlpha =
    skipFadeIn || clip.fade_in_sec <= 1e-6 ? 1 : smoothstep(dtIn / clip.fade_in_sec);
  const outAlpha =
    skipFadeOut || clip.fade_out_sec <= 1e-6 ? 1 : smoothstep(dtRem / clip.fade_out_sec);
  return Math.min(inAlpha, outAlpha);
}

export function computeClipAlphaAt(
  clip: Pick<ClipDef, "start_sec" | "duration_sec" | "fade_in_sec" | "fade_out_sec">,
  tTimelineSec: number,
): number {
  return computeClipAlphaWithOverrides(clip, tTimelineSec, false, false, false);
}

export function computeBeatGridMarkers(args: {
  durationSec: number;
  gridOffsetSec: number;
  tempoMap: TempoPointDef[];
  defaultBpm: number;
}): number[] {
  const { durationSec, gridOffsetSec, tempoMap, defaultBpm } = args;
  const markers: number[] = [];
  const points = [...tempoMap].sort((a, b) => a.at_sec - b.at_sec);
  let t = Math.max(0, gridOffsetSec);
  let safety = 0;
  while (t <= durationSec + 1e-6 && safety < 4096) {
    markers.push(Number(t.toFixed(4)));
    let activeBpm = Math.max(20, Math.min(300, defaultBpm || 120));
    for (const pt of points) {
      if (pt.at_sec <= t + 1e-6) activeBpm = Math.max(20, Math.min(300, pt.bpm));
      else break;
    }
    t += 60 / activeBpm;
    safety += 1;
  }
  return markers;
}

export function snapTimeSecToMarkers(
  timeSec: number,
  markersSec: number[],
  maxDistanceSec = 0.15,
): number {
  let best = timeSec;
  let bestDist = maxDistanceSec;
  for (const m of markersSec) {
    const dist = Math.abs(timeSec - m);
    if (dist <= bestDist) {
      bestDist = dist;
      best = m;
    }
  }
  return Number(best.toFixed(4));
}

export function analyzeSyntheticTimelineAudio(args: {
  bpm: number;
  durationSec: number;
  gridOffsetSec: number;
  sensitivity?: number;
}): AudioAnalysisResult {
  const bpm = Math.max(60, Math.min(180, args.bpm || 120));
  const durationSec = Math.max(2, args.durationSec || 16);
  const offset = Math.max(0, args.gridOffsetSec || 0);
  const sens = clamp01(args.sensitivity ?? 0.65);
  const beatSec = 60 / bpm;

  const transients: TransientMarker[] = [];
  let idx = 0;
  for (let t = offset; t < durationSec - 0.05; t += beatSec) {
    const band: TransientBand = idx % 2 === 0 ? "kick" : "snare";
    const strength = band === "kick" ? 0.92 : Math.max(0.4, 0.7 + (sens - 0.5) * 0.2);
    if (strength >= 0.95 - sens * 0.6) {
      transients.push({
        time_sec: Number(t.toFixed(4)),
        band,
        strength,
      });
    }
    idx += 1;
  }

  const peakCount = Math.max(20, Math.min(800, Math.round(durationSec * 20)));
  const waveform_peaks: WaveformPeak[] = [];
  const waveform_band_peaks: WaveformBandPeak[] = [];
  for (let i = 0; i < peakCount; i++) {
    const t = (i / peakCount) * durationSec;
    const nearest = transients.reduce<{ dist: number; band: TransientBand | null }>(
      (best, m) => {
        const d = Math.abs(t - m.time_sec);
        return d < best.dist ? { dist: d, band: m.band } : best;
      },
      { dist: 1, band: null },
    );
    const amp = nearest.dist < 0.08 ? 0.9 : 0.12 + 0.08 * Math.sin(i * 0.7);
    waveform_peaks.push({ min: -amp, max: amp });
    const isKick = nearest.dist < 0.08 && nearest.band === "kick";
    const isSnare = nearest.dist < 0.08 && nearest.band === "snare";
    waveform_band_peaks.push({
      low: Number((isKick ? 0.92 : 0.25 + 0.12 * Math.abs(Math.sin(i * 0.3))).toFixed(3)),
      mid: Number((isSnare ? 0.72 : 0.35 + 0.2 * Math.abs(Math.cos(i * 0.5))).toFixed(3)),
      high: Number((isSnare ? 0.88 : 0.14 + 0.1 * Math.abs(Math.sin(i * 1.1))).toFixed(3)),
    });
  }

  return {
    sha256: `sim_${bpm.toFixed(1)}_${durationSec.toFixed(1)}`,
    sample_rate: 44100,
    duration_sec: durationSec,
    estimated_bpm: bpm,
    grid_offset_sec: transients.find((m) => m.band === "kick")?.time_sec ?? offset,
    transients,
    waveform_peaks,
    waveform_band_peaks,
  };
}

export function evaluateSimulationLayersToDmx(args: {
  show: ShowStateDto;
  fixtureDetailsCache: Record<string, FixtureDetail>;
  liveLayers: SmartControlLayer[];
  activeScenes?: ActiveSceneInstance[];
  beatClock?: BeatClockAnchor;
  timelineState?: {
    activeTimelineId: string | null;
    playing: boolean;
    playheadSec: number;
    startAnchorTSec: number;
    latencyOffsetMs: number;
  };
  universes: UniverseConfig[];
  grandMaster: number;
  blackout: boolean;
  quickColorOverrideHex?: string | null;
  tSec: number;
  livePositionOverrides?: Record<string, LivePositionOverride>;
  liveBeamOverrides?: Record<string, LiveBeamOverride>;
}): { dmxByUniverse: Uint8Array[]; softwareStrobeClamped: boolean } {
  const {
    show,
    fixtureDetailsCache,
    liveLayers,
    activeScenes = [],
    beatClock = { bpm: show.bpm || 120, t_anchor_sec: 0, beat_anchor: 0 },
    timelineState,
    universes,
    grandMaster,
    blackout,
    quickColorOverrideHex = null,
    tSec,
    livePositionOverrides = {},
    liveBeamOverrides = {},
  } = args;

  const dmxByUniverse = universes.map(() => new Uint8Array(512));
  const uniMap = new Map<number, Uint8Array>();
  universes.forEach((u, idx) => {
    uniMap.set(u.id, dmxByUniverse[idx]);
  });

  if (show.patch.length === 0) {
    return { dmxByUniverse, softwareStrobeClamped: false };
  }

  let totalCells = 0;
  const fixtureCellStarts: number[] = [];
  const fixtureCellCounts: number[] = [];
  const cellToFixture: number[] = [];
  const cellCanvasXy: Array<[number, number]> = [];

  show.patch.forEach((inst, fxIdx) => {
    const detail = fixtureDetailsCache[inst.profile];
    const mode = detail?.expanded_modes.find((m) => m.name === inst.mode);
    const cells = mode?.cells ?? [
      { cell_index: 0, pixel_key: "1", grid_xyz: [0, 0, 0], local_uv: [0, 0] as [number, number] },
    ];
    const count = cells.length;
    fixtureCellStarts.push(totalCells);
    fixtureCellCounts.push(count);
    for (let i = 0; i < count; i++) {
      cellToFixture.push(fxIdx);
      cellCanvasXy.push(transformCellUv(inst.grid_pos, cells[i].local_uv));
    }
    totalCells += count;

    // Seed defaults before evaluating active layers
    for (const ch of mode?.channels ?? []) {
      const linear = inst.address + ch.dmx_offset;
      const uId = linear <= 512 ? inst.universe : inst.universe + 1;
      const addr = linear <= 512 ? linear : linear - 512;
      const buf = uniMap.get(uId);
      if (buf && addr >= 1 && addr <= 512 && ch.default_value > 0 && !blackout) {
        buf[addr - 1] = Math.round(ch.default_value * clamp01(grandMaster));
      }
    }
  });

  const activeLayers = liveLayers
    .filter((l) => l.enabled && l.alpha > 0)
    .sort(
      (a, b) =>
        a.priority - b.priority || a.trigger_order - b.trigger_order,
    );

  const runningScenes = activeScenes
    .map((inst) => ({
      inst,
      def: show.scenes.find((s) => s.id === inst.scene_id),
      alpha: computeSceneAlphaAt(inst, tSec),
    }))
    .filter(
      (item): item is { inst: ActiveSceneInstance; def: SceneDef; alpha: number } =>
        Boolean(item.def) && item.alpha > 0,
    )
    .sort(
      (a, b) =>
        a.def.priority - b.def.priority ||
        a.inst.trigger_order - b.inst.trigger_order,
    );

  const activeTimeline =
    timelineState?.activeTimelineId
      ? show.timelines.find((t) => t.id === timelineState.activeTimelineId) ?? null
      : null;

  const effectiveTimelineSec = activeTimeline
    ? Math.max(
        0,
        (timelineState!.playing
          ? timelineState!.playheadSec +
            Math.max(0, tSec - timelineState!.startAnchorTSec)
          : timelineState!.playheadSec) +
          timelineState!.latencyOffsetMs / 1000,
      )
    : null;

  const hasLivePositionOrBeam =
    Object.keys(livePositionOverrides).length > 0 ||
    Object.keys(liveBeamOverrides).length > 0;
  const hasAnyPanTiltFixture = show.patch.some((inst) => {
    const mode = fixtureDetailsCache[inst.profile]?.expanded_modes.find(
      (m) => m.name === inst.mode,
    );
    return Boolean(
      mode?.channels.some(
        (c) => c.role.kind === "pan" || c.role.kind === "tilt",
      ),
    );
  });

  if (
    activeLayers.length === 0 &&
    runningScenes.length === 0 &&
    activeTimeline === null &&
    !hasLivePositionOrBeam &&
    !hasAnyPanTiltFixture
  ) {
    return { dmxByUniverse, softwareStrobeClamped: false };
  }

  const fxStates = show.patch.map(() => ({
    masterDimmer: 0,
    masterTouched: false,
    anyCellTouched: false,
    anyCellDimmerTouched: false,
    shutter: { kind: "open" } as ShutterState,
    pan: 0.5,
    panTouched: false,
    tilt: 0.5,
    tiltTouched: false,
    zoom: 0.5,
    zoomTouched: false,
    focus: 0.5,
    focusTouched: false,
    iris: 1.0,
    irisTouched: false,
    goboSlot: 0,
    goboSlotTouched: false,
    goboRotation: 0,
    goboRotationTouched: false,
    prism: 0,
    prismTouched: false,
    prismRotation: 0,
    prismRotationTouched: false,
    frost: 0,
    frostTouched: false,
    customChannels: {} as Record<string, number>,
  }));
  const cellStates = Array.from({ length: totalCells }, () => ({
    dimmer: 0,
    color: [0, 0, 0] as [number, number, number],
    dimmerTouched: false,
    colorTouched: false,
  }));

  const sampleColorPal = (
    palId: string | null,
    w: number,
    inlineColors?: string[],
    gradient = 1,
    grayscale = false,
    cyclic = false,
  ): [number, number, number] => {
    if (inlineColors && inlineColors.length > 0) {
      return sampleOklabStopsLinear(inlineColors, w, gradient, grayscale, cyclic);
    }
    const pal = palId
      ? show.color_palettes.find((p) => p.id === palId)
      : undefined;
    if (pal) {
      return sampleOklabStopsLinear(
        getPaletteColors(pal),
        w,
        gradient,
        grayscale,
        cyclic,
      );
    }
    const clamped = cyclic ? remEuclid(w, 1) : clamp01(w);
    return [clamped, clamped, clamped];
  };

  const resolveBasePhase = (
    bBlock: number,
    tLocal: number,
    cycleCycles: number,
    legacyBeats: number | null,
    speedHz: number | null,
    rateCycles?: number | null,
  ): number => {
    if (speedHz && speedHz > 0) return tLocal * speedHz;
    if (legacyBeats && legacyBeats > 0) return bBlock / legacyBeats;
    if (rateCycles !== undefined && rateCycles !== null) {
      if (rateCycles <= 0) return 0;
      return cycleCycles * rateCycles;
    }
    return cycleCycles;
  };

  const applyScalarTraitToCell = (
    trait: string,
    op: MergeOp,
    cellIdx: number,
    scalar: number,
    alpha: number,
  ) => {
    const fxIdx = cellToFixture[cellIdx];
    const t = trait.toLowerCase();
    if (t === "red") {
      cellStates[cellIdx].color[0] = applyScalarMerge(
        op,
        cellStates[cellIdx].color[0],
        scalar,
        alpha,
      );
      cellStates[cellIdx].colorTouched = true;
      fxStates[fxIdx].anyCellTouched = true;
    } else if (t === "green") {
      cellStates[cellIdx].color[1] = applyScalarMerge(
        op,
        cellStates[cellIdx].color[1],
        scalar,
        alpha,
      );
      cellStates[cellIdx].colorTouched = true;
      fxStates[fxIdx].anyCellTouched = true;
    } else if (t === "blue") {
      cellStates[cellIdx].color[2] = applyScalarMerge(
        op,
        cellStates[cellIdx].color[2],
        scalar,
        alpha,
      );
      cellStates[cellIdx].colorTouched = true;
      fxStates[fxIdx].anyCellTouched = true;
    } else if (t === "white") {
      cellStates[cellIdx].color = [
        applyScalarMerge(op, cellStates[cellIdx].color[0], scalar, alpha),
        applyScalarMerge(op, cellStates[cellIdx].color[1], scalar, alpha),
        applyScalarMerge(op, cellStates[cellIdx].color[2], scalar, alpha),
      ];
      cellStates[cellIdx].colorTouched = true;
      fxStates[fxIdx].anyCellTouched = true;
    } else if (t === "strobe") {
      if (alpha > 0.1) {
        fxStates[fxIdx].shutter =
          scalar > 0.05
            ? { kind: "strobe_hz", hz: 1 + clamp01(scalar) * 19 }
            : { kind: "open" };
      }
    } else if (t === "pan" || t === "tilt" || t.startsWith("channel:")) {
      const key = t.startsWith("channel:") ? t.slice("channel:".length) : t;
      const cur = fxStates[fxIdx].customChannels[key] ?? 0;
      fxStates[fxIdx].customChannels[key] = applyScalarMerge(
        op,
        cur,
        scalar,
        alpha,
      );
    } else {
      cellStates[cellIdx].dimmer = applyScalarMerge(
        op,
        cellStates[cellIdx].dimmer,
        scalar,
        alpha,
      );
      cellStates[cellIdx].dimmerTouched = true;
      fxStates[fxIdx].anyCellTouched = true;
      fxStates[fxIdx].anyCellDimmerTouched = true;
    }
  };

  const foldFxBlock = (
    block: FxBlockDef,
    targetGroup: string,
    alpha: number,
    tLocal: number,
    bLocal: number,
    sceneDuration?: { value: number; unit: DurationUnit },
    depth = 0,
    paletteOverrideId?: string | null,
  ) => {
    const validPalOverride =
      paletteOverrideId &&
      show.color_palettes.some((p) => p.id === paletteOverrideId)
        ? paletteOverrideId
        : null;
    const effPalRef = (ref: string | null | undefined): string | null =>
      ref && ref.trim().length > 0 && validPalOverride
        ? validPalOverride
        : ref ?? null;
    const durBeats = Math.max(
      0.05,
      sceneDuration?.unit === "beats"
        ? sceneDuration.value
        : block.duration_beats,
    );
    const bBlock = block.loop_block
      ? remEuclid(bLocal, durBeats)
      : Math.min(durBeats, bLocal);
    let cycleCycles = 0;
    if (sceneDuration?.unit === "seconds") {
      const durSec = Math.max(0.05, sceneDuration.value);
      cycleCycles = block.loop_block
        ? tLocal / durSec
        : Math.min(1, tLocal / durSec);
    } else if (block.duration_sec && block.duration_sec > 0) {
      const durSec = Math.max(0.05, block.duration_sec);
      cycleCycles = block.loop_block
        ? tLocal / durSec
        : Math.min(1, tLocal / durSec);
    } else {
      cycleCycles = block.loop_block
        ? bLocal / durBeats
        : Math.min(1, bLocal / durBeats);
    }

    for (const elem of block.elements) {
      if (elem.kind === "scene_sequence") {
        if (depth >= 4 || elem.steps.length === 0 || alpha <= 0) continue;
        const secPerBeat =
          tLocal > 1e-6 && bLocal > 1e-6
            ? Math.max(0.05, Math.min(10, tLocal / bLocal))
            : 60 / Math.max(1, show.bpm || 120);
        const effBpm = 60 / secPerBeat;
        const info = getActiveSequenceStepAt(
          elem.steps,
          elem.playback_mode,
          tLocal,
          effBpm,
          block.id,
        );
        if (!info) continue;
        const honorStepTargets =
          !targetGroup.trim() || targetGroup.trim().toLowerCase() === "all";

        const evalSceneRef = (
          stepScene: SceneDef,
          weightAlpha: number,
          localTSec: number,
        ) => {
          if (weightAlpha <= 1e-6 || stepScene.timeline_ref) return;
          const stepBLocal = localTSec / secPerBeat;
          const stepDur =
            stepScene.duration_value !== undefined
              ? {
                  value: stepScene.duration_value,
                  unit: stepScene.duration_unit ?? ("beats" as DurationUnit),
                }
              : undefined;
          for (const blockId of stepScene.block_refs) {
            if (block.id && blockId === block.id) continue;
            const stepBlock = show.fx_library.find((b) => b.id === blockId);
            if (!stepBlock) continue;
            const resolvedTarget = honorStepTargets
              ? stepScene.target_group?.trim() ||
                stepBlock.target_group?.trim() ||
                targetGroup
              : targetGroup;
            foldFxBlock(
              stepBlock,
              resolvedTarget,
              weightAlpha,
              localTSec,
              stepBLocal,
              stepDur,
              depth + 1,
            );
          }
        };

        const seqTotalDur = computeSceneSequenceDurationSec(elem.steps, effBpm);
        if (
          elem.random_next_scene &&
          elem.playback_mode === "one_shot" &&
          seqTotalDur > 1e-6 &&
          tLocal >= seqTotalDur
        ) {
          const parentScene = show.scenes.find((s) =>
            s.block_refs.includes(block.id),
          );
          let candidates = show.scenes.filter(
            (s) =>
              !s.timeline_ref &&
              !s.block_refs.includes(block.id) &&
              (!parentScene || s.bank === parentScene.bank),
          );
          if (candidates.length === 0) {
            candidates = show.scenes.filter(
              (s) => !s.timeline_ref && !s.block_refs.includes(block.id),
            );
          }
          if (candidates.length > 0) {
            const overT = Math.max(0, tLocal - seqTotalDur);
            const postCycle = Math.floor(overT / seqTotalDur);
            const pickIdx =
              seqSeededHash(block.id, postCycle + 101) % candidates.length;
            evalSceneRef(
              candidates[pickIdx],
              alpha,
              remEuclid(overT, seqTotalDur),
            );
            continue;
          }
        }

        const evalStep = (
          stepIdx: number,
          weightAlpha: number,
          localTSec: number,
        ) => {
          if (weightAlpha <= 1e-6) return;
          const stepScene = show.scenes.find(
            (s) => s.id === elem.steps[stepIdx].scene_id,
          );
          if (!stepScene) return;
          evalSceneRef(stepScene, weightAlpha, localTSec);
        };

        if (
          info.fadeAlpha < 1 &&
          info.prevIndex !== null &&
          info.prevIndex !== info.activeIndex
        ) {
          const prevStep = elem.steps[info.prevIndex];
          const prevDurSec =
            prevStep.duration_unit === "seconds"
              ? Math.max(0.05, prevStep.duration_value)
              : Math.max(0.05, prevStep.duration_value) * secPerBeat;
          evalStep(
            info.prevIndex,
            alpha * (1 - info.fadeAlpha),
            prevDurSec + info.stepLocalSec,
          );
          evalStep(info.activeIndex, alpha * info.fadeAlpha, info.stepLocalSec);
        } else {
          evalStep(info.activeIndex, alpha, info.stepLocalSec);
        }
        continue;
      }

      const orderOverride = "order" in elem ? elem.order : null;
      const elemTargetGroup =
        elem.kind === "static_trait" && elem.target_group?.trim()
          ? elem.target_group.trim()
          : targetGroup;
      const { cells, fixtures } = resolveTarget(
        elemTargetGroup,
        orderOverride,
        show,
        fixtureCellStarts,
        fixtureCellCounts,
        cellToFixture,
        totalCells,
      );

      if (elem.kind === "static_trait") {
        if (elem.trait === "master_dimmer") {
          const val = elem.value_start ?? 1;
          for (const fxIdx of fixtures) {
            fxStates[fxIdx].masterDimmer = applyScalarMerge(
              elem.op,
              fxStates[fxIdx].masterDimmer,
              val,
              alpha,
            );
            fxStates[fxIdx].masterTouched = true;
          }
        } else if (elem.trait === "shutter") {
          if (alpha > 0.01) {
            const hz = Math.max(0.5, Math.min(25, elem.value_start ?? 8));
            const mode = elem.shutter_mode ?? "open";
            const shutterState: ShutterState =
              mode === "closed"
                ? { kind: "closed" }
                : mode === "strobe_hz"
                  ? { kind: "strobe_hz", hz }
                  : mode === "random_strobe"
                    ? { kind: "random_strobe", hz }
                    : { kind: "open" };
            for (const fxIdx of fixtures) {
              fxStates[fxIdx].shutter = shutterState;
            }
          }
        } else if (elem.trait === "color") {
          const v0 = elem.value_start ?? 0;
          const v1 = elem.value_end ?? 1;
          for (const [cellIdx, u] of cells) {
            const w = v0 + u * (v1 - v0);
            const rgb = elem.palette_ref
              ? sampleColorPal(effPalRef(elem.palette_ref), w)
              : elem.hex_start
                ? sampleOklabGradientLinear(
                    elem.hex_start,
                    elem.hex_end ?? elem.hex_start,
                    clamp01(w),
                  )
                : sampleColorPal(null, w);
            cellStates[cellIdx].color = [
              applyScalarMerge(elem.op, cellStates[cellIdx].color[0], rgb[0], alpha),
              applyScalarMerge(elem.op, cellStates[cellIdx].color[1], rgb[1], alpha),
              applyScalarMerge(elem.op, cellStates[cellIdx].color[2], rgb[2], alpha),
            ];
            cellStates[cellIdx].colorTouched = true;
            fxStates[cellToFixture[cellIdx]].anyCellTouched = true;
          }
        } else {
          const pal = elem.palette_ref
            ? show.dimmer_palettes.find((p) => p.id === elem.palette_ref)
            : undefined;
          const v0 = elem.value_start ?? 1;
          const v1 = elem.value_end ?? v0;
          for (const [cellIdx, u] of cells) {
            const val = pal
              ? clamp01(pal.value_start + u * (pal.value_end - pal.value_start))
              : v0 + u * (v1 - v0);
            cellStates[cellIdx].dimmer = applyScalarMerge(
              elem.op,
              cellStates[cellIdx].dimmer,
              val,
              alpha,
            );
            cellStates[cellIdx].dimmerTouched = true;
            fxStates[cellToFixture[cellIdx]].anyCellTouched = true;
            fxStates[cellToFixture[cellIdx]].anyCellDimmerTouched = true;
          }
        }
      } else if (elem.kind === "curve_1d") {
        const basePhase = resolveBasePhase(
          bBlock,
          tLocal,
          cycleCycles,
          elem.rate_beats,
          elem.speed_hz,
          elem.rate_cycles,
        );
        const phaseDeg = elem.phase_deg ?? 0;
        const gradient = elem.gradient ?? 1;
        const grayscale = elem.grayscale ?? false;
        const colorWidth = Math.max(0.1, Math.min(4, elem.color_width ?? 1));
        const angleDeg = elem.angle_deg ?? 0;
        if (elem.trait === "master_dimmer") {
          const val = evaluateCurve1DPhase({
            waveform: elem.waveform,
            basePhaseCycles: basePhase,
            u: 0,
            phaseDeg,
            phaseSpreadDeg: elem.phase_spread_deg,
            duty: elem.duty,
            amplitude: elem.amplitude,
            offset: elem.offset,
            isBipolarAddDimmer: elem.op === "add",
          });
          for (const fxIdx of fixtures) {
            fxStates[fxIdx].masterDimmer = applyScalarMerge(
              elem.op,
              fxStates[fxIdx].masterDimmer,
              val,
              alpha,
            );
            fxStates[fxIdx].masterTouched = true;
          }
        } else if (elem.trait === "color") {
          const isColorFx = elem.fx_kind_tag === "color_fx";
          const dirSign = remEuclid(angleDeg, 360) >= 180 ? -1 : 1;
          for (const [cellIdx, u] of cells) {
            let rgb: [number, number, number];
            if (isColorFx) {
              const phi = remEuclid(
                basePhase * dirSign +
                  phaseDeg / 360 +
                  ((u * elem.phase_spread_deg) / 360) / colorWidth,
                1,
              );
              rgb = sampleColorPal(
                effPalRef(elem.palette_ref),
                phi,
                elem.inline_colors,
                gradient,
                grayscale,
                true,
              );
            } else {
              const scalar = evaluateCurve1DPhase({
                waveform: elem.waveform,
                basePhaseCycles: basePhase,
                u,
                phaseDeg,
                phaseSpreadDeg: elem.phase_spread_deg,
                duty: elem.duty,
                amplitude: elem.amplitude,
                offset: elem.offset,
                isBipolarAddDimmer: false,
              });
              rgb = sampleColorPal(
                effPalRef(elem.palette_ref),
                scalar,
                elem.inline_colors,
                gradient,
                grayscale,
                false,
              );
            }
            cellStates[cellIdx].color = [
              applyScalarMerge(elem.op, cellStates[cellIdx].color[0], rgb[0], alpha),
              applyScalarMerge(elem.op, cellStates[cellIdx].color[1], rgb[1], alpha),
              applyScalarMerge(elem.op, cellStates[cellIdx].color[2], rgb[2], alpha),
            ];
            cellStates[cellIdx].colorTouched = true;
            fxStates[cellToFixture[cellIdx]].anyCellTouched = true;
          }
        } else {
          const isValueFx =
            elem.fx_kind_tag === "value_fx" &&
            Boolean(elem.value_stops && elem.value_stops.length > 0);
          for (const [cellIdx, u] of cells) {
            const scalar = isValueFx
              ? elem.offset +
                elem.amplitude *
                  sampleValueStops(
                    elem.value_stops!,
                    remEuclid(
                      basePhase + phaseDeg / 360 + (u * elem.phase_spread_deg) / 360,
                      1,
                    ),
                    gradient,
                    true,
                  )
              : evaluateCurve1DPhase({
                  waveform: elem.waveform,
                  basePhaseCycles: basePhase,
                  u,
                  phaseDeg,
                  phaseSpreadDeg: elem.phase_spread_deg,
                  duty: elem.duty,
                  amplitude: elem.amplitude,
                  offset: elem.offset,
                  isBipolarAddDimmer: elem.op === "add",
                });
            applyScalarTraitToCell(elem.trait, elem.op, cellIdx, scalar, alpha);
          }
        }
      } else if (elem.kind === "step_chase") {
        const isColor = elem.trait === "color";
        const isRandomOrder = elem.order === "random";
        const basePhase = resolveBasePhase(
          bBlock,
          tLocal,
          cycleCycles,
          elem.step_beats,
          elem.speed_hz,
          elem.rate_cycles,
        );
        if (elem.trait === "master_dimmer") {
          const totalFx = Math.max(1, fixtures.length);
          fixtures.forEach((fxIdx, pos) => {
            const val = isRandomOrder
              ? evaluateStepChaseRandomPhase({
                  basePhaseCycles: basePhase,
                  cellPos: pos,
                  cellCount: totalFx,
                  activeRatio: elem.active_ratio,
                  pixelsOn: elem.pixels_on,
                  fade: elem.fade,
                  leadFade: elem.lead_fade,
                  tailFade: elem.tail_fade,
                  amplitude: elem.amplitude,
                }).value
              : evaluateStepChasePhase({
                  basePhaseCycles: basePhase,
                  u: totalFx > 1 ? pos / (totalFx - 1) : 0,
                  cellCount: totalFx,
                  activeRatio: elem.active_ratio,
                  pixelsOn: elem.pixels_on,
                  oneWay: elem.one_way ?? true,
                  fade: elem.fade,
                  leadFade: elem.lead_fade,
                  tailFade: elem.tail_fade,
                  amplitude: elem.amplitude,
                });
            fxStates[fxIdx].masterDimmer = applyScalarMerge(
              elem.op,
              fxStates[fxIdx].masterDimmer,
              val,
              alpha,
            );
            fxStates[fxIdx].masterTouched = true;
          });
        } else {
          const chaseList = (elem.chase_colors ?? [])
            .filter((h) => typeof h === "string" && h.trim().length > 0)
            .map((h) => srgbHexToLinearRgb(h));
          const useMultiColor = isColor && chaseList.length > 0;
          const useTraitColorMode =
            isColor &&
            (useMultiColor ||
              Boolean(elem.chase_color_hex) ||
              Boolean(elem.bg_color_hex));
          const chaseRgb = elem.chase_color_hex
            ? srgbHexToLinearRgb(elem.chase_color_hex)
            : ([1, 1, 1] as [number, number, number]);
          const bgRgb = elem.bg_color_hex
            ? srgbHexToLinearRgb(elem.bg_color_hex)
            : ([0, 0, 0] as [number, number, number]);
          const stepIdxLinear = Math.floor(basePhase * Math.max(1, cells.length));
          const cmode = elem.color_mode ?? "cycle";
          cells.forEach(([cellIdx, u], pos) => {
            let val: number;
            let stepIdx: number;
            if (isRandomOrder) {
              const res = evaluateStepChaseRandomPhase({
                basePhaseCycles: basePhase,
                cellPos: pos,
                cellCount: Math.max(1, cells.length),
                activeRatio: elem.active_ratio,
                pixelsOn: elem.pixels_on,
                fade: elem.fade,
                leadFade: elem.lead_fade,
                tailFade: elem.tail_fade,
                amplitude: elem.amplitude,
              });
              val = res.value;
              stepIdx = res.stepIdx;
            } else {
              val = evaluateStepChasePhase({
                basePhaseCycles: basePhase,
                u,
                cellCount: cells.length,
                activeRatio: elem.active_ratio,
                pixelsOn: elem.pixels_on,
                oneWay: elem.one_way ?? true,
                fade: elem.fade,
                leadFade: elem.lead_fade,
                tailFade: elem.tail_fade,
                amplitude: elem.amplitude,
              });
              stepIdx = stepIdxLinear;
            }
            if (isColor) {
              const rgb: [number, number, number] = useTraitColorMode
                ? (() => {
                    let fg: [number, number, number];
                    if (paletteOverrideId) {
                      fg = sampleColorPal(effPalRef(elem.palette_ref), u);
                    } else if (useMultiColor) {
                      const len = chaseList.length;
                      let cIdx = remEuclid(stepIdx, len);
                      if (cmode === "random_step") {
                        cIdx = hashU32(((stepIdx >>> 0) + 0x1337) >>> 0) % len;
                      } else if (cmode === "random_fixture") {
                        cIdx =
                          hashU32(
                            (Math.imul(stepIdx >>> 0, 0x9e3779b1) ^
                              ((pos + 0x42) >>> 0)) >>>
                              0,
                          ) % len;
                      }
                      fg = chaseList[cIdx];
                    } else {
                      fg = chaseRgb;
                    }
                    const t = clamp01(val);
                    return [
                      bgRgb[0] + (fg[0] - bgRgb[0]) * t,
                      bgRgb[1] + (fg[1] - bgRgb[1]) * t,
                      bgRgb[2] + (fg[2] - bgRgb[2]) * t,
                    ];
                  })()
                : sampleColorPal(effPalRef(elem.palette_ref), val);
              cellStates[cellIdx].color = [
                applyScalarMerge(elem.op, cellStates[cellIdx].color[0], rgb[0], alpha),
                applyScalarMerge(elem.op, cellStates[cellIdx].color[1], rgb[1], alpha),
                applyScalarMerge(elem.op, cellStates[cellIdx].color[2], rgb[2], alpha),
              ];
              if (useTraitColorMode) {
                const dimLevel = elem.bg_color_hex ? 1 : clamp01(val);
                cellStates[cellIdx].dimmer = applyScalarMerge(
                  "htp",
                  cellStates[cellIdx].dimmer,
                  dimLevel,
                  alpha,
                );
                cellStates[cellIdx].dimmerTouched = true;
              }
              cellStates[cellIdx].colorTouched = true;
              fxStates[cellToFixture[cellIdx]].anyCellTouched = true;
            } else {
              applyScalarTraitToCell(elem.trait, elem.op, cellIdx, val, alpha);
            }
          });
        }
      } else if (elem.kind === "spatial_shader_2d") {
        const isColor = elem.trait === "color";
        const basePhase =
          resolveBasePhase(
            bBlock,
            tLocal,
            cycleCycles,
            elem.rate_beats,
            elem.speed_hz,
            elem.rate_cycles,
          ) + (elem.phase_offset ?? 0);
        const gradient = elem.gradient ?? 1;
        const grayscale = elem.grayscale ?? false;
        const colorWidth = elem.color_width ?? 1;
        const [boxHalfX, boxHalfY] = resolveGizmoHalfExtents(
          elem.spatial_freq,
          elem.box_half_x,
          elem.box_half_y,
        );

        for (const [cellIdx] of cells) {
          const xy = cellCanvasXy[cellIdx] ?? [0.5, 0.5];
          if (
            Math.abs(xy[0] - elem.center_x) > boxHalfX + 1e-6 ||
            Math.abs(xy[1] - elem.center_y) > boxHalfY + 1e-6
          ) {
            continue;
          }
          const s = evaluateSpatialShader2DPhase({
            shader: elem.shader,
            normXy: [xy[0], xy[1]],
            basePhaseCycles: basePhase,
            spatialFreq: elem.spatial_freq,
            colorWidth,
            directionDeg: elem.direction_deg,
            centerX: elem.center_x,
            centerY: elem.center_y,
            transform: elem.transform,
            boxHalfX,
            boxHalfY,
          });
          if (isColor) {
            const rgb = sampleColorPal(
              effPalRef(elem.palette_ref),
              s,
              elem.inline_colors,
              gradient,
              grayscale,
              true,
            );
            cellStates[cellIdx].color = [
              applyScalarMerge(elem.op, cellStates[cellIdx].color[0], rgb[0], alpha),
              applyScalarMerge(elem.op, cellStates[cellIdx].color[1], rgb[1], alpha),
              applyScalarMerge(elem.op, cellStates[cellIdx].color[2], rgb[2], alpha),
            ];
            cellStates[cellIdx].colorTouched = true;
          } else {
            const val =
              elem.value_stops && elem.value_stops.length > 0
                ? sampleValueStops(elem.value_stops, s, gradient, true)
                : gradient < 0.01
                  ? Math.floor(s * 4) / 4
                  : s;
            if (elem.trait === "master_dimmer") {
              const fxIdx = cellToFixture[cellIdx];
              fxStates[fxIdx].masterDimmer = applyScalarMerge(
                elem.op,
                fxStates[fxIdx].masterDimmer,
                val,
                alpha,
              );
              fxStates[fxIdx].masterTouched = true;
            } else {
              applyScalarTraitToCell(elem.trait, elem.op, cellIdx, val, alpha);
            }
          }
          fxStates[cellToFixture[cellIdx]].anyCellTouched = true;
        }
      } else if (elem.kind === "motion_2d") {
        const basePhase = resolveBasePhase(
          bBlock,
          tLocal,
          cycleCycles,
          elem.rate_beats,
          elem.speed_hz,
          elem.rate_cycles,
        );
        const posPal = elem.palette_ref
          ? (show.position_palettes ?? []).find((p) => p.id === elem.palette_ref)
          : undefined;
        const cPan = posPal ? posPal.pan : elem.center_pan;
        const cTilt = posPal ? posPal.tilt : elem.center_tilt;
        const totalFx = fixtures.length;
        fixtures.forEach((fxIdx, idx) => {
          const u = totalFx > 1 ? idx / (totalFx - 1) : 0;
          const [p, t] = evaluateMotion2DPhase(
            elem.shape,
            basePhase,
            u,
            elem.phase_deg ?? 0,
            elem.phase_spread_deg,
            cPan,
            cTilt,
            elem.pan_amplitude,
            elem.tilt_amplitude,
            elem.lissajous_ratio_x ?? 1,
            elem.lissajous_ratio_y ?? 2,
            elem.lissajous_phase_deg ?? 90,
          );
          fxStates[fxIdx].pan = applyScalarMerge(elem.op, fxStates[fxIdx].pan, p, alpha);
          fxStates[fxIdx].panTouched = true;
          fxStates[fxIdx].tilt = applyScalarMerge(elem.op, fxStates[fxIdx].tilt, t, alpha);
          fxStates[fxIdx].tiltTouched = true;
        });
      } else if (elem.kind === "strobe") {
        const asyncRandom = (elem.mode ?? "sync") === "async_random";
        const amp = clamp01(elem.amplitude ?? 1);
        const flashRgb = elem.flash_color_hex
          ? srgbHexToLinearRgb(elem.flash_color_hex)
          : null;
        if (elem.hardware_shutter) {
          if (alpha > 0.01) {
            const hz = Math.max(0.5, Math.min(25, elem.rate_hz ?? 8));
            const shutterState: ShutterState = asyncRandom
              ? { kind: "random_strobe", hz }
              : { kind: "strobe_hz", hz };
            for (const fxIdx of fixtures) {
              fxStates[fxIdx].shutter = shutterState;
              fxStates[fxIdx].masterDimmer = applyScalarMerge(
                "htp",
                fxStates[fxIdx].masterDimmer,
                amp,
                alpha,
              );
              fxStates[fxIdx].masterTouched = true;
            }
            if (flashRgb) {
              for (const [cellIdx] of cells) {
                cellStates[cellIdx].color = [
                  applyScalarMerge(elem.op, cellStates[cellIdx].color[0], flashRgb[0], alpha),
                  applyScalarMerge(elem.op, cellStates[cellIdx].color[1], flashRgb[1], alpha),
                  applyScalarMerge(elem.op, cellStates[cellIdx].color[2], flashRgb[2], alpha),
                ];
                cellStates[cellIdx].colorTouched = true;
                fxStates[cellToFixture[cellIdx]].anyCellTouched = true;
              }
            }
          }
        } else {
          const fxPosMap = new Map<number, number>();
          fixtures.forEach((fxIdx, pos) => {
            fxPosMap.set(fxIdx, pos);
            const isOn = evaluateStrobeSoftwareOn({
              tLocal,
              bBlock,
              rateHz: elem.rate_hz,
              rateBeats: elem.rate_beats,
              duty: elem.duty ?? 0.25,
              asyncRandom,
              fxPos: pos,
            });
            fxStates[fxIdx].masterDimmer = applyScalarMerge(
              elem.op,
              fxStates[fxIdx].masterDimmer,
              isOn ? amp : 0,
              alpha,
            );
            fxStates[fxIdx].masterTouched = true;
          });
          for (const [cellIdx] of cells) {
            const fxIdx = cellToFixture[cellIdx];
            const pos = fxPosMap.get(fxIdx) ?? 0;
            const isOn = evaluateStrobeSoftwareOn({
              tLocal,
              bBlock,
              rateHz: elem.rate_hz,
              rateBeats: elem.rate_beats,
              duty: elem.duty ?? 0.25,
              asyncRandom,
              fxPos: pos,
            });
            cellStates[cellIdx].dimmer = applyScalarMerge(
              elem.op,
              cellStates[cellIdx].dimmer,
              isOn ? amp : 0,
              alpha,
            );
            cellStates[cellIdx].dimmerTouched = true;
            if (isOn && flashRgb) {
              cellStates[cellIdx].color = [
                applyScalarMerge(elem.op, cellStates[cellIdx].color[0], flashRgb[0], alpha),
                applyScalarMerge(elem.op, cellStates[cellIdx].color[1], flashRgb[1], alpha),
                applyScalarMerge(elem.op, cellStates[cellIdx].color[2], flashRgb[2], alpha),
              ];
              cellStates[cellIdx].colorTouched = true;
            }
            fxStates[fxIdx].anyCellTouched = true;
          }
        }
      } else if (elem.kind === "audio_meter") {
        const sens = Math.max(0.1, Math.min(4, elem.sensitivity ?? 1));
        const total = Math.max(1, cells.length);
        let rms = 0;
        let bass = 0;
        let mid = 0;
        let high = 0;
        let bands = new Array<number>(24).fill(0);
        if (elem.studio_preview) {
          const beatFrac = remEuclid(bBlock, 1);
          const barBeat = remEuclid(Math.floor(bBlock), 4);
          bass = Math.exp(-beatFrac * 5);
          high = barBeat === 1 || barBeat === 3 ? Math.exp(-beatFrac * 7) * 0.85 : 0.15;
          mid = 0.25 + 0.5 * (0.5 + 0.5 * Math.sin(bBlock * 1.5));
          rms = clamp01(bass * 0.5 + mid * 0.3 + high * 0.2);
          bands = synthesize24BandsFrom3Band(bass, mid, high);
        }
        const src = (elem.source ?? "bass").toLowerCase();
        const isSpectrum = src === "spectrum";
        const vuLevel = clamp01(
          (src === "rms" || src === "full"
            ? rms
            : src === "mid"
              ? mid
              : src === "high"
                ? high
                : bass) * sens,
        );
        const peakU =
          (elem.peak_hold ?? true) && vuLevel > 0.05
            ? Math.min(1, vuLevel + 0.08)
            : null;
        const cellStep = 1 / total;
        const singleRgb = elem.color_hex
          ? srgbHexToLinearRgb(elem.color_hex)
          : ([0, 1, 0.35] as [number, number, number]);
        for (const [cellIdx, u] of cells) {
          let dimVal: number;
          let colorPos: number;
          let isPeak = false;
          if (isSpectrum) {
            dimVal = clamp01(sampleSpectrumBandMaxPool(bands, u, total) * sens);
            colorPos = dimVal;
          } else {
            const bar =
              u <= vuLevel
                ? 1
                : u < vuLevel + cellStep
                  ? clamp01((vuLevel + cellStep - u) / cellStep)
                  : 0;
            isPeak = peakU !== null && Math.abs(u - peakU) <= cellStep * 0.55;
            dimVal = isPeak ? Math.max(bar, 1) : bar;
            colorPos = u;
          }
          let rgb: [number, number, number];
          if (isPeak) {
            rgb = [1, 1, 1];
          } else if (elem.color_mode === "single_color") {
            rgb = singleRgb;
          } else if (elem.color_mode === "palette") {
            rgb = sampleColorPal(effPalRef(elem.palette_ref ?? null), colorPos);
          } else {
            rgb =
              colorPos >= 0.85
                ? [1, 0.02, 0.02]
                : colorPos >= 0.6
                  ? [1, 0.72, 0]
                  : [0, 0.88, 0.14];
          }
          cellStates[cellIdx].dimmer = applyScalarMerge(
            elem.op,
            cellStates[cellIdx].dimmer,
            dimVal,
            alpha,
          );
          cellStates[cellIdx].dimmerTouched = true;
          cellStates[cellIdx].color = [
            applyScalarMerge(elem.op, cellStates[cellIdx].color[0], rgb[0], alpha),
            applyScalarMerge(elem.op, cellStates[cellIdx].color[1], rgb[1], alpha),
            applyScalarMerge(elem.op, cellStates[cellIdx].color[2], rgb[2], alpha),
          ];
          cellStates[cellIdx].colorTouched = true;
          fxStates[cellToFixture[cellIdx]].anyCellTouched = true;
        }
      } else if (elem.kind === "step_phaser" && elem.steps.length > 0) {
        const basePhase = resolveBasePhase(
          bBlock,
          tLocal,
          cycleCycles,
          elem.rate_beats ?? null,
          elem.speed_hz ?? null,
          elem.rate_cycles ?? null,
        );
        const resolveColor = (c?: string | null): [number, number, number] | null => {
          if (!c) return null;
          const t = c.trim();
          if (t.toLowerCase() === "var:main") return srgbHexToLinearRgb("#FF5500");
          if (t.toLowerCase() === "var:accent") return srgbHexToLinearRgb("#00AAFF");
          return srgbHexToLinearRgb(t);
        };
        const totalFx = fixtures.length;
        fixtures.forEach((fxIdx, pos) => {
          const u = totalFx > 1 ? pos / (totalFx - 1) : 0;
          const res = evaluateStepPhaserPosition({
            basePhaseCycles: basePhase,
            u,
            phaseDeg: elem.phase_deg ?? 0,
            phaseSpreadDeg: elem.phase_spread_deg ?? 0,
            steps: elem.steps,
          });
          if (!res) return;
          const a = elem.steps[res.idx];
          const b = elem.steps[res.nextIdx];
          if (a.pan != null || a.tilt != null || a.position_palette_ref) {
            const pA = a.position_palette_ref
              ? (show.position_palettes ?? []).find((p) => p.id === a.position_palette_ref)
              : undefined;
            const pB = b.position_palette_ref
              ? (show.position_palettes ?? []).find((p) => p.id === b.position_palette_ref)
              : undefined;
            const panA = pA ? pA.pan : (a.pan ?? 0.5);
            const tiltA = pA ? pA.tilt : (a.tilt ?? 0.5);
            const panB = pB ? pB.pan : (b.pan ?? panA);
            const tiltB = pB ? pB.tilt : (b.tilt ?? tiltA);
            fxStates[fxIdx].pan = applyScalarMerge(
              elem.op,
              fxStates[fxIdx].pan,
              panA + (panB - panA) * res.blend,
              alpha,
            );
            fxStates[fxIdx].panTouched = true;
            fxStates[fxIdx].tilt = applyScalarMerge(
              elem.op,
              fxStates[fxIdx].tilt,
              tiltA + (tiltB - tiltA) * res.blend,
              alpha,
            );
            fxStates[fxIdx].tiltTouched = true;
          }
          if (a.zoom != null) {
            const zb = b.zoom ?? a.zoom;
            fxStates[fxIdx].zoom = applyScalarMerge(
              elem.op,
              fxStates[fxIdx].zoom,
              a.zoom + (zb - a.zoom) * res.blend,
              alpha,
            );
            fxStates[fxIdx].zoomTouched = true;
          }
          if (a.focus != null) {
            const fb = b.focus ?? a.focus;
            fxStates[fxIdx].focus = applyScalarMerge(
              elem.op,
              fxStates[fxIdx].focus,
              a.focus + (fb - a.focus) * res.blend,
              alpha,
            );
            fxStates[fxIdx].focusTouched = true;
          }
          if (a.shutter_mode && alpha > 0.01) {
            const hz = Math.max(0.5, Math.min(25, a.shutter_hz ?? 8));
            fxStates[fxIdx].shutter =
              a.shutter_mode === "closed"
                ? { kind: "closed" }
                : a.shutter_mode === "strobe_hz"
                  ? { kind: "strobe_hz", hz }
                  : a.shutter_mode === "random_strobe"
                    ? { kind: "random_strobe", hz }
                    : { kind: "open" };
          }
        });
        for (const [cellIdx, u] of cells) {
          const res = evaluateStepPhaserPosition({
            basePhaseCycles: basePhase,
            u,
            phaseDeg: elem.phase_deg ?? 0,
            phaseSpreadDeg: elem.phase_spread_deg ?? 0,
            steps: elem.steps,
          });
          if (!res) continue;
          const a = elem.steps[res.idx];
          const b = elem.steps[res.nextIdx];
          if (a.dimmer != null) {
            const db = b.dimmer ?? a.dimmer;
            cellStates[cellIdx].dimmer = applyScalarMerge(
              elem.op,
              cellStates[cellIdx].dimmer,
              clamp01(a.dimmer + (db - a.dimmer) * res.blend),
              alpha,
            );
            cellStates[cellIdx].dimmerTouched = true;
            fxStates[cellToFixture[cellIdx]].anyCellTouched = true;
          }
          const ca = resolveColor(a.color);
          if (ca) {
            const cb = resolveColor(b.color) ?? ca;
            const mixed: [number, number, number] = [
              ca[0] + (cb[0] - ca[0]) * res.blend,
              ca[1] + (cb[1] - ca[1]) * res.blend,
              ca[2] + (cb[2] - ca[2]) * res.blend,
            ];
            cellStates[cellIdx].color = [
              applyScalarMerge(elem.op, cellStates[cellIdx].color[0], mixed[0], alpha),
              applyScalarMerge(elem.op, cellStates[cellIdx].color[1], mixed[1], alpha),
              applyScalarMerge(elem.op, cellStates[cellIdx].color[2], mixed[2], alpha),
            ];
            cellStates[cellIdx].colorTouched = true;
            fxStates[cellToFixture[cellIdx]].anyCellTouched = true;
          }
        }
      } else if (elem.kind === "scene_stack") {
        // Isolated scratch-buffer parallel SceneStack with bottom-overrides-top LTP
        const makeBlankFx = () =>
          fxStates.map(() => ({
            masterDimmer: 0,
            masterTouched: false,
            anyCellTouched: false,
            anyCellDimmerTouched: false,
            shutter: { kind: "open" } as ShutterState,
            pan: 0.5,
            panTouched: false,
            tilt: 0.5,
            tiltTouched: false,
            zoom: 0.5,
            zoomTouched: false,
            focus: 0.5,
            focusTouched: false,
            iris: 1,
            irisTouched: false,
            goboSlot: 0,
            goboSlotTouched: false,
            goboRotation: 0.5,
            goboRotationTouched: false,
            prism: 0,
            prismTouched: false,
            prismRotation: 0.5,
            prismRotationTouched: false,
            frost: 0,
            frostTouched: false,
            customChannels: {} as Record<string, number>,
          }));
        const makeBlankCells = () =>
          cellStates.map(() => ({
            dimmer: 0,
            dimmerTouched: false,
            color: [0, 0, 0] as [number, number, number],
            colorTouched: false,
          }));
        const stackFx = makeBlankFx();
        const stackCells = makeBlankCells();

        const mergeLtp = (
          srcFx: typeof fxStates,
          srcCells: typeof cellStates,
          dstFx: typeof fxStates,
          dstCells: typeof cellStates,
          w: number,
        ) => {
          const cw = clamp01(w);
          if (cw <= 1e-6) return;
          for (let i = 0; i < srcFx.length; i++) {
            const s = srcFx[i];
            const d = dstFx[i];
            if (s.masterTouched) {
              d.masterDimmer = d.masterTouched
                ? d.masterDimmer + (s.masterDimmer - d.masterDimmer) * cw
                : s.masterDimmer * cw;
              d.masterTouched = true;
            }
            if (s.panTouched) {
              d.pan = d.panTouched ? d.pan + (s.pan - d.pan) * cw : s.pan;
              d.panTouched = true;
            }
            if (s.tiltTouched) {
              d.tilt = d.tiltTouched ? d.tilt + (s.tilt - d.tilt) * cw : s.tilt;
              d.tiltTouched = true;
            }
            if (s.zoomTouched) {
              d.zoom = d.zoomTouched ? d.zoom + (s.zoom - d.zoom) * cw : s.zoom;
              d.zoomTouched = true;
            }
            if (s.focusTouched) {
              d.focus = d.focusTouched ? d.focus + (s.focus - d.focus) * cw : s.focus;
              d.focusTouched = true;
            }
            if (s.shutter.kind !== "open" && cw > 0.01) {
              d.shutter = s.shutter;
            }
            if (s.anyCellTouched) d.anyCellTouched = true;
            if (s.anyCellDimmerTouched) d.anyCellDimmerTouched = true;
          }
          for (let i = 0; i < srcCells.length; i++) {
            const s = srcCells[i];
            const d = dstCells[i];
            if (s.dimmerTouched) {
              d.dimmer = d.dimmerTouched
                ? d.dimmer + (s.dimmer - d.dimmer) * cw
                : s.dimmer * cw;
              d.dimmerTouched = true;
            }
            if (s.colorTouched) {
              if (d.colorTouched) {
                d.color = [
                  d.color[0] + (s.color[0] - d.color[0]) * cw,
                  d.color[1] + (s.color[1] - d.color[1]) * cw,
                  d.color[2] + (s.color[2] - d.color[2]) * cw,
                ];
              } else {
                d.color = [...s.color];
                d.colorTouched = true;
              }
            }
          }
        };

        // Temporarily swap outer arrays to reuse foldFxBlock into isolated entry scratch buffers
        const outerFx = fxStates.slice();
        const outerCells = cellStates.slice();
        for (const entry of elem.entries ?? []) {
          if (entry.muted || (entry.weight ?? 1) <= 1e-6) continue;
          const childScene = show.scenes.find((s) => s.id === entry.scene_id);
          if (!childScene || childScene.timeline_ref) continue;
          const entryFx = makeBlankFx();
          const entryCells = makeBlankCells();
          for (let i = 0; i < fxStates.length; i++) fxStates[i] = entryFx[i];
          for (let i = 0; i < cellStates.length; i++) cellStates[i] = entryCells[i];
          for (const bref of childScene.block_refs) {
            if (bref === block.id) continue;
            const childBlk = show.fx_library.find((b) => b.id === bref);
            if (!childBlk) continue;
            foldFxBlock(
              childBlk,
              childScene.target_group ?? childBlk.target_group ?? targetGroup,
              1,
              tLocal,
              bLocal,
              {
                value: childScene.duration_value ?? 4,
                unit: childScene.duration_unit ?? "beats",
              },
              depth + 1,
              paletteOverrideId,
            );
          }
          mergeLtp(fxStates, cellStates, stackFx, stackCells, entry.weight ?? 1);
        }
        if (elem.inline_overrides && elem.inline_overrides.length > 0) {
          for (let i = 0; i < fxStates.length; i++) fxStates[i] = stackFx[i];
          for (let i = 0; i < cellStates.length; i++) cellStates[i] = stackCells[i];
          for (const ovElem of elem.inline_overrides) {
            if (
              ovElem.kind === "static_trait" &&
              ovElem.op === "scale" &&
              (ovElem.trait === "dimmer" || ovElem.trait === "master_dimmer")
            ) {
              const ovTarget = ovElem.target_group?.trim() || targetGroup;
              const { cells: ovCells, fixtures: ovFixtures } = resolveTarget(
                ovTarget,
                ovElem.order ?? null,
                show,
                fixtureCellStarts,
                fixtureCellCounts,
                cellToFixture,
                totalCells,
              );
              const v0 = ovElem.value_start ?? 1;
              const v1 = ovElem.value_end ?? v0;
              const fxScale = clamp01(v0);
              for (const fxIdx of ovFixtures) {
                if (fxStates[fxIdx]?.masterTouched) {
                  fxStates[fxIdx].masterDimmer = clamp01(
                    fxStates[fxIdx].masterDimmer * fxScale,
                  );
                }
              }
              if (ovElem.trait === "dimmer") {
                for (const [cellIdx, u] of ovCells) {
                  if (cellStates[cellIdx]?.dimmerTouched) {
                    const cellScale = clamp01(v0 + u * (v1 - v0));
                    cellStates[cellIdx].dimmer = clamp01(
                      cellStates[cellIdx].dimmer * cellScale,
                    );
                  }
                }
              }
              continue;
            }
            foldFxBlock(
              {
                id: `${block.id}__inline_overrides`,
                name: "Inline Overrides",
                target_group: targetGroup,
                duration_beats: 4,
                duration_sec: null,
                loop_block: true,
                elements: [ovElem],
              },
              targetGroup,
              1,
              tLocal,
              bLocal,
              undefined,
              depth + 1,
              paletteOverrideId,
            );
          }
        }
        for (let i = 0; i < fxStates.length; i++) fxStates[i] = outerFx[i];
        for (let i = 0; i < cellStates.length; i++) cellStates[i] = outerCells[i];
        mergeLtp(stackFx, stackCells, fxStates, cellStates, alpha);
      }
    }
  };

  // Stage 1.1: Timeline tracks evaluated bottom-to-top below live Scenes
  if (activeTimeline && effectiveTimelineSec !== null) {
    const computeSceneNaturalDurSec = (scene: SceneDef, showBpm: number): number => {
      const unit = scene.duration_unit ?? "beats";
      const val = scene.duration_value ?? 4;
      if (unit === "seconds") return Math.max(0.01, val);
      return Math.max(0.25, val) * (60 / Math.max(1, showBpm));
    };

    let maxFxAlpha = 0;
    for (const track of activeTimeline.tracks) {
      if (track.track_type === "color" || track.track_type === "music") continue;
      for (let i = 0; i < track.clips.length; i++) {
        const clip = track.clips[i];
        if (!clip.ref_scene && !clip.ref_block && clip.inline_fx.length === 0) continue;
        const hasLeftXfade =
          i > 0 && computeEffectiveTransitionSec(track.clips[i - 1], clip) > 1e-4;
        const hasRightXfade =
          i + 1 < track.clips.length &&
          computeEffectiveTransitionSec(clip, track.clips[i + 1]) > 1e-4;
        const a = computeClipAlphaWithOverrides(
          clip,
          effectiveTimelineSec,
          hasLeftXfade,
          hasRightXfade,
          false,
        );
        if (a > maxFxAlpha) maxFxAlpha = a;
        if (i + 1 < track.clips.length) {
          const d = computeEffectiveTransitionSec(clip, track.clips[i + 1]);
          if (d > 1e-4) {
            const cut = track.clips[i + 1].start_sec;
            const half = d * 0.5;
            if (effectiveTimelineSec >= cut - half && effectiveTimelineSec < cut + half) {
              maxFxAlpha = 1;
            }
          }
        }
      }
    }
    const hasActiveFxClip = maxFxAlpha > 0;

    const preFxDimmers = hasActiveFxClip
      ? fxStates.map((fs) => ({
          masterDimmer: fs.masterDimmer,
          masterTouched: fs.masterTouched,
          anyCellDimmerTouched: fs.anyCellDimmerTouched,
        }))
      : [];
    const preCellDimmers = hasActiveFxClip
      ? cellStates.map((cs) => ({
          dimmer: cs.dimmer,
          dimmerTouched: cs.dimmerTouched,
        }))
      : [];

    const evalSingleClip = (
      trackTarget: string,
      clip: ClipDef,
      baseAlpha: number,
    ) => {
      if (baseAlpha <= 0) return;
      const tLocalSigned = effectiveTimelineSec - clip.start_sec;
      const tLocalClamped = Math.max(0, tLocalSigned);

      const dimmerCurve = getClipAutomationCurve(clip.automation_curves, "dimmer");
      const dimmerMult = dimmerCurve
        ? Math.max(0, Math.min(1, evaluateAutomationCurve(dimmerCurve, tLocalClamped, 1.0)))
        : 1;
      const clipAlpha = Math.max(0, Math.min(1, baseAlpha * dimmerMult));
      if (clipAlpha <= 0) return;

      const speedCurve = getClipAutomationCurve(clip.automation_curves, "speed");
      let tLocal = tLocalSigned;
      let bLocal: number;
      if (tLocalSigned >= 0) {
        if (speedCurve) {
          const integrated = integrateSpeedCurvePhase(
            speedCurve,
            clip.start_sec,
            tLocalClamped,
            activeTimeline.tempo_map,
            show.bpm || 120,
          );
          tLocal = integrated.effTimeSec;
          bLocal = integrated.effBeats;
        } else {
          bLocal = integrateTempoMapBeats(
            activeTimeline.tempo_map,
            show.bpm || 120,
            clip.start_sec,
            effectiveTimelineSec,
          );
        }
      } else {
        bLocal = -integrateTempoMapBeats(
          activeTimeline.tempo_map,
          show.bpm || 120,
          Math.max(0, effectiveTimelineSec),
          clip.start_sec,
        );
      }

      const palOv = clip.palette_override?.trim() || null;
      const refSceneId = clip.ref_scene?.trim() || "";
      const refBlockId = clip.ref_block?.trim() || "";

      if (refSceneId) {
        const scene = show.scenes.find((s) => s.id === refSceneId);
        if (!scene) return;
        const sceneTarget = scene.target_group?.trim() || "";
        const sceneDur =
          scene.duration_value !== undefined
            ? {
                value: scene.duration_value,
                unit: scene.duration_unit ?? ("beats" as DurationUnit),
              }
            : undefined;
        const phaseScale =
          clip.time_stretch && clip.duration_sec > 1e-6
            ? Math.max(
                0.01,
                (clip.source_duration_sec ??
                  computeSceneNaturalDurSec(scene, show.bpm || 120)) /
                  clip.duration_sec,
              )
            : 1;
        for (const blockId of scene.block_refs) {
          const block = show.fx_library.find((b) => b.id === blockId);
          if (!block) continue;
          const targetGroup =
            trackTarget || sceneTarget || block.target_group?.trim() || "";
          if (!targetGroup) continue;
          foldFxBlock(
            block,
            targetGroup,
            clipAlpha,
            tLocal * phaseScale,
            bLocal * phaseScale,
            sceneDur,
            0,
            palOv,
          );
        }
      } else if (refBlockId) {
        const block = show.fx_library.find((b) => b.id === refBlockId);
        if (!block) return;
        const targetGroup = trackTarget || block.target_group?.trim() || "";
        if (!targetGroup) return;
        const seqElem = block.elements.find(
          (el): el is Extract<FxElementDef, { kind: "scene_sequence" }> =>
            el.kind === "scene_sequence",
        );
        const seqDurSec =
          seqElem && seqElem.steps.length > 0
            ? computeSceneSequenceDurationSec(seqElem.steps, show.bpm || 120)
            : null;
        const phaseScale =
          clip.time_stretch && clip.duration_sec > 1e-6
            ? Math.max(
                0.01,
                (clip.source_duration_sec ??
                  seqDurSec ??
                  block.duration_sec ??
                  Math.max(0.25, block.duration_beats) *
                    (60 / Math.max(1, show.bpm || 120))) / clip.duration_sec,
              )
            : 1;
        foldFxBlock(
          block,
          targetGroup,
          clipAlpha,
          tLocal * phaseScale,
          bLocal * phaseScale,
          undefined,
          0,
          palOv,
        );
      } else if (clip.inline_fx.length > 0) {
        const targetGroup = trackTarget || "all";
        const clipBeats = Math.max(
          0.25,
          integrateTempoMapBeats(
            activeTimeline.tempo_map,
            show.bpm || 120,
            clip.start_sec,
            clip.start_sec + clip.duration_sec,
          ),
        );
        foldFxBlock(
          {
            id: "_inline",
            name: "_inline",
            target_group: targetGroup,
            duration_beats: clipBeats,
            loop_block: true,
            elements: clip.inline_fx,
          },
          targetGroup,
          clipAlpha,
          tLocal,
          bLocal,
          undefined,
          0,
          palOv,
        );
      }
    };

    const cloneFxStates = () => fxStates.map((s) => ({ ...s }));
    const cloneCellStates = () =>
      cellStates.map((s) => ({
        ...s,
        color: [s.color[0], s.color[1], s.color[2]] as [number, number, number],
      }));
    const restoreStates = (
      srcFx: ReturnType<typeof cloneFxStates>,
      srcCell: ReturnType<typeof cloneCellStates>,
    ) => {
      for (let i = 0; i < fxStates.length; i++) {
        Object.assign(fxStates[i], srcFx[i]);
      }
      for (let j = 0; j < cellStates.length; j++) {
        cellStates[j].dimmer = srcCell[j].dimmer;
        cellStates[j].dimmerTouched = srcCell[j].dimmerTouched;
        cellStates[j].color = [
          srcCell[j].color[0],
          srcCell[j].color[1],
          srcCell[j].color[2],
        ];
        cellStates[j].colorTouched = srcCell[j].colorTouched;
      }
    };

    const evalTrack = (track: TrackDef) => {
      const trackTarget = track.target_group?.trim() || "";
      let idx = 0;
      while (idx < track.clips.length) {
        const clip = track.clips[idx];
        if (idx + 1 < track.clips.length) {
          const nextClip = track.clips[idx + 1];
          const d = computeEffectiveTransitionSec(clip, nextClip);
          if (d > 1e-4) {
            const cut = nextClip.start_sec;
            const half = d * 0.5;
            if (effectiveTimelineSec >= cut - half && effectiveTimelineSec < cut + half) {
              const u = clamp01((effectiveTimelineSec - (cut - half)) / d);
              const w = u * u * (3 - 2 * u);
              const inv = 1 - w;
              const hasLeftXfadeA =
                idx > 0 && computeEffectiveTransitionSec(track.clips[idx - 1], clip) > 1e-4;
              const hasRightXfadeB =
                idx + 2 < track.clips.length &&
                computeEffectiveTransitionSec(nextClip, track.clips[idx + 2]) > 1e-4;
              const alphaA = computeClipAlphaWithOverrides(
                clip,
                effectiveTimelineSec,
                hasLeftXfadeA,
                true,
                true,
              );
              const alphaB = computeClipAlphaWithOverrides(
                nextClip,
                effectiveTimelineSec,
                true,
                hasRightXfadeB,
                true,
              );

              const baseFx = cloneFxStates();
              const baseCell = cloneCellStates();
              evalSingleClip(trackTarget, clip, alphaA);
              const fxA = cloneFxStates();
              const cellA = cloneCellStates();
              restoreStates(baseFx, baseCell);
              evalSingleClip(trackTarget, nextClip, alphaB);

              for (let k = 0; k < fxStates.length; k++) {
                const a = fxA[k];
                const b = fxStates[k];
                const aMd = a.masterTouched
                  ? a.masterDimmer
                  : a.anyCellDimmerTouched
                    ? 1
                    : 0;
                const bMd = b.masterTouched
                  ? b.masterDimmer
                  : b.anyCellDimmerTouched
                    ? 1
                    : 0;
                const mdTouched = a.masterTouched || b.masterTouched;
                b.masterDimmer = mdTouched ? clamp01(aMd * inv + bMd * w) : 0;
                b.masterTouched = mdTouched;
                b.anyCellTouched = a.anyCellTouched || b.anyCellTouched;
                b.anyCellDimmerTouched =
                  a.anyCellDimmerTouched || b.anyCellDimmerTouched;
                if (w < 0.5) {
                  b.shutter = a.shutter;
                }
              }
              for (let j = 0; j < cellStates.length; j++) {
                const a = cellA[j];
                const b = cellStates[j];
                const fxIdx = cellToFixture[j] ?? 0;
                const aFx = fxA[fxIdx];
                const bFx = fxStates[fxIdx];
                const aDim = a.dimmerTouched
                  ? a.dimmer
                  : aFx.masterTouched && !aFx.anyCellDimmerTouched && aFx.masterDimmer > 0
                    ? 1
                    : 0;
                const bDim = b.dimmerTouched
                  ? b.dimmer
                  : bFx.masterTouched && !bFx.anyCellDimmerTouched && bFx.masterDimmer > 0
                    ? 1
                    : 0;
                const dimTouched = a.dimmerTouched || b.dimmerTouched;
                b.dimmer = dimTouched ? clamp01(aDim * inv + bDim * w) : 0;
                b.dimmerTouched = dimTouched;
                b.color = [
                  clamp01(a.color[0] * inv + b.color[0] * w),
                  clamp01(a.color[1] * inv + b.color[1] * w),
                  clamp01(a.color[2] * inv + b.color[2] * w),
                ];
                b.colorTouched = a.colorTouched || b.colorTouched;
              }
              idx += 2;
              continue;
            }
          }
        }

        const hasLeftXfade =
          idx > 0 && computeEffectiveTransitionSec(track.clips[idx - 1], clip) > 1e-4;
        const hasRightXfade =
          idx + 1 < track.clips.length &&
          computeEffectiveTransitionSec(clip, track.clips[idx + 1]) > 1e-4;
        const baseAlpha = computeClipAlphaWithOverrides(
          clip,
          effectiveTimelineSec,
          hasLeftXfade,
          hasRightXfade,
          false,
        );
        evalSingleClip(trackTarget, clip, baseAlpha);
        idx += 1;
      }
    };

    // Pass A: Color underlay tracks
    for (const track of activeTimeline.tracks) {
      if (track.track_type === "color") {
        evalTrack(track);
      }
    }

    const keepWeight = clamp01(1 - maxFxAlpha);
    const colorFxDimmers = hasActiveFxClip
      ? fxStates.map((fs, i) => {
          const snap = {
            masterDimmer: fs.masterDimmer,
            masterTouched: fs.masterTouched,
            anyCellDimmerTouched: fs.anyCellDimmerTouched,
          };
          fs.masterDimmer =
            preFxDimmers[i].masterDimmer +
            (fs.masterDimmer - preFxDimmers[i].masterDimmer) * keepWeight;
          fs.masterTouched = preFxDimmers[i].masterTouched;
          fs.anyCellDimmerTouched = preFxDimmers[i].anyCellDimmerTouched;
          return snap;
        })
      : [];
    const colorCellDimmers = hasActiveFxClip
      ? cellStates.map((cs, i) => {
          const snap = {
            dimmer: cs.dimmer,
            dimmerTouched: cs.dimmerTouched,
          };
          cs.dimmer =
            preCellDimmers[i].dimmer +
            (cs.dimmer - preCellDimmers[i].dimmer) * keepWeight;
          cs.dimmerTouched = preCellDimmers[i].dimmerTouched;
          return snap;
        })
      : [];

    // Pass B: Non-Color tracks
    for (const track of activeTimeline.tracks) {
      if (track.track_type !== "color") {
        evalTrack(track);
      }
    }

    // Fallback restoration for fixtures/cells untouched by Pass B
    if (hasActiveFxClip) {
      for (let i = 0; i < fxStates.length; i++) {
        if (
          !fxStates[i].masterTouched &&
          !fxStates[i].anyCellDimmerTouched &&
          colorFxDimmers[i].masterTouched
        ) {
          fxStates[i].masterDimmer = colorFxDimmers[i].masterDimmer;
          fxStates[i].masterTouched = true;
        }
      }
      for (let i = 0; i < cellStates.length; i++) {
        if (!cellStates[i].dimmerTouched && colorCellDimmers[i].dimmerTouched) {
          cellStates[i].dimmer = colorCellDimmers[i].dimmer;
          cellStates[i].dimmerTouched = true;
          const fxIdx = cellToFixture[i];
          if (fxStates[fxIdx]) {
            fxStates[fxIdx].anyCellDimmerTouched = true;
          }
        }
      }
    }
  }

  // Stage 1.2 + Stage 2: Active Scenes -> FxBlocks
  const bNow = computeBeatAt(beatClock, tSec);
  for (const { inst, def, alpha } of runningScenes) {
    const tLocal = Math.max(0, tSec - inst.trigger_t_sec);
    const bLocal = Math.max(0, bNow - inst.trigger_beat);
    const sceneDur =
      def.duration_value !== undefined
        ? {
            value: def.duration_value,
            unit: def.duration_unit ?? ("beats" as DurationUnit),
          }
        : undefined;
    for (const blockId of def.block_refs) {
      const block = show.fx_library.find((b) => b.id === blockId);
      if (!block) continue;
      const isComposite = block.elements.some(
        (e) => e.kind === "scene_stack" || e.kind === "scene_sequence",
      );
      const targetGroup =
        def.target_group?.trim() ||
        block.target_group?.trim() ||
        (isComposite ? "all" : "");
      if (!targetGroup) continue;
      foldFxBlock(block, targetGroup, alpha, tLocal, bLocal, sceneDur);
    }
  }

  for (const layer of activeLayers) {
    const alpha = clamp01(layer.alpha);
    const { cells, fixtures } = resolveTarget(
      layer.target,
      layer.order_override,
      show,
      fixtureCellStarts,
      fixtureCellCounts,
      cellToFixture,
      totalCells,
    );
    const spec = layer.trait_spec;

    if (spec.trait_kind === "dimmer") {
      const pal = spec.palette_ref
        ? show.dimmer_palettes.find((p) => p.id === spec.palette_ref)
        : undefined;
      for (const [cellIdx, u] of cells) {
        const val = pal
          ? clamp01(pal.value_start + u * (pal.value_end - pal.value_start))
          : spec.value_start + u * (spec.value_end - spec.value_start);
        cellStates[cellIdx].dimmer = applyScalarMerge(
          spec.op,
          cellStates[cellIdx].dimmer,
          val,
          alpha,
        );
        cellStates[cellIdx].dimmerTouched = true;
        fxStates[cellToFixture[cellIdx]].anyCellTouched = true;
        fxStates[cellToFixture[cellIdx]].anyCellDimmerTouched = true;
      }
    } else if (spec.trait_kind === "color") {
      const pal = spec.palette_ref
        ? show.color_palettes.find((p) => p.id === spec.palette_ref)
        : undefined;
      for (const [cellIdx, u] of cells) {
        const rgb = pal
          ? sampleOklabStopsLinear(getPaletteColors(pal), u, 1, false, false)
          : sampleOklabGradientLinear(spec.hex_start, spec.hex_end, u);
        cellStates[cellIdx].color = [
          applyScalarMerge(spec.op, cellStates[cellIdx].color[0], rgb[0], alpha),
          applyScalarMerge(spec.op, cellStates[cellIdx].color[1], rgb[1], alpha),
          applyScalarMerge(spec.op, cellStates[cellIdx].color[2], rgb[2], alpha),
        ];
        cellStates[cellIdx].colorTouched = true;
        fxStates[cellToFixture[cellIdx]].anyCellTouched = true;
      }
    } else if (spec.trait_kind === "master_dimmer") {
      for (const fxIdx of fixtures) {
        fxStates[fxIdx].masterDimmer = applyScalarMerge(
          spec.op,
          fxStates[fxIdx].masterDimmer,
          spec.value,
          alpha,
        );
        fxStates[fxIdx].masterTouched = true;
      }
    } else if (spec.trait_kind === "shutter" && alpha > 0.5) {
      for (const fxIdx of fixtures) {
        fxStates[fxIdx].shutter = spec.state;
      }
    }
  }

  for (const [target, ov] of Object.entries(livePositionOverrides)) {
    const { fixtures } = resolveTarget(
      target,
      null,
      show,
      fixtureCellStarts,
      fixtureCellCounts,
      cellToFixture,
      totalCells,
    );
    for (const fxIdx of fixtures) {
      fxStates[fxIdx].pan = clamp01(ov.pan);
      fxStates[fxIdx].panTouched = true;
      fxStates[fxIdx].tilt = clamp01(ov.tilt);
      fxStates[fxIdx].tiltTouched = true;
    }
  }

  for (const [target, ov] of Object.entries(liveBeamOverrides)) {
    const { fixtures } = resolveTarget(
      target,
      null,
      show,
      fixtureCellStarts,
      fixtureCellCounts,
      cellToFixture,
      totalCells,
    );
    for (const fxIdx of fixtures) {
      if (ov.zoom != null) {
        fxStates[fxIdx].zoom = clamp01(ov.zoom);
        fxStates[fxIdx].zoomTouched = true;
      }
      if (ov.focus != null) {
        fxStates[fxIdx].focus = clamp01(ov.focus);
        fxStates[fxIdx].focusTouched = true;
      }
      if (ov.iris != null) {
        fxStates[fxIdx].iris = clamp01(ov.iris);
        fxStates[fxIdx].irisTouched = true;
      }
      if (ov.gobo_slot != null) {
        fxStates[fxIdx].goboSlot = Math.max(0, Math.round(ov.gobo_slot));
        fxStates[fxIdx].goboSlotTouched = true;
      }
      if (ov.gobo_rotation != null) {
        fxStates[fxIdx].goboRotation = Math.max(-1, Math.min(1, ov.gobo_rotation));
        fxStates[fxIdx].goboRotationTouched = true;
      }
      if (ov.prism != null) {
        fxStates[fxIdx].prism = clamp01(ov.prism);
        fxStates[fxIdx].prismTouched = true;
      }
      if (ov.prism_rotation != null) {
        fxStates[fxIdx].prismRotation = Math.max(-1, Math.min(1, ov.prism_rotation));
        fxStates[fxIdx].prismRotationTouched = true;
      }
      if (ov.frost != null) {
        fxStates[fxIdx].frost = clamp01(ov.frost);
        fxStates[fxIdx].frostTouched = true;
      }
    }
  }

  if (quickColorOverrideHex) {
    const rgb = srgbHexToLinearRgb(quickColorOverrideHex);
    for (const cellSt of cellStates) {
      if (cellSt.dimmerTouched || cellSt.colorTouched) {
        cellSt.color = rgb;
        cellSt.colorTouched = true;
      }
    }
  }

  for (const fxSt of fxStates) {
    if (!fxSt.masterTouched && fxSt.anyCellDimmerTouched) fxSt.masterDimmer = 1;
    if (blackout) fxSt.masterDimmer = 0;
    else if (!fxSt.anyCellDimmerTouched && fxSt.masterTouched) {
      fxSt.masterDimmer = clamp01(fxSt.masterDimmer * clamp01(grandMaster));
    }
  }
  const gmClamped = clamp01(grandMaster);
  cellStates.forEach((cellSt, cellIdx) => {
    if (blackout) {
      cellSt.dimmer = 0;
      return;
    }
    const fxSt = fxStates[cellToFixture[cellIdx]];
    if (cellSt.dimmerTouched) {
      cellSt.dimmer = clamp01(cellSt.dimmer * gmClamped);
    } else if (
      fxSt &&
      fxSt.masterTouched &&
      !fxSt.anyCellDimmerTouched &&
      fxSt.masterDimmer > 0
    ) {
      cellSt.dimmer = 1.0;
    } else {
      cellSt.dimmer = 0;
    }
  });

  let softwareStrobeClamped = false;

  show.patch.forEach((inst, fxIdx) => {
    const detail = fixtureDetailsCache[inst.profile];
    const mode = detail?.expanded_modes.find((m) => m.name === inst.mode);
    const channels = mode?.channels ?? [];
    const cellStart = fixtureCellStarts[fxIdx] ?? 0;
    const cellCount = fixtureCellCounts[fxIdx] ?? 1;
    const fxSt = fxStates[fxIdx];
    const cal = inst.calibration;

    const hasHwShutter = channels.some((c) => c.role.kind === "shutter_strobe");
    const [strobeGate, clamped] = hasHwShutter
      ? [1, false]
      : softwareStrobeGateTs(fxSt.shutter, tSec, fxIdx);
    if (clamped) softwareStrobeClamped = true;

    const hasMasterInt = channels.some(
      (c) => c.target.scope === "fixture" && c.role.kind === "intensity",
    );
    const hasWhite = channels.some(
      (c) =>
        c.role.kind === "color_intensity" &&
        ["White", "Warm White", "Cold White"].includes(c.role.color),
    );
    const hasCmy =
      channels.some((c) => c.role.kind === "color_intensity" && c.role.color === "Cyan") &&
      channels.some((c) => c.role.kind === "color_intensity" && c.role.color === "Magenta") &&
      channels.some((c) => c.role.kind === "color_intensity" && c.role.color === "Yellow") &&
      !channels.some(
        (c) =>
          c.role.kind === "color_intensity" &&
          ["Red", "Green", "Blue"].includes(c.role.color),
      );
    const [boundedPan, boundedTilt] = applyStageBounds(
      inst.stage_bounds,
      fxSt.pan,
      fxSt.tilt,
    );

    const writeLinearSlotTs = (ch: ExpandedChannel, normVal: number) => {
      const linear = inst.address + ch.dmx_offset;
      const uId = linear <= 512 ? inst.universe : inst.universe + 1;
      const addr = linear <= 512 ? linear : linear - 512;
      const b = uniMap.get(uId);
      if (!b || addr < 1 || addr > 512) return;
      if (ch.fine_channel_offset !== null && channels[ch.fine_channel_offset]) {
        const fineCh = channels[ch.fine_channel_offset];
        const fLin = inst.address + fineCh.dmx_offset;
        const fUId = fLin <= 512 ? inst.universe : inst.universe + 1;
        const fAddr = fLin <= 512 ? fLin : fLin - 512;
        const fBuf = uniMap.get(fUId);
        const [coarse, fine] = quantizeLinear16Bit(normVal);
        b[addr - 1] = coarse;
        if (fBuf && fAddr >= 1 && fAddr <= 512) {
          fBuf[fAddr - 1] = fine;
        }
      } else {
        b[addr - 1] = Math.round(clamp01(normVal) * 255);
      }
    };

    for (const ch of channels) {
      const linear = inst.address + ch.dmx_offset;
      const uId = linear <= 512 ? inst.universe : inst.universe + 1;
      const addr = linear <= 512 ? linear : linear - 512;
      const buf = uniMap.get(uId);
      if (!buf || addr < 1 || addr > 512) continue;

      if (ch.role.kind === "fine_alias") continue;
      if (ch.role.kind === "pan") {
        writeLinearSlotTs(ch, boundedPan);
        continue;
      }
      if (ch.role.kind === "tilt") {
        writeLinearSlotTs(ch, boundedTilt);
        continue;
      }
      if (ch.role.kind === "zoom") {
        if (fxSt.zoomTouched) writeLinearSlotTs(ch, fxSt.zoom);
        else buf[addr - 1] = ch.default_value;
        continue;
      }
      if (ch.role.kind === "focus") {
        if (fxSt.focusTouched) writeLinearSlotTs(ch, fxSt.focus);
        else buf[addr - 1] = ch.default_value;
        continue;
      }
      if (ch.role.kind === "iris") {
        if (fxSt.irisTouched) writeLinearSlotTs(ch, fxSt.iris);
        else buf[addr - 1] = ch.default_value;
        continue;
      }
      if (ch.role.kind === "frost") {
        if (fxSt.frostTouched) writeLinearSlotTs(ch, fxSt.frost);
        else buf[addr - 1] = ch.default_value;
        continue;
      }
      if (ch.role.kind === "gobo_wheel") {
        if (fxSt.goboSlotTouched && ch.role.slots.length > 0) {
          const s =
            fxSt.goboSlot === 0
              ? ch.role.slots[0]
              : (ch.role.slots.find((sl) => sl.slot_number === fxSt.goboSlot) ??
                ch.role.slots[Math.min(fxSt.goboSlot - 1, ch.role.slots.length - 1)]);
          buf[addr - 1] = Math.floor((s.dmx_range[0] + s.dmx_range[1]) / 2);
        } else {
          buf[addr - 1] = ch.default_value;
        }
        continue;
      }
      if (ch.role.kind === "prism") {
        if (fxSt.prismTouched) {
          buf[addr - 1] = Math.round(clamp01(fxSt.prism) * 255);
        } else {
          buf[addr - 1] = ch.default_value;
        }
        continue;
      }
      if (ch.role.kind === "gobo_rotation" || ch.role.kind === "prism_rotation") {
        const touched =
          ch.role.kind === "gobo_rotation"
            ? fxSt.goboRotationTouched
            : fxSt.prismRotationTouched;
        const speed =
          ch.role.kind === "gobo_rotation" ? fxSt.goboRotation : fxSt.prismRotation;
        if (touched) {
          buf[addr - 1] = Math.round(clamp01((speed + 1) * 0.5) * 255);
        } else {
          buf[addr - 1] = ch.default_value;
        }
        continue;
      }
      if (ch.role.kind === "unmapped") {
        const lowerName = ch.name.toLowerCase();
        const customVal =
          fxSt.customChannels[lowerName] ??
          (lowerName.includes("pan") ? fxSt.customChannels["pan"] : undefined) ??
          (lowerName.includes("tilt") ? fxSt.customChannels["tilt"] : undefined);
        buf[addr - 1] =
          customVal !== undefined
            ? Math.round(clamp01(customVal) * 255)
            : ch.default_value;
        continue;
      }
      if (ch.role.kind === "shutter_strobe") {
        buf[addr - 1] = mapShutterChannelTs(fxSt.shutter, ch);
        continue;
      }
      if (ch.role.kind === "intensity") {
        if (ch.target.scope === "fixture") {
          const val =
            cellCount <= 1
              ? clamp01(
                  (cellStates[cellStart]?.dimmer ?? 1) *
                    fxSt.masterDimmer *
                    strobeGate,
                )
              : clamp01(fxSt.masterDimmer * strobeGate);
          buf[addr - 1] = quantizeChannelValue(
            val,
            cal.gamma,
            cal.min_dimmer_dmx,
            cal.max_dimmer_dmx,
            true,
          );
        } else {
          const val = clamp01(
            (cellStates[cellStart + ch.target.cell_index]?.dimmer ?? 0) *
              strobeGate,
          );
          buf[addr - 1] = quantizeChannelValue(
            val,
            cal.gamma,
            cal.min_dimmer_dmx,
            cal.max_dimmer_dmx,
            true,
          );
        }
        continue;
      }
      if (ch.role.kind === "color_intensity") {
        const localIdx = ch.target.scope === "cell" ? ch.target.cell_index : 0;
        const cellSt = cellStates[cellStart + localIdx] ?? {
          dimmer: 0,
          color: [0, 0, 0] as [number, number, number],
        };
        const cellHasDedicatedInt =
          channels.some(
            (c) =>
              c.target.scope === "cell" &&
              c.target.cell_index === localIdx &&
              c.role.kind === "intensity",
          ) || (cellCount === 1 && hasMasterInt);

        const perceptualRgb: [number, number, number] = [
          linearChToSrgb(cellSt.color[0]),
          linearChToSrgb(cellSt.color[1]),
          linearChToSrgb(cellSt.color[2]),
        ];

        const [rw, gw, bw, ww] = hasWhite
          ? extractRgbw(
              perceptualRgb[0],
              perceptualRgb[1],
              perceptualRgb[2],
              cal.white_mode,
              cal.white_gain,
              cal.gamma,
            )
          : [perceptualRgb[0], perceptualRgb[1], perceptualRgb[2], 0];

        const isCmyCh =
          hasCmy && ["Cyan", "Magenta", "Yellow"].includes(ch.role.color);
        if (isCmyCh) {
          const baseRgb: [number, number, number] = cellSt.colorTouched
            ? perceptualRgb
            : [1, 1, 1];
          const vDim = cellHasDedicatedInt
            ? 1
            : clamp01(cellSt.dimmer * strobeGate);
          const eff = [baseRgb[0] * vDim, baseRgb[1] * vDim, baseRgb[2] * vDim];
          const cmyComp =
            ch.role.color === "Cyan"
              ? clamp01(1 - eff[0])
              : ch.role.color === "Magenta"
                ? clamp01(1 - eff[1])
                : clamp01(1 - eff[2]);
          writeLinearSlotTs(ch, cmyComp);
          continue;
        }

        let comp = 0;
        if (ch.role.color === "Red") comp = rw;
        else if (ch.role.color === "Green") comp = gw;
        else if (ch.role.color === "Blue") comp = bw;
        else if (["White", "Warm White", "Cold White"].includes(ch.role.color))
          comp = ww;
        else if (ch.role.color === "Amber")
          comp = clamp01(Math.min(perceptualRgb[0], perceptualRgb[1] * 1.45) * (1 - perceptualRgb[2] * 0.85));
        else if (ch.role.color === "Lime")
          comp = clamp01(Math.min(perceptualRgb[1], perceptualRgb[0] * 1.25 + perceptualRgb[1] * 0.35) * (1 - perceptualRgb[2] * 0.85));
        else if (ch.role.color === "UV" || ch.role.color === "Indigo")
          comp = clamp01(perceptualRgb[2] * (0.35 + 0.65 * perceptualRgb[0]) * (1 - perceptualRgb[1] * 0.9));
        else if (ch.role.color === "Yellow")
          comp = Math.min(perceptualRgb[0], perceptualRgb[1]);
        else if (ch.role.color === "Cyan")
          comp = Math.min(perceptualRgb[1], perceptualRgb[2]);
        else if (ch.role.color === "Magenta")
          comp = Math.min(perceptualRgb[0], perceptualRgb[2]);

        if (cellHasDedicatedInt) {
          buf[addr - 1] = quantizeChannelValue(
            comp,
            cal.gamma,
            cal.min_dimmer_dmx,
            cal.max_dimmer_dmx,
            false,
          );
        } else {
          buf[addr - 1] = quantizeChannelValue(
            clamp01(comp * cellSt.dimmer * strobeGate),
            cal.gamma,
            cal.min_dimmer_dmx,
            cal.max_dimmer_dmx,
            true,
          );
        }
      }
    }
  });

  return { dmxByUniverse, softwareStrobeClamped };
}
