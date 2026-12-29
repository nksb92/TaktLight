import {
  Activity,
  ArrowDown,
  ArrowUp,
  AudioWaveform,
  BarChart3,
  ChevronDown,
  Copy,
  Crosshair,
  Layers,
  Lightbulb,
  Link2,
  ListOrdered,
  Orbit,
  Palette,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Settings,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { startScenePointerDrag } from "../lib/sceneDrag";
import { extractDroppedAudioPaths } from "../lib/timelineLogic";
import { decodeAudioFile } from "../lib/audioEngine";
import type { MotionShape2D } from "../lib/movingHeadLogic";
import {
  amplitudeOffsetToRangePct,
  buildCurve1DSvgPreview,
  buildStepChasePreviewBlocks,
  computeSceneSequenceDurationSec,
  computeTargetGizmoBounds,
  DEFAULT_COLOR_PALETTES,
  type DurationUnit,
  type FxBlockDef,
  type FxElementDef,
  type FxKindTag,
  linearRgbToSrgbHex,
  type MergeOp,
  type SceneStackEntryDef,
  snapSoftwareStrobeHz,
  type StepPhaserStepDef,
  patternScaleToSpatialFreq,
  rangePctToAmplitudeOffset,
  sampleOklabStopsLinear,
  sampleValueStops,
  type SceneDef,
  type SceneSequenceStepDef,
  type SequencePlaybackMode,
  type Shader2DKind,
  spatialFreqToPatternScale,
  type Waveform1D,
} from "../lib/mixerLogic";
import { expandTargetRange, type OrderRuleStr } from "../lib/patchLogic";
import {
  ENERGY_TIERS,
  type EnergyTier,
  formatEnergyTierShortLabel,
  formatMidiBindingSummary,
} from "../lib/liveControlLogic";
import { DEFAULT_STUDIO_LAYOUT, useTaktStore } from "../store/useTaktStore";

const BANK_ENERGY_BADGE: Record<EnergyTier, string> = {
  silence: "bg-ink border-steel text-fog",
  low: "bg-cobalt/25 border-cobalt text-frost",
  medium: "bg-plum/25 border-plum text-frost",
  high: "bg-ember/25 border-ember text-frost",
};
const BANK_COLOR_ROLE_BADGE =
  "bg-pink-500/20 border-pink-400 text-frost";
import { ConfirmModal } from "./ConfirmModal";
import { HelpTooltip } from "./HelpTooltip";
import { SplitHandle } from "./SplitHandle";
import { Switch } from "./Switch";

const BANK_COLOR_PRESETS = [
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
import { ColorPaletteBuilderModal } from "./ColorPaletteBuilderModal";
import { NumericSlider } from "./NumericSlider";
import { TimelineRightInspector } from "./TimelineRightInspector";

type GeneratorKind = FxElementDef["kind"];
type SceneMode = "color" | "color_anim" | "effect";
type DaslightFxSubmenu =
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
type InspectorRailTab = "fx" | "properties" | "settings";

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

function isStaticDockElement(el: FxElementDef): boolean {
  return (
    el.kind === "static_trait" &&
    (el.trait === "dimmer" ||
      el.trait === "master_dimmer" ||
      el.trait === "shutter" ||
      el.trait === "color")
  );
}

function classifyElementSubmenu(el: FxElementDef | undefined): DaslightFxSubmenu {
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

function describeElementShort(el: FxElementDef | undefined): string {
  if (!el) return "BLANK";
  if (el.kind === "static_trait") {
    if (el.trait === "color") return "STATIC COLOR";
    if (el.trait === "shutter") return "SHUTTER";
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

function submenuLabel(submenu: DaslightFxSubmenu): string {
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

function buildElementFromForm(params: {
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
        trait: params.trait === "color" ? "color" : "dimmer",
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

export function SceneAndFxManager({
  hideUndoRedo: _hideUndoRedo = false,
  daslightUpper: _daslightUpper = true,
  liveBuskingMode = false,
  showInspector = true,
}: {
  hideUndoRedo?: boolean;
  daslightUpper?: boolean;
  liveBuskingMode?: boolean;
  showInspector?: boolean;
}) {
  const showState = useTaktStore((s) => s.showState);
  const fixtureDetailsCache = useTaktStore((s) => s.fixtureDetailsCache);
  const activeScenes = useTaktStore((s) => s.activeScenes);
  const liveBpm = useTaktStore((s) => s.liveBpm);
  const compiledCells = useTaktStore((s) => s.compiledCells);
  const selectedSceneId = useTaktStore((s) => s.selectedSceneId);
  const multiSelectedSceneIds = useTaktStore((s) => s.multiSelectedSceneIds);
  const sceneBanks = useTaktStore((s) => s.sceneBanks);
  const stackableBanks = useTaktStore((s) => s.stackableBanks);
  const bankColors = useTaktStore((s) => s.bankColors);
  const bankEnergyTiers = useTaktStore((s) => s.bankEnergyTiers);
  const autopilotColorBanks = useTaktStore((s) => s.autopilotColorBanks);
  const flashSceneIds = useTaktStore((s) => s.flashSceneIds);
  const mappingOverlayMode = useTaktStore((s) => s.mappingOverlayMode);
  const draggingSceneId = useTaktStore((s) => s.draggingSceneId);
  const keyBindings = useTaktStore((s) => s.keyBindings);
  const midiBindings = useTaktStore((s) => s.midiBindings);
  const studioBlindMode = useTaktStore((s) => s.studioBlindMode);
  const setStudioBlindMode = useTaktStore((s) => s.setStudioBlindMode);
  const loadAudioFileFromPath = useTaktStore((s) => s.loadAudioFileFromPath);
  const setClipAudioAnalysis = useTaktStore((s) => s.setClipAudioAnalysis);
  const upsertTimeline = useTaktStore((s) => s.upsertTimeline);
  const derivedMidiBindings = useMemo(() => {
    const map: Record<string, string> = { ...midiBindings };
    for (const m of showState.midi_mappings ?? []) {
      if (m.target.type === "scene_trigger") {
        map[m.target.scene_id] = formatMidiBindingSummary(m);
      }
    }
    return map;
  }, [midiBindings, showState.midi_mappings]);
  const inspectorScrollRef = useRef<HTMLDivElement | null>(null);
  const inspectorScrollTopRef = useRef<number>(0);
  const lastInspectorContextRef = useRef<string>("");

  const upsertFxBlock = useTaktStore((s) => s.upsertFxBlock);
  const upsertScene = useTaktStore((s) => s.upsertScene);
  const deleteScene = useTaktStore((s) => s.deleteScene);
  const triggerScene = useTaktStore((s) => s.triggerScene);
  const releaseScene = useTaktStore((s) => s.releaseScene);
  const releaseBankScenes = useTaktStore((s) => s.releaseBankScenes);
  const selectSceneForEdit = useTaktStore((s) => s.selectSceneForEdit);
  const createQuickSceneInBank = useTaktStore(
    (s) => s.createQuickSceneInBank,
  );
  const convertSceneToTimeline = useTaktStore(
    (s) => s.convertSceneToTimeline,
  );
  const createSceneBank = useTaktStore((s) => s.createSceneBank);
  const reorderSceneBanks = useTaktStore((s) => s.reorderSceneBanks);
  const renameSceneBank = useTaktStore((s) => s.renameSceneBank);
  const deleteSceneBank = useTaktStore((s) => s.deleteSceneBank);
  const toggleBankStackable = useTaktStore((s) => s.toggleBankStackable);
  const setBankColor = useTaktStore((s) => s.setBankColor);
  const setBankAutoPilotRole = useTaktStore((s) => s.setBankAutoPilotRole);
  const duplicateScene = useTaktStore((s) => s.duplicateScene);
  const batchUpdateSelectedScenes = useTaktStore(
    (s) => s.batchUpdateSelectedScenes,
  );
  const toggleSceneFlashMode = useTaktStore((s) => s.toggleSceneFlashMode);
  const makeFxBlockUniqueForScene = useTaktStore(
    (s) => s.makeFxBlockUniqueForScene,
  );
  const setSelectedMappingTarget = useTaktStore(
    (s) => s.setSelectedMappingTarget,
  );
  const setActiveShaderGizmoBlockId = useTaktStore(
    (s) => s.setActiveShaderGizmoBlockId,
  );
  const studioLayout = useTaktStore((s) => s.studioLayout);
  const setStudioLayout = useTaktStore((s) => s.setStudioLayout);
  const selectedFixtureIds = useTaktStore((s) => s.selectedFixtureIds);
  const selectedCellIndices = useTaktStore((s) => s.selectedCellIndices);
  const activeGroupFilterId = useTaktStore((s) => s.activeGroupFilterId);

  // Persisted resizable Studio bank column width (#70)
  const BANK_COL_WIDTH_KEY = "taktlight.studioBankColWidthPx";
  const DEFAULT_BANK_COL_WIDTH_PX = 195;
  const [bankColWidthPx, setBankColWidthPx] = useState<number>(() => {
    try {
      const raw =
        typeof window !== "undefined"
          ? window.localStorage.getItem(BANK_COL_WIDTH_KEY)
          : null;
      const n = raw ? Number(raw) : Number.NaN;
      return Number.isFinite(n)
        ? Math.max(140, Math.min(360, Math.round(n)))
        : DEFAULT_BANK_COL_WIDTH_PX;
    } catch {
      return DEFAULT_BANK_COL_WIDTH_PX;
    }
  });
  const updateBankColWidth = (nextPx: number) => {
    const clamped = Math.max(140, Math.min(360, Math.round(nextPx)));
    setBankColWidthPx(clamped);
    try {
      window.localStorage.setItem(BANK_COL_WIDTH_KEY, String(clamped));
    } catch {
      // ignore storage errors
    }
  };
  useEffect(() => {
    const onReset = () => setBankColWidthPx(DEFAULT_BANK_COL_WIDTH_PX);
    window.addEventListener("taktlight:reset-layout", onReset);
    return () => window.removeEventListener("taktlight:reset-layout", onReset);
  }, []);

  // Bank UI state
  const [selectedBankFilter, setSelectedBankFilter] = useState<string>("all");
  const [paletteBuilderOpen, setPaletteBuilderOpen] = useState<boolean>(false);
  const [renamingBank, setRenamingBank] = useState<string | null>(null);
  const [renameBankValue, setRenameBankValue] = useState("");
  const [draggingBank, setDraggingBank] = useState<string | null>(null);
  const [dragOverBank, setDragOverBank] = useState<string | null>(null);
  const [dragOverSceneBank, setDragOverSceneBank] = useState<string | null>(null);
  const [renamingSceneId, setRenamingSceneId] = useState<string | null>(null);
  const [renameSceneValue, setRenameSceneValue] = useState("");
  const [bankContextMenu, setBankContextMenu] = useState<{
    bank: string;
    x: number;
    y: number;
  } | null>(null);
  const [sceneContextMenu, setSceneContextMenu] = useState<{
    sceneId: string;
    x: number;
    y: number;
  } | null>(null);

  // Right Inspector state (lands on Choice Matrix matching Daslight 5)
  const [inspectorRailTab, setInspectorRailTab] =
    useState<InspectorRailTab>("fx");

  useLayoutEffect(() => {
    const el = inspectorScrollRef.current;
    if (!el) return;
    const ctxKey = `${selectedSceneId ?? ""}:${inspectorRailTab}`;
    if (lastInspectorContextRef.current !== ctxKey) {
      lastInspectorContextRef.current = ctxKey;
      inspectorScrollTopRef.current = 0;
      el.scrollTop = 0;
    } else if (
      inspectorScrollTopRef.current > 0 &&
      el.scrollTop !== inspectorScrollTopRef.current
    ) {
      el.scrollTop = inspectorScrollTopRef.current;
    }
  }, [showState, selectedSceneId, inspectorRailTab]);
  const [fxPickerMode, setFxPickerMode] = useState<boolean>(true);
  const [fxAppendMode, setFxAppendMode] = useState<boolean>(false);
  const [activeElementIdx, setActiveElementIdx] = useState<number>(0);

  // Scene-first Inspector state (syncs to active procedural element in selectedScene's backing block)
  const [, setFxName] = useState("Pulse Wave");
  const [fxTargetGroup, setFxTargetGroup] = useState("all");
  const [fxDurationBeats, setFxDurationBeats] = useState(4);
  const [fxLoop, setFxLoop] = useState(true);
  const [fxKind, setFxKind] = useState<GeneratorKind>("curve_1d");
  const [fxTrait, setFxTrait] = useState("dimmer");
  const [fxOp, setFxOp] = useState<MergeOp>("ltp");
  const [fxKindTag, setFxKindTag] = useState<FxKindTag | null>("curve_fx");
  const [fxWaveform, setFxWaveform] = useState<Waveform1D>("sine");
  const [fxAmplitude, setFxAmplitude] = useState(1.0);
  const [fxOffset, setFxOffset] = useState(0.0);
  const [fxTimingMode, setFxTimingMode] = useState<"cycles" | "beats" | "hz">(
    "cycles",
  );
  const [fxRateCycles, setFxRateCycles] = useState(1.0);
  const [fxPhaseOffset, setFxPhaseOffset] = useState(0.0);
  const lastNonZeroRateRef = useRef(1.0);
  const [fxRateBeats, setFxRateBeats] = useState(2.0);
  const [fxSpeedHz, setFxSpeedHz] = useState(1.0);
  const [fxPhaseDeg, setFxPhaseDeg] = useState(0);
  const [fxPhaseSpreadDeg, setFxPhaseSpreadDeg] = useState(360);
  const [fxDuty, setFxDuty] = useState(0.5);
  const [fxStepBeats, setFxStepBeats] = useState(1.0);
  const [fxOneWay, setFxOneWay] = useState(true);
  const [fxPixelsOn, setFxPixelsOn] = useState(1);
  const [fxActiveRatio, setFxActiveRatio] = useState(0.25);
  const [fxFade, setFxFade] = useState(0);
  const [fxChaseColorHex, setFxChaseColorHex] = useState<string>("");
  const [fxBgColorHex, setFxBgColorHex] = useState<string>("");
  const [fxChaseColors, setFxChaseColors] = useState<string[]>([]);
  const [fxChaseColorMode, setFxChaseColorMode] = useState<string>("cycle");
  const [fxLeadFade, setFxLeadFade] = useState<number | null>(null);
  const [fxTailFade, setFxTailFade] = useState<number | null>(null);
  const [fxStrobeMode, setFxStrobeMode] = useState<"sync" | "async_random">("sync");
  const [fxStrobeHardware, setFxStrobeHardware] = useState<boolean>(false);
  const [fxStrobeRateHz, setFxStrobeRateHz] = useState<number>(8);
  const [fxStrobeDuty, setFxStrobeDuty] = useState<number>(0.25);
  const [fxStrobeFlashColor, setFxStrobeFlashColor] = useState<string>("");
  const [fxAudioSource, setFxAudioSource] = useState<string>("bass");
  const [fxAudioColorMode, setFxAudioColorMode] = useState<string>("classic_vu");
  const [fxAudioColorHex, setFxAudioColorHex] = useState<string>("#00FF88");
  const [fxAudioSensitivity, setFxAudioSensitivity] = useState<number>(1.0);
  const [fxAudioPeakHold, setFxAudioPeakHold] = useState<boolean>(true);
  const [fxAudioStudioPreview, setFxAudioStudioPreview] = useState<boolean>(false);
  const [fxPhaserSteps, setFxPhaserSteps] = useState<StepPhaserStepDef[]>([
    { width: 1, hold: 0, transition: "smooth", dimmer: 1, color: "#FF5500" },
    { width: 1, hold: 0, transition: "smooth", dimmer: 0.2, color: "#00AAFF" },
  ]);
  const [selectedPhaserStepIdx, setSelectedPhaserStepIdx] = useState<number>(0);
  const [fxStackEntries, setFxStackEntries] = useState<SceneStackEntryDef[]>([]);
  const [fxStackInlineOverrides, setFxStackInlineOverrides] = useState<
    FxElementDef[]
  >([]);
  const [stackAddSceneId, setStackAddSceneId] = useState<string>("");
  const [darkHintDismissedForScene, setDarkHintDismissedForScene] = useState<
    string | null
  >(null);
  const [seqDefaultUnit, setSeqDefaultUnit] = useState<DurationUnit>("beats");
  const [seqDefaultDuration, setSeqDefaultDuration] = useState<number>(4);
  const [seqDefaultFadeSec, setSeqDefaultFadeSec] = useState<number>(0);
  const [studioAudioDragOver, setStudioAudioDragOver] = useState(false);
  const [pendingDeleteBank, setPendingDeleteBank] = useState<string | null>(
    null,
  );
  const [fxShader, setFxShader] = useState<Shader2DKind>("linear_sweep");
  const [fxSpatialFreq, setFxSpatialFreq] = useState(1.0);
  const [fxDirectionDeg, setFxDirectionDeg] = useState(0);
  const [fxCenterX, setFxCenterX] = useState(0.5);
  const [fxCenterY, setFxCenterY] = useState(0.5);
  const [fxPaletteRef, setFxPaletteRef] = useState(
    showState.color_palettes[0]?.id ?? DEFAULT_COLOR_PALETTES[0].id,
  );
  const [fxInlineColors, setFxInlineColors] = useState<string[]>(
    showState.color_palettes[0]?.colors ?? DEFAULT_COLOR_PALETTES[0].colors ?? ["#FF0000", "#0044FF"],
  );
  const [fxValueStops, setFxValueStops] = useState<number[]>([1, 0.5, 0]);
  const [selectedValueStopIdx, setSelectedValueStopIdx] = useState<number>(0);
  const [fxGrayscale, setFxGrayscale] = useState<boolean>(false);
  const [fxColorWidth, setFxColorWidth] = useState<number>(1.0);
  const [fxGradient, setFxGradient] = useState<number>(1.0);
  const [fxAngleDeg, setFxAngleDeg] = useState<number>(0);
  const [fxTransform, setFxTransform] = useState<string>("");
  const [fxStaticStart, setFxStaticStart] = useState(0.0);
  const [fxStaticEnd, setFxStaticEnd] = useState(1.0);
  const [fxOrder, setFxOrder] = useState<OrderRuleStr>("linear");
  const [fxSeqPlaybackMode, setFxSeqPlaybackMode] =
    useState<SequencePlaybackMode>("loop");
  const [fxSeqRandomNextScene, setFxSeqRandomNextScene] = useState(false);
  const [fxSeqSteps, setFxSeqSteps] = useState<SceneSequenceStepDef[]>([]);
  const [seqDropNotice, setSeqDropNotice] = useState<string | null>(null);
  const [seqAddSceneId, setSeqAddSceneId] = useState<string>("");
  const [fxMotionShape, setFxMotionShape] = useState<MotionShape2D>("circle");
  const [fxMotionCenterPan, setFxMotionCenterPan] = useState(0.5);
  const [fxMotionCenterTilt, setFxMotionCenterTilt] = useState(0.5);
  const [fxMotionPanAmp, setFxMotionPanAmp] = useState(0.25);
  const [fxMotionTiltAmp, setFxMotionTiltAmp] = useState(0.2);
  const [fxMotionLissajousX, setFxMotionLissajousX] = useState(2);
  const [fxMotionLissajousY, setFxMotionLissajousY] = useState(3);
  const [fxMotionLissajousPhaseDeg, setFxMotionLissajousPhaseDeg] = useState(90);

  // Batch edit state (zero fades by default)
  const [batchFadeIn, setBatchFadeIn] = useState(0);
  const [batchFadeOut, setBatchFadeOut] = useState(0);
  const [batchPriority, setBatchPriority] = useState(10);

  // Close context menus on global click/escape
  useEffect(() => {
    if (!bankContextMenu && !sceneContextMenu) return;
    const close = () => {
      setBankContextMenu(null);
      setSceneContextMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    };
    window.addEventListener("click", close);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [bankContextMenu, sceneContextMenu]);

  useEffect(() => {
    if (!draggingSceneId) {
      setDragOverSceneBank(null);
    }
  }, [draggingSceneId]);

  useEffect(() => {
    const onSceneBankDrop = (e: Event) => {
      const detail = (
        e as CustomEvent<{ sceneId: string; targetBank: string }>
      ).detail;
      if (!detail?.sceneId || !detail?.targetBank) return;
      setDragOverSceneBank(null);
      const target = showState.scenes.find((s) => s.id === detail.sceneId);
      if (!target) return;
      const nextBank = detail.targetBank.trim();
      if (!nextBank || target.bank?.trim() === nextBank) return;
      void upsertScene({ ...target, bank: nextBank });
    };
    window.addEventListener("takt:scene-bank-drop", onSceneBankDrop);
    return () => {
      window.removeEventListener("takt:scene-bank-drop", onSceneBankDrop);
    };
  }, [showState.scenes, upsertScene]);

  const selectedScene = useMemo(
    () =>
      showState.scenes.find((s) => s.id === selectedSceneId) ??
      showState.scenes[0] ??
      null,
    [selectedSceneId, showState.scenes],
  );

  const selectedScenePrimaryBlock = useMemo(() => {
    if (!selectedScene) return null;
    const refId = selectedScene.block_refs[0];
    return showState.fx_library.find((b) => b.id === refId) ?? null;
  }, [selectedScene, showState.fx_library]);

  const proceduralElements = useMemo(
    () =>
      (selectedScenePrimaryBlock?.elements ?? []).filter(
        (el) => !isStaticDockElement(el),
      ),
    [selectedScenePrimaryBlock],
  );

  const availableFxTraitOptions = useMemo(() => {
    const opts: Array<{ value: string; label: string }> = [
      { value: "dimmer", label: "Segment Dimmer" },
    ];
    const seen = new Set<string>(["dimmer"]);
    const addOpt = (value: string, label: string) => {
      if (seen.has(value)) return;
      seen.add(value);
      opts.push({ value, label });
    };

    const rawTarget = (fxTargetGroup || "all").trim();
    let targetFixtures = showState.patch;
    if (rawTarget && rawTarget !== "all" && rawTarget !== "*") {
      const grp = showState.groups.find((g) => g.id === rawTarget);
      const refs = grp ? grp.targets : [rawTarget];
      const fxIds = new Set(
        refs.map((r) => {
          const t = r.trim();
          const colon = t.indexOf(":");
          return colon === -1 ? t : t.slice(0, colon).trim();
        }),
      );
      const filtered = showState.patch.filter((f) => fxIds.has(f.id));
      if (filtered.length > 0) targetFixtures = filtered;
    }

    let hasMaster = false;
    let hasRed = false;
    let hasGreen = false;
    let hasBlue = false;
    let hasWhite = false;
    let hasStrobe = false;
    let hasPan = false;
    let hasTilt = false;
    const customNames: string[] = [];

    for (const fx of targetFixtures) {
      const detail = fixtureDetailsCache[fx.profile];
      const mode = detail?.expanded_modes.find((m) => m.name === fx.mode);
      for (const ch of mode?.channels ?? []) {
        if (ch.role.kind === "intensity" && ch.target.scope === "fixture") {
          hasMaster = true;
        } else if (ch.role.kind === "color_intensity") {
          const c = ch.role.color.toLowerCase();
          if (c.includes("red")) hasRed = true;
          else if (c.includes("green")) hasGreen = true;
          else if (c.includes("blue")) hasBlue = true;
          else if (c.includes("white")) hasWhite = true;
        } else if (ch.role.kind === "shutter_strobe") {
          hasStrobe = true;
        } else if (ch.role.kind === "unmapped") {
          const lower = ch.name.toLowerCase();
          if (lower.includes("pan")) hasPan = true;
          else if (lower.includes("tilt")) hasTilt = true;
          else if (!customNames.includes(ch.name)) customNames.push(ch.name);
        }
      }
    }

    if (hasMaster) addOpt("master_dimmer", "Master Dimmer");
    if (hasRed) addOpt("red", "Red");
    if (hasGreen) addOpt("green", "Green");
    if (hasBlue) addOpt("blue", "Blue");
    if (hasWhite) addOpt("white", "White");
    if (hasStrobe) addOpt("strobe", "Strobe");
    if (hasPan) addOpt("pan", "Pan");
    if (hasTilt) addOpt("tilt", "Tilt");
    for (const cName of customNames) {
      addOpt(`channel:${cName.toLowerCase()}`, cName);
    }
    if (fxTrait && !seen.has(fxTrait) && fxTrait !== "color") {
      addOpt(fxTrait, fxTrait);
    }
    return opts;
  }, [fixtureDetailsCache, fxTargetGroup, fxTrait, showState.groups, showState.patch]);

  const activeProceduralElement =
    proceduralElements[
      Math.max(0, Math.min(activeElementIdx, proceduralElements.length - 1))
    ];

  const activeSubmenu: DaslightFxSubmenu = useMemo(
    () => classifyElementSubmenu(activeProceduralElement),
    [activeProceduralElement],
  );

  const blockUsageCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const sc of showState.scenes) {
      for (const refId of sc.block_refs) {
        counts[refId] = (counts[refId] ?? 0) + 1;
      }
    }
    return counts;
  }, [showState.scenes]);

  const allBanks = useMemo(() => {
    const ordered: string[] = [];
    for (const b of sceneBanks) {
      if (b.trim() && !ordered.includes(b.trim())) ordered.push(b.trim());
    }
    for (const sc of showState.scenes) {
      const b = sc.bank?.trim();
      if (b && !ordered.includes(b)) ordered.push(b);
    }
    if (ordered.length === 0) ordered.push("Bank 1");
    return ordered;
  }, [sceneBanks, showState.scenes]);

  const currentSelectionTarget = useMemo(() => {
    if (selectedCellIndices.length > 0) {
      const cellRefs = Array.from(
        new Set(
          selectedCellIndices
            .map((idx) => compiledCells[idx])
            .filter((c): c is NonNullable<typeof c> => Boolean(c))
            .map((c) => `${c.fixture_id}:${c.cell_index}`),
        ),
      );
      if (cellRefs.length > 0) {
        return {
          value: cellRefs.join(","),
          label: `Current Selection (${cellRefs.length} cell${cellRefs.length === 1 ? "" : "s"})`,
          shortLabel: `${cellRefs.length}c`,
        };
      }
    }
    if (selectedFixtureIds.length > 0) {
      const fxRefs = Array.from(new Set(selectedFixtureIds));
      return {
        value: fxRefs.join(","),
        label: `Current Selection (${fxRefs.length} fixture${fxRefs.length === 1 ? "" : "s"})`,
        shortLabel: `${fxRefs.length} fx`,
      };
    }
    if (activeGroupFilterId) {
      const grp = showState.groups.find((g) => g.id === activeGroupFilterId);
      if (grp) {
        return {
          value: grp.id,
          label: `Current Selection (Group: ${grp.name})`,
          shortLabel: grp.name,
        };
      }
    }
    return null;
  }, [
    activeGroupFilterId,
    compiledCells,
    selectedCellIndices,
    selectedFixtureIds,
    showState.groups,
  ]);

  const effectiveSceneTarget = (
    selectedScene?.target_group ??
    selectedScenePrimaryBlock?.target_group ??
    "all"
  ).trim() || "all";

  const targetOptions = useMemo(() => {
    const opts = [{ value: "all", label: "All Fixtures" }];
    if (
      currentSelectionTarget &&
      !opts.some((o) => o.value === currentSelectionTarget.value)
    ) {
      opts.push({
        value: currentSelectionTarget.value,
        label: currentSelectionTarget.label,
      });
    }
    for (const grp of showState.groups) {
      if (!opts.some((o) => o.value === grp.id)) {
        opts.push({ value: grp.id, label: `Group: ${grp.name}` });
      }
    }
    for (const fx of showState.patch) {
      if (!opts.some((o) => o.value === fx.id)) {
        opts.push({ value: fx.id, label: `Fixture: ${fx.name}` });
      }
    }
    if (
      effectiveSceneTarget &&
      effectiveSceneTarget !== "all" &&
      !opts.some((o) => o.value === effectiveSceneTarget)
    ) {
      const parts = effectiveSceneTarget
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      opts.push({
        value: effectiveSceneTarget,
        label: `Selection (${parts.length} target${parts.length === 1 ? "" : "s"})`,
      });
    }
    return opts;
  }, [
    currentSelectionTarget,
    effectiveSceneTarget,
    showState.groups,
    showState.patch,
  ]);

  const targetBeamCount = useMemo(() => {
    const rawTarget = effectiveSceneTarget;
    if (!rawTarget || rawTarget === "all" || rawTarget === "*") {
      return compiledCells.length;
    }
    const keys = new Set<string>();
    const expandRef = (refStr: string) => {
      const trimmed = refStr.trim();
      if (!trimmed) return;
      const grp = showState.groups.find((g) => g.id === trimmed);
      if (grp) {
        for (const sub of grp.targets) expandRef(sub);
        return;
      }
      const colonIdx = trimmed.indexOf(":");
      const fxId = colonIdx === -1 ? trimmed : trimmed.slice(0, colonIdx).trim();
      const fx = showState.patch.find((f) => f.id === fxId);
      if (!fx) return;
      const detail = fixtureDetailsCache[fx.profile];
      const mode = detail?.expanded_modes.find((m) => m.name === fx.mode);
      const cellCount = mode?.cells.length ?? 1;
      for (const cIdx of expandTargetRange(trimmed, cellCount)) {
        keys.add(`${fxId}:${cIdx}`);
      }
    };
    for (const part of rawTarget.split(",")) {
      expandRef(part);
    }
    return keys.size;
  }, [
    compiledCells.length,
    effectiveSceneTarget,
    fixtureDetailsCache,
    showState.groups,
    showState.patch,
  ]);

  const activeById = useMemo(
    () => new Map(activeScenes.map((s) => [s.scene_id, s])),
    [activeScenes],
  );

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
    const element = buildElementFromForm({
      ...snap,
      paletteRef:
        isColorTarget || snap.kind === "static_trait" ? snap.paletteRef : "",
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

  const removeActiveFxElement = async () => {
    if (!selectedScene || !selectedScenePrimaryBlock) return;
    const prevStatic = selectedScenePrimaryBlock.elements.filter(
      isStaticDockElement,
    );
    const prevProc = selectedScenePrimaryBlock.elements.filter(
      (el) => !isStaticDockElement(el),
    );
    if (prevProc.length === 0) return;
    const nextProc = prevProc.filter((_, i) => i !== activeElementIdx);
    const updatedBlk: FxBlockDef = {
      ...selectedScenePrimaryBlock,
      elements: [...prevStatic, ...nextProc],
    };
    await upsertFxBlock(updatedBlk);
    if (nextProc.length === 0) {
      setFxPickerMode(true);
      setActiveElementIdx(0);
    } else {
      const nextIdx = Math.min(activeElementIdx, nextProc.length - 1);
      setActiveElementIdx(nextIdx);
      loadElementIntoEditor(updatedBlk, nextIdx);
    }
  };

  const moveActiveFxElement = async (delta: -1 | 1) => {
    if (!selectedScenePrimaryBlock) return;
    const prevStatic = selectedScenePrimaryBlock.elements.filter(
      isStaticDockElement,
    );
    const prevProc = selectedScenePrimaryBlock.elements.filter(
      (el) => !isStaticDockElement(el),
    );
    const target = activeElementIdx + delta;
    if (target < 0 || target >= prevProc.length) return;
    const [item] = prevProc.splice(activeElementIdx, 1);
    prevProc.splice(target, 0, item);
    const updatedBlk: FxBlockDef = {
      ...selectedScenePrimaryBlock,
      elements: [...prevStatic, ...prevProc],
    };
    await upsertFxBlock(updatedBlk);
    setActiveElementIdx(target);
  };

  const pickDaslightFxTile = async (
    tile: DaslightFxSubmenu,
    appendMode: boolean,
    replaceActiveOnly = false,
  ) => {
    const firstPal =
      showState.color_palettes.find((p) => p.id === fxPaletteRef) ??
      showState.color_palettes[0] ??
      DEFAULT_COLOR_PALETTES[0];
    const palId = firstPal.id;
    const palStops = [
      ...(firstPal.colors ?? [firstPal.hex_start, firstPal.hex_end]),
    ];

    const computeInitialGizmoBounds = (targetOverride?: string) => {
      const st = useTaktStore.getState();
      return computeTargetGizmoBounds({
        compiledCells: st.compiledCells,
        patch: st.showState.patch,
        groups: st.showState.groups,
        targetGroup:
          targetOverride ?? selectedScene?.target_group ?? fxTargetGroup,
        fallbackFixtureIds: st.selectedFixtureIds,
      });
    };

    let elem: FxElementDef;
    switch (tile) {
      case "color_fx":
        elem = {
          kind: "curve_1d",
          trait: "color",
          op: "ltp",
          fx_kind_tag: "color_fx",
          waveform: "saw",
          amplitude: 1,
          offset: 0,
          rate_beats: null,
          speed_hz: null,
          rate_cycles: 1,
          phase_deg: 0,
          phase_spread_deg: 360,
          duty: null,
          grayscale: false,
          color_width: 1,
          gradient: 1,
          angle_deg: 0,
          palette_ref: palId,
          inline_colors: palStops,
          order: "linear",
        };
        break;
      case "chaser_fx":
        elem = {
          kind: "step_chase",
          trait: "dimmer",
          op: "ltp",
          step_beats: null,
          speed_hz: null,
          rate_cycles: 1,
          one_way: true,
          pixels_on: 1,
          active_ratio: null,
          fade: 0,
          amplitude: 1,
          palette_ref: null,
          order: "linear",
        };
        break;
      case "value_fx":
        elem = {
          kind: "curve_1d",
          trait: "dimmer",
          op: "ltp",
          fx_kind_tag: "value_fx",
          waveform: "saw",
          amplitude: 1,
          offset: 0,
          rate_beats: null,
          speed_hz: null,
          rate_cycles: 1,
          phase_deg: 0,
          phase_spread_deg: 360,
          duty: null,
          gradient: 1,
          value_stops: [1, 0.5, 0],
          palette_ref: null,
          order: "linear",
        };
        break;
      case "curve_fx":
        elem = {
          kind: "curve_1d",
          trait: "dimmer",
          op: "ltp",
          fx_kind_tag: "curve_fx",
          waveform: "sine",
          amplitude: 1,
          offset: 0,
          rate_beats: null,
          speed_hz: null,
          rate_cycles: 1,
          phase_deg: 0,
          phase_spread_deg: 360,
          duty: null,
          palette_ref: null,
          order: "linear",
        };
        break;
      case "mappings": {
        const bounds = computeInitialGizmoBounds();
        elem = {
          kind: "spatial_shader_2d",
          trait: "dimmer",
          op: "ltp",
          shader: "linear_sweep",
          palette_ref: null,
          rate_beats: null,
          speed_hz: null,
          rate_cycles: 1,
          spatial_freq: bounds.spatialFreq,
          color_width: 1,
          gradient: 1,
          transform: null,
          value_stops: [1, 0],
          direction_deg: 0,
          center_x: bounds.centerX,
          center_y: bounds.centerY,
          box_half_x: bounds.boxHalfX,
          box_half_y: bounds.boxHalfY,
        };
        break;
      }
      case "color_mappings": {
        const bounds = computeInitialGizmoBounds();
        elem = {
          kind: "spatial_shader_2d",
          trait: "color",
          op: "ltp",
          shader: "linear_sweep",
          palette_ref: palId,
          inline_colors: palStops,
          rate_beats: null,
          speed_hz: null,
          rate_cycles: 1,
          spatial_freq: bounds.spatialFreq,
          color_width: 1,
          gradient: 1,
          grayscale: false,
          transform: null,
          direction_deg: 0,
          center_x: bounds.centerX,
          center_y: bounds.centerY,
          box_half_x: bounds.boxHalfX,
          box_half_y: bounds.boxHalfY,
        };
        break;
      }
      case "motion_2d": {
        elem = {
          kind: "motion_2d",
          op: "ltp",
          shape: "circle",
          center_pan: 0.5,
          center_tilt: 0.5,
          pan_amplitude: 0.25,
          tilt_amplitude: 0.2,
          rate_beats: 8,
          speed_hz: null,
          rate_cycles: null,
          phase_deg: 0,
          phase_spread_deg: 90,
          lissajous_ratio_x: 2,
          lissajous_ratio_y: 3,
          lissajous_phase_deg: 90,
          palette_ref: null,
          order: "linear",
        };
        break;
      }
      case "strobe": {
        elem = {
          kind: "strobe",
          op: "ltp",
          mode: "sync",
          hardware_shutter: false,
          rate_hz: 8,
          rate_beats: null,
          duty: 0.25,
          amplitude: 1,
          flash_color_hex: null,
          order: "linear",
        };
        break;
      }
      case "audio_meter": {
        elem = {
          kind: "audio_meter",
          op: "ltp",
          source: "bass",
          color_mode: "classic_vu",
          color_hex: "#00FF88",
          palette_ref: palId,
          sensitivity: 1,
          peak_hold: true,
          studio_preview: true,
          order: "linear",
        };
        break;
      }
      case "step_phaser": {
        elem = {
          kind: "step_phaser",
          op: "ltp",
          rate_beats: 4,
          speed_hz: null,
          rate_cycles: null,
          phase_deg: 0,
          phase_spread_deg: 90,
          order: "linear",
          steps: [
            { width: 1, hold: 0, transition: "smooth", dimmer: 1, color: "var:main" },
            { width: 1, hold: 0, transition: "smooth", dimmer: 0.2, color: "var:accent" },
          ],
        };
        break;
      }
      case "scene_sequence": {
        elem = {
          kind: "scene_sequence",
          playback_mode: "loop",
          steps: [],
        };
        break;
      }
      case "scene_stack": {
        elem = {
          kind: "scene_stack",
          entries: [],
        };
        break;
      }
    }

    if (
      replaceActiveOnly &&
      selectedScene &&
      selectedScenePrimaryBlock &&
      proceduralElements.length > 0
    ) {
      const targetProcIdx = Math.max(
        0,
        Math.min(activeElementIdx, proceduralElements.length - 1),
      );
      const preservedStatic = selectedScenePrimaryBlock.elements.filter(
        isStaticDockElement,
      );
      const nextProcedural = proceduralElements.map((existing, idx) =>
        idx === targetProcIdx ? elem : existing,
      );
      const updatedBlk: FxBlockDef = {
        ...selectedScenePrimaryBlock,
        elements: [...preservedStatic, ...nextProcedural],
      };
      await upsertFxBlock(updatedBlk);
      if (elem.kind === "spatial_shader_2d") {
        setActiveShaderGizmoBlockId(updatedBlk.id);
      }
      setActiveElementIdx(targetProcIdx);
      loadElementIntoEditor(updatedBlk, targetProcIdx);
      setFxPickerMode(false);
      setFxAppendMode(false);
    } else if (
      appendMode &&
      selectedScenePrimaryBlock &&
      proceduralElements.length > 0
    ) {
      await addFxElementToScene(elem);
    } else if (selectedScene) {
      const targetBlockId =
        selectedScenePrimaryBlock?.id ?? `blk_scene_${selectedScene.id}`;
      const blockName =
        selectedScenePrimaryBlock?.name ?? `${selectedScene.name} Look`;
      const preservedStatic = (
        selectedScenePrimaryBlock?.elements ?? []
      ).filter(isStaticDockElement);
      const durFields = getSceneBlockDurationFields(
        selectedScene,
        fxDurationBeats,
      );
      const resolvedTargetGroup =
        selectedScene.target_group?.trim() ||
        selectedScenePrimaryBlock?.target_group?.trim() ||
        fxTargetGroup ||
        "all";
      const updatedBlk: FxBlockDef = {
        id: targetBlockId,
        name: blockName,
        target_group: resolvedTargetGroup,
        duration_beats: durFields.duration_beats,
        duration_sec: durFields.duration_sec,
        loop_block: fxLoop,
        elements: [...preservedStatic, elem],
      };
      setFxTargetGroup(resolvedTargetGroup);
      await upsertFxBlock(updatedBlk);
      if (!selectedScene.block_refs.includes(targetBlockId)) {
        await upsertScene({
          ...selectedScene,
          block_refs: [targetBlockId],
        });
      }
      if (elem.kind === "spatial_shader_2d") {
        setActiveShaderGizmoBlockId(targetBlockId);
      }
      setActiveElementIdx(0);
      loadElementIntoEditor(updatedBlk, 0);
      setFxPickerMode(false);
      setFxAppendMode(false);
    } else {
      const created = await createQuickSceneInBank(allBanks[0] ?? "Bank 1");
      const targetBlockId = created.block_refs[0] ?? `blk_scene_${created.id}`;
      const durFields = getSceneBlockDurationFields(created, fxDurationBeats);
      const updatedBlk: FxBlockDef = {
        id: targetBlockId,
        name: `${created.name} Look`,
        target_group: fxTargetGroup,
        duration_beats: durFields.duration_beats,
        duration_sec: durFields.duration_sec,
        loop_block: fxLoop,
        elements: [elem],
      };
      await upsertFxBlock(updatedBlk);
      if (!created.block_refs.includes(targetBlockId)) {
        await upsertScene({
          ...created,
          block_refs: [targetBlockId],
        });
      }
      setActiveElementIdx(0);
      loadElementIntoEditor(updatedBlk, 0);
      setFxPickerMode(false);
      setFxAppendMode(false);
    }
  };

  const addMotion2dRef = useRef<() => void>(() => {});
  addMotion2dRef.current = () => {
    setInspectorRailTab("fx");
    const existingIdx = proceduralElements.findIndex(
      (el) => el.kind === "motion_2d",
    );
    if (existingIdx >= 0 && selectedScenePrimaryBlock) {
      setActiveElementIdx(existingIdx);
      loadElementIntoEditor(selectedScenePrimaryBlock, existingIdx);
      setFxPickerMode(false);
      setFxAppendMode(false);
      return;
    }
    void pickDaslightFxTile("motion_2d", proceduralElements.length > 0);
  };
  useEffect(() => {
    const onAddMotion2d = () => addMotion2dRef.current();
    window.addEventListener("taktlight:add-motion-2d-fx", onAddMotion2d);
    return () => {
      window.removeEventListener("taktlight:add-motion-2d-fx", onAddMotion2d);
    };
  }, []);

  const commitSequenceSteps = async (
    nextSteps: SceneSequenceStepDef[],
    nextMode: SequencePlaybackMode = fxSeqPlaybackMode,
    explicitBlockId?: string,
    nextRandomNext: boolean = fxSeqRandomNextScene,
  ) => {
    const targetBlock = explicitBlockId
      ? showState.fx_library.find((b) => b.id === explicitBlockId) ??
        selectedScenePrimaryBlock
      : selectedScenePrimaryBlock;
    setFxSeqSteps(nextSteps);
    setFxSeqPlaybackMode(nextMode);
    setFxSeqRandomNextScene(nextRandomNext);
    if (!targetBlock) {
      await syncSelectedSceneBlock({
        kind: "scene_sequence",
        sequencePlaybackMode: nextMode,
        sequenceSteps: nextSteps,
        sequenceRandomNextScene: nextRandomNext,
      });
      return;
    }
    const existingStatic = targetBlock.elements.filter(isStaticDockElement);
    const existingProc = targetBlock.elements.filter(
      (el) => !isStaticDockElement(el),
    );
    const seqElem: FxElementDef = {
      kind: "scene_sequence",
      playback_mode: nextMode,
      steps: nextSteps,
      ...(nextRandomNext ? { random_next_scene: true } : {}),
    };
    const seqIdx = existingProc.findIndex((el) => el.kind === "scene_sequence");
    const nextProc =
      seqIdx >= 0
        ? existingProc.map((el, i) => (i === seqIdx ? seqElem : el))
        : [...existingProc, seqElem];
    await upsertFxBlock({
      ...targetBlock,
      elements: [...existingStatic, ...nextProc],
    });
  };

  const addSceneStepToSequence = async (
    sceneId: string,
    targetBlockId?: string,
    insertIndex?: number,
  ) => {
    const droppedScene = showState.scenes.find((s) => s.id === sceneId);
    if (!droppedScene) return;
    if (droppedScene.timeline_ref) {
      setSeqDropNotice(
        "Cannot add a Timeline Super-Scene into a Scene Sequence.",
      );
      return;
    }
    const effectiveBlockId =
      targetBlockId || selectedScenePrimaryBlock?.id || "";
    if (
      (selectedScene && droppedScene.id === selectedScene.id) ||
      (effectiveBlockId && droppedScene.block_refs.includes(effectiveBlockId))
    ) {
      setSeqDropNotice("Cannot drop a Scene Sequence onto itself.");
      return;
    }
    setSeqDropNotice(null);
    const blk = effectiveBlockId
      ? showState.fx_library.find((b) => b.id === effectiveBlockId) ??
        selectedScenePrimaryBlock
      : selectedScenePrimaryBlock;
    const seqEl = blk?.elements.find(
      (el): el is Extract<FxElementDef, { kind: "scene_sequence" }> =>
        el.kind === "scene_sequence",
    );
    const baseSteps = seqEl ? [...seqEl.steps] : [...fxSeqSteps];
    const baseMode = seqEl?.playback_mode ?? fxSeqPlaybackMode;
    const newStep: SceneSequenceStepDef = {
      scene_id: droppedScene.id,
      duration_value: Math.max(0.05, droppedScene.duration_value ?? 4),
      duration_unit: droppedScene.duration_unit ?? "beats",
      fade_sec: 0,
    };
    if (
      insertIndex !== undefined &&
      insertIndex >= 0 &&
      insertIndex <= baseSteps.length
    ) {
      baseSteps.splice(insertIndex, 0, newStep);
    } else {
      baseSteps.push(newStep);
    }
    await commitSequenceSteps(baseSteps, baseMode, effectiveBlockId || undefined);
  };

  useEffect(() => {
    const onSequenceDrop = (ev: Event) => {
      const ce = ev as CustomEvent<{
        sceneId: string;
        targetBlockId?: string;
        insertIndex?: number;
      }>;
      if (!ce.detail?.sceneId) return;
      void addSceneStepToSequence(
        ce.detail.sceneId,
        ce.detail.targetBlockId,
        ce.detail.insertIndex,
      );
    };
    window.addEventListener("takt:scene-sequence-drop", onSequenceDrop);
    return () =>
      window.removeEventListener("takt:scene-sequence-drop", onSequenceDrop);
  });

  const getScenePaletteColors = (sc: SceneDef): [string, string] | null => {
    for (const bid of sc.block_refs) {
      const blk = showState.fx_library.find((b) => b.id === bid);
      if (!blk) continue;
      for (const el of blk.elements) {
        if (
          "inline_colors" in el &&
          el.inline_colors &&
          el.inline_colors.length > 0
        ) {
          return [
            el.inline_colors[0],
            el.inline_colors[el.inline_colors.length - 1],
          ];
        }
        if (el.kind === "scene_sequence") {
          for (const st of el.steps) {
            const stScene = showState.scenes.find((s) => s.id === st.scene_id);
            if (!stScene || stScene.id === sc.id) continue;
            const stBlk = stScene.block_refs[0]
              ? showState.fx_library.find((b) => b.id === stScene.block_refs[0])
              : null;
            if (!stBlk) continue;
            for (const subEl of stBlk.elements) {
              if (
                subEl.kind === "scene_sequence" ||
                subEl.kind === "scene_stack" ||
                subEl.kind === "strobe" ||
                subEl.kind === "step_phaser"
              )
                continue;
              if (
                "inline_colors" in subEl &&
                subEl.inline_colors &&
                subEl.inline_colors.length >= 2
              ) {
                return [
                  subEl.inline_colors[0],
                  subEl.inline_colors[subEl.inline_colors.length - 1],
                ];
              }
              if (subEl.palette_ref) {
                const cp = showState.color_palettes.find(
                  (p) => p.id === subEl.palette_ref,
                );
                if (cp) return [cp.hex_start, cp.hex_end];
              }
              if (
                subEl.kind === "static_trait" &&
                subEl.trait === "color" &&
                subEl.hex_start
              ) {
                return [subEl.hex_start, subEl.hex_end ?? subEl.hex_start];
              }
            }
          }
          continue;
        }
        if (el.kind === "scene_stack") continue;
        if (el.kind === "strobe") {
          if (el.flash_color_hex) return [el.flash_color_hex, el.flash_color_hex];
          continue;
        }
        if (el.kind === "step_phaser") {
          const cols = el.steps
            .map((s) => s.color)
            .filter((c): c is string => Boolean(c && c.startsWith("#")));
          if (cols.length >= 2) return [cols[0], cols[cols.length - 1]];
          if (cols.length === 1) return [cols[0], cols[0]];
          continue;
        }
        if (el.palette_ref) {
          const cp = showState.color_palettes.find(
            (p) => p.id === el.palette_ref,
          );
          if (cp) return [cp.hex_start, cp.hex_end];
        }
        if (el.kind === "static_trait" && el.trait === "color" && el.hex_start) {
          return [el.hex_start, el.hex_end ?? el.hex_start];
        }
      }
    }
    return null;
  };

  const isBipolarAdd = fxTrait !== "color" && fxOp === "add";
  const curveRange = amplitudeOffsetToRangePct(
    fxAmplitude,
    fxOffset,
    isBipolarAdd,
  );
  const curveSvg = buildCurve1DSvgPreview({
    waveform: fxWaveform,
    amplitude: fxAmplitude,
    offset: fxOffset,
    phaseSpreadDeg: fxPhaseSpreadDeg,
    duty: fxDuty,
    fixtureCount: Math.max(4, Math.min(12, compiledCells.length || 8)),
    isBipolarAdd,
  });

  const stepCellCount = Math.max(4, Math.min(16, compiledCells.length || 8));
  const stepPreview = buildStepChasePreviewBlocks({
    cellCount: stepCellCount,
    activeRatio: Math.max(
      1e-4,
      Math.min(1, (fxPixelsOn || 1) / stepCellCount),
    ),
    fade: fxFade,
    order: fxOrder,
  });

  const patternScaleValue = spatialFreqToPatternScale(fxSpatialFreq);

  const renderSceneTile = (scene: SceneDef, bankColor?: string) => {
    const inst = activeById.get(scene.id);
    const isActive = Boolean(inst && inst.release_t_sec === null);
    const isSelected = selectedScene?.id === scene.id;
    const isMultiSelected = multiSelectedSceneIds.includes(scene.id);
    const isFlash = Boolean(flashSceneIds[scene.id]);
    const colors = getScenePaletteColors(scene);
    const blk = scene.block_refs[0]
      ? showState.fx_library.find((b) => b.id === scene.block_refs[0])
      : null;
    const procInBlk = blk
      ? blk.elements.filter((e) => !isStaticDockElement(e))
      : [];
    const primaryEl =
      procInBlk[0] ??
      (blk && blk.elements.length > 0
        ? (blk.elements.find(
            (e) =>
              e.kind !== "scene_sequence" &&
              e.kind !== "scene_stack" &&
              e.kind !== "motion_2d" &&
              e.kind !== "strobe" &&
              e.kind !== "audio_meter" &&
              e.kind !== "step_phaser" &&
              e.trait === "color",
          ) ?? blk.elements[0])
        : undefined);
    const typeLabel = describeElementShort(primaryEl);
    const keyBind = keyBindings[scene.id];
    const midiBind = derivedMidiBindings[scene.id];

    const borderClass = isActive
      ? isSelected
        ? "border-signal bg-signal/40 ring-2 ring-ember"
        : "border-signal bg-signal/35 hover:bg-signal/45"
      : isSelected
        ? "border-ember/90 bg-slate ring-1 ring-ember/70"
        : "border-steel bg-ink hover:border-fog";

    const tileThemeStyle =
      !isActive && bankColor
        ? {
            borderColor: isSelected ? bankColor : `${bankColor}66`,
            backgroundColor: isSelected ? `${bankColor}24` : `${bankColor}12`,
          }
        : undefined;

    const mappingActiveRing =
      mappingOverlayMode === "key"
        ? "ring-2 ring-signal/80"
        : mappingOverlayMode === "midi"
          ? "ring-2 ring-plum/80"
          : "";

    const accentColor = colors
      ? colors[0]
      : bankColor
        ? bankColor
        : isActive
          ? "#FF5500"
          : isSelected
            ? "#EAB308"
            : "#4A5A6A";

    return (
      <div
        key={scene.id}
        data-testid={`scene-tile-${scene.id}`}
        style={tileThemeStyle}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const target = e.target as HTMLElement | null;
          if (target?.closest("button, input")) return;
          e.preventDefault();
          startScenePointerDrag(scene.id, scene.name, e.clientX, e.clientY);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setSceneContextMenu({
            sceneId: scene.id,
            x: e.clientX,
            y: e.clientY,
          });
        }}
        className={`relative flex items-stretch rounded border transition-colors overflow-hidden min-h-[44px] select-none ${borderClass} ${mappingActiveRing} ${
          isMultiSelected && multiSelectedSceneIds.length > 1
            ? "ring-2 ring-frost"
            : ""
        } ${draggingSceneId === scene.id ? "opacity-50" : ""}`}
      >
        {/* Thin Left Status / Color Edge Strip -> Toggle Play/Stop or Momentary Flash (#70) */}
        {isFlash ? (
          <button
            type="button"
            data-testid={`trigger-scene-${scene.id}`}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => {
              e.stopPropagation();
              void triggerScene(scene.id);
            }}
            onPointerUp={(e) => {
              e.stopPropagation();
              void releaseScene(scene.id);
            }}
            onPointerLeave={() => {
              if (isActive) void releaseScene(scene.id);
            }}
            title="Hold edge strip for Momentary Flash"
            aria-label={`Flash ${scene.name}`}
            className={`w-2.5 shrink-0 flex items-center justify-center transition-colors cursor-pointer ${
              isActive
                ? "bg-amber-400 text-void"
                : "bg-amber-500/75 hover:bg-amber-400 text-void"
            }`}
          >
            <Zap className="w-2 h-2" />
          </button>
        ) : (
          <button
            type="button"
            data-testid={`trigger-scene-${scene.id}`}
            onClick={(e) => {
              e.stopPropagation();
              if (isActive) {
                void releaseScene(scene.id);
              } else {
                void triggerScene(scene.id);
              }
            }}
            title={
              isActive
                ? `Stop ${scene.name} (or Shift+Click tile)`
                : `Play ${scene.name} (or Shift+Click tile)`
            }
            aria-label={isActive ? `Stop ${scene.name}` : `Play ${scene.name}`}
            style={
              !isActive
                ? { backgroundColor: accentColor }
                : undefined
            }
            className={`w-2.5 shrink-0 transition-opacity cursor-pointer ${
              isActive
                ? "bg-signal hover:bg-signal/85"
                : "opacity-75 hover:opacity-100"
            }`}
          />
        )}

        {/* Main Clickable Area -> Select Scene for Editing Only (Shift+Click toggles Play/Stop) */}
        <div
          data-testid={`scene-play-zone-${scene.id}`}
          onClick={(e) => {
            if (e.shiftKey && mappingOverlayMode === "off") {
              if (isActive) {
                void releaseScene(scene.id);
              } else {
                void triggerScene(scene.id);
              }
              return;
            }
            const isMultiModifier = e.ctrlKey || e.metaKey;
            if (mappingOverlayMode !== "off") {
              setSelectedMappingTarget(scene.id);
            }
            selectSceneForEdit(scene.id, isMultiModifier);
            if (blk) {
              const procEls = blk.elements.filter(
                (el) => !isStaticDockElement(el),
              );
              if (procEls.length === 0) {
                setActiveShaderGizmoBlockId(null);
                setActiveElementIdx(0);
                setFxPickerMode(true);
              } else {
                setActiveElementIdx(0);
                loadElementIntoEditor(blk, 0);
                setFxPickerMode(false);
              }
            } else {
              setActiveElementIdx(0);
              setFxPickerMode(true);
            }
          }}
          title={`${scene.name} · Click to edit · Shift+Click or click left edge to play/stop · Right-click for options`}
          className="flex-1 px-2 py-1.5 flex flex-col justify-center min-w-0 cursor-pointer"
        >
          <div className="flex items-center justify-between gap-1">
            {renamingSceneId === scene.id ? (
              <input
                type="text"
                autoFocus
                data-testid={`rename-scene-input-${scene.id}`}
                value={renameSceneValue}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => setRenameSceneValue(e.target.value)}
                onBlur={() => {
                  const trimmed = renameSceneValue.trim();
                  if (trimmed && trimmed !== scene.name) {
                    void upsertScene({ ...scene, name: trimmed });
                  }
                  setRenamingSceneId(null);
                }}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") {
                    const trimmed = renameSceneValue.trim();
                    if (trimmed && trimmed !== scene.name) {
                      void upsertScene({ ...scene, name: trimmed });
                    }
                    setRenamingSceneId(null);
                  } else if (e.key === "Escape") {
                    setRenamingSceneId(null);
                  }
                }}
                className="w-full px-1 py-0.5 rounded bg-pitch border border-ember font-sans text-xs font-semibold text-frost outline-none"
              />
            ) : (
              (() => {
                const tileBlocks = scene.block_refs
                  .map((id) => showState.fx_library.find((b) => b.id === id))
                  .filter((b): b is NonNullable<typeof b> => Boolean(b));
                const isTileTimeline = Boolean(scene.timeline_ref);
                const isTileSequence = tileBlocks.some((b) =>
                  b.elements.some((el) => el.kind === "scene_sequence"),
                );
                const tileDynElements = tileBlocks.flatMap((b) =>
                  b.elements.filter((el) => el.kind !== "static_trait"),
                );
                const tileFxCount = tileDynElements.length;
                const singleTileDyn =
                  tileFxCount === 1 ? tileDynElements[0] : null;
                const isTileStaticColor =
                  tileFxCount === 0 &&
                  tileBlocks.some((b) =>
                    b.elements.some(
                      (el) =>
                        el.kind === "static_trait" && el.trait === "color",
                    ),
                  );
                const TileTypeIcon = isTileTimeline
                  ? AudioWaveform
                  : isTileSequence
                    ? ListOrdered
                    : tileFxCount >= 2 || tileBlocks.length >= 2
                      ? Layers
                      : singleTileDyn?.kind === "motion_2d"
                        ? Orbit
                        : singleTileDyn?.kind === "step_chase"
                          ? Sparkles
                          : singleTileDyn?.kind === "curve_1d" &&
                              (singleTileDyn.fx_kind_tag === "value_fx" ||
                                (singleTileDyn.value_stops &&
                                  singleTileDyn.value_stops.length > 0))
                            ? BarChart3
                            : (singleTileDyn &&
                                "trait" in singleTileDyn &&
                                singleTileDyn.trait === "color") ||
                                isTileStaticColor
                              ? Palette
                              : singleTileDyn
                                ? Activity
                                : Lightbulb;
                const tileTypeTitle = isTileTimeline
                  ? "Timeline Super-Scene"
                  : isTileSequence
                    ? "Scene Sequence"
                    : tileFxCount >= 2 || tileBlocks.length >= 2
                      ? `Multi-FX Stack (${Math.max(tileFxCount, tileBlocks.length)})`
                      : tileFxCount === 1
                        ? "Single FX Scene"
                        : "Static Scene";
                return (
                  <span
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      setRenamingSceneId(scene.id);
                      setRenameSceneValue(scene.name);
                    }}
                    title="Double-click to rename scene"
                    className="flex items-center gap-1 min-w-0 font-sans text-xs font-semibold text-frost"
                  >
                    <span
                      data-testid={`studio-tile-type-icon-${scene.id}`}
                      title={tileTypeTitle}
                      className="shrink-0 text-fog"
                    >
                      <TileTypeIcon className="w-3 h-3" />
                    </span>
                    <span className="truncate">{scene.name}</span>
                  </span>
                );
              })()
            )}
            {((mappingOverlayMode !== "off" && (keyBind || midiBind)) ||
              keyBind) && (
              <span className="px-1 py-0.2 rounded bg-pitch border border-steel font-mono text-[9px] text-frost shrink-0">
                {mappingOverlayMode === "midi"
                  ? (midiBind ?? "MIDI")
                  : (keyBind ?? midiBind)}
              </span>
            )}
          </div>
          <div className="flex items-center justify-between gap-1 font-mono text-[9px] text-fog">
            {scene.timeline_ref ? (
              <span className="inline-flex items-center gap-1 text-cobalt font-semibold">
                <AudioWaveform className="w-2.5 h-2.5" />
                <span>TIMELINE</span>
              </span>
            ) : (
              <span>{typeLabel}</span>
            )}
          </div>
        </div>

        {/* Daslight Right-Edge Vertical Color / Live Accent Bar */}
        <div
          className="w-2 shrink-0 relative bg-pitch border-l border-steel/40"
          data-testid={`scene-color-bar-${scene.id}`}
        >
          <div
            className="absolute inset-0 transition-opacity"
            style={{
              background: colors
                ? `linear-gradient(180deg, ${colors[0]}, ${colors[1]})`
                : accentColor,
              opacity: isActive || isSelected ? 1 : 0.45,
            }}
          />
        </div>
      </div>
    );
  };

  const bankedColumns = useMemo(() => {
    const visibleBanks =
      selectedBankFilter === "all"
        ? allBanks
        : allBanks.filter((b) => b === selectedBankFilter);
    const groups = new Map<string, SceneDef[]>();
    for (const b of visibleBanks) {
      groups.set(b, []);
    }
    const unassigned: SceneDef[] = [];
    for (const sc of showState.scenes) {
      const b = sc.bank?.trim();
      if (b && groups.has(b)) {
        groups.get(b)!.push(sc);
      } else if (!b && visibleBanks.length > 0) {
        unassigned.push(sc);
      }
    }
    if (unassigned.length > 0 && visibleBanks.length > 0) {
      const firstKey = visibleBanks[0];
      groups.get(firstKey)?.push(...unassigned);
    }
    return Array.from(groups.entries());
  }, [allBanks, selectedBankFilter, showState.scenes]);

  const showRightInspector = showInspector && !liveBuskingMode;

  const handleStudioAudioFileDrop = async (
    file: File | null,
    filePath: string | null,
  ) => {
    const targetBank =
      selectedBankFilter === "all"
        ? (allBanks[0] ?? "Bank 1")
        : selectedBankFilter;
    const rawName = file
      ? file.name.replace(/\.[^.]+$/, "")
      : (filePath?.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, "") ?? "Song Timeline");
    try {
      const decoded = file
        ? await decodeAudioFile(file, 0.65)
        : filePath
          ? await loadAudioFileFromPath(filePath, 0.65)
          : null;
      if (!decoded) return;
      const sc = await createQuickSceneInBank(targetBank);
      await upsertScene({ ...sc, name: rawName });
      await convertSceneToTimeline(sc.id);
      const st = useTaktStore.getState();
      const updatedScene = st.showState.scenes.find((s) => s.id === sc.id);
      const tlId = updatedScene?.timeline_ref;
      if (tlId) {
        const tl = st.showState.timelines.find((t) => t.id === tlId);
        if (tl) {
          setClipAudioAnalysis(decoded.asset.key, decoded.analysis);
          const musicTrack =
            tl.tracks.find((tr) => tr.track_type === "music") ?? tl.tracks[0];
          const nextTracks = musicTrack
            ? tl.tracks.map((tr) =>
                tr.id === musicTrack.id
                  ? {
                      ...tr,
                      track_type: "music" as const,
                      clips: [
                        ...tr.clips,
                        {
                          ref_scene: null,
                          ref_block: null,
                          palette_override: null,
                          start_sec: 0,
                          duration_sec: Math.max(1, decoded.asset.durationSec),
                          fade_in_sec: 0,
                          fade_out_sec: 0,
                          inline_fx: [],
                          audio_file: decoded.asset.key,
                          source_duration_sec: decoded.asset.durationSec,
                        },
                      ],
                    }
                  : tr,
              )
            : tl.tracks;
          await upsertTimeline({
            ...tl,
            name: rawName,
            duration_sec: Math.max(tl.duration_sec, decoded.asset.durationSec),
            tracks: nextTracks,
          });
          selectSceneForEdit(sc.id, false);
        }
      }
    } catch {
      // Errors reported via store toast
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-2">
      {/* Upper Split: Left = Bank Tabs + Columns (~80%), Right = FX Inspector + Tool Rail (~20%) */}
      <div className="flex-1 min-h-0 flex flex-col xl:flex-row gap-1.5 xl:gap-0 items-stretch">
        {/* LEFT: BANK TABS & BANK COLUMNS */}
        <section
          data-testid="daslight-scene-banks"
          onDragOver={(e) => {
            const types = e.dataTransfer?.types;
            if (types?.includes("Files") || types?.includes("text/uri-list")) {
              e.preventDefault();
              setStudioAudioDragOver(true);
            }
          }}
          onDragLeave={() => setStudioAudioDragOver(false)}
          onDrop={(e) => {
            setStudioAudioDragOver(false);
            const droppedFile = e.dataTransfer?.files?.[0] ?? null;
            const droppedPaths = extractDroppedAudioPaths(e.dataTransfer);
            if (droppedFile && /\.(wav|mp3|flac|ogg|m4a|aac|opus|aif|aiff)$/i.test(droppedFile.name)) {
              e.preventDefault();
              void handleStudioAudioFileDrop(droppedFile, null);
            } else if (droppedPaths.length > 0) {
              e.preventDefault();
              void handleStudioAudioFileDrop(null, droppedPaths[0]);
            }
          }}
          className={`flex-1 min-w-0 bg-slate-dark border rounded flex flex-col min-h-0 overflow-hidden transition-colors ${
            studioAudioDragOver ? "border-cobalt ring-2 ring-inset ring-cobalt/60" : "border-steel"
          }`}
        >
          {/* Daslight Bank Tabs Strip */}
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 bg-pitch border-b border-steel px-2 py-1">
            <div className="flex flex-wrap items-center gap-1 font-mono text-[11px] w-full">
              <button
                type="button"
                aria-pressed={selectedBankFilter === "all"}
                onClick={() => setSelectedBankFilter("all")}
                className={`h-6 inline-flex items-center justify-center px-2 rounded border transition-colors ${
                  selectedBankFilter === "all"
                    ? "bg-ink text-frost border-amber-400/80 font-semibold"
                    : "bg-slate-dark text-fog border-steel hover:text-mist"
                }`}
              >
                All ({allBanks.length})
              </button>
              {allBanks.map((b) => {
                const tabColor = bankColors[b];
                return (
                <button
                  key={b}
                  type="button"
                  data-testid={`bank-tab-${b}`}
                  data-bank-drop-target={b}
                  draggable
                  onPointerEnter={() => {
                    if (draggingSceneId) setDragOverSceneBank(b);
                  }}
                  onPointerLeave={(e) => {
                    if (
                      dragOverSceneBank === b &&
                      !e.currentTarget.contains(e.relatedTarget as Node | null)
                    ) {
                      setDragOverSceneBank(null);
                    }
                  }}
                  onDragStart={(e) => {
                    setDraggingBank(b);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("application/x-taktlight-bank", b);
                  }}
                  onDragOver={(e) => {
                    if (
                      draggingBank ||
                      e.dataTransfer.types.includes(
                        "application/x-taktlight-bank",
                      )
                    ) {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      if (dragOverBank !== b) setDragOverBank(b);
                    }
                  }}
                  onDragLeave={() => {
                    if (dragOverBank === b) setDragOverBank(null);
                  }}
                  onDrop={(e) => {
                    const srcBank =
                      draggingBank ||
                      e.dataTransfer.getData("application/x-taktlight-bank");
                    if (srcBank) {
                      e.preventDefault();
                      e.stopPropagation();
                      reorderSceneBanks(srcBank, b);
                    }
                    setDraggingBank(null);
                    setDragOverBank(null);
                  }}
                  onDragEnd={() => {
                    setDraggingBank(null);
                    setDragOverBank(null);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setBankContextMenu({
                      bank: b,
                      x: e.clientX,
                      y: e.clientY,
                    });
                  }}
                  aria-pressed={selectedBankFilter === b}
                  onClick={() => setSelectedBankFilter(b)}
                  title={`Filter by ${b} (drag to reorder · right-click for options)`}
                  style={
                    tabColor
                      ? {
                          borderColor:
                            selectedBankFilter === b ? tabColor : `${tabColor}77`,
                          backgroundColor:
                            selectedBankFilter === b ? `${tabColor}24` : undefined,
                        }
                      : undefined
                  }
                  className={`h-6 px-2.5 rounded border transition-colors inline-flex items-center justify-center gap-1.5 cursor-grab active:cursor-grabbing ${
                    selectedBankFilter === b
                      ? "bg-ink text-frost border-amber-400 font-semibold"
                      : "bg-slate-dark text-mist border-steel hover:border-fog"
                  } ${
                    (dragOverBank === b && draggingBank !== b) ||
                    (draggingSceneId && dragOverSceneBank === b)
                      ? "ring-2 ring-ember border-ember"
                      : ""
                  } ${draggingBank === b ? "opacity-50" : ""}`}
                >
                  {tabColor && (
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: tabColor }}
                    />
                  )}
                  <span>{b}</span>
                  {stackableBanks[b] && (
                    <Layers className="w-2.5 h-2.5 text-plum" />
                  )}
                </button>
                );
              })}

              {/* Compact + Button to Instantly Create New Bank */}
              <button
                type="button"
                data-testid="open-add-bank-btn"
                onClick={() => {
                  let n = allBanks.length + 1;
                  while (allBanks.includes(`Bank ${n}`)) n += 1;
                  createSceneBank(`Bank ${n}`);
                }}
                title="Add Bank (double-click bank name to rename)"
                className="h-6 w-6 inline-flex items-center justify-center rounded border border-steel bg-ink text-mist hover:border-ember"
              >
                <Plus className="w-3 h-3" />
              </button>

              {/* Studio BLIND Preview Toggle */}
              <button
                type="button"
                data-testid="studio-blind-mode-btn"
                aria-pressed={studioBlindMode}
                onClick={() => setStudioBlindMode(!studioBlindMode)}
                title="Studio BLIND Preview: auto-play clicked scenes locally even when TX output is ON"
                className={`ml-auto h-6 inline-flex items-center justify-center px-2 rounded border font-mono text-[10px] font-semibold transition-colors ${
                  studioBlindMode
                    ? "bg-plum/25 border-plum text-frost"
                    : "bg-ink border-steel text-fog hover:text-mist hover:border-fog"
                }`}
              >
                BLIND
              </button>
            </div>
          </div>

          {/* Multi-Select Batch Edit Toolbar */}
          {multiSelectedSceneIds.length > 1 && (
            <div
              data-testid="batch-scene-toolbar"
              className="shrink-0 bg-cobalt/15 border-b border-cobalt px-2.5 py-1.5 flex flex-wrap items-center gap-2 text-xs font-mono"
            >
              <span className="text-frost font-semibold">
                {multiSelectedSceneIds.length} Selected:
              </span>
              <label className="flex items-center gap-1 text-fog">
                <span>In</span>
                <input
                  aria-label="Batch Fade In"
                  type="number"
                  min={0}
                  step={0.1}
                  value={batchFadeIn}
                  onChange={(e) => setBatchFadeIn(Number(e.target.value) || 0)}
                  className="h-6 w-14 bg-ink border border-steel rounded px-1.5 text-frost"
                />
              </label>
              <label className="flex items-center gap-1 text-fog">
                <span>Out</span>
                <input
                  aria-label="Batch Fade Out"
                  type="number"
                  min={0}
                  step={0.1}
                  value={batchFadeOut}
                  onChange={(e) => setBatchFadeOut(Number(e.target.value) || 0)}
                  className="h-6 w-14 bg-ink border border-steel rounded px-1.5 text-frost"
                />
              </label>
              <label className="flex items-center gap-1 text-fog">
                <span>Priority</span>
                <input
                  aria-label="Batch Priority"
                  type="number"
                  min={0}
                  max={255}
                  value={batchPriority}
                  onChange={(e) =>
                    setBatchPriority(Number(e.target.value) || 0)
                  }
                  className="h-6 w-14 bg-ink border border-steel rounded px-1.5 text-frost"
                />
              </label>
              <button
                type="button"
                data-testid="apply-batch-scene-btn"
                onClick={() =>
                  void batchUpdateSelectedScenes({
                    fade_in_sec: batchFadeIn,
                    fade_out_sec: batchFadeOut,
                    priority: batchPriority,
                  })
                }
                className="h-6 inline-flex items-center justify-center px-2.5 rounded bg-cobalt text-frost font-semibold"
              >
                Apply
              </button>
            </div>
          )}

          {/* Horizontal Bank Columns Canvas (No Separate Overlays Column) */}
          <div className="flex-1 min-h-0 overflow-auto p-2 flex flex-wrap items-start gap-2 bg-pitch">
            {bankedColumns.map(([bName, scenesInBank]) => {
              const isStackable = Boolean(stackableBanks[bName]);
              const bankColor = bankColors[bName];
              return (
                <div
                  key={bName}
                  data-testid={`bank-column-${bName}`}
                  data-bank-drop-target={bName}
                  onPointerEnter={() => {
                    if (draggingSceneId) setDragOverSceneBank(bName);
                  }}
                  style={
                    bankColor
                      ? {
                          width: `${bankColWidthPx}px`,
                          borderColor: `${bankColor}55`,
                          borderTopColor: bankColor,
                        }
                      : { width: `${bankColWidthPx}px` }
                  }
                  onDragOver={(e) => {
                    if (
                      draggingBank ||
                      e.dataTransfer.types.includes(
                        "application/x-taktlight-bank",
                      )
                    ) {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      if (dragOverBank !== bName) setDragOverBank(bName);
                    }
                  }}
                  onDragLeave={(e) => {
                    if (
                      !e.currentTarget.contains(e.relatedTarget as Node | null) &&
                      dragOverBank === bName
                    ) {
                      setDragOverBank(null);
                    }
                  }}
                  onPointerLeave={(e) => {
                    if (
                      dragOverSceneBank === bName &&
                      !e.currentTarget.contains(e.relatedTarget as Node | null)
                    ) {
                      setDragOverSceneBank(null);
                    }
                  }}
                  onDrop={(e) => {
                    const srcBank =
                      draggingBank ||
                      e.dataTransfer.getData("application/x-taktlight-bank");
                    if (srcBank) {
                      e.preventDefault();
                      e.stopPropagation();
                      reorderSceneBanks(srcBank, bName);
                    }
                    setDraggingBank(null);
                    setDragOverBank(null);
                  }}
                  className={`relative min-h-[150px] bg-slate-dark border border-steel border-t-2 border-t-amber-400/90 rounded flex flex-col overflow-hidden shrink-0 transition-opacity ${
                    (dragOverBank === bName && draggingBank !== bName) ||
                    (draggingSceneId && dragOverSceneBank === bName)
                      ? "ring-2 ring-ember border-ember"
                      : ""
                  } ${draggingBank === bName ? "opacity-50" : ""}`}
                >
                  {/* Bank Header (Drag to reorder · Right-click for Stackable / Rename / Delete) */}
                  <div
                    data-testid={`bank-header-${bName}`}
                    draggable={renamingBank !== bName}
                    onDragStart={(e) => {
                      if (renamingBank === bName) {
                        e.preventDefault();
                        return;
                      }
                      setDraggingBank(bName);
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData(
                        "application/x-taktlight-bank",
                        bName,
                      );
                    }}
                    onDragEnd={() => {
                      setDraggingBank(null);
                      setDragOverBank(null);
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setBankContextMenu({
                        bank: bName,
                        x: e.clientX,
                        y: e.clientY,
                      });
                    }}
                    title="Drag to reorder bank · Right-click for Bank Options"
                    style={
                      bankColor
                        ? {
                            backgroundColor: `${bankColor}1A`,
                            borderBottomColor: `${bankColor}44`,
                          }
                        : undefined
                    }
                    className="bg-slate border-b border-steel/70 px-2 py-1 flex flex-col gap-1 cursor-grab active:cursor-grabbing"
                  >
                    <div className="flex items-center justify-between gap-1">
                      {renamingBank === bName ? (
                        <input
                          aria-label={`Rename bank ${bName}`}
                          type="text"
                          value={renameBankValue}
                          onChange={(e) => setRenameBankValue(e.target.value)}
                          onBlur={() => {
                            void renameSceneBank(bName, renameBankValue);
                            setRenamingBank(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              void renameSceneBank(bName, renameBankValue);
                              setRenamingBank(null);
                            } else if (e.key === "Escape") {
                              setRenamingBank(null);
                            }
                          }}
                          autoFocus
                          className="w-full bg-ink border border-ember rounded px-1 py-0.5 text-xs font-mono text-frost"
                        />
                      ) : (
                        <div className="flex items-center gap-1 min-w-0">
                          {bankColor && (
                            <span
                              data-testid={`bank-color-dot-${bName}`}
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: bankColor }}
                            />
                          )}
                          <span
                            data-testid={`bank-name-${bName}`}
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              setRenamingBank(bName);
                              setRenameBankValue(bName);
                            }}
                            title="Double-click to rename bank"
                            className="font-sans text-xs font-semibold text-frost truncate cursor-text"
                          >
                            {bName}
                          </span>
                          {isStackable && (
                            <span
                              data-testid={`bank-stack-badge-${bName}`}
                              className="px-1 py-0.2 rounded bg-plum/25 border border-plum/60 font-mono text-[8px] text-plum shrink-0"
                            >
                              STACK
                            </span>
                          )}
                          {(bankEnergyTiers[bName] ||
                            autopilotColorBanks.includes(bName)) && (
                            <button
                              type="button"
                              data-testid={`bank-energy-badge-${bName}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                const cycle: (EnergyTier | "color" | null)[] = [
                                  ...ENERGY_TIERS,
                                  "color",
                                  null,
                                ];
                                const cur: EnergyTier | "color" | null =
                                  autopilotColorBanks.includes(bName)
                                    ? "color"
                                    : (bankEnergyTiers[bName] ?? null);
                                const idx = cycle.indexOf(cur);
                                const next = cycle[(idx + 1) % cycle.length];
                                setBankAutoPilotRole(bName, next);
                              }}
                              title={
                                autopilotColorBanks.includes(bName)
                                  ? "Auto-Pilot Role: Color Layer (click to cycle, right-click bank to change)"
                                  : `Auto-Pilot Role: ${formatEnergyTierShortLabel(bankEnergyTiers[bName])} FX (click to cycle, right-click bank to change)`
                              }
                              className={`px-1 py-0.2 rounded border font-mono text-[8px] font-semibold uppercase shrink-0 ${
                                autopilotColorBanks.includes(bName)
                                  ? BANK_COLOR_ROLE_BADGE
                                  : BANK_ENERGY_BADGE[bankEnergyTiers[bName]]
                              }`}
                            >
                              {autopilotColorBanks.includes(bName)
                                ? "COL"
                                : formatEnergyTierShortLabel(
                                    bankEnergyTiers[bName],
                                  )}
                            </button>
                          )}
                        </div>
                      )}
                      <button
                        type="button"
                        data-testid={`bank-menu-btn-${bName}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          const rect = e.currentTarget.getBoundingClientRect();
                          setBankContextMenu({
                            bank: bName,
                            x: rect.left,
                            y: rect.bottom + 4,
                          });
                        }}
                        title="Bank Options (Recolor, Stackable, Rename, Delete)"
                        className="h-5 w-5 inline-flex items-center justify-center rounded text-fog hover:text-frost hover:bg-ink shrink-0"
                      >
                        <ChevronDown className="w-3 h-3" />
                      </button>
                    </div>

                    {/* Mini Bank Transport Strip: Pause/Stop All + Quick Add Scene */}
                    <div className="flex items-center justify-between gap-1 pt-0.5 border-t border-steel/40">
                      <button
                        type="button"
                        onClick={() => void releaseBankScenes(bName)}
                        title={`Stop active scenes in ${bName}`}
                        className="h-5 w-5 inline-flex items-center justify-center rounded text-fog hover:text-frost hover:bg-ink"
                      >
                        <Pause className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        data-testid={`quick-add-scene-${bName}`}
                        onClick={() => {
                          setInspectorRailTab("fx");
                          void createQuickSceneInBank(bName);
                        }}
                        title={`Add Scene to ${bName}`}
                        className="h-5 w-5 inline-flex items-center justify-center rounded text-fog hover:text-ember hover:bg-ink"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Scene Tiles List */}
                  <div className="p-1.5 flex flex-col gap-1.5 flex-1">
                    {scenesInBank.length === 0 ? (
                      <div className="font-mono text-[10px] text-fog py-4 text-center">
                        Empty
                      </div>
                    ) : (
                      scenesInBank.map((sc) => renderSceneTile(sc, bankColor))
                    )}
                  </div>
                  {/* Bank Column Drag-Resize Handle (#70) */}
                  <div
                    role="separator"
                    aria-orientation="vertical"
                    aria-label={`Resize ${bName} column width`}
                    data-testid={`bank-resize-${bName}`}
                    title="Drag to resize bank columns · Double-click to reset"
                    onDoubleClick={() =>
                      updateBankColWidth(DEFAULT_BANK_COL_WIDTH_PX)
                    }
                    onPointerDown={(e) => {
                      if (e.button !== 0) return;
                      e.preventDefault();
                      e.stopPropagation();
                      const startX = e.clientX;
                      const startWidth = bankColWidthPx;
                      const onMove = (ev: PointerEvent) => {
                        updateBankColWidth(startWidth + (ev.clientX - startX));
                      };
                      const onUp = () => {
                        window.removeEventListener("pointermove", onMove);
                        window.removeEventListener("pointerup", onUp);
                      };
                      window.addEventListener("pointermove", onMove);
                      window.addEventListener("pointerup", onUp);
                    }}
                    className="absolute top-0 right-0 bottom-0 w-1.5 cursor-col-resize hover:bg-ember/60 transition-colors"
                  />
                </div>
              );
            })}
          </div>
        </section>

        {/* RIGHT: DASLIGHT 5 SCENE / FX INSPECTOR + FAR-RIGHT TOOL RAIL */}
        {showRightInspector && (
          <>
            <SplitHandle
              orientation="vertical"
              testId="split-scene-inspector"
              ariaLabel="Resize Scene Banks and FX Inspector"
              className="hidden xl:flex"
              onDragDelta={(deltaPx) =>
                setStudioLayout({
                  inspectorWidthPx:
                    useTaktStore.getState().studioLayout.inspectorWidthPx -
                    deltaPx,
                })
              }
              onDoubleClick={() =>
                setStudioLayout({
                  inspectorWidthPx: DEFAULT_STUDIO_LAYOUT.inspectorWidthPx,
                })
              }
            />
            <section
              data-testid="daslight-fx-rack"
              style={{
                ["--inspector-w" as string]: `${studioLayout.inspectorWidthPx}px`,
              }}
              className="w-full xl:w-[var(--inspector-w)] shrink-0 bg-slate-dark border border-steel rounded flex min-h-0 overflow-hidden"
            >
            {/* Inspector Main Body */}
            <div className="flex-1 min-w-0 flex flex-col min-h-0">
              {/* Inspector Top Scene Header */}
              <div className="shrink-0 bg-slate border-b border-steel px-2.5 py-1.5 flex items-center justify-between gap-2">
                <span className="font-sans text-xs font-semibold text-amber-400 truncate">
                  {selectedScene ? selectedScene.name : "No Scene Selected"}
                </span>

                <div className="flex items-center gap-1 shrink-0">
                  {selectedScene &&
                    selectedScenePrimaryBlock &&
                    (blockUsageCounts[selectedScenePrimaryBlock.id] ?? 1) >
                      1 && (
                      <button
                        type="button"
                        data-testid="make-fx-block-unique-btn"
                        onClick={() =>
                          void makeFxBlockUniqueForScene(
                            selectedScene.id,
                            selectedScenePrimaryBlock.id,
                          )
                        }
                        className="h-6 inline-flex items-center justify-center gap-1 px-1.5 rounded bg-ink border border-pine text-pine font-mono text-[10px]"
                        title="Make FX Block Unique to this Scene"
                      >
                        <Link2 className="w-3 h-3" />
                        <span>Unique</span>
                      </button>
                    )}

                  {selectedScene && (() => {
                    const selInst = activeById.get(selectedScene.id);
                    const isRun = Boolean(selInst && selInst.release_t_sec === null);
                    return (
                      <button
                        type="button"
                        onClick={() => {
                          if (isRun) void releaseScene(selectedScene.id);
                          else void triggerScene(selectedScene.id);
                        }}
                        title={isRun ? "Stop Selected Scene" : "Play Selected Scene"}
                        className="h-6 w-6 inline-flex items-center justify-center rounded bg-ink border border-steel text-mist hover:border-ember"
                      >
                        {isRun ? (
                          <Square className="w-3 h-3 text-signal" />
                        ) : (
                          <Play className="w-3 h-3" />
                        )}
                      </button>
                    );
                  })()}
                </div>
              </div>

              {/* Always-Visible Scene Target Selector (#68: Current Selection / Use Selection + diff highlight) */}
              {selectedScene &&
                !selectedScene.timeline_ref &&
                !selectedScenePrimaryBlock?.elements.some(
                  (el) => el.kind === "scene_sequence" || el.kind === "scene_stack",
                ) && (() => {
                  const applySceneTarget = (nextTarget: string) => {
                    const resolved = nextTarget || "all";
                    setFxTargetGroup(resolved);
                    void upsertScene({
                      ...selectedScene,
                      target_group: resolved === "all" ? null : resolved,
                    });
                    if (selectedScenePrimaryBlock) {
                      const st = useTaktStore.getState();
                      const nextElements = st.gizmoAutoFit
                        ? selectedScenePrimaryBlock.elements.map((el) => {
                            if (el.kind !== "spatial_shader_2d") return el;
                            const b = computeTargetGizmoBounds({
                              compiledCells: st.compiledCells,
                              patch: st.showState.patch,
                              groups: st.showState.groups,
                              targetGroup: resolved,
                              fallbackFixtureIds: st.selectedFixtureIds,
                            });
                            return {
                              ...el,
                              center_x: b.centerX,
                              center_y: b.centerY,
                              box_half_x: b.boxHalfX,
                              box_half_y: b.boxHalfY,
                              spatial_freq: b.spatialFreq,
                            };
                          })
                        : selectedScenePrimaryBlock.elements;
                      void upsertFxBlock({
                        ...selectedScenePrimaryBlock,
                        target_group: resolved,
                        elements: nextElements,
                      });
                    }
                  };
                  const selectionDiffers = Boolean(
                    currentSelectionTarget &&
                      currentSelectionTarget.value !== effectiveSceneTarget,
                  );
                  return (
                    <div
                      data-testid="scene-target-bar"
                      data-selection-differs={selectionDiffers ? "true" : "false"}
                      className={`shrink-0 bg-pitch border-b px-2.5 py-1 flex items-center justify-between gap-1.5 font-mono text-[10px] transition-colors ${
                        selectionDiffers
                          ? "border-ember/80 bg-ember/10"
                          : "border-steel/70"
                      }`}
                    >
                      <span className="text-fog uppercase shrink-0 flex items-center gap-1">
                        <span>Target</span>
                        <HelpTooltip text="Selects which fixtures or group this scene drives. Updates both the Scene and its FX block." />
                      </span>
                      <select
                        aria-label="Scene Target"
                        data-testid="scene-target-select"
                        value={effectiveSceneTarget}
                        onChange={(e) => applySceneTarget(e.target.value)}
                        className={`flex-1 min-w-0 h-6 bg-ink border rounded px-1.5 text-[10px] text-frost focus:outline-none focus:border-ember ${
                          selectionDiffers
                            ? "border-ember ring-1 ring-ember/50"
                            : "border-steel"
                        }`}
                      >
                        {targetOptions.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      {currentSelectionTarget && (
                        <button
                          type="button"
                          data-testid="scene-target-use-selection-btn"
                          onClick={() =>
                            applySceneTarget(currentSelectionTarget.value)
                          }
                          title={`Apply ${currentSelectionTarget.label} to this scene's Target`}
                          className={`h-6 px-1.5 rounded border font-mono text-[9px] inline-flex items-center gap-1 shrink-0 transition-colors ${
                            selectionDiffers
                              ? "border-ember bg-ember/25 text-frost font-semibold animate-pulse"
                              : "border-steel bg-ink text-mist hover:border-ember"
                          }`}
                        >
                          <Crosshair className="w-2.5 h-2.5 text-ember" />
                          <span>Use Selection</span>
                        </button>
                      )}
                      <span
                        data-testid="scene-target-beam-count"
                        className="text-fog shrink-0"
                      >
                        {targetBeamCount}b
                      </span>
                    </div>
                  );
                })()}

              {/* Honest WYSIWYG Dark-Output Hint (#40, #41) */}
              {selectedScene &&
                !selectedScene.timeline_ref &&
                showState.patch.length > 0 &&
                darkHintDismissedForScene !== selectedScene.id &&
                (() => {
                  const selInst = activeById.get(selectedScene.id);
                  const isRunningNow = Boolean(
                    selInst && selInst.release_t_sec === null,
                  );
                  if (!isRunningNow) return null;
                  const els = selectedScenePrimaryBlock?.elements ?? [];
                  const hasColorEl = els.some(
                    (el) =>
                      el.kind === "audio_meter" ||
                      el.kind === "scene_stack" ||
                      (el.kind === "step_phaser" &&
                        el.steps.some((s) => Boolean(s.color))) ||
                      (el.kind !== "scene_sequence" &&
                        el.kind !== "motion_2d" &&
                        el.kind !== "strobe" &&
                        el.kind !== "step_phaser" &&
                        el.trait === "color") ||
                      (el.kind === "strobe" && Boolean(el.flash_color_hex)),
                  );
                  const staticDimmerEl = els.find(
                    (el): el is Extract<FxElementDef, { kind: "static_trait" }> =>
                      el.kind === "static_trait" &&
                      (el.trait === "dimmer" || el.trait === "master_dimmer"),
                  );
                  const hasDimmerFx = els.some(
                    (el) =>
                      el.kind === "strobe" ||
                      el.kind === "audio_meter" ||
                      el.kind === "scene_stack" ||
                      (el.kind === "step_phaser" &&
                        el.steps.some((s) => s.dimmer != null)) ||
                      (el.kind !== "static_trait" &&
                        el.kind !== "scene_sequence" &&
                        el.kind !== "motion_2d" &&
                        el.kind !== "step_phaser" &&
                        (el.trait === "dimmer" || el.trait === "master_dimmer")),
                  );
                  const hasFixtureMasterDimmer = showState.patch.some((fx) => {
                    const detail = fixtureDetailsCache[fx.profile];
                    const mode = detail?.expanded_modes.find(
                      (m) => m.name === fx.mode,
                    );
                    return Boolean(
                      mode?.channels.some(
                        (ch) =>
                          ch.target.scope === "fixture" &&
                          ch.role.kind === "intensity",
                      ),
                    );
                  });
                  const zeroDimmer =
                    !hasDimmerFx &&
                    ((staticDimmerEl !== undefined &&
                      (staticDimmerEl.value_start ?? 0) <= 0.001 &&
                      (staticDimmerEl.value_end ?? 0) <= 0.001) ||
                      (staticDimmerEl === undefined && hasFixtureMasterDimmer));
                  const missingColor = !hasColorEl;
                  if (!missingColor && !zeroDimmer) return null;
                  return (
                    <div
                      data-testid="studio-dark-output-hint"
                      className="shrink-0 bg-ink border-b border-ember/60 px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-1.5 font-mono text-[10px]"
                    >
                      <span className="text-mist">
                        Scene outputs dark (
                        {missingColor && zeroDimmer
                          ? "no Color & 0% Dimmer"
                          : missingColor
                            ? "no Color set"
                            : "0% Dimmer"}
                        )
                      </span>
                      <div className="flex items-center gap-1">
                        {missingColor && (
                          <button
                            type="button"
                            data-testid="dark-hint-set-white-btn"
                            onClick={() => {
                              const blockId =
                                selectedScenePrimaryBlock?.id ??
                                `blk_scene_${selectedScene.id}`;
                              const nextEls: FxElementDef[] = [
                                ...(selectedScenePrimaryBlock?.elements ?? []),
                                {
                                  kind: "static_trait",
                                  trait: "color",
                                  op: "ltp",
                                  palette_ref: null,
                                  hex_start: "#FFFFFF",
                                  hex_end: "#FFFFFF",
                                  value_start: 1,
                                  value_end: 1,
                                  order: null,
                                },
                              ];
                              void upsertFxBlock({
                                id: blockId,
                                name:
                                  selectedScenePrimaryBlock?.name ??
                                  `${selectedScene.name} Look`,
                                target_group:
                                  selectedScene.target_group ??
                                  selectedScenePrimaryBlock?.target_group ??
                                  "all",
                                duration_beats:
                                  selectedScenePrimaryBlock?.duration_beats ?? 4,
                                duration_sec:
                                  selectedScenePrimaryBlock?.duration_sec ?? null,
                                loop_block:
                                  selectedScenePrimaryBlock?.loop_block ?? true,
                                elements: nextEls,
                              }).then(() => {
                                if (!selectedScene.block_refs.includes(blockId)) {
                                  void upsertScene({
                                    ...selectedScene,
                                    block_refs: [blockId],
                                  });
                                }
                              });
                            }}
                            className="px-1.5 py-0.5 rounded border border-steel bg-slate-dark text-frost hover:border-ember"
                          >
                            + Set White
                          </button>
                        )}
                        {zeroDimmer && (
                          <button
                            type="button"
                            data-testid="dark-hint-set-dimmer-btn"
                            onClick={() => {
                              const blockId =
                                selectedScenePrimaryBlock?.id ??
                                `blk_scene_${selectedScene.id}`;
                              const existing =
                                selectedScenePrimaryBlock?.elements ?? [];
                              const hasStaticDimmer = existing.some(
                                (el) =>
                                  el.kind === "static_trait" &&
                                  (el.trait === "dimmer" ||
                                    el.trait === "master_dimmer"),
                              );
                              const nextEls: FxElementDef[] = hasStaticDimmer
                                ? existing.map((el) =>
                                    el.kind === "static_trait" &&
                                    (el.trait === "dimmer" ||
                                      el.trait === "master_dimmer")
                                      ? { ...el, value_start: 1, value_end: 1 }
                                      : el,
                                  )
                                : [
                                    ...existing,
                                    {
                                      kind: "static_trait",
                                      trait: hasFixtureMasterDimmer
                                        ? "master_dimmer"
                                        : "dimmer",
                                      op: "htp",
                                      palette_ref: null,
                                      value_start: 1,
                                      value_end: 1,
                                      order: null,
                                    },
                                  ];
                              void upsertFxBlock({
                                id: blockId,
                                name:
                                  selectedScenePrimaryBlock?.name ??
                                  `${selectedScene.name} Look`,
                                target_group:
                                  selectedScene.target_group ??
                                  selectedScenePrimaryBlock?.target_group ??
                                  "all",
                                duration_beats:
                                  selectedScenePrimaryBlock?.duration_beats ?? 4,
                                duration_sec:
                                  selectedScenePrimaryBlock?.duration_sec ?? null,
                                loop_block:
                                  selectedScenePrimaryBlock?.loop_block ?? true,
                                elements: nextEls,
                              }).then(() => {
                                if (!selectedScene.block_refs.includes(blockId)) {
                                  void upsertScene({
                                    ...selectedScene,
                                    block_refs: [blockId],
                                  });
                                }
                              });
                            }}
                            className="px-1.5 py-0.5 rounded border border-steel bg-slate-dark text-frost hover:border-ember"
                          >
                            + Set Dimmer 100%
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label="Dismiss dark output hint"
                          onClick={() =>
                            setDarkHintDismissedForScene(selectedScene.id)
                          }
                          className="px-1 text-fog hover:text-frost"
                        >
                          ×
                        </button>
                      </div>
                    </div>
                  );
                })()}

              {/* Scrollable Inspector Content (#84: block scroll box wraps flex-col) */}
              <div
                ref={inspectorScrollRef}
                data-testid="scene-inspector-scroll"
                onScroll={(e) => {
                  inspectorScrollTopRef.current = e.currentTarget.scrollTop;
                }}
                className="flex-1 min-h-0 overflow-y-auto p-2.5"
              >
                <div className="flex flex-col gap-2">
                {selectedScene?.timeline_ref && inspectorRailTab === "fx" ? (
                  <TimelineRightInspector timelineId={selectedScene.timeline_ref} />
                ) : !selectedScene?.timeline_ref && (selectedScene || fxPickerMode) && inspectorRailTab === "fx" && (
                  <>
                    {/* UNIFIED FX PICKER + SEQUENCE & TIMELINE (2D/1D selected inside each FX) */}
                    {fxPickerMode ? (
                      <div className="flex flex-col gap-2 pt-1">
                        <div
                          data-testid="daslight-fx-picker-grid"
                          className="flex flex-col gap-2"
                        >
                          <div className="font-mono text-[9px] uppercase tracking-wider text-fog">
                            FX Generators
                          </div>
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              data-testid="fx-picker-tile-color_mappings"
                              onClick={() =>
                                void pickDaslightFxTile(
                                  "color_mappings",
                                  fxAppendMode,
                                )
                              }
                              className="h-9 rounded bg-ink border border-steel hover:border-ember hover:bg-slate-dark font-mono text-[11px] font-semibold text-frost inline-flex items-center gap-1.5 px-2.5 transition-colors"
                            >
                              <Palette className="w-3.5 h-3.5 text-ember shrink-0" />
                              <span className="truncate">COLOR FX</span>
                            </button>

                            <button
                              type="button"
                              data-testid="fx-picker-tile-mappings"
                              onClick={() =>
                                void pickDaslightFxTile("mappings", fxAppendMode)
                              }
                              className="h-9 rounded bg-ink border border-steel hover:border-ember hover:bg-slate-dark font-mono text-[11px] font-semibold text-frost inline-flex items-center gap-1.5 px-2.5 transition-colors"
                            >
                              <Activity className="w-3.5 h-3.5 text-ember shrink-0" />
                              <span className="truncate">DIMMER WAVE</span>
                            </button>

                            <button
                              type="button"
                              data-testid="fx-picker-tile-chaser_fx"
                              onClick={() =>
                                void pickDaslightFxTile("chaser_fx", fxAppendMode)
                              }
                              className="h-9 rounded bg-ink border border-steel hover:border-ember hover:bg-slate-dark font-mono text-[11px] font-semibold text-frost inline-flex items-center gap-1.5 px-2.5 transition-colors"
                            >
                              <Sparkles className="w-3.5 h-3.5 text-ember shrink-0" />
                              <span className="truncate">STEP CHASER</span>
                            </button>

                            <button
                              type="button"
                              data-testid="fx-picker-tile-value_fx"
                              onClick={() =>
                                void pickDaslightFxTile("value_fx", fxAppendMode)
                              }
                              className="h-9 rounded bg-ink border border-steel hover:border-ember hover:bg-slate-dark font-mono text-[11px] font-semibold text-frost inline-flex items-center gap-1.5 px-2.5 transition-colors"
                            >
                              <BarChart3 className="w-3.5 h-3.5 text-ember shrink-0" />
                              <span className="truncate">DIMMER STEP</span>
                            </button>

                            <button
                              type="button"
                              data-testid="fx-picker-tile-motion_2d"
                              title="Procedural Circle, Figure-8, and Lissajous Pan/Tilt motion for Moving Heads"
                              onClick={() =>
                                void pickDaslightFxTile("motion_2d", fxAppendMode)
                              }
                              className="h-9 rounded bg-ink border border-steel hover:border-ember hover:bg-slate-dark font-mono text-[11px] font-semibold text-frost inline-flex items-center gap-1.5 px-2.5 transition-colors"
                            >
                              <Orbit className="w-3.5 h-3.5 text-ember shrink-0" />
                              <span className="truncate">MOTION 2D</span>
                            </button>

                            <button
                              type="button"
                              data-testid="fx-picker-tile-strobe"
                              title="Dedicated Strobe FX with Software 44 Hz sync, Async Random, and Hardware Shutter opt-in"
                              onClick={() =>
                                void pickDaslightFxTile("strobe", fxAppendMode)
                              }
                              className="h-9 rounded bg-ink border border-steel hover:border-ember hover:bg-slate-dark font-mono text-[11px] font-semibold text-frost inline-flex items-center gap-1.5 px-2.5 transition-colors"
                            >
                              <Zap className="w-3.5 h-3.5 text-ember shrink-0" />
                              <span className="truncate">STROBE</span>
                            </button>

                            <button
                              type="button"
                              data-testid="fx-picker-tile-audio_meter"
                              title="Audio-reactive VU / Bass / 24-Band Spectrum meter FX"
                              onClick={() =>
                                void pickDaslightFxTile(
                                  "audio_meter",
                                  fxAppendMode,
                                )
                              }
                              className="h-9 rounded bg-ink border border-steel hover:border-ember hover:bg-slate-dark font-mono text-[11px] font-semibold text-frost inline-flex items-center gap-1.5 px-2.5 transition-colors"
                            >
                              <Volume2 className="w-3.5 h-3.5 text-ember shrink-0" />
                              <span className="truncate">AUDIO METER</span>
                            </button>

                            <button
                              type="button"
                              data-testid="fx-picker-tile-step_phaser"
                              title="Multi-attribute 2..N step phaser (Dimmer, Color, Pan/Tilt, Beam, Shutter)"
                              onClick={() =>
                                void pickDaslightFxTile(
                                  "step_phaser",
                                  fxAppendMode,
                                )
                              }
                              className="h-9 rounded bg-ink border border-steel hover:border-ember hover:bg-slate-dark font-mono text-[11px] font-semibold text-frost inline-flex items-center gap-1.5 px-2.5 transition-colors"
                            >
                              <Sliders className="w-3.5 h-3.5 text-ember shrink-0" />
                              <span className="truncate">STEP PHASER</span>
                            </button>
                          </div>

                          <div className="border-t border-steel/50 pt-1.5 font-mono text-[9px] uppercase tracking-wider text-fog">
                            Composite Scenes
                          </div>
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              data-testid="fx-picker-tile-scene_sequence"
                              title="Chain existing scenes into a timeline-compatible step sequence"
                              onClick={() =>
                                void pickDaslightFxTile(
                                  "scene_sequence",
                                  fxAppendMode,
                                )
                              }
                              className="h-9 rounded bg-ink border border-steel hover:border-ember hover:bg-slate-dark font-mono text-[11px] font-semibold text-frost inline-flex items-center gap-1.5 px-2.5 transition-colors"
                            >
                              <ListOrdered className="w-3.5 h-3.5 text-ember shrink-0" />
                              <span className="truncate">SEQUENCE</span>
                            </button>

                            <button
                              type="button"
                              data-testid="fx-picker-tile-scene_stack"
                              title="Layer multiple scenes in parallel with isolated bottom-overrides-top LTP"
                              onClick={() =>
                                void pickDaslightFxTile(
                                  "scene_stack",
                                  fxAppendMode,
                                )
                              }
                              className="h-9 rounded bg-ink border border-steel hover:border-ember hover:bg-slate-dark font-mono text-[11px] font-semibold text-frost inline-flex items-center gap-1.5 px-2.5 transition-colors"
                            >
                              <Layers className="w-3.5 h-3.5 text-ember shrink-0" />
                              <span className="truncate">SCENE STACK</span>
                            </button>

                            {!fxAppendMode && (
                              <button
                                type="button"
                                data-testid="fx-picker-tile-timeline"
                                title="Convert this scene into a multi-track audio and lighting Timeline"
                                onClick={() => {
                                  void (async () => {
                                    const sc =
                                      selectedScene ??
                                      (await createQuickSceneInBank(
                                        allBanks[0] ?? "Bank 1",
                                      ));
                                    await convertSceneToTimeline(sc.id);
                                  })();
                                }}
                                className="h-9 rounded bg-ink border border-steel hover:border-ember hover:bg-slate-dark font-mono text-[11px] font-semibold text-frost inline-flex items-center gap-1.5 px-2.5 transition-colors"
                              >
                                <AudioWaveform className="w-3.5 h-3.5 text-ember shrink-0" />
                                <span className="truncate">TIMELINE</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {fxAppendMode && proceduralElements.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setFxAppendMode(false);
                              setFxPickerMode(false);
                            }}
                            className="py-1 rounded border border-steel bg-pitch font-mono text-[10px] text-fog hover:text-frost"
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    ) : (
                      <>
                        {/* Sub-header: Procedural FX Stack Tabs + Choice Matrix Return */}
                        <div className="flex items-center justify-between gap-1 border-b border-steel/60 pb-1.5">
                          <div className="flex items-center gap-1 overflow-x-auto">
                            {selectedScenePrimaryBlock &&
                              proceduralElements.map((el, idx) => (
                                <button
                                  key={`${el.kind}-${"trait" in el ? el.trait : "seq"}-${idx}`}
                                  type="button"
                                  data-testid={`fx-stack-tab-${idx}`}
                                  onClick={() => {
                                    setActiveElementIdx(idx);
                                    loadElementIntoEditor(
                                      selectedScenePrimaryBlock,
                                      idx,
                                    );
                                    setFxPickerMode(false);
                                  }}
                                  className={`h-6 inline-flex items-center justify-center px-2 rounded font-mono text-[10px] border shrink-0 ${
                                    activeElementIdx === idx
                                      ? "bg-ink border-ember text-frost font-semibold"
                                      : "bg-pitch border-steel text-fog hover:text-mist"
                                  }`}
                                >
                                  {describeElementShort(el)}
                                </button>
                              ))}
                          </div>

                          <button
                            type="button"
                            data-testid="toggle-fx-picker-btn"
                            aria-label="Back to FX Picker"
                            onClick={() => {
                              setFxAppendMode(false);
                              setFxPickerMode(true);
                            }}
                            title="Back to FX Choice Matrix (keeps current FX layer; use trash button below to delete)"
                            className="h-6 w-6 inline-flex items-center justify-center rounded text-fog hover:text-frost hover:bg-ink shrink-0"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {/* Locked FX Submenu Header + [2D Stage | 1D Order] Switcher (#37) */}
                        <div className="flex items-center justify-between gap-2 px-0.5">
                          <div
                            data-testid={`fx-submenu-header-${activeSubmenu}`}
                            className="font-mono text-[10px] font-semibold tracking-wider text-amber-400"
                          >
                            {submenuLabel(activeSubmenu)}
                          </div>
                          {(activeSubmenu === "color_mappings" ||
                            activeSubmenu === "color_fx" ||
                            activeSubmenu === "mappings" ||
                            activeSubmenu === "curve_fx") && (
                            <div
                              data-testid="fx-dimension-switcher"
                              className="inline-flex rounded border border-steel bg-ink overflow-hidden font-mono text-[9px]"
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
                                  className={`px-1.5 py-0.5 rounded border text-[9px] font-mono shrink-0 ${
                                    fxRateCycles === 0
                                      ? "bg-amber/20 border-amber text-amber"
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

                        {/* LOCKED SUBMENU 3: CHASER FX */}
                        {activeSubmenu === "chaser_fx" && (
                          <div className="bg-pitch border border-steel rounded p-2 flex flex-col gap-2 font-mono text-[10px]">
                            <div
                              data-testid="step-chase-preview-bar"
                              className="flex gap-1 bg-void p-1 rounded border border-steel/60"
                            >
                              {stepPreview.blocks.map((blk) => (
                                <div
                                  key={blk.index}
                                  className="flex-1 h-5 rounded-sm border border-steel/60 flex items-center justify-center font-mono text-[9px] text-frost"
                                  style={{
                                    backgroundColor:
                                      fxTrait === "color" && fxChaseColorHex
                                        ? blk.level > 0.1
                                          ? fxChaseColorHex
                                          : fxBgColorHex || "#0D1117"
                                        : `rgba(255, 85, 0, ${0.12 + blk.level * 0.88})`,
                                  }}
                                >
                                  {blk.index}
                                </div>
                              ))}
                            </div>

                            {/* Trait-Space Step Chaser Color / Background Mode (#38.1) */}
                            <div className="rounded border border-steel/70 bg-slate-dark p-1.5 flex flex-col gap-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-fog">Color Chase Mode</span>
                                <button
                                  type="button"
                                  data-testid="step-chase-color-mode-toggle"
                                  aria-pressed={fxTrait === "color"}
                                  onClick={() => {
                                    if (fxTrait === "color") {
                                      setFxTrait("dimmer");
                                      setFxChaseColorHex("");
                                      setFxBgColorHex("");
                                      void syncSelectedSceneBlock({
                                        trait: "dimmer",
                                        chaseColorHex: null,
                                        bgColorHex: null,
                                      });
                                    } else {
                                      const nextChase =
                                        fxChaseColorHex || "#FF5500";
                                      setFxTrait("color");
                                      setFxChaseColorHex(nextChase);
                                      void syncSelectedSceneBlock({
                                        trait: "color",
                                        chaseColorHex: nextChase,
                                        bgColorHex: fxBgColorHex || null,
                                      });
                                    }
                                  }}
                                  className={`px-2 py-0.5 rounded border text-[9px] font-semibold ${
                                    fxTrait === "color"
                                      ? "bg-ember/25 border-ember text-frost"
                                      : "bg-ink border-steel text-fog hover:text-mist"
                                  }`}
                                >
                                  {fxTrait === "color" ? "Color ON" : "Dimmer Only"}
                                </button>
                              </div>
                              {fxTrait === "color" && (
                                <div className="flex items-center justify-between gap-2">
                                  <label className="flex items-center gap-1.5 text-fog">
                                    <span>Chase</span>
                                    <input
                                      type="color"
                                      aria-label="Step Chase Color"
                                      data-testid="step-chase-fg-color"
                                      value={fxChaseColorHex || "#FF5500"}
                                      onChange={(e) => {
                                        const hex = e.target.value.toUpperCase();
                                        setFxChaseColorHex(hex);
                                        void syncSelectedSceneBlock({
                                          trait: "color",
                                          chaseColorHex: hex,
                                        });
                                      }}
                                      className="w-6 h-5 bg-transparent border border-steel rounded cursor-pointer"
                                    />
                                  </label>
                                  <label className="flex items-center gap-1.5 text-fog">
                                    <span>Bg</span>
                                    <input
                                      type="color"
                                      aria-label="Step Chase Background Color"
                                      data-testid="step-chase-bg-color"
                                      value={fxBgColorHex || "#000000"}
                                      onChange={(e) => {
                                        const hex = e.target.value.toUpperCase();
                                        setFxBgColorHex(hex);
                                        void syncSelectedSceneBlock({
                                          trait: "color",
                                          bgColorHex: hex,
                                        });
                                      }}
                                      className="w-6 h-5 bg-transparent border border-steel rounded cursor-pointer"
                                    />
                                    {fxBgColorHex && (
                                      <button
                                        type="button"
                                        data-testid="step-chase-clear-bg-btn"
                                        onClick={() => {
                                          setFxBgColorHex("");
                                          void syncSelectedSceneBlock({
                                            trait: "color",
                                            bgColorHex: null,
                                          });
                                        }}
                                        className="text-[9px] text-fog hover:text-frost"
                                        title="Clear background color (blackout off cells)"
                                      >
                                        ×
                                      </button>
                                    )}
                                  </label>
                                </div>
                              )}
                              {fxTrait === "color" && (
                                <div
                                  data-testid="step-chase-multi-colors"
                                  className="flex flex-col gap-1.5 pt-1 border-t border-steel/40"
                                >
                                  <div className="flex items-center justify-between gap-1">
                                    <span className="text-[9px] text-fog uppercase">
                                      Multi-Color List
                                    </span>
                                    <button
                                      type="button"
                                      data-testid="step-chase-add-color-btn"
                                      onClick={() => {
                                        const defaults = [
                                          "#FF3300",
                                          "#00AAFF",
                                          "#00FF88",
                                          "#FFCC00",
                                        ];
                                        const next = [
                                          ...fxChaseColors,
                                          defaults[
                                            fxChaseColors.length %
                                              defaults.length
                                          ],
                                        ];
                                        setFxChaseColors(next);
                                        void syncSelectedSceneBlock({
                                          trait: "color",
                                          chaseColors: next,
                                        });
                                      }}
                                      className="h-5 px-1.5 rounded bg-ink border border-steel hover:border-ember text-[9px] text-frost inline-flex items-center gap-0.5"
                                    >
                                      <Plus className="w-2.5 h-2.5" />
                                      <span>Color</span>
                                    </button>
                                  </div>
                                  {fxChaseColors.length > 0 && (
                                    <>
                                      <div className="flex flex-wrap items-center gap-1">
                                        {fxChaseColors.map((hex, cIdx) => (
                                          <div
                                            key={cIdx}
                                            className="inline-flex items-center gap-0.5 bg-ink border border-steel rounded px-1 h-6"
                                          >
                                            <input
                                              type="color"
                                              aria-label={`Chase Color ${cIdx + 1}`}
                                              value={hex}
                                              onChange={(e) => {
                                                const next = fxChaseColors.map(
                                                  (c, i) =>
                                                    i === cIdx
                                                      ? e.target.value.toUpperCase()
                                                      : c,
                                                );
                                                setFxChaseColors(next);
                                                void syncSelectedSceneBlock({
                                                  trait: "color",
                                                  chaseColors: next,
                                                });
                                              }}
                                              className="w-4 h-4 bg-transparent border-0 cursor-pointer"
                                            />
                                            <button
                                              type="button"
                                              aria-label={`Remove Chase Color ${cIdx + 1}`}
                                              onClick={() => {
                                                const next =
                                                  fxChaseColors.filter(
                                                    (_, i) => i !== cIdx,
                                                  );
                                                setFxChaseColors(next);
                                                void syncSelectedSceneBlock({
                                                  trait: "color",
                                                  chaseColors: next,
                                                });
                                              }}
                                              className="text-[9px] text-fog hover:text-signal"
                                            >
                                              ×
                                            </button>
                                          </div>
                                        ))}
                                      </div>
                                      <label className="flex items-center justify-between gap-2">
                                        <span className="text-[9px] text-fog">
                                          Assign
                                        </span>
                                        <select
                                          aria-label="Step Chase Multi-Color Mode"
                                          data-testid="step-chase-color-mode-select"
                                          value={fxChaseColorMode}
                                          onChange={(e) => {
                                            const m = e.target.value;
                                            setFxChaseColorMode(m);
                                            void syncSelectedSceneBlock({
                                              trait: "color",
                                              chaseColorMode: m,
                                            });
                                          }}
                                          className="h-6 bg-ink border border-steel rounded px-1.5 text-[10px] text-frost"
                                        >
                                          <option value="cycle">Cycle</option>
                                          <option value="random_step">
                                            Random (per Step)
                                          </option>
                                          <option value="random_fixture">
                                            Random (per Fixture)
                                          </option>
                                        </select>
                                      </label>
                                    </>
                                  )}
                                </div>
                              )}
                            </div>

                            <div className="flex items-center justify-between gap-2">
                              <span className="text-fog">One Way Only</span>
                              <Switch
                                ariaLabel="One Way Only"
                                checked={fxOneWay}
                                onChange={(ow) => {
                                  setFxOneWay(ow);
                                  void syncSelectedSceneBlock({ oneWay: ow });
                                }}
                              />
                            </div>

                            <div className="flex items-center justify-between gap-2">
                              <span className="text-fog">Fading / Comet</span>
                              <Switch
                                ariaLabel="Chaser Fading"
                                checked={
                                  fxFade > 0 ||
                                  (fxLeadFade ?? 0) > 0 ||
                                  (fxTailFade ?? 0) > 0
                                }
                                onChange={(checked) => {
                                  const nextFade = checked ? 0.5 : 0;
                                  setFxFade(nextFade);
                                  setFxLeadFade(checked ? 0 : null);
                                  setFxTailFade(checked ? 0.65 : null);
                                  void syncSelectedSceneBlock({
                                    fade: nextFade,
                                    leadFade: checked ? 0 : null,
                                    tailFade: checked ? 0.65 : null,
                                  });
                                }}
                              />
                            </div>

                            {(fxFade > 0 ||
                              fxLeadFade !== null ||
                              fxTailFade !== null) && (
                              <div className="flex flex-col gap-1.5">
                                <NumericSlider
                                  layout="stacked"
                                  label="Lead Fade"
                                  ariaLabel="Step Chase Lead Fade Pct"
                                  value={Math.round(
                                    (fxLeadFade ?? fxFade) * 100,
                                  )}
                                  defaultValue={0}
                                  min={0}
                                  max={100}
                                  step={5}
                                  unit="%"
                                  precision={0}
                                  onChange={(pct) => {
                                    const lf = pct / 100;
                                    setFxLeadFade(lf);
                                    void syncSelectedSceneBlock({
                                      leadFade: lf,
                                      tailFade: fxTailFade ?? fxFade,
                                    });
                                  }}
                                />
                                <NumericSlider
                                  layout="stacked"
                                  label="Tail Fade"
                                  ariaLabel="Step Chase Tail Fade Pct"
                                  value={Math.round(
                                    (fxTailFade ?? fxFade) * 100,
                                  )}
                                  defaultValue={65}
                                  min={0}
                                  max={100}
                                  step={5}
                                  unit="%"
                                  precision={0}
                                  onChange={(pct) => {
                                    const tf = pct / 100;
                                    setFxTailFade(tf);
                                    void syncSelectedSceneBlock({
                                      leadFade: fxLeadFade ?? fxFade,
                                      tailFade: tf,
                                    });
                                  }}
                                />
                              </div>
                            )}

                            <NumericSlider
                              layout="stacked"
                              label="Pixels On"
                              ariaLabel="Pixels On"
                              value={fxPixelsOn}
                              defaultValue={1}
                              min={1}
                              max={Math.max(1, compiledCells.length || 8)}
                              step={1}
                              precision={0}
                              onChange={(px) => {
                                const clamped = Math.max(1, Math.round(px));
                                setFxPixelsOn(clamped);
                                void syncSelectedSceneBlock({
                                  pixelsOn: clamped,
                                });
                              }}
                            />

                            <NumericSlider
                              layout="stacked"
                              label="Rate"
                              ariaLabel="FX Rate Cycles"
                              value={fxRateCycles}
                              defaultValue={1}
                              min={0.25}
                              max={8}
                              step={0.25}
                              unit="×"
                              precision={2}
                              onChange={(rc) => {
                                setFxTimingMode("cycles");
                                setFxRateCycles(rc);
                                void syncSelectedSceneBlock({
                                  timingMode: "cycles",
                                  rateCycles: rc,
                                });
                              }}
                            />

                            <div className="grid grid-cols-2 gap-1.5">
                              <label className="flex flex-col gap-0.5">
                                <span className="text-fog">Order</span>
                                <select
                                  aria-label="Effect Run Order"
                                  value={fxOrder}
                                  onChange={(e) => {
                                    const ord = e.target.value as OrderRuleStr;
                                    setFxOrder(ord);
                                    void syncSelectedSceneBlock({ order: ord });
                                  }}
                                  className="bg-ink border border-steel rounded px-1.5 py-0.5 text-xs text-frost"
                                >
                                  <option value="linear">1→N Forward</option>
                                  <option value="reverse">N→1 Reverse</option>
                                  <option value="center_out">Center Out</option>
                                  <option value="mirror">Mirror</option>
                                  <option value="odd_even">Odd / Even</option>
                                  <option value="blocks(2)">Blocks (2)</option>
                                  <option value="random">Random</option>
                                </select>
                              </label>
                            </div>
                          </div>
                        )}

                        {/* LOCKED SUBMENU 4: VALUE FX */}
                        {activeSubmenu === "value_fx" && (
                          <div className="bg-pitch border border-steel rounded p-2 flex flex-col gap-2 font-mono text-[10px]">
                            {(() => {
                              const stops =
                                fxValueStops.length > 0
                                  ? fxValueStops
                                  : [1, 0.5, 0];
                              const safeIdx = Math.max(
                                0,
                                Math.min(
                                  selectedValueStopIdx,
                                  stops.length - 1,
                                ),
                              );
                              return (
                                <>
                                  <div className="flex h-4 w-full rounded overflow-hidden border border-steel">
                                    {Array.from({ length: 16 }).map((_, i) => {
                                      const v = sampleValueStops(
                                        stops,
                                        i / 15,
                                        fxGradient,
                                        true,
                                      );
                                      const ch = Math.round(v * 255);
                                      return (
                                        <div
                                          key={i}
                                          className="flex-1 border-r border-pitch/40 last:border-r-0"
                                          style={{
                                            backgroundColor: `rgb(${ch}, ${ch}, ${ch})`,
                                          }}
                                        />
                                      );
                                    })}
                                  </div>

                                  <div className="flex flex-wrap items-center gap-1">
                                    <span className="text-fog mr-1">
                                      Values
                                    </span>
                                    {stops.map((val, idx) => {
                                      const ch = Math.round(val * 255);
                                      return (
                                        <div
                                          key={`${idx}-${val}`}
                                          className="flex items-center"
                                        >
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setSelectedValueStopIdx(idx)
                                            }
                                            className={`px-1.5 h-5 rounded border text-[9px] font-semibold ${
                                              safeIdx === idx
                                                ? "border-ember ring-1 ring-ember"
                                                : "border-steel"
                                            }`}
                                            style={{
                                              backgroundColor: `rgb(${ch}, ${ch}, ${ch})`,
                                              color:
                                                val > 0.5
                                                  ? "#111827"
                                                  : "#F2F6FB",
                                            }}
                                          >
                                            {Math.round(val * 100)}
                                          </button>
                                          {stops.length > 2 && (
                                            <button
                                              type="button"
                                              aria-label={`Remove Value Stop ${idx + 1}`}
                                              onClick={() => {
                                                const next = stops.filter(
                                                  (_, i) => i !== idx,
                                                );
                                                setFxValueStops(next);
                                                setSelectedValueStopIdx(
                                                  Math.max(0, safeIdx - 1),
                                                );
                                                void syncSelectedSceneBlock({
                                                  valueStops: next,
                                                });
                                              }}
                                              className="ml-0.5 text-[9px] text-fog hover:text-signal"
                                            >
                                              ×
                                            </button>
                                          )}
                                        </div>
                                      );
                                    })}
                                    <button
                                      type="button"
                                      data-testid="add-value-stop-btn"
                                      aria-label="Add Value Stop"
                                      onClick={() => {
                                        const next = [...stops, 0.5];
                                        setFxValueStops(next);
                                        setSelectedValueStopIdx(
                                          next.length - 1,
                                        );
                                        void syncSelectedSceneBlock({
                                          valueStops: next,
                                        });
                                      }}
                                      className="w-5 h-5 rounded border border-steel bg-ink text-mist hover:border-ember flex items-center justify-center"
                                    >
                                      +
                                    </button>
                                  </div>

                                  <NumericSlider
                                    layout="stacked"
                                    label="Stop Level"
                                    ariaLabel="Value Stop Level"
                                    value={Math.round(stops[safeIdx] * 100)}
                                    defaultValue={100}
                                    min={0}
                                    max={100}
                                    step={1}
                                    unit="%"
                                    precision={0}
                                    onChange={(pct) => {
                                      const next = stops.map((v, i) =>
                                        i === safeIdx
                                          ? Math.max(0, Math.min(1, pct / 100))
                                          : v,
                                      );
                                      setFxValueStops(next);
                                      void syncSelectedSceneBlock({
                                        valueStops: next,
                                      });
                                    }}
                                  />
                                </>
                              );
                            })()}

                            <label className="flex flex-col gap-0.5">
                              <span className="text-fog">Transform</span>
                              <select
                                aria-label="Effect Run Order"
                                value={fxOrder}
                                onChange={(e) => {
                                  const ord = e.target.value as OrderRuleStr;
                                  setFxOrder(ord);
                                  void syncSelectedSceneBlock({ order: ord });
                                }}
                                className="bg-ink border border-steel rounded px-1.5 py-0.5 text-xs text-frost"
                              >
                                <option value="linear">None (1→N)</option>
                                <option value="reverse">Reverse (N→1)</option>
                                <option value="center_out">Center Out</option>
                                <option value="mirror">Mirror</option>
                                <option value="odd_even">Odd / Even</option>
                                <option value="blocks(2)">Blocks (2)</option>
                              </select>
                            </label>

                            <NumericSlider
                              layout="stacked"
                              label="Rate"
                              ariaLabel="FX Rate Cycles"
                              value={fxRateCycles}
                              defaultValue={1}
                              min={0.25}
                              max={8}
                              step={0.25}
                              unit="×"
                              precision={2}
                              onChange={(rc) => {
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
                              label="Phase"
                              ariaLabel="FX Phase"
                              value={fxPhaseDeg}
                              defaultValue={0}
                              min={0}
                              max={360}
                              step={5}
                              unit="°"
                              precision={0}
                              onChange={(ph) => {
                                setFxPhaseDeg(ph);
                                void syncSelectedSceneBlock({ phaseDeg: ph });
                              }}
                            />

                            <NumericSlider
                              layout="stacked"
                              label="Phasing"
                              ariaLabel="Curve Phasing"
                              value={fxPhaseSpreadDeg}
                              defaultValue={360}
                              min={0}
                              max={720}
                              step={15}
                              unit="°"
                              precision={0}
                              onChange={(deg) => {
                                setFxPhaseSpreadDeg(deg);
                                void syncSelectedSceneBlock({
                                  phaseSpreadDeg: deg,
                                });
                              }}
                            />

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
                          </div>
                        )}

                        {/* LOCKED SUBMENU 5: CURVE FX */}
                        {activeSubmenu === "curve_fx" && (
                          <div className="bg-pitch border border-steel rounded p-2 flex flex-col gap-2 font-mono text-[10px]">
                            <label className="flex flex-col gap-0.5">
                              <span className="text-fog">Wave</span>
                              <select
                                aria-label="FX Waveform"
                                value={fxWaveform}
                                onChange={(e) => {
                                  const wf = e.target.value as Waveform1D;
                                  setFxWaveform(wf);
                                  void syncSelectedSceneBlock({ waveform: wf });
                                }}
                                className="bg-ink border border-steel rounded px-1.5 py-1 text-xs text-frost"
                              >
                                <option value="sine">Sinus</option>
                                <option value="triangle">Triangle</option>
                                <option value="saw">Saw</option>
                                <option value="reverse_saw">Reverse Saw</option>
                                <option value="exp_decay">Exp Decay</option>
                                <option value="square">Square</option>
                                <option value="pulse">Strobe Pulse</option>
                              </select>
                            </label>

                            <svg
                              data-testid="curve-1d-svg-preview"
                              viewBox="0 0 260 64"
                              preserveAspectRatio="xMidYMid meet"
                              className="w-full h-16 bg-void rounded border border-steel/60"
                            >
                              <line
                                x1="8"
                                y1={curveSvg.baselineY}
                                x2="252"
                                y2={curveSvg.baselineY}
                                stroke="#2A374C"
                                strokeDasharray="3 3"
                              />
                              <path
                                d={curveSvg.pathD}
                                fill="none"
                                stroke="#FF5500"
                                strokeWidth="2.5"
                              />
                              {curveSvg.fixtureDots.map((dot) => (
                                <circle
                                  key={dot.index}
                                  cx={dot.x}
                                  cy={dot.y}
                                  r="4"
                                  fill="#2255AA"
                                  stroke="#F2F6FB"
                                  strokeWidth="1"
                                />
                              ))}
                            </svg>

                            <NumericSlider
                              layout="stacked"
                              label="Rate"
                              ariaLabel="FX Rate Cycles"
                              value={fxRateCycles}
                              defaultValue={1}
                              min={0.25}
                              max={8}
                              step={0.25}
                              unit="×"
                              precision={2}
                              onChange={(rc) => {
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
                              label="Size"
                              ariaLabel="Curve Output Max Pct"
                              value={curveRange.maxPct}
                              defaultValue={100}
                              min={0}
                              max={100}
                              step={1}
                              unit="%"
                              precision={0}
                              onChange={(maxPct) => {
                                const { amplitude, offset } =
                                  rangePctToAmplitudeOffset(
                                    curveRange.minPct,
                                    maxPct,
                                    isBipolarAdd,
                                  );
                                setFxAmplitude(amplitude);
                                setFxOffset(offset);
                                void syncSelectedSceneBlock({
                                  amplitude,
                                  offset,
                                });
                              }}
                            />

                            <NumericSlider
                              layout="stacked"
                              label="Phase"
                              ariaLabel="Curve Phase"
                              value={fxPhaseDeg}
                              defaultValue={0}
                              min={0}
                              max={360}
                              step={5}
                              unit="°"
                              precision={0}
                              onChange={(ph) => {
                                setFxPhaseDeg(ph);
                                void syncSelectedSceneBlock({ phaseDeg: ph });
                              }}
                            />

                            <NumericSlider
                              layout="stacked"
                              label="Offset"
                              ariaLabel="Curve Output Min Pct"
                              value={curveRange.minPct}
                              defaultValue={0}
                              min={0}
                              max={100}
                              step={1}
                              unit="%"
                              precision={0}
                              onChange={(minPct) => {
                                const { amplitude, offset } =
                                  rangePctToAmplitudeOffset(
                                    minPct,
                                    curveRange.maxPct,
                                    isBipolarAdd,
                                  );
                                setFxAmplitude(amplitude);
                                setFxOffset(offset);
                                void syncSelectedSceneBlock({
                                  amplitude,
                                  offset,
                                });
                              }}
                            />

                            <NumericSlider
                              layout="stacked"
                              label="Phasing"
                              ariaLabel="Curve Phasing"
                              value={fxPhaseSpreadDeg}
                              defaultValue={360}
                              min={0}
                              max={720}
                              step={15}
                              unit="°"
                              precision={0}
                              onChange={(deg) => {
                                setFxPhaseSpreadDeg(deg);
                                void syncSelectedSceneBlock({
                                  phaseSpreadDeg: deg,
                                });
                              }}
                            />

                            {(fxWaveform === "pulse" ||
                              fxWaveform === "square" ||
                              fxWaveform === "exp_decay") && (
                              <NumericSlider
                                layout="stacked"
                                label={
                                  fxWaveform === "exp_decay" ? "Decay" : "Duty"
                                }
                                ariaLabel={
                                  fxWaveform === "exp_decay"
                                    ? "Curve Exp Decay Steepness Pct"
                                    : "Curve Duty Pct"
                                }
                                value={Math.round(fxDuty * 100)}
                                defaultValue={
                                  fxWaveform === "exp_decay" ? 30 : 50
                                }
                                min={5}
                                max={95}
                                step={5}
                                unit="%"
                                precision={0}
                                onChange={(pct) => {
                                  const dt = pct / 100;
                                  setFxDuty(dt);
                                  void syncSelectedSceneBlock({ duty: dt });
                                }}
                              />
                            )}

                            <div className="grid grid-cols-2 gap-1.5">
                              <label className="flex flex-col gap-0.5">
                                <span className="text-fog">
                                  Attribute value
                                </span>
                                <select
                                  aria-label="Attribute Value Mode"
                                  value={fxOp}
                                  onChange={(e) => {
                                    const op = e.target.value as MergeOp;
                                    setFxOp(op);
                                    void syncSelectedSceneBlock({ op });
                                  }}
                                  className="bg-ink border border-steel rounded px-1.5 py-0.5 text-xs text-frost"
                                >
                                  <option value="ltp">Absolute</option>
                                  <option value="htp">HTP</option>
                                  <option value="add">Relative</option>
                                </select>
                              </label>

                              <label className="flex flex-col gap-0.5">
                                <span className="text-fog">Order</span>
                                <select
                                  aria-label="Effect Run Order"
                                  value={fxOrder}
                                  onChange={(e) => {
                                    const ord = e.target.value as OrderRuleStr;
                                    setFxOrder(ord);
                                    void syncSelectedSceneBlock({ order: ord });
                                  }}
                                  className="bg-ink border border-steel rounded px-1.5 py-0.5 text-xs text-frost"
                                >
                                  <option value="linear">1→N Forward</option>
                                  <option value="reverse">N→1 Reverse</option>
                                  <option value="center_out">Center Out</option>
                                  <option value="mirror">Mirror</option>
                                  <option value="odd_even">Odd / Even</option>
                                  <option value="blocks(2)">Blocks (2)</option>
                                  <option value="random">Random</option>
                                </select>
                              </label>
                            </div>
                          </div>
                        )}

                        {/* LOCKED SUBMENU 6: MAPPINGS (2D GRAYSCALE / DIMMER) */}
                        {activeSubmenu === "mappings" && (
                          <div className="bg-pitch border border-steel rounded p-2 flex flex-col gap-2 font-mono text-[10px]">
                            {(() => {
                              const stops =
                                fxValueStops.length > 0 ? fxValueStops : [1, 0];
                              const safeIdx = Math.max(
                                0,
                                Math.min(
                                  selectedValueStopIdx,
                                  stops.length - 1,
                                ),
                              );
                              return (
                                <>
                                  <div className="flex h-4 w-full rounded overflow-hidden border border-steel">
                                    {Array.from({ length: 16 }).map((_, i) => {
                                      const v = sampleValueStops(
                                        stops,
                                        i / 15,
                                        fxGradient,
                                        false,
                                      );
                                      const ch = Math.round(v * 255);
                                      return (
                                        <div
                                          key={i}
                                          className="flex-1 border-r border-pitch/40 last:border-r-0"
                                          style={{
                                            backgroundColor: `rgb(${ch}, ${ch}, ${ch})`,
                                          }}
                                        />
                                      );
                                    })}
                                  </div>

                                  <div className="flex flex-wrap items-center gap-1">
                                    <span className="text-fog mr-1">
                                      Values
                                    </span>
                                    {stops.map((val, idx) => {
                                      const ch = Math.round(val * 255);
                                      return (
                                        <div
                                          key={`${idx}-${val}`}
                                          className="flex items-center"
                                        >
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setSelectedValueStopIdx(idx)
                                            }
                                            className={`px-1.5 h-5 rounded border text-[9px] font-semibold ${
                                              safeIdx === idx
                                                ? "border-ember ring-1 ring-ember"
                                                : "border-steel"
                                            }`}
                                            style={{
                                              backgroundColor: `rgb(${ch}, ${ch}, ${ch})`,
                                              color:
                                                val > 0.5
                                                  ? "#111827"
                                                  : "#F2F6FB",
                                            }}
                                          >
                                            {Math.round(val * 100)}
                                          </button>
                                          {stops.length > 2 && (
                                            <button
                                              type="button"
                                              aria-label={`Remove Value Stop ${idx + 1}`}
                                              onClick={() => {
                                                const next = stops.filter(
                                                  (_, i) => i !== idx,
                                                );
                                                setFxValueStops(next);
                                                setSelectedValueStopIdx(
                                                  Math.max(0, safeIdx - 1),
                                                );
                                                void syncSelectedSceneBlock({
                                                  valueStops: next,
                                                });
                                              }}
                                              className="ml-0.5 text-[9px] text-fog hover:text-signal"
                                            >
                                              ×
                                            </button>
                                          )}
                                        </div>
                                      );
                                    })}
                                    <button
                                      type="button"
                                      data-testid="add-value-stop-btn"
                                      aria-label="Add Value Stop"
                                      onClick={() => {
                                        const next = [...stops, 0.5];
                                        setFxValueStops(next);
                                        setSelectedValueStopIdx(
                                          next.length - 1,
                                        );
                                        void syncSelectedSceneBlock({
                                          valueStops: next,
                                        });
                                      }}
                                      className="w-5 h-5 rounded border border-steel bg-ink text-mist hover:border-ember flex items-center justify-center"
                                    >
                                      +
                                    </button>
                                  </div>

                                  <NumericSlider
                                    layout="stacked"
                                    label="Stop Level"
                                    ariaLabel="Value Stop Level"
                                    value={Math.round(stops[safeIdx] * 100)}
                                    defaultValue={100}
                                    min={0}
                                    max={100}
                                    step={1}
                                    unit="%"
                                    precision={0}
                                    onChange={(pct) => {
                                      const next = stops.map((v, i) =>
                                        i === safeIdx
                                          ? Math.max(0, Math.min(1, pct / 100))
                                          : v,
                                      );
                                      setFxValueStops(next);
                                      void syncSelectedSceneBlock({
                                        valueStops: next,
                                      });
                                    }}
                                  />
                                </>
                              );
                            })()}

                            <div className="grid grid-cols-2 gap-1.5">
                              <label className="flex flex-col gap-0.5">
                                <span className="text-fog">2D Pattern</span>
                                <select
                                  aria-label="FX Shader Kind"
                                  value={fxShader}
                                  onChange={(e) => {
                                    const sh = e.target.value as Shader2DKind;
                                    setFxShader(sh);
                                    void syncSelectedSceneBlock({ shader: sh });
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
                              label="Width"
                              ariaLabel="Color Width"
                              value={fxColorWidth}
                              defaultValue={1}
                              min={0.1}
                              max={4}
                              step={0.05}
                              precision={2}
                              onChange={(cw) => {
                                setFxColorWidth(cw);
                                void syncSelectedSceneBlock({ colorWidth: cw });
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
                                  className={`px-1.5 py-0.5 rounded border text-[9px] font-mono shrink-0 ${
                                    fxRateCycles === 0
                                      ? "bg-amber/20 border-amber text-amber"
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

                        {activeSubmenu === "motion_2d" && (
                          <div
                            data-testid="motion-2d-inspector"
                            className="bg-pitch border border-steel rounded p-2.5 flex flex-col gap-2.5 font-mono text-[10px]"
                          >
                            <div className="flex items-center gap-1.5">
                              <Orbit className="w-3.5 h-3.5 text-ember" />
                              <span className="text-frost font-semibold">
                                Motion 2D Shape
                              </span>
                            </div>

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
                                className="bg-ink border border-steel rounded px-1.5 py-0.5 text-[10px] text-frost"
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

                        {activeSubmenu === "strobe" && (
                          <div
                            data-testid="strobe-fx-inspector"
                            className="bg-pitch border border-steel rounded p-2.5 flex flex-col gap-2.5 font-mono text-[10px]"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-fog">Mode</span>
                              <div className="inline-flex h-7 items-center gap-0.5 px-0.5 rounded border border-steel bg-ink">
                                {(
                                  [
                                    { id: "sync", label: "Sync" },
                                    { id: "async_random", label: "Async Rand" },
                                  ] as const
                                ).map((m) => (
                                  <button
                                    key={m.id}
                                    type="button"
                                    data-testid={`strobe-mode-${m.id}`}
                                    aria-pressed={fxStrobeMode === m.id}
                                    onClick={() => {
                                      setFxStrobeMode(m.id);
                                      void syncSelectedSceneBlock({
                                        kind: "strobe",
                                        strobeMode: m.id,
                                      });
                                    }}
                                    className={`h-5 px-2 rounded inline-flex items-center justify-center transition-colors ${
                                      fxStrobeMode === m.id
                                        ? "bg-ember/25 text-frost font-semibold"
                                        : "text-fog hover:text-mist"
                                    }`}
                                  >
                                    {m.label}
                                  </button>
                                ))}
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-2">
                              <span className="text-fog">Hardware Shutter</span>
                              <Switch
                                testId="strobe-hardware-toggle"
                                ariaLabel="Use Hardware Shutter Channel"
                                checked={fxStrobeHardware}
                                onChange={(hw) => {
                                  setFxStrobeHardware(hw);
                                  void syncSelectedSceneBlock({
                                    kind: "strobe",
                                    strobeHardware: hw,
                                  });
                                }}
                              />
                            </div>

                            <div className="flex flex-col gap-1">
                              <NumericSlider
                                layout="stacked"
                                label="Rate"
                                ariaLabel="Strobe Rate Hz"
                                value={fxStrobeRateHz}
                                defaultValue={8}
                                min={0.5}
                                max={fxStrobeHardware ? 25 : 22}
                                step={0.5}
                                unit="Hz"
                                precision={1}
                                onChange={(hz) => {
                                  setFxStrobeRateHz(hz);
                                  void syncSelectedSceneBlock({
                                    kind: "strobe",
                                    strobeRateHz: hz,
                                  });
                                }}
                              />
                              {!fxStrobeHardware && fxStrobeRateHz > 11 && (
                                <div
                                  data-testid="strobe-snapped-hz-hint"
                                  className="text-[9px] text-amber-300"
                                >
                                  44 Hz divisor:{" "}
                                  {snapSoftwareStrobeHz(fxStrobeRateHz).toFixed(
                                    2,
                                  )}{" "}
                                  Hz
                                </div>
                              )}
                            </div>

                            <div className="flex flex-col gap-1.5">
                              <NumericSlider
                                layout="stacked"
                                label="Duty"
                                ariaLabel="Strobe Duty Pct"
                                value={Math.round(fxStrobeDuty * 100)}
                                defaultValue={25}
                                min={5}
                                max={95}
                                step={5}
                                unit="%"
                                precision={0}
                                onChange={(pct) => {
                                  const dt = pct / 100;
                                  setFxStrobeDuty(dt);
                                  void syncSelectedSceneBlock({
                                    kind: "strobe",
                                    strobeDuty: dt,
                                  });
                                }}
                              />
                              <NumericSlider
                                layout="stacked"
                                label="Intensity"
                                ariaLabel="Strobe Amplitude Pct"
                                value={Math.round(fxAmplitude * 100)}
                                defaultValue={100}
                                min={0}
                                max={100}
                                step={5}
                                unit="%"
                                precision={0}
                                onChange={(pct) => {
                                  const amp = pct / 100;
                                  setFxAmplitude(amp);
                                  void syncSelectedSceneBlock({
                                    kind: "strobe",
                                    amplitude: amp,
                                  });
                                }}
                              />
                            </div>

                            <div className="flex items-center justify-between gap-2 pt-1 border-t border-steel/60">
                              <span className="text-fog">Flash Color</span>
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="color"
                                  aria-label="Strobe Flash Color"
                                  data-testid="strobe-flash-color-input"
                                  value={fxStrobeFlashColor || "#FFFFFF"}
                                  onChange={(e) => {
                                    const hex = e.target.value.toUpperCase();
                                    setFxStrobeFlashColor(hex);
                                    void syncSelectedSceneBlock({
                                      kind: "strobe",
                                      strobeFlashColor: hex,
                                    });
                                  }}
                                  className="w-6 h-6 bg-transparent border border-steel rounded cursor-pointer"
                                />
                                {fxStrobeFlashColor ? (
                                  <button
                                    type="button"
                                    data-testid="strobe-clear-flash-color-btn"
                                    onClick={() => {
                                      setFxStrobeFlashColor("");
                                      void syncSelectedSceneBlock({
                                        kind: "strobe",
                                        strobeFlashColor: null,
                                      });
                                    }}
                                    className="h-6 px-1.5 rounded bg-ink border border-steel text-[9px] text-fog hover:text-frost"
                                  >
                                    Clear
                                  </button>
                                ) : (
                                  <span className="text-[9px] text-fog">
                                    Inherit
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        )}

                        {activeSubmenu === "audio_meter" && (
                          <div
                            data-testid="audio-meter-fx-inspector"
                            className="bg-pitch border border-steel rounded p-2.5 flex flex-col gap-2 font-mono text-[10px]"
                          >
                            <label className="flex flex-col gap-0.5">
                              <span className="text-fog">Audio Source</span>
                              <select
                                aria-label="Audio Meter Source"
                                data-testid="audio-meter-source-select"
                                value={fxAudioSource}
                                onChange={(e) => {
                                  const src = e.target.value;
                                  setFxAudioSource(src);
                                  void syncSelectedSceneBlock({
                                    kind: "audio_meter",
                                    audioSource: src,
                                  });
                                }}
                                className="h-7 bg-ink border border-steel rounded px-1.5 text-xs text-frost"
                              >
                                <option value="bass">Bass (Sub/Kick)</option>
                                <option value="rms">Full (RMS)</option>
                                <option value="mid">Mid</option>
                                <option value="high">High (Treble)</option>
                                <option value="spectrum">Spectrum (24-Band)</option>
                              </select>
                            </label>

                            <label className="flex flex-col gap-0.5">
                              <span className="text-fog">Color Mode</span>
                              <select
                                aria-label="Audio Meter Color Mode"
                                data-testid="audio-meter-color-mode-select"
                                value={fxAudioColorMode}
                                onChange={(e) => {
                                  const cm = e.target.value;
                                  setFxAudioColorMode(cm);
                                  void syncSelectedSceneBlock({
                                    kind: "audio_meter",
                                    audioColorMode: cm,
                                  });
                                }}
                                className="h-7 bg-ink border border-steel rounded px-1.5 text-xs text-frost"
                              >
                                <option value="classic_vu">Classic VU (G/Y/R)</option>
                                <option value="single_color">Single Color</option>
                                <option value="palette">Palette</option>
                              </select>
                            </label>

                            {fxAudioColorMode === "single_color" && (
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-fog">Meter Color</span>
                                <input
                                  type="color"
                                  aria-label="Audio Meter Single Color"
                                  data-testid="audio-meter-single-color-input"
                                  value={fxAudioColorHex || "#00FF88"}
                                  onChange={(e) => {
                                    const hex = e.target.value.toUpperCase();
                                    setFxAudioColorHex(hex);
                                    void syncSelectedSceneBlock({
                                      kind: "audio_meter",
                                      audioColorHex: hex,
                                    });
                                  }}
                                  className="w-6 h-6 bg-transparent border border-steel rounded cursor-pointer"
                                />
                              </div>
                            )}

                            {fxAudioColorMode === "palette" && (
                              <label className="flex flex-col gap-0.5">
                                <span className="text-fog">Palette</span>
                                <select
                                  aria-label="Audio Meter Palette"
                                  value={fxPaletteRef}
                                  onChange={(e) => {
                                    setFxPaletteRef(e.target.value);
                                    void syncSelectedSceneBlock({
                                      kind: "audio_meter",
                                      paletteRef: e.target.value,
                                    });
                                  }}
                                  className="h-7 bg-ink border border-steel rounded px-1.5 text-xs text-frost"
                                >
                                  {showState.color_palettes.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {p.name}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            )}

                            <NumericSlider
                              layout="stacked"
                              label="Sensitivity"
                              ariaLabel="Audio Meter Sensitivity"
                              value={fxAudioSensitivity}
                              defaultValue={1}
                              min={0.2}
                              max={4}
                              step={0.1}
                              unit="×"
                              precision={1}
                              onChange={(v) => {
                                setFxAudioSensitivity(v);
                                void syncSelectedSceneBlock({
                                  kind: "audio_meter",
                                  audioSensitivity: v,
                                });
                              }}
                            />

                            <div className="flex items-center justify-between gap-2">
                              <span className="text-fog">Peak Hold</span>
                              <Switch
                                testId="audio-meter-peak-hold-toggle"
                                ariaLabel="Audio Meter Peak Hold"
                                checked={fxAudioPeakHold}
                                onChange={(ph) => {
                                  setFxAudioPeakHold(ph);
                                  void syncSelectedSceneBlock({
                                    kind: "audio_meter",
                                    audioPeakHold: ph,
                                  });
                                }}
                              />
                            </div>

                            <div className="flex items-center justify-between gap-2">
                              <span className="text-fog">Studio Beat Preview</span>
                              <Switch
                                testId="audio-meter-studio-preview-toggle"
                                ariaLabel="Audio Meter Studio Preview"
                                checked={fxAudioStudioPreview}
                                onChange={(sp) => {
                                  setFxAudioStudioPreview(sp);
                                  void syncSelectedSceneBlock({
                                    kind: "audio_meter",
                                    audioStudioPreview: sp,
                                  });
                                }}
                              />
                            </div>

                            <label className="flex items-center justify-between gap-2 pt-1 border-t border-steel/60">
                              <span className="text-fog">Order</span>
                              <select
                                aria-label="Audio Meter Order"
                                data-testid="audio-meter-order-select"
                                value={fxOrder}
                                onChange={(e) => {
                                  const ord = e.target.value as OrderRuleStr;
                                  setFxOrder(ord);
                                  void syncSelectedSceneBlock({
                                    kind: "audio_meter",
                                    order: ord,
                                  });
                                }}
                                className="h-6 bg-ink border border-steel rounded px-1.5 text-[10px] text-frost"
                              >
                                <option value="linear">1→N Forward</option>
                                <option value="reverse">N→1 Reverse</option>
                                <option value="center_out">Center Out</option>
                                <option value="mirror">Mirror</option>
                                <option value="odd_even">Odd / Even</option>
                                <option value="blocks(2)">Blocks (2)</option>
                              </select>
                            </label>
                          </div>
                        )}

                        {activeSubmenu === "step_phaser" && (
                          <div
                            data-testid="step-phaser-fx-inspector"
                            className="bg-pitch border border-steel rounded p-2.5 flex flex-col gap-2 font-mono text-[10px]"
                          >
                            <NumericSlider
                              layout="stacked"
                              label="Rate (Beats)"
                              ariaLabel="Step Phaser Rate Beats"
                              value={fxRateBeats}
                              defaultValue={4}
                              min={0.5}
                              max={32}
                              step={0.5}
                              unit="b"
                              precision={1}
                              onChange={(v) => {
                                setFxTimingMode("beats");
                                setFxRateBeats(v);
                                void syncSelectedSceneBlock({
                                  kind: "step_phaser",
                                  timingMode: "beats",
                                  rateBeats: v,
                                });
                              }}
                            />

                            <NumericSlider
                              layout="stacked"
                              label="Phase Spread"
                              ariaLabel="Step Phaser Phase Spread"
                              value={fxPhaseSpreadDeg}
                              defaultValue={90}
                              min={0}
                              max={360}
                              step={15}
                              unit="°"
                              precision={0}
                              onChange={(v) => {
                                setFxPhaseSpreadDeg(v);
                                void syncSelectedSceneBlock({
                                  kind: "step_phaser",
                                  phaseSpreadDeg: v,
                                });
                              }}
                            />

                            <label className="flex items-center justify-between gap-2">
                              <span className="text-fog">Order</span>
                              <select
                                aria-label="Step Phaser Order"
                                data-testid="step-phaser-order-select"
                                value={fxOrder}
                                onChange={(e) => {
                                  const ord = e.target.value as OrderRuleStr;
                                  setFxOrder(ord);
                                  void syncSelectedSceneBlock({
                                    kind: "step_phaser",
                                    order: ord,
                                  });
                                }}
                                className="h-6 bg-ink border border-steel rounded px-1.5 text-[10px] text-frost"
                              >
                                <option value="linear">1→N Forward</option>
                                <option value="reverse">N→1 Reverse</option>
                                <option value="center_out">Center Out</option>
                                <option value="mirror">Mirror</option>
                                <option value="odd_even">Odd / Even</option>
                                <option value="blocks(2)">Blocks (2)</option>
                                <option value="random">Random</option>
                              </select>
                            </label>

                            <div className="border-t border-steel/60 pt-2 flex flex-col gap-1.5">
                              <div className="flex items-center justify-between">
                                <span className="text-fog uppercase text-[9px]">
                                  Steps ({fxPhaserSteps.length})
                                </span>
                                <button
                                  type="button"
                                  data-testid="step-phaser-add-step-btn"
                                  onClick={() => {
                                    const next: StepPhaserStepDef[] = [
                                      ...fxPhaserSteps,
                                      {
                                        width: 1,
                                        hold: 0,
                                        transition: "smooth",
                                        dimmer: 1,
                                        color: "#FFFFFF",
                                      },
                                    ];
                                    setFxPhaserSteps(next);
                                    setSelectedPhaserStepIdx(next.length - 1);
                                    void syncSelectedSceneBlock({
                                      kind: "step_phaser",
                                      phaserSteps: next,
                                    });
                                  }}
                                  className="h-5 px-1.5 rounded bg-ink border border-steel hover:border-ember text-[9px] text-frost inline-flex items-center gap-0.5"
                                >
                                  <Plus className="w-2.5 h-2.5" />
                                  <span>Step</span>
                                </button>
                              </div>

                              <div className="flex flex-wrap gap-1">
                                {fxPhaserSteps.map((_, idx) => (
                                  <button
                                    key={idx}
                                    type="button"
                                    data-testid={`step-phaser-tab-${idx}`}
                                    onClick={() => setSelectedPhaserStepIdx(idx)}
                                    className={`h-6 px-2 rounded border text-[10px] inline-flex items-center gap-1 ${
                                      selectedPhaserStepIdx === idx
                                        ? "bg-ember/25 border-ember text-frost font-semibold"
                                        : "bg-ink border-steel text-fog hover:text-mist"
                                    }`}
                                  >
                                    <span>S{idx + 1}</span>
                                  </button>
                                ))}
                              </div>

                              {(() => {
                                const safeIdx = Math.min(
                                  selectedPhaserStepIdx,
                                  Math.max(0, fxPhaserSteps.length - 1),
                                );
                                const curStep = fxPhaserSteps[safeIdx];
                                if (!curStep) return null;
                                const patchStep = (
                                  patch: Partial<StepPhaserStepDef>,
                                ) => {
                                  const next = fxPhaserSteps.map((s, i) =>
                                    i === safeIdx ? { ...s, ...patch } : s,
                                  );
                                  setFxPhaserSteps(next);
                                  void syncSelectedSceneBlock({
                                    kind: "step_phaser",
                                    phaserSteps: next,
                                  });
                                };
                                return (
                                  <div className="bg-ink/70 border border-steel/70 rounded p-2 flex flex-col gap-2">
                                    <div className="flex items-center justify-between gap-1">
                                      <span className="text-frost font-semibold">
                                        Step {safeIdx + 1}
                                      </span>
                                      {fxPhaserSteps.length > 2 && (
                                        <button
                                          type="button"
                                          data-testid="step-phaser-remove-step-btn"
                                          onClick={() => {
                                            const next = fxPhaserSteps.filter(
                                              (_, i) => i !== safeIdx,
                                            );
                                            setFxPhaserSteps(next);
                                            setSelectedPhaserStepIdx(
                                              Math.max(0, safeIdx - 1),
                                            );
                                            void syncSelectedSceneBlock({
                                              kind: "step_phaser",
                                              phaserSteps: next,
                                            });
                                          }}
                                          className="h-5 px-1.5 rounded border border-steel hover:border-signal text-[9px] text-fog hover:text-signal"
                                        >
                                          Remove
                                        </button>
                                      )}
                                    </div>

                                    <label className="flex items-center justify-between gap-2">
                                      <span className="text-fog">Transition</span>
                                      <select
                                        aria-label="Phaser Step Transition"
                                        data-testid="step-phaser-transition-select"
                                        value={curStep.transition}
                                        onChange={(e) =>
                                          patchStep({
                                            transition: e.target.value,
                                          })
                                        }
                                        className="h-6 bg-ink border border-steel rounded px-1.5 text-[10px] text-frost"
                                      >
                                        <option value="smooth">Smooth (Sine)</option>
                                        <option value="linear">Linear</option>
                                        <option value="snap">Snap</option>
                                      </select>
                                    </label>

                                    <NumericSlider
                                      layout="stacked"
                                      label="Width"
                                      ariaLabel="Phaser Step Width"
                                      value={curStep.width}
                                      defaultValue={1}
                                      min={0.25}
                                      max={4}
                                      step={0.25}
                                      unit="×"
                                      precision={2}
                                      onChange={(v) => patchStep({ width: v })}
                                    />

                                    <NumericSlider
                                      layout="stacked"
                                      label="Hold"
                                      ariaLabel="Phaser Step Hold Pct"
                                      value={Math.round((curStep.hold ?? 0) * 100)}
                                      defaultValue={0}
                                      min={0}
                                      max={95}
                                      step={5}
                                      unit="%"
                                      precision={0}
                                      onChange={(pct) =>
                                        patchStep({ hold: pct / 100 })
                                      }
                                    />

                                    {/* Dimmer attribute */}
                                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-steel/40">
                                      <span className="text-fog">Dimmer</span>
                                      <Switch
                                        testId="step-phaser-dimmer-toggle"
                                        ariaLabel="Phaser Step Dimmer Enabled"
                                        checked={curStep.dimmer != null}
                                        onChange={(on) =>
                                          patchStep({ dimmer: on ? 1 : null })
                                        }
                                      />
                                    </div>
                                    {curStep.dimmer != null && (
                                      <NumericSlider
                                        layout="stacked"
                                        label="Dimmer Level"
                                        ariaLabel="Phaser Step Dimmer Level"
                                        value={Math.round(curStep.dimmer * 100)}
                                        defaultValue={100}
                                        min={0}
                                        max={100}
                                        step={5}
                                        unit="%"
                                        precision={0}
                                        onChange={(pct) =>
                                          patchStep({ dimmer: pct / 100 })
                                        }
                                      />
                                    )}

                                    {/* Color attribute (Hex or var:main / var:accent) */}
                                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-steel/40">
                                      <span className="text-fog">Color</span>
                                      <div className="flex items-center gap-1">
                                        <button
                                          type="button"
                                          data-testid="step-phaser-color-var-main"
                                          onClick={() =>
                                            patchStep({ color: "var:main" })
                                          }
                                          className={`h-5 px-1.5 rounded border text-[9px] ${
                                            curStep.color === "var:main"
                                              ? "bg-ember/25 border-ember text-frost"
                                              : "bg-ink border-steel text-fog"
                                          }`}
                                        >
                                          MAIN
                                        </button>
                                        <button
                                          type="button"
                                          data-testid="step-phaser-color-var-accent"
                                          onClick={() =>
                                            patchStep({ color: "var:accent" })
                                          }
                                          className={`h-5 px-1.5 rounded border text-[9px] ${
                                            curStep.color === "var:accent"
                                              ? "bg-ember/25 border-ember text-frost"
                                              : "bg-ink border-steel text-fog"
                                          }`}
                                        >
                                          ACCENT
                                        </button>
                                        <input
                                          type="color"
                                          aria-label="Phaser Step Color"
                                          value={
                                            curStep.color?.startsWith("#")
                                              ? curStep.color
                                              : "#FF5500"
                                          }
                                          onChange={(e) =>
                                            patchStep({
                                              color: e.target.value.toUpperCase(),
                                            })
                                          }
                                          className="w-5 h-5 bg-transparent border border-steel rounded cursor-pointer"
                                        />
                                        {curStep.color && (
                                          <button
                                            type="button"
                                            aria-label="Clear Phaser Step Color"
                                            onClick={() =>
                                              patchStep({ color: null })
                                            }
                                            className="text-[9px] text-fog hover:text-signal"
                                          >
                                            ×
                                          </button>
                                        )}
                                      </div>
                                    </div>

                                    {/* Pan / Tilt attribute */}
                                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-steel/40">
                                      <span className="text-fog">Pan / Tilt</span>
                                      <Switch
                                        testId="step-phaser-pos-toggle"
                                        ariaLabel="Phaser Step Position Enabled"
                                        checked={
                                          curStep.pan != null ||
                                          curStep.tilt != null
                                        }
                                        onChange={(on) =>
                                          patchStep(
                                            on
                                              ? { pan: 0.5, tilt: 0.5 }
                                              : {
                                                  pan: null,
                                                  tilt: null,
                                                  position_palette_ref: null,
                                                },
                                          )
                                        }
                                      />
                                    </div>
                                    {(curStep.pan != null ||
                                      curStep.tilt != null) && (
                                      <div className="flex flex-col gap-1.5">
                                        <NumericSlider
                                          layout="stacked"
                                          label="Pan"
                                          ariaLabel="Phaser Step Pan"
                                          value={Math.round(
                                            (curStep.pan ?? 0.5) * 100,
                                          )}
                                          defaultValue={50}
                                          min={0}
                                          max={100}
                                          step={1}
                                          unit="%"
                                          precision={0}
                                          onChange={(pct) =>
                                            patchStep({ pan: pct / 100 })
                                          }
                                        />
                                        <NumericSlider
                                          layout="stacked"
                                          label="Tilt"
                                          ariaLabel="Phaser Step Tilt"
                                          value={Math.round(
                                            (curStep.tilt ?? 0.5) * 100,
                                          )}
                                          defaultValue={50}
                                          min={0}
                                          max={100}
                                          step={1}
                                          unit="%"
                                          precision={0}
                                          onChange={(pct) =>
                                            patchStep({ tilt: pct / 100 })
                                          }
                                        />
                                      </div>
                                    )}
                                  </div>
                                );
                              })()}
                            </div>
                          </div>
                        )}

                        {activeSubmenu === "scene_stack" && (
                          <div
                            data-testid="scene-stack-editor"
                            className="bg-pitch border border-steel rounded p-2 flex flex-col gap-2 font-mono text-[10px]"
                          >
                            {(() => {
                              // Cycle guard: disallow self and any scene that transitively references selectedScene
                              const wouldCycle = (candidateId: string): boolean => {
                                if (!selectedScene) return false;
                                if (candidateId === selectedScene.id) return true;
                                const visited = new Set<string>();
                                const queue = [candidateId];
                                while (queue.length > 0) {
                                  const cur = queue.shift()!;
                                  if (visited.has(cur)) continue;
                                  visited.add(cur);
                                  const sc = showState.scenes.find((s) => s.id === cur);
                                  if (!sc) continue;
                                  for (const bref of sc.block_refs) {
                                    const b = showState.fx_library.find((x) => x.id === bref);
                                    for (const el of b?.elements ?? []) {
                                      if (el.kind === "scene_stack") {
                                        for (const e of el.entries) {
                                          if (e.scene_id === selectedScene.id) return true;
                                          queue.push(e.scene_id);
                                        }
                                      } else if (el.kind === "scene_sequence") {
                                        for (const st of el.steps) {
                                          if (st.scene_id === selectedScene.id) return true;
                                          queue.push(st.scene_id);
                                        }
                                      }
                                    }
                                  }
                                }
                                return false;
                              };

                              const addableScenes = showState.scenes.filter(
                                (s) => !s.timeline_ref && !wouldCycle(s.id),
                              );

                              const commitEntries = (next: SceneStackEntryDef[]) => {
                                setFxStackEntries(next);
                                void syncSelectedSceneBlock({
                                  kind: "scene_stack",
                                  stackEntries: next,
                                });
                              };

                              // Compute target overlap count between non-muted entries
                              const activeTargets = fxStackEntries
                                .filter((e) => !e.muted)
                                .map((e) => {
                                  const sc = showState.scenes.find(
                                    (s) => s.id === e.scene_id,
                                  );
                                  return sc?.target_group || "all";
                                });
                              const hasTargetOverlap = (target: string, selfIdx: number) => {
                                let matches = 0;
                                activeTargets.forEach((t, i) => {
                                  if (i === selfIdx) return;
                                  if (t === "all" || target === "all" || t === target) {
                                    matches += 1;
                                  }
                                });
                                return matches > 0;
                              };

                              return (
                                <>
                                  <div className="flex items-center gap-1">
                                    <select
                                      aria-label="Add Scene to Stack"
                                      data-testid="scene-stack-add-select"
                                      value={stackAddSceneId}
                                      onChange={(e) => setStackAddSceneId(e.target.value)}
                                      className="flex-1 min-w-0 h-7 bg-ink border border-steel rounded px-1.5 text-[10px] text-frost"
                                    >
                                      <option value="">Add child scene...</option>
                                      {addableScenes.map((sc) => (
                                        <option key={sc.id} value={sc.id}>
                                          {sc.name}
                                        </option>
                                      ))}
                                    </select>
                                    <button
                                      type="button"
                                      data-testid="scene-stack-add-btn"
                                      disabled={!stackAddSceneId}
                                      onClick={() => {
                                        if (!stackAddSceneId) return;
                                        commitEntries([
                                          ...fxStackEntries,
                                          {
                                            scene_id: stackAddSceneId,
                                            muted: false,
                                            weight: 1,
                                          },
                                        ]);
                                        setStackAddSceneId("");
                                      }}
                                      className="h-7 px-2 rounded bg-ink border border-steel hover:border-ember text-frost disabled:opacity-40 inline-flex items-center gap-1"
                                    >
                                      <Plus className="w-3 h-3" />
                                      <span>Add</span>
                                    </button>
                                  </div>

                                  {fxStackEntries.length === 0 ? (
                                    <div className="text-[10px] text-fog py-2 text-center border border-dashed border-steel/60 rounded">
                                      No stacked scenes yet.
                                    </div>
                                  ) : (
                                    <div className="flex flex-col gap-1.5">
                                      {fxStackEntries.map((entry, idx) => {
                                        const childSc = showState.scenes.find(
                                          (s) => s.id === entry.scene_id,
                                        );
                                        const targetLabel =
                                          childSc?.target_group
                                            ? (showState.groups.find(
                                                (g) => g.id === childSc.target_group,
                                              )?.name ?? childSc.target_group)
                                            : "All";
                                        const overlaps =
                                          !entry.muted &&
                                          hasTargetOverlap(
                                            childSc?.target_group || "all",
                                            idx,
                                          );
                                        return (
                                          <div
                                            key={`${entry.scene_id}-${idx}`}
                                            data-testid={`scene-stack-entry-${idx}`}
                                            className={`rounded border p-1.5 flex flex-col gap-1 ${
                                              entry.muted
                                                ? "border-steel/40 bg-ink/40 opacity-60"
                                                : "border-steel bg-ink"
                                            }`}
                                          >
                                            <div className="flex items-center justify-between gap-1">
                                              <div className="min-w-0 flex items-center gap-1">
                                                <span className="text-fog text-[9px]">
                                                  #{idx + 1}
                                                </span>
                                                <span className="text-frost font-semibold truncate">
                                                  {childSc?.name ?? entry.scene_id}
                                                </span>
                                              </div>
                                              <div className="flex items-center gap-0.5 shrink-0">
                                                <button
                                                  type="button"
                                                  data-testid={`scene-stack-mute-${idx}`}
                                                  title={entry.muted ? "Unmute entry" : "Mute entry"}
                                                  onClick={() =>
                                                    commitEntries(
                                                      fxStackEntries.map((e, i) =>
                                                        i === idx
                                                          ? { ...e, muted: !e.muted }
                                                          : e,
                                                      ),
                                                    )
                                                  }
                                                  className={`h-5 w-5 rounded border inline-flex items-center justify-center ${
                                                    entry.muted
                                                      ? "border-signal text-signal"
                                                      : "border-steel text-fog hover:text-frost"
                                                  }`}
                                                >
                                                  {entry.muted ? (
                                                    <VolumeX className="w-3 h-3" />
                                                  ) : (
                                                    <Volume2 className="w-3 h-3" />
                                                  )}
                                                </button>
                                                <button
                                                  type="button"
                                                  data-testid={`scene-stack-up-${idx}`}
                                                  disabled={idx === 0}
                                                  title="Move up (lower LTP priority)"
                                                  onClick={() => {
                                                    const next = [...fxStackEntries];
                                                    [next[idx - 1], next[idx]] = [
                                                      next[idx],
                                                      next[idx - 1],
                                                    ];
                                                    commitEntries(next);
                                                  }}
                                                  className="h-5 w-5 rounded border border-steel text-fog hover:text-frost disabled:opacity-30 inline-flex items-center justify-center"
                                                >
                                                  <ArrowUp className="w-3 h-3" />
                                                </button>
                                                <button
                                                  type="button"
                                                  data-testid={`scene-stack-down-${idx}`}
                                                  disabled={
                                                    idx === fxStackEntries.length - 1
                                                  }
                                                  title="Move down (higher LTP priority)"
                                                  onClick={() => {
                                                    const next = [...fxStackEntries];
                                                    [next[idx], next[idx + 1]] = [
                                                      next[idx + 1],
                                                      next[idx],
                                                    ];
                                                    commitEntries(next);
                                                  }}
                                                  className="h-5 w-5 rounded border border-steel text-fog hover:text-frost disabled:opacity-30 inline-flex items-center justify-center"
                                                >
                                                  <ArrowDown className="w-3 h-3" />
                                                </button>
                                                <button
                                                  type="button"
                                                  data-testid={`scene-stack-edit-${idx}`}
                                                  title="Jump to edit child scene"
                                                  onClick={() => {
                                                    if (childSc) {
                                                      useTaktStore.setState({
                                                        selectedSceneId: childSc.id,
                                                      });
                                                    }
                                                  }}
                                                  className="h-5 w-5 rounded border border-steel text-fog hover:text-ember inline-flex items-center justify-center"
                                                >
                                                  <Pencil className="w-2.5 h-2.5" />
                                                </button>
                                                <button
                                                  type="button"
                                                  data-testid={`scene-stack-remove-${idx}`}
                                                  title="Remove from stack"
                                                  onClick={() =>
                                                    commitEntries(
                                                      fxStackEntries.filter(
                                                        (_, i) => i !== idx,
                                                      ),
                                                    )
                                                  }
                                                  className="h-5 w-5 rounded border border-steel text-fog hover:text-signal inline-flex items-center justify-center"
                                                >
                                                  <Trash2 className="w-2.5 h-2.5" />
                                                </button>
                                              </div>
                                            </div>

                                            <div className="flex items-center justify-between gap-1 text-[9px]">
                                              <span className="text-fog truncate">
                                                Target: {targetLabel}
                                              </span>
                                              {overlaps && (
                                                <span
                                                  data-testid={`scene-stack-overlap-${idx}`}
                                                  className="px-1 rounded bg-ember/20 border border-ember/70 text-ember"
                                                >
                                                  LTP Overlap
                                                </span>
                                              )}
                                            </div>

                                            <NumericSlider
                                              layout="stacked"
                                              label="Weight"
                                              ariaLabel={`Stack Entry ${idx + 1} Weight`}
                                              value={Math.round(
                                                (entry.weight ?? 1) * 100,
                                              )}
                                              defaultValue={100}
                                              min={0}
                                              max={100}
                                              step={5}
                                              unit="%"
                                              precision={0}
                                              onChange={(pct) =>
                                                commitEntries(
                                                  fxStackEntries.map((e, i) =>
                                                    i === idx
                                                      ? { ...e, weight: pct / 100 }
                                                      : e,
                                                  ),
                                                )
                                              }
                                            />
                                          </div>
                                        );
                                      })}
                                    </div>
                                  )}

                                  {fxStackInlineOverrides.length > 0 && (
                                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-steel/60 text-[9px]">
                                      <span className="text-fog">
                                        Inline Overrides ({fxStackInlineOverrides.length})
                                      </span>
                                      <button
                                        type="button"
                                        data-testid="scene-stack-clear-overrides-btn"
                                        onClick={() => {
                                          setFxStackInlineOverrides([]);
                                          void syncSelectedSceneBlock({
                                            kind: "scene_stack",
                                            stackInlineOverrides: [],
                                          });
                                        }}
                                        className="h-5 px-1.5 rounded border border-steel text-fog hover:text-signal"
                                      >
                                        Clear
                                      </button>
                                    </div>
                                  )}
                                </>
                              );
                            })()}
                          </div>
                        )}

                        {activeSubmenu === "scene_sequence" && (
                          <div
                            data-testid="scene-sequence-editor"
                            className="bg-pitch border border-steel rounded p-2 flex flex-col gap-2 font-mono text-[10px]"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <label className="flex items-center gap-1.5 flex-1 min-w-0">
                                <span className="text-fog shrink-0">Mode</span>
                                <select
                                  aria-label="Sequence Playback Mode"
                                  data-testid="seq-playback-mode-select"
                                  value={fxSeqPlaybackMode}
                                  onChange={(e) => {
                                    const mode = e.target
                                      .value as SequencePlaybackMode;
                                    void commitSequenceSteps(fxSeqSteps, mode);
                                  }}
                                  className="flex-1 min-w-0 bg-ink border border-steel rounded px-1.5 py-0.5 text-xs text-frost"
                                >
                                  <option value="loop">Loop</option>
                                  <option value="one_shot">One-Shot</option>
                                  <option value="bounce">Bounce</option>
                                  <option value="random">Random (Seeded)</option>
                                </select>
                              </label>
                              <span
                                data-testid="seq-total-duration"
                                className="text-fog shrink-0"
                              >
                                {computeSceneSequenceDurationSec(
                                  fxSeqSteps,
                                  liveBpm || showState.bpm || 120,
                                ).toFixed(2)}
                                s
                              </span>
                            </div>

                            {fxSeqPlaybackMode === "one_shot" && (
                              <label className="flex items-center justify-between gap-2 text-[9px] text-mist px-1">
                                <span>Random next scene on completion</span>
                                <input
                                  type="checkbox"
                                  data-testid="seq-random-next-scene-toggle"
                                  checked={fxSeqRandomNextScene}
                                  onChange={(e) =>
                                    void commitSequenceSteps(
                                      fxSeqSteps,
                                      fxSeqPlaybackMode,
                                      undefined,
                                      e.target.checked,
                                    )
                                  }
                                  className="accent-ember"
                                />
                              </label>
                            )}

                            {/* Sequence-Level Timing Defaults (Beats / Seconds + Default Dur/Fade) */}
                            <div
                              data-testid="seq-defaults-bar"
                              className="rounded border border-steel/70 bg-slate-dark px-2 py-1.5 flex flex-wrap items-center justify-between gap-1.5"
                            >
                              <div className="inline-flex rounded border border-steel bg-ink overflow-hidden text-[9px]">
                                <button
                                  type="button"
                                  data-testid="seq-unit-beats-btn"
                                  aria-pressed={seqDefaultUnit === "beats"}
                                  onClick={() => setSeqDefaultUnit("beats")}
                                  className={`px-1.5 py-0.5 ${
                                    seqDefaultUnit === "beats"
                                      ? "bg-ember/25 text-frost font-semibold"
                                      : "text-fog hover:text-mist"
                                  }`}
                                >
                                  Beats
                                </button>
                                <button
                                  type="button"
                                  data-testid="seq-unit-seconds-btn"
                                  aria-pressed={seqDefaultUnit === "seconds"}
                                  onClick={() => setSeqDefaultUnit("seconds")}
                                  className={`px-1.5 py-0.5 border-l border-steel ${
                                    seqDefaultUnit === "seconds"
                                      ? "bg-ember/25 text-frost font-semibold"
                                      : "text-fog hover:text-mist"
                                  }`}
                                >
                                  Seconds
                                </button>
                              </div>
                              <label className="flex items-center gap-1 text-[9px] text-fog">
                                <span>Dur</span>
                                <input
                                  type="number"
                                  aria-label="Default Step Duration"
                                  min={0.25}
                                  step={0.5}
                                  value={seqDefaultDuration}
                                  onChange={(e) =>
                                    setSeqDefaultDuration(
                                      Math.max(0.25, Number(e.target.value) || 4),
                                    )
                                  }
                                  className="w-11 bg-ink border border-steel rounded px-1 py-0.5 text-[10px] text-frost"
                                />
                              </label>
                              <label className="flex items-center gap-1 text-[9px] text-fog">
                                <span>Fade</span>
                                <input
                                  type="number"
                                  aria-label="Default Step Fade"
                                  min={0}
                                  step={0.1}
                                  value={seqDefaultFadeSec}
                                  onChange={(e) =>
                                    setSeqDefaultFadeSec(
                                      Math.max(0, Number(e.target.value) || 0),
                                    )
                                  }
                                  className="w-11 bg-ink border border-steel rounded px-1 py-0.5 text-[10px] text-frost"
                                />
                              </label>
                              {fxSeqSteps.length > 0 && (
                                <button
                                  type="button"
                                  data-testid="seq-apply-defaults-btn"
                                  onClick={() =>
                                    void commitSequenceSteps(
                                      fxSeqSteps.map((st) => ({
                                        ...st,
                                        duration_unit: seqDefaultUnit,
                                        duration_value: seqDefaultDuration,
                                        fade_sec: seqDefaultFadeSec,
                                      })),
                                      fxSeqPlaybackMode,
                                    )
                                  }
                                  className="px-1.5 py-0.5 rounded border border-steel bg-ink text-mist hover:border-ember text-[9px]"
                                >
                                  Apply All
                                </button>
                              )}
                            </div>

                            {seqDropNotice && (
                              <div
                                data-testid="seq-drop-notice"
                                className="px-2 py-1 rounded bg-signal/15 border border-signal/60 text-signal text-[10px]"
                              >
                                {seqDropNotice}
                              </div>
                            )}

                            {/* Drag-and-Drop Dropzone */}
                            <div
                              data-scene-sequence-dropzone="true"
                              data-target-block-id={
                                selectedScenePrimaryBlock?.id ?? ""
                              }
                              data-testid="scene-sequence-dropzone"
                              onDragOver={(e) => {
                                e.preventDefault();
                              }}
                              onDrop={(e) => {
                                e.preventDefault();
                                const sid =
                                  e.dataTransfer.getData("text/takt-scene") ||
                                  e.dataTransfer.getData("text/plain");
                                if (sid) {
                                  void addSceneStepToSequence(
                                    sid,
                                    selectedScenePrimaryBlock?.id,
                                  );
                                }
                              }}
                              className={`rounded border border-dashed px-2 py-2 text-center transition-colors ${
                                draggingSceneId
                                  ? "border-ember bg-ember/15 text-frost"
                                  : "border-steel/80 bg-ink/60 text-fog"
                              }`}
                            >
                              {draggingSceneId
                                ? "Drop scene here to append step"
                                : "Drag scenes from the Scene List here"}
                            </div>

                            {/* Quick Add Scene Dropdown */}
                            <div className="flex items-center gap-1">
                              <select
                                aria-label="Add Scene to Sequence"
                                data-testid="seq-add-scene-select"
                                value={seqAddSceneId}
                                onChange={(e) =>
                                  setSeqAddSceneId(e.target.value)
                                }
                                className="flex-1 min-w-0 h-7 bg-ink border border-steel rounded px-1.5 text-xs text-frost"
                              >
                                <option value="">Select scene to add…</option>
                                {showState.scenes
                                  .filter(
                                    (s) =>
                                      !s.timeline_ref &&
                                      s.id !== selectedScene?.id,
                                  )
                                  .map((s) => (
                                    <option key={s.id} value={s.id}>
                                      {s.name}
                                    </option>
                                  ))}
                              </select>
                              <button
                                type="button"
                                data-testid="seq-add-scene-btn"
                                disabled={!seqAddSceneId}
                                onClick={() => {
                                  if (!seqAddSceneId) return;
                                  void addSceneStepToSequence(
                                    seqAddSceneId,
                                    selectedScenePrimaryBlock?.id,
                                  );
                                }}
                                className="h-7 inline-flex items-center justify-center px-2.5 rounded bg-ink border border-steel hover:border-ember text-frost disabled:opacity-40"
                              >
                                + Add
                              </button>
                            </div>

                            {/* Ordered Step List */}
                            <div className="flex flex-col gap-1">
                              {fxSeqSteps.length === 0 ? (
                                <div className="text-fog text-center py-2">
                                  No steps yet.
                                </div>
                              ) : (
                                fxSeqSteps.map((step, stepIdx) => {
                                  const refScene = showState.scenes.find(
                                    (s) => s.id === step.scene_id,
                                  );
                                  const swatchColors = refScene
                                    ? getScenePaletteColors(refScene)
                                    : null;
                                  const swatchHex = swatchColors
                                    ? swatchColors[0]
                                    : "#FF5500";
                                  return (
                                    <div
                                      key={`${step.scene_id}-${stepIdx}`}
                                      data-testid={`seq-step-row-${stepIdx}`}
                                      data-scene-sequence-dropzone="true"
                                      data-target-block-id={
                                        selectedScenePrimaryBlock?.id ?? ""
                                      }
                                      data-insert-index={stepIdx}
                                      className="bg-ink border border-steel/80 rounded px-1.5 py-1 flex flex-col gap-1"
                                    >
                                      <div className="flex items-center justify-between gap-1">
                                        <div className="flex items-center gap-1.5 min-w-0">
                                          <span className="text-fog shrink-0">
                                            #{stepIdx + 1}
                                          </span>
                                          <span
                                            className="w-2.5 h-2.5 rounded-sm shrink-0 border border-frost/30"
                                            style={{ backgroundColor: swatchHex }}
                                          />
                                          <span className="text-frost truncate font-semibold">
                                            {refScene?.name ?? step.scene_id}
                                          </span>
                                        </div>
                                        <div className="flex items-center gap-0.5 shrink-0">
                                          <button
                                            type="button"
                                            aria-label={`Move step ${stepIdx + 1} up`}
                                            data-testid={`seq-step-up-${stepIdx}`}
                                            disabled={stepIdx === 0}
                                            onClick={() => {
                                              if (stepIdx === 0) return;
                                              const next = [...fxSeqSteps];
                                              const [item] = next.splice(
                                                stepIdx,
                                                1,
                                              );
                                              next.splice(stepIdx - 1, 0, item);
                                              void commitSequenceSteps(next);
                                            }}
                                            className="p-0.5 rounded text-fog hover:text-frost disabled:opacity-30"
                                          >
                                            <ArrowUp className="w-3 h-3" />
                                          </button>
                                          <button
                                            type="button"
                                            aria-label={`Move step ${stepIdx + 1} down`}
                                            data-testid={`seq-step-down-${stepIdx}`}
                                            disabled={
                                              stepIdx === fxSeqSteps.length - 1
                                            }
                                            onClick={() => {
                                              if (
                                                stepIdx ===
                                                fxSeqSteps.length - 1
                                              )
                                                return;
                                              const next = [...fxSeqSteps];
                                              const [item] = next.splice(
                                                stepIdx,
                                                1,
                                              );
                                              next.splice(stepIdx + 1, 0, item);
                                              void commitSequenceSteps(next);
                                            }}
                                            className="p-0.5 rounded text-fog hover:text-frost disabled:opacity-30"
                                          >
                                            <ArrowDown className="w-3 h-3" />
                                          </button>
                                          <button
                                            type="button"
                                            aria-label={`Remove step ${stepIdx + 1}`}
                                            data-testid={`seq-step-remove-${stepIdx}`}
                                            onClick={() => {
                                              const next = fxSeqSteps.filter(
                                                (_, i) => i !== stepIdx,
                                              );
                                              void commitSequenceSteps(next);
                                            }}
                                            className="p-0.5 rounded text-signal/80 hover:text-signal"
                                          >
                                            <Trash2 className="w-3 h-3" />
                                          </button>
                                        </div>
                                      </div>

                                      <div className="flex items-center gap-1.5">
                                        <label className="flex items-center gap-1">
                                          <span className="text-fog">Dur</span>
                                          <input
                                            type="number"
                                            min={
                                              step.duration_unit === "beats"
                                                ? 1
                                                : 0.05
                                            }
                                            step={
                                              step.duration_unit === "beats"
                                                ? 1
                                                : 0.25
                                            }
                                            aria-label={`Step ${stepIdx + 1} duration`}
                                            data-testid={`seq-step-duration-${stepIdx}`}
                                            value={
                                              step.duration_unit === "beats"
                                                ? Math.max(
                                                    1,
                                                    Math.round(
                                                      step.duration_value,
                                                    ),
                                                  )
                                                : step.duration_value
                                            }
                                            onChange={(e) => {
                                              const parsed = Number(
                                                e.target.value,
                                              );
                                              const v =
                                                step.duration_unit === "beats"
                                                  ? Math.max(
                                                      1,
                                                      Math.round(parsed || 1),
                                                    )
                                                  : Math.max(
                                                      0.05,
                                                      parsed || 0.05,
                                                    );
                                              const next = fxSeqSteps.map(
                                                (st, i) =>
                                                  i === stepIdx
                                                    ? {
                                                        ...st,
                                                        duration_value: v,
                                                      }
                                                    : st,
                                              );
                                              void commitSequenceSteps(next);
                                            }}
                                            className="w-12 bg-pitch border border-steel rounded px-1 py-0.5 text-[10px] text-frost"
                                          />
                                        </label>
                                        <button
                                          type="button"
                                          data-testid={`seq-step-unit-${stepIdx}`}
                                          onClick={() => {
                                            const nextUnit: DurationUnit =
                                              step.duration_unit === "beats"
                                                ? "seconds"
                                                : "beats";
                                            const next = fxSeqSteps.map(
                                              (st, i) =>
                                                i === stepIdx
                                                  ? {
                                                      ...st,
                                                      duration_unit: nextUnit,
                                                      duration_value:
                                                        nextUnit === "beats"
                                                          ? Math.max(
                                                              1,
                                                              Math.round(
                                                                st.duration_value,
                                                              ),
                                                            )
                                                          : st.duration_value,
                                                    }
                                                  : st,
                                            );
                                            void commitSequenceSteps(next);
                                          }}
                                          className="px-1.5 py-0.5 rounded bg-pitch border border-steel hover:border-ember text-[9px] text-mist"
                                        >
                                          {step.duration_unit === "beats"
                                            ? "beats"
                                            : "sec"}
                                        </button>
                                        <label className="flex items-center gap-1 ml-auto">
                                          <span className="text-fog">Fade</span>
                                          <input
                                            type="number"
                                            min={0}
                                            step={0.1}
                                            aria-label={`Step ${stepIdx + 1} crossfade seconds`}
                                            data-testid={`seq-step-fade-${stepIdx}`}
                                            value={step.fade_sec}
                                            onChange={(e) => {
                                              const v = Math.max(
                                                0,
                                                Number(e.target.value) || 0,
                                              );
                                              const next = fxSeqSteps.map(
                                                (st, i) =>
                                                  i === stepIdx
                                                    ? { ...st, fade_sec: v }
                                                    : st,
                                              );
                                              void commitSequenceSteps(next);
                                            }}
                                            className="w-11 bg-pitch border border-steel rounded px-1 py-0.5 text-[10px] text-frost"
                                          />
                                          <span className="text-fog">s</span>
                                        </label>
                                      </div>
                                    </div>
                                  );
                                })
                              )}
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </>
                )}

                {/* RAIL TAB 2: SCENE PROPERTIES */}
                {selectedScene && inspectorRailTab === "properties" && (
                  <div className="bg-pitch border border-steel rounded p-2.5 flex flex-col gap-2 font-mono text-[10px]">
                    <label className="flex flex-col gap-0.5">
                      <span className="text-fog">Scene Name</span>
                      <input
                        aria-label="Inspector Scene Name"
                        type="text"
                        value={selectedScene.name}
                        onChange={(e) =>
                          void upsertScene({
                            ...selectedScene,
                            name: e.target.value,
                          })
                        }
                        className="bg-ink border border-steel rounded px-2 py-1 text-xs font-sans text-frost"
                      />
                    </label>

                    <div className="grid grid-cols-2 gap-1.5">
                      <label className="flex flex-col gap-0.5">
                        <span className="text-fog">Bank</span>
                        <select
                          aria-label="Inspector Scene Bank"
                          value={selectedScene.bank ?? allBanks[0]}
                          onChange={(e) =>
                            void upsertScene({
                              ...selectedScene,
                              bank: e.target.value || allBanks[0],
                            })
                          }
                          className="bg-ink border border-steel rounded px-1.5 py-1 text-xs text-frost"
                        >
                          {allBanks.map((b) => (
                            <option key={b} value={b}>
                              {b}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="flex flex-col gap-0.5">
                        <span className="text-fog">Fade</span>
                        <select
                          aria-label="Inspector Fade Sec"
                          value={String(selectedScene.fade_in_sec)}
                          onChange={(e) => {
                            const sec = Number(e.target.value) || 0;
                            void upsertScene({
                              ...selectedScene,
                              fade_in_sec: sec,
                              fade_out_sec: sec,
                            });
                          }}
                          className="bg-ink border border-steel rounded px-1.5 py-1 text-xs text-frost"
                        >
                          <option value="0">0s Snap</option>
                          <option value="0.5">0.5s</option>
                          <option value="1">1s</option>
                          <option value="2">2s</option>
                        </select>
                      </label>
                    </div>

                    {(() => {
                      const curDurVal = selectedScene.duration_value ?? 4;
                      const curDurUnit: DurationUnit =
                        selectedScene.duration_unit ?? "beats";
                      const applyDuration = (
                        val?: number,
                        unit?: DurationUnit,
                      ) => {
                        const latestScene =
                          useTaktStore
                            .getState()
                            .showState.scenes.find(
                              (s) => s.id === selectedScene.id,
                            ) ?? selectedScene;
                        const nextUnit: DurationUnit =
                          unit ?? latestScene.duration_unit ?? "beats";
                        const rawNextVal =
                          val ?? latestScene.duration_value ?? 4;
                        const nextVal =
                          nextUnit === "beats"
                            ? Math.max(1, Math.round(rawNextVal))
                            : Math.max(0.1, rawNextVal);
                        void upsertScene({
                          ...latestScene,
                          duration_value: nextVal,
                          duration_unit: nextUnit,
                        });
                        const blkRefId = latestScene.block_refs[0];
                        const latestBlock = blkRefId
                          ? useTaktStore
                              .getState()
                              .showState.fx_library.find(
                                (b) => b.id === blkRefId,
                              )
                          : selectedScenePrimaryBlock;
                        if (latestBlock) {
                          void upsertFxBlock({
                            ...latestBlock,
                            duration_beats:
                              nextUnit === "beats"
                                ? nextVal
                                : latestBlock.duration_beats,
                            duration_sec:
                              nextUnit === "seconds" ? nextVal : null,
                          });
                        }
                      };
                      if (selectedScene.timeline_ref) {
                        const linkedTl = showState.timelines.find(
                          (t) => t.id === selectedScene.timeline_ref,
                        );
                        const dynLen = linkedTl
                          ? linkedTl.tracks.reduce(
                              (acc, tr) =>
                                Math.max(
                                  acc,
                                  ...tr.clips.map((c) => c.start_sec + c.duration_sec),
                                ),
                              0,
                            )
                          : 0;
                        return (
                          <div className="flex flex-col gap-1">
                            <span className="text-fog">Duration</span>
                            <div
                              data-testid="timeline-dynamic-duration-readout"
                              className="bg-ink border border-steel/70 rounded px-2 py-1 text-xs text-mist"
                              title="Timeline length is calculated dynamically from the end of its last clip"
                            >
                              Dynamic ({dynLen.toFixed(1)}s)
                            </div>
                          </div>
                        );
                      }
                      return (
                        <div className="flex flex-col gap-1">
                          <span className="text-fog">Duration</span>
                          <div className="flex items-center gap-1">
                            <input
                              aria-label="Scene Duration Value"
                              data-testid="scene-duration-input"
                              type="number"
                              min={curDurUnit === "beats" ? 1 : 0.1}
                              step={curDurUnit === "beats" ? 1 : 0.1}
                              value={
                                curDurUnit === "beats"
                                  ? Math.max(1, Math.round(curDurVal))
                                  : curDurVal
                              }
                              onChange={(e) => {
                                const parsed = Number(e.target.value);
                                if (!Number.isNaN(parsed) && parsed > 0) {
                                  applyDuration(parsed, undefined);
                                }
                              }}
                              className="h-7 w-16 bg-ink border border-steel rounded px-1.5 text-xs text-frost"
                            />
                            <button
                              type="button"
                              data-testid="scene-duration-unit-beats"
                              aria-pressed={curDurUnit === "beats"}
                              onClick={() => applyDuration(undefined, "beats")}
                              className={`h-7 inline-flex items-center justify-center px-2 rounded border text-[10px] font-semibold ${
                                curDurUnit === "beats"
                                  ? "bg-cobalt text-frost border-cobalt"
                                  : "bg-ink border-steel text-fog hover:text-mist"
                              }`}
                            >
                              Beats
                            </button>
                            <button
                              type="button"
                              data-testid="scene-duration-unit-seconds"
                              aria-pressed={curDurUnit === "seconds"}
                              onClick={() =>
                                applyDuration(undefined, "seconds")
                              }
                              className={`h-7 inline-flex items-center justify-center px-2 rounded border text-[10px] font-semibold ${
                                curDurUnit === "seconds"
                                  ? "bg-cobalt text-frost border-cobalt"
                                  : "bg-ink border-steel text-fog hover:text-mist"
                              }`}
                            >
                              Sec
                            </button>
                            <button
                              type="button"
                              data-testid="scene-duration-reset"
                              aria-label="Reset Scene Duration"
                              title="Reset to 4 Beats"
                              onClick={() => applyDuration(4, "beats")}
                              className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-ink text-fog hover:text-amber-400"
                            >
                              <RotateCcw className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })()}

                    <div className="flex flex-col gap-0.5 justify-end">
                      <button
                        type="button"
                        data-testid={`toggle-flash-${selectedScene.id}`}
                        aria-pressed={Boolean(flashSceneIds[selectedScene.id])}
                        onClick={() => toggleSceneFlashMode(selectedScene.id)}
                        className={`h-7 px-2 rounded border text-xs font-semibold inline-flex items-center justify-center gap-1 ${
                          flashSceneIds[selectedScene.id]
                            ? "bg-amber-500/25 border-amber-500 text-amber-300"
                            : "bg-ink border-steel text-fog hover:text-mist"
                        }`}
                      >
                        <Zap className="w-3 h-3" />
                        <span>Flash Mode</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* RAIL TAB 3: SETTINGS */}
                {selectedScene && inspectorRailTab === "settings" && (
                  <div className="bg-pitch border border-steel rounded p-2.5 flex flex-col gap-2 font-mono text-[10px]">
                    <div className="flex items-center justify-between text-fog">
                      <span>Key Trigger</span>
                      <span className="text-frost">
                        {keyBindings[selectedScene.id] ?? "None"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-fog">
                      <span>MIDI Trigger</span>
                      <span className="text-frost">
                        {derivedMidiBindings[selectedScene.id] ?? "None"}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 pt-2 border-t border-steel/60">
                      <button
                        type="button"
                        onClick={() => void duplicateScene(selectedScene.id)}
                        className="flex-1 h-7 inline-flex items-center justify-center gap-1 rounded bg-ink border border-steel text-mist hover:border-cobalt"
                      >
                        <Copy className="w-3 h-3" />
                        <span>Duplicate</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteScene(selectedScene.id)}
                        className="flex-1 h-7 inline-flex items-center justify-center gap-1 rounded bg-ink border border-steel text-signal hover:border-signal"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Delete</span>
                      </button>
                    </div>
                  </div>
                )}
                </div>
              </div>

              {/* Daslight Bottom FX Rack Footer (+, Delete, Move Down, Move Up) */}
              {selectedScene && inspectorRailTab === "fx" && !fxPickerMode && (
                <div className="shrink-0 bg-slate border-t border-steel px-2 py-1 flex items-center justify-end gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setFxAppendMode(true);
                      setFxPickerMode(true);
                    }}
                    title="Add FX Layer to Scene"
                    className="h-6 w-6 inline-flex items-center justify-center rounded text-fog hover:text-frost hover:bg-ink"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void removeActiveFxElement()}
                    title="Remove Active FX Layer"
                    className="h-6 w-6 inline-flex items-center justify-center rounded text-fog hover:text-signal hover:bg-ink"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void moveActiveFxElement(1)}
                    title="Move FX Down"
                    className="h-6 w-6 inline-flex items-center justify-center rounded text-fog hover:text-frost hover:bg-ink"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void moveActiveFxElement(-1)}
                    title="Move FX Up"
                    className="h-6 w-6 inline-flex items-center justify-center rounded text-fog hover:text-frost hover:bg-ink"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            {/* Far-Right Vertical Icon Rail (Daslight 5 style) */}
            <div className="w-8 shrink-0 bg-pitch border-l border-steel flex flex-col items-center py-1.5 gap-1.5">
              <button
                type="button"
                onClick={() => setInspectorRailTab("fx")}
                title="FX Rack"
                className={`h-7 w-7 inline-flex items-center justify-center rounded transition-colors ${
                  inspectorRailTab === "fx"
                    ? "bg-ink text-frost border border-steel"
                    : "text-fog hover:text-mist"
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setInspectorRailTab("properties")}
                title="Scene Properties"
                className={`h-7 w-7 inline-flex items-center justify-center rounded transition-colors ${
                  inspectorRailTab === "properties"
                    ? "bg-ink text-frost border border-steel"
                    : "text-fog hover:text-mist"
                }`}
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setInspectorRailTab("settings")}
                title="Scene Settings & Triggers"
                className={`h-7 w-7 inline-flex items-center justify-center rounded transition-colors ${
                  inspectorRailTab === "settings"
                    ? "bg-ink text-frost border border-steel"
                    : "text-fog hover:text-mist"
                }`}
              >
                <Settings className="w-3.5 h-3.5" />
              </button>
            </div>
          </section>
          </>
        )}
      </div>

      {/* Right-Click Context Menu: Bank Options (Stackable / Rename / Delete) */}
      {bankContextMenu && (
        <div
          data-testid={`bank-context-menu-${bankContextMenu.bank}`}
          onClick={(e) => e.stopPropagation()}
          style={{ left: bankContextMenu.x, top: bankContextMenu.y }}
          className="fixed z-50 bg-slate-dark border border-steel rounded shadow-2xl py-1 min-w-[220px] font-mono text-xs"
        >
          <div
            data-testid={`bank-ctx-stackable-${bankContextMenu.bank}`}
            onClick={() => {
              toggleBankStackable(bankContextMenu.bank);
              setBankContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left flex items-center justify-between gap-2 text-mist hover:bg-ink cursor-pointer"
          >
            <span>Allow Multiple / Stackable</span>
            <Switch
              ariaLabel={`Allow Multiple / Stackable for ${bankContextMenu.bank}`}
              checked={Boolean(stackableBanks[bankContextMenu.bank])}
              onChange={() => {
                toggleBankStackable(bankContextMenu.bank);
                setBankContextMenu(null);
              }}
            />
          </div>
          <button
            type="button"
            onClick={() => {
              setRenamingBank(bankContextMenu.bank);
              setRenameBankValue(bankContextMenu.bank);
              setBankContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left text-mist hover:bg-ink"
          >
            Rename Bank
          </button>
          <div className="px-3 py-1.5 border-t border-steel/50 flex flex-col gap-1.5">
            <span className="text-[10px] text-fog">
              Auto-Pilot Role (FX Tier or Color)
            </span>
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                data-testid={`bank-ctx-energy-${bankContextMenu.bank}-none`}
                onClick={() => {
                  setBankAutoPilotRole(bankContextMenu.bank, null);
                  setBankContextMenu(null);
                }}
                className={`px-1.5 py-0.5 rounded border text-[10px] transition-colors ${
                  !bankEnergyTiers[bankContextMenu.bank] &&
                  !autopilotColorBanks.includes(bankContextMenu.bank)
                    ? "bg-pine/25 border-pine text-frost font-semibold"
                    : "bg-ink border-steel text-fog hover:text-mist"
                }`}
              >
                Off
              </button>
              {ENERGY_TIERS.map((tier) => {
                const selected =
                  bankEnergyTiers[bankContextMenu.bank] === tier &&
                  !autopilotColorBanks.includes(bankContextMenu.bank);
                return (
                  <button
                    key={tier}
                    type="button"
                    data-testid={`bank-ctx-energy-${bankContextMenu.bank}-${tier}`}
                    onClick={() => {
                      setBankAutoPilotRole(bankContextMenu.bank, tier);
                      setBankContextMenu(null);
                    }}
                    className={`px-1.5 py-0.5 rounded border text-[10px] uppercase transition-colors ${
                      selected
                        ? `${BANK_ENERGY_BADGE[tier]} font-semibold`
                        : "bg-ink border-steel text-fog hover:text-mist"
                    }`}
                  >
                    {formatEnergyTierShortLabel(tier)}
                  </button>
                );
              })}
              <button
                type="button"
                data-testid={`bank-ctx-energy-${bankContextMenu.bank}-color`}
                onClick={() => {
                  setBankAutoPilotRole(bankContextMenu.bank, "color");
                  setBankContextMenu(null);
                }}
                className={`px-1.5 py-0.5 rounded border text-[10px] uppercase transition-colors ${
                  autopilotColorBanks.includes(bankContextMenu.bank)
                    ? `${BANK_COLOR_ROLE_BADGE} font-semibold`
                    : "bg-ink border-steel text-fog hover:text-mist"
                }`}
              >
                Color
              </button>
            </div>
          </div>
          <div className="px-3 py-1.5 border-t border-steel/50 flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] text-fog">Bank Color</span>
              {bankColors[bankContextMenu.bank] && (
                <button
                  type="button"
                  data-testid={`bank-color-reset-${bankContextMenu.bank}`}
                  onClick={() => {
                    setBankColor(bankContextMenu.bank, null);
                  }}
                  className="text-[10px] text-fog hover:text-frost underline"
                >
                  Reset
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {BANK_COLOR_PRESETS.map((hex) => {
                const isSelected =
                  bankColors[bankContextMenu.bank]?.toLowerCase() ===
                  hex.toLowerCase();
                return (
                  <button
                    key={hex}
                    type="button"
                    data-testid={`bank-color-swatch-${bankContextMenu.bank}-${hex}`}
                    onClick={() => {
                      setBankColor(bankContextMenu.bank, hex);
                      setBankContextMenu(null);
                    }}
                    title={`Set bank color ${hex}`}
                    style={{ backgroundColor: hex }}
                    className={`w-4 h-4 rounded-sm border transition-transform hover:scale-110 ${
                      isSelected
                        ? "border-frost ring-1 ring-frost"
                        : "border-pitch"
                    }`}
                  />
                );
              })}
              <label
                title="Custom Bank Color"
                className="w-4 h-4 rounded-sm border border-steel bg-ink flex items-center justify-center cursor-pointer overflow-hidden hover:border-frost"
              >
                <input
                  type="color"
                  aria-label={`Custom color for ${bankContextMenu.bank}`}
                  data-testid={`bank-color-picker-${bankContextMenu.bank}`}
                  value={bankColors[bankContextMenu.bank] ?? "#FBBF24"}
                  onChange={(e) => {
                    setBankColor(bankContextMenu.bank, e.target.value);
                  }}
                  className="w-6 h-6 cursor-pointer border-0 bg-transparent p-0"
                />
              </label>
            </div>
          </div>
          <button
            type="button"
            data-testid={`delete-bank-${bankContextMenu.bank}`}
            onClick={() => {
              const targetBank = bankContextMenu.bank;
              setBankContextMenu(null);
              const countInBank = showState.scenes.filter(
                (s) => (s.bank ?? "Bank 1") === targetBank,
              ).length;
              if (countInBank > 0) {
                setPendingDeleteBank(targetBank);
              } else {
                void deleteSceneBank(targetBank);
              }
            }}
            className="w-full px-3 py-1.5 text-left text-signal hover:bg-ink border-t border-steel/50"
          >
            Delete Bank
          </button>
        </div>
      )}

      {/* Right-Click Context Menu: Scene Options */}
      {sceneContextMenu && (
        <div
          data-testid={`scene-context-menu-${sceneContextMenu.sceneId}`}
          onClick={(e) => e.stopPropagation()}
          style={{ left: sceneContextMenu.x, top: sceneContextMenu.y }}
          className="fixed z-50 bg-slate-dark border border-steel rounded shadow-2xl py-1 min-w-[180px] font-mono text-xs"
        >
          <button
            type="button"
            onClick={() => {
              const target = showState.scenes.find(
                (s) => s.id === sceneContextMenu.sceneId,
              );
              if (target) {
                setRenamingSceneId(target.id);
                setRenameSceneValue(target.name);
              }
              setSceneContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left text-mist hover:bg-ink"
          >
            Rename Scene
          </button>
          <button
            type="button"
            onClick={() => {
              toggleSceneFlashMode(sceneContextMenu.sceneId);
              setSceneContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left flex items-center justify-between text-mist hover:bg-ink"
          >
            <span>Momentary Flash</span>
            <span className="text-[10px] text-amber-400">
              {flashSceneIds[sceneContextMenu.sceneId] ? "ON" : "OFF"}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              void duplicateScene(sceneContextMenu.sceneId);
              setSceneContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left text-mist hover:bg-ink"
          >
            Duplicate Scene
          </button>
          <button
            type="button"
            onClick={() => {
              void deleteScene(sceneContextMenu.sceneId);
              setSceneContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left text-signal hover:bg-ink border-t border-steel/50"
          >
            Delete Scene
          </button>
        </div>
      )}

      <ColorPaletteBuilderModal
        open={paletteBuilderOpen}
        initialPaletteId={fxPaletteRef}
        onClose={() => setPaletteBuilderOpen(false)}
        onSaved={(pal) => {
          const stops = [...(pal.colors ?? [pal.hex_start, pal.hex_end])];
          setFxPaletteRef(pal.id);
          setFxInlineColors(stops);
          void syncSelectedSceneBlock({
            paletteRef: pal.id,
            inlineColors: stops,
          });
        }}
      />

      <ConfirmModal
        open={pendingDeleteBank !== null}
        title={`Delete Bank "${pendingDeleteBank ?? ""}"?`}
        message={`This bank contains ${showState.scenes.filter((s) => (s.bank ?? "Bank 1") === pendingDeleteBank).length} scene(s) that will be removed or reassigned. You can undo afterward with Ctrl+Z.`}
        confirmLabel="Delete Bank"
        onCancel={() => setPendingDeleteBank(null)}
        onConfirm={() => {
          const b = pendingDeleteBank;
          setPendingDeleteBank(null);
          if (b) void deleteSceneBank(b);
        }}
      />
    </div>
  );
}
