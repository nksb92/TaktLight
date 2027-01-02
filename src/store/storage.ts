import { invoke } from "@tauri-apps/api/core";
import pkg from "../../package.json";
import {
extractAudioFileName
} from "../lib/audioEngine";
import {
buildFallbackMcpClientConfigs,
DEFAULT_LOCAL_API_STATUS,
type LastBundleActivity,
type LocalApiStatusDto,
type McpClientConfigsBundleDto
} from "../lib/automationEcosystemLogic";
import {
DEFAULT_EXTERNAL_CONTROL_CONFIGS,
DEFAULT_EXTERNAL_CONTROL_STATUS,
type ExternalControlConfigsDto,
type ExternalControlStatusDto
} from "./slices/externalControlSlice";
import { reportError } from "../lib/errorReporting";
import {
loadFavoriteFixtureIds,
type PatchHandoffPreset
} from "../lib/fixtureCatalogLogic";
import {
loadGettingStartedDismissed
} from "../lib/gettingStartedLogic";
import {
DMX_UNIVERSE_CHANNELS
} from "../lib/frameDecoder";
import {
type AudioInputDeviceInfo,
type ColorMixOverride,
type CueListRuntime,
DEFAULT_AUTOPILOT_STATUS,
DEFAULT_EXTERNAL_SYNC_STATUS,
DEFAULT_LIVE_ACCENT_COLOR,
DEFAULT_LIVE_AUDIO_CONFIG,
DEFAULT_LIVE_AUDIO_METRICS,
DEFAULT_LIVE_MAIN_COLOR,
DEFAULT_MIDI_STATUS,
type EnergyAutoPilotStatus,
type EnergyTier,
type ExternalSyncStatus,
type HazerLaneRuntimeDto,
type LiveAudioConfig,
type LiveAudioMetrics,
type MidiDeviceStatus,
type MidiTarget,
type TapSyncMode
} from "../lib/liveControlLogic";
import {
type ActiveSceneInstance,
type AudioAnalysisResult,
type AutomationTarget,
type AutoTimelineReport,
type BeatClockAnchor,
DEFAULT_COLOR_PALETTES,
SmartControlLayer,
type TrackEnergyAnalysis
} from "../lib/mixerLogic";
import {
type AimHighlightRuntime,
type CalibrationPreviewRuntime,
type LiveBeamOverride,
type LivePositionOverride,
type RdmDeviceInfo
} from "../lib/movingHeadLogic";
import {
FixtureDetail,
FixtureSummary,
getDefaultShippedFixtures
} from "../lib/oflBuilder";
import {
CompiledCell,
FixtureInstance,
OrderRuleStr,
ShowStateDto,
transformCellUv
} from "../lib/patchLogic";
import {
createInitialReleaseCheckState,
type ReleaseCheckState
} from "../lib/releaseCheckLogic";
import {
type WaveformRenderMode
} from "../lib/timelineLogic";
import type {
AdapterSelection,
AudioFileBytesDto,
BankDefaultFade,
DisplayFormat,
GroupMixerStripState,
MappingOverlayMode,
MissingAudioFileEntry,
MissingFixtureItem,
NetworkInterfaceInfo,
PendingUnsavedAction,
ProjectFileHandle,
RecentProjectEntry,
SettingsTabId,
SimUndoEntry,
StudioLayoutState,
StudioOutputMode,
StudioSubMode,
TrackedArtNetNode,
UniverseConfig,
UsbDmxBindingStatus,
UsbDmxDeviceInfo,
WorkspaceTab,
} from "./types";

export const storeRuntimeRefs = {
  savedProjectFileHandle: null as ProjectFileHandle | null,
  energyProfileSaveSeq: 0,
  flashStrobeRequestSeq: 0,
  lastSnapshotPollFailed: false,
};

export const DEFAULT_STUDIO_LAYOUT: StudioLayoutState = {
  bottomDockPct: 43,
  inspectorWidthPx: 290,
  bottomSplitPct: 50,
  expandedUpperSplitPct: 50,
  showInspector: true,
  showBottomDock: true,
  timelineExpanded: false,
};

