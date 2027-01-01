import { useEffect,useRef } from "react";
import {
type DurationUnit,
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
import {
buildElementFromForm,
type GeneratorKind,
isStaticDockElement
} from "./sceneFxHelpers";
import type { SceneFxStateApi } from "./useSceneFxState";

export function useSceneFxSync(state: SceneFxStateApi) {
  const {
    setFxName,
    showState,
    upsertFxBlock,
    upsertScene,
    setActiveShaderGizmoBlockId,
    setFxPickerMode,
    setFxAppendMode,
    activeElementIdx,
    setActiveElementIdx,
    fxTargetGroup,
    setFxTargetGroup,
    fxDurationBeats,
    setFxDurationBeats,
    fxLoop,
    setFxLoop,
    fxKind,
    setFxKind,
    fxTrait,
    setFxTrait,
    fxOp,
    setFxOp,
    fxKindTag,
    setFxKindTag,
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
    fxPhaseOffset,
    setFxPhaseOffset,
    lastNonZeroRateRef,
    fxRateBeats,
    setFxRateBeats,
    fxSpeedHz,
    setFxSpeedHz,
    fxPhaseDeg,
    setFxPhaseDeg,
    fxPhaseSpreadDeg,
    setFxPhaseSpreadDeg,
    fxDuty,
    setFxDuty,
    fxStepBeats,
    setFxStepBeats,
    fxOneWay,
    setFxOneWay,
    fxPixelsOn,
    setFxPixelsOn,
    fxActiveRatio,
    setFxActiveRatio,
    fxFade,
    setFxFade,
    fxChaseColorHex,
    setFxChaseColorHex,
    fxBgColorHex,
    setFxBgColorHex,
    fxChaseColors,
    setFxChaseColors,
    fxChaseColorMode,
    setFxChaseColorMode,
    fxLeadFade,
    setFxLeadFade,
    fxTailFade,
    setFxTailFade,
    fxStrobeMode,
    setFxStrobeMode,
    fxStrobeHardware,
    setFxStrobeHardware,
    fxStrobeRateHz,
    setFxStrobeRateHz,
    fxStrobeDuty,
    setFxStrobeDuty,
    fxStrobeFlashColor,
    setFxStrobeFlashColor,
    fxAudioSource,
    setFxAudioSource,
    fxAudioColorMode,
    setFxAudioColorMode,
    fxAudioColorHex,
    setFxAudioColorHex,
    fxAudioSensitivity,
    setFxAudioSensitivity,
    fxAudioPeakHold,
    setFxAudioPeakHold,
    fxAudioStudioPreview,
    setFxAudioStudioPreview,
    fxPhaserSteps,
    setFxPhaserSteps,
    setSelectedPhaserStepIdx,
    fxStackEntries,
    setFxStackEntries,
    fxStackInlineOverrides,
    setFxStackInlineOverrides,
    fxShader,
    setFxShader,
    fxSpatialFreq,
    setFxSpatialFreq,
    fxDirectionDeg,
    setFxDirectionDeg,
    fxCenterX,
    setFxCenterX,
    fxCenterY,
    setFxCenterY,
    fxPaletteRef,
    setFxPaletteRef,
    fxInlineColors,
    setFxInlineColors,
    fxValueStops,
    setFxValueStops,
    setSelectedValueStopIdx,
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
    fxStaticStart,
    setFxStaticStart,
    fxStaticEnd,
    setFxStaticEnd,
    fxOrder,
    setFxOrder,
    fxSeqPlaybackMode,
    setFxSeqPlaybackMode,
    fxSeqRandomNextScene,
    setFxSeqRandomNextScene,
    fxSeqClearColorMixOnGo,
    setFxSeqClearColorMixOnGo,
    fxSeqSteps,
    setFxSeqSteps,
    setSeqDropNotice,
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
    selectedScene,
    selectedScenePrimaryBlock,
    proceduralElements,
  } = state;

  const loadElementIntoEditor = (blk: FxBlockDef, procElemIdx: number) => {
    setFxName(blk.name);
    setFxTargetGroup(blk.target_group ?? "all");
    setFxDurationBeats(blk.duration_beats);
    setFxLoop(blk.loop_block);
    const procEls = blk.elements.filter((el) => !isStaticDockElement(el));
    if (procEls.length === 0) return;
    const clampedIdx = Math.max(0, Math.min(procElemIdx, procEls.length - 1));
    const el = procEls[clampedIdx];
    if (!el) return;
    setFxKind(el.kind);
    if (el.kind === "scene_sequence") {
      setFxSeqPlaybackMode(el.playback_mode ?? "loop");
      setFxSeqRandomNextScene(Boolean(el.random_next_scene));
      setFxSeqClearColorMixOnGo(Boolean(el.clear_color_mix_on_go));
      setFxSeqSteps(el.steps ?? []);
      setSeqDropNotice(null);
      return;
    }
    if (el.kind === "motion_2d") {
      setFxOp(el.op);
      setFxMotionShape(el.shape);
      setFxMotionCenterPan(el.center_pan);
      setFxMotionCenterTilt(el.center_tilt);
      setFxMotionPanAmp(el.pan_amplitude);
      setFxMotionTiltAmp(el.tilt_amplitude);
      setFxMotionLissajousX(el.lissajous_ratio_x ?? 2);
      setFxMotionLissajousY(el.lissajous_ratio_y ?? 3);
      setFxMotionLissajousPhaseDeg(el.lissajous_phase_deg ?? 90);
      setFxPhaseDeg(el.phase_deg ?? 0);
      setFxPhaseSpreadDeg(el.phase_spread_deg);
      setFxPaletteRef(el.palette_ref ?? "");
      setFxOrder(el.order ?? "linear");
      if (el.speed_hz && el.speed_hz > 0) {
        setFxTimingMode("hz");
        setFxSpeedHz(el.speed_hz);
        setFxRateCycles(el.rate_cycles ?? 1);
      } else if (el.rate_beats && el.rate_beats > 0) {
        setFxTimingMode("beats");
        setFxRateBeats(el.rate_beats);
        setFxRateCycles(el.rate_cycles ?? 1);
      } else {
        setFxTimingMode("cycles");
        setFxRateCycles(el.rate_cycles ?? 1);
      }
      return;
    }
    if (el.kind === "strobe") {
      setFxOp(el.op);
      setFxStrobeMode(el.mode === "async_random" ? "async_random" : "sync");
      setFxStrobeHardware(Boolean(el.hardware_shutter));
      setFxStrobeRateHz(el.rate_hz ?? 8);
      setFxStrobeDuty(el.duty ?? 0.25);
      setFxAmplitude(el.amplitude ?? 1);
      setFxStrobeFlashColor(el.flash_color_hex ?? "");
      if (el.order) setFxOrder(el.order);
      setActiveShaderGizmoBlockId(null);
      return;
    }
    if (el.kind === "audio_meter") {
      setFxOp(el.op);
      setFxAudioSource(el.source ?? "bass");
      setFxAudioColorMode(el.color_mode ?? "classic_vu");
      setFxAudioColorHex(el.color_hex ?? "#00FF88");
      if (el.palette_ref) setFxPaletteRef(el.palette_ref);
      setFxAudioSensitivity(el.sensitivity ?? 1);
      setFxAudioPeakHold(el.peak_hold ?? true);
      setFxAudioStudioPreview(Boolean(el.studio_preview));
      setFxOrder(el.order ?? "linear");
      setActiveShaderGizmoBlockId(null);
      return;
    }
    if (el.kind === "step_phaser") {
      setFxOp(el.op);
      setFxPhaseDeg(el.phase_deg ?? 0);
      setFxPhaseSpreadDeg(el.phase_spread_deg ?? 0);
      setFxOrder(el.order ?? "linear");
      setFxPhaserSteps(el.steps ?? []);
      setSelectedPhaserStepIdx(0);
      if (el.speed_hz && el.speed_hz > 0) {
        setFxTimingMode("hz");
        setFxSpeedHz(el.speed_hz);
        setFxRateCycles(el.rate_cycles ?? 1);
      } else if (el.rate_beats && el.rate_beats > 0) {
        setFxTimingMode("beats");
        setFxRateBeats(el.rate_beats);
        setFxRateCycles(el.rate_cycles ?? 1);
      } else {
        setFxTimingMode("cycles");
        setFxRateCycles(el.rate_cycles ?? 1);
      }
      setActiveShaderGizmoBlockId(null);
      return;
    }
    if (el.kind === "scene_stack") {
      setFxStackEntries(el.entries ?? []);
      setFxStackInlineOverrides(el.inline_overrides ?? []);
      setActiveShaderGizmoBlockId(null);
      return;
    }
    setFxTrait(el.trait);
    setFxOp(el.op);
    if (el.palette_ref) {
      setFxPaletteRef(el.palette_ref);
      const pal = showState.color_palettes.find((p) => p.id === el.palette_ref);
      if (pal) {
        setFxInlineColors(pal.colors ?? [pal.hex_start, pal.hex_end]);
      }
    }
    if (el.kind === "curve_1d") {
      setFxKindTag(el.fx_kind_tag ?? (el.trait === "color" ? "color_fx" : "curve_fx"));
      setFxWaveform(el.waveform);
      setFxAmplitude(el.amplitude);
      setFxOffset(el.offset);
      setFxPhaseDeg(el.phase_deg ?? 0);
      setFxPhaseSpreadDeg(el.phase_spread_deg);
      setFxDuty(el.duty ?? 0.5);
      setFxGrayscale(el.grayscale ?? false);
      setFxColorWidth(el.color_width ?? 1);
      setFxGradient(el.gradient ?? 1);
      setFxAngleDeg(el.angle_deg ?? 0);
      if (el.inline_colors && el.inline_colors.length > 0) {
        setFxInlineColors(el.inline_colors);
      }
      if (el.value_stops && el.value_stops.length > 0) {
        setFxValueStops(el.value_stops);
        setSelectedValueStopIdx(0);
      } else if (el.fx_kind_tag === "value_fx") {
        setFxValueStops([1, 0.5, 0]);
        setSelectedValueStopIdx(0);
      }
      if (el.speed_hz && el.speed_hz > 0) {
        setFxTimingMode("hz");
        setFxSpeedHz(el.speed_hz);
        setFxRateCycles(el.rate_cycles ?? 1);
      } else if (el.rate_beats && el.rate_beats > 0) {
        setFxTimingMode("beats");
        setFxRateBeats(el.rate_beats);
        setFxRateCycles(el.rate_cycles ?? 1);
      } else {
        setFxTimingMode("cycles");
        setFxRateCycles(el.rate_cycles ?? 1);
      }
      if (el.order) setFxOrder(el.order);
    } else if (el.kind === "step_chase") {
      setFxKindTag(null);
      setFxOneWay(el.one_way ?? true);
      setFxPixelsOn(el.pixels_on ?? 1);
      setFxActiveRatio(el.active_ratio ?? 0.25);
      setFxFade(el.fade ?? 0);
      setFxChaseColorHex(el.chase_color_hex ?? "");
      setFxBgColorHex(el.bg_color_hex ?? "");
      setFxChaseColors(el.chase_colors ?? []);
      setFxChaseColorMode(el.color_mode ?? "cycle");
      setFxLeadFade(el.lead_fade ?? null);
      setFxTailFade(el.tail_fade ?? null);
      setFxAmplitude(el.amplitude);
      if (el.speed_hz && el.speed_hz > 0) {
        setFxTimingMode("hz");
        setFxSpeedHz(el.speed_hz);
        setFxRateCycles(el.rate_cycles ?? 1);
      } else if (el.step_beats && el.step_beats > 0) {
        setFxTimingMode("beats");
        setFxStepBeats(el.step_beats);
        setFxRateCycles(el.rate_cycles ?? 1);
      } else {
        setFxTimingMode("cycles");
        setFxRateCycles(el.rate_cycles ?? 1);
      }
      if (el.order) setFxOrder(el.order);
    } else if (el.kind === "spatial_shader_2d") {
      setFxKindTag(null);
      setFxShader(el.shader);
      setFxSpatialFreq(el.spatial_freq);
      setFxColorWidth(el.color_width ?? 1);
      setFxGradient(el.gradient ?? 1);
      setFxGrayscale(el.grayscale ?? false);
      setFxTransform(el.transform ?? "");
      setFxDirectionDeg(el.direction_deg);
      setFxCenterX(el.center_x);
      setFxCenterY(el.center_y);
      setFxPhaseOffset(el.phase_offset ?? 0);
      if ((el.rate_cycles ?? 1) > 0) {
        lastNonZeroRateRef.current = el.rate_cycles ?? 1;
      }
      if (el.inline_colors && el.inline_colors.length > 0) {
        setFxInlineColors(el.inline_colors);
      }
      if (el.value_stops && el.value_stops.length > 0) {
        setFxValueStops(el.value_stops);
        setSelectedValueStopIdx(0);
      } else {
        setFxValueStops([1, 0]);
        setSelectedValueStopIdx(0);
      }
      if (el.speed_hz && el.speed_hz > 0) {
        setFxTimingMode("hz");
        setFxSpeedHz(el.speed_hz);
        setFxRateCycles(el.rate_cycles ?? 1);
      } else if (el.rate_beats && el.rate_beats > 0) {
        setFxTimingMode("beats");
        setFxRateBeats(el.rate_beats);
        setFxRateCycles(el.rate_cycles ?? 1);
      } else {
        setFxTimingMode("cycles");
        setFxRateCycles(el.rate_cycles ?? 1);
      }
      setActiveShaderGizmoBlockId(blk.id);
    } else if (el.kind === "static_trait") {
      setFxStaticStart(el.value_start ?? 0);
      setFxStaticEnd(el.value_end ?? 1);
      if (el.order) setFxOrder(el.order);
      setActiveShaderGizmoBlockId(null);
    } else {
      setActiveShaderGizmoBlockId(null);
    }
  };

  const selectedPrimaryBlockId = selectedScenePrimaryBlock?.id ?? null;
  const prevSceneIdRef = useRef<string | null>(selectedScene?.id ?? null);
  useEffect(() => {
    const nextSceneId = selectedScene?.id ?? null;
    const sceneChanged = prevSceneIdRef.current !== nextSceneId;
    prevSceneIdRef.current = nextSceneId;
    const procEls = (selectedScenePrimaryBlock?.elements ?? []).filter(
      (el) => !isStaticDockElement(el),
    );
    if (procEls.length === 0) {
      setFxTargetGroup(
        selectedScene?.target_group?.trim() ||
          selectedScenePrimaryBlock?.target_group?.trim() ||
          "all",
      );
      setActiveShaderGizmoBlockId(null);
      setActiveElementIdx(0);
      setFxPickerMode(true);
    } else if (selectedScenePrimaryBlock) {
      const clamped = sceneChanged
        ? 0
        : Math.min(activeElementIdx, procEls.length - 1);
      setActiveElementIdx(clamped);
      loadElementIntoEditor(selectedScenePrimaryBlock, clamped);
      if (sceneChanged) {
        setFxPickerMode(false);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedScene?.id, selectedPrimaryBlockId]);

  const activeProcMotionEl = proceduralElements[activeElementIdx];
  const activeMotionCenterPan =
    activeProcMotionEl?.kind === "motion_2d"
      ? activeProcMotionEl.center_pan
      : null;
  const activeMotionCenterTilt =
    activeProcMotionEl?.kind === "motion_2d"
      ? activeProcMotionEl.center_tilt
      : null;
  useEffect(() => {
    if (
      activeMotionCenterPan !== null &&
      activeMotionCenterPan !== fxMotionCenterPan
    ) {
      setFxMotionCenterPan(activeMotionCenterPan);
    }
    if (
      activeMotionCenterTilt !== null &&
      activeMotionCenterTilt !== fxMotionCenterTilt
    ) {
      setFxMotionCenterTilt(activeMotionCenterTilt);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeMotionCenterPan, activeMotionCenterTilt]);

  type FxParamOverrides = Partial<{
    kind: GeneratorKind;
    trait: string;
    op: MergeOp;
    fxKindTag: FxKindTag | null;
    waveform: Waveform1D;
    amplitude: number;
    offset: number;
    timingMode: "cycles" | "beats" | "hz";
    rateCycles: number;
    phaseOffset: number;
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
    shader: Shader2DKind;
    spatialFreq: number;
    directionDeg: number;
    centerX: number;
    centerY: number;
    boxHalfX: number | null;
    boxHalfY: number | null;
    paletteRef: string;
    inlineColors: string[];
    valueStops: number[];
    grayscale: boolean;
    colorWidth: number;
    gradient: number;
    angleDeg: number;
    transform: string;
    staticStart: number;
    staticEnd: number;
    order: OrderRuleStr;
    targetGroup: string;
    durationBeats: number;
    loopBlock: boolean;
    chaseColorHex: string | null;
    bgColorHex: string | null;
    chaseColors: string[];
    chaseColorMode: string | null;
    leadFade: number | null;
    tailFade: number | null;
    sequencePlaybackMode: SequencePlaybackMode;
    sequenceSteps: SceneSequenceStepDef[];
    sequenceRandomNextScene: boolean;
    sequenceClearColorMixOnGo: boolean;
    motionShape: MotionShape2D;
    motionCenterPan: number;
    motionCenterTilt: number;
    motionPanAmp: number;
    motionTiltAmp: number;
    motionLissajousX: number;
    motionLissajousY: number;
    motionLissajousPhaseDeg: number;
    strobeMode: "sync" | "async_random";
    strobeHardware: boolean;
    strobeRateHz: number;
    strobeDuty: number;
    strobeFlashColor: string | null;
    audioSource: string;
    audioColorMode: string;
    audioColorHex: string | null;
    audioSensitivity: number;
    audioPeakHold: boolean;
    audioStudioPreview: boolean;
    phaserSteps: StepPhaserStepDef[];
    stackEntries: SceneStackEntryDef[];
    stackInlineOverrides: FxElementDef[];
  }>;

  const getSceneBlockDurationFields = (sc: SceneDef, fallbackBeats: number) => {
    const unit: DurationUnit = sc.duration_unit ?? "beats";
    const val = Math.max(0.05, sc.duration_value ?? fallbackBeats ?? 4);
    return {
      duration_beats: unit === "beats" ? val : Math.max(0.25, fallbackBeats),
      duration_sec: unit === "seconds" ? val : null,
    };
  };

  // Keep local gizmo spatial state synchronized when FixtureGrid2D drags/rotates/scales the gizmo
  const liveShaderEl = selectedScenePrimaryBlock?.elements.find(
    (el): el is Extract<FxElementDef, { kind: "spatial_shader_2d" }> =>
      el.kind === "spatial_shader_2d",
  );
  useEffect(() => {
    if (!liveShaderEl) return;
    setFxCenterX(liveShaderEl.center_x);
    setFxCenterY(liveShaderEl.center_y);
    setFxDirectionDeg(liveShaderEl.direction_deg);
    setFxSpatialFreq(liveShaderEl.spatial_freq);
  }, [
    liveShaderEl?.center_x,
    liveShaderEl?.center_y,
    liveShaderEl?.direction_deg,
    liveShaderEl?.spatial_freq,
  ]);

  const syncSelectedSceneBlock = async (
    overrides: FxParamOverrides,
    targetProcIndex = activeElementIdx,
  ) => {
    if (!selectedScene) return;
    const liveProc = selectedScenePrimaryBlock?.elements.filter(
      (el) => !isStaticDockElement(el),
    );
    const liveEl = liveProc?.[targetProcIndex];
    const liveSpatial =
      liveEl && liveEl.kind === "spatial_shader_2d" ? liveEl : null;
    const snap = {
      kind: overrides.kind ?? fxKind,
      trait: overrides.trait ?? fxTrait,
      op: overrides.op ?? fxOp,
      fxKindTag:
        overrides.fxKindTag !== undefined ? overrides.fxKindTag : fxKindTag,
      waveform: overrides.waveform ?? fxWaveform,
      amplitude: overrides.amplitude ?? fxAmplitude,
      offset: overrides.offset ?? fxOffset,
      timingMode: overrides.timingMode ?? fxTimingMode,
      rateCycles: overrides.rateCycles ?? fxRateCycles,
      phaseOffset: overrides.phaseOffset ?? fxPhaseOffset,
      rateBeats: overrides.rateBeats ?? fxRateBeats,
      speedHz: overrides.speedHz ?? fxSpeedHz,
      phaseDeg: overrides.phaseDeg ?? fxPhaseDeg,
      phaseSpreadDeg: overrides.phaseSpreadDeg ?? fxPhaseSpreadDeg,
      duty: overrides.duty ?? fxDuty,
      stepBeats: overrides.stepBeats ?? fxStepBeats,
      oneWay: overrides.oneWay !== undefined ? overrides.oneWay : fxOneWay,
      pixelsOn: overrides.pixelsOn ?? fxPixelsOn,
      activeRatio: overrides.activeRatio ?? fxActiveRatio,
      fade: overrides.fade ?? fxFade,
      chaseColorHex:
        overrides.chaseColorHex !== undefined
          ? overrides.chaseColorHex
          : fxChaseColorHex || null,
      bgColorHex:
        overrides.bgColorHex !== undefined
          ? overrides.bgColorHex
          : fxBgColorHex || null,
      chaseColors:
        overrides.chaseColors !== undefined
          ? overrides.chaseColors
          : fxChaseColors,
      chaseColorMode:
        overrides.chaseColorMode !== undefined
          ? overrides.chaseColorMode
          : fxChaseColorMode,
      leadFade:
        overrides.leadFade !== undefined ? overrides.leadFade : fxLeadFade,
      tailFade:
        overrides.tailFade !== undefined ? overrides.tailFade : fxTailFade,
      shader: overrides.shader ?? fxShader,
      spatialFreq:
        overrides.spatialFreq ?? liveSpatial?.spatial_freq ?? fxSpatialFreq,
      directionDeg:
        overrides.directionDeg ?? liveSpatial?.direction_deg ?? fxDirectionDeg,
      centerX: overrides.centerX ?? liveSpatial?.center_x ?? fxCenterX,
      centerY: overrides.centerY ?? liveSpatial?.center_y ?? fxCenterY,
      boxHalfX:
        overrides.boxHalfX !== undefined
          ? overrides.boxHalfX
          : (liveSpatial?.box_half_x ?? null),
      boxHalfY:
        overrides.boxHalfY !== undefined
          ? overrides.boxHalfY
          : (liveSpatial?.box_half_y ?? null),
      paletteRef:
        overrides.paletteRef !== undefined
          ? overrides.paletteRef
          : fxPaletteRef,
      inlineColors:
        overrides.inlineColors !== undefined
          ? overrides.inlineColors
          : fxInlineColors,
      valueStops:
        overrides.valueStops !== undefined
          ? overrides.valueStops
          : fxValueStops,
      grayscale:
        overrides.grayscale !== undefined ? overrides.grayscale : fxGrayscale,
      colorWidth: overrides.colorWidth ?? fxColorWidth,
      gradient: overrides.gradient ?? fxGradient,
      angleDeg: overrides.angleDeg ?? fxAngleDeg,
      transform:
        overrides.transform !== undefined ? overrides.transform : fxTransform,
      staticStart: overrides.staticStart ?? fxStaticStart,
      staticEnd: overrides.staticEnd ?? fxStaticEnd,
      order: overrides.order ?? fxOrder,
      targetGroup: overrides.targetGroup ?? fxTargetGroup,
      durationBeats: overrides.durationBeats ?? fxDurationBeats,
      loopBlock:
        overrides.loopBlock !== undefined ? overrides.loopBlock : fxLoop,
      sequencePlaybackMode:
        overrides.sequencePlaybackMode ?? fxSeqPlaybackMode,
      sequenceSteps: overrides.sequenceSteps ?? fxSeqSteps,
      sequenceRandomNextScene:
        overrides.sequenceRandomNextScene ?? fxSeqRandomNextScene,
      sequenceClearColorMixOnGo:
        overrides.sequenceClearColorMixOnGo ?? fxSeqClearColorMixOnGo,
      motionShape: overrides.motionShape ?? fxMotionShape,
      motionCenterPan: overrides.motionCenterPan ?? fxMotionCenterPan,
      motionCenterTilt: overrides.motionCenterTilt ?? fxMotionCenterTilt,
      motionPanAmp: overrides.motionPanAmp ?? fxMotionPanAmp,
      motionTiltAmp: overrides.motionTiltAmp ?? fxMotionTiltAmp,
      motionLissajousX: overrides.motionLissajousX ?? fxMotionLissajousX,
      motionLissajousY: overrides.motionLissajousY ?? fxMotionLissajousY,
      motionLissajousPhaseDeg:
        overrides.motionLissajousPhaseDeg ?? fxMotionLissajousPhaseDeg,
      strobeMode: overrides.strobeMode ?? fxStrobeMode,
      strobeHardware:
        overrides.strobeHardware !== undefined
          ? overrides.strobeHardware
          : fxStrobeHardware,
      strobeRateHz: overrides.strobeRateHz ?? fxStrobeRateHz,
      strobeDuty: overrides.strobeDuty ?? fxStrobeDuty,
      strobeFlashColor:
        overrides.strobeFlashColor !== undefined
          ? overrides.strobeFlashColor
          : fxStrobeFlashColor || null,
      audioSource: overrides.audioSource ?? fxAudioSource,
      audioColorMode: overrides.audioColorMode ?? fxAudioColorMode,
      audioColorHex:
        overrides.audioColorHex !== undefined
          ? overrides.audioColorHex
          : fxAudioColorHex || null,
      audioSensitivity: overrides.audioSensitivity ?? fxAudioSensitivity,
      audioPeakHold:
        overrides.audioPeakHold !== undefined
          ? overrides.audioPeakHold
          : fxAudioPeakHold,
      audioStudioPreview:
        overrides.audioStudioPreview !== undefined
          ? overrides.audioStudioPreview
          : fxAudioStudioPreview,
      phaserSteps: overrides.phaserSteps ?? fxPhaserSteps,
      stackEntries: overrides.stackEntries ?? fxStackEntries,
      stackInlineOverrides:
        overrides.stackInlineOverrides ?? fxStackInlineOverrides,
    };

    const isColorTarget = snap.trait === "color";
    const keepPaletteRef =
      isColorTarget ||
      snap.kind === "static_trait" ||
      snap.kind === "motion_2d" ||
      snap.kind === "step_chase" ||
      (snap.kind === "audio_meter" && snap.audioColorMode === "palette");
    const element = buildElementFromForm({
      ...snap,
      paletteRef: keepPaletteRef ? snap.paletteRef : "",
      inlineColors: isColorTarget ? snap.inlineColors : [],
      valueStops: !isColorTarget ? snap.valueStops : [],
    });

    const targetBlockId =
      selectedScenePrimaryBlock?.id ?? `blk_scene_${selectedScene.id}`;
    const blockName =
      selectedScenePrimaryBlock?.name ?? `${selectedScene.name} Look`;

    const existingStatic = (selectedScenePrimaryBlock?.elements ?? []).filter(
      isStaticDockElement,
    );
    const existingProc = (selectedScenePrimaryBlock?.elements ?? []).filter(
      (el) => !isStaticDockElement(el),
    );
    const nextProc =
      existingProc.length === 0
        ? [element]
        : existingProc.map((el, i) => (i === targetProcIndex ? element : el));
    const nextElements = [...existingStatic, ...nextProc];

    const durFields = getSceneBlockDurationFields(
      selectedScene,
      snap.durationBeats,
    );

    await upsertFxBlock({
      id: targetBlockId,
      name: blockName,
      target_group: snap.targetGroup,
      duration_beats: durFields.duration_beats,
      duration_sec: durFields.duration_sec,
      loop_block: snap.loopBlock,
      elements: nextElements,
    });

    if (!selectedScene.block_refs.includes(targetBlockId)) {
      await upsertScene({
        ...selectedScene,
        block_refs: [targetBlockId],
      });
    }
  };

  const addFxElementToScene = async (element: FxElementDef) => {
    if (!selectedScene) return;
    const targetBlockId =
      selectedScenePrimaryBlock?.id ?? `blk_scene_${selectedScene.id}`;
    const blockName =
      selectedScenePrimaryBlock?.name ?? `${selectedScene.name} Look`;
    const prevStatic = (selectedScenePrimaryBlock?.elements ?? []).filter(
      isStaticDockElement,
    );
    const prevProc = (selectedScenePrimaryBlock?.elements ?? []).filter(
      (el) => !isStaticDockElement(el),
    );
    const nextProc = [...prevProc, element];
    const nextProcIdx = nextProc.length - 1;
    const durFields = getSceneBlockDurationFields(selectedScene, fxDurationBeats);
    const updatedBlk: FxBlockDef = {
      id: targetBlockId,
      name: blockName,
      target_group: fxTargetGroup,
      duration_beats: durFields.duration_beats,
      duration_sec: durFields.duration_sec,
      loop_block: fxLoop,
      elements: [...prevStatic, ...nextProc],
    };
    await upsertFxBlock(updatedBlk);
    if (!selectedScene.block_refs.includes(targetBlockId)) {
      await upsertScene({
        ...selectedScene,
        block_refs: [targetBlockId],
      });
    }
    setActiveElementIdx(nextProcIdx);
    loadElementIntoEditor(updatedBlk, nextProcIdx);
    setFxPickerMode(false);
    setFxAppendMode(false);
  };

  const removeActiveFxElement = async (targetIdx?: number) => {
    if (!selectedScene || !selectedScenePrimaryBlock) return;
    const prevStatic = selectedScenePrimaryBlock.elements.filter(
      isStaticDockElement,
    );
    const prevProc = selectedScenePrimaryBlock.elements.filter(
      (el) => !isStaticDockElement(el),
    );
    if (prevProc.length === 0) return;
    const baseIdx = targetIdx ?? activeElementIdx;
    const safeIdx = Math.max(0, Math.min(baseIdx, prevProc.length - 1));
    const nextProc = prevProc.filter((_, i) => i !== safeIdx);
    const updatedBlk: FxBlockDef = {
      ...selectedScenePrimaryBlock,
      elements: [...prevStatic, ...nextProc],
    };
    await upsertFxBlock(updatedBlk);
    if (nextProc.length === 0) {
      setActiveShaderGizmoBlockId(null);
      setFxAppendMode(false);
      setFxPickerMode(true);
      setActiveElementIdx(0);
    } else {
      const nextIdx = Math.min(safeIdx, nextProc.length - 1);
      setActiveElementIdx(nextIdx);
      loadElementIntoEditor(updatedBlk, nextIdx);
    }
  };

  const moveActiveFxElement = async (delta: -1 | 1, fromIdx?: number) => {
    if (!selectedScenePrimaryBlock) return;
    const prevStatic = selectedScenePrimaryBlock.elements.filter(
      isStaticDockElement,
    );
    const prevProc = selectedScenePrimaryBlock.elements.filter(
      (el) => !isStaticDockElement(el),
    );
    const srcIdx = fromIdx ?? activeElementIdx;
    const target = srcIdx + delta;
    if (target < 0 || target >= prevProc.length) return;
    const [item] = prevProc.splice(srcIdx, 1);
    prevProc.splice(target, 0, item);
    const updatedBlk: FxBlockDef = {
      ...selectedScenePrimaryBlock,
      elements: [...prevStatic, ...prevProc],
    };
    await upsertFxBlock(updatedBlk);
    setActiveElementIdx(target);
    loadElementIntoEditor(updatedBlk, target);
  };


  return {
    loadElementIntoEditor,
    selectedPrimaryBlockId,
    prevSceneIdRef,
    activeProcMotionEl,
    activeMotionCenterPan,
    activeMotionCenterTilt,
    getSceneBlockDurationFields,
    liveShaderEl,
    syncSelectedSceneBlock,
    addFxElementToScene,
    removeActiveFxElement,
    moveActiveFxElement,
  };
}

export type SceneFxSyncApi = ReturnType<typeof useSceneFxSync>;
