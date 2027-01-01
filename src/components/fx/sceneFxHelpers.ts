import {
type EnergyTier
} from "../../lib/liveControlLogic";
import {
type FxBlockDef,
type FxElementDef,
type FxKindTag,
type MergeOp,
type SceneDef,
type SceneSequenceStepDef,
type SceneStackEntryDef,
type SequencePlaybackMode,
type Shader2DKind,
type StepPhaserStepDef,
type Waveform1D
} from "../../lib/mixerLogic";
import type { MotionShape2D } from "../../lib/movingHeadLogic";
import { type OrderRuleStr } from "../../lib/patchLogic";

export const BANK_ENERGY_BADGE: Record<EnergyTier, string> = {
  silence: "bg-ink border-steel text-fog",
  low: "bg-cobalt/25 border-cobalt text-frost",
  medium: "bg-plum/25 border-plum text-frost",
  high: "bg-ember/25 border-ember text-frost",
};
export const BANK_COLOR_ROLE_BADGE =
  "bg-pink-500/20 border-pink-400 text-frost";

export const BANK_COLOR_PRESETS = [
  "#FBBF24", // Amber
  "#FF5500", // Ember
  "#EF4444", // Red
  "#EC4899", // Pink
  "#A855F7", // Purple
  "#3B82F6", // Blue
  "#06B6D4", // Cyan
  "#22C55E", // Green
  "#84CC16", // Lime
  "#94A3B8", // Slate
] as const;

export type GeneratorKind = FxElementDef["kind"];
export type SceneMode = "color" | "color_anim" | "effect";
export type DaslightFxSubmenu =
  | "color_fx"
  | "color_mappings"
  | "chaser_fx"
  | "value_fx"
  | "curve_fx"
  | "mappings"
  | "motion_2d"
  | "strobe"
  | "audio_meter"
  | "step_phaser"
  | "scene_sequence"
  | "scene_stack";
export type InspectorRailTab = "fx" | "properties" | "settings";

export function classifySceneMode(
  scene: SceneDef | null,
  fxLibrary: FxBlockDef[],
): SceneMode {
  if (!scene) return "effect";
  const blk = scene.block_refs[0]
    ? fxLibrary.find((b) => b.id === scene.block_refs[0])
    : null;
  if (!blk || blk.elements.length === 0) return "effect";
  const primary =
    blk.elements.length === 1
      ? blk.elements[0]
      : (blk.elements.find(
          (e) =>
            e.kind === "scene_sequence" ||
            e.kind === "scene_stack" ||
            e.kind === "motion_2d" ||
            e.kind === "strobe" ||
            e.kind === "audio_meter" ||
            e.kind === "step_phaser" ||
            e.trait !== "dimmer",
        ) ?? blk.elements[0]);
  if (
    primary.kind === "scene_sequence" ||
    primary.kind === "scene_stack" ||
    primary.kind === "motion_2d" ||
    primary.kind === "strobe" ||
    primary.kind === "audio_meter" ||
    primary.kind === "step_phaser"
  ) {
    return "effect";
  }
  if (primary.trait === "color") {
    if (primary.kind === "static_trait") return "color";
    if (primary.kind === "spatial_shader_2d" && primary.rate_cycles === 0) {
      return "color";
    }
    return "color_anim";
  }
  return "effect";
}

export function isStaticDockElement(el: FxElementDef): boolean {
  return el.kind === "static_trait";
}

export function classifyElementSubmenu(el: FxElementDef | undefined): DaslightFxSubmenu {
  if (!el) return "curve_fx";
  if (el.kind === "scene_sequence") {
    return "scene_sequence";
  }
  if (el.kind === "scene_stack") {
    return "scene_stack";
  }
  if (el.kind === "motion_2d") {
    return "motion_2d";
  }
  if (el.kind === "strobe") {
    return "strobe";
  }
  if (el.kind === "audio_meter") {
    return "audio_meter";
  }
  if (el.kind === "step_phaser") {
    return "step_phaser";
  }
  if (el.kind === "spatial_shader_2d") {
    return el.trait === "color" ? "color_mappings" : "mappings";
  }
  if (el.kind === "step_chase") {
    return "chaser_fx";
  }
  if (el.kind === "curve_1d") {
    if (el.trait === "color") return "color_fx";
    if (
      el.fx_kind_tag === "value_fx" ||
      (el.value_stops && el.value_stops.length > 0)
    ) {
      return "value_fx";
    }
    return "curve_fx";
  }
  return "curve_fx";
}