export const STUDIO_LAYOUT_STORAGE_KEY = "taktlight.studioLayout";
export const RECENT_PROJECTS_STORAGE_KEY = "taktlight.recentProjects";
export const AUTOSAVE_ENABLED_STORAGE_KEY = "taktlight.autosaveEnabled";
export const UI_SCALE_STORAGE_KEY = "taktlight.uiScalePct";
export const SHOW_HELP_TOOLTIPS_STORAGE_KEY = "taktlight.showHelpTooltips";


export function clampUiScalePct(pct: number): number {
  if (!Number.isFinite(pct)) return 100;
  return Math.max(90, Math.min(130, Math.round(pct / 5) * 5));
}

export function loadUiScaleFromStorage(): number {
  try {
    if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
      return 100;
    }
    const raw = window.localStorage.getItem(UI_SCALE_STORAGE_KEY);
    if (raw === null) return 100;
    return clampUiScalePct(Number(raw));
  } catch {
    return 100;
  }
}

export function saveUiScaleToStorage(pct: number): void {
  try {
    if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
      return;
    }
    window.localStorage.setItem(UI_SCALE_STORAGE_KEY, String(pct));
  } catch {
    // Ignore storage errors
  }
}

export function loadShowHelpTooltipsFromStorage(): boolean {
  try {
    if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
      return true;
    }
    const raw = window.localStorage.getItem(SHOW_HELP_TOOLTIPS_STORAGE_KEY);
    if (raw === null) return true;
    return raw !== "false";
  } catch {
    return true;
  }
}

export function saveShowHelpTooltipsToStorage(enabled: boolean): void {
  try {
    if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
      return;
    }
    window.localStorage.setItem(SHOW_HELP_TOOLTIPS_STORAGE_KEY, String(enabled));
  } catch {
    // Ignore storage errors
  }
}

export function loadAutosaveEnabledFromStorage(): boolean {
  try {
    if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
      return true;
    }
    const raw = window.localStorage.getItem(AUTOSAVE_ENABLED_STORAGE_KEY);
    if (raw === null) return true;
    return raw !== "false";
  } catch {
    return true;
  }
}

export function saveAutosaveEnabledToStorage(enabled: boolean): void {
  try {
    if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
      return;
    }
    window.localStorage.setItem(AUTOSAVE_ENABLED_STORAGE_KEY, String(enabled));
  } catch {
    // Ignore storage errors
  }
}

export const RELEASE_CHECK_ENABLED_STORAGE_KEY = "taktlight.autoCheckReleases.v1";

export function loadReleaseCheckEnabledFromStorage(): boolean {
  try {
    if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
      return true;
    }
    const raw = window.localStorage.getItem(RELEASE_CHECK_ENABLED_STORAGE_KEY);
    if (raw === null) return true;
    return raw !== "false";
  } catch {
    return true;
  }
}

export function saveReleaseCheckEnabledToStorage(enabled: boolean): void {
  try {
    if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
      return;
    }
    window.localStorage.setItem(RELEASE_CHECK_ENABLED_STORAGE_KEY, String(enabled));
  } catch {
    // Ignore storage errors
  }
}

export function clampStudioLayout(raw: Partial<StudioLayoutState>): StudioLayoutState {
  return {
    bottomDockPct: Math.max(
      22,
      Math.min(72, Number(raw.bottomDockPct ?? DEFAULT_STUDIO_LAYOUT.bottomDockPct) || 43),
    ),
    inspectorWidthPx: Math.max(
      240,
      Math.min(560, Number(raw.inspectorWidthPx ?? DEFAULT_STUDIO_LAYOUT.inspectorWidthPx) || 290),
    ),
    bottomSplitPct: Math.max(
      25,
      Math.min(75, Number(raw.bottomSplitPct ?? DEFAULT_STUDIO_LAYOUT.bottomSplitPct) || 50),
    ),
    expandedUpperSplitPct: Math.max(
      25,
      Math.min(
        75,
        Number(raw.expandedUpperSplitPct ?? DEFAULT_STUDIO_LAYOUT.expandedUpperSplitPct) || 50,
      ),
    ),
    showInspector: raw.showInspector ?? DEFAULT_STUDIO_LAYOUT.showInspector,
    showBottomDock: raw.showBottomDock ?? DEFAULT_STUDIO_LAYOUT.showBottomDock,
    timelineExpanded: raw.timelineExpanded ?? DEFAULT_STUDIO_LAYOUT.timelineExpanded,
  };
}

