import { useEffect,useLayoutEffect,useMemo,useRef,useState } from "react";
import {
formatMidiBindingSummary
} from "../../lib/liveControlLogic";
import {
DEFAULT_COLOR_PALETTES,
type DurationUnit,
type FxElementDef,
type FxKindTag,
type MergeOp,
type SceneSequenceStepDef,
type SceneStackEntryDef,
type SequencePlaybackMode,
type Shader2DKind,
type StepPhaserStepDef,
type Waveform1D
} from "../../lib/mixerLogic";
import type { MotionShape2D } from "../../lib/movingHeadLogic";
import { expandTargetRange,type OrderRuleStr } from "../../lib/patchLogic";
import { useTaktStore } from "../../store/useTaktStore";
import {
classifyElementSubmenu,
type DaslightFxSubmenu,
type GeneratorKind,
type InspectorRailTab,
isStaticDockElement
} from "./sceneFxHelpers";

export function useSceneFxState(props: {
  liveBuskingMode: boolean;
  showInspector: boolean;
}) {
  const { liveBuskingMode, showInspector } = props;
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
  const [fxSeqClearColorMixOnGo, setFxSeqClearColorMixOnGo] = useState(false);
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
      const refs = grp
        ? grp.targets
        : rawTarget
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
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
      const differs = currentSelectionTarget.value !== effectiveSceneTarget;
      opts.push({
        value: currentSelectionTarget.value,
        label: differs
          ? `Apply ${currentSelectionTarget.label}`
          : currentSelectionTarget.label,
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


  return {
    setFxName,
    liveBuskingMode,
    showInspector,
    showState,
    fixtureDetailsCache,
    activeScenes,
    liveBpm,
    compiledCells,
    selectedSceneId,
    multiSelectedSceneIds,
    sceneBanks,
    stackableBanks,
    bankColors,
    bankEnergyTiers,
    autopilotColorBanks,
    flashSceneIds,
    mappingOverlayMode,
    draggingSceneId,
    keyBindings,
    midiBindings,
    studioBlindMode,
    setStudioBlindMode,
    loadAudioFileFromPath,
    setClipAudioAnalysis,
    upsertTimeline,
    derivedMidiBindings,
    inspectorScrollRef,
    inspectorScrollTopRef,
    lastInspectorContextRef,
    upsertFxBlock,
    upsertScene,
    deleteScene,
    triggerScene,
    releaseScene,
    releaseBankScenes,
    selectSceneForEdit,
    createQuickSceneInBank,
    convertSceneToTimeline,
    createSceneBank,
    reorderSceneBanks,
    renameSceneBank,
    deleteSceneBank,
    toggleBankStackable,
    setBankColor,
    setBankAutoPilotRole,
    duplicateScene,
    batchUpdateSelectedScenes,
    toggleSceneFlashMode,
    makeFxBlockUniqueForScene,
    setSelectedMappingTarget,
    setActiveShaderGizmoBlockId,
    studioLayout,
    setStudioLayout,
    selectedFixtureIds,
    selectedCellIndices,
    activeGroupFilterId,
    BANK_COL_WIDTH_KEY,
    DEFAULT_BANK_COL_WIDTH_PX,
    bankColWidthPx,
    setBankColWidthPx,
    updateBankColWidth,
    selectedBankFilter,
    setSelectedBankFilter,
    paletteBuilderOpen,
    setPaletteBuilderOpen,
    renamingBank,
    setRenamingBank,
    renameBankValue,
    setRenameBankValue,
    draggingBank,
    setDraggingBank,
    dragOverBank,
    setDragOverBank,
    dragOverSceneBank,
    setDragOverSceneBank,
    renamingSceneId,
    setRenamingSceneId,
    renameSceneValue,
    setRenameSceneValue,
    bankContextMenu,
    setBankContextMenu,
    sceneContextMenu,
    setSceneContextMenu,
    inspectorRailTab,
    setInspectorRailTab,
    fxPickerMode,
    setFxPickerMode,
    fxAppendMode,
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
    selectedPhaserStepIdx,
    setSelectedPhaserStepIdx,
    fxStackEntries,
    setFxStackEntries,
    fxStackInlineOverrides,
    setFxStackInlineOverrides,
    stackAddSceneId,
    setStackAddSceneId,
    darkHintDismissedForScene,
    setDarkHintDismissedForScene,
    seqDefaultUnit,
    setSeqDefaultUnit,
    seqDefaultDuration,
    setSeqDefaultDuration,
    seqDefaultFadeSec,
    setSeqDefaultFadeSec,
    studioAudioDragOver,
    setStudioAudioDragOver,
    pendingDeleteBank,
    setPendingDeleteBank,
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
    selectedValueStopIdx,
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
    seqDropNotice,
    setSeqDropNotice,
    seqAddSceneId,
    setSeqAddSceneId,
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
    batchFadeIn,
    setBatchFadeIn,
    batchFadeOut,
    setBatchFadeOut,
    batchPriority,
    setBatchPriority,
    selectedScene,
    selectedScenePrimaryBlock,
    proceduralElements,
    availableFxTraitOptions,
    activeProceduralElement,
    activeSubmenu,
    blockUsageCounts,
    allBanks,
    currentSelectionTarget,
    effectiveSceneTarget,
    targetOptions,
    targetBeamCount,
    activeById,
  };
}

export type SceneFxStateApi = ReturnType<typeof useSceneFxState>;