export function describeElementShort(el: FxElementDef | undefined): string {
  if (!el) return "BLANK";
  if (el.kind === "static_trait") {
    if (el.trait === "color") return "STATIC COLOR";
    if (el.trait === "shutter") return "SHUTTER";
    if (el.trait === "position" || el.trait === "pan" || el.trait === "tilt") {
      return "POSITION";
    }
    if (
      el.trait === "beam" ||
      el.trait === "zoom" ||
      el.trait === "focus" ||
      el.trait === "iris" ||
      el.trait === "gobo_slot" ||
      el.trait === "gobo_rotation" ||
      el.trait === "prism" ||
      el.trait === "prism_rotation" ||
      el.trait === "frost"
    ) {
      return "BEAM";
    }
    return "DIMMER";
  }
  if (el.kind === "motion_2d") {
    return "MOTION 2D";
  }
  if (el.kind === "strobe") {
    return "STROBE";
  }
  if (el.kind === "audio_meter") {
    return "AUDIO METER";
  }
  if (el.kind === "step_phaser") {
    return "STEP PHASER";
  }
  switch (classifyElementSubmenu(el)) {
    case "color_fx":
      return "COLOR FX";
    case "color_mappings":
      return "COLOR MAPPINGS";
    case "chaser_fx":
      return "CHASER FX";
    case "value_fx":
      return "VALUE FX";
    case "curve_fx":
      return "CURVE FX";
    case "mappings":
      return "MAPPINGS";
    case "motion_2d":
      return "MOTION 2D";
    case "strobe":
      return "STROBE";
    case "audio_meter":
      return "AUDIO METER";
    case "step_phaser":
      return "STEP PHASER";
    case "scene_sequence":
      return "SEQUENCE";
    case "scene_stack":
      return "SCENE STACK";
  }
}

export function submenuLabel(submenu: DaslightFxSubmenu): string {
  switch (submenu) {
    case "color_fx":
      return "COLOR WAVE";
    case "color_mappings":
      return "2D COLOR MAP";
    case "chaser_fx":
      return "STEP CHASER";
    case "value_fx":
      return "DIMMER STEP";
    case "curve_fx":
      return "WAVE CURVE";
    case "mappings":
      return "2D VALUE MAP";
    case "motion_2d":
      return "MOTION 2D";
    case "strobe":
      return "STROBE";
    case "audio_meter":
      return "AUDIO METER";
    case "step_phaser":
      return "STEP PHASER";
    case "scene_sequence":
      return "SCENE SEQUENCE";
    case "scene_stack":
      return "SCENE STACK";
  }
}