export function loadStudioLayoutFromStorage(): StudioLayoutState {
  try {
    if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
      return { ...DEFAULT_STUDIO_LAYOUT };
    }
    const raw = window.localStorage.getItem(STUDIO_LAYOUT_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STUDIO_LAYOUT };
    const parsed = JSON.parse(raw) as Partial<StudioLayoutState>;
    // Always start timelines docked; do not restore expanded/fullscreen mode across sessions
    return clampStudioLayout({ ...parsed, timelineExpanded: false });
  } catch {
    return { ...DEFAULT_STUDIO_LAYOUT };
  }
}

export function saveStudioLayoutToStorage(layout: StudioLayoutState): void {
  try {
    if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
      return;
    }
    window.localStorage.setItem(
      STUDIO_LAYOUT_STORAGE_KEY,
      JSON.stringify({ ...layout, timelineExpanded: false }),
    );
  } catch {
    // Ignore storage quota / disabled storage errors
  }
}

export function pathDisplayName(pathOrName: string): string {
  const parts = pathOrName.split(/[/\\]/);
  return parts[parts.length - 1] || pathOrName;
}

export function loadRecentProjectsFromStorage(): RecentProjectEntry[] {
  try {
    if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
      return [];
    }
    const raw = window.localStorage.getItem(RECENT_PROJECTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (e): e is RecentProjectEntry =>
          Boolean(e && typeof e.path === "string" && typeof e.name === "string"),
      )
      .slice(0, 10);
  } catch {
    return [];
  }
}

export function saveRecentProjectsToStorage(entries: RecentProjectEntry[]): void {
  try {
    if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
      return;
    }
    window.localStorage.setItem(
      RECENT_PROJECTS_STORAGE_KEY,
      JSON.stringify(entries.slice(0, 10)),
    );
  } catch {
    // Ignore storage errors
  }
}


export function parkKey(universe: number, channel: number): string {
  return `${universe}:${channel}`;
}