export function buildElementFromForm(params: {
  kind: GeneratorKind;
  trait: string;
  op: MergeOp;
  waveform: Waveform1D;
  amplitude: number;
  offset: number;
  timingMode: "cycles" | "beats" | "hz";
  rateCycles: number;
  phaseOffset?: number;
  rateBeats: number;
  speedHz: number;
  phaseDeg: number;
  phaseSpreadDeg: number;
  duty: number;
  stepBeats: number;
  oneWay: boolean;
  pixelsOn: number;
  activeRatio: number;
  fade: number;
  chaseColorHex?: string | null;
  bgColorHex?: string | null;
  chaseColors?: string[];
  chaseColorMode?: string | null;
  leadFade?: number | null;
  tailFade?: number | null;
  shader: Shader2DKind;
  spatialFreq: number;
  directionDeg: number;
  centerX: number;
  centerY: number;
  boxHalfX?: number | null;
  boxHalfY?: number | null;
  paletteRef: string;
  inlineColors: string[];
  valueStops: number[];
  grayscale: boolean;
  colorWidth: number;
  gradient: number;
  angleDeg: number;
  fxKindTag: FxKindTag | null;
  transform: string;
  staticStart: number;
  staticEnd: number;
  order: OrderRuleStr;
  sequencePlaybackMode?: SequencePlaybackMode;
  sequenceSteps?: SceneSequenceStepDef[];
  sequenceRandomNextScene?: boolean;
  sequenceClearColorMixOnGo?: boolean;
  motionShape?: MotionShape2D;
  motionCenterPan?: number;
  motionCenterTilt?: number;
  motionPanAmp?: number;
  motionTiltAmp?: number;
  motionLissajousX?: number;
  motionLissajousY?: number;
  motionLissajousPhaseDeg?: number;
  strobeMode?: "sync" | "async_random";
  strobeHardware?: boolean;
  strobeRateHz?: number;
  strobeDuty?: number;
  strobeFlashColor?: string | null;
  audioSource?: string;
  audioColorMode?: string;
  audioColorHex?: string | null;
  audioSensitivity?: number;
  audioPeakHold?: boolean;
  audioStudioPreview?: boolean;
  phaserSteps?: StepPhaserStepDef[];
  stackEntries?: SceneStackEntryDef[];
  stackInlineOverrides?: FxElementDef[];
}): FxElementDef {
  const paletteRef = params.paletteRef.trim() ? params.paletteRef.trim() : null;
  const useHz = params.timingMode === "hz";
  const useBeats = params.timingMode === "beats";
  const rateCycles = Math.max(0.1, params.rateCycles || 1);
  const spatialRateCycles = Math.max(0, params.rateCycles ?? 1);
  switch (params.kind) {
    case "curve_1d":
      return {
        kind: "curve_1d",
        trait: params.trait,
        op: params.op,
        waveform: params.waveform,
        amplitude: params.amplitude,
        offset: params.offset,
        rate_beats: useBeats ? params.rateBeats : null,
        speed_hz: useHz ? params.speedHz : null,
        rate_cycles: !useHz && !useBeats ? rateCycles : null,
        phase_deg: params.phaseDeg,
        phase_spread_deg: params.phaseSpreadDeg,
        duty:
          params.waveform === "pulse" ||
          params.waveform === "square" ||
          params.waveform === "exp_decay"
            ? params.duty
            : null,
        grayscale: params.grayscale,
        color_width: params.colorWidth,
        gradient: params.gradient,
        angle_deg: params.angleDeg,
        fx_kind_tag: params.fxKindTag,
        inline_colors:
          params.trait === "color" && params.inlineColors.length > 0
            ? params.inlineColors
            : undefined,
        value_stops:
          params.fxKindTag === "value_fx" && params.valueStops.length > 0
            ? params.valueStops
            : undefined,
        palette_ref: paletteRef,
        order: params.order,
      };
    case "static_trait":
      return {
        kind: "static_trait",
        trait: params.trait || "dimmer",
        op: params.op,
        palette_ref: paletteRef,
        value_start: params.staticStart,
        value_end: params.staticEnd,
        order: params.order,
      };
    case "step_chase":
      return {
        kind: "step_chase",
        trait: params.trait,
        op: params.op,
        step_beats: useBeats ? params.stepBeats : null,
        speed_hz: useHz ? params.speedHz : null,
        rate_cycles: !useHz && !useBeats ? rateCycles : null,
        one_way: params.oneWay,
        pixels_on: Math.max(1, Math.round(params.pixelsOn || 1)),
        active_ratio: null,
        fade: params.fade,
        amplitude: params.amplitude,
        palette_ref: paletteRef,
        chase_color_hex: params.chaseColorHex ?? null,
        bg_color_hex: params.bgColorHex ?? null,
        ...(params.chaseColors && params.chaseColors.length > 0
          ? { chase_colors: params.chaseColors }
          : {}),
        ...(params.chaseColorMode ? { color_mode: params.chaseColorMode } : {}),
        ...(params.leadFade !== undefined && params.leadFade !== null
          ? { lead_fade: params.leadFade }
          : {}),
        ...(params.tailFade !== undefined && params.tailFade !== null
          ? { tail_fade: params.tailFade }
          : {}),
        order: params.order,
      };
    case "spatial_shader_2d":
      return {
        kind: "spatial_shader_2d",
        trait: params.trait === "color" ? "color" : "dimmer",
        op: params.op,
        shader: params.shader,
        palette_ref: paletteRef,
        rate_beats: useBeats ? params.rateBeats : null,
        speed_hz: useHz ? params.speedHz : null,
        rate_cycles: !useHz && !useBeats ? spatialRateCycles : null,
        phase_offset: params.phaseOffset ?? 0,
        spatial_freq: params.spatialFreq,
        color_width: params.colorWidth,
        gradient: params.gradient,
        grayscale: params.grayscale,
        transform: params.transform ? params.transform : null,
        inline_colors: params.inlineColors.length > 0 ? params.inlineColors : undefined,
        value_stops: params.valueStops.length > 0 ? params.valueStops : undefined,
        direction_deg: params.directionDeg,
        center_x: params.centerX,
        center_y: params.centerY,
        ...(params.boxHalfX != null ? { box_half_x: params.boxHalfX } : {}),
        ...(params.boxHalfY != null ? { box_half_y: params.boxHalfY } : {}),
      };
    case "scene_sequence":
      return {
        kind: "scene_sequence",
        playback_mode: params.sequencePlaybackMode ?? "loop",
        steps: params.sequenceSteps ?? [],
        ...(params.sequenceRandomNextScene ? { random_next_scene: true } : {}),
        ...(params.sequenceClearColorMixOnGo
          ? { clear_color_mix_on_go: true }
          : {}),
      };
    case "motion_2d":
      return {
        kind: "motion_2d",
        op: params.op,
        shape: params.motionShape ?? "circle",
        center_pan: params.motionCenterPan ?? 0.5,
        center_tilt: params.motionCenterTilt ?? 0.5,
        pan_amplitude: params.motionPanAmp ?? 0.25,
        tilt_amplitude: params.motionTiltAmp ?? 0.2,
        rate_beats: useBeats ? params.rateBeats : null,
        speed_hz: useHz ? params.speedHz : null,
        rate_cycles: !useHz && !useBeats ? rateCycles : null,
        phase_deg: params.phaseDeg,
        phase_spread_deg: params.phaseSpreadDeg,
        lissajous_ratio_x: params.motionLissajousX ?? 2,
        lissajous_ratio_y: params.motionLissajousY ?? 3,
        lissajous_phase_deg: params.motionLissajousPhaseDeg ?? 90,
        palette_ref: paletteRef,
        order: params.order,
      };
    case "strobe":
      return {
        kind: "strobe",
        op: params.op,
        mode: params.strobeMode ?? "sync",
        hardware_shutter: params.strobeHardware ?? false,
        rate_hz: params.strobeRateHz ?? 8,
        rate_beats: null,
        duty: params.strobeDuty ?? 0.25,
        amplitude: params.amplitude,
        flash_color_hex: params.strobeFlashColor || null,
        order: params.order,
      };
    case "audio_meter":
      return {
        kind: "audio_meter",
        op: params.op,
        source: params.audioSource ?? "bass",
        color_mode: params.audioColorMode ?? "classic_vu",
        color_hex: params.audioColorHex || null,
        palette_ref: paletteRef,
        sensitivity: params.audioSensitivity ?? 1,
        peak_hold: params.audioPeakHold ?? true,
        studio_preview: params.audioStudioPreview ?? false,
        order: params.order,
      };
    case "step_phaser":
      return {
        kind: "step_phaser",
        op: params.op,
        rate_beats: useBeats ? params.rateBeats : null,
        speed_hz: useHz ? params.speedHz : null,
        rate_cycles: !useHz && !useBeats ? rateCycles : null,
        phase_deg: params.phaseDeg,
        phase_spread_deg: params.phaseSpreadDeg,
        order: params.order,
        steps: params.phaserSteps ?? [],
      };
    case "scene_stack":
      return {
        kind: "scene_stack",
        entries: params.stackEntries ?? [],
        ...(params.stackInlineOverrides && params.stackInlineOverrides.length > 0
          ? { inline_overrides: params.stackInlineOverrides }
          : {}),
      };
  }
}