export function isTauriEnvironment(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export const DEFAULT_UNIVERSES: UniverseConfig[] = [
  {
    id: 1,
    review_output: false,
    protocol: {
      protocol: "art_net",
      mode: { mode: "broadcast" },
      net: 0,
      subnet: 0,
      uni: 0,
    },
  },
  {
    id: 2,
    review_output: false,
    protocol: {
      protocol: "art_net",
      mode: { mode: "broadcast" },
      net: 0,
      subnet: 0,
      uni: 1,
    },
  },
];

export function createInitialShowState(): ShowStateDto {
  return {
    version: "1.0",
    name: "Untitled Show",
    bpm: 120.0,
    read_only_newer_version: false,
    network_outputs: {
      frame_rate_hz: 44,
      adapter: "auto",
      subnet: null,
      offline_fallback: true,
      artsync: true,
      universes: DEFAULT_UNIVERSES,
    },
    color_palettes: structuredClone(DEFAULT_COLOR_PALETTES),
    dimmer_palettes: [
      {
        id: "dim_full",
        name: "Full Intensity",
        value_start: 1.0,
        value_end: 1.0,
      },
    ],
    patch: [],
    groups: [],
    fx_library: [
      {
        id: "blk_cyber_wave",
        name: "Cyberpunk Wave",
        target_group: "all",
        duration_beats: 4,
        duration_sec: null,
        loop_block: true,
        elements: [
          {
            kind: "static_trait",
            trait: "dimmer",
            op: "htp",
            palette_ref: "dim_full",
            value_start: null,
            value_end: null,
            order: null,
          },
          {
            kind: "static_trait",
            trait: "color",
            op: "ltp",
            palette_ref: "pal_cyber",
            value_start: null,
            value_end: null,
            order: "mirror",
          },
        ],
      },
    ],
    scenes: [
      {
        id: "sc_new_1",
        name: "New Scene",
        bank: "Bank 1",
        target_group: null,
        priority: 5,
        fade_in_sec: 0,
        fade_out_sec: 0,
        duration_value: 4,
        duration_unit: "beats",
        block_refs: [],
      },
      {
        id: "sc_tl_cyber_intro",
        name: "Cyber Intro",
        bank: "Bank 1",
        target_group: null,
        priority: 5,
        fade_in_sec: 0,
        fade_out_sec: 0,
        duration_value: 16,
        duration_unit: "seconds",
        block_refs: [],
        timeline_ref: "tl_cyber_intro",
      },
    ],
    timelines: [
      {
        id: "tl_cyber_intro",
        name: "Cyber Intro",
        duration_sec: 16.0,
        grid_offset_sec: 0.0,
        tempo_map: [{ at_sec: 0.0, bpm: 120.0 }],
        audio_track: null,
        loop_timeline: false,
        tracks: [
          {
            id: "trk_1",
            name: "Tube Wave",
            track_type: "effect",
            target_group: "all",
            clips: [
              {
                ref_block: "blk_cyber_wave",
                start_sec: 0.0,
                duration_sec: 8.0,
                fade_in_sec: 0.0,
                fade_out_sec: 0.0,
                inline_fx: [],
              },
            ],
          },
        ],
      },
    ],
  };
}

export function createInitialDmxMap(
  universes: UniverseConfig[],
): Record<number, Uint8Array> {
  const map: Record<number, Uint8Array> = {};
  for (const u of universes) {
    map[u.id] = new Uint8Array(DMX_UNIVERSE_CHANNELS);
  }
  return map;
}

export function compileCellsLocally(
  patch: FixtureInstance[],
  cache: Record<string, FixtureDetail>,
): CompiledCell[] {
  const cells: CompiledCell[] = [];
  patch.forEach((inst, fxIdx) => {
    const detail = cache[inst.profile];
    const mode = detail?.expanded_modes.find((m) => m.name === inst.mode);
    const modeCells = mode?.cells ?? [
      { cell_index: 0, pixel_key: "1", grid_xyz: [0, 0, 0], local_uv: [0, 0] },
    ];
    for (const c of modeCells) {
      cells.push({
        fixture_index: fxIdx,
        fixture_id: inst.id,
        cell_index: c.cell_index,
        pixel_key: c.pixel_key,
        canvas_xy: transformCellUv(inst.grid_pos, c.local_uv),
      });
    }
  });
  return cells;
}

export function compareFixtureSummaries(a: FixtureSummary, b: FixtureSummary): number {
  const rank = (id: string): number => {
    if (id === "standard/rlcv3.json") return 0;
    if (id.startsWith("standard/")) return 1;
    return 2;
  };
  const diff = rank(a.id) - rank(b.id);
  return diff !== 0 ? diff : a.id.localeCompare(b.id);
}

export function createInitialState() {
  const shipped = getDefaultShippedFixtures();
  const detailsCache: Record<string, FixtureDetail> = {};
  for (const item of shipped) {
    detailsCache[item.summary.id] = item;
  }
  const initialShow = createInitialShowState();

  return {
    activeTab: "patch" as WorkspaceTab,
    selectedUniverseId: 1,
    universes: DEFAULT_UNIVERSES,
    dmxByUniverse: createInitialDmxMap(DEFAULT_UNIVERSES),
    parkedChannels: {} as Record<string, number>,
    blackout: false,
    grandMaster: 1.0,
    displayFormat: "DEC" as DisplayFormat,
    adapterSelection: { mode: "auto" } as AdapterSelection,
    interfaces: [] as NetworkInterfaceInfo[],
    isOffline: true,
    lastNetworkError: null as string | null,
    usbDmxDevices: [] as UsbDmxDeviceInfo[],
    usbDmxBindings: [] as UsbDmxBindingStatus[],
    lastUsbDmxError: null as string | null,
    preferredUsbDmxSerial: null as string | null,
    preferredUsbDmxPort: null as string | null,
    discoveryAvailable: false,
    activeInterface: null as NetworkInterfaceInfo | null,
    discoveredNodes: [] as TrackedArtNetNode[],
    telemetry: {
      revision: 0n,
      tSec: 0,
      meanUs: 22727.0,
      maxJitterUs: 0.0,
      p99JitterUs: 0.0,
      droppedFrames: 0,
    },
    jitterSamplesUs: [] as number[],
    histogramOpen: true,
    selectedChannel: null as number | null,
    connectedMode: isTauriEnvironment()
      ? ("tauri" as const)
      : ("simulation" as const),
    fixtureSummaries: shipped.map((d) => d.summary),
    fixtureDetailsCache: detailsCache,
    selectedFixtureId: shipped[0]?.summary.id ?? null,
    favoriteFixtureIds: loadFavoriteFixtureIds(),
    patchHandoffPreset: null as PatchHandoffPreset | null,

    showState: initialShow,
    liveLayers: [] as SmartControlLayer[],
    activeScenes: [] as ActiveSceneInstance[],
    liveBpm: 120,
    tapSyncMode: "tempo_tap" as TapSyncMode,
    beatPhase: 0,
    beatIndex: 0,
    beatAnchorValue: 0,
    beatAnchorPerfMs: typeof performance !== "undefined" ? performance.now() : 0,
    speedMultiplier: 1,
    speedFrozen: false,
    flashStrobeActive: false,
    liveFadeOverrideSec: null as number | null,
    quickColorOverrideHex: null as string | null,
    fohShowLock: false,
    groupDimmerOverrides: {} as Record<string, number>,
    liveFaderValues: {} as Record<string, number>,
    liveMainColor: DEFAULT_LIVE_MAIN_COLOR,
    liveAccentColor: DEFAULT_LIVE_ACCENT_COLOR,
    colorMixOverrides: [] as ColorMixOverride[],
    cueList: {
      loaded_scene_id: null,
      current_step_index: null,
      active_steps: [],
      next_trigger_order: 0n,
    } as CueListRuntime,
    openPopoutPanels: [] as string[],
    midiStatus: { ...DEFAULT_MIDI_STATUS } as MidiDeviceStatus,
    midiLearnTarget: null as MidiTarget | null,
    liveAudioConfig: { ...DEFAULT_LIVE_AUDIO_CONFIG } as LiveAudioConfig,
    liveAudioMetrics: { ...DEFAULT_LIVE_AUDIO_METRICS } as LiveAudioMetrics,
    liveAudioLastError: null as string | null,
    audioInputDevices: [] as AudioInputDeviceInfo[],
    externalSync: { ...DEFAULT_EXTERNAL_SYNC_STATUS } as ExternalSyncStatus,
    autopilotStatus: { ...DEFAULT_AUTOPILOT_STATUS } as EnergyAutoPilotStatus,
    liveIoSubTab: "midi" as "midi" | "audio" | "autopilot" | "sync" | "hazer" | "moving_heads",
    hazerRuntime: {} as Record<string, HazerLaneRuntimeDto>,
    discoveredRdmDevices: [] as RdmDeviceInfo[],
    livePositionOverrides: {} as Record<string, LivePositionOverride>,
    liveBeamOverrides: {} as Record<string, LiveBeamOverride>,
    calibrationPreview: null as CalibrationPreviewRuntime | null,
    aimHighlight: null as AimHighlightRuntime | null,
    waveformRenderMode: "three_band" as WaveformRenderMode,
    shortcutsModalOpen: false,
    gettingStartedOpen: false,
    gettingStartedDismissed: loadGettingStartedDismissed(),
    localApiStatus: { ...DEFAULT_LOCAL_API_STATUS } as LocalApiStatusDto,
    externalControlStatus: {
      ...DEFAULT_EXTERNAL_CONTROL_STATUS,
    } as ExternalControlStatusDto,
    externalControlConfigs: {
      ...DEFAULT_EXTERNAL_CONTROL_CONFIGS,
    } as ExternalControlConfigsDto,
    mcpClientConfigs: buildFallbackMcpClientConfigs(
      DEFAULT_LOCAL_API_STATUS.port,
      false,
    ) as McpClientConfigsBundleDto | null,
    settingsModalOpen: false,
    settingsModalTab: "appearance" as SettingsTabId,
    uiScalePct: loadUiScaleFromStorage(),
    showHelpTooltips: loadShowHelpTooltipsFromStorage(),
    studioBlindMode: false,
    autoCheckReleasesOnStartup: loadReleaseCheckEnabledFromStorage(),
    releaseCheckStatus: createInitialReleaseCheckState(pkg.version) as ReleaseCheckState,
    lastBundleActivity: null as LastBundleActivity | null,
    fixtureLibraryRevision: 1,
    activeTimelineId: null as string | null,
    timelinePlaying: false,
    timelinePlayheadSec: 0,
    timelinePlayheadAnchorMs: typeof performance !== "undefined" ? performance.now() : 0,
    latencyOffsetMs: 0,
    _simTimelineAnchorTSec: 0,
    audioAnalysisByTimeline: {} as Record<string, AudioAnalysisResult>,
    audioAnalysisByClipKey: {} as Record<string, AudioAnalysisResult>,
    trackEnergyByTimeline: {} as Record<string, TrackEnergyAnalysis>,
    autoTimelineBusy: false,
    autoTimelineReport: null as AutoTimelineReport | null,
    timelineShowEnergyOverlay: true,
    selectedTimelineClip: null as { trackId: string; clipIndex: number } | null,
    selectedTimelineTransition: null as {
      trackId: string;
      clipIndex: number;
    } | null,
    timelineTimeUnit: "beats" as "beats" | "seconds",
    timelineSensitivity: 0.65,
    timelineShowTransients: false,
    timelineAutomationDrawerOpen: false,
    timelineAutoPanelOpen: false,
    timelineAutomationTarget: "speed" as AutomationTarget,
    timelineProjectTransients: false,
    timelineShowBeats: true,
    timelineShowKicks: true,
    timelineShowSnares: true,
    compiledCells: [] as CompiledCell[],
    cellPreviewRgbd: new Uint8Array(0),
    canUndo: false,
    canRedo: false,
    rolloverEnabled: false,
    patchToast: null as string | null,
    crossProtocolWarning: false,
    selectedFixtureInstanceId: null as string | null,
    selectedFixtureIds: [] as string[],
    sceneBanks: ["Bank 1"],
    stackableBanks: {} as Record<string, boolean>,
    bankColors: {} as Record<string, string>,
    bankEnergyTiers: {} as Record<string, EnergyTier>,
    autopilotColorBanks: [] as string[],
    focusedPatchUniverse: 1,
    outputEnabled: false,
    identifiedFixtureId: null as string | null,
    autosaveEnabled: loadAutosaveEnabledFromStorage(),
    hasAutosaveRecovery: false,
    projectLoadNonce: 1,
    showRevision: 0,
    savedRevision: 0,
    isDirty: false,
    _savedShowJson: JSON.stringify(initialShow) as string | null,
    closePromptOpen: false,
    pendingUnsavedAction: null as PendingUnsavedAction | null,
    currentProjectPath: null as string | null,
    recentProjects: loadRecentProjectsFromStorage(),
    studioLayout: loadStudioLayoutFromStorage(),
    gizmoAutoFit: true,
    shaderGizmoActive: false,
    lastAutoGizmoBlockId: null as string | null,
    missingAudioFiles: [] as MissingAudioFileEntry[],
    missingAudioModalOpen: false,
    missingFixtures: [] as MissingFixtureItem[],
    missingFixtureModalOpen: false,

    studioOutputMode: "live" as StudioOutputMode,
    studioSubMode: "builder" as StudioSubMode,
    selectedSceneId: "sc_new_1" as string | null,
    multiSelectedSceneIds: [] as string[],
    bankDefaultFades: {
      "Bank 1": { fadeInSec: 0, fadeOutSec: 0 },
    } as Record<string, BankDefaultFade>,
    flashSceneIds: {} as Record<string, boolean>,
    groupMixerStrips: {} as Record<string, GroupMixerStripState>,
    mappingOverlayMode: "off" as MappingOverlayMode,
    selectedMappingTarget: null as string | null,
    keyBindings: { sc_new_1: "1" } as Record<string, string>,
    midiBindings: { sc_new_1: "Note 36" } as Record<string, string>,
    selectedCellIndices: [] as number[],
    activeGroupFilterId: "all",
    canvasOrderRule: "linear" as OrderRuleStr,
    activeShaderGizmoBlockId: null as string | null,
  draggingSceneId: null as string | null,

    _simUndo: [] as SimUndoEntry[],
    _simRedo: [] as SimUndoEntry[],
    _simNextSeq: 1,
    _simSceneSeq: 1,
    _simBeatClock: { bpm: 120, t_anchor_sec: 0, beat_anchor: 0 } as BeatClockAnchor,
    _simTapHistory: [] as number[],
  };
}


export const AUDIO_SEARCH_DIRS_STORAGE_KEY = "taktlight_audio_search_dirs";
export const MAX_AUDIO_SEARCH_DIRS = 12;

export function extractParentDir(filePath: string | null | undefined): string | null {
  if (!filePath) return null;
  const trimmed = filePath.trim();
  if (!trimmed) return null;
  const lastBackslash = trimmed.lastIndexOf("\\");
  const lastSlash = trimmed.lastIndexOf("/");
  const sepIdx = Math.max(lastBackslash, lastSlash);
  if (sepIdx <= 0) return null;
  if (sepIdx === 2 && trimmed[1] === ":") {
    return trimmed.slice(0, 3);
  }
  return trimmed.slice(0, sepIdx);
}

export function loadAudioSearchDirsFromStorage(): string[] {
  try {
    if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
      return [];
    }
    const raw = window.localStorage.getItem(AUDIO_SEARCH_DIRS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((d): d is string => typeof d === "string" && d.trim().length > 0)
      .slice(0, MAX_AUDIO_SEARCH_DIRS);
  } catch {
    return [];
  }
}

export function rememberAudioSearchDir(dirPath: string | null | undefined): void {
  const clean = dirPath?.trim();
  if (!clean) return;
  try {
    if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
      return;
    }
    const lower = clean.toLowerCase();
    const existing = loadAudioSearchDirsFromStorage().filter(
      (d) => d.toLowerCase() !== lower,
    );
    const next = [clean, ...existing].slice(0, MAX_AUDIO_SEARCH_DIRS);
    window.localStorage.setItem(AUDIO_SEARCH_DIRS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
}

export async function readAudioBytesFromTauriPath(filePath: string): Promise<{
  bytes: Uint8Array | number[];
  resolvedPath: string;
  fileName: string;
}> {
  let bytes: Uint8Array | number[] | null = null;
  let resolvedPath = filePath;
  let fileName = extractAudioFileName(filePath);
  try {
    const raw = await invoke<ArrayBuffer | Uint8Array | number[]>(
      "read_audio_file_raw_command",
      { path: filePath },
    );
    if (raw instanceof ArrayBuffer && raw.byteLength > 0) {
      bytes = new Uint8Array(raw);
    } else if (raw instanceof Uint8Array && raw.byteLength > 0) {
      bytes = raw;
    }
  } catch {
    // Fall through to legacy DTO command
  }
  if (!bytes) {
    const dto = await invoke<AudioFileBytesDto>("read_audio_file_bytes_command", {
      path: filePath,
    });
    bytes = dto.bytes;
    resolvedPath = dto.resolved_path;
    fileName = dto.file_name;
  }
  return { bytes, resolvedPath, fileName };
}

export async function invokeSafe<T>(
  cmd: string,
  args: Record<string, unknown> | undefined,
  context: string,
  notify?: (message: string) => void,
): Promise<T | null> {
  try {
    return args === undefined
      ? await invoke<T>(cmd)
      : await invoke<T>(cmd, args);
  } catch (err) {
    reportError(context, err, { notify });
    return null;
  }
}
