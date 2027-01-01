import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import pkg from "../../package.json";
import { formatErrorMessage, reportError } from "../lib/errorReporting";
import { openDocsUrl } from "../lib/helpLinks";
import {
  createInitialReleaseCheckState,
  fetchLatestGitHubRelease,
  GITHUB_RELEASES_PAGE_URL,
  type ReleaseCheckState,
  sanitizeReleaseHtmlUrl,
} from "../lib/releaseCheckLogic";
import {
  type DecodedAudioAsset,
  decodeAudioBytes,
  decodeAudioFile,
  extractAudioFileName,
  getDecodedAudioAsset,
  timelineAudioPlayer,
} from "../lib/audioEngine";
import {
  decodeBinaryFrame,
  DMX_UNIVERSE_CHANNELS,
  encodeBinaryFrame,
  normalizeFramePayload,
} from "../lib/frameDecoder";
import {
  type CatalogSearchQuery,
  type CatalogSearchResult,
  type CompiledCreatorFixture,
  type CreatorTemplateInfo,
  deriveFixtureSlug,
  type FixtureCreatorSpec,
  type ImportedFixtureDto,
  loadFavoriteFixtureIds,
  type PatchHandoffPreset,
  saveFavoriteFixtureIds,
  webSimCompileCreatorSpec,
  webSimGetCatalogFixtureDetail,
  webSimGetCreatorTemplateSpec,
  webSimListCreatorTemplates,
  webSimParseOflToCreatorSpec,
  webSimSearchFixtureDatabase,
} from "../lib/fixtureCatalogLogic";
import {
  FixtureDetail,
  FixtureSummary,
  FixtureValidationResult,
  getDefaultShippedFixtures,
  sanitizeSlug,
  SchemaValidationIssue,
  validateAndExpandOflLocally,
} from "../lib/oflBuilder";
import {
  buildFallbackMcpClientConfigs,
  buildLocalApiStatus,
  type BundleExportResponseDto,
  type BundleImportResponseDto,
  DEFAULT_LOCAL_API_STATUS,
  type LastBundleActivity,
  type LocalApiConfigDto,
  type LocalApiStatusDto,
  type McpClientConfigsBundleDto,
  validateApiPort,
} from "../lib/automationEcosystemLogic";
import {
  buildFallbackTrackEnergyAnalysis,
  detectAutoZonesFallback,
  generateAutoTimelineFallback,
  syncAutoMarkersWithZones,
} from "../lib/autoTimelineLogic";
import {
  type ActiveSceneInstance,
  analyzeSyntheticTimelineAudio,
  type AudioAnalysisResult,
  type AudioTrackDef,
  type AutomationCurveDef,
  type AutomationKeyframeDef,
  type AutomationTarget,
  type AutoScope,
  type AutoTimelineReport,
  type AutoTimelineSettingsDef,
  type AutoTrackMode,
  type AutoZoneDef,
  type BeatClockAnchor,
  type ClipDef,
  ColorPaletteDef,
  computeBeatAt,
  computeSceneAlphaAt,
  DEFAULT_AUTO_TIMELINE_SETTINGS,
  DEFAULT_COLOR_PALETTES,
  DimmerPaletteDef,
  dmxToPerceptualU8,
  type DurationUnit,
  evaluateSimulationLayersToDmx,
  type FxBlockDef,
  type FxElementDef,
  type FxKindTag,
  type KeyframeInterpolation,
  type MergeOp,
  type SceneDef,
  type SectionKind,
  type SectionVocabulary,
  type Shader2DKind,
  SmartControlLayer,
  type TempoPointDef,
  type TimelineDef,
  type TimelineMarkerDef,
  type TrackDef,
  type TrackEnergyAnalysis,
  type TrackType,
  type Waveform1D,
} from "../lib/mixerLogic";
import {
  type BeamPaletteDef,
  createSimulatedRdmDevices,
  isDefaultStageBounds,
  type LiveBeamOverride,
  type LivePositionOverride,
  type MotionShape2D,
  type PositionPaletteDef,
  type RdmDeviceInfo,
  sanitizeStageBounds,
  type StageBounds,
  validateRdmUid,
} from "../lib/movingHeadLogic";
import {
  type AudioInputDeviceInfo,
  type AutoPilotNextKind,
  type BankAutoPilotRole,
  buildMidiControllerPreset,
  computeSimBeatAt,
  computeSimBeatPhase,
  createDefaultEnergyProfile,
  DEFAULT_AUTOPILOT_BANK,
  DEFAULT_AUTOPILOT_STATUS,
  DEFAULT_EXTERNAL_SYNC_STATUS,
  DEFAULT_LIVE_AUDIO_CONFIG,
  DEFAULT_LIVE_AUDIO_METRICS,
  DEFAULT_MIDI_STATUS,
  type EnergyAutoPilotConfig,
  type EnergyAutoPilotStatus,
  type EnergyProfileDef,
  type EnergyTier,
  type ExternalSyncSource,
  type ExternalSyncStatus,
  type HazerLaneDef,
  type HazerLaneRuntimeDto,
  type LiveAudioConfig,
  type LiveAudioMetrics,
  MAX_MIDI_BANKS,
  type MidiBindingDef,
  type MidiControllerPresetId,
  type MidiDeviceStatus,
  type MidiEvent,
  type MidiTarget,
  resolveColorSceneIds,
  resolveTierSceneIds,
  syncSimBeatPhase,
  type TapSyncMode,
} from "../lib/liveControlLogic";
import {
  computeTimelineContentDurationSec,
  nextWaveformRenderMode,
  type WaveformRenderMode,
} from "../lib/timelineLogic";
import {
  compactCellTargets,
  CompiledCell,
  defaultCalibration,
  expandTargetRange,
  FixtureCalibration,
  FixtureGroupDef,
  FixtureInstance,
  type FixtureRole,
  getFixtureFootprint,
  GridPos,
  type ModeSwitchStrategy,
  OrderRuleStr,
  parseFixtureRole,
  planModeSwitchLocally,
  previewPlacement,
  resolveUniverseDisplayConfig,
  ShowStateDto,
  suggestFixtureRole,
  transformCellUv,
} from "../lib/patchLogic";

export type DisplayFormat = "DEC" | "HEX" | "PCT";
export type StudioOutputMode = "edit_preview" | "blind" | "live";
export type StudioSubMode = "builder" | "live_busking" | "timeline";
export type MappingOverlayMode = "off" | "key" | "midi";

export interface BankDefaultFade {
  fadeInSec: number;
  fadeOutSec: number;
}

export interface GroupMixerStripState {
  dimmer: number;
  hueShiftDeg: number;
  saturation: number;
  strobeEnabled: boolean;
  strobeHz: number;
  mode: "normal" | "full" | "exclusive_full" | "blackout";
  flashActive: boolean;
  exclusiveFlashActive: boolean;
}

export type CellSelectionPattern =
  | "all"
  | "none"
  | "1/2"
  | "1/3"
  | "1/4"
  | "invert"
  | "shift_left"
  | "shift_right";

export interface RecentProjectEntry {
  path: string;
  name: string;
  openedAt: number;
}

export type PendingUnsavedAction =
  | { type: "close_window" }
  | { type: "new_project" }
  | { type: "close_project" }
  | { type: "open_project" }
  | { type: "import_bundle" }
  | { type: "open_recent"; path: string };

export interface StudioLayoutState {
  bottomDockPct: number;
  inspectorWidthPx: number;
  bottomSplitPct: number;
  expandedUpperSplitPct: number;
  showInspector: boolean;
  showBottomDock: boolean;
  timelineExpanded: boolean;
}

export const DEFAULT_STUDIO_LAYOUT: StudioLayoutState = {
  bottomDockPct: 43,
  inspectorWidthPx: 290,
  bottomSplitPct: 50,
  expandedUpperSplitPct: 50,
  showInspector: true,
  showBottomDock: true,
  timelineExpanded: false,
};

const STUDIO_LAYOUT_STORAGE_KEY = "taktlight.studioLayout";
const RECENT_PROJECTS_STORAGE_KEY = "taktlight.recentProjects";
const AUTOSAVE_ENABLED_STORAGE_KEY = "taktlight.autosaveEnabled";
const UI_SCALE_STORAGE_KEY = "taktlight.uiScalePct";
const SHOW_HELP_TOOLTIPS_STORAGE_KEY = "taktlight.showHelpTooltips";

export type SettingsTabId =
  | "appearance"
  | "workspace"
  | "project"
  | "io"
  | "autopilot"
  | "automation"
  | "updates";

export function clampUiScalePct(pct: number): number {
  if (!Number.isFinite(pct)) return 100;
  return Math.max(90, Math.min(130, Math.round(pct / 5) * 5));
}

function loadUiScaleFromStorage(): number {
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

function saveUiScaleToStorage(pct: number): void {
  try {
    if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
      return;
    }
    window.localStorage.setItem(UI_SCALE_STORAGE_KEY, String(pct));
  } catch {
    // Ignore storage errors
  }
}

function loadShowHelpTooltipsFromStorage(): boolean {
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

function saveShowHelpTooltipsToStorage(enabled: boolean): void {
  try {
    if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
      return;
    }
    window.localStorage.setItem(SHOW_HELP_TOOLTIPS_STORAGE_KEY, String(enabled));
  } catch {
    // Ignore storage errors
  }
}

function loadAutosaveEnabledFromStorage(): boolean {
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

function saveAutosaveEnabledToStorage(enabled: boolean): void {
  try {
    if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
      return;
    }
    window.localStorage.setItem(AUTOSAVE_ENABLED_STORAGE_KEY, String(enabled));
  } catch {
    // Ignore storage errors
  }
}

const RELEASE_CHECK_ENABLED_STORAGE_KEY = "taktlight.autoCheckReleases.v1";

function loadReleaseCheckEnabledFromStorage(): boolean {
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

function saveReleaseCheckEnabledToStorage(enabled: boolean): void {
  try {
    if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
      return;
    }
    window.localStorage.setItem(RELEASE_CHECK_ENABLED_STORAGE_KEY, String(enabled));
  } catch {
    // Ignore storage errors
  }
}

function clampStudioLayout(raw: Partial<StudioLayoutState>): StudioLayoutState {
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

function loadStudioLayoutFromStorage(): StudioLayoutState {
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

function saveStudioLayoutToStorage(layout: StudioLayoutState): void {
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

function loadRecentProjectsFromStorage(): RecentProjectEntry[] {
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

function saveRecentProjectsToStorage(entries: RecentProjectEntry[]): void {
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

export type WorkspaceTab =
  | "monitor"
  | "patch"
  | "studio"
  | "live"
  | "grid"
  | "palettes"
  | "scenes"
  | "timeline"
  | "fixtures";

export type ArtNetOutputMode =
  | { mode: "broadcast" }
  | { mode: "unicast"; target_ip: string };

export type SacnOutputMode =
  | { mode: "multicast" }
  | { mode: "unicast"; target_ip: string };

export type UsbDmxProfile = "enttec_pro" | "open_dmx";

export interface UsbDmxDeviceInfo {
  port_name: string;
  vid: number | null;
  pid: number | null;
  serial_number: string | null;
  manufacturer: string | null;
  product: string | null;
  is_known_dmx_usb: boolean;
  suggested_profile: UsbDmxProfile;
}

export type UsbDmxConnectionState =
  | "connected"
  | "reconnecting"
  | "disconnected"
  | "paused"
  | "error";

export interface UsbDmxBindingStatus {
  universe_id: number;
  profile: UsbDmxProfile;
  port_index: number;
  configured_serial?: string | null;
  configured_port?: string | null;
  resolved_port?: string | null;
  resolved_serial?: string | null;
  state: UsbDmxConnectionState;
  last_error?: string | null;
}

export type ProtocolKind =
  | {
      protocol: "art_net";
      mode: ArtNetOutputMode;
      net: number;
      subnet: number;
      uni: number;
    }
  | {
      protocol: "sacn";
      mode: SacnOutputMode;
      sacn_universe: number;
      priority: number;
    }
  | {
      protocol: "usb_dmx";
      profile: UsbDmxProfile;
      device_serial?: string | null;
      port_name?: string | null;
      port_index?: number;
    };

export interface UniverseConfig {
  id: number;
  protocol: ProtocolKind;
  review_output?: boolean;
}

export interface NetworkInterfaceInfo {
  name: string;
  ipv4: string;
  netmask: string;
  broadcast: string;
  subnet_cidr: string;
}

export type AdapterSelection =
  | { mode: "auto" }
  | { mode: "offline" }
  | { mode: "named"; name: string; subnet_cidr: string };

export interface ArtPollReplyNode {
  ip: string;
  port: number;
  net_switch: number;
  sub_switch: number;
  short_name: string;
  long_name: string;
  num_ports: number;
  sw_out: number[];
  mac: number[];
}

export interface TrackedArtNetNode {
  node: ArtPollReplyNode;
  last_seen_sec: number;
  online: boolean;
}

export interface ParkedChannelDto {
  universe: number;
  channel: number;
  value: number;
}

export interface JitterStatsDto {
  mean_us: number;
  max_jitter_us: number;
  p99_jitter_us: number;
  dropped_frames: number;
  sample_count: number;
}

export interface EngineSnapshotDto {
  grand_master: number;
  blackout: boolean;
  parked_channels: ParkedChannelDto[];
  live_layers: SmartControlLayer[];
  active_scenes: ActiveSceneInstance[];
  live_bpm: number;
  tap_sync_mode?: TapSyncMode;
  beat_phase?: number;
  beat_index?: number;
  speed_multiplier?: number;
  speed_frozen?: boolean;
  flash_strobe_active?: boolean;
  live_fade_override_sec?: number | null;
  quick_color_override_hex?: string | null;
  group_dimmer_overrides?: Record<string, number>;
  active_timeline_id: string | null;
  timeline_playing: boolean;
  timeline_playhead_sec: number;
  latency_offset_ms: number;
  universes: UniverseConfig[];
  interfaces: NetworkInterfaceInfo[];
  adapter_selection: AdapterSelection;
  is_offline: boolean;
  output_enabled?: boolean;
  discovery_available: boolean;
  active_interface: NetworkInterfaceInfo | null;
  discovered_nodes: TrackedArtNetNode[];
  discovered_rdm_devices?: RdmDeviceInfo[];
  jitter_stats: JitterStatsDto;
  jitter_samples_us: number[];
  identified_fixture_id?: string | null;
  last_network_error?: string | null;
  usb_dmx_devices?: UsbDmxDeviceInfo[];
  usb_dmx_bindings?: UsbDmxBindingStatus[];
  last_usb_dmx_error?: string | null;
  preferred_usb_dmx_serial?: string | null;
  preferred_usb_dmx_port?: string | null;
  midi_status?: MidiDeviceStatus;
  live_audio_config?: LiveAudioConfig;
  live_audio_metrics?: LiveAudioMetrics;
  live_audio_last_error?: string | null;
  external_sync?: ExternalSyncStatus;
  autopilot_status?: EnergyAutoPilotStatus;
  show_revision?: number;
  fixture_library_revision?: number;
  local_api?: LocalApiStatusDto;
  hazer_runtime?: Record<string, HazerLaneRuntimeDto>;
  live_position_overrides?: Record<string, LivePositionOverride>;
  live_beam_overrides?: Record<string, LiveBeamOverride>;
}

export interface MissingFixtureItem {
  profile: string;
  mode: string;
  fixture_ids: string[];
  fixture_names: string[];
  reason: "missing_profile" | "missing_mode" | string;
}

export interface ShowSnapshotDto {
  revision: number;
  show: ShowStateDto;
  compiled_cells: CompiledCell[];
  can_undo: boolean;
  can_redo: boolean;
  is_dirty?: boolean;
  rollover_enabled: boolean;
  toast: string | null;
  cross_protocol_warning: boolean;
  has_autosave_recovery?: boolean;
  missing_fixtures?: MissingFixtureItem[];
}

export interface TelemetrySummary {
  revision: bigint;
  tSec: number;
  meanUs: number;
  maxJitterUs: number;
  p99JitterUs: number;
  droppedFrames: number;
}

interface SimUndoEntry {
  show: ShowStateDto;
  coalesceKey: string | null;
}

export function parkKey(universe: number, channel: number): string {
  return `${universe}:${channel}`;
}

export function isTauriEnvironment(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

const DEFAULT_UNIVERSES: UniverseConfig[] = [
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

function createInitialShowState(): ShowStateDto {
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
        priority: 10,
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
        priority: 10,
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

function createInitialDmxMap(
  universes: UniverseConfig[],
): Record<number, Uint8Array> {
  const map: Record<number, Uint8Array> = {};
  for (const u of universes) {
    map[u.id] = new Uint8Array(DMX_UNIVERSE_CHANNELS);
  }
  return map;
}

function compileCellsLocally(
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

function compareFixtureSummaries(a: FixtureSummary, b: FixtureSummary): number {
  const rank = (id: string): number => {
    if (id === "standard/rlcv3.json") return 0;
    if (id.startsWith("standard/")) return 1;
    return 2;
  };
  const diff = rank(a.id) - rank(b.id);
  return diff !== 0 ? diff : a.id.localeCompare(b.id);
}

function createInitialState() {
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
    waveformRenderMode: "three_band" as WaveformRenderMode,
    shortcutsModalOpen: false,
    localApiStatus: { ...DEFAULT_LOCAL_API_STATUS } as LocalApiStatusDto,
    mcpClientConfigs: buildFallbackMcpClientConfigs(
      DEFAULT_LOCAL_API_STATUS.port,
      false,
    ) as McpClientConfigsBundleDto | null,
    automationModalOpen: false,
    releaseCheckModalOpen: false,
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

function hsvToHex(hueDeg: number, sat: number, val = 1): string {
  const h = (((hueDeg % 360) + 360) % 360) / 60;
  const s = Math.max(0, Math.min(1, sat));
  const v = Math.max(0, Math.min(1, val));
  const c = v * s;
  const x = c * (1 - Math.abs((h % 2) - 1));
  const m = v - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 1) [r, g, b] = [c, x, 0];
  else if (h < 2) [r, g, b] = [x, c, 0];
  else if (h < 3) [r, g, b] = [0, c, x];
  else if (h < 4) [r, g, b] = [0, x, c];
  else if (h < 5) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toByte = (n: number) =>
    Math.round(Math.max(0, Math.min(1, n + m)) * 255)
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

function buildGroupMixerOverlayLayers(
  strips: Record<string, GroupMixerStripState>,
  hasLiveOrSceneBase: boolean,
): SmartControlLayer[] {
  const entries = Object.entries(strips);
  if (entries.length === 0) return [];
  const layers: SmartControlLayer[] = [];
  let seq = 10000;

  const exclusiveTargets = entries
    .filter(([, st]) => st.exclusiveFlashActive || st.mode === "exclusive_full")
    .map(([id]) => id);

  if (exclusiveTargets.length > 0) {
    layers.push({
      id: "_gm_excl_blackout",
      name: "Exclusive Blackout",
      enabled: true,
      priority: 900,
      trigger_order: seq++,
      alpha: 1,
      target: "all",
      order_override: null,
      trait_spec: {
        trait_kind: "dimmer",
        op: "ltp",
        palette_ref: null,
        value_start: 0,
        value_end: 0,
      },
    });
  }

  for (const [targetId, st] of entries) {
    const isBoost =
      st.exclusiveFlashActive ||
      st.flashActive ||
      st.mode === "full" ||
      st.mode === "exclusive_full";
    const isBlackout = st.mode === "blackout" && !st.flashActive && !st.exclusiveFlashActive;

    if (isBlackout) {
      layers.push({
        id: `_gm_bo_${targetId}`,
        name: `Blackout ${targetId}`,
        enabled: true,
        priority: 910,
        trigger_order: seq++,
        alpha: 1,
        target: targetId,
        order_override: null,
        trait_spec: {
          trait_kind: "dimmer",
          op: "ltp",
          palette_ref: null,
          value_start: 0,
          value_end: 0,
        },
      });
    } else if (isBoost) {
      layers.push({
        id: `_gm_boost_${targetId}`,
        name: `Full ${targetId}`,
        enabled: true,
        priority: 915,
        trigger_order: seq++,
        alpha: 1,
        target: targetId,
        order_override: null,
        trait_spec: {
          trait_kind: "dimmer",
          op: "htp",
          palette_ref: null,
          value_start: 1,
          value_end: 1,
        },
      });
      if (!hasLiveOrSceneBase && st.hueShiftDeg === 0 && st.saturation >= 0.99) {
        layers.push({
          id: `_gm_boost_col_${targetId}`,
          name: `Full White ${targetId}`,
          enabled: true,
          priority: 914,
          trigger_order: seq++,
          alpha: 1,
          target: targetId,
          order_override: null,
          trait_spec: {
            trait_kind: "color",
            op: "htp",
            palette_ref: null,
            hex_start: "#FFFFFF",
            hex_end: "#FFFFFF",
          },
        });
      }
    } else if (st.dimmer < 0.999) {
      layers.push({
        id: `_gm_dim_${targetId}`,
        name: `Dimmer ${targetId}`,
        enabled: true,
        priority: 912,
        trigger_order: seq++,
        alpha: 1,
        target: targetId,
        order_override: null,
        trait_spec: {
          trait_kind: "dimmer",
          op: "scale",
          palette_ref: null,
          value_start: st.dimmer,
          value_end: st.dimmer,
        },
      });
    }

    if (st.hueShiftDeg !== 0 || st.saturation < 0.99) {
      const hex = hsvToHex(st.hueShiftDeg, st.saturation, 1);
      layers.push({
        id: `_gm_col_${targetId}`,
        name: `Color ${targetId}`,
        enabled: true,
        priority: 918,
        trigger_order: seq++,
        alpha: 1,
        target: targetId,
        order_override: null,
        trait_spec: {
          trait_kind: "color",
          op: "ltp",
          palette_ref: null,
          hex_start: hex,
          hex_end: hex,
        },
      });
    }

    if (st.strobeEnabled) {
      layers.push({
        id: `_gm_shutter_${targetId}`,
        name: `Strobe ${targetId}`,
        enabled: true,
        priority: 920,
        trigger_order: seq++,
        alpha: 1,
        target: targetId,
        order_override: null,
        trait_spec: {
          trait_kind: "shutter",
          state: { kind: "strobe_hz", hz: st.strobeHz },
        },
      });
    }
  }

  return layers;
}

function computeCellPreviewRgbdFromDmx(
  show: ShowStateDto,
  fixtureDetailsCache: Record<string, FixtureDetail>,
  universes: UniverseConfig[],
  universeBuffers: Uint8Array[],
  cellCountTotal: number,
): Uint8Array {
  const uniLookup = new Map<number, Uint8Array>();
  universes.forEach((u, idx) => uniLookup.set(u.id, universeBuffers[idx]));

  const cellPreviewRgbd = new Uint8Array(cellCountTotal * 4);
  let cellOffset = 0;
  for (const inst of show.patch) {
    const detail = fixtureDetailsCache[inst.profile];
    const mode = detail?.expanded_modes.find((m) => m.name === inst.mode);
    const cellCount = mode?.cells.length ?? 1;
    const channels = mode?.channels ?? [];

    let masterDimmer: number | null = null;
    for (const ch of channels) {
      if (ch.target.scope === "fixture" && ch.role.kind === "intensity") {
        const linear = inst.address + ch.dmx_offset;
        const uId = linear <= 512 ? inst.universe : inst.universe + 1;
        const addr = linear <= 512 ? linear : linear - 512;
        const rawMaster = uniLookup.get(uId)?.[addr - 1] ?? 0;
        masterDimmer = dmxToPerceptualU8(rawMaster, inst.calibration.gamma);
      }
    }

    for (let lc = 0; lc < cellCount; lc++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let w = 0;
      let cellDim: number | null = null;
      for (const ch of channels) {
        if (ch.target.scope !== "cell" || ch.target.cell_index !== lc) continue;
        const linear = inst.address + ch.dmx_offset;
        const uId = linear <= 512 ? inst.universe : inst.universe + 1;
        const addr = linear <= 512 ? linear : linear - 512;
        const val = uniLookup.get(uId)?.[addr - 1] ?? 0;
        if (ch.role.kind === "intensity") {
          cellDim = dmxToPerceptualU8(val, inst.calibration.gamma);
        }
        if (ch.role.kind === "color_intensity") {
          if (ch.role.color === "Red") r = Math.max(r, val);
          if (ch.role.color === "Green") g = Math.max(g, val);
          if (ch.role.color === "Blue") b = Math.max(b, val);
          if (ch.role.color === "White") w = Math.max(w, val);
        }
      }
      const rr = dmxToPerceptualU8(Math.min(255, r + w), inst.calibration.gamma);
      const gg = dmxToPerceptualU8(Math.min(255, g + w), inst.calibration.gamma);
      const bb = dmxToPerceptualU8(Math.min(255, b + w), inst.calibration.gamma);
      const eff =
        cellDim !== null && masterDimmer !== null
          ? Math.floor((cellDim * masterDimmer) / 255)
          : cellDim ?? masterDimmer ?? (rr > 0 || gg > 0 || bb > 0 ? 255 : 0);
      const base = (cellOffset + lc) * 4;
      if (base + 3 < cellPreviewRgbd.length) {
        cellPreviewRgbd[base] = rr;
        cellPreviewRgbd[base + 1] = gg;
        cellPreviewRgbd[base + 2] = bb;
        cellPreviewRgbd[base + 3] = eff;
      }
    }
    cellOffset += cellCount;
  }
  return cellPreviewRgbd;
}

function synthesizeSimulationBuffer(state: {
  universes: UniverseConfig[];
  parkedChannels: Record<string, number>;
  grandMaster: number;
  blackout: boolean;
  liveLayers: SmartControlLayer[];
  activeScenes: ActiveSceneInstance[];
  studioOutputMode: StudioOutputMode;
  selectedSceneId: string | null;
  groupMixerStrips: Record<string, GroupMixerStripState>;
  _simBeatClock: BeatClockAnchor;
  activeTimelineId: string | null;
  timelinePlaying: boolean;
  timelinePlayheadSec: number;
  _simTimelineAnchorTSec: number;
  latencyOffsetMs: number;
  telemetry: TelemetrySummary;
  jitterSamplesUs: number[];
  showState: ShowStateDto;
  compiledCells: CompiledCell[];
  fixtureDetailsCache: Record<string, FixtureDetail>;
  identifiedFixtureId?: string | null;
  livePositionOverrides?: Record<string, LivePositionOverride>;
  liveBeamOverrides?: Record<string, LiveBeamOverride>;
  quickColorOverrideHex?: string | null;
}): ArrayBuffer {
  const hasBase =
    state.activeScenes.length > 0 ||
    state.liveLayers.length > 0 ||
    state.activeTimelineId !== null;
  const mixerLayers = buildGroupMixerOverlayLayers(
    state.groupMixerStrips,
    hasBase,
  );
  const combinedLiveLayers = [...state.liveLayers, ...mixerLayers];

  if (state.identifiedFixtureId) {
    combinedLiveLayers.push(
      {
        id: "__locate_dim__",
        name: "Locate Dimmer",
        enabled: true,
        priority: 999999,
        trigger_order: 999998,
        alpha: 1,
        target: state.identifiedFixtureId,
        order_override: null,
        trait_spec: {
          trait_kind: "dimmer",
          op: "ltp",
          palette_ref: null,
          value_start: 1,
          value_end: 1,
        },
      },
      {
        id: "__locate_color__",
        name: "Locate White",
        enabled: true,
        priority: 999999,
        trigger_order: 999999,
        alpha: 1,
        target: state.identifiedFixtureId,
        order_override: null,
        trait_spec: {
          trait_kind: "color",
          op: "ltp",
          palette_ref: null,
          hex_start: state.quickColorOverrideHex ?? "#FFFFFF",
          hex_end: state.quickColorOverrideHex ?? "#FFFFFF",
        },
      },
    );
  }

  const previewSceneDef =
    state.selectedSceneId && state.studioOutputMode !== "live"
      ? state.showState.scenes.find((s) => s.id === state.selectedSceneId) ?? null
      : null;

  const scenesWithPreview = (() => {
    if (!previewSceneDef) return state.activeScenes;
    const tNow = state.telemetry.tSec;
    const filtered = state.activeScenes.filter(
      (inst) => inst.scene_id !== previewSceneDef.id,
    );
    const previewInst: ActiveSceneInstance = {
      scene_id: previewSceneDef.id,
      bank: previewSceneDef.bank,
      trigger_t_sec: tNow,
      trigger_beat: computeBeatAt(state._simBeatClock, tNow),
      trigger_order: 999999,
      fade_in_sec: 0,
      fade_out_sec: 0,
      release_t_sec: null,
      release_start_alpha: 1,
    };
    return [...filtered, previewInst];
  })();

  const dmxScenes =
    state.studioOutputMode === "edit_preview"
      ? scenesWithPreview
      : state.activeScenes;

  const simOut = evaluateSimulationLayersToDmx({
    show: state.showState,
    fixtureDetailsCache: state.fixtureDetailsCache,
    liveLayers: combinedLiveLayers,
    activeScenes: dmxScenes,
    beatClock: state._simBeatClock,
    timelineState: {
      activeTimelineId: state.activeTimelineId,
      playing: state.timelinePlaying,
      playheadSec: state.timelinePlayheadSec,
      startAnchorTSec: state._simTimelineAnchorTSec,
      latencyOffsetMs: state.latencyOffsetMs,
    },
    universes: state.universes,
    grandMaster: state.grandMaster,
    blackout: state.blackout,
    quickColorOverrideHex: state.quickColorOverrideHex,
    tSec: state.telemetry.tSec,
    livePositionOverrides: state.livePositionOverrides,
    liveBeamOverrides: state.liveBeamOverrides,
  });

  const universeBuffers = state.universes.map((uni, idx) => {
    const dmx = simOut.dmxByUniverse[idx] ?? new Uint8Array(DMX_UNIVERSE_CHANNELS);
    for (const [key, val] of Object.entries(state.parkedChannels)) {
      const [uStr, chStr] = key.split(":");
      const uId = Number(uStr);
      const ch = Number(chStr);
      if (uId === uni.id && ch >= 1 && ch <= 512) {
        dmx[ch - 1] = val;
      }
    }
    return dmx;
  });

  let cellPreviewBuffers = universeBuffers;
  if (state.studioOutputMode === "blind" && previewSceneDef) {
    const blindOut = evaluateSimulationLayersToDmx({
      show: state.showState,
      fixtureDetailsCache: state.fixtureDetailsCache,
      liveLayers: combinedLiveLayers,
      activeScenes: scenesWithPreview,
      beatClock: state._simBeatClock,
      timelineState: {
        activeTimelineId: state.activeTimelineId,
        playing: state.timelinePlaying,
        playheadSec: state.timelinePlayheadSec,
        startAnchorTSec: state._simTimelineAnchorTSec,
        latencyOffsetMs: state.latencyOffsetMs,
      },
      universes: state.universes,
      grandMaster: state.grandMaster,
      blackout: state.blackout,
      quickColorOverrideHex: state.quickColorOverrideHex,
      tSec: state.telemetry.tSec,
    });
    cellPreviewBuffers = blindOut.dmxByUniverse;
  }

  const cellPreviewRgbd = computeCellPreviewRgbdFromDmx(
    state.showState,
    state.fixtureDetailsCache,
    state.universes,
    cellPreviewBuffers,
    state.compiledCells.length,
  );

  const samples = state.jitterSamplesUs;
  let meanUs = 22727.0;
  let maxJitterUs = 0.0;
  let p99JitterUs = 0.0;
  if (samples.length > 0) {
    meanUs = samples.reduce((acc, s) => acc + s, 0) / samples.length;
    const absJitters = samples
      .map((s) => Math.abs(s - 22727.0))
      .sort((a, b) => a - b);
    maxJitterUs = absJitters[absJitters.length - 1] ?? 0;
    const p99Idx = Math.max(
      0,
      Math.min(
        absJitters.length - 1,
        Math.ceil(0.99 * absJitters.length) - 1,
      ),
    );
    p99JitterUs = absJitters[p99Idx] ?? 0;
  }

  return encodeBinaryFrame({
    revision: state.telemetry.revision + 1n,
    tSec: state.telemetry.tSec + 0.022727,
    cellCount: state.compiledCells.length,
    droppedFrames: 0,
    meanUs,
    maxJitterUs,
    p99JitterUs,
    universes: universeBuffers,
    cellPreviewRgbd,
  });
}

function serializeShowXmlLocally(show: ShowStateDto): string {
  const esc = (s: string | null | undefined) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const uniLines = show.network_outputs.universes
    .map((u) => {
      if (u.protocol.protocol === "art_net") {
        const mode = u.protocol.mode.mode;
        const target =
          u.protocol.mode.mode === "unicast"
            ? ` target_ip="${esc(u.protocol.mode.target_ip)}"`
            : "";
        return `    <Universe id="${u.id}" protocol="artnet" mode="${mode}"${target} net="${u.protocol.net}" subnet="${u.protocol.subnet}" uni="${u.protocol.uni}" />`;
      }
      if (u.protocol.protocol === "sacn") {
        const mode = u.protocol.mode.mode;
        const target =
          u.protocol.mode.mode === "unicast"
            ? ` target_ip="${esc(u.protocol.mode.target_ip)}"`
            : "";
        return `    <Universe id="${u.id}" protocol="sacn" mode="${mode}"${target} sacn_universe="${u.protocol.sacn_universe}" priority="${u.protocol.priority}" />`;
      }
      const serialAttr = u.protocol.device_serial
        ? ` usb_serial="${esc(u.protocol.device_serial)}"`
        : "";
      const portAttr = u.protocol.port_name
        ? ` usb_port="${esc(u.protocol.port_name)}"`
        : "";
      const outputAttr =
        (u.protocol.port_index ?? 1) === 2 ? ` usb_output="2"` : "";
      return `    <Universe id="${u.id}" protocol="usb_dmx" mode="${u.protocol.profile}"${serialAttr}${portAttr}${outputAttr} />`;
    })
    .join("\n");

  const paletteLines = [
    ...show.color_palettes.map((p) => {
      const cols =
        p.colors && p.colors.length >= 2
          ? ` colors="${esc(p.colors.join(","))}"`
          : "";
      return `    <ColorPalette id="${esc(p.id)}" name="${esc(p.name)}" hex_start="${esc(p.hex_start)}" hex_end="${esc(p.hex_end)}"${cols} />`;
    }),
    ...show.dimmer_palettes.map(
      (d) =>
        `    <DimmerPalette id="${esc(d.id)}" name="${esc(d.name)}" value_start="${d.value_start}" value_end="${d.value_end}" />`,
    ),
    ...(show.position_palettes ?? []).map(
      (p) =>
        `    <PositionPalette id="${esc(p.id)}" name="${esc(p.name)}" pan="${p.pan}" tilt="${p.tilt}" />`,
    ),
    ...(show.beam_palettes ?? []).map((b) => {
      const attrs = [
        `id="${esc(b.id)}"`,
        `name="${esc(b.name)}"`,
        b.zoom != null ? `zoom="${b.zoom}"` : "",
        b.focus != null ? `focus="${b.focus}"` : "",
        b.iris != null ? `iris="${b.iris}"` : "",
        b.gobo_slot != null ? `gobo_slot="${b.gobo_slot}"` : "",
        b.gobo_rotation != null ? `gobo_rotation="${b.gobo_rotation}"` : "",
        b.prism != null ? `prism="${b.prism}"` : "",
        b.prism_rotation != null ? `prism_rotation="${b.prism_rotation}"` : "",
        b.frost != null ? `frost="${b.frost}"` : "",
      ].filter(Boolean);
      return `    <BeamPalette ${attrs.join(" ")} />`;
    }),
  ].join("\n");

  const patchLines = show.patch
    .map((fx) => {
      const boundsLine =
        fx.stage_bounds && !isDefaultStageBounds(fx.stage_bounds)
          ? `\n      <StageBounds pan_invert="${fx.stage_bounds.pan_invert}" tilt_invert="${fx.stage_bounds.tilt_invert}" pan_tilt_swap="${fx.stage_bounds.pan_tilt_swap}" pan_min="${fx.stage_bounds.pan_min}" pan_max="${fx.stage_bounds.pan_max}" tilt_min="${fx.stage_bounds.tilt_min}" tilt_max="${fx.stage_bounds.tilt_max}" />`
          : "";
      return `    <FixtureInstance id="${esc(fx.id)}" profile="${esc(fx.profile)}" mode="${esc(fx.mode)}" name="${esc(fx.name)}" universe="${fx.universe}" address="${fx.address}" channel_count="${fx.channel_count}"${fx.role ? ` role="${esc(fx.role)}"` : ""}>
      <GridPos x="${fx.grid_pos.x}" y="${fx.grid_pos.y}" rotation="${fx.grid_pos.rotation}" scale_x="${fx.grid_pos.scale_x}" scale_y="${fx.grid_pos.scale_y}" />
      <Calibration gamma="${fx.calibration.gamma}" min_dimmer_dmx="${fx.calibration.min_dimmer_dmx}" max_dimmer_dmx="${fx.calibration.max_dimmer_dmx}" white_mode="${fx.calibration.white_mode}" white_gain="${fx.calibration.white_gain}" />${boundsLine}
    </FixtureInstance>`;
    })
    .join("\n");

  const groupLines = show.groups
    .map((g) => {
      const targetLines = g.targets
        .map((t) => `      <Target ref="${esc(t)}" />`)
        .join("\n");
      return `    <Group id="${esc(g.id)}" name="${esc(g.name)}" order="${esc(g.order)}">\n${targetLines}\n    </Group>`;
    })
    .join("\n");

  const serializeFxElementsXml = (
    elements: FxElementDef[],
    indent: string,
    escFn: (s: string) => string,
  ): string =>
    elements
      .map((el) => {
        if (el.kind === "static_trait") {
          const pr = el.palette_ref ? ` palette_ref="${escFn(el.palette_ref)}"` : "";
          const vs = el.value_start !== null ? ` value_start="${el.value_start}"` : "";
          const ve = el.value_end !== null ? ` value_end="${el.value_end}"` : "";
          const sm = el.shutter_mode ? ` shutter_mode="${escFn(el.shutter_mode)}"` : "";
          const ord = el.order ? ` order="${escFn(el.order)}"` : "";
          return `${indent}<StaticTrait trait="${escFn(el.trait)}" op="${escFn(el.op)}"${pr}${vs}${ve}${sm}${ord} />`;
        }
        if (el.kind === "curve_1d") {
          const rb = el.rate_beats !== null ? ` rate_beats="${el.rate_beats}"` : "";
          const sh = el.speed_hz !== null ? ` speed_hz="${el.speed_hz}"` : "";
          const rc = el.rate_cycles != null ? ` rate_cycles="${el.rate_cycles}"` : "";
          const pd = el.phase_deg ? ` phase_deg="${el.phase_deg}"` : "";
          const dy = el.duty !== null ? ` duty="${el.duty}"` : "";
          const gs = el.grayscale ? ` grayscale="true"` : "";
          const cw = el.color_width !== undefined && el.color_width !== 1 ? ` color_width="${el.color_width}"` : "";
          const gr = el.gradient !== undefined && el.gradient !== 1 ? ` gradient="${el.gradient}"` : "";
          const ang = el.angle_deg ? ` angle_deg="${el.angle_deg}"` : "";
          const tagAttr = el.fx_kind_tag ? ` fx_kind_tag="${escFn(el.fx_kind_tag)}"` : "";
          const ic = el.inline_colors && el.inline_colors.length > 0 ? ` inline_colors="${escFn(el.inline_colors.join(","))}"` : "";
          const vs = el.value_stops && el.value_stops.length > 0 ? ` value_stops="${el.value_stops.join(",")}"` : "";
          const pr = el.palette_ref ? ` palette_ref="${escFn(el.palette_ref)}"` : "";
          const ord = el.order ? ` order="${escFn(el.order)}"` : "";
          return `${indent}<Curve1D trait="${escFn(el.trait)}" op="${escFn(el.op)}" waveform="${escFn(el.waveform)}" amplitude="${el.amplitude}" offset="${el.offset}"${rb}${sh}${rc}${pd} phase_spread_deg="${el.phase_spread_deg}"${dy}${gs}${cw}${gr}${ang}${tagAttr}${ic}${vs}${pr}${ord} />`;
        }
        if (el.kind === "step_chase") {
          const sb = el.step_beats !== null ? ` step_beats="${el.step_beats}"` : "";
          const sh = el.speed_hz !== null ? ` speed_hz="${el.speed_hz}"` : "";
          const rc = el.rate_cycles != null ? ` rate_cycles="${el.rate_cycles}"` : "";
          const ow = el.one_way === false ? ` one_way="false"` : "";
          const px = el.pixels_on != null ? ` pixels_on="${el.pixels_on}"` : "";
          const ar = el.active_ratio !== null ? ` active_ratio="${el.active_ratio}"` : "";
          const pr = el.palette_ref ? ` palette_ref="${escFn(el.palette_ref)}"` : "";
          const cc = el.chase_color_hex ? ` chase_color="${escFn(el.chase_color_hex)}"` : "";
          const bc = el.bg_color_hex ? ` bg_color="${escFn(el.bg_color_hex)}"` : "";
          const ccs =
            el.chase_colors && el.chase_colors.length > 0
              ? ` chase_colors="${escFn(el.chase_colors.join(","))}"`
              : "";
          const cm = el.color_mode ? ` color_mode="${escFn(el.color_mode)}"` : "";
          const lf = el.lead_fade != null ? ` lead_fade="${el.lead_fade}"` : "";
          const tf = el.tail_fade != null ? ` tail_fade="${el.tail_fade}"` : "";
          const ord = el.order ? ` order="${escFn(el.order)}"` : "";
          return `${indent}<StepChase trait="${escFn(el.trait)}" op="${escFn(el.op)}"${sb}${sh}${rc}${ow}${px}${ar} fade="${el.fade}" amplitude="${el.amplitude}"${pr}${cc}${bc}${ccs}${cm}${lf}${tf}${ord} />`;
        }
        if (el.kind === "scene_sequence") {
          const pm = el.playback_mode ? ` playback_mode="${escFn(el.playback_mode)}"` : "";
          const rn = el.random_next_scene ? ` random_next_scene="true"` : "";
          if (el.steps.length === 0) {
            return `${indent}<SceneSequence${pm}${rn} />`;
          }
          const stepLines = el.steps
            .map(
              (st) =>
                `${indent}  <Step scene_id="${escFn(st.scene_id)}" duration_value="${st.duration_value}" duration_unit="${escFn(st.duration_unit)}" fade_sec="${st.fade_sec}" />`,
            )
            .join("\n");
          return `${indent}<SceneSequence${pm}${rn}>\n${stepLines}\n${indent}</SceneSequence>`;
        }
        if (el.kind === "motion_2d") {
          const rb = el.rate_beats !== null ? ` rate_beats="${el.rate_beats}"` : "";
          const sh = el.speed_hz !== null ? ` speed_hz="${el.speed_hz}"` : "";
          const rc = el.rate_cycles != null ? ` rate_cycles="${el.rate_cycles}"` : "";
          const pd = el.phase_deg ? ` phase_deg="${el.phase_deg}"` : "";
          const pr = el.palette_ref ? ` palette_ref="${escFn(el.palette_ref)}"` : "";
          const ord = el.order ? ` order="${escFn(el.order)}"` : "";
          return `${indent}<Motion2D op="${escFn(el.op)}" shape="${escFn(el.shape)}" center_pan="${el.center_pan}" center_tilt="${el.center_tilt}" pan_amplitude="${el.pan_amplitude}" tilt_amplitude="${el.tilt_amplitude}"${rb}${sh}${rc}${pd} phase_spread_deg="${el.phase_spread_deg}" lissajous_ratio_x="${el.lissajous_ratio_x ?? 2}" lissajous_ratio_y="${el.lissajous_ratio_y ?? 3}" lissajous_phase_deg="${el.lissajous_phase_deg ?? 90}"${pr}${ord} />`;
        }
        if (el.kind === "strobe") {
          const md = el.mode ? ` mode="${escFn(el.mode)}"` : "";
          const hw = el.hardware_shutter ? ` hardware_shutter="true"` : "";
          const rh = el.rate_hz != null ? ` rate_hz="${el.rate_hz}"` : "";
          const rb = el.rate_beats != null ? ` rate_beats="${el.rate_beats}"` : "";
          const dy = el.duty != null ? ` duty="${el.duty}"` : "";
          const amp = el.amplitude != null ? ` amplitude="${el.amplitude}"` : "";
          const fc = el.flash_color_hex ? ` flash_color="${escFn(el.flash_color_hex)}"` : "";
          const ord = el.order ? ` order="${escFn(el.order)}"` : "";
          return `${indent}<Strobe op="${escFn(el.op)}"${md}${hw}${rh}${rb}${dy}${amp}${fc}${ord} />`;
        }
        if (el.kind === "audio_meter") {
          const src = el.source ? ` source="${escFn(el.source)}"` : "";
          const cm = el.color_mode ? ` color_mode="${escFn(el.color_mode)}"` : "";
          const ch = el.color_hex ? ` color_hex="${escFn(el.color_hex)}"` : "";
          const pr = el.palette_ref ? ` palette_ref="${escFn(el.palette_ref)}"` : "";
          const sn = el.sensitivity != null ? ` sensitivity="${el.sensitivity}"` : "";
          const ph = el.peak_hold === false ? ` peak_hold="false"` : "";
          const sp = el.studio_preview ? ` studio_preview="true"` : "";
          const ord = el.order ? ` order="${escFn(el.order)}"` : "";
          return `${indent}<AudioMeter op="${escFn(el.op)}"${src}${cm}${ch}${pr}${sn}${ph}${sp}${ord} />`;
        }
        if (el.kind === "step_phaser") {
          const rb = el.rate_beats != null ? ` rate_beats="${el.rate_beats}"` : "";
          const sh = el.speed_hz != null ? ` speed_hz="${el.speed_hz}"` : "";
          const rc = el.rate_cycles != null ? ` rate_cycles="${el.rate_cycles}"` : "";
          const pd = el.phase_deg ? ` phase_deg="${el.phase_deg}"` : "";
          const ps = el.phase_spread_deg ? ` phase_spread_deg="${el.phase_spread_deg}"` : "";
          const ord = el.order ? ` order="${escFn(el.order)}"` : "";
          const stepLines = el.steps
            .map((s) => {
              const dm = s.dimmer != null ? ` dimmer="${s.dimmer}"` : "";
              const co = s.color ? ` color="${escFn(s.color)}"` : "";
              const pn = s.pan != null ? ` pan="${s.pan}"` : "";
              const tl = s.tilt != null ? ` tilt="${s.tilt}"` : "";
              const pp = s.position_palette_ref ? ` position_palette_ref="${escFn(s.position_palette_ref)}"` : "";
              const zm = s.zoom != null ? ` zoom="${s.zoom}"` : "";
              const fc = s.focus != null ? ` focus="${s.focus}"` : "";
              const sm = s.shutter_mode ? ` shutter_mode="${escFn(s.shutter_mode)}"` : "";
              const shz = s.shutter_hz != null ? ` shutter_hz="${s.shutter_hz}"` : "";
              return `${indent}  <PhaserStep width="${s.width}" hold="${s.hold}" transition="${escFn(s.transition)}"${dm}${co}${pn}${tl}${pp}${zm}${fc}${sm}${shz} />`;
            })
            .join("\n");
          return `${indent}<StepPhaser op="${escFn(el.op)}"${rb}${sh}${rc}${pd}${ps}${ord}>\n${stepLines}\n${indent}</StepPhaser>`;
        }
        if (el.kind === "scene_stack") {
          const entryLines = (el.entries ?? [])
            .map((e) => {
              const m = e.muted ? ` muted="true"` : "";
              const w = e.weight != null && e.weight !== 1 ? ` weight="${e.weight}"` : "";
              return `${indent}  <Entry scene_id="${escFn(e.scene_id)}"${m}${w} />`;
            })
            .join("\n");
          const ovLines =
            el.inline_overrides && el.inline_overrides.length > 0
              ? `\n${indent}  <InlineOverrides>\n${serializeFxElementsXml(el.inline_overrides, `${indent}    `, escFn)}\n${indent}  </InlineOverrides>`
              : "";
          return `${indent}<SceneStack>\n${entryLines}${ovLines}\n${indent}</SceneStack>`;
        }
        const rb = el.rate_beats !== null ? ` rate_beats="${el.rate_beats}"` : "";
        const sh = el.speed_hz !== null ? ` speed_hz="${el.speed_hz}"` : "";
        const rc = el.rate_cycles != null ? ` rate_cycles="${el.rate_cycles}"` : "";
        const po = el.phase_offset ? ` phase_offset="${el.phase_offset}"` : "";
        const cw = el.color_width !== undefined && el.color_width !== 1 ? ` color_width="${el.color_width}"` : "";
        const gr = el.gradient !== undefined && el.gradient !== 1 ? ` gradient="${el.gradient}"` : "";
        const gs = el.grayscale ? ` grayscale="true"` : "";
        const tr = el.transform ? ` transform="${escFn(el.transform)}"` : "";
        const ic = el.inline_colors && el.inline_colors.length > 0 ? ` inline_colors="${escFn(el.inline_colors.join(","))}"` : "";
        const vs = el.value_stops && el.value_stops.length > 0 ? ` value_stops="${el.value_stops.join(",")}"` : "";
        const pr = el.palette_ref ? ` palette_ref="${escFn(el.palette_ref)}"` : "";
        const bhx = el.box_half_x != null ? ` box_half_x="${el.box_half_x}"` : "";
        const bhy = el.box_half_y != null ? ` box_half_y="${el.box_half_y}"` : "";
        return `${indent}<SpatialShader2D trait="${escFn(el.trait)}" op="${escFn(el.op)}" shader="${escFn(el.shader)}"${pr}${rb}${sh}${rc}${po} spatial_freq="${el.spatial_freq}"${cw}${gr}${gs}${tr}${ic}${vs} direction_deg="${el.direction_deg}" center_x="${el.center_x}" center_y="${el.center_y}"${bhx}${bhy} />`;
      })
      .join("\n");

  const fxLines = show.fx_library
    .map((b) => {
      const elemLines = serializeFxElementsXml(b.elements, "      ", esc);
      const tg = b.target_group ? ` target_group="${esc(b.target_group)}"` : "";
      const ds = b.duration_sec != null ? ` duration_sec="${b.duration_sec}"` : "";
      return `    <FxBlock id="${esc(b.id)}" name="${esc(b.name)}"${tg} duration_beats="${b.duration_beats}"${ds} loop="${b.loop_block}">\n${elemLines}\n    </FxBlock>`;
    })
    .join("\n");

  const sceneLines = show.scenes
    .map((sc) => {
      const bStr = sc.bank ? ` bank="${esc(sc.bank)}"` : "";
      const tg = sc.target_group ? ` target_group="${esc(sc.target_group)}"` : "";
      const dv = sc.duration_value ?? 4;
      const du = sc.duration_unit ?? "beats";
      const tr = sc.timeline_ref ? ` timeline_ref="${esc(sc.timeline_ref)}"` : "";
      const fm = sc.flash_mode ? ` flash_mode="true"` : "";
      const refs = sc.block_refs
        .map((r) => `      <BlockRef ref="${esc(r)}" />`)
        .join("\n");
      return `    <Scene id="${esc(sc.id)}" name="${esc(sc.name)}"${bStr}${tg} priority="${sc.priority}" fade_in_sec="${sc.fade_in_sec}" fade_out_sec="${sc.fade_out_sec}" duration_value="${dv}" duration_unit="${du}"${tr}${fm}>\n${refs}\n    </Scene>`;
    })
    .join("\n");

  const timelineLines = show.timelines
    .map((tl) => {
      const tempoLines = tl.tempo_map
        .map((pt) => `        <Tempo at_sec="${pt.at_sec}" bpm="${pt.bpm}" />`)
        .join("\n");
      const audioLine = tl.audio_track
        ? `      <AudioTrack file="${esc(tl.audio_track.file)}"${tl.audio_track.abs_fallback ? ` abs_fallback="${esc(tl.audio_track.abs_fallback)}"` : ""}${tl.audio_track.sha256 ? ` sha256="${esc(tl.audio_track.sha256)}"` : ""} offset_sec="${tl.audio_track.offset_sec}" transient_sensitivity="${tl.audio_track.transient_sensitivity}" />\n`
        : "";
      const markersBlock =
        tl.markers && tl.markers.length > 0
          ? `      <Markers>\n${tl.markers
              .map(
                (m) =>
                  `        <Marker id="${esc(m.id)}" time_sec="${Math.max(0, m.time_sec)}" label="${esc(m.label)}" color="${esc(m.color || "#38bdf8")}" />`,
              )
              .join("\n")}\n      </Markers>\n`
          : "";
      const trackLines = tl.tracks
        .map((trk) => {
          const tg = trk.target_group ? ` target_group="${esc(trk.target_group)}"` : "";
          const tt = trk.track_type ? ` track_type="${esc(trk.track_type)}"` : "";
          const hp =
            trk.height_px != null && Number.isFinite(trk.height_px)
              ? ` height_px="${Math.round(Math.max(56, Math.min(196, trk.height_px)))}"`
              : "";
          const clipLines = trk.clips
            .map((clip) => {
              const rs = clip.ref_scene ? ` ref_scene="${esc(clip.ref_scene)}"` : "";
              const rb = clip.ref_block ? ` ref_block="${esc(clip.ref_block)}"` : "";
              const po = clip.palette_override
                ? ` palette_override="${esc(clip.palette_override)}"`
                : "";
              const af = clip.audio_file ? ` audio_file="${esc(clip.audio_file)}"` : "";
              const ti =
                clip.transition_in_sec && clip.transition_in_sec > 1e-6
                  ? ` transition_in_sec="${clip.transition_in_sec}"`
                  : "";
              const ts = clip.time_stretch ? ` time_stretch="true"` : "";
              const sd =
                clip.source_duration_sec != null
                  ? ` source_duration_sec="${clip.source_duration_sec}"`
                  : "";
              const curvesXml = (clip.automation_curves ?? [])
                .filter((c) => c.keyframes.length > 0)
                .map((c) => {
                  const kfLines = c.keyframes
                    .map((kf) => {
                      const outAttrs = kf.out_handle
                        ? ` out_x="${kf.out_handle[0]}" out_y="${kf.out_handle[1]}"`
                        : "";
                      const inAttrs = kf.in_handle
                        ? ` in_x="${kf.in_handle[0]}" in_y="${kf.in_handle[1]}"`
                        : "";
                      return `            <Keyframe time_sec="${Math.max(0, kf.time_sec)}" value="${kf.value}" interpolation="${esc(kf.interpolation || "linear")}"${outAttrs}${inAttrs} />`;
                    })
                    .join("\n");
                  return `          <AutomationCurve target="${esc(c.target)}">\n${kfLines}\n          </AutomationCurve>`;
                })
                .join("\n");
              const inlineXml =
                clip.inline_fx.length > 0
                  ? serializeFxElementsXml(clip.inline_fx, "          ", esc)
                  : "";
              const childBlocks = [inlineXml, curvesXml].filter(Boolean).join("\n");
              if (!childBlocks) {
                return `        <Clip${rs}${rb}${po}${af} start_sec="${clip.start_sec}" duration_sec="${clip.duration_sec}" fade_in_sec="${clip.fade_in_sec}" fade_out_sec="${clip.fade_out_sec}"${ti}${ts}${sd} />`;
              }
              return `        <Clip${rs}${rb}${po}${af} start_sec="${clip.start_sec}" duration_sec="${clip.duration_sec}" fade_in_sec="${clip.fade_in_sec}" fade_out_sec="${clip.fade_out_sec}"${ti}${ts}${sd}>\n${childBlocks}\n        </Clip>`;
            })
            .join("\n");
          return `      <Track id="${esc(trk.id)}" name="${esc(trk.name)}"${tt}${tg}${hp}>\n${clipLines}\n      </Track>`;
        })
        .join("\n");
      const autoZones = tl.auto_zones ?? [];
      const hasAutoTimeline = tl.auto_settings != null || autoZones.length > 0;
      let autoTimelineBlock = "";
      if (hasAutoTimeline) {
        const s: AutoTimelineSettingsDef = {
          ...DEFAULT_AUTO_TIMELINE_SETTINGS,
          ...(tl.auto_settings ?? {}),
        };
        const atAttrs: string[] = [`seed="${s.seed}"`];
        if (s.profile_id) {
          atAttrs.push(`profile_id="${esc(s.profile_id)}"`);
        }
        if (s.excluded_tiers && s.excluded_tiers.length > 0) {
          atAttrs.push(`excluded_tiers="${esc(s.excluded_tiers.join(","))}"`);
        }
        atAttrs.push(`scope="${esc(s.scope)}"`);
        atAttrs.push(`track_mode="${esc(s.track_mode)}"`);
        atAttrs.push(`beats_per_bar="${s.beats_per_bar}"`);
        atAttrs.push(`phrase_bars="${s.phrase_bars}"`);
        atAttrs.push(`color_underlay="${s.color_underlay ? "true" : "false"}"`);
        atAttrs.push(`role_split="${s.role_split ? "true" : "false"}"`);
        atAttrs.push(`markers="${s.generate_markers ? "true" : "false"}"`);
        atAttrs.push(`curves="${s.automation_curves ? "true" : "false"}"`);
        atAttrs.push(`accents="${s.accents_enabled ? "true" : "false"}"`);
        atAttrs.push(`accent_density="${s.accent_density}"`);
        atAttrs.push(`snare_accents="${s.snare_accents ? "true" : "false"}"`);
        atAttrs.push(`drop_hits="${s.drop_hits ? "true" : "false"}"`);
        if (s.vocabulary === "song") {
          atAttrs.push(`vocabulary="song"`);
        }
        if (autoZones.length > 0) {
          const zLines = autoZones
            .map((z) => {
              const to = z.tier_override ? ` tier_override="${esc(z.tier_override)}"` : "";
              const ue = z.user_edited ? ` user_edited="true"` : "";
              return `        <Zone id="${esc(z.id)}" start_sec="${Math.max(0, z.start_sec)}" end_sec="${Math.max(Math.max(0, z.start_sec), z.end_sec)}" section="${esc(z.section)}" detected_tier="${esc(z.detected_tier)}"${to}${ue} />`;
            })
            .join("\n");
          autoTimelineBlock = `      <AutoTimeline ${atAttrs.join(" ")}>\n${zLines}\n      </AutoTimeline>\n`;
        } else {
          autoTimelineBlock = `      <AutoTimeline ${atAttrs.join(" ")} />\n`;
        }
      }
      const lp = tl.loop_timeline ? ` loop_timeline="true"` : "";
      const lre = tl.loop_region_enabled ? ` loop_region_enabled="true"` : "";
      const lin =
        tl.loop_in_sec != null && Number.isFinite(tl.loop_in_sec)
          ? ` loop_in_sec="${tl.loop_in_sec}"`
          : "";
      const lout =
        tl.loop_out_sec != null && Number.isFinite(tl.loop_out_sec)
          ? ` loop_out_sec="${tl.loop_out_sec}"`
          : "";
      return `    <Timeline id="${esc(tl.id)}" name="${esc(tl.name)}" duration_sec="${tl.duration_sec}" grid_offset_sec="${tl.grid_offset_sec}"${lp}${lre}${lin}${lout}>\n      <TempoMap>\n${tempoLines}\n      </TempoMap>\n${audioLine}${autoTimelineBlock}${markersBlock}${trackLines}\n    </Timeline>`;
    })
    .join("\n");

  const bankColorEntries = Object.entries(show.bank_colors ?? {})
    .filter(([bank, color]) => bank.trim().length > 0 && color.trim().length > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  const bankColorsBlock =
    bankColorEntries.length > 0
      ? `\n  <BankColors>\n${bankColorEntries
          .map(
            ([bank, color]) =>
              `    <BankColor bank="${esc(bank)}" color="${esc(color)}" />`,
          )
          .join("\n")}\n  </BankColors>`
      : "";

  const bankEnergyEntries = Object.entries(show.bank_energy_tiers ?? {})
    .filter(([bank, tier]) => bank.trim().length > 0 && tier.trim().length > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  const bankEnergyBlock =
    bankEnergyEntries.length > 0
      ? `\n  <BankEnergyTiers>\n${bankEnergyEntries
          .map(
            ([bank, tier]) =>
              `    <BankEnergyTier bank="${esc(bank)}" tier="${esc(tier)}" />`,
          )
          .join("\n")}\n  </BankEnergyTiers>`
      : "";

  const colorBankEntries = (show.autopilot_color_banks ?? [])
    .map((b) => b.trim())
    .filter((b) => b.length > 0);
  const colorBanksBlock =
    colorBankEntries.length > 0
      ? `\n  <AutoPilotColorBanks>\n${colorBankEntries
          .map((bank) => `    <Bank name="${esc(bank)}" />`)
          .join("\n")}\n  </AutoPilotColorBanks>`
      : "";

  const keyBindingEntries = Object.entries(show.key_bindings ?? {})
    .filter(([target, key]) => target.trim().length > 0 && key.trim().length > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  const keyBindingsBlock =
    keyBindingEntries.length > 0
      ? `\n  <KeyBindings>\n${keyBindingEntries
          .map(
            ([target, key]) =>
              `    <Binding target="${esc(target)}" key="${esc(key)}" />`,
          )
          .join("\n")}\n  </KeyBindings>`
      : "";

  const groupMixerEntries = Object.entries(show.group_mixer_strips ?? {})
    .filter(([group]) => group.trim().length > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  const groupMixerBlock =
    groupMixerEntries.length > 0
      ? `\n  <GroupMixerStrips>\n${groupMixerEntries
          .map(
            ([group, s]) =>
              `    <Strip group="${esc(group)}" dimmer="${s.dimmer}" hue_shift_deg="${s.hue_shift_deg}" saturation="${s.saturation}" strobe_enabled="${s.strobe_enabled}" strobe_hz="${s.strobe_hz}" mode="${esc(s.mode)}" />`,
          )
          .join("\n")}\n  </GroupMixerStrips>`
      : "";

  const energyProfiles = show.energy_profiles ?? [];
  const serializeTier = (tierName: string, r: EnergyProfileDef["low"]) => {
    const attrs: string[] = [`name="${esc(tierName)}"`];
    if (r.scene_ids.length > 0) {
      attrs.push(`scene_ids="${esc(r.scene_ids.join(","))}"`);
    }
    if (r.palette_ids.length > 0) {
      attrs.push(`palette_ids="${esc(r.palette_ids.join(","))}"`);
    }
    attrs.push(`keep_baked_scene_colors="${Boolean(r.keep_baked_scene_colors)}"`);
    attrs.push(`effect_rotate_beats="${r.effect_rotate_beats}"`);
    attrs.push(`color_rotate_beats="${r.color_rotate_beats}"`);
    if (r.effect_rotate_auto) {
      attrs.push(`effect_rotate_auto="true"`);
    }
    if (r.color_rotate_auto) {
      attrs.push(`color_rotate_auto="true"`);
    }
    if (r.speed_multiplier != null) {
      attrs.push(`speed_multiplier="${r.speed_multiplier}"`);
    }
    if (r.transition_fade_sec != null) {
      attrs.push(`transition_fade_sec="${r.transition_fade_sec}"`);
    }
    if (r.kick_flash_enabled != null) {
      attrs.push(`kick_flash_enabled="${r.kick_flash_enabled}"`);
    }
    if (r.kick_flash_divider != null) {
      attrs.push(`kick_flash_divider="${r.kick_flash_divider}"`);
    }
    if (r.dimmer_ceiling != null) {
      attrs.push(`dimmer_ceiling="${r.dimmer_ceiling}"`);
    }
    return `      <Tier ${attrs.join(" ")} />`;
  };
  const energyProfilesBlock =
    energyProfiles.length > 0
      ? `\n  <EnergyProfiles>\n${energyProfiles
          .map((p) => {
            const pAttrs: string[] = [
              `id="${esc(p.id)}"`,
              `name="${esc(p.name)}"`,
              `target_bank="${esc(p.target_bank)}"`,
              `silence_threshold="${p.silence_threshold}"`,
              `low_to_med_threshold="${p.low_to_med_threshold}"`,
              `med_to_high_threshold="${p.med_to_high_threshold}"`,
              `hysteresis="${p.hysteresis}"`,
              `attack_sec="${p.attack_sec}"`,
              `release_sec="${p.release_sec}"`,
              `agc_window_sec="${p.agc_window_sec}"`,
              `palette_fade_sec="${p.palette_fade_sec}"`,
              `fallback_bpm="${p.fallback_bpm}"`,
            ];
            if (p.style_adaptation != null) {
              pAttrs.push(`style_adaptation="${p.style_adaptation}"`);
            }
            if (p.preserve_color_scene_ids.length > 0) {
              pAttrs.push(
                `preserve_color_scene_ids="${esc(p.preserve_color_scene_ids.join(","))}"`,
              );
            }
            const tiersXml = [
              serializeTier("silence", p.silence),
              serializeTier("low", p.low),
              serializeTier("medium", p.medium),
              serializeTier("high", p.high),
            ].join("\n");
            return `    <Profile ${pAttrs.join(" ")}>\n${tiersXml}\n    </Profile>`;
          })
          .join("\n")}\n  </EnergyProfiles>`
      : "";

  const midiMappings = show.midi_mappings ?? [];
  const midiMappingsBlock =
    midiMappings.length > 0
      ? `\n  <MidiMappings>\n${midiMappings
          .map((b) => {
            const attrs: string[] = [
              `id="${esc(b.id)}"`,
              `channel="${Math.max(0, Math.min(255, Math.round(b.channel)))}"`,
              `kind="${esc(b.kind === "control_change" ? "control_change" : "note")}"`,
              `number="${Math.max(0, Math.min(127, Math.round(b.number)))}"`,
              `target_type="${esc(b.target.type)}"`,
            ];
            if (b.target.type === "group_dimmer") {
              attrs.push(`target_ref="${esc(b.target.group_id)}"`);
            } else if (b.target.type === "scene_trigger") {
              attrs.push(`target_ref="${esc(b.target.scene_id)}"`);
            } else if (b.target.type === "speed_multiplier") {
              attrs.push(`multiplier="${b.target.multiplier}"`);
            } else if (b.target.type === "midi_bank_select") {
              attrs.push(`target_ref="${Math.max(0, Math.min(7, Math.round(b.target.bank)))}"`);
            } else if (
              b.target.type === "hazer_arm" ||
              b.target.type === "hazer_burst" ||
              b.target.type === "hazer_level"
            ) {
              attrs.push(`target_ref="${esc(b.target.lane_id)}"`);
            }
            if (b.bank !== undefined && b.bank !== null) {
              attrs.push(`bank="${Math.max(0, Math.min(7, Math.round(b.bank)))}"`);
            }
            attrs.push(`feedback="${b.feedback_enabled ? "true" : "false"}"`);
            attrs.push(
              `feedback_on="${Math.max(0, Math.min(127, Math.round(b.feedback_on_value)))}"`,
            );
            attrs.push(
              `feedback_off="${Math.max(0, Math.min(127, Math.round(b.feedback_off_value)))}"`,
            );
            if (b.feedback_idle_value !== undefined && b.feedback_idle_value !== null) {
              attrs.push(
                `feedback_idle="${Math.max(0, Math.min(127, Math.round(b.feedback_idle_value)))}"`,
              );
            }
            if (b.feedback_channel !== undefined && b.feedback_channel !== null) {
              attrs.push(
                `feedback_channel="${Math.max(0, Math.min(15, Math.round(b.feedback_channel)))}"`,
              );
            }
            return `    <Binding ${attrs.join(" ")} />`;
          })
          .join("\n")}\n  </MidiMappings>`
      : "";

  const hazerLanes = show.hazer_lanes ?? [];
  const hazerLanesBlock =
    hazerLanes.length > 0
      ? `\n  <HazerLanes>\n${hazerLanes
          .map((h) => {
            const attrs: string[] = [
              `id="${esc(h.id)}"`,
              `name="${esc(h.name)}"`,
              `universe="${Math.max(1, Math.round(h.universe))}"`,
              `output_channel="${Math.max(1, Math.min(512, Math.round(h.output_channel)))}"`,
            ];
            if (h.fan_channel != null) {
              attrs.push(
                `fan_channel="${Math.max(1, Math.min(512, Math.round(h.fan_channel)))}"`,
              );
            }
            attrs.push(
              `max_output_dmx="${Math.max(1, Math.min(255, Math.round(h.max_output_dmx ?? 255)))}"`,
            );
            attrs.push(
              `max_burst_sec="${Math.max(1, Math.min(60, h.max_burst_sec ?? 10))}"`,
            );
            attrs.push(
              `cooldown_sec="${Math.max(0, Math.min(120, h.cooldown_sec ?? 0))}"`,
            );
            if (h.fixture_id) {
              attrs.push(`fixture_id="${esc(h.fixture_id)}"`);
            }
            return `    <HazerLane ${attrs.join(" ")} />`;
          })
          .join("\n")}\n  </HazerLanes>`
      : "";

  const hasV15Features =
    (show.position_palettes?.length ?? 0) > 0 ||
    (show.beam_palettes?.length ?? 0) > 0 ||
    show.patch.some(
      (fx) => fx.stage_bounds != null && !isDefaultStageBounds(fx.stage_bounds),
    ) ||
    show.fx_library.some((b) =>
      b.elements.some((el) => el.kind === "motion_2d"),
    );
  const hasV14Features = show.network_outputs.universes.some(
    (u) => u.protocol.protocol === "usb_dmx",
  );
  const hasV13Features = show.timelines.some(
    (tl) =>
      (tl.auto_zones && tl.auto_zones.length > 0) ||
      tl.auto_settings != null ||
      tl.tracks.some(
        (trk) =>
          trk.track_type === "color" ||
          trk.clips.some((c) => Boolean(c.ref_scene) || Boolean(c.palette_override)),
      ),
  );
  const outVersion = hasV15Features
    ? "1.5"
    : hasV14Features
      ? "1.4"
      : hasV13Features
        ? "1.3"
        : energyProfiles.length > 0 ||
            bankEnergyEntries.length > 0 ||
            colorBankEntries.length > 0 ||
            midiMappings.length > 0
          ? "1.2"
          : "1.1";

  return `<?xml version="1.0" encoding="UTF-8"?>
<TaktLightShow version="${outVersion}" name="${esc(show.name)}" bpm="${show.bpm}">
  <NetworkOutputs frame_rate_hz="${show.network_outputs.frame_rate_hz}" adapter="${esc(show.network_outputs.adapter)}" offline_fallback="${show.network_outputs.offline_fallback}" artsync="${show.network_outputs.artsync}">
${uniLines}
  </NetworkOutputs>
  <Palettes>
${paletteLines}
  </Palettes>
  <Patch>
${patchLines}
  </Patch>
  <Groups>
${groupLines}
  </Groups>
  <FxLibrary>
${fxLines}
  </FxLibrary>
  <Scenes>
${sceneLines}
  </Scenes>
  <Timelines>
${timelineLines}
  </Timelines>${bankColorsBlock}${bankEnergyBlock}${colorBanksBlock}${keyBindingsBlock}${groupMixerBlock}${midiMappingsBlock}${energyProfilesBlock}${hazerLanesBlock}
</TaktLightShow>
`;
}

function parseShowXmlLocally(
  xmlStr: string,
  cache: Record<string, FixtureDetail>,
): ShowStateDto {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlStr, "application/xml");
  if (doc.querySelector("parsererror")) {
    throw new Error("Invalid XML syntax in .takt.xml file");
  }
  const root = doc.querySelector("TaktLightShow");
  if (!root) {
    throw new Error("Missing <TaktLightShow> root element");
  }
  const version = root.getAttribute("version") ?? "1.0";
  void version;
  const name = root.getAttribute("name") ?? "Imported Show";
  const bpm = Number(root.getAttribute("bpm") ?? "120");

  const universes: UniverseConfig[] = [];
  root.querySelectorAll("NetworkOutputs > Universe").forEach((el) => {
    const id = Number(el.getAttribute("id") ?? "1");
    const proto = el.getAttribute("protocol") ?? "artnet";
    const mode = el.getAttribute("mode") ?? "broadcast";
    const targetIp = el.getAttribute("target_ip") ?? "127.0.0.1";
    if (proto === "sacn") {
      universes.push({
        id,
        review_output: false,
        protocol: {
          protocol: "sacn",
          mode:
            mode === "unicast"
              ? { mode: "unicast", target_ip: targetIp }
              : { mode: "multicast" },
          sacn_universe: Number(el.getAttribute("sacn_universe") ?? id),
          priority: Number(el.getAttribute("priority") ?? 100),
        },
      });
    } else if (proto === "usb_dmx") {
      const modeAttr = el.getAttribute("mode") ?? "enttec_pro";
      if (modeAttr !== "enttec_pro" && modeAttr !== "open_dmx" && modeAttr !== "") {
        throw new Error(`Unsupported usb_dmx mode '${modeAttr}' on universe ${id}`);
      }
      const profile: UsbDmxProfile =
        modeAttr === "open_dmx" ? "open_dmx" : "enttec_pro";
      const rawSerial = (el.getAttribute("usb_serial") ?? "").trim();
      const rawPort = (el.getAttribute("usb_port") ?? "").trim();
      const rawOut = (el.getAttribute("usb_output") ?? "").trim();
      let portIndex = 1;
      if (rawOut !== "" && rawOut !== "1") {
        if (rawOut === "2" && profile === "enttec_pro") {
          portIndex = 2;
        } else if (rawOut === "2") {
          throw new Error(
            `Open DMX universe ${id} only supports single output port 1`,
          );
        } else {
          throw new Error(
            `Invalid usb_output '${rawOut}' on universe ${id} (expected 1 or 2)`,
          );
        }
      }
      universes.push({
        id,
        review_output: false,
        protocol: {
          protocol: "usb_dmx",
          profile,
          device_serial: rawSerial.length > 0 ? rawSerial : null,
          port_name: rawPort.length > 0 ? rawPort : null,
          port_index: portIndex,
        },
      });
    } else {
      universes.push({
        id,
        review_output: false,
        protocol: {
          protocol: "art_net",
          mode:
            mode === "unicast"
              ? { mode: "unicast", target_ip: targetIp }
              : { mode: "broadcast" },
          net: Number(el.getAttribute("net") ?? 0),
          subnet: Number(el.getAttribute("subnet") ?? 0),
          uni: Number(el.getAttribute("uni") ?? 0),
        },
      });
    }
  });

  const patch: FixtureInstance[] = [];
  root.querySelectorAll("Patch > FixtureInstance").forEach((el) => {
    const profile = el.getAttribute("profile") ?? "";
    const mode = el.getAttribute("mode") ?? "";
    const detail = cache[profile];
    const modeInfo = detail?.expanded_modes.find((m) => m.name === mode);
    const channelCount =
      Number(el.getAttribute("channel_count")) || modeInfo?.channel_count || 1;
    const gpEl = el.querySelector("GridPos");
    const calEl = el.querySelector("Calibration");
    const sbEl = el.querySelector("StageBounds");
    const parsedRole = parseFixtureRole(el.getAttribute("role"));
    const stage_bounds = sbEl
      ? sanitizeStageBounds({
          pan_invert: sbEl.getAttribute("pan_invert") === "true",
          tilt_invert: sbEl.getAttribute("tilt_invert") === "true",
          pan_tilt_swap: sbEl.getAttribute("pan_tilt_swap") === "true",
          pan_min: Number(sbEl.getAttribute("pan_min") ?? 0),
          pan_max: Number(sbEl.getAttribute("pan_max") ?? 1),
          tilt_min: Number(sbEl.getAttribute("tilt_min") ?? 0),
          tilt_max: Number(sbEl.getAttribute("tilt_max") ?? 1),
        })
      : undefined;
    patch.push({
      id: el.getAttribute("id") ?? `fx_${patch.length + 1}`,
      profile,
      mode,
      name: el.getAttribute("name") ?? "Fixture",
      universe: Number(el.getAttribute("universe") ?? 1),
      address: Number(el.getAttribute("address") ?? 1),
      channel_count: channelCount,
      ...(parsedRole ? { role: parsedRole } : {}),
      grid_pos: {
        x: Number(gpEl?.getAttribute("x") ?? 0.5),
        y: Number(gpEl?.getAttribute("y") ?? 0.5),
        rotation: Number(gpEl?.getAttribute("rotation") ?? 0),
        scale_x: Number(gpEl?.getAttribute("scale_x") ?? 0.3),
        scale_y: Number(gpEl?.getAttribute("scale_y") ?? 0.05),
      },
      calibration: {
        gamma: Number(calEl?.getAttribute("gamma") ?? 2.2),
        min_dimmer_dmx: Number(calEl?.getAttribute("min_dimmer_dmx") ?? 0),
        max_dimmer_dmx: Number(calEl?.getAttribute("max_dimmer_dmx") ?? 255),
        white_mode:
          (calEl?.getAttribute("white_mode") as "replace" | "add" | "off") ??
          "replace",
        white_gain: Number(calEl?.getAttribute("white_gain") ?? 1.0),
      },
      ...(stage_bounds ? { stage_bounds } : {}),
    });
  });

  const color_palettes: ColorPaletteDef[] = [];
  root.querySelectorAll("Palettes > ColorPalette").forEach((el) => {
    const rawColors = el.getAttribute("colors");
    const parsedColors = rawColors
      ? rawColors
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;
    color_palettes.push({
      id: el.getAttribute("id") ?? `pal_${color_palettes.length + 1}`,
      name: el.getAttribute("name") ?? "Color Palette",
      hex_start: el.getAttribute("hex_start") ?? "#FF5500",
      hex_end: el.getAttribute("hex_end") ?? "#2255AA",
      ...(parsedColors && parsedColors.length > 0 ? { colors: parsedColors } : {}),
    });
  });

  const dimmer_palettes: DimmerPaletteDef[] = [];
  root.querySelectorAll("Palettes > DimmerPalette").forEach((el) => {
    dimmer_palettes.push({
      id: el.getAttribute("id") ?? `dim_${dimmer_palettes.length + 1}`,
      name: el.getAttribute("name") ?? "Dimmer Palette",
      value_start: Number(el.getAttribute("value_start") ?? 1),
      value_end: Number(el.getAttribute("value_end") ?? 1),
    });
  });

  const position_palettes: PositionPaletteDef[] = [];
  root.querySelectorAll("Palettes > PositionPalette").forEach((el) => {
    position_palettes.push({
      id: el.getAttribute("id") ?? `pos_${position_palettes.length + 1}`,
      name: el.getAttribute("name") ?? "Position Palette",
      pan: Number(el.getAttribute("pan") ?? 0.5),
      tilt: Number(el.getAttribute("tilt") ?? 0.5),
    });
  });

  const beam_palettes: BeamPaletteDef[] = [];
  root.querySelectorAll("Palettes > BeamPalette").forEach((el) => {
    const numOpt = (attr: string): number | null => {
      const raw = el.getAttribute(attr);
      if (raw === null || raw === "") return null;
      const v = Number(raw);
      return Number.isFinite(v) ? v : null;
    };
    beam_palettes.push({
      id: el.getAttribute("id") ?? `beam_${beam_palettes.length + 1}`,
      name: el.getAttribute("name") ?? "Beam Palette",
      zoom: numOpt("zoom"),
      focus: numOpt("focus"),
      iris: numOpt("iris"),
      gobo_slot: numOpt("gobo_slot"),
      gobo_rotation: numOpt("gobo_rotation"),
      prism: numOpt("prism"),
      prism_rotation: numOpt("prism_rotation"),
      frost: numOpt("frost"),
    });
  });

  const groups: FixtureGroupDef[] = [];
  root.querySelectorAll("Groups > Group").forEach((el) => {
    const targets: string[] = [];
    el.querySelectorAll("Target").forEach((tEl) => {
      const ref = tEl.getAttribute("ref");
      if (ref) targets.push(ref);
    });
    groups.push({
      id: el.getAttribute("id") ?? `grp_${groups.length + 1}`,
      name: el.getAttribute("name") ?? "Group",
      order: (el.getAttribute("order") as OrderRuleStr) ?? "linear",
      targets,
    });
  });

  const parseFxElementsXml = (parentEl: Element): FxElementDef[] => {
    const elements: FxElementDef[] = [];
    Array.from(parentEl.children).forEach((child) => {
      const tag = child.tagName;
      const trait = child.getAttribute("trait") ?? "dimmer";
      const op = (child.getAttribute("op") as MergeOp) ?? "htp";
      const palette_ref = child.getAttribute("palette_ref");
      if (tag === "StaticTrait") {
        elements.push({
          kind: "static_trait",
          trait,
          op,
          palette_ref,
          value_start: child.getAttribute("value_start")
            ? Number(child.getAttribute("value_start"))
            : null,
          value_end: child.getAttribute("value_end")
            ? Number(child.getAttribute("value_end"))
            : null,
          order: (child.getAttribute("order") as OrderRuleStr) ?? null,
        });
      } else if (tag === "Curve1D") {
        const icAttr = child.getAttribute("inline_colors");
        const vsAttr = child.getAttribute("value_stops");
        elements.push({
          kind: "curve_1d",
          trait,
          op,
          waveform: (child.getAttribute("waveform") as Waveform1D) ?? "sine",
          amplitude: Number(child.getAttribute("amplitude") ?? 1),
          offset: Number(child.getAttribute("offset") ?? 0),
          rate_beats: child.getAttribute("rate_beats")
            ? Number(child.getAttribute("rate_beats"))
            : null,
          speed_hz: child.getAttribute("speed_hz")
            ? Number(child.getAttribute("speed_hz"))
            : null,
          rate_cycles: child.getAttribute("rate_cycles")
            ? Number(child.getAttribute("rate_cycles"))
            : null,
          phase_deg: Number(child.getAttribute("phase_deg") ?? 0),
          phase_spread_deg: Number(child.getAttribute("phase_spread_deg") ?? 0),
          duty: child.getAttribute("duty")
            ? Number(child.getAttribute("duty"))
            : null,
          grayscale: child.getAttribute("grayscale") === "true",
          color_width: child.getAttribute("color_width")
            ? Number(child.getAttribute("color_width"))
            : 1,
          gradient: child.getAttribute("gradient")
            ? Number(child.getAttribute("gradient"))
            : 1,
          angle_deg: Number(child.getAttribute("angle_deg") ?? 0),
          fx_kind_tag: (child.getAttribute("fx_kind_tag") as FxKindTag | null) ?? null,
          inline_colors: icAttr
            ? icAttr.split(",").map((s) => s.trim()).filter(Boolean)
            : [],
          value_stops: vsAttr
            ? vsAttr.split(",").map(Number).filter((n) => !Number.isNaN(n))
            : [],
          palette_ref,
          order: (child.getAttribute("order") as OrderRuleStr) ?? null,
        });
      } else if (tag === "StepChase") {
        elements.push({
          kind: "step_chase",
          trait,
          op,
          step_beats: child.getAttribute("step_beats")
            ? Number(child.getAttribute("step_beats"))
            : null,
          speed_hz: child.getAttribute("speed_hz")
            ? Number(child.getAttribute("speed_hz"))
            : null,
          rate_cycles: child.getAttribute("rate_cycles")
            ? Number(child.getAttribute("rate_cycles"))
            : null,
          one_way: child.getAttribute("one_way") !== "false",
          pixels_on: child.getAttribute("pixels_on")
            ? Number(child.getAttribute("pixels_on"))
            : null,
          active_ratio: child.getAttribute("active_ratio")
            ? Number(child.getAttribute("active_ratio"))
            : null,
          fade: Number(child.getAttribute("fade") ?? 0),
          amplitude: Number(child.getAttribute("amplitude") ?? 1),
          palette_ref,
          chase_color_hex: child.getAttribute("chase_color") || null,
          bg_color_hex: child.getAttribute("bg_color") || null,
          chase_colors: (child.getAttribute("chase_colors") ?? "")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          color_mode: child.getAttribute("color_mode") || null,
          lead_fade: child.getAttribute("lead_fade")
            ? Number(child.getAttribute("lead_fade"))
            : null,
          tail_fade: child.getAttribute("tail_fade")
            ? Number(child.getAttribute("tail_fade"))
            : null,
          order: (child.getAttribute("order") as OrderRuleStr) ?? null,
        });
      } else if (tag === "SpatialShader2D") {
        const icAttr = child.getAttribute("inline_colors");
        const vsAttr = child.getAttribute("value_stops");
        elements.push({
          kind: "spatial_shader_2d",
          trait,
          op,
          shader:
            (child.getAttribute("shader") as Shader2DKind) ?? "linear_sweep",
          palette_ref,
          rate_beats: child.getAttribute("rate_beats")
            ? Number(child.getAttribute("rate_beats"))
            : null,
          speed_hz: child.getAttribute("speed_hz")
            ? Number(child.getAttribute("speed_hz"))
            : null,
          rate_cycles:
            child.getAttribute("rate_cycles") !== null
              ? Number(child.getAttribute("rate_cycles"))
              : null,
          phase_offset:
            child.getAttribute("phase_offset") !== null
              ? Number(child.getAttribute("phase_offset"))
              : null,
          spatial_freq: Number(child.getAttribute("spatial_freq") ?? 1),
          color_width: child.getAttribute("color_width")
            ? Number(child.getAttribute("color_width"))
            : 1,
          gradient: child.getAttribute("gradient")
            ? Number(child.getAttribute("gradient"))
            : 1,
          grayscale: child.getAttribute("grayscale") === "true",
          transform: child.getAttribute("transform") ?? null,
          inline_colors: icAttr
            ? icAttr.split(",").map((s) => s.trim()).filter(Boolean)
            : [],
          value_stops: vsAttr
            ? vsAttr.split(",").map(Number).filter((n) => !Number.isNaN(n))
            : [],
          direction_deg: Number(child.getAttribute("direction_deg") ?? 0),
          center_x: Number(child.getAttribute("center_x") ?? 0.5),
          center_y: Number(child.getAttribute("center_y") ?? 0.5),
          box_half_x:
            child.getAttribute("box_half_x") !== null
              ? Number(child.getAttribute("box_half_x"))
              : null,
          box_half_y:
            child.getAttribute("box_half_y") !== null
              ? Number(child.getAttribute("box_half_y"))
              : null,
        });
      } else if (tag === "SceneSequence") {
        const pmRaw = (child.getAttribute("playback_mode") ?? "loop")
          .trim()
          .toLowerCase();
        const playback_mode =
          pmRaw === "one_shot" || pmRaw === "oneshot"
            ? "one_shot"
            : pmRaw === "bounce"
              ? "bounce"
              : pmRaw === "random"
                ? "random"
                : "loop";
        const random_next_scene =
          child.getAttribute("random_next_scene") === "true";
        const steps: Array<{
          scene_id: string;
          duration_value: number;
          duration_unit: "beats" | "seconds";
          fade_sec: number;
        }> = [];
        Array.from(child.children).forEach((stepEl) => {
          if (stepEl.tagName !== "Step") return;
          const scene_id = stepEl.getAttribute("scene_id") ?? "";
          if (!scene_id) return;
          const unitRaw = (stepEl.getAttribute("duration_unit") ?? "beats")
            .trim()
            .toLowerCase();
          const duration_unit =
            unitRaw === "seconds" || unitRaw === "sec" || unitRaw === "s"
              ? "seconds"
              : "beats";
          steps.push({
            scene_id,
            duration_value: Math.max(
              0.05,
              Number(stepEl.getAttribute("duration_value") ?? 4),
            ),
            duration_unit,
            fade_sec: Math.max(0, Number(stepEl.getAttribute("fade_sec") ?? 0)),
          });
        });
        elements.push({
          kind: "scene_sequence",
          playback_mode,
          steps,
          ...(random_next_scene ? { random_next_scene: true } : {}),
        });
      } else if (tag === "Motion2D") {
        const shapeRaw = (child.getAttribute("shape") ?? "circle")
          .trim()
          .toLowerCase();
        const shape: MotionShape2D =
          shapeRaw === "figure8" || shapeRaw === "figure_8"
            ? "figure8"
            : shapeRaw === "lissajous"
              ? "lissajous"
              : "circle";
        elements.push({
          kind: "motion_2d",
          op,
          shape,
          center_pan: Number(child.getAttribute("center_pan") ?? 0.5),
          center_tilt: Number(child.getAttribute("center_tilt") ?? 0.5),
          pan_amplitude: Number(child.getAttribute("pan_amplitude") ?? 0.25),
          tilt_amplitude: Number(child.getAttribute("tilt_amplitude") ?? 0.2),
          rate_beats: child.getAttribute("rate_beats")
            ? Number(child.getAttribute("rate_beats"))
            : null,
          speed_hz: child.getAttribute("speed_hz")
            ? Number(child.getAttribute("speed_hz"))
            : null,
          rate_cycles: child.getAttribute("rate_cycles")
            ? Number(child.getAttribute("rate_cycles"))
            : null,
          phase_deg: Number(child.getAttribute("phase_deg") ?? 0),
          phase_spread_deg: Number(child.getAttribute("phase_spread_deg") ?? 0),
          lissajous_ratio_x: Number(
            child.getAttribute("lissajous_ratio_x") ?? 2,
          ),
          lissajous_ratio_y: Number(
            child.getAttribute("lissajous_ratio_y") ?? 3,
          ),
          lissajous_phase_deg: Number(
            child.getAttribute("lissajous_phase_deg") ?? 90,
          ),
          palette_ref: child.getAttribute("palette_ref") ?? null,
          order: (child.getAttribute("order") as OrderRuleStr) ?? null,
        });
      } else if (tag === "Strobe") {
        elements.push({
          kind: "strobe",
          op,
          mode: child.getAttribute("mode") ?? "sync",
          hardware_shutter: child.getAttribute("hardware_shutter") === "true",
          rate_hz: child.getAttribute("rate_hz")
            ? Number(child.getAttribute("rate_hz"))
            : 8,
          rate_beats: child.getAttribute("rate_beats")
            ? Number(child.getAttribute("rate_beats"))
            : null,
          duty: child.getAttribute("duty")
            ? Number(child.getAttribute("duty"))
            : 0.25,
          amplitude: child.getAttribute("amplitude")
            ? Number(child.getAttribute("amplitude"))
            : 1,
          flash_color_hex: child.getAttribute("flash_color") || null,
          order: (child.getAttribute("order") as OrderRuleStr) ?? null,
        });
      } else if (tag === "AudioMeter") {
        elements.push({
          kind: "audio_meter",
          op,
          source: child.getAttribute("source") ?? "bass",
          color_mode: child.getAttribute("color_mode") ?? "classic_vu",
          color_hex: child.getAttribute("color_hex") || null,
          palette_ref: child.getAttribute("palette_ref") || null,
          sensitivity: child.getAttribute("sensitivity")
            ? Number(child.getAttribute("sensitivity"))
            : 1,
          peak_hold: child.getAttribute("peak_hold") !== "false",
          studio_preview: child.getAttribute("studio_preview") === "true",
          order: (child.getAttribute("order") as OrderRuleStr) ?? null,
        });
      } else if (tag === "StepPhaser") {
        const steps = Array.from(child.children)
          .filter((c) => c.tagName === "PhaserStep")
          .map((c) => ({
            width: c.getAttribute("width") ? Number(c.getAttribute("width")) : 1,
            hold: c.getAttribute("hold") ? Number(c.getAttribute("hold")) : 0,
            transition: c.getAttribute("transition") ?? "smooth",
            dimmer: c.getAttribute("dimmer") != null ? Number(c.getAttribute("dimmer")) : null,
            color: c.getAttribute("color") || null,
            pan: c.getAttribute("pan") != null ? Number(c.getAttribute("pan")) : null,
            tilt: c.getAttribute("tilt") != null ? Number(c.getAttribute("tilt")) : null,
            position_palette_ref: c.getAttribute("position_palette_ref") || null,
            zoom: c.getAttribute("zoom") != null ? Number(c.getAttribute("zoom")) : null,
            focus: c.getAttribute("focus") != null ? Number(c.getAttribute("focus")) : null,
            shutter_mode: c.getAttribute("shutter_mode") || null,
            shutter_hz: c.getAttribute("shutter_hz") != null ? Number(c.getAttribute("shutter_hz")) : null,
          }));
        elements.push({
          kind: "step_phaser",
          op,
          rate_beats: child.getAttribute("rate_beats")
            ? Number(child.getAttribute("rate_beats"))
            : 4,
          speed_hz: child.getAttribute("speed_hz")
            ? Number(child.getAttribute("speed_hz"))
            : null,
          rate_cycles: child.getAttribute("rate_cycles")
            ? Number(child.getAttribute("rate_cycles"))
            : null,
          phase_deg: Number(child.getAttribute("phase_deg") ?? 0),
          phase_spread_deg: Number(child.getAttribute("phase_spread_deg") ?? 0),
          order: (child.getAttribute("order") as OrderRuleStr) ?? null,
          steps,
        });
      } else if (tag === "SceneStack") {
        const entries = Array.from(child.children)
          .filter((c) => c.tagName === "Entry")
          .map((c) => ({
            scene_id: c.getAttribute("scene_id") ?? "",
            muted: c.getAttribute("muted") === "true",
            weight: c.getAttribute("weight") != null ? Number(c.getAttribute("weight")) : 1,
          }))
          .filter((e) => e.scene_id.length > 0);
        const ovEl = Array.from(child.children).find(
          (c) => c.tagName === "InlineOverrides",
        );
        const inline_overrides = ovEl ? parseFxElementsXml(ovEl) : [];
        elements.push({
          kind: "scene_stack",
          entries,
          ...(inline_overrides.length > 0 ? { inline_overrides } : {}),
        });
      }
    });
    return elements;
  };

  const fx_library: FxBlockDef[] = [];
  root.querySelectorAll("FxLibrary > FxBlock").forEach((el) => {
    fx_library.push({
      id: el.getAttribute("id") ?? `blk_${fx_library.length + 1}`,
      name: el.getAttribute("name") ?? "FX Block",
      target_group: el.getAttribute("target_group"),
      duration_beats: Number(el.getAttribute("duration_beats") ?? 4),
      duration_sec: el.getAttribute("duration_sec")
        ? Number(el.getAttribute("duration_sec"))
        : null,
      loop_block: el.getAttribute("loop") !== "false",
      elements: parseFxElementsXml(el),
    });
  });

  const scenes: SceneDef[] = [];
  root.querySelectorAll("Scenes > Scene").forEach((el) => {
    const block_refs: string[] = [];
    el.querySelectorAll("BlockRef").forEach((bEl) => {
      const ref = bEl.getAttribute("ref");
      if (ref) block_refs.push(ref);
    });
    const rawUnit = el.getAttribute("duration_unit")?.trim().toLowerCase();
    const duration_unit: DurationUnit =
      rawUnit === "seconds" || rawUnit === "sec" || rawUnit === "s"
        ? "seconds"
        : "beats";
    scenes.push({
      id: el.getAttribute("id") ?? `sc_${scenes.length + 1}`,
      name: el.getAttribute("name") ?? "Scene",
      bank: el.getAttribute("bank"),
      target_group: el.getAttribute("target_group"),
      priority: Number(el.getAttribute("priority") ?? 10),
      fade_in_sec: Number(el.getAttribute("fade_in_sec") ?? 0),
      fade_out_sec: Number(el.getAttribute("fade_out_sec") ?? 0),
      duration_value: Number(el.getAttribute("duration_value") ?? 4),
      duration_unit,
      block_refs,
      timeline_ref: el.getAttribute("timeline_ref") || null,
      flash_mode: el.getAttribute("flash_mode") === "true",
    });
  });

  const timelines: TimelineDef[] = [];
  root.querySelectorAll("Timelines > Timeline").forEach((el) => {
    const tempo_map: TempoPointDef[] = [];
    el.querySelectorAll("TempoMap > Tempo").forEach((tEl) => {
      tempo_map.push({
        at_sec: Number(tEl.getAttribute("at_sec") ?? 0),
        bpm: Number(tEl.getAttribute("bpm") ?? bpm),
      });
    });
    const audioEl = el.querySelector(":scope > AudioTrack");
    const audio_track: AudioTrackDef | null = audioEl
      ? {
          file: audioEl.getAttribute("file") ?? "",
          abs_fallback: audioEl.getAttribute("abs_fallback"),
          sha256: audioEl.getAttribute("sha256"),
          offset_sec: Number(audioEl.getAttribute("offset_sec") ?? 0),
          transient_sensitivity: Number(
            audioEl.getAttribute("transient_sensitivity") ?? 0.65,
          ),
        }
      : null;

    const markers: TimelineMarkerDef[] = [];
    el.querySelectorAll(":scope > Markers > Marker").forEach((mEl) => {
      markers.push({
        id: mEl.getAttribute("id") ?? `m_${markers.length + 1}`,
        time_sec: Math.max(0, Number(mEl.getAttribute("time_sec") ?? 0)),
        label: mEl.getAttribute("label") ?? "Marker",
        color: mEl.getAttribute("color") ?? "#38bdf8",
      });
    });
    markers.sort((a, b) => a.time_sec - b.time_sec);

    const tracks: TrackDef[] = [];
    el.querySelectorAll(":scope > Track").forEach((trkEl) => {
      const clips: ClipDef[] = [];
      trkEl.querySelectorAll(":scope > Clip").forEach((cEl) => {
        const srcDurAttr = cEl.getAttribute("source_duration_sec");
        const srcDurNum = srcDurAttr !== null ? Number(srcDurAttr) : NaN;
        const automation_curves: AutomationCurveDef[] = [];
        cEl.querySelectorAll(":scope > AutomationCurve").forEach((acEl) => {
          const rawTarget = (acEl.getAttribute("target") ?? "speed")
            .trim()
            .toLowerCase();
          const target: AutomationTarget =
            rawTarget === "dimmer" || rawTarget === "opacity" ? "dimmer" : "speed";
          const keyframes: AutomationKeyframeDef[] = [];
          acEl.querySelectorAll(":scope > Keyframe").forEach((kfEl) => {
            const rawInterp = (kfEl.getAttribute("interpolation") ?? "linear")
              .trim()
              .toLowerCase();
            const interpolation: KeyframeInterpolation =
              rawInterp === "ease_in" ||
              rawInterp === "ease_out" ||
              rawInterp === "ease_in_out" ||
              rawInterp === "bezier"
                ? rawInterp
                : "linear";
            const outX = kfEl.getAttribute("out_x");
            const outY = kfEl.getAttribute("out_y");
            const inX = kfEl.getAttribute("in_x");
            const inY = kfEl.getAttribute("in_y");
            keyframes.push({
              time_sec: Math.max(0, Number(kfEl.getAttribute("time_sec") ?? 0)),
              value: Number(kfEl.getAttribute("value") ?? 1),
              interpolation,
              ...(outX !== null && outY !== null
                ? { out_handle: [Number(outX), Number(outY)] as [number, number] }
                : {}),
              ...(inX !== null && inY !== null
                ? { in_handle: [Number(inX), Number(inY)] as [number, number] }
                : {}),
            });
          });
          keyframes.sort((a, b) => a.time_sec - b.time_sec);
          if (keyframes.length > 0) {
            automation_curves.push({ target, keyframes });
          }
        });
        const refSceneAttr = cEl.getAttribute("ref_scene");
        const palOverrideAttr = cEl.getAttribute("palette_override");
        const transitionInNum = Number(cEl.getAttribute("transition_in_sec") ?? 0);
        clips.push({
          ...(refSceneAttr ? { ref_scene: refSceneAttr } : {}),
          ref_block: cEl.getAttribute("ref_block"),
          ...(palOverrideAttr ? { palette_override: palOverrideAttr } : {}),
          start_sec: Number(cEl.getAttribute("start_sec") ?? 0),
          duration_sec: Number(cEl.getAttribute("duration_sec") ?? 1),
          fade_in_sec: Number(cEl.getAttribute("fade_in_sec") ?? 0),
          fade_out_sec: Number(cEl.getAttribute("fade_out_sec") ?? 0),
          ...(Number.isFinite(transitionInNum) && transitionInNum > 1e-6
            ? { transition_in_sec: transitionInNum }
            : {}),
          inline_fx: parseFxElementsXml(cEl),
          audio_file: cEl.getAttribute("audio_file") || null,
          time_stretch: cEl.getAttribute("time_stretch") === "true" ? true : undefined,
          source_duration_sec: Number.isFinite(srcDurNum) ? srcDurNum : undefined,
          ...(automation_curves.length > 0 ? { automation_curves } : {}),
        });
      });
      const rawTrackType = trkEl.getAttribute("track_type");
      const parsedTrackType: TrackType | undefined =
        rawTrackType === "music" ||
        rawTrackType === "effect" ||
        rawTrackType === "color" ||
        rawTrackType === "untyped"
          ? rawTrackType
          : undefined;
      const rawHeightAttr = trkEl.getAttribute("height_px");
      const rawHeightNum = rawHeightAttr !== null ? Number(rawHeightAttr) : NaN;
      const parsedHeightPx = Number.isFinite(rawHeightNum)
        ? Math.round(Math.max(56, Math.min(196, rawHeightNum)))
        : undefined;
      tracks.push({
        id: trkEl.getAttribute("id") ?? `trk_${tracks.length + 1}`,
        name: trkEl.getAttribute("name") ?? "Track",
        track_type: parsedTrackType,
        target_group: trkEl.getAttribute("target_group"),
        ...(parsedHeightPx !== undefined ? { height_px: parsedHeightPx } : {}),
        clips,
      });
    });

    const parseTierLossy = (raw: string | null): EnergyTier => {
      switch ((raw ?? "").trim().toLowerCase()) {
        case "low":
          return "low";
        case "medium":
        case "med":
          return "medium";
        case "high":
          return "high";
        default:
          return "silence";
      }
    };
    const parseSectionLossy = (raw: string | null): SectionKind => {
      switch ((raw ?? "").trim().toLowerCase()) {
        case "verse":
          return "verse";
        case "pre_chorus":
        case "pre-chorus":
        case "prechorus":
          return "pre_chorus";
        case "chorus":
          return "chorus";
        case "build":
          return "build";
        case "fill":
        case "riser":
        case "fill_riser":
        case "fill/riser":
        case "fill / riser":
          return "fill";
        case "drop":
          return "drop";
        case "breakdown":
          return "breakdown";
        case "bridge":
          return "bridge";
        case "solo":
        case "instrumental":
          return "solo";
        case "outro":
          return "outro";
        default:
          return "intro";
      }
    };
    const parseVocabularyLossy = (raw: string | null): SectionVocabulary => {
      switch ((raw ?? "").trim().toLowerCase()) {
        case "song":
        case "band":
        case "pop":
        case "rock":
          return "song";
        default:
          return "electronic";
      }
    };
    const parseBoolAttr = (e: Element, attr: string, fallback: boolean): boolean => {
      const raw = e.getAttribute(attr);
      if (raw === null) return fallback;
      return raw === "true";
    };
    const atEl = el.querySelector(":scope > AutoTimeline");
    let auto_zones: AutoZoneDef[] | undefined;
    let auto_settings: AutoTimelineSettingsDef | null | undefined;
    if (atEl) {
      const zones: AutoZoneDef[] = [];
      atEl.querySelectorAll(":scope > Zone").forEach((zEl, idx) => {
        const startSec = Math.max(0, Number(zEl.getAttribute("start_sec") ?? 0) || 0);
        const endSec = Math.max(startSec, Number(zEl.getAttribute("end_sec") ?? startSec) || startSec);
        const tierOvRaw = zEl.getAttribute("tier_override");
        zones.push({
          id: zEl.getAttribute("id") ?? `z_${idx + 1}`,
          start_sec: startSec,
          end_sec: endSec,
          section: parseSectionLossy(zEl.getAttribute("section")),
          detected_tier: parseTierLossy(zEl.getAttribute("detected_tier")),
          ...(tierOvRaw && tierOvRaw.trim() ? { tier_override: parseTierLossy(tierOvRaw) } : {}),
          user_edited: zEl.getAttribute("user_edited") === "true",
        });
      });
      auto_zones = zones;
      const exclRaw = atEl.getAttribute("excluded_tiers") ?? "";
      const excluded_tiers: EnergyTier[] = exclRaw
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
        .map((s) => parseTierLossy(s));
      const scopeRaw = (atEl.getAttribute("scope") ?? "").trim().toLowerCase();
      const scope: AutoScope = scopeRaw === "loop_region" || scopeRaw === "loop" ? "loop_region" : "full";
      const tmRaw = (atEl.getAttribute("track_mode") ?? "").trim().toLowerCase();
      const track_mode: AutoTrackMode =
        tmRaw === "new_tracks" || tmRaw === "new" ? "new_tracks" : "replace_generated";
      const seedRaw = Number(atEl.getAttribute("seed"));
      const bpbRaw = Number(atEl.getAttribute("beats_per_bar"));
      const pbRaw = Number(atEl.getAttribute("phrase_bars"));
      const densRaw = Number(atEl.getAttribute("accent_density"));
      auto_settings = {
        profile_id: atEl.getAttribute("profile_id") || null,
        seed: Number.isFinite(seedRaw) && seedRaw >= 0 ? Math.floor(seedRaw) : DEFAULT_AUTO_TIMELINE_SETTINGS.seed,
        excluded_tiers,
        scope,
        track_mode,
        beats_per_bar: Number.isFinite(bpbRaw) ? Math.max(2, Math.min(8, Math.round(bpbRaw))) : DEFAULT_AUTO_TIMELINE_SETTINGS.beats_per_bar,
        phrase_bars: pbRaw === 4 || pbRaw === 8 || pbRaw === 16 ? pbRaw : DEFAULT_AUTO_TIMELINE_SETTINGS.phrase_bars,
        color_underlay: parseBoolAttr(atEl, "color_underlay", DEFAULT_AUTO_TIMELINE_SETTINGS.color_underlay),
        role_split: parseBoolAttr(atEl, "role_split", DEFAULT_AUTO_TIMELINE_SETTINGS.role_split),
        generate_markers: parseBoolAttr(atEl, "markers", DEFAULT_AUTO_TIMELINE_SETTINGS.generate_markers),
        automation_curves: parseBoolAttr(atEl, "curves", DEFAULT_AUTO_TIMELINE_SETTINGS.automation_curves),
        accents_enabled: parseBoolAttr(atEl, "accents", DEFAULT_AUTO_TIMELINE_SETTINGS.accents_enabled),
        accent_density: Number.isFinite(densRaw) ? Math.max(0, Math.min(1, densRaw)) : DEFAULT_AUTO_TIMELINE_SETTINGS.accent_density,
        snare_accents: parseBoolAttr(atEl, "snare_accents", DEFAULT_AUTO_TIMELINE_SETTINGS.snare_accents),
        drop_hits: parseBoolAttr(atEl, "drop_hits", DEFAULT_AUTO_TIMELINE_SETTINGS.drop_hits),
        vocabulary: parseVocabularyLossy(atEl.getAttribute("vocabulary")),
      };
    }

    const loopInAttr = el.getAttribute("loop_in_sec");
    const loopOutAttr = el.getAttribute("loop_out_sec");
    const loopInNum = loopInAttr !== null ? Number(loopInAttr) : NaN;
    const loopOutNum = loopOutAttr !== null ? Number(loopOutAttr) : NaN;

    timelines.push({
      id: el.getAttribute("id") ?? `tl_${timelines.length + 1}`,
      name: el.getAttribute("name") ?? "Timeline",
      duration_sec: Number(el.getAttribute("duration_sec") ?? 30),
      grid_offset_sec: Number(el.getAttribute("grid_offset_sec") ?? 0),
      tempo_map,
      audio_track,
      loop_timeline: el.getAttribute("loop_timeline") === "true",
      loop_region_enabled: el.getAttribute("loop_region_enabled") === "true",
      loop_in_sec: Number.isFinite(loopInNum) ? loopInNum : null,
      loop_out_sec: Number.isFinite(loopOutNum) ? loopOutNum : null,
      markers,
      ...(auto_zones ? { auto_zones } : {}),
      ...(auto_settings ? { auto_settings } : {}),
      tracks,
    });
  });

  const bank_colors: Record<string, string> = {};
  root.querySelectorAll("BankColors > BankColor").forEach((el) => {
    const bank = el.getAttribute("bank")?.trim();
    const color = el.getAttribute("color")?.trim();
    if (bank && color) {
      bank_colors[bank] = color;
    }
  });

  const bank_energy_tiers: Record<string, EnergyTier> = {};
  root.querySelectorAll("BankEnergyTiers > BankEnergyTier").forEach((el) => {
    const bank = el.getAttribute("bank")?.trim();
    const tierRaw = el.getAttribute("tier")?.trim().toLowerCase();
    if (
      bank &&
      (tierRaw === "silence" ||
        tierRaw === "low" ||
        tierRaw === "medium" ||
        tierRaw === "high")
    ) {
      bank_energy_tiers[bank] = tierRaw;
    }
  });

  const autopilot_color_banks: string[] = [];
  root.querySelectorAll("AutoPilotColorBanks > Bank").forEach((el) => {
    const name = el.getAttribute("name")?.trim();
    if (name && !autopilot_color_banks.includes(name)) {
      autopilot_color_banks.push(name);
    }
  });

  const key_bindings: Record<string, string> = {};
  root.querySelectorAll("KeyBindings > Binding").forEach((el) => {
    const target = el.getAttribute("target")?.trim();
    const key = el.getAttribute("key")?.trim();
    if (target && key) {
      key_bindings[target] = key;
    }
  });

  const group_mixer_strips: NonNullable<ShowStateDto["group_mixer_strips"]> = {};
  root.querySelectorAll("GroupMixerStrips > Strip").forEach((el) => {
    const group = el.getAttribute("group")?.trim();
    if (!group) return;
    group_mixer_strips[group] = {
      dimmer: Number(el.getAttribute("dimmer") ?? "1") || 0,
      hue_shift_deg: Number(el.getAttribute("hue_shift_deg") ?? "0") || 0,
      saturation: Number(el.getAttribute("saturation") ?? "1") || 1,
      strobe_enabled: el.getAttribute("strobe_enabled") === "true",
      strobe_hz: Number(el.getAttribute("strobe_hz") ?? "6") || 6,
      mode: el.getAttribute("mode")?.trim() || "normal",
    };
  });

  const splitCsvAttr = (raw: string | null): string[] =>
    (raw ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
  const optNumAttr = (el: Element, attr: string): number | null => {
    const raw = el.getAttribute(attr);
    if (raw === null || raw.trim() === "") return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  };
  const energy_profiles: EnergyProfileDef[] = [];
  root.querySelectorAll("EnergyProfiles > Profile").forEach((el) => {
    const id = el.getAttribute("id")?.trim() || `ep_${energy_profiles.length + 1}`;
    const name = el.getAttribute("name")?.trim() || `Profile ${energy_profiles.length + 1}`;
    const prof = createDefaultEnergyProfile(id, name);
    const targetBank = el.getAttribute("target_bank")?.trim();
    if (targetBank) prof.target_bank = targetBank;
    const silThresh = optNumAttr(el, "silence_threshold");
    if (silThresh != null) prof.silence_threshold = silThresh;
    const lowMed = optNumAttr(el, "low_to_med_threshold");
    if (lowMed != null) prof.low_to_med_threshold = lowMed;
    const medHigh = optNumAttr(el, "med_to_high_threshold");
    if (medHigh != null) prof.med_to_high_threshold = medHigh;
    const hyst = optNumAttr(el, "hysteresis");
    if (hyst != null) prof.hysteresis = hyst;
    const att = optNumAttr(el, "attack_sec");
    if (att != null) prof.attack_sec = att;
    const rel = optNumAttr(el, "release_sec");
    if (rel != null) prof.release_sec = rel;
    const agcWin = optNumAttr(el, "agc_window_sec");
    if (agcWin != null) prof.agc_window_sec = agcWin;
    const palFade = optNumAttr(el, "palette_fade_sec");
    if (palFade != null) prof.palette_fade_sec = palFade;
    const fbBpm = optNumAttr(el, "fallback_bpm");
    if (fbBpm != null) prof.fallback_bpm = fbBpm;
    const styleAdapt = optNumAttr(el, "style_adaptation");
    if (styleAdapt != null) prof.style_adaptation = Math.max(0, Math.min(1, styleAdapt));
    prof.preserve_color_scene_ids = splitCsvAttr(el.getAttribute("preserve_color_scene_ids"));
    el.querySelectorAll(":scope > Tier").forEach((tEl) => {
      const tName = (tEl.getAttribute("name") ?? "").trim().toLowerCase();
      const tier: EnergyTier =
        tName === "low" || tName === "medium" || tName === "high" || tName === "silence"
          ? tName
          : tName === "med"
            ? "medium"
            : "silence";
      const kickRaw = tEl.getAttribute("kick_flash_enabled");
      const kickFlash: boolean | null =
        kickRaw === "true" ? true : kickRaw === "false" ? false : null;
      const divNum = optNumAttr(tEl, "kick_flash_divider");
      const rule = {
        scene_ids: splitCsvAttr(tEl.getAttribute("scene_ids")),
        palette_ids: splitCsvAttr(tEl.getAttribute("palette_ids")),
        keep_baked_scene_colors: tEl.getAttribute("keep_baked_scene_colors") === "true",
        effect_rotate_beats: Math.max(0, optNumAttr(tEl, "effect_rotate_beats") ?? 0),
        color_rotate_beats: Math.max(0, optNumAttr(tEl, "color_rotate_beats") ?? 0),
        effect_rotate_auto: tEl.getAttribute("effect_rotate_auto") === "true",
        color_rotate_auto: tEl.getAttribute("color_rotate_auto") === "true",
        speed_multiplier: optNumAttr(tEl, "speed_multiplier"),
        transition_fade_sec: optNumAttr(tEl, "transition_fade_sec"),
        kick_flash_enabled: kickFlash,
        kick_flash_divider: divNum != null ? Math.max(1, Math.min(32, Math.round(divNum))) : 4,
        dimmer_ceiling: optNumAttr(tEl, "dimmer_ceiling"),
      };
      prof[tier] = rule;
    });
    energy_profiles.push(prof);
  });

  const midi_mappings: MidiBindingDef[] = [];
  doc
    .querySelectorAll("MidiMappings > Binding, MidiMappings > MidiBinding")
    .forEach((el) => {
      const kindRaw = (el.getAttribute("kind") || "note").trim().toLowerCase();
      const kind: MidiBindingDef["kind"] =
        kindRaw === "control_change" || kindRaw === "cc"
          ? "control_change"
          : "note";
      const targetType = (el.getAttribute("target_type") || "")
        .trim()
        .toLowerCase();
      const targetRef = (el.getAttribute("target_ref") || "").trim();
      const multRaw = Number.parseFloat(el.getAttribute("multiplier") || "");
      let target: MidiTarget | null = null;
      switch (targetType) {
        case "grand_master":
          target = { type: "grand_master" };
          break;
        case "blackout":
          target = { type: "blackout" };
          break;
        case "tap_tempo":
          target = { type: "tap_tempo" };
          break;
        case "flash_strobe":
          target = { type: "flash_strobe" };
          break;
        case "speed_multiplier":
          target = {
            type: "speed_multiplier",
            multiplier: Number.isFinite(multRaw)
              ? Math.max(0, Math.min(8, multRaw))
              : 1.0,
          };
          break;
        case "speed_freeze":
          target = { type: "speed_freeze" };
          break;
        case "group_dimmer":
          if (targetRef) {
            target = { type: "group_dimmer", group_id: targetRef };
          }
          break;
        case "scene_trigger":
          if (targetRef) {
            target = { type: "scene_trigger", scene_id: targetRef };
          }
          break;
        case "autopilot_toggle":
          target = { type: "autopilot_toggle" };
          break;
        case "autopilot_lock_tier":
          target = { type: "autopilot_lock_tier" };
          break;
        case "autopilot_next_scene":
          target = { type: "autopilot_next_scene" };
          break;
        case "autopilot_next_color":
          target = { type: "autopilot_next_color" };
          break;
        case "midi_bank_prev":
          target = { type: "midi_bank_prev" };
          break;
        case "midi_bank_next":
          target = { type: "midi_bank_next" };
          break;
        case "midi_bank_select": {
          const bk = Number.parseInt(targetRef, 10);
          if (Number.isFinite(bk)) {
            target = { type: "midi_bank_select", bank: Math.max(0, Math.min(7, bk)) };
          }
          break;
        }
        case "hazer_arm":
          if (targetRef) target = { type: "hazer_arm", lane_id: targetRef };
          break;
        case "hazer_burst":
          if (targetRef) target = { type: "hazer_burst", lane_id: targetRef };
          break;
        case "hazer_level":
          if (targetRef) target = { type: "hazer_level", lane_id: targetRef };
          break;
      }
      if (!target) return;
      const chRaw = Number.parseInt(el.getAttribute("channel") || "", 10);
      const channel = Number.isFinite(chRaw)
        ? Math.max(0, Math.min(255, chRaw))
        : 255;
      const numRaw = Number.parseInt(el.getAttribute("number") || "", 10);
      const number = Number.isFinite(numRaw) ? numRaw & 0x7f : 0;
      const bankRaw = el.getAttribute("bank");
      const parsedBank =
        bankRaw !== null && bankRaw !== ""
          ? Number.parseInt(bankRaw, 10)
          : Number.NaN;
      const bank = Number.isFinite(parsedBank)
        ? Math.max(0, Math.min(7, parsedBank))
        : undefined;
      const fbAttr = el.getAttribute("feedback");
      const feedback_enabled = fbAttr === null ? true : fbAttr !== "false";
      const fbOnRaw = Number.parseInt(el.getAttribute("feedback_on") || "", 10);
      const feedback_on_value = Number.isFinite(fbOnRaw) ? fbOnRaw & 0x7f : 127;
      const fbOffRaw = Number.parseInt(el.getAttribute("feedback_off") || "", 10);
      const feedback_off_value = Number.isFinite(fbOffRaw) ? fbOffRaw & 0x7f : 0;
      const fbIdleAttr = el.getAttribute("feedback_idle");
      const fbIdleRaw = fbIdleAttr !== null ? Number.parseInt(fbIdleAttr, 10) : Number.NaN;
      const feedback_idle_value = Number.isFinite(fbIdleRaw) ? fbIdleRaw & 0x7f : undefined;
      const fbChAttr = el.getAttribute("feedback_channel");
      const fbChRaw = fbChAttr !== null ? Number.parseInt(fbChAttr, 10) : Number.NaN;
      const feedback_channel = Number.isFinite(fbChRaw) ? fbChRaw & 0x0f : undefined;
      const rawId = (el.getAttribute("id") || "").trim();
      midi_mappings.push({
        id: rawId || `midi_${midi_mappings.length + 1}`,
        channel,
        kind,
        number,
        target,
        ...(bank !== undefined ? { bank } : {}),
        feedback_enabled,
        feedback_on_value,
        feedback_off_value,
        ...(feedback_idle_value !== undefined ? { feedback_idle_value } : {}),
        ...(feedback_channel !== undefined ? { feedback_channel } : {}),
      });
    });

  const hazer_lanes: HazerLaneDef[] = [];
  doc.querySelectorAll("HazerLanes > HazerLane").forEach((el) => {
    const id = (el.getAttribute("id") || "").trim();
    const name = (el.getAttribute("name") || id || "Hazer").trim();
    const universe = Number.parseInt(el.getAttribute("universe") || "1", 10);
    const output_channel = Number.parseInt(
      el.getAttribute("output_channel") || "0",
      10,
    );
    if (!id || !Number.isFinite(universe) || universe < 1) return;
    if (!Number.isFinite(output_channel) || output_channel < 1 || output_channel > 512) return;
    const fanRaw = Number.parseInt(el.getAttribute("fan_channel") || "", 10);
    const maxDmxRaw = Number.parseInt(el.getAttribute("max_output_dmx") || "255", 10);
    const maxBurstRaw = Number.parseFloat(el.getAttribute("max_burst_sec") || "10");
    const cooldownRaw = Number.parseFloat(el.getAttribute("cooldown_sec") || "0");
    const fixture_id = el.getAttribute("fixture_id")?.trim() || null;
    hazer_lanes.push({
      id,
      name,
      universe,
      output_channel,
      fan_channel:
        Number.isFinite(fanRaw) && fanRaw >= 1 && fanRaw <= 512 ? fanRaw : null,
      max_output_dmx: Number.isFinite(maxDmxRaw)
        ? Math.max(1, Math.min(255, maxDmxRaw))
        : 255,
      max_burst_sec: Number.isFinite(maxBurstRaw)
        ? Math.max(1, Math.min(60, maxBurstRaw))
        : 10,
      cooldown_sec: Number.isFinite(cooldownRaw)
        ? Math.max(0, Math.min(120, cooldownRaw))
        : 0,
      fixture_id,
    });
  });

  return {
    version,
    name,
    bpm,
    read_only_newer_version: false,
    network_outputs: {
      frame_rate_hz: 44,
      adapter: "auto",
      subnet: null,
      offline_fallback: true,
      artsync: true,
      universes: universes.length > 0 ? universes : DEFAULT_UNIVERSES,
    },
    color_palettes,
    dimmer_palettes,
    position_palettes,
    beam_palettes,
    patch,
    groups,
    fx_library,
    scenes,
    timelines,
    bank_colors,
    bank_energy_tiers,
    autopilot_color_banks,
    key_bindings,
    group_mixer_strips,
    midi_mappings,
    energy_profiles,
    hazer_lanes,
  };
}

export interface MissingAudioFileEntry {
  originalKey: string;
  baseName: string;
  timelineIds: string[];
  resolved: boolean;
  resolvedPath?: string;
}

interface AudioFileBytesDto {
  resolved_path: string;
  file_name: string;
  bytes: number[];
}

interface ResolvedAudioMatchDto {
  requested: string;
  resolved_path: string;
  file_name: string;
}

function collectShowAudioRefs(
  timelines: ReadonlyArray<TimelineDef>,
): Array<{ key: string; baseName: string; timelineIds: string[] }> {
  const byKey = new Map<string, { key: string; baseName: string; timelineIds: Set<string> }>();
  const addRef = (raw: string | null | undefined, timelineId: string) => {
    const trimmed = raw?.trim();
    if (!trimmed) return;
    const existing = byKey.get(trimmed);
    if (existing) {
      existing.timelineIds.add(timelineId);
    } else {
      byKey.set(trimmed, {
        key: trimmed,
        baseName: extractAudioFileName(trimmed),
        timelineIds: new Set([timelineId]),
      });
    }
  };
  for (const tl of timelines) {
    addRef(tl.audio_track?.file, tl.id);
    for (const tr of tl.tracks) {
      for (const clip of tr.clips) {
        addRef(clip.audio_file, tl.id);
      }
    }
  }
  return Array.from(byKey.values()).map((entry) => ({
    key: entry.key,
    baseName: entry.baseName,
    timelineIds: Array.from(entry.timelineIds),
  }));
}

function computeSimUsbDmxBindings(
  universes: UniverseConfig[],
  devices: UsbDmxDeviceInfo[],
  preferredSerial: string | null,
  preferredPort: string | null,
  outputEnabled: boolean,
): UsbDmxBindingStatus[] {
  const usbUnis = universes.filter((u) => u.protocol.protocol === "usb_dmx");
  if (usbUnis.length === 0) return [];

  const claimedByPort = new Map<
    string,
    { profile: UsbDmxProfile; ports: Array<{ uid: number; portIndex: number }> }
  >();
  const outcomes = new Map<
    number,
    | { kind: "assigned"; dev: UsbDmxDeviceInfo }
    | { kind: "conflict"; dev: UsbDmxDeviceInfo; error: string }
    | { kind: "unresolved" }
  >();

  const canClaim = (
    portName: string,
    profile: UsbDmxProfile,
    portIndex: number,
  ): boolean => {
    const cur = claimedByPort.get(portName);
    if (!cur) return true;
    return (
      cur.profile === "enttec_pro" &&
      profile === "enttec_pro" &&
      !cur.ports.some((p) => p.portIndex === portIndex)
    );
  };

  const claim = (
    portName: string,
    profile: UsbDmxProfile,
    uid: number,
    portIndex: number,
  ) => {
    const cur = claimedByPort.get(portName);
    if (cur) {
      cur.ports.push({ uid, portIndex });
    } else {
      claimedByPort.set(portName, { profile, ports: [{ uid, portIndex }] });
    }
  };

  for (const u of usbUnis) {
    if (u.protocol.protocol !== "usb_dmx") continue;
    const proto = u.protocol;
    const portIndex = proto.port_index ?? 1;
    const isExplicit = Boolean(proto.device_serial || proto.port_name);
    if (!isExplicit) continue;

    const matched =
      (proto.device_serial &&
        devices.find(
          (d) =>
            d.serial_number?.toLowerCase() ===
            proto.device_serial?.toLowerCase(),
        )) ||
      (proto.port_name &&
        devices.find(
          (d) => d.port_name.toLowerCase() === proto.port_name?.toLowerCase(),
        )) ||
      null;
    if (!matched) {
      outcomes.set(u.id, { kind: "unresolved" });
    } else if (canClaim(matched.port_name, proto.profile, portIndex)) {
      claim(matched.port_name, proto.profile, u.id, portIndex);
      outcomes.set(u.id, { kind: "assigned", dev: matched });
    } else {
      const ownerUid =
        claimedByPort.get(matched.port_name)?.ports[0]?.uid ?? 1;
      outcomes.set(u.id, {
        kind: "conflict",
        dev: matched,
        error: `USB-DMX port conflict on ${matched.port_name}: output already claimed by Universe ${ownerUid}`,
      });
    }
  }

  for (const u of usbUnis) {
    if (u.protocol.protocol !== "usb_dmx") continue;
    const proto = u.protocol;
    if (proto.device_serial || proto.port_name) continue;
    const portIndex = proto.port_index ?? 1;
    const avail = devices.filter((d) =>
      canClaim(d.port_name, proto.profile, portIndex),
    );
    const matched =
      (preferredSerial &&
        avail.find(
          (d) =>
            d.serial_number?.toLowerCase() === preferredSerial.toLowerCase(),
        )) ||
      (preferredPort &&
        avail.find(
          (d) => d.port_name.toLowerCase() === preferredPort.toLowerCase(),
        )) ||
      avail.find(
        (d) => d.is_known_dmx_usb && d.suggested_profile === proto.profile,
      ) ||
      avail.find((d) => d.is_known_dmx_usb) ||
      avail[0] ||
      null;
    if (matched) {
      claim(matched.port_name, proto.profile, u.id, portIndex);
      outcomes.set(u.id, { kind: "assigned", dev: matched });
    } else {
      outcomes.set(u.id, { kind: "unresolved" });
    }
  }

  return usbUnis.map((u) => {
    if (u.protocol.protocol !== "usb_dmx") {
      throw new Error("unreachable");
    }
    const proto = u.protocol;
    const out = outcomes.get(u.id) ?? { kind: "unresolved" as const };
    if (out.kind === "assigned") {
      return {
        universe_id: u.id,
        profile: proto.profile,
        port_index: proto.port_index ?? 1,
        configured_serial: proto.device_serial ?? null,
        configured_port: proto.port_name ?? null,
        resolved_port: out.dev.port_name,
        resolved_serial: out.dev.serial_number ?? null,
        state: outputEnabled ? "connected" : "paused",
        last_error: null,
      };
    }
    if (out.kind === "conflict") {
      return {
        universe_id: u.id,
        profile: proto.profile,
        port_index: proto.port_index ?? 1,
        configured_serial: proto.device_serial ?? null,
        configured_port: proto.port_name ?? null,
        resolved_port: out.dev.port_name,
        resolved_serial: out.dev.serial_number ?? null,
        state: "error",
        last_error: out.error,
      };
    }
    return {
      universe_id: u.id,
      profile: proto.profile,
      port_index: proto.port_index ?? 1,
      configured_serial: proto.device_serial ?? null,
      configured_port: proto.port_name ?? null,
      resolved_port: null,
      resolved_serial: null,
      state: "disconnected",
      last_error: null,
    };
  });
}

export interface TaktStoreState {
  activeTab: WorkspaceTab;
  selectedUniverseId: number;
  universes: UniverseConfig[];
  dmxByUniverse: Record<number, Uint8Array>;
  parkedChannels: Record<string, number>;
  blackout: boolean;
  grandMaster: number;
  displayFormat: DisplayFormat;
  adapterSelection: AdapterSelection;
  interfaces: NetworkInterfaceInfo[];
  isOffline: boolean;
  lastNetworkError: string | null;
  usbDmxDevices: UsbDmxDeviceInfo[];
  usbDmxBindings: UsbDmxBindingStatus[];
  lastUsbDmxError: string | null;
  preferredUsbDmxSerial: string | null;
  preferredUsbDmxPort: string | null;
  discoveryAvailable: boolean;
  activeInterface: NetworkInterfaceInfo | null;
  discoveredNodes: TrackedArtNetNode[];
  telemetry: TelemetrySummary;
  jitterSamplesUs: number[];
  histogramOpen: boolean;
  selectedChannel: number | null;
  connectedMode: "tauri" | "simulation";
  fixtureSummaries: FixtureSummary[];
  fixtureDetailsCache: Record<string, FixtureDetail>;
  selectedFixtureId: string | null;
  favoriteFixtureIds: string[];
  patchHandoffPreset: PatchHandoffPreset | null;

  showState: ShowStateDto;
  liveLayers: SmartControlLayer[];
  activeScenes: ActiveSceneInstance[];
  liveBpm: number;
  tapSyncMode: TapSyncMode;
  beatPhase: number;
  beatIndex: number;
  beatAnchorValue: number;
  beatAnchorPerfMs: number;
  speedMultiplier: number;
  speedFrozen: boolean;
  flashStrobeActive: boolean;
  liveFadeOverrideSec: number | null;
  quickColorOverrideHex: string | null;
  fohShowLock: boolean;
  groupDimmerOverrides: Record<string, number>;
  midiStatus: MidiDeviceStatus;
  midiLearnTarget: MidiTarget | null;
  liveAudioConfig: LiveAudioConfig;
  liveAudioMetrics: LiveAudioMetrics;
  liveAudioLastError: string | null;
  audioInputDevices: AudioInputDeviceInfo[];
  externalSync: ExternalSyncStatus;
  autopilotStatus: EnergyAutoPilotStatus;
  liveIoSubTab: "midi" | "audio" | "autopilot" | "sync" | "hazer" | "moving_heads";
  discoveredRdmDevices: RdmDeviceInfo[];
  livePositionOverrides: Record<string, LivePositionOverride>;
  liveBeamOverrides: Record<string, LiveBeamOverride>;
  hazerRuntime: Record<string, HazerLaneRuntimeDto>;
  waveformRenderMode: WaveformRenderMode;
  shortcutsModalOpen: boolean;
  localApiStatus: LocalApiStatusDto;
  mcpClientConfigs: McpClientConfigsBundleDto | null;
  automationModalOpen: boolean;
  releaseCheckModalOpen: boolean;
  settingsModalOpen: boolean;
  settingsModalTab: SettingsTabId;
  uiScalePct: number;
  showHelpTooltips: boolean;
  studioBlindMode: boolean;
  autoCheckReleasesOnStartup: boolean;
  releaseCheckStatus: ReleaseCheckState;
  lastBundleActivity: LastBundleActivity | null;
  fixtureLibraryRevision: number;
  activeTimelineId: string | null;
  timelinePlaying: boolean;
  timelinePlayheadSec: number;
  timelinePlayheadAnchorMs: number;
  latencyOffsetMs: number;
  _simTimelineAnchorTSec: number;
  audioAnalysisByTimeline: Record<string, AudioAnalysisResult>;
  audioAnalysisByClipKey: Record<string, AudioAnalysisResult>;
  trackEnergyByTimeline: Record<string, TrackEnergyAnalysis>;
  autoTimelineBusy: boolean;
  autoTimelineReport: AutoTimelineReport | null;
  timelineShowEnergyOverlay: boolean;
  selectedTimelineClip: { trackId: string; clipIndex: number } | null;
  selectedTimelineTransition: { trackId: string; clipIndex: number } | null;
  timelineTimeUnit: "beats" | "seconds";
  timelineSensitivity: number;
  timelineShowTransients: boolean;
  timelineAutomationDrawerOpen: boolean;
  timelineAutoPanelOpen: boolean;
  timelineAutomationTarget: AutomationTarget;
  timelineProjectTransients: boolean;
  timelineShowBeats: boolean;
  timelineShowKicks: boolean;
  timelineShowSnares: boolean;
  compiledCells: CompiledCell[];
  cellPreviewRgbd: Uint8Array;
  canUndo: boolean;
  canRedo: boolean;
  rolloverEnabled: boolean;
  patchToast: string | null;
  crossProtocolWarning: boolean;
  selectedFixtureInstanceId: string | null;
  selectedFixtureIds: string[];
  sceneBanks: string[];
  stackableBanks: Record<string, boolean>;
  bankColors: Record<string, string>;
  bankEnergyTiers: Record<string, EnergyTier>;
  autopilotColorBanks: string[];
  focusedPatchUniverse: number;
  outputEnabled: boolean;
  showRevision: number;
  savedRevision: number;
  isDirty: boolean;
  _savedShowJson: string | null;
  identifiedFixtureId: string | null;
  autosaveEnabled: boolean;
  hasAutosaveRecovery: boolean;
  projectLoadNonce: number;
  closePromptOpen: boolean;
  pendingUnsavedAction: PendingUnsavedAction | null;
  currentProjectPath: string | null;
  recentProjects: RecentProjectEntry[];
  studioLayout: StudioLayoutState;
  gizmoAutoFit: boolean;
  shaderGizmoActive: boolean;
  lastAutoGizmoBlockId: string | null;
  studioOutputMode: StudioOutputMode;
  studioSubMode: StudioSubMode;
  selectedSceneId: string | null;
  multiSelectedSceneIds: string[];
  bankDefaultFades: Record<string, BankDefaultFade>;
  flashSceneIds: Record<string, boolean>;
  groupMixerStrips: Record<string, GroupMixerStripState>;
  mappingOverlayMode: MappingOverlayMode;
  selectedMappingTarget: string | null;
  keyBindings: Record<string, string>;
  midiBindings: Record<string, string>;
  selectedCellIndices: number[];
  activeGroupFilterId: string;
  canvasOrderRule: OrderRuleStr;
  activeShaderGizmoBlockId: string | null;
  draggingSceneId: string | null;
  _simUndo: SimUndoEntry[];
  _simRedo: SimUndoEntry[];
  _simNextSeq: number;
  _simSceneSeq: number;
  _simBeatClock: BeatClockAnchor;
  _simTapHistory: number[];

  setActiveTab: (tab: WorkspaceTab) => void;
  applyBinaryFrame: (buffer: ArrayBuffer) => void;
  applyEngineSnapshot: (snapshot: EngineSnapshotDto) => void;
  applyShowSnapshot: (
    snapshot: ShowSnapshotDto,
    options?: { markClean?: boolean; replaceBanks?: boolean },
  ) => void;
  ensureFixtureDetailsLoaded: (profiles: string[]) => Promise<void>;
  setClosePromptOpen: (open: boolean) => void;
  markShowSaved: () => void;
  requestProjectAction: (action: PendingUnsavedAction) => Promise<void>;
  confirmUnsavedAction: (saveFirst: boolean) => Promise<boolean>;
  cancelUnsavedAction: () => void;
  newProject: () => Promise<void>;
  closeProject: () => Promise<void>;
  openProjectFromFile: () => Promise<"opened" | "cancelled" | "unsupported">;
  openRecentProject: (path: string) => Promise<boolean>;
  loadRecentProjects: () => Promise<void>;
  saveProjectToFile: () => Promise<boolean>;
  saveProjectAsFile: () => Promise<boolean>;
  setAutomationModalOpen: (open: boolean) => void;
  setReleaseCheckModalOpen: (open: boolean) => void;
  openSettingsModal: (tab?: SettingsTabId) => void;
  closeSettingsModal: () => void;
  setSettingsModalTab: (tab: SettingsTabId) => void;
  setUiScalePct: (pct: number) => void;
  stepUiScalePct: (delta: number) => void;
  setShowHelpTooltips: (enabled: boolean) => void;
  setStudioBlindMode: (enabled: boolean) => void;
  setAutoCheckReleasesOnStartup: (enabled: boolean) => void;
  checkForNewRelease: (options?: { silent?: boolean }) => Promise<ReleaseCheckState>;
  openReleasesPage: (url?: string) => Promise<boolean>;
  refreshLocalApiStatus: () => Promise<void>;
  configureLocalApi: (config: LocalApiConfigDto) => Promise<LocalApiStatusDto | null>;
  exportShowBundle: () => Promise<BundleExportResponseDto | null>;
  importShowBundle: () => Promise<BundleImportResponseDto | null>;
  setStudioLayout: (patch: Partial<StudioLayoutState>) => void;
  resetStudioLayout: () => void;
  setGizmoAutoFit: (enabled: boolean) => void;
  setShaderGizmoActive: (active: boolean) => void;
  setLastAutoGizmoBlockId: (blockId: string | null) => void;
  setSelectedUniverse: (universeId: number) => void;
  setDisplayFormat: (format: DisplayFormat) => void;
  selectChannel: (channel: number | null) => void;
  setChannelPark: (
    universe: number,
    channel: number,
    value: number | null,
  ) => Promise<void>;
  clearAllParked: (universe?: number) => Promise<void>;
  setBlackout: (active: boolean) => Promise<void>;
  setGrandMaster: (value: number) => Promise<void>;
  setNetworkAdapter: (selection: AdapterSelection) => Promise<void>;
  setOutputEnabled: (enabled: boolean) => Promise<void>;
  configureUniverse: (config: UniverseConfig) => Promise<void>;
  refreshUsbDmxDevices: () => Promise<UsbDmxDeviceInfo[]>;
  setPreferredUsbDmxDevice: (
    serial: string | null,
    port: string | null,
  ) => Promise<void>;
  toggleHistogram: () => void;
  refreshSnapshot: () => Promise<void>;
  initEngineConnection: () => () => void;
  loadFixtures: () => Promise<void>;
  selectFixture: (id: string | null) => Promise<FixtureDetail | null>;
  searchFixtureDatabase: (
    query: CatalogSearchQuery,
  ) => Promise<CatalogSearchResult>;
  getFixtureProfile: (id: string) => Promise<FixtureDetail | null>;
  cloneFixtureFromDatabase: (
    sourceId: string,
    opts?: { slug?: string; newName?: string },
  ) => Promise<FixtureDetail | null>;
  importFixtureFile: (
    fileName: string,
    bytes: Uint8Array,
    slugOverride?: string,
  ) => Promise<ImportedFixtureDto | null>;
  listCreatorTemplates: () => Promise<CreatorTemplateInfo[]>;
  getCreatorTemplateSpec: (templateId: string) => Promise<FixtureCreatorSpec>;
  parseFixtureCreatorSpec: (
    idOrJson: string,
  ) => Promise<FixtureCreatorSpec | null>;
  compileFixtureCreatorSpec: (
    spec: FixtureCreatorSpec,
  ) => Promise<CompiledCreatorFixture>;
  saveFixtureCreatorSpec: (
    slug: string,
    spec: FixtureCreatorSpec,
  ) => Promise<
    | { ok: true; detail: FixtureDetail }
    | { ok: false; issues: SchemaValidationIssue[] }
  >;
  toggleFavoriteFixture: (id: string) => void;
  inspectFixtureInLibrary: (profileId: string) => void;
  handoffFixtureToPatch: (preset: PatchHandoffPreset) => void;
  clearPatchHandoffPreset: () => void;
  validateFixtureJson: (rawJson: string) => Promise<FixtureValidationResult>;
  saveUserFixture: (
    slug: string,
    rawJson: string,
  ) => Promise<
    | { ok: true; detail: FixtureDetail }
    | { ok: false; issues: SchemaValidationIssue[] }
  >;
  deleteUserFixture: (id: string) => Promise<void>;
  loadShowSnapshot: (options?: {
    markClean?: boolean;
    replaceBanks?: boolean;
  }) => Promise<void>;
  patchFixtures: (
    profileId: string,
    modeName: string,
    namePrefix: string,
    count: number,
    universe: number,
    address: number,
  ) => Promise<void>;
  moveFixturePatch: (
    fixtureId: string,
    universe: number,
    address: number,
  ) => Promise<void>;
  changeFixtureMode: (
    fixtureId: string,
    mode: string,
    strategy?: ModeSwitchStrategy,
    rolloverSplit?: boolean,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  unpatchFixture: (fixtureId: string) => Promise<void>;
  batchUnpatchFixtures: (fixtureIds: string[]) => Promise<void>;
  batchUpdateFixtureRoles: (
    fixtureIds: string[],
    role: FixtureRole | null,
  ) => Promise<void>;
  batchUpdateFixtureCalibration: (
    fixtureIds: string[],
    calibration: FixtureCalibration,
  ) => Promise<void>;
  renameFixture: (fixtureId: string, name: string) => Promise<void>;
  batchUpdateFixtureGridPos: (
    updates: Array<[string, GridPos]>,
  ) => Promise<void>;
  updateFixtureGridPos: (
    fixtureId: string,
    gridPos: GridPos,
    coalesceKey?: string,
  ) => Promise<void>;
  updateFixtureCalibration: (
    fixtureId: string,
    calibration: FixtureCalibration,
    coalesceKey?: string,
  ) => Promise<void>;
  updateFixtureStageBounds: (
    fixtureId: string,
    stageBounds: StageBounds,
    coalesceKey?: string,
  ) => Promise<void>;
  updateFixtureRole: (
    fixtureId: string,
    role: FixtureRole | null,
  ) => Promise<void>;
  autoDetectFixtureRoles: (overwriteExisting?: boolean) => Promise<void>;
  setRolloverEnabled: (enabled: boolean) => Promise<void>;
  markUniverseReviewed: (universeId: number) => Promise<void>;
  undoShow: () => Promise<void>;
  redoShow: () => Promise<void>;
  exportShowXml: () => Promise<string>;
  importShowXml: (
    xmlStr: string,
    fileHandle?: ProjectFileHandle | null,
  ) => Promise<void>;
  missingAudioFiles: MissingAudioFileEntry[];
  missingAudioModalOpen: boolean;
  missingFixtures: MissingFixtureItem[];
  missingFixtureModalOpen: boolean;
  dismissMissingFixtureModal: () => void;
  importMissingFixtureJson: (
    profileId: string,
    rawJson: string,
  ) => Promise<{ ok: boolean; message: string }>;
  remapMissingFixture: (
    oldProfile: string,
    oldMode: string,
    newProfile: string,
    newMode: string,
  ) => Promise<{ ok: boolean; message: string }>;
  removeMissingFixtureInstances: (fixtureIds: string[]) => Promise<void>;
  checkShowAudioFiles: () => Promise<MissingAudioFileEntry[]>;
  pickNativeAudioFile: (title?: string) => Promise<string | null>;
  pickNativeAudioFolder: (title?: string) => Promise<string | null>;
  loadAudioFileFromPath: (
    filePath: string,
    sensitivity?: number,
  ) => Promise<{
    asset: DecodedAudioAsset;
    analysis: AudioAnalysisResult;
    resolvedPath: string;
  }>;
  relinkMissingAudioWithFile: (
    originalKey: string,
    file: File,
  ) => Promise<void>;
  relinkMissingAudioWithPath: (
    originalKey: string,
    filePath: string,
  ) => Promise<{ ok: boolean; message: string }>;
  relinkMissingAudioFromFolderFiles: (files: File[]) => Promise<number>;
  relinkMissingAudioFromFolderPath: (
    folderPath: string,
  ) => Promise<{ matched: number; message: string }>;
  dismissMissingAudioModal: () => void;
  upsertColorPalette: (palette: ColorPaletteDef) => Promise<void>;
  deleteColorPalette: (id: string) => Promise<void>;
  upsertDimmerPalette: (palette: DimmerPaletteDef) => Promise<void>;
  deleteDimmerPalette: (id: string) => Promise<void>;
  upsertPositionPalette: (palette: PositionPaletteDef) => Promise<void>;
  deletePositionPalette: (id: string) => Promise<void>;
  upsertBeamPalette: (palette: BeamPaletteDef) => Promise<void>;
  deleteBeamPalette: (id: string) => Promise<void>;
  setLivePositionOverride: (target: string, pan: number, tilt: number) => Promise<void>;
  clearLivePositionOverride: (target?: string | null) => Promise<void>;
  setLiveBeamOverride: (target: string, beam: LiveBeamOverride) => Promise<void>;
  clearLiveBeamOverride: (target?: string | null) => Promise<void>;
  rdmDiscover: (options?: { net?: number; addresses?: number[]; targetIp?: string }) => Promise<void>;
  rdmSetDmxAddress: (uid: string, dmxAddress: number) => Promise<void>;
  rdmSetPersonality: (uid: string, personality: number) => Promise<void>;
  rdmSetIdentify: (uid: string, identify: boolean) => Promise<void>;
  upsertGroup: (group: FixtureGroupDef) => Promise<void>;
  deleteGroup: (id: string) => Promise<void>;
  setLiveLayers: (layers: SmartControlLayer[]) => Promise<void>;
  upsertFxBlock: (block: FxBlockDef, coalesceKey?: string) => Promise<void>;
  deleteFxBlock: (id: string) => Promise<void>;
  upsertScene: (scene: SceneDef) => Promise<void>;
  deleteScene: (id: string) => Promise<void>;
  triggerScene: (sceneId: string, tSec?: number) => Promise<void>;
  releaseScene: (sceneId: string, tSec?: number) => Promise<void>;
  releaseAllScenes: (tSec?: number) => Promise<void>;
  setLiveBpm: (bpm: number, tSec?: number) => Promise<void>;
  tapTempo: (tSec?: number) => Promise<void>;
  setTapSyncMode: (mode: TapSyncMode) => Promise<void>;
  syncTap: (tSec?: number) => Promise<void>;
  setSpeedMultiplier: (multiplier: number, tSec?: number) => Promise<void>;
  setSpeedFrozen: (frozen: boolean, tSec?: number) => Promise<void>;
  setFlashStrobe: (active: boolean) => Promise<void>;
  setGroupDimmerOverride: (groupId: string, value: number | null) => Promise<void>;
  refreshMidiPorts: () => Promise<void>;
  connectMidiInput: (portName: string | null) => Promise<void>;
  connectMidiOutput: (portName: string | null) => Promise<void>;
  setMidiLearnTarget: (target: MidiTarget | null) => Promise<void>;
  upsertMidiBinding: (binding: MidiBindingDef) => Promise<void>;
  deleteMidiBinding: (bindingId: string) => Promise<void>;
  simulateMidiEvent: (event: MidiEvent, tSec?: number) => Promise<void>;
  refreshAudioInputDevices: () => Promise<void>;
  configureLiveAudio: (config: Partial<LiveAudioConfig>) => Promise<void>;
  upsertEnergyProfile: (profile: EnergyProfileDef) => Promise<void>;
  deleteEnergyProfile: (profileId: string) => Promise<void>;
  configureEnergyAutoPilot: (
    config: Partial<EnergyAutoPilotConfig>,
  ) => Promise<void>;
  triggerAutoPilotNext: (kind: AutoPilotNextKind) => Promise<void>;
  promoteAutoPilotScene: (sceneId: string) => Promise<void>;
  setLiveFadeOverride: (fadeSec: number | null) => Promise<void>;
  setQuickColorOverride: (hex: string | null) => Promise<void>;
  setFohShowLock: (locked: boolean) => void;
  setExternalSyncSource: (source: ExternalSyncSource) => Promise<void>;
  setLiveIoSubTab: (tab: "midi" | "audio" | "autopilot" | "sync" | "hazer" | "moving_heads") => void;
  applyMidiPreset: (presetId: MidiControllerPresetId, replaceExisting?: boolean) => Promise<void>;
  setMidiBank: (bank: number) => Promise<void>;
  setMidiSoftTakeover: (enabled: boolean) => Promise<void>;
  upsertHazerLane: (lane: HazerLaneDef) => Promise<void>;
  deleteHazerLane: (laneId: string) => Promise<void>;
  setHazerArmed: (laneId: string, armed: boolean) => Promise<void>;
  setHazerLevels: (laneId: string, outputLevel?: number | null, fanLevel?: number | null) => Promise<void>;
  triggerHazerBurst: (laneId: string, durationSec?: number, level?: number) => Promise<void>;
  stopHazerBurst: (laneId: string) => Promise<void>;
  disarmAllHazers: () => Promise<void>;
  setWaveformRenderMode: (mode: WaveformRenderMode) => void;
  cycleWaveformRenderMode: () => void;
  setShortcutsModalOpen: (open: boolean) => void;
  upsertTimeline: (timeline: TimelineDef, coalesceKey?: string) => Promise<void>;
  deleteTimeline: (id: string) => Promise<void>;
  setTimelineTransport: (
    timelineId: string | null,
    playing: boolean,
    playheadSec?: number,
    tSec?: number,
  ) => Promise<void>;
  setLatencyOffsetMs: (offsetMs: number) => Promise<void>;
  analyzeTimelineAudio: (
    timelineId: string,
    wavPath?: string,
    bpmHint?: number,
    durationSec?: number,
    sensitivity?: number,
  ) => Promise<AudioAnalysisResult>;
  setClipAudioAnalysis: (
    clipKey: string,
    result: AudioAnalysisResult,
    timelineId?: string,
  ) => void;
  createTimelineSceneInBank: (
    bank: string | null,
    name?: string,
  ) => Promise<SceneDef>;
  convertSceneToTimeline: (sceneId: string) => Promise<string | null>;
  setSelectedTimelineClip: (
    clip: { trackId: string; clipIndex: number } | null,
  ) => void;
  setSelectedTimelineTransition: (
    transition: { trackId: string; clipIndex: number } | null,
  ) => void;
  setTimelineTimeUnit: (unit: "beats" | "seconds") => void;
  setTimelineSensitivity: (sens: number) => void;
  setTimelineShowTransients: (enabled: boolean) => void;
  setTimelineAutomationDrawerOpen: (open: boolean) => void;
  setTimelineAutoPanelOpen: (open: boolean) => void;
  setTimelineAutomationTarget: (target: AutomationTarget) => void;
  setTimelineProjectTransients: (enabled: boolean) => void;
  setTimelineShowBeats: (enabled: boolean) => void;
  setTimelineShowKicks: (enabled: boolean) => void;
  setTimelineShowSnares: (enabled: boolean) => void;
  setTimelineShowEnergyOverlay: (enabled: boolean) => void;
  analyzeTrackEnergy: (
    timelineId: string,
    audioKey?: string,
  ) => Promise<TrackEnergyAnalysis | null>;
  detectAutoZones: (timelineId: string) => Promise<AutoZoneDef[]>;
  updateAutoZones: (
    timelineId: string,
    zones: AutoZoneDef[],
    coalesceKey?: string,
  ) => Promise<void>;
  updateAutoTimelineSettings: (
    timelineId: string,
    patch: Partial<AutoTimelineSettingsDef>,
    coalesceKey?: string,
  ) => Promise<void>;
  applyBeatGridCorrection: (
    timelineId: string,
    opts: { bpm: number; gridOffsetSec: number },
  ) => Promise<void>;
  generateAutoTimeline: (
    timelineId: string,
  ) => Promise<AutoTimelineReport | null>;
  resolveSplitFixtures: () => Promise<void>;
  selectFixtureInstance: (id: string | null) => void;
  setFocusedPatchUniverse: (universeId: number) => void;
  setStudioOutputMode: (mode: StudioOutputMode) => void;
  setStudioSubMode: (mode: StudioSubMode) => void;
  selectSceneForEdit: (sceneId: string | null, multiSelect?: boolean) => void;
  setBankDefaultFade: (
    bank: string,
    fadeInSec: number,
    fadeOutSec: number,
  ) => void;
  createQuickSceneInBank: (
    bank: string | null,
    presetMode?: "color" | "color_anim" | "effect",
  ) => Promise<SceneDef>;
  createSceneBank: (bankName: string) => void;
  reorderSceneBanks: (fromBank: string, toBank: string) => void;
  renameSceneBank: (oldName: string, newName: string) => Promise<void>;
  deleteSceneBank: (bankName: string) => Promise<void>;
  toggleBankStackable: (bankName: string) => void;
  setBankColor: (bankName: string, color: string | null) => void;
  setBankEnergyTier: (bankName: string, tier: EnergyTier | null) => void;
  setBankAutoPilotRole: (
    bankName: string,
    role: BankAutoPilotRole | null,
  ) => void;
  releaseBankScenes: (bankName: string, tSec?: number) => Promise<void>;
  toggleSelectFixtureInstance: (id: string, additive?: boolean) => void;
  setSelectedFixtureIds: (ids: string[]) => void;
  createGroupFromSelectedFixtures: (groupName: string) => Promise<void>;
  duplicateScene: (sceneId: string) => Promise<SceneDef | null>;
  batchUpdateSelectedScenes: (patch: {
    fade_in_sec?: number;
    fade_out_sec?: number;
    priority?: number;
    bank?: string | null;
  }) => Promise<void>;
  toggleSceneFlashMode: (sceneId: string) => void;
  makeFxBlockUniqueForScene: (
    sceneId: string,
    blockId: string,
  ) => Promise<FxBlockDef | null>;
  updateGroupMixerStrip: (
    groupId: string,
    patch: Partial<GroupMixerStripState>,
  ) => void;
  captureLiveSnapshotToScene: (
    name?: string,
    bank?: string | null,
  ) => Promise<SceneDef>;
  setMappingOverlayMode: (mode: MappingOverlayMode) => void;
  setSelectedMappingTarget: (targetId: string | null) => void;
  bindKeyToTarget: (targetId: string, key: string) => void;
  bindMidiToTarget: (targetId: string, midiLabel: string) => void;
  applyCellSelectionPattern: (
    pattern: CellSelectionPattern,
    groupFilterId?: string,
  ) => void;
  setSelectedCellIndices: (indices: number[]) => void;
  toggleCellSelection: (cellIndex: number, additive?: boolean) => void;
  clearSelections: () => void;
  setActiveGroupFilterId: (groupId: string) => void;
  setCanvasOrderRule: (rule: OrderRuleStr) => void;
  setActiveShaderGizmoBlockId: (blockId: string | null) => void;
  setDraggingSceneId: (sceneId: string | null) => void;
  setIdentifiedFixture: (fixtureId: string | null) => Promise<void>;
  setAutosaveEnabled: (enabled: boolean) => Promise<void>;
  checkAutosaveRecovery: () => Promise<void>;
  recoverAutosave: () => Promise<void>;
  discardAutosave: () => Promise<void>;
  dismissToast: () => void;
  resetForTest: () => void;
}

export type ProjectFileHandle = {
  getFile?: () => Promise<{ text: () => Promise<string> }>;
  queryPermission?: (descriptor?: {
    mode?: "read" | "readwrite";
  }) => Promise<string>;
  requestPermission?: (descriptor?: {
    mode?: "read" | "readwrite";
  }) => Promise<string>;
  createWritable: () => Promise<{
    write: (data: string) => Promise<void>;
    close: () => Promise<void>;
    abort?: () => Promise<void>;
  }>;
};

let savedProjectFileHandle: ProjectFileHandle | null = null;
let energyProfileSaveSeq = 0;
let flashStrobeRequestSeq = 0;

const AUDIO_SEARCH_DIRS_STORAGE_KEY = "taktlight_audio_search_dirs";
const MAX_AUDIO_SEARCH_DIRS = 12;

function extractParentDir(filePath: string | null | undefined): string | null {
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

function loadAudioSearchDirsFromStorage(): string[] {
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

function rememberAudioSearchDir(dirPath: string | null | undefined): void {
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

async function readAudioBytesFromTauriPath(filePath: string): Promise<{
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

async function invokeSafe<T>(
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

let lastSnapshotPollFailed = false;

export const useTaktStore = create<TaktStoreState>((set, get) => ({
  ...createInitialState(),

  setActiveTab: (tab) =>
    set((state) => {
      if (tab === "timeline") {
        const tlScene = state.showState.scenes.find((s) => Boolean(s.timeline_ref));
        return {
          activeTab: "studio",
          studioSubMode: "builder",
          ...(tlScene
            ? {
                selectedSceneId: tlScene.id,
                multiSelectedSceneIds: [tlScene.id],
                activeTimelineId: tlScene.timeline_ref ?? state.activeTimelineId,
              }
            : {}),
        };
      }
      return {
        activeTab: tab,
        studioSubMode:
          state.studioSubMode === "timeline" &&
          (tab === "studio" || tab === "scenes" || tab === "grid" || tab === "palettes")
            ? "builder"
            : state.studioSubMode,
      };
    }),

  applyBinaryFrame: (buffer) => {
    const decoded = decodeBinaryFrame(buffer);
    set((state) => {
      const nextDmx: Record<number, Uint8Array> = { ...state.dmxByUniverse };
      decoded.universes.forEach((uData, idx) => {
        const uniId = state.universes[idx]?.id ?? idx + 1;
        nextDmx[uniId] = uData;
      });
      let activeScenesChanged = false;
      for (let i = 0; i < state.activeScenes.length; i++) {
        const inst = state.activeScenes[i];
        if (
          inst.release_t_sec !== null &&
          decoded.tSec >= inst.release_t_sec &&
          computeSceneAlphaAt(inst, decoded.tSec) <= 1e-6
        ) {
          activeScenesChanged = true;
          break;
        }
      }
      const nextActiveScenes = activeScenesChanged
        ? state.activeScenes.filter(
            (inst) =>
              !(
                inst.release_t_sec !== null &&
                decoded.tSec >= inst.release_t_sec &&
                computeSceneAlphaAt(inst, decoded.tSec) <= 1e-6
              ),
          )
        : state.activeScenes;
      return {
        dmxByUniverse: nextDmx,
        cellPreviewRgbd: decoded.cellPreviewRgbd,
        activeScenes: nextActiveScenes,
        telemetry: {
          revision: decoded.revision,
          tSec: decoded.tSec,
          meanUs: decoded.meanUs,
          maxJitterUs: decoded.maxJitterUs,
          p99JitterUs: decoded.p99JitterUs,
          droppedFrames: decoded.droppedFrames,
        },
      };
    });
  },

  applyEngineSnapshot: (snapshot) => {
    const parked: Record<string, number> = {};
    for (const p of snapshot.parked_channels) {
      parked[parkKey(p.universe, p.channel)] = p.value;
    }

    const learnedCompleted =
      get().midiLearnTarget !== null && snapshot.midi_status?.learn_active === false;
    const prevShowRevision = get().showRevision;
    const prevFixtureLibRev = get().fixtureLibraryRevision;
    const externalShowChanged =
      isTauriEnvironment() &&
      snapshot.show_revision !== undefined &&
      prevShowRevision > 0 &&
      snapshot.show_revision !== prevShowRevision;
    const externalFixturesChanged =
      isTauriEnvironment() &&
      snapshot.fixture_library_revision !== undefined &&
      snapshot.fixture_library_revision > prevFixtureLibRev;

    set((state) => {
      const nextDmx: Record<number, Uint8Array> = {};
      for (const u of snapshot.universes) {
        nextDmx[u.id] =
          state.dmxByUniverse[u.id] ?? new Uint8Array(DMX_UNIVERSE_CHANNELS);
      }

      return {
        grandMaster: snapshot.grand_master,
        blackout: snapshot.blackout,
        parkedChannels: parked,
        liveLayers: snapshot.live_layers ?? state.liveLayers,
        activeScenes: snapshot.active_scenes ?? state.activeScenes,
        liveBpm: snapshot.live_bpm ?? state.liveBpm,
        tapSyncMode: snapshot.tap_sync_mode ?? state.tapSyncMode,
        beatPhase: snapshot.beat_phase ?? state.beatPhase,
        beatIndex: snapshot.beat_index ?? state.beatIndex,
        ...(snapshot.beat_index !== undefined && snapshot.beat_phase !== undefined
          ? {
              beatAnchorValue: snapshot.beat_index + snapshot.beat_phase,
              beatAnchorPerfMs:
                typeof performance !== "undefined"
                  ? performance.now()
                  : Date.now(),
            }
          : {}),
        speedMultiplier: snapshot.speed_multiplier ?? state.speedMultiplier,
        speedFrozen: snapshot.speed_frozen ?? state.speedFrozen,
        flashStrobeActive:
          snapshot.flash_strobe_active ?? state.flashStrobeActive,
        liveFadeOverrideSec:
          snapshot.live_fade_override_sec !== undefined
            ? snapshot.live_fade_override_sec
            : state.liveFadeOverrideSec,
        quickColorOverrideHex:
          snapshot.quick_color_override_hex !== undefined
            ? snapshot.quick_color_override_hex
            : state.quickColorOverrideHex,
        groupDimmerOverrides:
          snapshot.group_dimmer_overrides ?? state.groupDimmerOverrides,
        ...(learnedCompleted ? { midiLearnTarget: null } : {}),
        midiStatus: snapshot.midi_status
          ? {
              ...state.midiStatus,
              ...snapshot.midi_status,
              input_ports:
                snapshot.midi_status.input_ports.length > 0
                  ? snapshot.midi_status.input_ports
                  : state.midiStatus.input_ports,
              output_ports:
                snapshot.midi_status.output_ports.length > 0
                  ? snapshot.midi_status.output_ports
                  : state.midiStatus.output_ports,
            }
          : state.midiStatus,
        liveAudioConfig: snapshot.live_audio_config ?? state.liveAudioConfig,
        liveAudioMetrics: snapshot.live_audio_metrics ?? state.liveAudioMetrics,
        liveAudioLastError:
          snapshot.live_audio_last_error !== undefined
            ? snapshot.live_audio_last_error
            : state.liveAudioLastError,
        externalSync: snapshot.external_sync ?? state.externalSync,
        autopilotStatus: snapshot.autopilot_status ?? state.autopilotStatus,
        localApiStatus: snapshot.local_api ?? state.localApiStatus,
        hazerRuntime: snapshot.hazer_runtime ?? state.hazerRuntime,
        discoveredRdmDevices:
          snapshot.discovered_rdm_devices ?? state.discoveredRdmDevices,
        livePositionOverrides:
          snapshot.live_position_overrides ?? state.livePositionOverrides,
        liveBeamOverrides:
          snapshot.live_beam_overrides ?? state.liveBeamOverrides,
        fixtureLibraryRevision:
          snapshot.fixture_library_revision ?? state.fixtureLibraryRevision,
        activeTimelineId:
          snapshot.active_timeline_id !== undefined
            ? snapshot.active_timeline_id
            : state.activeTimelineId,
        timelinePlaying:
          snapshot.timeline_playing !== undefined
            ? snapshot.timeline_playing
            : state.timelinePlaying,
        ...(() => {
          const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
          const nextPlaying =
            snapshot.timeline_playing !== undefined
              ? snapshot.timeline_playing
              : state.timelinePlaying;
          const snapHead = snapshot.timeline_playhead_sec;
          if (snapHead === undefined) {
            return {
              timelinePlayheadSec: state.timelinePlayheadSec,
              timelinePlayheadAnchorMs: state.timelinePlayheadAnchorMs,
            };
          }
          if (nextPlaying && state.timelinePlaying) {
            const predicted =
              state.timelinePlayheadSec +
              Math.max(0, (nowMs - state.timelinePlayheadAnchorMs) / 1000);
            if (Math.abs(predicted - snapHead) < 0.12) {
              return {
                timelinePlayheadSec: state.timelinePlayheadSec,
                timelinePlayheadAnchorMs: state.timelinePlayheadAnchorMs,
              };
            }
          }
          return {
            timelinePlayheadSec: snapHead,
            timelinePlayheadAnchorMs: nowMs,
          };
        })(),
        latencyOffsetMs:
          snapshot.latency_offset_ms !== undefined
            ? snapshot.latency_offset_ms
            : state.latencyOffsetMs,
        universes: snapshot.universes,
        dmxByUniverse: nextDmx,
        interfaces: snapshot.interfaces,
        adapterSelection: snapshot.adapter_selection,
        isOffline: snapshot.is_offline,
        lastNetworkError:
          snapshot.last_network_error !== undefined
            ? snapshot.last_network_error
            : state.lastNetworkError,
        usbDmxDevices:
          snapshot.usb_dmx_devices !== undefined
            ? snapshot.usb_dmx_devices
            : state.usbDmxDevices,
        usbDmxBindings:
          snapshot.usb_dmx_bindings !== undefined
            ? snapshot.usb_dmx_bindings
            : state.usbDmxBindings,
        lastUsbDmxError:
          snapshot.last_usb_dmx_error !== undefined
            ? snapshot.last_usb_dmx_error
            : state.lastUsbDmxError,
        preferredUsbDmxSerial:
          snapshot.preferred_usb_dmx_serial !== undefined
            ? snapshot.preferred_usb_dmx_serial
            : state.preferredUsbDmxSerial,
        preferredUsbDmxPort:
          snapshot.preferred_usb_dmx_port !== undefined
            ? snapshot.preferred_usb_dmx_port
            : state.preferredUsbDmxPort,
        outputEnabled: snapshot.output_enabled ?? state.outputEnabled,
        discoveryAvailable: snapshot.discovery_available,
        activeInterface: snapshot.active_interface,
        discoveredNodes: snapshot.discovered_nodes,
        jitterSamplesUs: snapshot.jitter_samples_us,
        identifiedFixtureId:
          snapshot.identified_fixture_id !== undefined
            ? snapshot.identified_fixture_id
            : state.identifiedFixtureId,
        telemetry: {
          ...state.telemetry,
          meanUs: snapshot.jitter_stats.mean_us,
          maxJitterUs: snapshot.jitter_stats.max_jitter_us,
          p99JitterUs: snapshot.jitter_stats.p99_jitter_us,
          droppedFrames: snapshot.jitter_stats.dropped_frames,
        },
      };
    });

    if (learnedCompleted || externalShowChanged) {
      void get().loadShowSnapshot();
    }
    if (externalFixturesChanged) {
      void get().loadFixtures();
    }
  },

  applyShowSnapshot: (snapshot, options) => {
    set((state) => {
      const nextUniverses = snapshot.show.network_outputs.universes;
      const nextDmx: Record<number, Uint8Array> = {};
      for (const u of nextUniverses) {
        nextDmx[u.id] =
          state.dmxByUniverse[u.id] ?? new Uint8Array(DMX_UNIVERSE_CHANNELS);
      }
      const hasSelected =
        state.selectedSceneId !== null &&
        snapshot.show.scenes.some((s) => s.id === state.selectedSceneId);
      const nextSelectedSceneId = hasSelected
        ? state.selectedSceneId
        : (snapshot.show.scenes[0]?.id ?? null);
      const nextBanks = options?.replaceBanks ? [] : [...state.sceneBanks];
      for (const sc of snapshot.show.scenes) {
        const b = sc.bank?.trim();
        if (b && !nextBanks.includes(b)) {
          nextBanks.push(b);
        }
      }
      const nextBankColors = options?.replaceBanks
        ? { ...(snapshot.show.bank_colors ?? {}) }
        : snapshot.show.bank_colors !== undefined
          ? { ...snapshot.show.bank_colors }
          : state.bankColors;
      const nextBankEnergyTiers = options?.replaceBanks
        ? { ...(snapshot.show.bank_energy_tiers ?? {}) }
        : snapshot.show.bank_energy_tiers !== undefined
          ? { ...snapshot.show.bank_energy_tiers }
          : state.bankEnergyTiers;
      const nextColorBanks = options?.replaceBanks
        ? [...(snapshot.show.autopilot_color_banks ?? [])]
        : snapshot.show.autopilot_color_banks !== undefined
          ? [...snapshot.show.autopilot_color_banks]
          : state.autopilotColorBanks;
      const nextKeyBindings =
        snapshot.show.key_bindings && Object.keys(snapshot.show.key_bindings).length > 0
          ? { ...snapshot.show.key_bindings }
          : options?.replaceBanks
            ? { ...(snapshot.show.key_bindings ?? {}) }
            : state.keyBindings;
      const nextGroupMixerStrips: Record<string, GroupMixerStripState> = (() => {
        const raw = snapshot.show.group_mixer_strips;
        if (raw && Object.keys(raw).length > 0) {
          const mapped: Record<string, GroupMixerStripState> = {};
          for (const [grp, s] of Object.entries(raw)) {
            const validMode =
              s.mode === "full" ||
              s.mode === "exclusive_full" ||
              s.mode === "blackout"
                ? s.mode
                : "normal";
            mapped[grp] = {
              dimmer: s.dimmer,
              hueShiftDeg: s.hue_shift_deg,
              saturation: s.saturation,
              strobeEnabled: s.strobe_enabled,
              strobeHz: s.strobe_hz,
              mode: validMode,
              flashActive: false,
              exclusiveFlashActive: false,
            };
          }
          return mapped;
        }
        return options?.replaceBanks ? {} : state.groupMixerStrips;
      })();
      const nextRev = snapshot.revision;
      const markClean = Boolean(options?.markClean);
      const nextSavedRev = markClean ? nextRev : state.savedRevision;
      const nextIsDirty = markClean
        ? false
        : snapshot.is_dirty !== undefined
          ? snapshot.is_dirty
          : nextRev !== nextSavedRev;
      const nextMissingFixtures = snapshot.missing_fixtures ?? [];
      const shouldOpenMissingModal =
        nextMissingFixtures.length > 0
          ? options?.replaceBanks
            ? true
            : state.missingFixtureModalOpen
          : false;
      const nextFlashSceneIds: Record<string, boolean> = {};
      for (const sc of snapshot.show.scenes) {
        if (sc.flash_mode) nextFlashSceneIds[sc.id] = true;
      }
      return {
        showState: snapshot.show,
        flashSceneIds: nextFlashSceneIds,
        universes: nextUniverses,
        dmxByUniverse: nextDmx,
        compiledCells: snapshot.compiled_cells,
        canUndo: snapshot.can_undo,
        canRedo: snapshot.can_redo,
        rolloverEnabled: snapshot.rollover_enabled,
        patchToast: snapshot.toast ?? state.patchToast,
        crossProtocolWarning: snapshot.cross_protocol_warning,
        hasAutosaveRecovery:
          snapshot.has_autosave_recovery !== undefined
            ? snapshot.has_autosave_recovery
            : state.hasAutosaveRecovery,
        missingFixtures: nextMissingFixtures,
        missingFixtureModalOpen: shouldOpenMissingModal,
        projectLoadNonce: options?.replaceBanks
          ? state.projectLoadNonce + 1
          : state.projectLoadNonce,
        ...(options?.replaceBanks
          ? {
              activeScenes: [],
              selectedFixtureIds: [],
              selectedFixtureInstanceId: null,
              selectedCellIndices: [],
              focusedPatchUniverse: nextUniverses[0]?.id ?? 1,
              selectedUniverse: nextUniverses[0]?.id ?? 1,
            }
          : {}),
        selectedSceneId: nextSelectedSceneId,
        sceneBanks: nextBanks.length > 0 ? nextBanks : ["Bank 1"],
        bankColors: nextBankColors,
        bankEnergyTiers: nextBankEnergyTiers,
        autopilotColorBanks: nextColorBanks,
        keyBindings: nextKeyBindings,
        groupMixerStrips: nextGroupMixerStrips,
        showRevision: nextRev,
        savedRevision: nextSavedRev,
        isDirty: nextIsDirty,
      };
    });
    if (options?.replaceBanks && isTauriEnvironment()) {
      void get().loadFixtures();
    }
    const profiles = snapshot.show.patch.map((f) => f.profile);
    if (profiles.length > 0) {
      void get().ensureFixtureDetailsLoaded(profiles);
    }
  },

  setClosePromptOpen: (open) =>
    set({
      closePromptOpen: open,
      pendingUnsavedAction: open ? { type: "close_window" } : null,
    }),

  markShowSaved: () =>
    set((state) => ({
      savedRevision: state.showRevision,
      isDirty: false,
      _savedShowJson: JSON.stringify(state.showState),
    })),

  loadRecentProjects: async () => {
    if (isTauriEnvironment()) {
      try {
        const paths = await invoke<string[]>("get_recent_projects_command");
        const entries: RecentProjectEntry[] = paths.map((p, idx) => ({
          path: p,
          name: pathDisplayName(p),
          openedAt: Date.now() - idx,
        }));
        set({ recentProjects: entries });
        saveRecentProjectsToStorage(entries);
      } catch {
        // Ignore if command unavailable in older mocks
      }
      return;
    }
    set({ recentProjects: loadRecentProjectsFromStorage() });
  },

  requestProjectAction: async (action) => {
    const state = get();
    const outputCloseGuard =
      state.outputEnabled &&
      (action.type === "close_window" || action.type === "close_project");
    if (state.isDirty || outputCloseGuard) {
      set({
        pendingUnsavedAction: action,
        closePromptOpen: true,
      });
      return;
    }
    set({ pendingUnsavedAction: action });
    await get().confirmUnsavedAction(false);
  },

  cancelUnsavedAction: () =>
    set({
      pendingUnsavedAction: null,
      closePromptOpen: false,
    }),

  confirmUnsavedAction: async (saveFirst) => {
    const action = get().pendingUnsavedAction;
    if (saveFirst) {
      const saved = await get().saveProjectToFile();
      if (!saved) {
        return false;
      }
    }
    set({
      pendingUnsavedAction: null,
      closePromptOpen: false,
    });
    if (!action) return true;

    switch (action.type) {
      case "new_project":
        await get().newProject();
        return true;
      case "close_project":
        await get().closeProject();
        return true;
      case "open_project": {
        try {
          const res = await get().openProjectFromFile();
          if (res === "unsupported" && typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent("takt:open-file-fallback"));
          }
          return res === "opened";
        } catch (err) {
          reportError("Failed to open project", err, {
            notify: (msg) => set({ patchToast: msg }),
          });
          return false;
        }
      }
      case "import_bundle": {
        const res = await get().importShowBundle();
        return res !== null;
      }
      case "open_recent":
        if (action.path) {
          return await get().openRecentProject(action.path);
        }
        return false;
      case "close_window":
        if (isTauriEnvironment()) {
          try {
            const { getCurrentWindow } = await import("@tauri-apps/api/window");
            await getCurrentWindow().destroy();
          } catch {
            // Ignore outside full Tauri webview
          }
        }
        return true;
    }
  },

  newProject: async () => {
    savedProjectFileHandle = null;
    if (isTauriEnvironment()) {
      const snapshot = await invoke<ShowSnapshotDto>("new_project_command");
      get().applyShowSnapshot(snapshot, { markClean: true, replaceBanks: true });
      set({
        currentProjectPath: null,
        selectedFixtureInstanceId: null,
        selectedFixtureIds: [],
        selectedCellIndices: [],
        selectedTimelineClip: null,
        selectedTimelineTransition: null,
        activeGroupFilterId: "all",
        parkedChannels: {},
        activeScenes: [],
        activeTimelineId: null,
        timelinePlaying: false,
        timelinePlayheadSec: 0,
      });
      return;
    }

    const preservedLayout = get().studioLayout;
    const preservedRecent = get().recentProjects;
    const fresh = createInitialState();
    set({
      ...fresh,
      studioLayout: preservedLayout,
      recentProjects: preservedRecent,
      currentProjectPath: null,
      patchToast: "Started new project",
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  closeProject: async () => {
    await get().newProject();
  },

  openRecentProject: async (path) => {
    if (isTauriEnvironment()) {
      try {
        const snapshot = await invoke<ShowSnapshotDto>(
          "open_project_path_command",
          { path },
        );
        savedProjectFileHandle = null;
        get().applyShowSnapshot(snapshot, { markClean: true, replaceBanks: true });
        set({ currentProjectPath: path });
        await get().loadRecentProjects();
        await get().checkShowAudioFiles();
        return true;
      } catch (err) {
        reportError(`Failed to open "${pathDisplayName(path)}"`, err, {
          notify: (msg) => set({ patchToast: msg }),
        });
        return false;
      }
    }
    set({
      patchToast: `Cannot directly reopen "${pathDisplayName(path)}" in browser preview; use Open Project instead.`,
    });
    return false;
  },

  setStudioLayout: (patch) =>
    set((state) => {
      const next = clampStudioLayout({ ...state.studioLayout, ...patch });
      saveStudioLayoutToStorage(next);
      return { studioLayout: next };
    }),

  resetStudioLayout: () => {
    const next = { ...DEFAULT_STUDIO_LAYOUT };
    saveStudioLayoutToStorage(next);
    try {
      if (typeof window !== "undefined") {
        window.localStorage.removeItem("taktlight.liveLayout.v1");
        window.localStorage.removeItem("taktlight.fixturesLayout.v1");
        window.localStorage.removeItem("taktlight.patchLayout.v1");
        window.localStorage.removeItem("taktlight.studioBankColWidthPx");
        window.dispatchEvent(new CustomEvent("taktlight:reset-layout"));
      }
    } catch {
      // ignore storage errors
    }
    set({ studioLayout: next });
  },

  setGizmoAutoFit: (enabled) => set({ gizmoAutoFit: enabled }),
  setShaderGizmoActive: (active) => set({ shaderGizmoActive: active }),
  setLastAutoGizmoBlockId: (blockId) => set({ lastAutoGizmoBlockId: blockId }),

  openProjectFromFile: async () => {
    if (isTauriEnvironment()) {
      const snapshot = await invoke<ShowSnapshotDto | null>(
        "open_project_file_command",
      );
      if (!snapshot) {
        return "cancelled";
      }
      savedProjectFileHandle = null;
      get().applyShowSnapshot(snapshot, { markClean: true, replaceBanks: true });
      await get().loadRecentProjects();
      const latest = get().recentProjects[0];
      if (latest) {
        set({ currentProjectPath: latest.path });
      }
      await get().checkShowAudioFiles();
      return "opened";
    }
    if (typeof window === "undefined") {
      return "unsupported";
    }
    const pickerWin = window as unknown as {
      showOpenFilePicker?: (opts: unknown) => Promise<ProjectFileHandle[]>;
    };
    if (typeof pickerWin.showOpenFilePicker !== "function") {
      return "unsupported";
    }
    let handle: ProjectFileHandle | undefined;
    try {
      const handles = await pickerWin.showOpenFilePicker({
        multiple: false,
        types: [
          {
            description: "TaktLight Show XML",
            accept: { "application/xml": [".xml"] },
          },
        ],
      });
      handle = handles?.[0];
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return "cancelled";
      }
      return "unsupported";
    }
    if (!handle || typeof handle.getFile !== "function") {
      return "cancelled";
    }
    const file = await handle.getFile();
    const content = await file.text();
    await get().importShowXml(content, handle);
    return "opened";
  },

  saveProjectToFile: async () => {
    const cleanName =
      get()
        .showState.name.trim()
        .replace(/[^a-zA-Z0-9._-]+/g, "_") || "taktlight_show";
    const fileName = cleanName.endsWith(".takt.xml")
      ? cleanName
      : `${cleanName}.takt.xml`;

    if (isTauriEnvironment()) {
      try {
        const saved = await invoke<boolean>("save_project_file_command", {
          suggestedName: fileName,
        });
        if (saved) {
          get().markShowSaved();
          await get().loadRecentProjects();
          const latest = get().recentProjects[0];
          if (latest) set({ currentProjectPath: latest.path });
        }
        return saved;
      } catch (err) {
        const msg = formatErrorMessage(err);
        set({ patchToast: `Failed to save project: ${msg}` });
        return false;
      }
    }

    if (typeof window !== "undefined") {
      if (savedProjectFileHandle) {
        try {
          if (typeof savedProjectFileHandle.queryPermission === "function") {
            const perm = await savedProjectFileHandle.queryPermission({
              mode: "readwrite",
            });
            if (
              perm !== "granted" &&
              typeof savedProjectFileHandle.requestPermission === "function"
            ) {
              const req = await savedProjectFileHandle.requestPermission({
                mode: "readwrite",
              });
              if (req !== "granted") {
                return false;
              }
            }
          }
          const writable = await savedProjectFileHandle.createWritable();
          try {
            const xml = await get().exportShowXml();
            await writable.write(xml);
            await writable.close();
          } catch (writeErr) {
            await writable.abort?.().catch(() => undefined);
            throw writeErr;
          }
          get().markShowSaved();
          return true;
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") {
            return false;
          }
          savedProjectFileHandle = null;
        }
      }

      const pickerWin = window as unknown as {
        showSaveFilePicker?: (opts: unknown) => Promise<ProjectFileHandle>;
      };
      if (typeof pickerWin.showSaveFilePicker === "function") {
        try {
          // Call showSaveFilePicker synchronously in the user gesture before awaiting IPC
          const handle = await pickerWin.showSaveFilePicker({
            suggestedName: fileName,
            types: [
              {
                description: "TaktLight Show XML",
                accept: { "application/xml": [".xml"] },
              },
            ],
          });
          savedProjectFileHandle = handle;
          const xml = await get().exportShowXml();
          const writable = await handle.createWritable();
          await writable.write(xml);
          await writable.close();
          get().markShowSaved();
          return true;
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") {
            return false;
          }
        }
      }
      const xml = await get().exportShowXml();
      if (typeof document !== "undefined" && typeof URL.createObjectURL === "function") {
        const blob = new Blob([xml], { type: "application/xml" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = fileName;
        a.click();
        URL.revokeObjectURL(url);
      }
    }
    get().markShowSaved();
    return true;
  },

  saveProjectAsFile: async () => {
    const cleanName =
      get()
        .showState.name.trim()
        .replace(/[^a-zA-Z0-9._-]+/g, "_") || "taktlight_show";
    const fileName = cleanName.endsWith(".takt.xml")
      ? cleanName
      : `${cleanName}.takt.xml`;

    if (isTauriEnvironment()) {
      try {
        const saved = await invoke<boolean>("save_project_as_command", {
          suggestedName: fileName,
        });
        if (saved) {
          get().markShowSaved();
          await get().loadRecentProjects();
          const latest = get().recentProjects[0];
          if (latest) set({ currentProjectPath: latest.path });
        }
        return saved;
      } catch (err) {
        const msg = formatErrorMessage(err);
        set({ patchToast: `Failed to save project: ${msg}` });
        return false;
      }
    }

    savedProjectFileHandle = null;
    return await get().saveProjectToFile();
  },

  setAutomationModalOpen: (open) => {
    set({ automationModalOpen: open });
    if (open) {
      void get().refreshLocalApiStatus();
    }
  },

  setReleaseCheckModalOpen: (open) => {
    set({ releaseCheckModalOpen: open });
  },

  openSettingsModal: (tab) => {
    const raw = tab ?? get().settingsModalTab ?? "appearance";
    const nextTab: SettingsTabId = raw === "workspace" ? "appearance" : raw;
    set({ settingsModalOpen: true, settingsModalTab: nextTab });
    if (nextTab === "automation") {
      void get().refreshLocalApiStatus();
    }
  },

  closeSettingsModal: () => {
    set({ settingsModalOpen: false });
  },

  setSettingsModalTab: (tab) => {
    const nextTab: SettingsTabId = tab === "workspace" ? "appearance" : tab;
    set({ settingsModalTab: nextTab });
    if (nextTab === "automation") {
      void get().refreshLocalApiStatus();
    }
  },

  setUiScalePct: (pct) => {
    const clamped = clampUiScalePct(pct);
    saveUiScaleToStorage(clamped);
    set({ uiScalePct: clamped });
  },

  stepUiScalePct: (delta) => {
    const next = clampUiScalePct(get().uiScalePct + delta);
    saveUiScaleToStorage(next);
    set({ uiScalePct: next });
  },

  setShowHelpTooltips: (enabled) => {
    saveShowHelpTooltipsToStorage(enabled);
    set({ showHelpTooltips: enabled });
  },

  setStudioBlindMode: (enabled) => {
    set({ studioBlindMode: enabled });
  },

  setAutoCheckReleasesOnStartup: (enabled) => {
    saveReleaseCheckEnabledToStorage(enabled);
    set({ autoCheckReleasesOnStartup: enabled });
  },

  checkForNewRelease: async (options) => {
    const silent = options?.silent ?? false;
    const prev = get().releaseCheckStatus;
    if (!silent) {
      set({
        releaseCheckStatus: {
          ...prev,
          status: "checking",
        },
      });
    }

    const outcome = await fetchLatestGitHubRelease(prev.currentVersion);
    const now = Date.now();
    let next: ReleaseCheckState;
    if (outcome.status === "available") {
      next = {
        ...prev,
        status: "available",
        availableRelease: outcome.release,
        lastCheckedAt: now,
      };
    } else if (outcome.status === "up_to_date") {
      next = {
        ...prev,
        status: "up_to_date",
        availableRelease: null,
        lastCheckedAt: now,
      };
    } else {
      next = silent
        ? prev
        : {
            ...prev,
            status: "offline",
            lastCheckedAt: now,
          };
    }
    set({ releaseCheckStatus: next });
    return next;
  },

  openReleasesPage: async (url) => {
    const safeUrl = url
      ? sanitizeReleaseHtmlUrl(url)
      : GITHUB_RELEASES_PAGE_URL;
    return await openDocsUrl(safeUrl);
  },

  refreshLocalApiStatus: async () => {
    if (isTauriEnvironment()) {
      try {
        const [status, configs] = await Promise.all([
          invoke<LocalApiStatusDto>("get_local_api_status_command"),
          invoke<McpClientConfigsBundleDto>("get_mcp_client_configs_command"),
        ]);
        set({ localApiStatus: status, mcpClientConfigs: configs });
      } catch (err) {
        reportError("Failed to refresh local API status", err, { level: "warn" });
      }
      return;
    }
    const cur = get().localApiStatus;
    set({
      mcpClientConfigs: buildFallbackMcpClientConfigs(cur.port, cur.auth_required),
    });
  },

  configureLocalApi: async (config) => {
    const portErr = validateApiPort(config.port);
    if (portErr) {
      set({
        localApiStatus: { ...get().localApiStatus, last_error: portErr },
        patchToast: `Local API configuration error: ${portErr}`,
      });
      return null;
    }

    if (isTauriEnvironment()) {
      try {
        const status = await invoke<LocalApiStatusDto>("configure_local_api_command", {
          config,
        });
        const configs = await invoke<McpClientConfigsBundleDto>(
          "get_mcp_client_configs_command",
        );
        set({
          localApiStatus: status,
          mcpClientConfigs: configs,
          patchToast: status.running
            ? `Local API listening on ${status.base_url}`
            : "Local API stopped",
        });
        return status;
      } catch (err) {
        const msg = formatErrorMessage(err);
        set({
          localApiStatus: { ...get().localApiStatus, last_error: msg },
          patchToast: `Local API error: ${msg}`,
        });
        return null;
      }
    }

    const trimmedToken = config.bearer_token?.trim() ?? "";
    const authRequired = config.clear_bearer_token
      ? false
      : trimmedToken.length > 0
        ? true
        : get().localApiStatus.auth_required;
    const simulated = buildLocalApiStatus(
      config.port,
      config.enabled,
      config.enabled,
      authRequired,
    );
    set({
      localApiStatus: simulated,
      mcpClientConfigs: buildFallbackMcpClientConfigs(simulated.port, authRequired),
      patchToast: simulated.running
        ? `Simulated Local API ready on ${simulated.base_url}`
        : "Local API stopped",
    });
    return simulated;
  },

  exportShowBundle: async () => {
    const cleanName =
      get()
        .showState.name.trim()
        .replace(/[^a-zA-Z0-9._-]+/g, "_") || "taktlight_show";
    const suggestedName = cleanName.endsWith(".takt.zip")
      ? cleanName
      : `${cleanName}.takt.zip`;

    if (isTauriEnvironment()) {
      try {
        const res = await invoke<BundleExportResponseDto | null>(
          "export_show_bundle_command",
          { suggestedName },
        );
        if (!res) return null;
        const summaryText = `Exported ${res.report.fixtures_bundled} fixture(s), ${res.report.audio_files_bundled} audio track(s) (${Math.max(1, Math.round(res.report.total_bytes / 1024))} KB)`;
        set({
          lastBundleActivity: {
            kind: "export",
            path: res.path,
            summaryText,
            sha256: res.report.bundle_sha256,
            warnings: res.report.warnings,
          },
          patchToast: `Exported .takt.zip bundle: ${summaryText}`,
        });
        return res;
      } catch (err) {
        const msg = formatErrorMessage(err);
        set({ patchToast: `Bundle export failed: ${msg}` });
        return null;
      }
    }

    const summaryText = `Simulated bundle export (${suggestedName}) — native desktop app writes SHA-256 verified .takt.zip`;
    set({
      lastBundleActivity: {
        kind: "export",
        path: suggestedName,
        summaryText,
        warnings: [],
      },
      patchToast: summaryText,
    });
    return null;
  },

  importShowBundle: async () => {
    if (isTauriEnvironment()) {
      try {
        const res = await invoke<BundleImportResponseDto | null>(
          "import_show_bundle_command",
        );
        if (!res) return null;
        savedProjectFileHandle = null;
        get().applyShowSnapshot(res.snapshot, { markClean: true, replaceBanks: true });
        await get().loadFixtures();
        void get().checkShowAudioFiles();
        const summaryText = `Verified ${res.summary.verified_sha256_count} SHA-256 digest(s), imported ${res.summary.fixtures_imported.length} fixture(s), extracted ${res.summary.audio_extracted.length} audio file(s)`;
        set({
          currentProjectPath: null,
          lastBundleActivity: {
            kind: "import",
            summaryText,
            sha256: res.summary.show_xml_sha256,
            warnings: res.summary.warnings,
          },
          patchToast: `Imported .takt.zip bundle: ${summaryText}`,
        });
        return res;
      } catch (err) {
        const msg = formatErrorMessage(err);
        set({ patchToast: `Bundle import failed: ${msg}` });
        return null;
      }
    }

    set({
      patchToast:
        "Portable .takt.zip import with SHA-256 verification requires the native desktop runtime.",
    });
    return null;
  },

  setSelectedUniverse: (universeId) => set({ selectedUniverseId: universeId }),

  setDisplayFormat: (format) => set({ displayFormat: format }),

  selectChannel: (channel) => set({ selectedChannel: channel }),

  setChannelPark: async (universe, channel, value) => {
    if (channel < 1 || channel > 512) return;
    const clamped =
      value === null ? null : Math.max(0, Math.min(255, Math.round(value)));

    if (clamped !== null) {
      const existingUnis = get().universes;
      if (!existingUnis.some((u) => u.id === universe)) {
        const sorted = [...existingUnis].sort((a, b) => a.id - b.id);
        let curId = sorted[sorted.length - 1]?.id ?? 0;
        while (curId < universe) {
          const nextId = curId + 1;
          if (!get().universes.some((u) => u.id === nextId)) {
            const { config } = resolveUniverseDisplayConfig(get().universes, nextId);
            await get().configureUniverse({ ...config, id: nextId, review_output: false });
          }
          curId = nextId;
        }
      }
    }

    set((state) => {
      const nextParked = { ...state.parkedChannels };
      const key = parkKey(universe, channel);
      if (clamped === null) {
        delete nextParked[key];
      } else {
        nextParked[key] = clamped;
      }
      return { parkedChannels: nextParked };
    });

    if (isTauriEnvironment()) {
      await invokeSafe(
        "set_channel_park",
        { universe, channel, value: clamped },
        "Failed to park DMX channel",
        (msg) => set({ patchToast: msg }),
      );
    } else {
      get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    }
  },

  clearAllParked: async (universe) => {
    set((state) => {
      if (universe === undefined) {
        return { parkedChannels: {} };
      }
      const nextParked: Record<string, number> = {};
      const prefix = `${universe}:`;
      for (const [k, v] of Object.entries(state.parkedChannels)) {
        if (!k.startsWith(prefix)) {
          nextParked[k] = v;
        }
      }
      return { parkedChannels: nextParked };
    });

    if (isTauriEnvironment()) {
      await invokeSafe(
        "clear_all_parked_channels",
        { universe: universe ?? null },
        "Failed to clear parked channels",
        (msg) => set({ patchToast: msg }),
      );
    } else {
      get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    }
  },

  setBlackout: async (active) => {
    set({ blackout: active });
    if (isTauriEnvironment()) {
      await invokeSafe(
        "set_blackout",
        { active },
        "Failed to toggle blackout",
        (msg) => set({ patchToast: msg }),
      );
    } else {
      get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    }
  },

  setGrandMaster: async (value) => {
    const clamped = Number.isNaN(value) ? 1.0 : Math.max(0, Math.min(1, value));
    set({ grandMaster: clamped });
    if (isTauriEnvironment()) {
      await invokeSafe(
        "set_grand_master",
        { value: clamped },
        "Failed to set grand master",
        (msg) => set({ patchToast: msg }),
      );
    } else {
      get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    }
  },

  setNetworkAdapter: async (selection) => {
    set({
      adapterSelection: selection,
      isOffline: selection.mode === "offline",
      ...(selection.mode === "offline" ? { lastNetworkError: null } : {}),
    });
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<EngineSnapshotDto>(
        "set_network_adapter",
        { selection },
        "Failed to switch network adapter",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) {
        get().applyEngineSnapshot(snapshot);
      }
    }
  },

  setOutputEnabled: async (enabled) => {
    set((state) => ({
      outputEnabled: enabled,
      usbDmxBindings: isTauriEnvironment()
        ? state.usbDmxBindings
        : state.usbDmxBindings.map((b) =>
            b.resolved_port
              ? { ...b, state: enabled ? "connected" : "paused" }
              : b,
          ),
    }));
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<EngineSnapshotDto>(
        "set_output_enabled_command",
        { enabled },
        "Failed to toggle network output",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) {
        get().applyEngineSnapshot(snapshot);
      }
    }
  },

  refreshUsbDmxDevices: async () => {
    if (isTauriEnvironment()) {
      const devices = await invokeSafe<UsbDmxDeviceInfo[]>(
        "list_usb_dmx_devices",
        undefined,
        "Failed to scan USB-DMX devices",
        (msg) => set({ patchToast: msg }),
      );
      if (devices) {
        set({ usbDmxDevices: devices });
        await get().refreshSnapshot();
        return devices;
      }
      return get().usbDmxDevices;
    }
    const state = get();
    return state.usbDmxDevices;
  },

  setPreferredUsbDmxDevice: async (serial, port) => {
    const cleanedSerial = serial?.trim() || null;
    const cleanedPort = port?.trim() || null;
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<EngineSnapshotDto>(
        "set_preferred_usb_dmx_device",
        { serial: cleanedSerial, port: cleanedPort },
        "Failed to set preferred USB-DMX device",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) {
        get().applyEngineSnapshot(snapshot);
      }
      return;
    }
    set((state) => ({
      preferredUsbDmxSerial: cleanedSerial,
      preferredUsbDmxPort: cleanedPort,
      usbDmxBindings: computeSimUsbDmxBindings(
        state.universes,
        state.usbDmxDevices,
        cleanedSerial,
        cleanedPort,
        state.outputEnabled,
      ),
    }));
  },

  configureUniverse: async (config) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<ShowSnapshotDto>(
        "configure_universe_command",
        { config },
        `Failed to configure Universe ${config.id}`,
        (msg) => set({ patchToast: msg }),
      );
      if (snap) {
        get().applyShowSnapshot(snap);
      }
      return;
    }
    const state = get();
    const prevShow = state.showState;
    const exists = prevShow.network_outputs.universes.some(
      (u) => u.id === config.id,
    );
    const nextUnis = exists
      ? prevShow.network_outputs.universes.map((u) =>
          u.id === config.id ? config : u,
        )
      : [...prevShow.network_outputs.universes, config].sort(
          (a, b) => a.id - b.id,
        );
    const nextShow: ShowStateDto = {
      ...prevShow,
      network_outputs: {
        ...prevShow.network_outputs,
        universes: nextUnis,
      },
    };
    const nextDmx: Record<number, Uint8Array> = { ...state.dmxByUniverse };
    if (!nextDmx[config.id]) {
      nextDmx[config.id] = new Uint8Array(DMX_UNIVERSE_CHANNELS);
    }
    const nextUndo = [...state._simUndo, { show: prevShow, coalesceKey: null }];
    const nextUsbBindings = computeSimUsbDmxBindings(
      nextUnis,
      state.usbDmxDevices,
      state.preferredUsbDmxSerial,
      state.preferredUsbDmxPort,
      state.outputEnabled,
    );
    set({
      showState: nextShow,
      universes: nextUnis,
      usbDmxBindings: nextUsbBindings,
      dmxByUniverse: nextDmx,
      _simUndo: nextUndo,
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
      patchToast: `Configured Universe ${config.id}`,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  toggleHistogram: () =>
    set((state) => ({ histogramOpen: !state.histogramOpen })),

  refreshSnapshot: async () => {
    if (!isTauriEnvironment()) return;
    try {
      const snapshot = await invoke<EngineSnapshotDto>("get_engine_snapshot");
      lastSnapshotPollFailed = false;
      get().applyEngineSnapshot(snapshot);
    } catch (err) {
      if (!lastSnapshotPollFailed) {
        lastSnapshotPollFailed = true;
        reportError("Engine status refresh failed", err, { level: "warn" });
      }
    }
  },

  initEngineConnection: () => {
    if (isTauriEnvironment()) {
      let active = true;
      let rafId: number | null = null;
      let ackScheduled = false;

      const scheduleAck = () => {
        if (ackScheduled || !active) return;
        ackScheduled = true;
        const ackCb = () => {
          ackScheduled = false;
          if (active) {
            void invoke("ack_frame").catch(() => undefined);
          }
        };
        if (typeof requestAnimationFrame === "function") {
          rafId = requestAnimationFrame(ackCb);
        } else {
          setTimeout(ackCb, 0);
        }
      };

      const channel = new Channel<ArrayBuffer | Uint8Array | number[]>();
      channel.onmessage = (payload) => {
        if (!active) return;
        try {
          const buf = normalizeFramePayload(payload);
          get().applyBinaryFrame(buf);
        } finally {
          scheduleAck();
        }
      };

      void get().refreshSnapshot();
      void get().loadFixtures();
      void get().loadShowSnapshot({ markClean: true, replaceBanks: true });
      void get().loadRecentProjects();
      let startupReleaseTimer: ReturnType<typeof setTimeout> | null = null;
      if (get().autoCheckReleasesOnStartup && !import.meta.env.VITEST) {
        startupReleaseTimer = setTimeout(() => {
          if (active) {
            void get().checkForNewRelease({ silent: true });
          }
        }, 2500);
      }
      void invoke<boolean>("set_autosave_enabled_command", {
        enabled: get().autosaveEnabled,
      })
        .catch(() => undefined)
        .finally(() => {
          void get().checkAutosaveRecovery();
        });
      void invoke("subscribe_frames", { channel }).catch((err) => {
        reportError("DMX frame stream subscription failed", err, {
          notify: (msg) => set({ patchToast: msg }),
        });
      });

      timelineAudioPlayer.setClockPublisher((payload) => {
        if (!active) return;
        void invoke("publish_audio_clock_snapshot_command", {
          samplesPlayed: payload.samplesPlayed,
          sampleRate: payload.sampleRate,
          bufferDurationMs: payload.bufferDurationMs,
          isPlaying: payload.isPlaying,
        }).catch(() => undefined);
      });

      const pollTimer = setInterval(() => {
        if (active) {
          void get().refreshSnapshot();
        }
      }, 1000);

      let unlistenApiEvent: (() => void) | null = null;
      let runtimeSyncTimer: ReturnType<typeof setTimeout> | null = null;
      void Promise.resolve()
        .then(() =>
          listen<{ event?: string }>("taktlight:api-event", (ev) => {
            if (!active) return;
            const kind = ev.payload?.event;
            if (kind === "show_updated") {
              void get().loadShowSnapshot();
              void get().refreshSnapshot();
            } else if (kind === "fixtures_updated") {
              void get().loadFixtures();
            } else if (runtimeSyncTimer === null) {
              runtimeSyncTimer = setTimeout(() => {
                runtimeSyncTimer = null;
                if (active) void get().refreshSnapshot();
              }, 30);
            }
          }),
        )
        .then((fn) => {
          if (!active) fn();
          else unlistenApiEvent = fn;
        })
        .catch(() => undefined);

      return () => {
        active = false;
        if (startupReleaseTimer !== null) {
          clearTimeout(startupReleaseTimer);
        }
        if (runtimeSyncTimer !== null) {
          clearTimeout(runtimeSyncTimer);
        }
        unlistenApiEvent?.();
        timelineAudioPlayer.setClockPublisher(null);
        clearInterval(pollTimer);
        if (rafId !== null && typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(rafId);
        }
      };
    }

    let tick = 0;
    const simTimer = setInterval(() => {
      const state = get();
      const pseudoJitter =
        Math.sin(tick * 1.7) * 14.0 + Math.cos(tick * 0.9) * 6.0;
      const sample = 22727.0 + pseudoJitter;
      const nextSamples =
        state.jitterSamplesUs.length >= 256
          ? [...state.jitterSamplesUs.slice(1), sample]
          : [...state.jitterSamplesUs, sample];

      if (state.timelinePlaying && state.activeTimelineId) {
        const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
        const tl = state.showState.timelines.find((t) => t.id === state.activeTimelineId);
        const contentDur = tl ? computeTimelineContentDurationSec(tl.tracks) : 0;
        const elapsed = Math.max(0, (nowMs - state.timelinePlayheadAnchorMs) / 1000);
        const rawHead = state.timelinePlayheadSec + elapsed;
        const hasLoopRegion =
          Boolean(tl?.loop_region_enabled) &&
          tl?.loop_in_sec != null &&
          tl?.loop_out_sec != null &&
          tl.loop_out_sec > tl.loop_in_sec + 0.05;
        if (hasLoopRegion && rawHead >= tl!.loop_out_sec!) {
          const loopIn = tl!.loop_in_sec!;
          const loopLen = tl!.loop_out_sec! - loopIn;
          const wrapped = loopIn + ((rawHead - loopIn) % loopLen);
          set({
            jitterSamplesUs: nextSamples,
            timelinePlayheadSec: wrapped,
            timelinePlayheadAnchorMs: nowMs,
            _simTimelineAnchorTSec: state.telemetry.tSec,
          });
        } else if (contentDur > 0 && rawHead >= contentDur) {
          if (tl?.loop_timeline) {
            const wrapped = rawHead % contentDur;
            set({
              jitterSamplesUs: nextSamples,
              timelinePlayheadSec: wrapped,
              timelinePlayheadAnchorMs: nowMs,
              _simTimelineAnchorTSec: state.telemetry.tSec,
            });
          } else {
            const ownerScene = state.showState.scenes.find(
              (s) => s.timeline_ref === state.activeTimelineId,
            );
            set({
              jitterSamplesUs: nextSamples,
              timelinePlaying: false,
              timelinePlayheadSec: contentDur,
              timelinePlayheadAnchorMs: nowMs,
              activeScenes: ownerScene
                ? state.activeScenes.filter((a) => a.scene_id !== ownerScene.id)
                : state.activeScenes,
            });
          }
        } else {
          set({ jitterSamplesUs: nextSamples });
        }
      } else {
        set({ jitterSamplesUs: nextSamples });
      }

      get().applyBinaryFrame(
        synthesizeSimulationBuffer({
          ...get(),
          jitterSamplesUs: nextSamples,
        }),
      );
      tick += 1;
    }, 23);

    return () => {
      clearInterval(simTimer);
    };
  },

  loadFixtures: async () => {
    if (isTauriEnvironment()) {
      const summaries = await invokeSafe<FixtureSummary[]>(
        "list_fixtures",
        undefined,
        "Failed to load fixture library",
        (msg) => set({ patchToast: msg }),
      );
      if (summaries) {
        set({ fixtureSummaries: summaries });
        await get().ensureFixtureDetailsLoaded(summaries.map((s) => s.id));
      }
      return;
    }
    const cache = get().fixtureDetailsCache;
    set({
      fixtureSummaries: Object.values(cache)
        .map((d) => d.summary)
        .sort(compareFixtureSummaries),
    });
  },

  ensureFixtureDetailsLoaded: async (profiles) => {
    if (!isTauriEnvironment() || profiles.length === 0) return;
    const unique = Array.from(new Set(profiles)).filter(
      (id) => Boolean(id) && !get().fixtureDetailsCache[id],
    );
    if (unique.length === 0) return;
    const settled = await Promise.allSettled(
      unique.map(async (id) => ({
        id,
        detail: await invoke<FixtureDetail>("get_fixture_detail", { id }),
      })),
    );
    const additions: Record<string, FixtureDetail> = {};
    for (const res of settled) {
      if (res.status === "fulfilled" && res.value.detail) {
        additions[res.value.id] = res.value.detail;
      }
    }
    if (Object.keys(additions).length > 0) {
      set((state) => ({
        fixtureDetailsCache: {
          ...state.fixtureDetailsCache,
          ...additions,
        },
      }));
    }
  },

  selectFixture: async (id) => {
    set({ selectedFixtureId: id });
    if (!id) return null;
    return await get().getFixtureProfile(id);
  },

  searchFixtureDatabase: async (query) => {
    if (isTauriEnvironment()) {
      const res = await invokeSafe<CatalogSearchResult>(
        "search_fixture_database_command",
        { query },
        "Failed to search fixture database",
        (msg) => set({ patchToast: msg }),
      );
      if (res) return res;
    }
    return webSimSearchFixtureDatabase(get().fixtureSummaries, query);
  },

  getFixtureProfile: async (id) => {
    const cached = get().fixtureDetailsCache[id];
    if (cached) return cached;
    if (isTauriEnvironment()) {
      const detail = await invokeSafe<FixtureDetail>(
        "get_fixture_detail",
        { id },
        `Failed to load fixture '${id}'`,
        (msg) => set({ patchToast: msg }),
      );
      if (detail) {
        set((state) => ({
          fixtureDetailsCache: {
            ...state.fixtureDetailsCache,
            [id]: detail,
          },
        }));
      }
      return detail;
    }
    const simDetail = webSimGetCatalogFixtureDetail(id);
    if (simDetail) {
      set((state) => ({
        fixtureDetailsCache: {
          ...state.fixtureDetailsCache,
          [id]: simDetail,
        },
      }));
    }
    return simDetail;
  },

  cloneFixtureFromDatabase: async (sourceId, opts) => {
    if (isTauriEnvironment()) {
      const detail = await invokeSafe<FixtureDetail>(
        "clone_fixture_from_database_command",
        {
          sourceId,
          slugOverride: opts?.slug ?? null,
          newName: opts?.newName ?? null,
        },
        "Failed to clone fixture from database",
        (msg) => set({ patchToast: msg }),
      );
      if (detail) {
        set((state) => {
          const nextCache = {
            ...state.fixtureDetailsCache,
            [detail.summary.id]: detail,
          };
          const filtered = state.fixtureSummaries.filter(
            (s) => s.id !== detail.summary.id,
          );
          return {
            fixtureDetailsCache: nextCache,
            fixtureSummaries: [...filtered, detail.summary].sort(
              compareFixtureSummaries,
            ),
            selectedFixtureId: detail.summary.id,
            patchToast: `Added '${detail.summary.name}' to project`,
          };
        });
      }
      return detail;
    }

    const src = await get().getFixtureProfile(sourceId);
    if (!src) {
      set({ patchToast: `Fixture '${sourceId}' not found` });
      return null;
    }
    let rawJson = src.raw_json;
    const targetName = opts?.newName?.trim() || src.summary.name;
    if (opts?.newName?.trim()) {
      try {
        const parsed = JSON.parse(rawJson) as Record<string, unknown>;
        parsed.name = targetName;
        if (parsed.shortName) parsed.shortName = targetName.slice(0, 24);
        rawJson = JSON.stringify(parsed, null, 2);
      } catch {
        // keep original
      }
    }
    const slug = deriveFixtureSlug(opts?.slug ?? targetName);
    const saved = await get().saveUserFixture(slug, rawJson);
    if (!saved.ok) {
      set({
        patchToast: `Failed to clone fixture: ${saved.issues[0]?.message ?? "invalid profile"}`,
      });
      return null;
    }
    set({ patchToast: `Added '${saved.detail.summary.name}' to project` });
    return saved.detail;
  },

  importFixtureFile: async (fileName, bytes, slugOverride) => {
    if (isTauriEnvironment()) {
      const dto = await invokeSafe<ImportedFixtureDto>(
        "import_fixture_file_command",
        {
          fileName,
          bytes: Array.from(bytes),
          slugOverride: slugOverride ?? null,
        },
        `Failed to import '${fileName}'`,
        (msg) => set({ patchToast: msg }),
      );
      if (dto) {
        set((state) => {
          const nextCache = {
            ...state.fixtureDetailsCache,
            [dto.detail.summary.id]: dto.detail,
          };
          const filtered = state.fixtureSummaries.filter(
            (s) => s.id !== dto.detail.summary.id,
          );
          return {
            fixtureDetailsCache: nextCache,
            fixtureSummaries: [...filtered, dto.detail.summary].sort(
              compareFixtureSummaries,
            ),
            selectedFixtureId: dto.detail.summary.id,
            patchToast: `Imported '${dto.detail.summary.name}' (${dto.source_format.toUpperCase()})`,
          };
        });
      }
      return dto;
    }

    const text = new TextDecoder().decode(bytes);
    if (fileName.toLowerCase().endsWith(".json")) {
      const slug = deriveFixtureSlug(
        slugOverride ?? fileName.replace(/\.json$/i, ""),
      );
      const saved = await get().saveUserFixture(slug, text);
      if (!saved.ok) {
        set({
          patchToast: `Import failed: ${saved.issues[0]?.message ?? "invalid OFL JSON"}`,
        });
        return null;
      }
      set({ patchToast: `Imported '${saved.detail.summary.name}' (OFL)` });
      return { detail: saved.detail, source_format: "ofl" };
    }
    set({
      patchToast:
        "Binary .gdtf and XML .qxf conversion requires the native desktop Rust engine",
    });
    return null;
  },

  listCreatorTemplates: async () => {
    if (isTauriEnvironment()) {
      const res = await invokeSafe<CreatorTemplateInfo[]>(
        "list_creator_templates_command",
        undefined,
        "Failed to list fixture templates",
        (msg) => set({ patchToast: msg }),
      );
      if (res) return res;
    }
    return webSimListCreatorTemplates();
  },

  getCreatorTemplateSpec: async (templateId) => {
    if (isTauriEnvironment()) {
      const res = await invokeSafe<FixtureCreatorSpec>(
        "get_creator_template_spec_command",
        { templateId },
        "Failed to load template",
        (msg) => set({ patchToast: msg }),
      );
      if (res) return res;
    }
    return webSimGetCreatorTemplateSpec(templateId);
  },

  parseFixtureCreatorSpec: async (idOrJson) => {
    if (isTauriEnvironment()) {
      return await invokeSafe<FixtureCreatorSpec>(
        "parse_fixture_creator_spec_command",
        { idOrJson },
        "Failed to parse fixture into creator",
        (msg) => set({ patchToast: msg }),
      );
    }
    const raw = idOrJson.trim().startsWith("{")
      ? idOrJson
      : ((await get().getFixtureProfile(idOrJson))?.raw_json ?? "");
    return raw ? webSimParseOflToCreatorSpec(raw) : null;
  },

  compileFixtureCreatorSpec: async (spec) => {
    if (isTauriEnvironment()) {
      const res = await invokeSafe<CompiledCreatorFixture>(
        "compile_fixture_creator_spec_command",
        { spec },
        "Failed to compile fixture spec",
        (msg) => set({ patchToast: msg }),
      );
      if (res) return res;
    }
    return webSimCompileCreatorSpec(spec);
  },

  saveFixtureCreatorSpec: async (slug, spec) => {
    if (isTauriEnvironment()) {
      try {
        const detail = await invoke<FixtureDetail>(
          "save_fixture_creator_spec_command",
          { slug, spec },
        );
        set((state) => {
          const nextCache = {
            ...state.fixtureDetailsCache,
            [detail.summary.id]: detail,
          };
          const filtered = state.fixtureSummaries.filter(
            (s) => s.id !== detail.summary.id,
          );
          return {
            fixtureDetailsCache: nextCache,
            fixtureSummaries: [...filtered, detail.summary].sort(
              compareFixtureSummaries,
            ),
            selectedFixtureId: detail.summary.id,
            patchToast: `Saved fixture '${detail.summary.name}'`,
          };
        });
        return { ok: true, detail };
      } catch (err) {
        const issues = Array.isArray(err)
          ? (err as SchemaValidationIssue[])
          : [{ instance_path: "/", schema_path: "", message: String(err) }];
        return { ok: false, issues };
      }
    }

    const compiled = webSimCompileCreatorSpec(spec);
    if (!compiled.valid) {
      return { ok: false, issues: compiled.issues };
    }
    return await get().saveUserFixture(slug, compiled.raw_json);
  },

  toggleFavoriteFixture: (id) => {
    set((state) => {
      const exists = state.favoriteFixtureIds.includes(id);
      const next = exists
        ? state.favoriteFixtureIds.filter((x) => x !== id)
        : [...state.favoriteFixtureIds, id];
      saveFavoriteFixtureIds(next);
      return { favoriteFixtureIds: next };
    });
  },

  inspectFixtureInLibrary: (profileId) => {
    set({
      selectedFixtureId: profileId,
      activeTab: "fixtures",
    });
  },

  handoffFixtureToPatch: (preset) => {
    set({
      patchHandoffPreset: preset,
      activeTab: "patch",
    });
  },

  clearPatchHandoffPreset: () => {
    set({ patchHandoffPreset: null });
  },

  validateFixtureJson: async (rawJson) => {
    if (isTauriEnvironment()) {
      return await invoke<FixtureValidationResult>("validate_fixture_json", {
        rawJson,
      });
    }
    return validateAndExpandOflLocally(rawJson);
  },

  saveUserFixture: async (slug, rawJson) => {
    if (isTauriEnvironment()) {
      try {
        const detail = await invoke<FixtureDetail>("save_user_fixture", {
          slug,
          rawJson,
        });
        set((state) => {
          const nextCache = {
            ...state.fixtureDetailsCache,
            [detail.summary.id]: detail,
          };
          const filtered = state.fixtureSummaries.filter(
            (s) => s.id !== detail.summary.id,
          );
          return {
            fixtureDetailsCache: nextCache,
            fixtureSummaries: [...filtered, detail.summary].sort(
              compareFixtureSummaries,
            ),
            selectedFixtureId: detail.summary.id,
          };
        });
        return { ok: true, detail };
      } catch (err) {
        const issues = Array.isArray(err)
          ? (err as SchemaValidationIssue[])
          : [
              {
                instance_path: "/",
                schema_path: "",
                message: String(err),
              },
            ];
        return { ok: false, issues };
      }
    }

    const clean = sanitizeSlug(slug);
    if (!clean) {
      return {
        ok: false,
        issues: [
          {
            instance_path: "/name",
            schema_path: "",
            message: "Fixture name/slug cannot be empty",
          },
        ],
      };
    }

    const validation = validateAndExpandOflLocally(rawJson);
    if (!validation.valid) {
      return { ok: false, issues: validation.issues };
    }

    const parsed = JSON.parse(rawJson) as {
      name: string;
      shortName?: string;
      categories: string[];
    };
    const id = `user/${clean}.json`;
    const detail: FixtureDetail = {
      summary: {
        id,
        name: parsed.name,
        short_name: parsed.shortName ?? parsed.name,
        origin: "user_local",
        categories: parsed.categories,
        pixel_count: validation.pixel_count,
        modes: validation.expanded_modes.map((m) => ({
          name: m.name,
          short_name: m.short_name,
          channel_count: m.channel_count,
          cell_count: m.cells.length,
        })),
      },
      raw_json: JSON.stringify(parsed, null, 2),
      expanded_modes: validation.expanded_modes,
    };

    set((state) => {
      const nextCache = { ...state.fixtureDetailsCache, [id]: detail };
      const nextSummaries = Object.values(nextCache)
        .map((d) => d.summary)
        .sort(compareFixtureSummaries);
      return {
        fixtureDetailsCache: nextCache,
        fixtureSummaries: nextSummaries,
        selectedFixtureId: id,
      };
    });

    return { ok: true, detail };
  },

  deleteUserFixture: async (id) => {
    if (isTauriEnvironment()) {
      const res = await invokeSafe<void>(
        "delete_user_fixture",
        { id },
        "Failed to delete fixture profile",
        (msg) => set({ patchToast: msg }),
      );
      if (res === null) return;
    }
    set((state) => {
      const nextCache = { ...state.fixtureDetailsCache };
      delete nextCache[id];
      const nextSummaries = state.fixtureSummaries.filter((s) => s.id !== id);
      return {
        fixtureDetailsCache: nextCache,
        fixtureSummaries: nextSummaries,
        selectedFixtureId:
          state.selectedFixtureId === id
            ? (nextSummaries[0]?.id ?? null)
            : state.selectedFixtureId,
      };
    });
  },

  loadShowSnapshot: async (options) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "get_show_snapshot",
        undefined,
        "Failed to load show snapshot",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) {
        get().applyShowSnapshot(snapshot, {
          markClean: options?.markClean ?? false,
          replaceBanks: options?.replaceBanks ?? false,
        });
      }
    }
  },

  patchFixtures: async (
    profileId,
    modeName,
    namePrefix,
    count,
    universe,
    address,
  ) => {
    const rolloverSplit = get().rolloverEnabled;
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "patch_fixtures_command",
        {
          profileId,
          modeName,
          namePrefix,
          count,
          universe,
          address,
          rolloverSplit,
        },
        "Failed to patch fixture",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) {
        get().applyShowSnapshot(snapshot);
      }
      return;
    }

    const state = get();
    let detail = state.fixtureDetailsCache[profileId] ?? null;
    let nextDetailsCache = state.fixtureDetailsCache;
    if (!detail) {
      const catDetail = webSimGetCatalogFixtureDetail(profileId);
      if (catDetail) {
        detail = catDetail;
        nextDetailsCache = {
          ...state.fixtureDetailsCache,
          [profileId]: catDetail,
        };
      }
    }
    const modeInfo = detail?.expanded_modes.find((m) => m.name === modeName);
    const channelCount = modeInfo?.channel_count ?? 1;

    const prevShow = structuredClone(state.showState);
    const workingPatch = [...prevShow.patch];
    const workingUnis = [...prevShow.network_outputs.universes];
    let curUni = universe;
    let curAddr = address;
    let seq = state._simNextSeq;
    let toast: string | null = null;
    let crossWarn = false;
    let lastAddedId: string | null = null;

    for (let i = 0; i < count; i++) {
      const name = count === 1 ? namePrefix.trim() : `${namePrefix.trim()} ${i + 1}`;
      const outcome = previewPlacement(
        workingPatch,
        workingUnis,
        name,
        curUni,
        curAddr,
        channelCount,
        rolloverSplit,
      );
      for (const u of outcome.autoCreateUniverses) {
        if (!workingUnis.some((e) => e.id === u.id)) workingUnis.push(u);
      }
      workingUnis.sort((a, b) => a.id - b.id);
      if (outcome.crossProtocolWarning) crossWarn = true;
      if (i === 0) toast = outcome.toastMessage;

      const idx = workingPatch.length;
      const summary =
        state.fixtureSummaries.find((s) => s.id === profileId) ??
        detail?.summary;
      const isMultiCell = (summary?.pixel_count ?? 1) > 1;
      const inst: FixtureInstance = {
        id: `fx_${String(seq++).padStart(3, "0")}`,
        profile: profileId,
        mode: modeName,
        name,
        universe: outcome.universe,
        address: outcome.address,
        channel_count: channelCount,
        grid_pos: isMultiCell
          ? {
              x: Math.min(0.82, 0.24 + (Math.floor(idx / 6) % 2) * 0.5),
              y: Math.min(0.88, 0.14 + (idx % 6) * 0.14),
              rotation: 0,
              scale_x: 0.28,
              scale_y: 0.05,
            }
          : {
              x: Math.min(0.86, 0.22 + (Math.floor(idx / 6) % 3) * 0.28),
              y: Math.min(0.88, 0.15 + (idx % 6) * 0.14),
              rotation: 0,
              scale_x: 0.3,
              scale_y: 0.05,
            },
        calibration: defaultCalibration(),
      };
      lastAddedId = inst.id;
      workingPatch.push(inst);
      const fp = getFixtureFootprint(inst);
      const endU = fp.tail ? fp.tail.universe : fp.head.universe;
      const endA = fp.tail ? fp.tail.endAddress : fp.head.endAddress;
      if (endA >= 512) {
        curUni = endU + 1;
        curAddr = 1;
      } else {
        curUni = endU;
        curAddr = endA + 1;
      }
    }

    if (count > 1 && toast) {
      toast = `Patched ${count} fixtures starting at U${workingPatch[workingPatch.length - count].universe}.${String(workingPatch[workingPatch.length - count].address).padStart(3, "0")}`;
    }

    const nextShow: ShowStateDto = {
      ...prevShow,
      network_outputs: { ...prevShow.network_outputs, universes: workingUnis },
      patch: workingPatch,
    };
    const nextCells = compileCellsLocally(
      nextShow.patch,
      nextDetailsCache,
    );
    set({
      showState: nextShow,
      fixtureDetailsCache: nextDetailsCache,
      universes: workingUnis,
      usbDmxBindings: computeSimUsbDmxBindings(
        workingUnis,
        state.usbDmxDevices,
        state.preferredUsbDmxSerial,
        state.preferredUsbDmxPort,
        state.outputEnabled,
      ),
      compiledCells: nextCells,
      patchToast: toast,
      crossProtocolWarning: crossWarn,
      selectedFixtureInstanceId: lastAddedId ?? state.selectedFixtureInstanceId,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      _simNextSeq: seq,
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  moveFixturePatch: async (fixtureId, universe, address) => {
    const rolloverSplit = get().rolloverEnabled;
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "move_fixture_patch_command",
        { fixtureId, universe, address, rolloverSplit },
        "Failed to move fixture patch",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }

    const state = get();
    const prevShow = structuredClone(state.showState);
    const fx = prevShow.patch.find((f) => f.id === fixtureId);
    if (!fx) return;

    const outcome = previewPlacement(
      prevShow.patch,
      prevShow.network_outputs.universes,
      fx.name,
      universe,
      address,
      fx.channel_count,
      rolloverSplit,
      fixtureId,
    );
    const nextUnis = [...prevShow.network_outputs.universes];
    for (const u of outcome.autoCreateUniverses) {
      if (!nextUnis.some((e) => e.id === u.id)) nextUnis.push(u);
    }
    nextUnis.sort((a, b) => a.id - b.id);

    const nextPatch = prevShow.patch.map((f) =>
      f.id === fixtureId
        ? { ...f, universe: outcome.universe, address: outcome.address }
        : f,
    );
    const nextShow: ShowStateDto = {
      ...prevShow,
      network_outputs: { ...prevShow.network_outputs, universes: nextUnis },
      patch: nextPatch,
    };
    set({
      showState: nextShow,
      universes: nextUnis,
      usbDmxBindings: computeSimUsbDmxBindings(
        nextUnis,
        state.usbDmxDevices,
        state.preferredUsbDmxSerial,
        state.preferredUsbDmxPort,
        state.outputEnabled,
      ),
      compiledCells: compileCellsLocally(nextPatch, state.fixtureDetailsCache),
      patchToast: outcome.toastMessage,
      crossProtocolWarning: outcome.crossProtocolWarning,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  changeFixtureMode: async (
    fixtureId,
    mode,
    strategy = "strict",
    rolloverSplit,
  ) => {
    const effectiveRollover = rolloverSplit ?? get().rolloverEnabled;
    if (isTauriEnvironment()) {
      try {
        const snapshot = await invoke<ShowSnapshotDto>(
          "change_fixture_mode_command",
          {
            fixtureId,
            mode,
            strategy,
            rolloverSplit: effectiveRollover,
          },
        );
        get().applyShowSnapshot(snapshot);
        return { ok: true };
      } catch (err) {
        const msg = formatErrorMessage(err);
        if (strategy !== "strict") {
          set({ patchToast: msg });
        }
        return { ok: false, error: msg };
      }
    }

    const state = get();
    const prevShow = structuredClone(state.showState);
    const fx = prevShow.patch.find((f) => f.id === fixtureId);
    if (!fx) {
      return { ok: false, error: `fixture '${fixtureId}' not found` };
    }
    const detail =
      state.fixtureDetailsCache[fx.profile] ??
      webSimGetCatalogFixtureDetail(fx.profile);
    const modeInfo = detail?.expanded_modes.find((m) => m.name === mode);
    if (!modeInfo) {
      return {
        ok: false,
        error: `mode '${mode}' not found on '${fx.profile}'`,
      };
    }
    if (fx.mode === mode && fx.channel_count === modeInfo.channel_count) {
      return { ok: true };
    }

    const outcome = planModeSwitchLocally(
      prevShow.patch,
      prevShow.network_outputs.universes,
      fixtureId,
      modeInfo.channel_count,
      strategy,
      effectiveRollover,
    );
    if (!outcome) {
      return { ok: false, error: `fixture '${fixtureId}' not found` };
    }
    if (outcome.kind === "conflict") {
      const names = outcome.conflict.collidingFixtures
        .map(
          (c) =>
            `${c.name} (U${c.universe}.${String(c.address).padStart(3, "0")})`,
        )
        .join(", ");
      const msg =
        outcome.conflict.overflowsUniverseBoundary &&
        outcome.conflict.collidingFixtures.length === 0
          ? `Mode '${mode}' (${modeInfo.channel_count}ch) overflows Universe ${fx.universe} channel 512`
          : `Mode '${mode}' (${modeInfo.channel_count}ch) collides with ${names}`;
      return { ok: false, error: msg };
    }

    const { plan } = outcome;
    const nextUnis = [...prevShow.network_outputs.universes];
    for (const u of plan.autoCreateUniverses) {
      if (!nextUnis.some((e) => e.id === u.id)) nextUnis.push(u);
    }
    nextUnis.sort((a, b) => a.id - b.id);

    const shiftedById = new Map(plan.shiftedFixtures.map((s) => [s.id, s]));
    const nextPatch = prevShow.patch.map((f) => {
      if (f.id === fixtureId) {
        return {
          ...f,
          mode,
          channel_count: modeInfo.channel_count,
          universe: plan.targetUniverse,
          address: plan.targetAddress,
        };
      }
      const shifted = shiftedById.get(f.id);
      if (shifted) {
        return {
          ...f,
          universe: shifted.afterUniverse,
          address: shifted.afterAddress,
        };
      }
      return f;
    });

    const nextDetailsCache = detail
      ? { ...state.fixtureDetailsCache, [fx.profile]: detail }
      : state.fixtureDetailsCache;
    const nextShow: ShowStateDto = {
      ...prevShow,
      network_outputs: { ...prevShow.network_outputs, universes: nextUnis },
      patch: nextPatch,
    };
    const toast =
      plan.shiftedFixtures.length > 0
        ? `Switched ${fx.name} to ${mode} (${modeInfo.channel_count}ch) and shifted ${plan.shiftedFixtures.length} following fixture(s)`
        : plan.targetUniverse !== fx.universe ||
            plan.targetAddress !== fx.address
          ? `Switched ${fx.name} to ${mode} (${modeInfo.channel_count}ch) and moved to U${plan.targetUniverse}.${String(plan.targetAddress).padStart(3, "0")}`
          : `Switched ${fx.name} to ${mode} (${modeInfo.channel_count}ch)`;

    set({
      showState: nextShow,
      fixtureDetailsCache: nextDetailsCache,
      universes: nextUnis,
      usbDmxBindings: computeSimUsbDmxBindings(
        nextUnis,
        state.usbDmxDevices,
        state.preferredUsbDmxSerial,
        state.preferredUsbDmxPort,
        state.outputEnabled,
      ),
      compiledCells: compileCellsLocally(nextPatch, nextDetailsCache),
      patchToast: toast,
      crossProtocolWarning: plan.crossProtocolWarning,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    return { ok: true };
  },

  batchUnpatchFixtures: async (fixtureIds) => {
    const uniqueIds = Array.from(new Set(fixtureIds));
    if (uniqueIds.length === 0) return;
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "batch_unpatch_fixtures_command",
        { fixtureIds: uniqueIds },
        "Failed to unpatch fixtures",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }

    const state = get();
    const idSet = new Set(uniqueIds);
    const prevShow = structuredClone(state.showState);
    const nextPatch = prevShow.patch.filter((f) => !idSet.has(f.id));
    const removedCount = prevShow.patch.length - nextPatch.length;
    if (removedCount === 0) return;
    const nextShow: ShowStateDto = { ...prevShow, patch: nextPatch };
    set({
      showState: nextShow,
      compiledCells: compileCellsLocally(nextPatch, state.fixtureDetailsCache),
      selectedFixtureInstanceId:
        state.selectedFixtureInstanceId &&
        idSet.has(state.selectedFixtureInstanceId)
          ? (nextPatch[0]?.id ?? null)
          : state.selectedFixtureInstanceId,
      patchToast: `Unpatched ${removedCount} fixture(s)`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  batchUpdateFixtureRoles: async (fixtureIds, role) => {
    const uniqueIds = Array.from(new Set(fixtureIds));
    if (uniqueIds.length === 0) return;
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "batch_update_fixture_roles_command",
        { fixtureIds: uniqueIds, role },
        "Failed to update fixture categories",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }

    const state = get();
    const idSet = new Set(uniqueIds);
    const prevShow = structuredClone(state.showState);
    let changed = 0;
    const nextPatch = prevShow.patch.map((f) => {
      if (!idSet.has(f.id) || (f.role ?? null) === role) return f;
      changed += 1;
      return { ...f, role };
    });
    if (changed === 0) return;
    const nextShow: ShowStateDto = { ...prevShow, patch: nextPatch };
    set({
      showState: nextShow,
      patchToast: role
        ? `Set Auto-Pilot category to ${role} on ${changed} fixture(s)`
        : `Cleared Auto-Pilot category on ${changed} fixture(s)`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
  },

  batchUpdateFixtureCalibration: async (fixtureIds, calibration) => {
    const uniqueIds = Array.from(new Set(fixtureIds));
    if (uniqueIds.length === 0) return;
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "batch_update_fixture_calibration_command",
        { fixtureIds: uniqueIds, calibration },
        "Failed to update fixture calibration",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }

    const state = get();
    const idSet = new Set(uniqueIds);
    const prevShow = structuredClone(state.showState);
    let changed = 0;
    const nextPatch = prevShow.patch.map((f) => {
      if (!idSet.has(f.id)) return f;
      changed += 1;
      return { ...f, calibration };
    });
    if (changed === 0) return;
    const nextShow: ShowStateDto = { ...prevShow, patch: nextPatch };
    set({
      showState: nextShow,
      patchToast: `Updated calibration on ${changed} fixture(s)`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  renameFixture: async (fixtureId, name) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "rename_fixture_command",
        { fixtureId, name: trimmed },
        "Rename fixture failed",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    if (!prevShow.patch.some((f) => f.id === fixtureId)) return;
    const nextShow: ShowStateDto = {
      ...prevShow,
      patch: prevShow.patch.map((f) =>
        f.id === fixtureId ? { ...f, name: trimmed } : f,
      ),
    };
    const nextRev = state.showRevision + 1;
    set({
      showRevision: nextRev,
      showState: nextShow,
      compiledCells: compileCellsLocally(nextShow.patch, state.fixtureDetailsCache),
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }].slice(-200),
      _simRedo: [],
      canUndo: true,
      canRedo: false,
      isDirty: true,
      patchToast: `Renamed fixture to ${trimmed}`,
    });
  },

  unpatchFixture: async (fixtureId) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "unpatch_fixture_command",
        { fixtureId },
        "Failed to unpatch fixture",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }

    const state = get();
    const prevShow = structuredClone(state.showState);
    const removed = prevShow.patch.find((f) => f.id === fixtureId);
    if (!removed) return;
    const nextPatch = prevShow.patch.filter((f) => f.id !== fixtureId);
    const nextShow: ShowStateDto = { ...prevShow, patch: nextPatch };
    set({
      showState: nextShow,
      compiledCells: compileCellsLocally(nextPatch, state.fixtureDetailsCache),
      patchToast: `Removed ${removed.name} from patch`,
      selectedFixtureInstanceId:
        state.selectedFixtureInstanceId === fixtureId
          ? null
          : state.selectedFixtureInstanceId,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  batchUpdateFixtureGridPos: async (updates) => {
    if (updates.length === 0) return;
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "batch_update_fixture_grid_pos_command",
        { updates },
        "Failed to arrange fixtures on 2D stage",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }

    const state = get();
    const prevShow = structuredClone(state.showState);
    const map = new Map<string, GridPos>(updates);
    const nextPatch = prevShow.patch.map((f) => {
      const pos = map.get(f.id);
      return pos ? { ...f, grid_pos: pos } : f;
    });
    const nextShow: ShowStateDto = { ...prevShow, patch: nextPatch };
    const nextUndo = [...state._simUndo, { show: prevShow, coalesceKey: null }];

    set({
      showState: nextShow,
      compiledCells: compileCellsLocally(nextPatch, state.fixtureDetailsCache),
      _simUndo: nextUndo,
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
      patchToast: "Arranged fixtures on 2D stage",
    });
  },

  updateFixtureGridPos: async (fixtureId, gridPos, coalesceKey) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "update_fixture_grid_pos_command",
        { fixtureId, gridPos, coalesceKey: coalesceKey ?? null },
        "Failed to update fixture position",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }

    const state = get();
    const prevShow = structuredClone(state.showState);
    const nextPatch = prevShow.patch.map((f) =>
      f.id === fixtureId ? { ...f, grid_pos: gridPos } : f,
    );
    const nextShow: ShowStateDto = { ...prevShow, patch: nextPatch };
    const top = state._simUndo[state._simUndo.length - 1];
    const nextUndo =
      coalesceKey && top && top.coalesceKey === coalesceKey
        ? state._simUndo
        : [...state._simUndo, { show: prevShow, coalesceKey: coalesceKey ?? null }];

    set({
      showState: nextShow,
      compiledCells: compileCellsLocally(nextPatch, state.fixtureDetailsCache),
      _simUndo: nextUndo,
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: nextUndo.length > 0,
      canRedo: false,
    });
  },

  updateFixtureCalibration: async (fixtureId, calibration, coalesceKey) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "update_fixture_calibration_command",
        { fixtureId, calibration, coalesceKey: coalesceKey ?? null },
        "Failed to update fixture calibration",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }

    const state = get();
    const prevShow = structuredClone(state.showState);
    const nextPatch = prevShow.patch.map((f) =>
      f.id === fixtureId ? { ...f, calibration } : f,
    );
    const nextShow: ShowStateDto = { ...prevShow, patch: nextPatch };
    const top = state._simUndo[state._simUndo.length - 1];
    const nextUndo =
      coalesceKey && top && top.coalesceKey === coalesceKey
        ? state._simUndo
        : [...state._simUndo, { show: prevShow, coalesceKey: coalesceKey ?? null }];

    set({
      showState: nextShow,
      _simUndo: nextUndo,
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: nextUndo.length > 0,
      canRedo: false,
    });
  },

  updateFixtureStageBounds: async (fixtureId, stageBounds, coalesceKey) => {
    const sanitized = sanitizeStageBounds(stageBounds);
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "update_fixture_stage_bounds_command",
        { fixtureId, stageBounds: sanitized, coalesceKey: coalesceKey ?? null },
        "Failed to update fixture stage bounds",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }

    const state = get();
    const prevShow = structuredClone(state.showState);
    const nextPatch = prevShow.patch.map((f) =>
      f.id === fixtureId ? { ...f, stage_bounds: sanitized } : f,
    );
    const nextShow: ShowStateDto = { ...prevShow, patch: nextPatch };
    const top = state._simUndo[state._simUndo.length - 1];
    const nextUndo =
      coalesceKey && top && top.coalesceKey === coalesceKey
        ? state._simUndo
        : [...state._simUndo, { show: prevShow, coalesceKey: coalesceKey ?? null }];

    set({
      showState: nextShow,
      _simUndo: nextUndo,
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: nextUndo.length > 0,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  updateFixtureRole: async (fixtureId, role) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "update_fixture_role_command",
        { fixtureId, role },
        "Failed to update fixture category",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }

    const state = get();
    const existing = state.showState.patch.find((f) => f.id === fixtureId);
    if (!existing || (existing.role ?? null) === role) return;
    const prevShow = structuredClone(state.showState);
    const nextPatch = prevShow.patch.map((f) => {
      if (f.id !== fixtureId) return f;
      if (role) return { ...f, role };
      const { role: _omit, ...rest } = f;
      return rest;
    });
    const nextShow: ShowStateDto = { ...prevShow, patch: nextPatch };
    const nextUndo = [...state._simUndo, { show: prevShow, coalesceKey: null }];
    set({
      showState: nextShow,
      _simUndo: nextUndo,
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: nextUndo.length > 0,
      canRedo: false,
      patchToast: role
        ? `Set Auto-Pilot category to ${role}`
        : "Cleared Auto-Pilot category (Global)",
    });
  },

  autoDetectFixtureRoles: async (overwriteExisting) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "auto_detect_fixture_roles_command",
        { overwriteExisting: overwriteExisting ?? null },
        "Failed to auto-detect fixture categories",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }

    const state = get();
    const prevShow = structuredClone(state.showState);
    const hasUnassigned = prevShow.patch.some((f) => !f.role);
    const overwrite = overwriteExisting ?? !hasUnassigned;
    let changed = 0;
    const nextPatch = prevShow.patch.map((fx) => {
      if (!overwrite && fx.role) return fx;
      const summary = state.fixtureSummaries.find((s) => s.id === fx.profile);
      const detail = state.fixtureDetailsCache[fx.profile];
      const categories = detail?.summary.categories ?? summary?.categories ?? [];
      const expanded = detail?.expanded_modes.find((m) => m.name === fx.mode);
      const modeSummary = summary?.modes.find((m) => m.name === fx.mode);
      const cellCount =
        expanded?.cells.length ?? modeSummary?.cell_count ?? summary?.pixel_count ?? 1;
      const hasShutter =
        expanded?.channels.some(
          (c) =>
            typeof c.role === "object" &&
            c.role !== null &&
            "ShutterStrobe" in c.role,
        ) ?? false;
      const hasColor =
        expanded?.channels.some(
          (c) =>
            typeof c.role === "object" &&
            c.role !== null &&
            ("ColorIntensity" in c.role || "WheelSlot" in c.role),
        ) ?? false;
      const suggested = suggestFixtureRole(
        categories,
        cellCount,
        hasShutter,
        hasColor,
      );
      if ((fx.role ?? null) === suggested) return fx;
      changed += 1;
      if (suggested) return { ...fx, role: suggested };
      const { role: _omit, ...rest } = fx;
      return rest;
    });

    if (changed === 0) {
      set({
        patchToast: "All fixture categories already match detected profiles",
      });
      return;
    }
    const nextShow: ShowStateDto = { ...prevShow, patch: nextPatch };
    const nextUndo = [...state._simUndo, { show: prevShow, coalesceKey: null }];
    set({
      showState: nextShow,
      _simUndo: nextUndo,
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: nextUndo.length > 0,
      canRedo: false,
      patchToast: `Auto-detected Auto-Pilot categories for ${changed} fixture(s)`,
    });
  },

  setRolloverEnabled: async (enabled) => {
    set({ rolloverEnabled: enabled });
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "set_rollover_enabled_command",
        { enabled },
        "Failed to update rollover setting",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
    }
  },

  markUniverseReviewed: async (universeId) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "mark_universe_reviewed_command",
        { universeId },
        "Failed to mark universe reviewed",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    set((state) => {
      const nextUnis = state.showState.network_outputs.universes.map((u) =>
        u.id === universeId ? { ...u, review_output: false } : u,
      );
      return {
        universes: nextUnis,
        showState: {
          ...state.showState,
          network_outputs: {
            ...state.showState.network_outputs,
            universes: nextUnis,
          },
        },
      };
    });
  },

  undoShow: async () => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "undo_command",
        undefined,
        "Undo failed",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }

    const state = get();
    if (state._simUndo.length === 0) return;
    const entry = state._simUndo[state._simUndo.length - 1];
    const current = structuredClone(state.showState);
    const nextUndo = state._simUndo.slice(0, -1);
    const nextRedo = [
      ...state._simRedo,
      { show: current, coalesceKey: null },
    ];
    const nextIsDirty =
      state._savedShowJson !== null
        ? JSON.stringify(entry.show) !== state._savedShowJson
        : nextUndo.length > 0;
    set({
      showState: entry.show,
      universes: entry.show.network_outputs.universes,
      usbDmxBindings: computeSimUsbDmxBindings(
        entry.show.network_outputs.universes,
        state.usbDmxDevices,
        state.preferredUsbDmxSerial,
        state.preferredUsbDmxPort,
        state.outputEnabled,
      ),
      compiledCells: compileCellsLocally(
        entry.show.patch,
        state.fixtureDetailsCache,
      ),
      patchToast: "Undid last change",
      _simUndo: nextUndo,
      _simRedo: nextRedo,
      showRevision: state.showRevision + 1,
      isDirty: nextIsDirty,
      canUndo: nextUndo.length > 0,
      canRedo: nextRedo.length > 0,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  redoShow: async () => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "redo_command",
        undefined,
        "Redo failed",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }

    const state = get();
    if (state._simRedo.length === 0) return;
    const entry = state._simRedo[state._simRedo.length - 1];
    const current = structuredClone(state.showState);
    const nextRedo = state._simRedo.slice(0, -1);
    const nextUndo = [
      ...state._simUndo,
      { show: current, coalesceKey: null },
    ];
    const nextIsDirty =
      state._savedShowJson !== null
        ? JSON.stringify(entry.show) !== state._savedShowJson
        : true;
    set({
      showState: entry.show,
      universes: entry.show.network_outputs.universes,
      usbDmxBindings: computeSimUsbDmxBindings(
        entry.show.network_outputs.universes,
        state.usbDmxDevices,
        state.preferredUsbDmxSerial,
        state.preferredUsbDmxPort,
        state.outputEnabled,
      ),
      compiledCells: compileCellsLocally(
        entry.show.patch,
        state.fixtureDetailsCache,
      ),
      patchToast: "Redid change",
      _simUndo: nextUndo,
      _simRedo: nextRedo,
      showRevision: state.showRevision + 1,
      isDirty: nextIsDirty,
      canUndo: nextUndo.length > 0,
      canRedo: nextRedo.length > 0,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  exportShowXml: async () => {
    if (isTauriEnvironment()) {
      return await invoke<string>("export_show_xml_command");
    }
    return serializeShowXmlLocally(get().showState);
  },

  importShowXml: async (xmlStr, fileHandle = null) => {
    if (isTauriEnvironment()) {
      const snapshot = await invoke<ShowSnapshotDto>("import_show_xml_command", {
        xmlStr,
      });
      savedProjectFileHandle = fileHandle;
      get().applyShowSnapshot(snapshot, { markClean: true, replaceBanks: true });
      set({
        selectedFixtureInstanceId: null,
        selectedFixtureIds: [],
        selectedCellIndices: [],
        selectedTimelineClip: null,
        selectedTimelineTransition: null,
        activeGroupFilterId: "all",
        activeScenes: [],
        activeTimelineId: snapshot.show.timelines[0]?.id ?? null,
        timelinePlaying: false,
        timelinePlayheadSec: 0,
      });
      await get().checkShowAudioFiles();
      return;
    }

    const state = get();
    const imported = parseShowXmlLocally(xmlStr, state.fixtureDetailsCache);
    savedProjectFileHandle = fileHandle;
    const nextRev = state.showRevision + 1;
    const nextBanks: string[] = [];
    for (const sc of imported.scenes) {
      const b = sc.bank?.trim();
      if (b && !nextBanks.includes(b)) {
        nextBanks.push(b);
      }
    }
    const importedGroupStrips: Record<string, GroupMixerStripState> = {};
    for (const [grp, s] of Object.entries(imported.group_mixer_strips ?? {})) {
      const validMode =
        s.mode === "full" ||
        s.mode === "exclusive_full" ||
        s.mode === "blackout"
          ? s.mode
          : "normal";
      importedGroupStrips[grp] = {
        dimmer: s.dimmer,
        hueShiftDeg: s.hue_shift_deg,
        saturation: s.saturation,
        strobeEnabled: s.strobe_enabled,
        strobeHz: s.strobe_hz,
        mode: validMode,
        flashActive: false,
        exclusiveFlashActive: false,
      };
    }
    const importedBpm =
      Number.isFinite(imported.bpm) && imported.bpm >= 20 && imported.bpm <= 300
        ? imported.bpm
        : 120;
    set({
      showState: imported,
      universes: imported.network_outputs.universes,
      usbDmxBindings: computeSimUsbDmxBindings(
        imported.network_outputs.universes,
        state.usbDmxDevices,
        state.preferredUsbDmxSerial,
        state.preferredUsbDmxPort,
        state.outputEnabled,
      ),
      compiledCells: compileCellsLocally(
        imported.patch,
        state.fixtureDetailsCache,
      ),
      sceneBanks: nextBanks.length > 0 ? nextBanks : ["Bank 1"],
      bankColors: { ...(imported.bank_colors ?? {}) },
      bankEnergyTiers: { ...(imported.bank_energy_tiers ?? {}) },
      autopilotColorBanks: [...(imported.autopilot_color_banks ?? [])],
      keyBindings: { ...(imported.key_bindings ?? {}) },
      groupMixerStrips: importedGroupStrips,
      activeScenes: [],
      activeTimelineId: imported.timelines[0]?.id ?? null,
      timelinePlaying: false,
      timelinePlayheadSec: 0,
      liveBpm: importedBpm,
      selectedSceneId: imported.scenes[0]?.id ?? null,
      selectedFixtureInstanceId: null,
      selectedFixtureIds: [],
      selectedCellIndices: [],
      selectedTimelineClip: null,
      selectedTimelineTransition: null,
      activeGroupFilterId: "all",
      parkedChannels: {},
      projectLoadNonce: state.projectLoadNonce + 1,
      patchToast: "Imported .takt.xml show",
      showRevision: nextRev,
      savedRevision: nextRev,
      isDirty: false,
      _savedShowJson: JSON.stringify(imported),
      _simUndo: [],
      _simRedo: [],
      canUndo: false,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    await get().checkShowAudioFiles();
  },

  checkShowAudioFiles: async () => {
    const timelines = get().showState.timelines;
    const refs = collectShowAudioRefs(timelines);
    if (refs.length === 0) {
      set({ missingAudioFiles: [], missingAudioModalOpen: false });
      return [];
    }

    const unresolvedRefs: typeof refs = [];
    for (const ref of refs) {
      if (getDecodedAudioAsset(ref.key)) {
        continue;
      }

      if (isTauriEnvironment()) {
        try {
          const { bytes, resolvedPath, fileName } =
            await readAudioBytesFromTauriPath(ref.key);
          rememberAudioSearchDir(extractParentDir(resolvedPath));
          const { analysis } = await decodeAudioBytes(bytes, ref.key, fileName);
          get().setClipAudioAnalysis(ref.key, analysis, ref.timelineIds[0]);
          continue;
        } catch {
          // File not found at saved literal path -> try project folder and remembered folders below
        }
      }

      unresolvedRefs.push(ref);
    }

    // Automatic fallback search in the project's folder and previously used audio folders
    let remainingRefs = unresolvedRefs;
    if (isTauriEnvironment() && remainingRefs.length > 0) {
      const candidateDirs: string[] = [];
      const seenLower = new Set<string>();
      const pushDir = (dir: string | null | undefined) => {
        const clean = dir?.trim();
        if (!clean) return;
        const lower = clean.toLowerCase();
        if (seenLower.has(lower)) return;
        seenLower.add(lower);
        candidateDirs.push(clean);
      };

      pushDir(extractParentDir(get().currentProjectPath));
      for (const dir of loadAudioSearchDirsFromStorage()) {
        pushDir(dir);
      }

      const resolvedKeys = new Set<string>();
      for (const dir of candidateDirs) {
        const stillMissing = remainingRefs.filter((r) => !resolvedKeys.has(r.key));
        if (stillMissing.length === 0) break;
        try {
          const matches = await invoke<ResolvedAudioMatchDto[]>(
            "resolve_audio_in_folder_command",
            {
              folderPath: dir,
              fileNames: stillMissing.map((r) => r.key),
            },
          );
          for (const m of matches) {
            const ref = stillMissing.find((r) => r.key === m.requested);
            if (!ref || resolvedKeys.has(ref.key)) continue;
            try {
              const { bytes, fileName } = await readAudioBytesFromTauriPath(
                m.resolved_path,
              );
              const { analysis } = await decodeAudioBytes(bytes, ref.key, fileName);
              get().setClipAudioAnalysis(ref.key, analysis, ref.timelineIds[0]);
              resolvedKeys.add(ref.key);
            } catch {
              // Unreadable candidate; continue trying other folders
            }
          }
        } catch {
          // Folder no longer exists or unreadable; skip
        }
      }
      remainingRefs = remainingRefs.filter((r) => !resolvedKeys.has(r.key));
    }

    const missing: MissingAudioFileEntry[] = remainingRefs.map((ref) => ({
      originalKey: ref.key,
      baseName: ref.baseName,
      timelineIds: ref.timelineIds,
      resolved: false,
    }));

    set({
      missingAudioFiles: missing,
      missingAudioModalOpen: missing.length > 0,
    });
    return missing;
  },

  pickNativeAudioFile: async (title) => {
    if (!isTauriEnvironment()) return null;
    try {
      const picked = await invoke<string | null>("pick_audio_file_command", {
        title: title ?? null,
      });
      if (picked) {
        rememberAudioSearchDir(extractParentDir(picked));
      }
      return picked ?? null;
    } catch {
      return null;
    }
  },

  pickNativeAudioFolder: async (title) => {
    if (!isTauriEnvironment()) return null;
    try {
      const picked = await invoke<string | null>("pick_audio_folder_command", {
        title: title ?? null,
      });
      return picked ?? null;
    } catch {
      return null;
    }
  },

  loadAudioFileFromPath: async (filePath, sensitivity = 0.65) => {
    const { bytes, resolvedPath, fileName } =
      await readAudioBytesFromTauriPath(filePath);
    rememberAudioSearchDir(extractParentDir(resolvedPath));
    const { asset, analysis } = await decodeAudioBytes(
      bytes,
      resolvedPath,
      fileName,
      sensitivity,
    );
    return { asset, analysis, resolvedPath };
  },

  relinkMissingAudioWithFile: async (originalKey, file) => {
    const entry = get().missingAudioFiles.find(
      (f) => f.originalKey === originalKey,
    );
    const newKey =
      file.name.toLowerCase() ===
      extractAudioFileName(originalKey).toLowerCase()
        ? originalKey
        : file.name;
    const { analysis } = await decodeAudioFile(file, 0.65, newKey);
    get().setClipAudioAnalysis(newKey, analysis, entry?.timelineIds[0]);

    if (newKey !== originalKey) {
      const affected = get().showState.timelines.filter(
        (tl) =>
          tl.audio_track?.file === originalKey ||
          tl.tracks.some((tr) =>
            tr.clips.some((c) => c.audio_file === originalKey),
          ),
      );
      for (const tl of affected) {
        const updated: TimelineDef = {
          ...tl,
          audio_track:
            tl.audio_track?.file === originalKey
              ? { ...tl.audio_track, file: newKey }
              : tl.audio_track,
          tracks: tl.tracks.map((tr) => ({
            ...tr,
            clips: tr.clips.map((c) =>
              c.audio_file === originalKey ? { ...c, audio_file: newKey } : c,
            ),
          })),
        };
        await get().upsertTimeline(updated);
      }
    }

    set((state) => ({
      missingAudioFiles: state.missingAudioFiles.map((f) =>
        f.originalKey === originalKey
          ? { ...f, resolved: true, resolvedPath: file.name }
          : f,
      ),
    }));
  },

  relinkMissingAudioWithPath: async (originalKey, filePath) => {
    if (!isTauriEnvironment()) {
      return {
        ok: false,
        message: "Direct path loading requires the desktop app; use Browse File.",
      };
    }
    try {
      const { bytes, resolvedPath, fileName } =
        await readAudioBytesFromTauriPath(filePath);
      rememberAudioSearchDir(extractParentDir(resolvedPath));
      const entry = get().missingAudioFiles.find(
        (f) => f.originalKey === originalKey,
      );
      const newKey = resolvedPath;
      const { analysis } = await decodeAudioBytes(bytes, newKey, fileName);
      get().setClipAudioAnalysis(newKey, analysis, entry?.timelineIds[0]);

      if (newKey !== originalKey) {
        const affected = get().showState.timelines.filter(
          (tl) =>
            tl.audio_track?.file === originalKey ||
            tl.tracks.some((tr) =>
              tr.clips.some((c) => c.audio_file === originalKey),
            ),
        );
        for (const tl of affected) {
          const updated: TimelineDef = {
            ...tl,
            audio_track:
              tl.audio_track?.file === originalKey
                ? {
                    ...tl.audio_track,
                    file: newKey,
                    abs_fallback: newKey,
                  }
                : tl.audio_track,
            tracks: tl.tracks.map((tr) => ({
              ...tr,
              clips: tr.clips.map((c) =>
                c.audio_file === originalKey ? { ...c, audio_file: newKey } : c,
              ),
            })),
          };
          await get().upsertTimeline(updated);
        }
      }

      set((state) => ({
        missingAudioFiles: state.missingAudioFiles.map((f) =>
          f.originalKey === originalKey
            ? { ...f, resolved: true, resolvedPath }
            : f,
        ),
      }));
      return { ok: true, message: `Relinked ${fileName}.` };
    } catch (err) {
      return {
        ok: false,
        message:
          err instanceof Error ? err.message : String(err || "File not found"),
      };
    }
  },

  relinkMissingAudioFromFolderFiles: async (files) => {
    const byLowerName = new Map<string, File>();
    for (const f of files) {
      const lower = f.name.toLowerCase();
      if (!byLowerName.has(lower)) {
        byLowerName.set(lower, f);
      }
    }

    const unresolved = get().missingAudioFiles.filter((f) => !f.resolved);
    let matched = 0;
    for (const entry of unresolved) {
      const hit = byLowerName.get(entry.baseName.toLowerCase());
      if (hit) {
        await get().relinkMissingAudioWithFile(entry.originalKey, hit);
        matched += 1;
      }
    }
    return matched;
  },

  relinkMissingAudioFromFolderPath: async (folderPath) => {
    if (!isTauriEnvironment()) {
      return {
        matched: 0,
        message: "Folder path scan requires the desktop app; use Browse Folder.",
      };
    }
    const unresolved = get().missingAudioFiles.filter((f) => !f.resolved);
    if (unresolved.length === 0) {
      return { matched: 0, message: "All audio files are already relinked." };
    }
    try {
      const matches = await invoke<ResolvedAudioMatchDto[]>(
        "resolve_audio_in_folder_command",
        {
          folderPath,
          fileNames: unresolved.map((u) => u.originalKey),
        },
      );
      let matched = 0;
      for (const m of matches) {
        const res = await get().relinkMissingAudioWithPath(
          m.requested,
          m.resolved_path,
        );
        if (res.ok) matched += 1;
      }
      if (matched > 0) {
        rememberAudioSearchDir(folderPath);
      }
      return {
        matched,
        message:
          matched > 0
            ? `Relinked ${matched} audio file${matched === 1 ? "" : "s"} from folder.`
            : "No matching audio files found in that folder.",
      };
    } catch (err) {
      return {
        matched: 0,
        message:
          err instanceof Error
            ? err.message
            : String(err || "Folder scan failed"),
      };
    }
  },

  dismissMissingAudioModal: () => {
    set({ missingAudioModalOpen: false });
  },

  dismissMissingFixtureModal: () => {
    set({ missingFixtureModalOpen: false });
  },

  importMissingFixtureJson: async (profileId, rawJson) => {
    if (isTauriEnvironment()) {
      try {
        const snapshot = await invoke<ShowSnapshotDto>(
          "import_missing_fixture_json_command",
          { profileId, rawJson },
        );
        get().applyShowSnapshot(snapshot);
        await get().loadFixtures();
        return {
          ok: true,
          message: snapshot.toast ?? `Imported fixture profile "${profileId}".`,
        };
      } catch (err) {
        const msg = formatErrorMessage(err);
        set({ patchToast: `Failed to import fixture: ${msg}` });
        return { ok: false, message: msg };
      }
    }
    const validation = validateAndExpandOflLocally(rawJson);
    if (!validation.valid) {
      const msg =
        validation.issues.map((i) => i.message).join("; ") ||
        "Invalid OFL fixture JSON";
      return { ok: false, message: msg };
    }
    const parsed = JSON.parse(rawJson) as {
      name?: string;
      shortName?: string;
      categories?: string[];
    };
    const detail: FixtureDetail = {
      summary: {
        id: profileId,
        name: parsed.name || profileId,
        short_name: parsed.shortName || parsed.name || profileId,
        origin: "user_local",
        categories: parsed.categories ?? [],
        pixel_count: validation.pixel_count,
        modes: validation.expanded_modes.map((m) => ({
          name: m.name,
          short_name: m.short_name,
          channel_count: m.channel_count,
          cell_count: m.cells.length,
        })),
      },
      raw_json: rawJson,
      expanded_modes: validation.expanded_modes,
    };
    set((state) => {
      const nextCache = { ...state.fixtureDetailsCache, [profileId]: detail };
      const nextSummaries = [
        ...state.fixtureSummaries.filter((s) => s.id !== profileId),
        detail.summary,
      ].sort(compareFixtureSummaries);
      const nextMissing = state.missingFixtures.filter(
        (m) => m.profile !== profileId,
      );
      return {
        fixtureDetailsCache: nextCache,
        fixtureSummaries: nextSummaries,
        compiledCells: compileCellsLocally(state.showState.patch, nextCache),
        missingFixtures: nextMissing,
        missingFixtureModalOpen:
          nextMissing.length > 0 ? state.missingFixtureModalOpen : false,
        patchToast: `Imported fixture profile ${detail.summary.name}`,
      };
    });
    return { ok: true, message: `Imported fixture profile "${detail.summary.name}".` };
  },

  remapMissingFixture: async (oldProfile, oldMode, newProfile, newMode) => {
    if (isTauriEnvironment()) {
      try {
        const snapshot = await invoke<ShowSnapshotDto>(
          "remap_missing_fixture_command",
          { oldProfile, oldMode, newProfile, newMode },
        );
        get().applyShowSnapshot(snapshot);
        return {
          ok: true,
          message:
            snapshot.toast ?? `Remapped "${oldProfile}" to "${newProfile}".`,
        };
      } catch (err) {
        const msg = formatErrorMessage(err);
        set({ patchToast: `Failed to remap fixture: ${msg}` });
        return { ok: false, message: msg };
      }
    }
    const state = get();
    const detail = state.fixtureDetailsCache[newProfile];
    const mode = detail?.expanded_modes.find((m) => m.name === newMode);
    if (!detail || !mode) {
      return {
        ok: false,
        message: `Target profile "${newProfile}" or mode "${newMode}" not found.`,
      };
    }
    const nextShow = structuredClone(state.showState);
    let count = 0;
    for (const fx of nextShow.patch) {
      if (fx.profile === oldProfile && fx.mode === oldMode) {
        fx.profile = newProfile;
        fx.mode = newMode;
        fx.channel_count = mode.channel_count;
        count += 1;
      }
    }
    const nextMissing = state.missingFixtures.filter(
      (m) => !(m.profile === oldProfile && m.mode === oldMode),
    );
    set({
      showState: nextShow,
      compiledCells: compileCellsLocally(
        nextShow.patch,
        state.fixtureDetailsCache,
      ),
      missingFixtures: nextMissing,
      missingFixtureModalOpen:
        nextMissing.length > 0 ? state.missingFixtureModalOpen : false,
      patchToast: `Remapped ${count} fixture(s) to ${newProfile} (${newMode})`,
    });
    return {
      ok: true,
      message: `Remapped ${count} fixture(s) to ${newProfile} (${newMode}).`,
    };
  },

  removeMissingFixtureInstances: async (fixtureIds) => {
    for (const id of fixtureIds) {
      await get().unpatchFixture(id);
    }
  },

  upsertColorPalette: async (palette) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "upsert_color_palette_command",
        { palette },
        "Failed to save color palette",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    const exists = prevShow.color_palettes.some((p) => p.id === palette.id);
    const nextPalettes = exists
      ? prevShow.color_palettes.map((p) => (p.id === palette.id ? palette : p))
      : [...prevShow.color_palettes, palette];
    set({
      showState: { ...prevShow, color_palettes: nextPalettes },
      patchToast: `Saved color palette ${palette.name}`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  deleteColorPalette: async (id) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "delete_color_palette_command",
        { id },
        "Failed to delete color palette",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    set({
      showState: {
        ...prevShow,
        color_palettes: prevShow.color_palettes.filter((p) => p.id !== id),
      },
      patchToast: `Deleted color palette ${id}`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  upsertDimmerPalette: async (palette) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "upsert_dimmer_palette_command",
        { palette },
        "Failed to save dimmer palette",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    const exists = prevShow.dimmer_palettes.some((p) => p.id === palette.id);
    const nextPalettes = exists
      ? prevShow.dimmer_palettes.map((p) => (p.id === palette.id ? palette : p))
      : [...prevShow.dimmer_palettes, palette];
    set({
      showState: { ...prevShow, dimmer_palettes: nextPalettes },
      patchToast: `Saved dimmer palette ${palette.name}`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  deleteDimmerPalette: async (id) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "delete_dimmer_palette_command",
        { id },
        "Failed to delete dimmer palette",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    set({
      showState: {
        ...prevShow,
        dimmer_palettes: prevShow.dimmer_palettes.filter((p) => p.id !== id),
      },
      patchToast: `Deleted dimmer palette ${id}`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  upsertPositionPalette: async (palette) => {
    const clean: PositionPaletteDef = {
      id: palette.id.trim(),
      name: palette.name.trim(),
      pan: Math.max(0, Math.min(1, palette.pan)),
      tilt: Math.max(0, Math.min(1, palette.tilt)),
    };
    if (!clean.id || !clean.name) return;
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "upsert_position_palette_command",
        { palette: clean },
        "Failed to save position palette",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    const cur = prevShow.position_palettes ?? [];
    const exists = cur.some((p) => p.id === clean.id);
    const next = exists ? cur.map((p) => (p.id === clean.id ? clean : p)) : [...cur, clean];
    set({
      showState: { ...prevShow, position_palettes: next },
      patchToast: `Saved position palette ${clean.name}`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  deletePositionPalette: async (id) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "delete_position_palette_command",
        { id },
        "Failed to delete position palette",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    set({
      showState: {
        ...prevShow,
        position_palettes: (prevShow.position_palettes ?? []).filter((p) => p.id !== id),
      },
      patchToast: `Deleted position palette ${id}`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  upsertBeamPalette: async (palette) => {
    const clean: BeamPaletteDef = {
      ...palette,
      id: palette.id.trim(),
      name: palette.name.trim(),
    };
    if (!clean.id || !clean.name) return;
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "upsert_beam_palette_command",
        { palette: clean },
        "Failed to save beam palette",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    const cur = prevShow.beam_palettes ?? [];
    const exists = cur.some((p) => p.id === clean.id);
    const next = exists ? cur.map((p) => (p.id === clean.id ? clean : p)) : [...cur, clean];
    set({
      showState: { ...prevShow, beam_palettes: next },
      patchToast: `Saved beam palette ${clean.name}`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  deleteBeamPalette: async (id) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "delete_beam_palette_command",
        { id },
        "Failed to delete beam palette",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    set({
      showState: {
        ...prevShow,
        beam_palettes: (prevShow.beam_palettes ?? []).filter((p) => p.id !== id),
      },
      patchToast: `Deleted beam palette ${id}`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  setLivePositionOverride: async (target, pan, tilt) => {
    const t = target.trim() || "all";
    const p = Math.max(0, Math.min(1, pan));
    const ti = Math.max(0, Math.min(1, tilt));
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_live_position_override_command",
        { target: t, pan: p, tilt: ti },
        "Failed to set live XY position",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((s) => ({
      livePositionOverrides: { ...s.livePositionOverrides, [t]: { pan: p, tilt: ti } },
    }));
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  clearLivePositionOverride: async (target) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "clear_live_position_override_command",
        { target: target ?? null },
        "Failed to clear live XY position",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((s) => {
      if (!target) return { livePositionOverrides: {} };
      const next = { ...s.livePositionOverrides };
      delete next[target];
      return { livePositionOverrides: next };
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  setLiveBeamOverride: async (target, beam) => {
    const t = target.trim() || "all";
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_live_beam_override_command",
        { target: t, beam },
        "Failed to set live beam override",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((s) => ({
      liveBeamOverrides: {
        ...s.liveBeamOverrides,
        [t]: { ...(s.liveBeamOverrides[t] ?? {}), ...beam },
      },
    }));
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  clearLiveBeamOverride: async (target) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "clear_live_beam_override_command",
        { target: target ?? null },
        "Failed to clear live beam override",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((s) => {
      if (!target) return { liveBeamOverrides: {} };
      const next = { ...s.liveBeamOverrides };
      delete next[target];
      return { liveBeamOverrides: next };
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  rdmDiscover: async (options) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "rdm_discover_command",
        {
          net: options?.net ?? null,
          addresses: options?.addresses ?? null,
          targetIp: options?.targetIp ?? null,
        },
        "Failed to send Art-Net RDM discovery",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      set({ patchToast: "Art-Net RDM discovery requested (ArtTodRequest)" });
      return;
    }
    const existing = get().discoveredRdmDevices;
    set({
      discoveredRdmDevices:
        existing.length > 0 ? existing : createSimulatedRdmDevices(),
      patchToast: "Discovered 2 simulated RDM responders",
    });
  },

  rdmSetDmxAddress: async (uid, dmxAddress) => {
    const addr = Math.max(1, Math.min(512, Math.round(dmxAddress)));
    if (!validateRdmUid(uid)) {
      set({ patchToast: `Invalid RDM UID: ${uid}` });
      return;
    }
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "rdm_set_dmx_address_command",
        { uid, dmxAddress: addr },
        "Failed to set RDM DMX address",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((s) => ({
      discoveredRdmDevices: s.discoveredRdmDevices.map((d) =>
        d.uid === uid ? { ...d, dmx_start_address: addr } : d,
      ),
      patchToast: `RDM ${uid} DMX address set to ${addr}`,
    }));
  },

  rdmSetPersonality: async (uid, personality) => {
    const pers = Math.max(1, Math.round(personality));
    if (!validateRdmUid(uid)) {
      set({ patchToast: `Invalid RDM UID: ${uid}` });
      return;
    }
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "rdm_set_personality_command",
        { uid, personality: pers },
        "Failed to set RDM personality",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((s) => ({
      discoveredRdmDevices: s.discoveredRdmDevices.map((d) => {
        if (d.uid !== uid) return d;
        const pInfo = d.personalities.find((p) => p.index === pers);
        return {
          ...d,
          current_personality: pers,
          dmx_footprint: pInfo?.footprint ?? d.dmx_footprint,
        };
      }),
      patchToast: `RDM ${uid} personality set to #${pers}`,
    }));
  },

  rdmSetIdentify: async (uid, identify) => {
    if (!validateRdmUid(uid)) {
      set({ patchToast: `Invalid RDM UID: ${uid}` });
      return;
    }
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "rdm_set_identify_command",
        { uid, identify },
        "Failed to toggle RDM identify",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((s) => ({
      discoveredRdmDevices: s.discoveredRdmDevices.map((d) =>
        d.uid === uid ? { ...d, identify_active: identify } : d,
      ),
    }));
  },

  upsertGroup: async (group) => {
    const cleanName = group.name.trim();
    const existingGroups = get().showState.groups;
    const duplicate = existingGroups.find(
      (g) =>
        g.id !== group.id &&
        g.name.trim().toLowerCase() === cleanName.toLowerCase(),
    );
    if (duplicate) {
      set({
        patchToast: `Group "${cleanName}" already exists. Choose a unique group name.`,
      });
      return;
    }
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "upsert_group_command",
        { group },
        "Failed to save fixture group",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    const exists = prevShow.groups.some((g) => g.id === group.id);
    const nextGroups = exists
      ? prevShow.groups.map((g) => (g.id === group.id ? group : g))
      : [...prevShow.groups, group];
    set({
      showState: { ...prevShow, groups: nextGroups },
      patchToast: `Saved group ${group.name}`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  deleteGroup: async (id) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "delete_group_command",
        { id },
        "Failed to delete fixture group",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    set({
      showState: {
        ...prevShow,
        groups: prevShow.groups.filter((g) => g.id !== id),
      },
      patchToast: `Deleted group ${id}`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  setLiveLayers: async (layers) => {
    set({ liveLayers: layers });
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_live_layers_command",
        { layers },
        "Failed to update live control layers",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
    } else {
      get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    }
  },

  upsertFxBlock: async (block, coalesceKey) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "upsert_fx_block_command",
        { block, coalesceKey: coalesceKey ?? null },
        "Failed to save FX block",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    const exists = prevShow.fx_library.some((b) => b.id === block.id);
    const nextBlocks = exists
      ? prevShow.fx_library.map((b) => (b.id === block.id ? block : b))
      : [...prevShow.fx_library, block];
    const lastUndo = state._simUndo[state._simUndo.length - 1];
    const shouldCoalesce =
      Boolean(coalesceKey) && lastUndo?.coalesceKey === coalesceKey;
    const nextUndo = shouldCoalesce
      ? state._simUndo
      : [...state._simUndo, { show: prevShow, coalesceKey: coalesceKey ?? null }];
    set({
      showState: { ...prevShow, fx_library: nextBlocks },
      patchToast: `Saved FX block ${block.name}`,
      _simUndo: nextUndo,
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  deleteFxBlock: async (id) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "delete_fx_block_command",
        { id },
        "Failed to delete FX block",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    set({
      showState: {
        ...prevShow,
        fx_library: prevShow.fx_library.filter((b) => b.id !== id),
      },
      patchToast: `Deleted FX block ${id}`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  upsertScene: async (scene) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "upsert_scene_command",
        { scene },
        "Failed to save scene",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    const exists = prevShow.scenes.some((s) => s.id === scene.id);
    const nextScenes = exists
      ? prevShow.scenes.map((s) => (s.id === scene.id ? scene : s))
      : [...prevShow.scenes, scene];
    set({
      showState: { ...prevShow, scenes: nextScenes },
      selectedSceneId: exists ? state.selectedSceneId : scene.id,
      patchToast: `Saved scene ${scene.name}`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  deleteScene: async (id) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "delete_scene_command",
        { id },
        "Failed to delete scene",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    const nextScenes = prevShow.scenes.filter((s) => s.id !== id);
    set({
      showState: {
        ...prevShow,
        scenes: nextScenes,
      },
      selectedSceneId:
        state.selectedSceneId === id
          ? (nextScenes[0]?.id ?? null)
          : state.selectedSceneId,
      multiSelectedSceneIds: state.multiSelectedSceneIds.filter(
        (sid) => sid !== id,
      ),
      patchToast: `Deleted scene ${id}`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  triggerScene: async (sceneId, tSec) => {
    const stateBefore = get();
    const targetScene = stateBefore.showState.scenes.find((s) => s.id === sceneId);
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "trigger_scene_command",
        { sceneId, tSec: tSec ?? null },
        "Failed to trigger scene",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) {
        get().applyEngineSnapshot(snap);
        if (targetScene?.timeline_ref) {
          await get().setTimelineTransport(targetScene.timeline_ref, true, 0, tSec);
        }
      }
      return;
    }
    const state = get();
    const scene = state.showState.scenes.find((s) => s.id === sceneId);
    if (!scene) return;
    const tNow = tSec ?? state.telemetry.tSec;
    const normBank = scene.bank?.trim() ? scene.bank.trim() : null;
    if (state.autopilotStatus.enabled && !state.autopilotStatus.paused_by_manual) {
      const activeProf = (state.showState.energy_profiles ?? []).find(
        (p) => p.id === state.autopilotStatus.active_profile_id,
      );
      const targetBank = activeProf?.target_bank?.trim() || DEFAULT_AUTOPILOT_BANK;
      if (normBank && normBank === targetBank) {
        set({
          autopilotStatus: {
            ...state.autopilotStatus,
            paused_by_manual: true,
          },
        });
      }
    }
    const isStackable = Boolean(normBank && state.stackableBanks[normBank]);

    let releasedTimelineRef: string | null = null;
    const remaining = state.activeScenes
      .filter((inst) => {
        const a = computeSceneAlphaAt(inst, tNow);
        return !(inst.release_t_sec !== null && a <= 1e-6);
      })
      .filter((inst) => inst.scene_id !== sceneId)
      .map((inst) => {
        if (
          normBank &&
          !isStackable &&
          inst.bank === normBank &&
          inst.release_t_sec === null
        ) {
          const prevScene = state.showState.scenes.find((s) => s.id === inst.scene_id);
          if (prevScene?.timeline_ref) {
            releasedTimelineRef = prevScene.timeline_ref;
          }
          return {
            ...inst,
            release_start_alpha: computeSceneAlphaAt(inst, tNow),
            release_t_sec: tNow,
          };
        }
        return inst;
      });

    const seq = state._simSceneSeq;
    const triggerBeat = computeBeatAt(state._simBeatClock, tNow);
    const fadeOv = state.liveFadeOverrideSec;
    const nextInst: ActiveSceneInstance = {
      scene_id: scene.id,
      bank: normBank,
      trigger_t_sec: tNow,
      trigger_beat: triggerBeat,
      trigger_order: seq,
      fade_in_sec: Math.max(0, fadeOv !== null ? fadeOv : scene.fade_in_sec),
      fade_out_sec: Math.max(0, fadeOv !== null ? fadeOv : scene.fade_out_sec),
      release_t_sec: null,
      release_start_alpha: 1,
    };

    const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (scene.timeline_ref) {
      set({
        activeScenes: [...remaining, nextInst],
        _simSceneSeq: seq + 1,
        activeTimelineId: scene.timeline_ref,
        timelinePlaying: true,
        timelinePlayheadSec: 0,
        timelinePlayheadAnchorMs: nowMs,
        _simTimelineAnchorTSec: tNow,
      });
    } else if (releasedTimelineRef && state.activeTimelineId === releasedTimelineRef) {
      set({
        activeScenes: [...remaining, nextInst],
        _simSceneSeq: seq + 1,
        timelinePlaying: false,
        timelinePlayheadAnchorMs: nowMs,
      });
    } else {
      set({
        activeScenes: [...remaining, nextInst],
        _simSceneSeq: seq + 1,
      });
    }
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  releaseScene: async (sceneId, tSec) => {
    const targetScene = get().showState.scenes.find((s) => s.id === sceneId);
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "release_scene_command",
        { sceneId, tSec: tSec ?? null },
        "Failed to release scene",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) {
        get().applyEngineSnapshot(snap);
        if (targetScene?.timeline_ref && get().activeTimelineId === targetScene.timeline_ref) {
          await get().setTimelineTransport(targetScene.timeline_ref, false, undefined, tSec);
        }
      }
      return;
    }
    const state = get();
    const tNow = tSec ?? state.telemetry.tSec;
    const updated = state.activeScenes
      .map((inst) =>
        inst.scene_id === sceneId && inst.release_t_sec === null
          ? {
              ...inst,
              release_start_alpha: computeSceneAlphaAt(inst, tNow),
              release_t_sec: tNow,
            }
          : inst,
      )
      .filter(
        (inst) =>
          !(inst.release_t_sec !== null && computeSceneAlphaAt(inst, tNow) <= 1e-6),
      );
    const stopTl = Boolean(
      targetScene?.timeline_ref && state.activeTimelineId === targetScene.timeline_ref,
    );
    set({
      activeScenes: updated,
      ...(stopTl ? { timelinePlaying: false } : {}),
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  releaseAllScenes: async (tSec) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "release_all_scenes_command",
        { tSec: tSec ?? null },
        "Failed to release scenes",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) {
        get().applyEngineSnapshot(snap);
        if (get().timelinePlaying) {
          await get().setTimelineTransport(get().activeTimelineId, false, undefined, tSec);
        }
      }
      return;
    }
    const state = get();
    const tNow = tSec ?? state.telemetry.tSec;
    const updated = state.activeScenes
      .map((inst) =>
        inst.release_t_sec === null
          ? {
              ...inst,
              release_start_alpha: computeSceneAlphaAt(inst, tNow),
              release_t_sec: tNow,
            }
          : inst,
      )
      .filter(
        (inst) =>
          !(inst.release_t_sec !== null && computeSceneAlphaAt(inst, tNow) <= 1e-6),
      );
    set({ activeScenes: updated, timelinePlaying: false });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  setLiveBpm: async (bpm, tSec) => {
    const clampedBpm = Number.isNaN(bpm)
      ? 120
      : Math.max(20, Math.min(300, bpm));
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_live_bpm_command",
        { bpm: clampedBpm, tSec: tSec ?? null },
        "Failed to set live BPM",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    const state = get();
    const tNow = tSec ?? state.telemetry.tSec;
    const nextAnchor: BeatClockAnchor = {
      bpm: clampedBpm,
      t_anchor_sec: tNow,
      beat_anchor: computeBeatAt(state._simBeatClock, tNow),
    };
    const nowPerf =
      typeof performance !== "undefined" ? performance.now() : Date.now();
    const curEff = state.speedFrozen
      ? 0
      : state.liveBpm * Math.max(0, state.speedMultiplier);
    const curBeatPerf =
      state.beatAnchorValue +
      Math.max(0, (nowPerf - state.beatAnchorPerfMs) / 1000) * (curEff / 60);
    set({
      liveBpm: clampedBpm,
      _simBeatClock: nextAnchor,
      beatAnchorValue: curBeatPerf,
      beatAnchorPerfMs: nowPerf,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  tapTempo: async (tSec) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "tap_tempo_command",
        { tSec: tSec ?? null },
        "Tap tempo failed",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    const state = get();
    if (state.tapSyncMode === "sync_tap") {
      await get().syncTap(tSec);
      return;
    }
    const tNow = tSec ?? Date.now() / 1000;
    const prev = state._simTapHistory;
    const last = prev[prev.length - 1];
    const baseHistory =
      last !== undefined && (Math.abs(tNow - last) > 3 || tNow < last)
        ? []
        : prev;
    const nextHistory = [...baseHistory, tNow].slice(-8);
    set({ _simTapHistory: nextHistory });
    if (nextHistory.length >= 2) {
      const span = nextHistory[nextHistory.length - 1] - nextHistory[0];
      const intervals = nextHistory.length - 1;
      if (span > 1e-4) {
        await get().setLiveBpm((60 * intervals) / span, tNow);
      }
    }
  },

  setTapSyncMode: async (mode) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_tap_sync_mode_command",
        { mode },
        "Failed to switch tap sync mode",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set({ tapSyncMode: mode, _simTapHistory: [] });
  },

  syncTap: async (tSec) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "sync_tap_command",
        { tSec: tSec ?? null },
        "Sync tap failed",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    const state = get();
    const tNow = tSec ?? state.telemetry.tSec;
    const synced = syncSimBeatPhase(
      {
        ...state._simBeatClock,
        speed_multiplier: state.speedMultiplier,
        frozen: state.speedFrozen,
      },
      tNow,
    );
    const { beatPhase, beatIndex } = computeSimBeatPhase(synced, tNow);
    const nowPerf =
      typeof performance !== "undefined" ? performance.now() : Date.now();
    set({
      _simBeatClock: {
        bpm: synced.bpm,
        t_anchor_sec: synced.t_anchor_sec,
        beat_anchor: synced.beat_anchor,
      },
      beatPhase,
      beatIndex,
      beatAnchorValue: synced.beat_anchor,
      beatAnchorPerfMs: nowPerf,
    });
  },

  setSpeedMultiplier: async (multiplier, tSec) => {
    const clamped = Number.isNaN(multiplier)
      ? 1
      : Math.max(0, Math.min(8, multiplier));
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_speed_multiplier_command",
        { multiplier: clamped, tSec: tSec ?? null },
        "Failed to set speed multiplier",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    const state = get();
    const tNow = tSec ?? state.telemetry.tSec;
    const curBeat = computeSimBeatAt(
      {
        ...state._simBeatClock,
        speed_multiplier: state.speedMultiplier,
        frozen: state.speedFrozen,
      },
      tNow,
    );
    const nowPerf =
      typeof performance !== "undefined" ? performance.now() : Date.now();
    const curEff = state.speedFrozen
      ? 0
      : state.liveBpm * Math.max(0, state.speedMultiplier);
    const curBeatPerf =
      state.beatAnchorValue +
      Math.max(0, (nowPerf - state.beatAnchorPerfMs) / 1000) * (curEff / 60);
    set({
      speedMultiplier: clamped,
      speedFrozen: clamped > 0 ? false : state.speedFrozen,
      _simBeatClock: {
        bpm: state.liveBpm,
        t_anchor_sec: tNow,
        beat_anchor: curBeat,
      },
      beatAnchorValue: curBeatPerf,
      beatAnchorPerfMs: nowPerf,
    });
  },

  setSpeedFrozen: async (frozen, tSec) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_speed_frozen_command",
        { frozen, tSec: tSec ?? null },
        "Failed to toggle speed freeze",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    const state = get();
    const tNow = tSec ?? state.telemetry.tSec;
    const curBeat = computeSimBeatAt(
      {
        ...state._simBeatClock,
        speed_multiplier: state.speedMultiplier,
        frozen: state.speedFrozen,
      },
      tNow,
    );
    const nowPerf =
      typeof performance !== "undefined" ? performance.now() : Date.now();
    const curEff = state.speedFrozen
      ? 0
      : state.liveBpm * Math.max(0, state.speedMultiplier);
    const curBeatPerf =
      state.beatAnchorValue +
      Math.max(0, (nowPerf - state.beatAnchorPerfMs) / 1000) * (curEff / 60);
    set({
      speedFrozen: frozen,
      _simBeatClock: {
        bpm: state.liveBpm,
        t_anchor_sec: tNow,
        beat_anchor: curBeat,
      },
      beatAnchorValue: curBeatPerf,
      beatAnchorPerfMs: nowPerf,
    });
  },

  setFlashStrobe: async (active) => {
    const seq = ++flashStrobeRequestSeq;
    set({ flashStrobeActive: active });
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_flash_strobe_command",
        { active },
        "Failed to toggle flash strobe",
        (msg) => set({ patchToast: msg }),
      );
      if (snap && seq === flashStrobeRequestSeq) {
        get().applyEngineSnapshot(snap);
      }
    }
  },

  setGroupDimmerOverride: async (groupId, value) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_group_dimmer_override_command",
        { groupId, value },
        "Failed to update group dimmer override",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((state) => {
      const next = { ...state.groupDimmerOverrides };
      if (value === null || Number.isNaN(value)) {
        delete next[groupId];
      } else {
        next[groupId] = Math.max(0, Math.min(1, value));
      }
      return { groupDimmerOverrides: next };
    });
  },

  refreshMidiPorts: async () => {
    if (isTauriEnvironment()) {
      const status = await invokeSafe<MidiDeviceStatus>(
        "list_midi_ports_command",
        undefined,
        "Failed to list MIDI ports",
        (msg) => set({ patchToast: msg }),
      );
      if (status) set({ midiStatus: status });
      return;
    }
    set((state) => ({
      midiStatus: {
        ...state.midiStatus,
        input_ports:
          state.midiStatus.input_ports.length > 0
            ? state.midiStatus.input_ports
            : [{ index: 0, name: "Virtual MIDI Controller (Sim)" }],
        output_ports:
          state.midiStatus.output_ports.length > 0
            ? state.midiStatus.output_ports
            : [{ index: 0, name: "Virtual MIDI Feedback (Sim)" }],
      },
    }));
  },

  connectMidiInput: async (portName) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "connect_midi_input_command",
        { portName },
        "Failed to connect MIDI input",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((state) => ({
      midiStatus: { ...state.midiStatus, connected_input: portName },
    }));
  },

  connectMidiOutput: async (portName) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "connect_midi_output_command",
        { portName },
        "Failed to connect MIDI output",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((state) => ({
      midiStatus: { ...state.midiStatus, connected_output: portName },
    }));
  },

  setMidiLearnTarget: async (target) => {
    set((state) => ({
      midiLearnTarget: target,
      midiStatus: {
        ...state.midiStatus,
        learn_active: target !== null,
        learn_target: target ? target.type : null,
      },
    }));
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_midi_learn_target_command",
        { target },
        "Failed to toggle MIDI learn",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
    }
  },

  upsertMidiBinding: async (binding) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<ShowSnapshotDto>(
        "upsert_midi_binding_command",
        { binding },
        "Failed to save MIDI binding",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyShowSnapshot(snap);
      return;
    }
    set((state) => {
      const existing = state.showState.midi_mappings ?? [];
      const next = existing.some((b) => b.id === binding.id)
        ? existing.map((b) => (b.id === binding.id ? binding : b))
        : [...existing, binding];
      return {
        showState: { ...state.showState, midi_mappings: next },
        isDirty: true,
      };
    });
  },

  deleteMidiBinding: async (bindingId) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<ShowSnapshotDto>(
        "delete_midi_binding_command",
        { bindingId },
        "Failed to delete MIDI binding",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyShowSnapshot(snap);
      return;
    }
    set((state) => ({
      showState: {
        ...state.showState,
        midi_mappings: (state.showState.midi_mappings ?? []).filter(
          (b) => b.id !== bindingId,
        ),
      },
      isDirty: true,
    }));
  },

  simulateMidiEvent: async (event, tSec) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "simulate_midi_event_command",
        { event, tSec: tSec ?? null },
        "Failed to process MIDI event",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    const state = get();
    const learnTarget = state.midiLearnTarget;
    if (
      learnTarget &&
      (event.kind === "note_on" || event.kind === "control_change")
    ) {
      const kind = event.kind === "control_change" ? "control_change" : "note";
      const number =
        event.kind === "control_change" ? event.controller : event.note;
      const binding: MidiBindingDef = {
        id: `midi_${event.channel}_${kind}_${number}`,
        channel: event.channel,
        kind,
        number,
        target: learnTarget,
        feedback_enabled: true,
        feedback_on_value: 127,
        feedback_off_value: 0,
      };
      await get().upsertMidiBinding(binding);
      await get().setMidiLearnTarget(null);
      set((s) => ({
        midiStatus: {
          ...s.midiStatus,
          last_message: `Ch${event.channel + 1} ${kind === "control_change" ? "CC" : "Note"} ${number}`,
        },
      }));
      return;
    }
    // Dispatch simulated MIDI bindings in browser mode
    const bindings = state.showState.midi_mappings ?? [];
    for (const b of bindings) {
      if (event.kind === "note_on" && b.kind === "note" && b.number === event.note) {
        if (b.channel !== 255 && b.channel !== event.channel) continue;
        if (b.target.type === "blackout") await get().setBlackout(!get().blackout);
        else if (b.target.type === "tap_tempo") await get().tapTempo(tSec);
        else if (b.target.type === "flash_strobe") await get().setFlashStrobe(true);
        else if (b.target.type === "speed_freeze")
          await get().setSpeedFrozen(!get().speedFrozen, tSec);
        else if (b.target.type === "speed_multiplier")
          await get().setSpeedMultiplier(b.target.multiplier, tSec);
        else if (b.target.type === "scene_trigger")
          await get().triggerScene(b.target.scene_id, tSec);
      } else if (event.kind === "note_off" && b.kind === "note" && b.number === event.note) {
        if (b.channel !== 255 && b.channel !== event.channel) continue;
        if (b.target.type === "flash_strobe") {
          await get().setFlashStrobe(false);
        } else if (b.target.type === "scene_trigger") {
          const targetSceneId = b.target.scene_id;
          const scene = state.showState.scenes.find((sc) => sc.id === targetSceneId);
          if (scene?.flash_mode) {
            await get().releaseScene(targetSceneId, tSec);
          }
        }
      } else if (
        event.kind === "control_change" &&
        b.kind === "control_change" &&
        b.number === event.controller
      ) {
        if (b.channel !== 255 && b.channel !== event.channel) continue;
        const norm = event.value / 127;
        if (b.target.type === "grand_master") await get().setGrandMaster(norm);
        else if (b.target.type === "group_dimmer")
          await get().setGroupDimmerOverride(b.target.group_id, norm);
      }
    }
  },

  refreshAudioInputDevices: async () => {
    if (isTauriEnvironment()) {
      const devices = await invokeSafe<AudioInputDeviceInfo[]>(
        "list_audio_input_devices_command",
        undefined,
        "Failed to list audio input devices",
        (msg) => set({ patchToast: msg }),
      );
      if (devices) set({ audioInputDevices: devices });
      return;
    }
    set({
      audioInputDevices: [
        { name: "Default Microphone (Sim)", is_loopback: false, is_default: true },
        { name: "System Audio [WASAPI Loopback] (Sim)", is_loopback: true, is_default: false },
      ],
    });
  },

  configureLiveAudio: async (partialConfig) => {
    const config: LiveAudioConfig = {
      ...get().liveAudioConfig,
      ...partialConfig,
    };
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "configure_live_audio_command",
        { config },
        "Failed to configure live audio",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set({ liveAudioConfig: config });
  },

  upsertEnergyProfile: async (profile) => {
    const seq = ++energyProfileSaveSeq;
    // Optimistically update local store immediately so rapid sequential edits never overwrite each other
    set((state) => {
      const existing = state.showState.energy_profiles ?? [];
      const next = existing.some((p) => p.id === profile.id)
        ? existing.map((p) => (p.id === profile.id ? profile : p))
        : [...existing, profile];
      return {
        showState: { ...state.showState, energy_profiles: next },
        isDirty: true,
        patchToast: isTauriEnvironment()
          ? state.patchToast
          : `Saved Energy Profile '${profile.name}'`,
      };
    });
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<ShowSnapshotDto>(
        "upsert_energy_profile_command",
        { profile },
        "Failed to save energy profile",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) {
        if (seq === energyProfileSaveSeq) {
          get().applyShowSnapshot(snap);
        } else {
          // A newer optimistic profile edit happened while this IPC call was in flight;
          // apply revision/undo/plan metadata without overwriting the newer energy_profiles.
          const latestProfiles = get().showState.energy_profiles;
          get().applyShowSnapshot({
            ...snap,
            show: {
              ...snap.show,
              energy_profiles: latestProfiles,
            },
          });
        }
        if (get().autopilotStatus.enabled) {
          const engSnap = await invokeSafe<EngineSnapshotDto>(
            "get_engine_snapshot",
            undefined,
            "Failed to sync Auto-Pilot state",
          );
          if (engSnap) get().applyEngineSnapshot(engSnap);
        }
      }
      return;
    }
  },

  deleteEnergyProfile: async (profileId) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<ShowSnapshotDto>(
        "delete_energy_profile_command",
        { profileId },
        "Failed to delete energy profile",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyShowSnapshot(snap);
      return;
    }
    set((state) => ({
      showState: {
        ...state.showState,
        energy_profiles: (state.showState.energy_profiles ?? []).filter(
          (p) => p.id !== profileId,
        ),
      },
      isDirty: true,
      patchToast: "Deleted Energy Profile",
    }));
  },

  configureEnergyAutoPilot: async (partial) => {
    const prev = get().autopilotStatus;
    const profiles = get().showState.energy_profiles ?? [];
    const profileId =
      partial.profile_id !== undefined
        ? partial.profile_id
        : (prev.active_profile_id ?? profiles[0]?.id ?? null);
    const config: EnergyAutoPilotConfig = {
      enabled: partial.enabled ?? prev.enabled,
      profile_id: profileId,
      tier_locked: partial.tier_locked ?? prev.tier_locked,
      forced_tier:
        partial.forced_tier !== undefined
          ? partial.forced_tier
          : prev.forced_tier,
      resume_if_paused: partial.resume_if_paused ?? true,
    };
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "configure_energy_autopilot_command",
        { config, tSec: null },
        "Failed to configure Energy Auto-Pilot",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    const activeProfile =
      profiles.find((p) => p.id === config.profile_id) ??
      profiles[0] ??
      createDefaultEnergyProfile("ep_default", "Auto-Pilot");
    const effectiveTier =
      config.forced_tier ?? (config.tier_locked ? prev.effective_tier : prev.detected_tier);
    const allScenes = get().showState.scenes;
    const explicitTierSceneIds = resolveTierSceneIds(
      allScenes,
      get().showState.bank_energy_tiers,
      activeProfile,
      effectiveTier,
    );
    const hasExplicitTags =
      Object.keys(get().showState.bank_energy_tiers ?? {}).length > 0;
    const usableSceneIds = allScenes
      .filter((sc) => (sc.block_refs?.length ?? 0) > 0 || Boolean(sc.timeline_ref))
      .map((sc) => sc.id);
    const proceduralByTier: Record<EnergyTier, string[]> = {
      silence: ["__auto_idle_warm"],
      low: ["__auto_low_drift", "__auto_low_breathe"],
      medium: ["__auto_med_wave", "__auto_med_chase", "__auto_med_sweep"],
      high: ["__auto_high_chase", "__auto_high_radial", "__auto_high_pulse"],
    };
    const tierSceneIds =
      explicitTierSceneIds.length > 0 || hasExplicitTags
        ? explicitTierSceneIds
        : usableSceneIds.length > 0
          ? usableSceneIds
          : get().showState.patch.length > 0
            ? proceduralByTier[effectiveTier]
            : [];
    const colorSceneIds = resolveColorSceneIds(
      allScenes,
      get().showState.autopilot_color_banks,
    );
    let nextSceneId = prev.current_scene_id;
    let nextColorSceneId = prev.current_color_scene_id ?? null;
    let nextPaletteId = prev.current_palette_id;
    if (config.enabled) {
      const rule = activeProfile[effectiveTier];
      if (tierSceneIds.length > 0 && (!nextSceneId || !tierSceneIds.includes(nextSceneId))) {
        nextSceneId = tierSceneIds[0];
      } else if (tierSceneIds.length === 0) {
        nextSceneId = null;
      }
      if (effectiveTier === "silence" && !nextSceneId) {
        nextColorSceneId = null;
        nextPaletteId = null;
      } else if (rule.keep_baked_scene_colors) {
        nextColorSceneId = null;
        nextPaletteId = null;
      } else if (colorSceneIds.length > 0) {
        if (!nextColorSceneId || !colorSceneIds.includes(nextColorSceneId)) {
          nextColorSceneId = colorSceneIds[0];
        }
        nextPaletteId = null;
      } else if (rule.palette_ids.length > 0) {
        nextColorSceneId = null;
        if (!nextPaletteId || !rule.palette_ids.includes(nextPaletteId)) {
          nextPaletteId = rule.palette_ids[0];
        }
      } else if (!hasExplicitTags && get().showState.patch.length > 0) {
        nextColorSceneId = null;
        const showPals = get().showState.color_palettes;
        nextPaletteId = showPals[0]?.id ?? "__auto_pal_warm";
      } else {
        nextColorSceneId = null;
        nextPaletteId = null;
      }
    } else {
      nextSceneId = null;
      nextColorSceneId = null;
      nextPaletteId = null;
    }
    const shouldAutoAudio = config.enabled && config.forced_tier === null;
    const shouldAutoStopAudio = !config.enabled && prev.enabled;
    set((state) => ({
      liveAudioConfig: shouldAutoAudio
        ? {
            ...state.liveAudioConfig,
            enabled: true,
            auto_gain: true,
            beat_sync_enabled: state.externalSync.source === "internal",
          }
        : shouldAutoStopAudio
          ? {
              ...state.liveAudioConfig,
              enabled: false,
            }
          : state.liveAudioConfig,
      autopilotStatus: {
        ...prev,
        enabled: config.enabled,
        paused_by_manual: config.resume_if_paused ? false : prev.paused_by_manual,
        color_paused_by_manual: config.resume_if_paused
          ? false
          : (prev.color_paused_by_manual ?? false),
        active_profile_id: activeProfile.id,
        effective_tier: effectiveTier,
        tier_locked: config.tier_locked,
        forced_tier: config.forced_tier,
        current_scene_id: nextSceneId,
        current_color_scene_id: nextColorSceneId,
        current_palette_id: nextPaletteId,
        phrase_duration_beats: config.enabled
          ? activeProfile[effectiveTier].effect_rotate_beats || 16
          : null,
        upcoming_scene_ids: config.enabled
          ? tierSceneIds.filter((id) => id !== nextSceneId).slice(0, 5)
          : [],
      },
    }));
  },

  triggerAutoPilotNext: async (kind) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "trigger_autopilot_next_command",
        { kind, tSec: null },
        "Failed to advance Auto-Pilot selection",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    const st = get().autopilotStatus;
    const profiles = get().showState.energy_profiles ?? [];
    const prof =
      profiles.find((p) => p.id === st.active_profile_id) ??
      profiles[0] ??
      createDefaultEnergyProfile("ep_default", "Auto-Pilot");
    const rule = prof[st.effective_tier];
    const tierSceneIds = resolveTierSceneIds(
      get().showState.scenes,
      get().showState.bank_energy_tiers,
      prof,
      st.effective_tier,
    );
    const colorSceneIds = resolveColorSceneIds(
      get().showState.scenes,
      get().showState.autopilot_color_banks,
    );
    let nextScene = st.current_scene_id;
    let nextColorScene = st.current_color_scene_id ?? null;
    let nextPalette = st.current_palette_id;
    if ((kind === "scene" || kind === "both") && tierSceneIds.length > 0) {
      const idx = tierSceneIds.indexOf(nextScene ?? "");
      nextScene = tierSceneIds[(idx + 1) % tierSceneIds.length];
    } else if (kind === "prev_scene" && tierSceneIds.length > 0) {
      const idx = tierSceneIds.indexOf(nextScene ?? "");
      nextScene =
        idx > 0
          ? tierSceneIds[idx - 1]
          : tierSceneIds[tierSceneIds.length - 1];
    }
    if ((kind === "color" || kind === "both") && !rule.keep_baked_scene_colors) {
      if (colorSceneIds.length > 0) {
        const idx = colorSceneIds.indexOf(nextColorScene ?? "");
        nextColorScene = colorSceneIds[(idx + 1) % colorSceneIds.length];
      } else if (rule.palette_ids.length > 0) {
        const idx = rule.palette_ids.indexOf(nextPalette ?? "");
        nextPalette = rule.palette_ids[(idx + 1) % rule.palette_ids.length];
      }
    }
    const curIdx = tierSceneIds.indexOf(nextScene ?? "");
    const upcoming: string[] = [];
    if (tierSceneIds.length > 1) {
      const maxQ = Math.min(5, tierSceneIds.length - 1);
      for (let k = 1; k <= maxQ; k++) {
        upcoming.push(
          tierSceneIds[(Math.max(0, curIdx) + k) % tierSceneIds.length],
        );
      }
    }
    set({
      autopilotStatus: {
        ...st,
        paused_by_manual: false,
        color_paused_by_manual:
          kind === "color" || kind === "both"
            ? false
            : (st.color_paused_by_manual ?? false),
        current_scene_id: nextScene,
        current_color_scene_id: nextColorScene,
        current_palette_id: nextPalette,
        phrase_duration_beats: rule.effect_rotate_beats || 16,
        upcoming_scene_ids: upcoming,
      },
    });
  },

  promoteAutoPilotScene: async (sceneId) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "promote_autopilot_scene_command",
        { sceneId, tSec: null },
        "Failed to promote queued Auto-Pilot scene",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    const st = get().autopilotStatus;
    const profiles = get().showState.energy_profiles ?? [];
    const prof =
      profiles.find((p) => p.id === st.active_profile_id) ??
      profiles[0] ??
      createDefaultEnergyProfile("ep_default", "Auto-Pilot");
    const tierSceneIds = resolveTierSceneIds(
      get().showState.scenes,
      get().showState.bank_energy_tiers,
      prof,
      st.effective_tier,
    );
    const curIdx = tierSceneIds.indexOf(sceneId);
    const upcoming = tierSceneIds
      .filter((id) => id !== sceneId)
      .slice(0, 5);
    if (curIdx >= 0 && tierSceneIds.length > 1) {
      upcoming.length = 0;
      const maxQ = Math.min(5, tierSceneIds.length - 1);
      for (let k = 1; k <= maxQ; k++) {
        upcoming.push(tierSceneIds[(curIdx + k) % tierSceneIds.length]);
      }
    }
    set({
      autopilotStatus: {
        ...st,
        paused_by_manual: false,
        current_scene_id: sceneId,
        upcoming_scene_ids: upcoming,
      },
    });
  },

  setLiveFadeOverride: async (fadeSec) => {
    const normalized =
      fadeSec !== null && Number.isFinite(fadeSec)
        ? Math.max(0, Math.min(30, fadeSec))
        : null;
    set({ liveFadeOverrideSec: normalized });
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_live_fade_override_command",
        { fadeSec: normalized },
        "Failed to update Live Fade override",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
    }
  },

  setQuickColorOverride: async (hex) => {
    const normalized = hex && hex.trim() ? hex.trim().toUpperCase() : null;
    set({ quickColorOverrideHex: normalized });
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_quick_color_override_command",
        { hex: normalized },
        "Failed to update Live Quick Color",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  setFohShowLock: (locked) => {
    set((state) => ({
      fohShowLock: locked,
      ...(locked ? { activeTab: "live" as const } : {}),
      patchToast: locked
        ? "FOH Show Lock enabled (Live-only mode)"
        : state.fohShowLock
          ? "FOH Show Lock disabled"
          : state.patchToast,
    }));
  },

  setExternalSyncSource: async (source) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_external_sync_source_command",
        { source },
        "Failed to switch external sync source",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((state) => ({
      externalSync: {
        ...state.externalSync,
        source,
        locked: false,
      },
    }));
  },

  setLiveIoSubTab: (tab) => set({ liveIoSubTab: tab }),

  applyMidiPreset: async (presetId, replaceExisting = true) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<ShowSnapshotDto>(
        "apply_midi_preset_command",
        { presetId, replaceExisting },
        "Failed to apply MIDI controller preset",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyShowSnapshot(snap);
      return;
    }
    set((state) => {
      const generated = buildMidiControllerPreset(
        presetId,
        state.showState.scenes.map((s) => s.id),
        state.showState.groups.map((g) => g.id),
        (state.showState.hazer_lanes ?? []).map((h) => h.id),
      );
      const existing = state.showState.midi_mappings ?? [];
      const next = replaceExisting
        ? generated
        : [
            ...existing.filter((e) => !generated.some((g) => g.id === e.id)),
            ...generated,
          ];
      return {
        showState: { ...state.showState, midi_mappings: next },
        midiStatus: { ...state.midiStatus, pending_pickups: [] },
        isDirty: true,
        patchToast: `Applied MIDI preset (${next.length} bindings)`,
      };
    });
  },

  setMidiBank: async (bank) => {
    const clamped = Math.max(0, Math.min(MAX_MIDI_BANKS - 1, Math.round(bank)));
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_midi_bank_command",
        { bank: clamped },
        "Failed to switch MIDI bank",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((state) => ({
      midiStatus: {
        ...state.midiStatus,
        active_bank: clamped,
        pending_pickups: [],
      },
    }));
  },

  setMidiSoftTakeover: async (enabled) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_midi_soft_takeover_command",
        { enabled },
        "Failed to toggle MIDI soft-takeover",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((state) => ({
      midiStatus: {
        ...state.midiStatus,
        soft_takeover_enabled: enabled,
        pending_pickups: enabled ? state.midiStatus.pending_pickups ?? [] : [],
      },
    }));
  },

  upsertHazerLane: async (lane) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<ShowSnapshotDto>(
        "upsert_hazer_lane_command",
        { lane },
        "Failed to save hazer safety lane",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyShowSnapshot(snap);
      return;
    }
    set((state) => {
      const existing = state.showState.hazer_lanes ?? [];
      const cleaned: HazerLaneDef = {
        ...lane,
        id: lane.id.trim() || `hz_${existing.length + 1}`,
        name: lane.name.trim() || "Stage Hazer",
        universe: Math.max(1, Math.round(lane.universe)),
        output_channel: Math.max(1, Math.min(512, Math.round(lane.output_channel))),
        fan_channel:
          lane.fan_channel != null
            ? Math.max(1, Math.min(512, Math.round(lane.fan_channel)))
            : null,
        max_output_dmx: Math.max(1, Math.min(255, Math.round(lane.max_output_dmx ?? 255))),
        max_burst_sec: Math.max(1, Math.min(60, lane.max_burst_sec ?? 10)),
        cooldown_sec: Math.max(0, Math.min(120, lane.cooldown_sec ?? 0)),
      };
      const next = existing.some((h) => h.id === cleaned.id)
        ? existing.map((h) => (h.id === cleaned.id ? cleaned : h))
        : [...existing, cleaned];
      return {
        showState: { ...state.showState, hazer_lanes: next },
        isDirty: true,
      };
    });
  },

  deleteHazerLane: async (laneId) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<ShowSnapshotDto>(
        "delete_hazer_lane_command",
        { laneId },
        "Failed to delete hazer safety lane",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyShowSnapshot(snap);
      return;
    }
    set((state) => {
      const nextRuntime = { ...state.hazerRuntime };
      delete nextRuntime[laneId];
      return {
        showState: {
          ...state.showState,
          hazer_lanes: (state.showState.hazer_lanes ?? []).filter(
            (h) => h.id !== laneId,
          ),
        },
        hazerRuntime: nextRuntime,
        isDirty: true,
      };
    });
  },

  setHazerArmed: async (laneId, armed) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_hazer_armed_command",
        { laneId, armed },
        "Failed to arm/disarm hazer lane",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((state) => {
      const prev: HazerLaneRuntimeDto = state.hazerRuntime[laneId] ?? {
        armed: false,
        output_level: 0,
        fan_level: 0.5,
        burst_active: false,
        burst_remaining_sec: 0,
        burst_duration_sec: 5,
        burst_level: 1,
      };
      return {
        hazerRuntime: {
          ...state.hazerRuntime,
          [laneId]: {
            ...prev,
            armed,
            output_level: armed ? prev.output_level : 0,
            burst_active: armed ? prev.burst_active : false,
            burst_remaining_sec: armed ? prev.burst_remaining_sec : 0,
          },
        },
      };
    });
  },

  setHazerLevels: async (laneId, outputLevel = null, fanLevel = null) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_hazer_levels_command",
        { laneId, outputLevel, fanLevel },
        "Failed to update hazer levels",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((state) => {
      const prev: HazerLaneRuntimeDto = state.hazerRuntime[laneId] ?? {
        armed: false,
        output_level: 0,
        fan_level: 0.5,
        burst_active: false,
        burst_remaining_sec: 0,
        burst_duration_sec: 5,
        burst_level: 1,
      };
      return {
        hazerRuntime: {
          ...state.hazerRuntime,
          [laneId]: {
            ...prev,
            output_level:
              outputLevel !== null
                ? Math.max(0, Math.min(1, outputLevel))
                : prev.output_level,
            fan_level:
              fanLevel !== null
                ? Math.max(0, Math.min(1, fanLevel))
                : prev.fan_level,
          },
        },
      };
    });
  },

  triggerHazerBurst: async (laneId, durationSec, level = 1) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "trigger_hazer_burst_command",
        { laneId, durationSec: durationSec ?? null, level },
        "Failed to trigger hazer burst",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    const state = get();
    const lane = (state.showState.hazer_lanes ?? []).find((h) => h.id === laneId);
    const prev = state.hazerRuntime[laneId];
    if (!lane || !prev?.armed) {
      set({ patchToast: `Hazer lane '${laneId}' must be armed before bursting` });
      return;
    }
    const dur = Math.max(
      0.5,
      Math.min(lane.max_burst_sec, durationSec ?? Math.min(lane.max_burst_sec, 5)),
    );
    set((s) => ({
      hazerRuntime: {
        ...s.hazerRuntime,
        [laneId]: {
          ...prev,
          burst_active: true,
          burst_duration_sec: dur,
          burst_remaining_sec: dur,
          burst_level: Math.max(0, Math.min(1, level)),
        },
      },
    }));
  },

  stopHazerBurst: async (laneId) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "stop_hazer_burst_command",
        { laneId },
        "Failed to stop hazer burst",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((state) => {
      const prev = state.hazerRuntime[laneId];
      if (!prev) return {};
      return {
        hazerRuntime: {
          ...state.hazerRuntime,
          [laneId]: {
            ...prev,
            burst_active: false,
            burst_remaining_sec: 0,
          },
        },
      };
    });
  },

  disarmAllHazers: async () => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "disarm_all_hazers_command",
        undefined,
        "Failed to disarm hazer lanes",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((state) => {
      const next: Record<string, HazerLaneRuntimeDto> = {};
      for (const [id, rt] of Object.entries(state.hazerRuntime)) {
        next[id] = {
          ...rt,
          armed: false,
          output_level: 0,
          burst_active: false,
          burst_remaining_sec: 0,
        };
      }
      return { hazerRuntime: next };
    });
  },

  setWaveformRenderMode: (mode) => set({ waveformRenderMode: mode }),

  cycleWaveformRenderMode: () =>
    set((state) => ({
      waveformRenderMode: nextWaveformRenderMode(state.waveformRenderMode),
    })),

  setShortcutsModalOpen: (open) => set({ shortcutsModalOpen: open }),

  selectFixtureInstance: (id) => set({ selectedFixtureInstanceId: id }),

  resolveSplitFixtures: async () => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "resolve_split_fixtures_command",
        undefined,
        "Failed to resolve split fixtures",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }

    const state = get();
    const prevShow = structuredClone(state.showState);
    const workingPatch = structuredClone(prevShow.patch);
    const workingUnis = [...prevShow.network_outputs.universes];
    let movedCount = 0;

    for (let i = 0; i < workingPatch.length; i++) {
      const fx = workingPatch[i];
      if (fx.address + fx.channel_count - 1 <= 512) continue;

      const outcome = previewPlacement(
        workingPatch,
        workingUnis,
        fx.name,
        fx.universe,
        fx.address,
        fx.channel_count,
        false,
        fx.id,
      );
      for (const u of outcome.autoCreateUniverses) {
        if (!workingUnis.some((existing) => existing.id === u.id)) {
          workingUnis.push(u);
        }
      }
      workingUnis.sort((a, b) => a.id - b.id);
      workingPatch[i] = {
        ...fx,
        universe: outcome.universe,
        address: outcome.address,
      };
      movedCount += 1;
    }

    if (movedCount === 0) return;

    const nextShow: ShowStateDto = {
      ...prevShow,
      network_outputs: { ...prevShow.network_outputs, universes: workingUnis },
      patch: workingPatch,
    };
    const nextUndo = [...state._simUndo, { show: prevShow, coalesceKey: null }];
    set({
      showState: nextShow,
      universes: workingUnis,
      compiledCells: compileCellsLocally(
        nextShow.patch,
        state.fixtureDetailsCache,
      ),
      patchToast: `Moved ${movedCount} split fixture(s) to valid addresses`,
      crossProtocolWarning: false,
      _simUndo: nextUndo,
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  upsertTimeline: async (timeline, coalesceKey) => {
    if (isTauriEnvironment()) {
      // Optimistically apply timeline update immediately to eliminate drag/trim/fade drop flicker
      set((state) => {
        const exists = state.showState.timelines.some((t) => t.id === timeline.id);
        const nextTimelines = exists
          ? state.showState.timelines.map((t) => (t.id === timeline.id ? timeline : t))
          : [...state.showState.timelines, timeline];
        return {
          showState: { ...state.showState, timelines: nextTimelines },
          isDirty: true,
        };
      });
      const snap = await invokeSafe<ShowSnapshotDto>(
        "upsert_timeline_command",
        { timeline, coalesceKey: coalesceKey ?? null },
        "Failed to update timeline",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyShowSnapshot(snap);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    const exists = prevShow.timelines.some((t) => t.id === timeline.id);
    const nextTimelines = exists
      ? prevShow.timelines.map((t) => (t.id === timeline.id ? timeline : t))
      : [...prevShow.timelines, timeline];
    const nextShow: ShowStateDto = { ...prevShow, timelines: nextTimelines };
    const top = state._simUndo[state._simUndo.length - 1];
    const nextUndo =
      coalesceKey && top && top.coalesceKey === coalesceKey
        ? state._simUndo
        : [...state._simUndo, { show: prevShow, coalesceKey: coalesceKey ?? null }];
    set({
      showState: nextShow,
      _simUndo: nextUndo,
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: nextUndo.length > 0,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  deleteTimeline: async (id) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<ShowSnapshotDto>(
        "delete_timeline_command",
        { id },
        "Failed to delete timeline",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyShowSnapshot(snap);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    const nextTimelines = prevShow.timelines.filter((t) => t.id !== id);
    const nextUndo = [...state._simUndo, { show: prevShow, coalesceKey: null }];
    set({
      showState: { ...prevShow, timelines: nextTimelines },
      activeTimelineId: state.activeTimelineId === id ? null : state.activeTimelineId,
      timelinePlaying: state.activeTimelineId === id ? false : state.timelinePlaying,
      _simUndo: nextUndo,
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: nextUndo.length > 0,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  setTimelineTransport: async (timelineId, playing, playheadSec, tSec) => {
    const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_timeline_transport_command",
        {
          timelineId,
          playing,
          playheadSec: playheadSec ?? null,
          tSec: tSec ?? null,
        },
        "Failed to update timeline transport",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) {
        get().applyEngineSnapshot(snap);
        set({ timelinePlayheadAnchorMs: nowMs });
      }
      return;
    }
    const state = get();
    const tNow = tSec ?? state.telemetry.tSec;
    const normId = timelineId && timelineId.trim() ? timelineId.trim() : null;
    if (!normId) {
      set({
        activeTimelineId: null,
        timelinePlaying: false,
        timelinePlayheadSec: 0,
        timelinePlayheadAnchorMs: nowMs,
        _simTimelineAnchorTSec: tNow,
      });
    } else {
      const currentEffectiveHead = state.timelinePlaying
        ? state.timelinePlayheadSec +
          Math.max(0, (nowMs - state.timelinePlayheadAnchorMs) / 1000)
        : state.timelinePlayheadSec;
      const nextHead =
        playheadSec !== undefined && !Number.isNaN(playheadSec)
          ? Math.max(0, playheadSec)
          : currentEffectiveHead;
      set({
        activeTimelineId: normId,
        timelinePlaying: playing,
        timelinePlayheadSec: nextHead,
        timelinePlayheadAnchorMs: nowMs,
        _simTimelineAnchorTSec: tNow,
      });
    }
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  setLatencyOffsetMs: async (offsetMs) => {
    const clamped = Number.isNaN(offsetMs)
      ? 0
      : Math.max(-500, Math.min(500, offsetMs));
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_latency_offset_ms_command",
        { offsetMs: clamped },
        "Failed to set latency offset",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set({ latencyOffsetMs: clamped });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  analyzeTimelineAudio: async (
    timelineId,
    wavPath,
    bpmHint,
    durationSec,
    sensitivity,
  ) => {
    const tl = get().showState.timelines.find((t) => t.id === timelineId);
    const sens = Math.max(
      0,
      Math.min(1, sensitivity ?? tl?.audio_track?.transient_sensitivity ?? 0.65),
    );
    const bpm = bpmHint ?? tl?.tempo_map[0]?.bpm ?? get().showState.bpm ?? 120;
    const dur = durationSec ?? tl?.duration_sec ?? 16;

    const result = isTauriEnvironment()
      ? await invoke<AudioAnalysisResult>("analyze_audio_command", {
          wavPath: wavPath ?? null,
          syntheticBpm: bpm,
          syntheticDurationSec: dur,
          transientSensitivity: sens,
        })
      : analyzeSyntheticTimelineAudio({
          bpm,
          durationSec: dur,
          gridOffsetSec: tl?.grid_offset_sec ?? 0.12,
          sensitivity: sens,
        });

    set((state) => ({
      audioAnalysisByTimeline: {
        ...state.audioAnalysisByTimeline,
        [timelineId]: result,
      },
    }));
    return result;
  },

  setClipAudioAnalysis: (clipKey, result, timelineId) => {
    set((state) => ({
      audioAnalysisByClipKey: {
        ...state.audioAnalysisByClipKey,
        [clipKey]: result,
      },
      ...(timelineId
        ? {
            audioAnalysisByTimeline: {
              ...state.audioAnalysisByTimeline,
              [timelineId]: result,
            },
          }
        : {}),
    }));
  },

  createTimelineSceneInBank: async (bank, customName) => {
    const state = get();
    const normBank = bank && bank.trim() ? bank.trim() : null;
    if (normBank && !state.sceneBanks.includes(normBank)) {
      set({ sceneBanks: [...state.sceneBanks, normBank] });
    }
    const defaults = normBank
      ? (state.bankDefaultFades[normBank] ?? { fadeInSec: 0, fadeOutSec: 0 })
      : { fadeInSec: 0, fadeOutSec: 0 };

    let seq = state.showState.timelines.length + 1;
    while (
      state.showState.timelines.some((t) => t.id === `tl_show_${seq}`) ||
      state.showState.scenes.some((s) => s.id === `sc_tl_${seq}`)
    ) {
      seq += 1;
    }
    const timelineId = `tl_show_${seq}`;
    const sceneId = `sc_tl_${seq}`;
    const tlName = customName?.trim() || `Timeline ${seq}`;

    const newTimeline: TimelineDef = {
      id: timelineId,
      name: tlName,
      duration_sec: 32,
      grid_offset_sec: 0,
      tempo_map: [{ at_sec: 0, bpm: state.showState.bpm || 120 }],
      audio_track: null,
      loop_timeline: false,
      tracks: [
        {
          id: "trk_1",
          name: "Track 1",
          track_type: "untyped",
          target_group: "all",
          clips: [],
        },
      ],
    };

    const newScene: SceneDef = {
      id: sceneId,
      name: tlName,
      bank: normBank,
      target_group: null,
      priority: normBank ? 10 : 25,
      fade_in_sec: defaults.fadeInSec,
      fade_out_sec: defaults.fadeOutSec,
      duration_value: 32,
      duration_unit: "seconds",
      block_refs: [],
      timeline_ref: timelineId,
    };

    await get().upsertTimeline(newTimeline);
    await get().upsertScene(newScene);
    await get().setTimelineTransport(timelineId, false, 0);
    set({
      selectedSceneId: sceneId,
      multiSelectedSceneIds: [sceneId],
      studioSubMode: "builder",
    });
    return newScene;
  },

  convertSceneToTimeline: async (sceneId) => {
    const state = get();
    const scene = state.showState.scenes.find((s) => s.id === sceneId);
    if (!scene) return null;
    if (scene.timeline_ref) {
      await get().setTimelineTransport(scene.timeline_ref, false, 0);
      set({ studioSubMode: "builder" });
      return scene.timeline_ref;
    }

    let seq = state.showState.timelines.length + 1;
    while (state.showState.timelines.some((t) => t.id === `tl_show_${seq}`)) {
      seq += 1;
    }
    const timelineId = `tl_show_${seq}`;
    const newTimeline: TimelineDef = {
      id: timelineId,
      name: scene.name,
      duration_sec: 32,
      grid_offset_sec: 0,
      tempo_map: [{ at_sec: 0, bpm: state.showState.bpm || 120 }],
      audio_track: null,
      loop_timeline: false,
      tracks: [
        {
          id: "trk_1",
          name: "Track 1",
          track_type: "untyped",
          target_group: "all",
          clips: [],
        },
      ],
    };

    await get().upsertTimeline(newTimeline);
    await get().upsertScene({
      ...scene,
      block_refs: [],
      timeline_ref: timelineId,
    });
    await get().setTimelineTransport(timelineId, false, 0);
    set({
      selectedSceneId: scene.id,
      multiSelectedSceneIds: [scene.id],
      studioSubMode: "builder",
    });
    return timelineId;
  },

  setSelectedTimelineClip: (clip) =>
    set({
      selectedTimelineClip: clip,
      ...(clip ? { selectedTimelineTransition: null } : {}),
    }),
  setSelectedTimelineTransition: (transition) =>
    set({
      selectedTimelineTransition: transition,
      ...(transition ? { selectedTimelineClip: null } : {}),
    }),
  setTimelineTimeUnit: (unit) => set({ timelineTimeUnit: unit }),
  setTimelineSensitivity: (sens) =>
    set({ timelineSensitivity: Math.max(0, Math.min(1, sens)) }),
  setTimelineShowTransients: (enabled) =>
    set({ timelineShowTransients: enabled }),
  setTimelineAutomationDrawerOpen: (open) =>
    set({ timelineAutomationDrawerOpen: open }),
  setTimelineAutoPanelOpen: (open) =>
    set({ timelineAutoPanelOpen: open }),
  setTimelineAutomationTarget: (target) =>
    set({ timelineAutomationTarget: target }),
  setTimelineProjectTransients: (enabled) =>
    set({ timelineProjectTransients: enabled }),
  setTimelineShowBeats: (enabled) => set({ timelineShowBeats: enabled }),
  setTimelineShowKicks: (enabled) => set({ timelineShowKicks: enabled }),
  setTimelineShowSnares: (enabled) => set({ timelineShowSnares: enabled }),
  setTimelineShowEnergyOverlay: (enabled) =>
    set({ timelineShowEnergyOverlay: enabled }),

  analyzeTrackEnergy: async (timelineId, explicitAudioKey) => {
    const state = get();
    const tl = state.showState.timelines.find((t) => t.id === timelineId);
    if (!tl) return null;

    // Resolve target music clip (selected music clip or first audio clip on a Music track)
    let resolvedKey = explicitAudioKey ?? null;
    let clipDuration = tl.duration_sec;
    if (!resolvedKey && state.selectedTimelineClip) {
      const selTrk = tl.tracks.find((t) => t.id === state.selectedTimelineClip?.trackId);
      const selClip = selTrk?.clips[state.selectedTimelineClip.clipIndex];
      if (selClip?.audio_file) {
        resolvedKey = selClip.audio_file;
        clipDuration = selClip.duration_sec;
      }
    }
    if (!resolvedKey) {
      for (const tr of tl.tracks) {
        if ((tr.track_type ?? "untyped") === "music") {
          const c = tr.clips.find((cl) => Boolean(cl.audio_file));
          if (c?.audio_file) {
            resolvedKey = c.audio_file;
            clipDuration = c.duration_sec;
            break;
          }
        }
      }
    }
    if (!resolvedKey) return null;

    set({ autoTimelineBusy: true });
    try {
      const sens = state.timelineSensitivity ?? 0.65;
      let result: TrackEnergyAnalysis;
      if (isTauriEnvironment()) {
        const asset = getDecodedAudioAsset(resolvedKey);
        if (asset) {
          const rawBytes = new Uint8Array(
            asset.monoPcm.buffer,
            asset.monoPcm.byteOffset,
            asset.monoPcm.byteLength,
          );
          result = await invoke<TrackEnergyAnalysis>(
            "analyze_track_energy_command",
            rawBytes,
            {
              headers: {
                "x-sample-rate": String(asset.sampleRate),
                "x-transient-sensitivity": String(sens),
              },
            },
          );
        } else {
          // Persisted `audio_file` path on disk: decode directly via Rust symphonia (#26)
          result = await invoke<TrackEnergyAnalysis>(
            "analyze_track_energy_file_command",
            {
              path: resolvedKey,
              transientSensitivity: sens,
            },
          );
        }
      } else {
        const existing =
          state.audioAnalysisByClipKey[resolvedKey] ??
          state.audioAnalysisByTimeline[timelineId];
        const bpm = tl.tempo_map[0]?.bpm ?? state.showState.bpm ?? 120;
        result = buildFallbackTrackEnergyAnalysis(
          existing,
          resolvedKey,
          clipDuration,
          bpm,
        );
      }
      set((s) => ({
        trackEnergyByTimeline: {
          ...s.trackEnergyByTimeline,
          [timelineId]: result,
        },
        autoTimelineBusy: false,
      }));
      return result;
    } catch (err) {
      set({ autoTimelineBusy: false });
      reportError("analyzeTrackEnergy", err);
      throw err;
    }
  },

  detectAutoZones: async (timelineId) => {
    const state = get();
    const tl = state.showState.timelines.find((t) => t.id === timelineId);
    if (!tl) return [];
    const analysis = state.trackEnergyByTimeline[timelineId];
    if (!analysis) {
      throw new Error("Analyze the track first");
    }

    let audioClipStartSec = 0;
    if (state.selectedTimelineClip) {
      const selTrk = tl.tracks.find((t) => t.id === state.selectedTimelineClip?.trackId);
      const selClip = selTrk?.clips[state.selectedTimelineClip.clipIndex];
      if (selClip?.audio_file) audioClipStartSec = selClip.start_sec;
    }
    if (audioClipStartSec === 0) {
      for (const tr of tl.tracks) {
        if ((tr.track_type ?? "untyped") === "music") {
          const c = tr.clips.find((cl) => Boolean(cl.audio_file));
          if (c) {
            audioClipStartSec = c.start_sec;
            break;
          }
        }
      }
    }

    const settings: AutoTimelineSettingsDef = {
      ...DEFAULT_AUTO_TIMELINE_SETTINGS,
      ...(tl.auto_settings ?? {}),
    };

    const vocabulary: SectionVocabulary = settings.vocabulary ?? "electronic";
    let zones: AutoZoneDef[];
    if (isTauriEnvironment()) {
      zones = await invoke<AutoZoneDef[]>("detect_auto_zones_command", {
        timelineId,
        cacheKey: analysis.cache_key,
        audioClipStartSec,
        profileId: settings.profile_id ?? null,
        beatsPerBar: settings.beats_per_bar,
        phraseBars: settings.phrase_bars,
        vocabulary,
      });
    } else {
      const profiles = state.showState.energy_profiles ?? [];
      const activeProf =
        profiles.find((p) => p.id === settings.profile_id) ??
        profiles[0] ??
        createDefaultEnergyProfile("ep_default", "Default");
      zones = detectAutoZonesFallback(
        analysis,
        tl,
        state.showState.bpm || 120,
        audioClipStartSec,
        activeProf,
        settings.beats_per_bar,
        settings.phrase_bars,
        vocabulary,
      );
    }

    await get().upsertTimeline({
      ...tl,
      auto_zones: zones,
      markers: syncAutoMarkersWithZones(tl.markers, zones, tl.auto_settings),
    });
    return zones;
  },

  updateAutoZones: async (timelineId, zones, coalesceKey) => {
    const tl = get().showState.timelines.find((t) => t.id === timelineId);
    if (!tl) return;
    await get().upsertTimeline(
      {
        ...tl,
        auto_zones: zones,
        markers: syncAutoMarkersWithZones(tl.markers, zones, tl.auto_settings),
      },
      coalesceKey,
    );
  },

  updateAutoTimelineSettings: async (timelineId, patch, coalesceKey) => {
    const tl = get().showState.timelines.find((t) => t.id === timelineId);
    if (!tl) return;
    const merged: AutoTimelineSettingsDef = {
      ...DEFAULT_AUTO_TIMELINE_SETTINGS,
      ...(tl.auto_settings ?? {}),
      ...patch,
    };
    await get().upsertTimeline({ ...tl, auto_settings: merged }, coalesceKey);
  },

  applyBeatGridCorrection: async (timelineId, { bpm, gridOffsetSec }) => {
    const tl = get().showState.timelines.find((t) => t.id === timelineId);
    if (!tl) return;
    const clampedBpm = Math.max(20, Math.min(300, bpm));
    const clampedOffset = Math.max(0, gridOffsetSec);
    let nextTempoMap: TempoPointDef[];
    if (tl.tempo_map.length <= 1) {
      nextTempoMap = [{ at_sec: 0, bpm: clampedBpm }];
    } else {
      const baseBpm = Math.max(20, tl.tempo_map[0].bpm);
      const scale = clampedBpm / baseBpm;
      nextTempoMap = tl.tempo_map.map((pt) => ({
        ...pt,
        bpm: Math.max(20, Math.min(300, Number((pt.bpm * scale).toFixed(3)))),
      }));
    }
    await get().upsertTimeline({
      ...tl,
      grid_offset_sec: clampedOffset,
      tempo_map: nextTempoMap,
    });
  },

  generateAutoTimeline: async (timelineId) => {
    const state = get();
    const tl = state.showState.timelines.find((t) => t.id === timelineId);
    if (!tl) return null;
    const analysis = state.trackEnergyByTimeline[timelineId];

    let audioClipStartSec = 0;
    for (const tr of tl.tracks) {
      if ((tr.track_type ?? "untyped") === "music") {
        const c = tr.clips.find((cl) => Boolean(cl.audio_file));
        if (c) {
          audioClipStartSec = c.start_sec;
          break;
        }
      }
    }

    set({ autoTimelineBusy: true });
    try {
      if (isTauriEnvironment()) {
        if (!analysis) {
          throw new Error("Analyze the track first");
        }
        const dto = await invoke<{
          snapshot: ShowSnapshotDto;
          report: AutoTimelineReport;
        }>("generate_auto_timeline_command", {
          timelineId,
          cacheKey: analysis.cache_key,
          audioClipStartSec,
        });
        get().applyShowSnapshot(dto.snapshot);
        set({ autoTimelineReport: dto.report, autoTimelineBusy: false });
        return dto.report;
      }

      const profiles = state.showState.energy_profiles ?? [];
      const settings = tl.auto_settings ?? DEFAULT_AUTO_TIMELINE_SETTINGS;
      const activeProf =
        profiles.find((p) => p.id === settings.profile_id) ??
        profiles[0] ??
        createDefaultEnergyProfile("ep_default", "Default");
      const { timeline: nextTl, report } = generateAutoTimelineFallback(
        state.showState,
        tl,
        activeProf,
      );
      await get().upsertTimeline(nextTl);
      set({ autoTimelineReport: report, autoTimelineBusy: false });
      return report;
    } catch (err) {
      set({ autoTimelineBusy: false });
      reportError("generateAutoTimeline", err);
      throw err;
    }
  },

  setFocusedPatchUniverse: (universeId) =>
    set({ focusedPatchUniverse: Math.max(1, universeId) }),

  setStudioOutputMode: (mode) => {
    set({ studioOutputMode: mode });
    if (!isTauriEnvironment()) {
      get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    }
  },

  setStudioSubMode: (mode) => set({ studioSubMode: mode }),

  selectSceneForEdit: (sceneId, multiSelect = false) => {
    const prev = get();
    const target = sceneId
      ? prev.showState.scenes.find((s) => s.id === sceneId) ?? null
      : null;
    const clearingPausedTimeline =
      Boolean(prev.activeTimelineId) &&
      !prev.timelinePlaying &&
      !target?.timeline_ref;

    set((state) => {
      const nextTimelineId = target?.timeline_ref
        ? target.timeline_ref
        : clearingPausedTimeline
          ? null
          : state.activeTimelineId;
      if (!multiSelect || !sceneId) {
        return {
          selectedSceneId: sceneId,
          multiSelectedSceneIds: sceneId ? [sceneId] : [],
          activeTimelineId: nextTimelineId,
        };
      }
      const exists = state.multiSelectedSceneIds.includes(sceneId);
      const nextMulti = exists
        ? state.multiSelectedSceneIds.filter((id) => id !== sceneId)
        : [...state.multiSelectedSceneIds, sceneId];
      return {
        selectedSceneId: sceneId,
        multiSelectedSceneIds: nextMulti,
        activeTimelineId: nextTimelineId,
      };
    });
    if (isTauriEnvironment()) {
      if (target?.timeline_ref && prev.activeTimelineId !== target.timeline_ref) {
        void get().setTimelineTransport(target.timeline_ref, false, 0);
      } else if (clearingPausedTimeline) {
        void get().setTimelineTransport(null, false, 0);
      }
    } else {
      get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    }
  },

  setBankDefaultFade: (bank, fadeInSec, fadeOutSec) => {
    const key = bank.trim();
    set((state) => ({
      bankDefaultFades: {
        ...state.bankDefaultFades,
        [key]: {
          fadeInSec: Math.max(0, fadeInSec),
          fadeOutSec: Math.max(0, fadeOutSec),
        },
      },
    }));
  },

  createSceneBank: (bankName) => {
    const clean = bankName.trim();
    if (!clean) return;
    set((state) => ({
      sceneBanks: state.sceneBanks.includes(clean)
        ? state.sceneBanks
        : [...state.sceneBanks, clean],
    }));
  },

  reorderSceneBanks: (fromBank, toBank) => {
    const from = fromBank.trim();
    const to = toBank.trim();
    if (!from || !to || from === to) return;
    set((state) => {
      const ordered: string[] = [];
      for (const b of state.sceneBanks) {
        const clean = b.trim();
        if (clean && !ordered.includes(clean)) ordered.push(clean);
      }
      for (const sc of state.showState.scenes) {
        const clean = sc.bank?.trim();
        if (clean && !ordered.includes(clean)) ordered.push(clean);
      }
      const fromIdx = ordered.indexOf(from);
      const toIdx = ordered.indexOf(to);
      if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return state;
      const next = [...ordered];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return { sceneBanks: next };
    });
  },

  renameSceneBank: async (oldName, newName) => {
    const from = oldName.trim();
    const to = newName.trim();
    if (!from || !to || from === to) return;
    const state = get();
    const nextBanks = Array.from(
      new Set(state.sceneBanks.map((b) => (b === from ? to : b))),
    );
    const nextStackable = { ...state.stackableBanks };
    if (from in nextStackable) {
      nextStackable[to] = nextStackable[from];
      delete nextStackable[from];
    }
    const nextFades = { ...state.bankDefaultFades };
    if (from in nextFades) {
      nextFades[to] = nextFades[from];
      delete nextFades[from];
    }
    const nextColors = { ...state.bankColors };
    if (from in nextColors) {
      nextColors[to] = nextColors[from];
      delete nextColors[from];
    }
    const nextEnergyTiers = { ...state.bankEnergyTiers };
    if (from in nextEnergyTiers) {
      nextEnergyTiers[to] = nextEnergyTiers[from];
      delete nextEnergyTiers[from];
    }
    const nextColorBanks = state.autopilotColorBanks.map((b) =>
      b === from ? to : b,
    );

    if (isTauriEnvironment()) {
      set({
        sceneBanks: nextBanks,
        stackableBanks: nextStackable,
        bankDefaultFades: nextFades,
        bankColors: nextColors,
        bankEnergyTiers: nextEnergyTiers,
        autopilotColorBanks: nextColorBanks,
      });
      const snap = await invokeSafe<ShowSnapshotDto>(
        "rename_scene_bank_command",
        { oldName: from, newName: to },
        "Failed to rename scene bank",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) {
        get().applyShowSnapshot(snap);
      }
      set((s) => ({
        sceneBanks: Array.from(
          new Set(
            s.sceneBanks
              .filter((b) => b !== from)
              .concat(nextBanks.includes(to) ? [] : [to]),
          ),
        ),
      }));
      return;
    }

    const prevShow = state.showState;
    const hasAffected = prevShow.scenes.some(
      (s) => s.bank?.trim() === from,
    );
    if (!hasAffected) {
      set({
        showState: {
          ...prevShow,
          bank_colors: nextColors,
          bank_energy_tiers: nextEnergyTiers,
          autopilot_color_banks: nextColorBanks,
        },
        sceneBanks: nextBanks,
        stackableBanks: nextStackable,
        bankDefaultFades: nextFades,
        bankColors: nextColors,
        bankEnergyTiers: nextEnergyTiers,
        autopilotColorBanks: nextColorBanks,
      });
      return;
    }
    const nextShow: ShowStateDto = {
      ...prevShow,
      bank_colors: nextColors,
      bank_energy_tiers: nextEnergyTiers,
      autopilot_color_banks: nextColorBanks,
      scenes: prevShow.scenes.map((sc) =>
        sc.bank?.trim() === from ? { ...sc, bank: to } : sc,
      ),
    };
    const nextUndo = [...state._simUndo, { show: prevShow, coalesceKey: null }];
    set({
      showState: nextShow,
      sceneBanks: nextBanks,
      stackableBanks: nextStackable,
      bankDefaultFades: nextFades,
      bankColors: nextColors,
      bankEnergyTiers: nextEnergyTiers,
      autopilotColorBanks: nextColorBanks,
      _simUndo: nextUndo,
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  deleteSceneBank: async (bankName) => {
    const target = bankName.trim();
    if (!target) return;
    const state = get();
    const remainingBanks = state.sceneBanks.filter((b) => b !== target);
    const nextBanks = remainingBanks.length > 0 ? remainingBanks : ["Bank 1"];
    const toRemove = state.showState.scenes.filter(
      (s) => s.bank?.trim() === target,
    );
    for (const sc of toRemove) {
      await get().deleteScene(sc.id);
    }
    set((state) => {
      const nextColors = { ...state.bankColors };
      delete nextColors[target];
      const nextEnergyTiers = { ...state.bankEnergyTiers };
      delete nextEnergyTiers[target];
      const nextColorBanks = state.autopilotColorBanks.filter(
        (b) => b !== target,
      );
      return {
        sceneBanks: nextBanks,
        bankColors: nextColors,
        bankEnergyTiers: nextEnergyTiers,
        autopilotColorBanks: nextColorBanks,
        showState: {
          ...state.showState,
          bank_colors: nextColors,
          bank_energy_tiers: nextEnergyTiers,
          autopilot_color_banks: nextColorBanks,
        },
      };
    });
    if (isTauriEnvironment()) {
      void invoke("set_bank_color_command", {
        bankName: target,
        color: null,
      }).catch(() => undefined);
      void invoke("set_bank_autopilot_role_command", {
        bankName: target,
        role: null,
      }).catch(() => undefined);
    }
  },

  toggleBankStackable: (bankName) => {
    const target = bankName.trim();
    if (!target) return;
    set((state) => ({
      stackableBanks: {
        ...state.stackableBanks,
        [target]: !state.stackableBanks[target],
      },
    }));
  },

  setBankColor: (bankName, color) => {
    const target = bankName.trim();
    if (!target) return;
    const clean = color?.trim() || null;
    if (isTauriEnvironment()) {
      void invoke<ShowSnapshotDto>("set_bank_color_command", {
        bankName: target,
        color: clean,
      })
        .then((snap) => {
          if (snap) get().applyShowSnapshot(snap);
        })
        .catch(() => undefined);
      return;
    }
    set((state) => {
      const prevShow = structuredClone(state.showState);
      const nextColors = { ...state.bankColors };
      if (!clean) {
        delete nextColors[target];
      } else {
        nextColors[target] = clean;
      }
      return {
        bankColors: nextColors,
        showState: {
          ...prevShow,
          bank_colors: nextColors,
        },
        _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
        _simRedo: [],
        showRevision: state.showRevision + 1,
        isDirty: true,
        canUndo: true,
        canRedo: false,
      };
    });
  },

  setBankEnergyTier: (bankName, tier) => {
    get().setBankAutoPilotRole(bankName, tier);
  },

  setBankAutoPilotRole: (bankName, role) => {
    const target = bankName.trim();
    if (!target) return;
    if (isTauriEnvironment()) {
      void invoke<ShowSnapshotDto>("set_bank_autopilot_role_command", {
        bankName: target,
        role,
      })
        .then((snap) => {
          if (snap) get().applyShowSnapshot(snap);
        })
        .catch(() => undefined);
      return;
    }
    set((state) => {
      const prevShow = structuredClone(state.showState);
      const nextTiers = { ...state.bankEnergyTiers };
      delete nextTiers[target];
      const nextColorBanks = state.autopilotColorBanks.filter(
        (b) => b !== target,
      );
      if (role === "color") {
        nextColorBanks.push(target);
      } else if (role) {
        nextTiers[target] = role;
      }
      return {
        bankEnergyTiers: nextTiers,
        autopilotColorBanks: nextColorBanks,
        showState: {
          ...prevShow,
          bank_energy_tiers: nextTiers,
          autopilot_color_banks: nextColorBanks,
        },
        _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
        _simRedo: [],
        showRevision: state.showRevision + 1,
        isDirty: true,
        canUndo: true,
        canRedo: false,
      };
    });
  },

  releaseBankScenes: async (bankName, tSec) => {
    const target = bankName.trim();
    if (!target) return;
    const scenesInBank = get().showState.scenes.filter(
      (s) => s.bank === target,
    );
    for (const sc of scenesInBank) {
      const isActive = get().activeScenes.some(
        (a) => a.scene_id === sc.id && a.release_t_sec === null,
      );
      if (isActive) {
        await get().releaseScene(sc.id, tSec);
      }
    }
  },

  toggleSelectFixtureInstance: (id, additive = true) => {
    set((state) => {
      if (!additive) {
        return {
          selectedFixtureIds: [id],
          selectedFixtureInstanceId: id,
        };
      }
      const exists = state.selectedFixtureIds.includes(id);
      const nextIds = exists
        ? state.selectedFixtureIds.filter((x) => x !== id)
        : [...state.selectedFixtureIds, id];
      return {
        selectedFixtureIds: nextIds,
        selectedFixtureInstanceId:
          nextIds.length > 0 ? nextIds[nextIds.length - 1] : null,
      };
    });
  },

  setSelectedFixtureIds: (ids) =>
    set({
      selectedFixtureIds: ids,
      selectedFixtureInstanceId: ids[0] ?? null,
    }),

  createGroupFromSelectedFixtures: async (groupName) => {
    const state = get();
    const clean = groupName.trim() || `Group ${state.showState.groups.length + 1}`;
    const duplicate = state.showState.groups.find(
      (g) => g.name.trim().toLowerCase() === clean.toLowerCase(),
    );
    if (duplicate) {
      set({
        patchToast: `Group "${clean}" already exists. Choose a unique group name.`,
      });
      return;
    }
    const slugBase = `grp_${clean.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "group"}`;
    let gid = slugBase;
    let suffix = 2;
    while (state.showState.groups.some((g) => g.id === gid)) {
      gid = `${slugBase}_${suffix}`;
      suffix += 1;
    }

    let targets: string[] = [];
    if (state.selectedCellIndices.length > 0) {
      const selectedCells = state.selectedCellIndices
        .map((idx) => state.compiledCells[idx])
        .filter((c): c is NonNullable<typeof c> => Boolean(c));
      targets = compactCellTargets(selectedCells);
    } else if (state.selectedFixtureIds.length > 0) {
      targets = [...state.selectedFixtureIds];
    } else if (state.selectedFixtureInstanceId) {
      targets = [state.selectedFixtureInstanceId];
    } else {
      targets = state.showState.patch.map((f) => f.id);
    }

    await get().upsertGroup({
      id: gid,
      name: clean,
      order: state.canvasOrderRule,
      targets,
    });
    set({ activeGroupFilterId: gid });
  },

  createQuickSceneInBank: async (bank) => {
    const state = get();
    const normBank = bank && bank.trim() ? bank.trim() : null;
    if (normBank && !state.sceneBanks.includes(normBank)) {
      set({ sceneBanks: [...state.sceneBanks, normBank] });
    }
    const defaults = normBank
      ? (state.bankDefaultFades[normBank] ?? { fadeInSec: 0, fadeOutSec: 0 })
      : { fadeInSec: 0, fadeOutSec: 0 };

    let seq = state.showState.scenes.length + 1;
    while (state.showState.scenes.some((s) => s.id === `sc_scene_${seq}`)) {
      seq += 1;
    }
    const sceneId = `sc_scene_${seq}`;
    const sceneName = normBank ? `Scene ${seq}` : `Overlay ${seq}`;

    // #98: Default newly created scenes to the active 2D selection (cells -> fixtures -> active group -> null/All)
    let defaultTargetGroup: string | null = null;
    if (state.selectedCellIndices.length > 0) {
      const cellRefs = Array.from(
        new Set(
          state.selectedCellIndices
            .map((idx) => state.compiledCells[idx])
            .filter((c): c is NonNullable<typeof c> => Boolean(c))
            .map((c) => `${c.fixture_id}:${c.cell_index}`),
        ),
      );
      if (cellRefs.length > 0) {
        defaultTargetGroup = cellRefs.join(",");
      }
    } else if (state.selectedFixtureIds.length > 0) {
      const fxRefs = Array.from(new Set(state.selectedFixtureIds));
      if (fxRefs.length > 0) {
        defaultTargetGroup = fxRefs.join(",");
      }
    } else if (
      state.activeGroupFilterId &&
      state.showState.groups.some((g) => g.id === state.activeGroupFilterId)
    ) {
      defaultTargetGroup = state.activeGroupFilterId;
    }

    const newScene: SceneDef = {
      id: sceneId,
      name: sceneName,
      bank: normBank,
      target_group: defaultTargetGroup,
      priority: normBank ? 10 : 25,
      fade_in_sec: defaults.fadeInSec,
      fade_out_sec: defaults.fadeOutSec,
      duration_value: 4,
      duration_unit: "beats",
      block_refs: [],
    };

    const shouldClearTimeline =
      Boolean(state.activeTimelineId) && !state.timelinePlaying;

    if (isTauriEnvironment()) {
      await get().upsertScene(newScene);
      if (shouldClearTimeline) {
        await get().setTimelineTransport(null, false, 0);
      }
      set({
        selectedSceneId: sceneId,
        multiSelectedSceneIds: [sceneId],
      });
      return newScene;
    }

    const prevShow = structuredClone(state.showState);
    const nextShow: ShowStateDto = {
      ...prevShow,
      scenes: [...prevShow.scenes, newScene],
    };
    const nextRev = state.showRevision + 1;
    set({
      showState: nextShow,
      ...(shouldClearTimeline ? { activeTimelineId: null } : {}),
      selectedSceneId: sceneId,
      multiSelectedSceneIds: [sceneId],
      patchToast: `Created ${sceneName}`,
      showRevision: nextRev,
      isDirty: nextRev !== state.savedRevision,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    return newScene;
  },

  duplicateScene: async (sceneId) => {
    const state = get();
    const src = state.showState.scenes.find((s) => s.id === sceneId);
    if (!src) return null;
    let suffix = 2;
    while (state.showState.scenes.some((s) => s.id === `${src.id}_copy_${suffix}`)) {
      suffix += 1;
    }

    // Deep-clone referenced FX blocks so editing the copy never mutates the original scene
    const usedBlockIds = new Set(state.showState.fx_library.map((b) => b.id));
    const clonedBlockRefs: string[] = [];
    for (const blockId of src.block_refs) {
      const origBlock = state.showState.fx_library.find((b) => b.id === blockId);
      if (!origBlock) {
        clonedBlockRefs.push(blockId);
        continue;
      }
      let blkSuffix = 2;
      let newBlockId = `${origBlock.id}_copy_${blkSuffix}`;
      while (usedBlockIds.has(newBlockId)) {
        blkSuffix += 1;
        newBlockId = `${origBlock.id}_copy_${blkSuffix}`;
      }
      usedBlockIds.add(newBlockId);
      const clonedBlock: FxBlockDef = {
        ...structuredClone(origBlock),
        id: newBlockId,
      };
      await get().upsertFxBlock(clonedBlock);
      clonedBlockRefs.push(newBlockId);
    }

    // Deep-clone referenced Timeline if this is a timeline scene
    let clonedTimelineRef: string | null | undefined = src.timeline_ref;
    if (src.timeline_ref) {
      const origTl = state.showState.timelines.find(
        (t) => t.id === src.timeline_ref,
      );
      if (origTl) {
        const usedTlIds = new Set(state.showState.timelines.map((t) => t.id));
        let tlSuffix = 2;
        let newTlId = `${origTl.id}_copy_${tlSuffix}`;
        while (usedTlIds.has(newTlId)) {
          tlSuffix += 1;
          newTlId = `${origTl.id}_copy_${tlSuffix}`;
        }
        const clonedTl: TimelineDef = {
          ...structuredClone(origTl),
          id: newTlId,
          name: `${origTl.name} Copy`,
        };
        await get().upsertTimeline(clonedTl);
        clonedTimelineRef = newTlId;
      }
    }

    const copy: SceneDef = {
      ...structuredClone(src),
      id: `${src.id}_copy_${suffix}`,
      name: `${src.name} Copy`,
      block_refs: clonedBlockRefs,
      timeline_ref: clonedTimelineRef,
    };
    await get().upsertScene(copy);
    set({
      selectedSceneId: copy.id,
      multiSelectedSceneIds: [copy.id],
    });
    return copy;
  },

  batchUpdateSelectedScenes: async (patch) => {
    const state = get();
    const ids = new Set(state.multiSelectedSceneIds);
    if (ids.size === 0) return;

    if (isTauriEnvironment()) {
      for (const sc of state.showState.scenes) {
        if (!ids.has(sc.id)) continue;
        await get().upsertScene({
          ...sc,
          fade_in_sec: patch.fade_in_sec ?? sc.fade_in_sec,
          fade_out_sec: patch.fade_out_sec ?? sc.fade_out_sec,
          priority: patch.priority ?? sc.priority,
          bank: patch.bank !== undefined ? patch.bank : sc.bank,
        });
      }
      return;
    }

    const prevShow = structuredClone(state.showState);
    const nextScenes = prevShow.scenes.map((sc) =>
      ids.has(sc.id)
        ? {
            ...sc,
            fade_in_sec:
              patch.fade_in_sec !== undefined
                ? Math.max(0, patch.fade_in_sec)
                : sc.fade_in_sec,
            fade_out_sec:
              patch.fade_out_sec !== undefined
                ? Math.max(0, patch.fade_out_sec)
                : sc.fade_out_sec,
            priority:
              patch.priority !== undefined
                ? Math.max(0, Math.round(patch.priority))
                : sc.priority,
            bank: patch.bank !== undefined ? patch.bank : sc.bank,
          }
        : sc,
    );
    set({
      showState: { ...prevShow, scenes: nextScenes },
      patchToast: `Updated ${ids.size} scene(s)`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  toggleSceneFlashMode: (sceneId) => {
    const state = get();
    const nextFlash = !state.flashSceneIds[sceneId];
    set({
      flashSceneIds: {
        ...state.flashSceneIds,
        [sceneId]: nextFlash,
      },
    });
    const scene = state.showState.scenes.find((s) => s.id === sceneId);
    if (scene) {
      void get().upsertScene({ ...scene, flash_mode: nextFlash });
    }
  },

  makeFxBlockUniqueForScene: async (sceneId, blockId) => {
    const state = get();
    const scene = state.showState.scenes.find((s) => s.id === sceneId);
    const block = state.showState.fx_library.find((b) => b.id === blockId);
    if (!scene || !block) return null;

    let idx = 2;
    while (state.showState.fx_library.some((b) => b.id === `${block.id}_u${idx}`)) {
      idx += 1;
    }
    const uniqueBlock: FxBlockDef = {
      ...structuredClone(block),
      id: `${block.id}_u${idx}`,
      name: `${block.name} (Unique)`,
    };
    const updatedScene: SceneDef = {
      ...scene,
      block_refs: scene.block_refs.map((r) => (r === blockId ? uniqueBlock.id : r)),
    };

    if (isTauriEnvironment()) {
      await get().upsertFxBlock(uniqueBlock);
      await get().upsertScene(updatedScene);
      return uniqueBlock;
    }

    const prevShow = structuredClone(state.showState);
    const nextShow: ShowStateDto = {
      ...prevShow,
      fx_library: [...prevShow.fx_library, uniqueBlock],
      scenes: prevShow.scenes.map((s) => (s.id === sceneId ? updatedScene : s)),
    };
    set({
      showState: nextShow,
      patchToast: `Created unique FX block ${uniqueBlock.name}`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    return uniqueBlock;
  },

  updateGroupMixerStrip: (groupId, patch) => {
    set((state) => {
      const prev: GroupMixerStripState = state.groupMixerStrips[groupId] ?? {
        dimmer: 1.0,
        hueShiftDeg: 0,
        saturation: 1.0,
        strobeEnabled: false,
        strobeHz: 8,
        mode: "normal",
        flashActive: false,
        exclusiveFlashActive: false,
      };
      const nextStrips = { ...state.groupMixerStrips };
      if (patch.exclusiveFlashActive) {
        for (const key of Object.keys(nextStrips)) {
          if (key !== groupId) {
            nextStrips[key] = { ...nextStrips[key], exclusiveFlashActive: false };
          }
        }
      }
      if (patch.mode === "exclusive_full") {
        for (const key of Object.keys(nextStrips)) {
          if (key !== groupId && nextStrips[key].mode === "exclusive_full") {
            nextStrips[key] = { ...nextStrips[key], mode: "normal" };
          }
        }
      }
      nextStrips[groupId] = { ...prev, ...patch };
      const persistedStrip = {
        dimmer: nextStrips[groupId].dimmer,
        hue_shift_deg: nextStrips[groupId].hueShiftDeg,
        saturation: nextStrips[groupId].saturation,
        strobe_enabled: nextStrips[groupId].strobeEnabled,
        strobe_hz: nextStrips[groupId].strobeHz,
        mode: nextStrips[groupId].mode,
      };
      return {
        groupMixerStrips: nextStrips,
        showState: {
          ...state.showState,
          group_mixer_strips: {
            ...(state.showState.group_mixer_strips ?? {}),
            [groupId]: persistedStrip,
          },
        },
      };
    });
    if (isTauriEnvironment()) {
      const strip = get().groupMixerStrips[groupId];
      if (strip) {
        void invoke("set_group_mixer_strip_command", {
          groupId,
          strip: {
            dimmer: strip.dimmer,
            hue_shift_deg: strip.hueShiftDeg,
            saturation: strip.saturation,
            strobe_enabled: strip.strobeEnabled,
            strobe_hz: strip.strobeHz,
            mode: strip.mode,
          },
        }).catch(() => undefined);
      }
    } else {
      get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    }
  },

  captureLiveSnapshotToScene: async (name, bank = null) => {
    const state = get();
    let seq = state.showState.scenes.length + 1;
    while (state.showState.scenes.some((s) => s.id === `sc_snap_${seq}`)) {
      seq += 1;
    }
    const sceneId = `sc_snap_${seq}`;
    const sceneName = name?.trim() || `Live Snapshot ${seq}`;

    // Gather active block refs or convert live layers into static elements
    const activeBlockRefs: string[] = [];
    for (const inst of state.activeScenes) {
      if (inst.release_t_sec !== null) continue;
      const sc = state.showState.scenes.find((s) => s.id === inst.scene_id);
      if (sc) {
        for (const br of sc.block_refs) {
          if (!activeBlockRefs.includes(br)) activeBlockRefs.push(br);
        }
      }
    }

    let blkSeq = state.showState.fx_library.length + 1;
    while (state.showState.fx_library.some((b) => b.id === `blk_snap_${blkSeq}`)) {
      blkSeq += 1;
    }
    const snapBlockId = `blk_snap_${blkSeq}`;
    const elementsFromLive: FxElementDef[] = [];

    for (const layer of state.liveLayers) {
      if (!layer.enabled || layer.alpha <= 0) continue;
      const spec = layer.trait_spec;
      if (spec.trait_kind === "dimmer") {
        elementsFromLive.push({
          kind: "static_trait",
          trait: "dimmer",
          op: spec.op,
          palette_ref: spec.palette_ref,
          value_start: spec.value_start,
          value_end: spec.value_end,
          order: layer.order_override,
        });
      } else if (spec.trait_kind === "color") {
        elementsFromLive.push({
          kind: "static_trait",
          trait: "color",
          op: spec.op,
          palette_ref: spec.palette_ref,
          value_start: 0,
          value_end: 1,
          order: layer.order_override,
        });
      } else if (spec.trait_kind === "master_dimmer") {
        elementsFromLive.push({
          kind: "static_trait",
          trait: "master_dimmer",
          op: spec.op,
          palette_ref: null,
          value_start: spec.value,
          value_end: spec.value,
          order: layer.order_override,
        });
      }
    }

    if (elementsFromLive.length === 0 && activeBlockRefs.length === 0) {
      elementsFromLive.push({
        kind: "static_trait",
        trait: "dimmer",
        op: "htp",
        palette_ref: null,
        value_start: 1,
        value_end: 1,
        order: null,
      });
    }

    const addedBlocks: FxBlockDef[] = [];
    if (elementsFromLive.length > 0) {
      addedBlocks.push({
        id: snapBlockId,
        name: `${sceneName} Look`,
        target_group: "all",
        duration_beats: 4,
        loop_block: true,
        elements: elementsFromLive,
      });
      activeBlockRefs.push(snapBlockId);
    }

    const newScene: SceneDef = {
      id: sceneId,
      name: sceneName,
      bank: bank && bank.trim() ? bank.trim() : null,
      target_group: null,
      priority: 20,
      fade_in_sec: 0,
      fade_out_sec: 0,
      duration_value: 4,
      duration_unit: "beats",
      block_refs: activeBlockRefs,
    };

    if (isTauriEnvironment()) {
      for (const blk of addedBlocks) await get().upsertFxBlock(blk);
      await get().upsertScene(newScene);
      set({ selectedSceneId: sceneId, multiSelectedSceneIds: [sceneId] });
      return newScene;
    }

    const prevShow = structuredClone(state.showState);
    set({
      showState: {
        ...prevShow,
        fx_library: [...prevShow.fx_library, ...addedBlocks],
        scenes: [...prevShow.scenes, newScene],
      },
      selectedSceneId: sceneId,
      multiSelectedSceneIds: [sceneId],
      patchToast: `Captured ${sceneName}`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    return newScene;
  },

  setMappingOverlayMode: (mode) =>
    set({ mappingOverlayMode: mode, selectedMappingTarget: null }),

  setSelectedMappingTarget: (targetId) =>
    set({ selectedMappingTarget: targetId }),

  bindKeyToTarget: (targetId, key) => {
    set((state) => ({
      keyBindings: { ...state.keyBindings, [targetId]: key },
      showState: {
        ...state.showState,
        key_bindings: {
          ...(state.showState.key_bindings ?? {}),
          [targetId]: key,
        },
      },
      selectedMappingTarget: null,
    }));
    if (isTauriEnvironment()) {
      void invoke("set_key_binding_command", {
        targetId,
        key,
      }).catch(() => undefined);
    }
  },

  setIdentifiedFixture: async (fixtureId) => {
    const next = fixtureId?.trim() ? fixtureId.trim() : null;
    set({ identifiedFixtureId: next });
    if (isTauriEnvironment()) {
      try {
        const snapshot = await invoke<EngineSnapshotDto>(
          "set_identified_fixture_command",
          { fixtureId: next },
        );
        get().applyEngineSnapshot(snapshot);
      } catch {
        // Ignore if unavailable
      }
      return;
    }
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  setAutosaveEnabled: async (enabled) => {
    saveAutosaveEnabledToStorage(enabled);
    set((state) => ({
      autosaveEnabled: enabled,
      hasAutosaveRecovery: enabled ? state.hasAutosaveRecovery : false,
    }));
    if (isTauriEnvironment()) {
      try {
        await invoke<boolean>("set_autosave_enabled_command", { enabled });
      } catch {
        // Ignore if unavailable
      }
    }
  },

  checkAutosaveRecovery: async () => {
    if (!isTauriEnvironment() || !get().autosaveEnabled) {
      set({ hasAutosaveRecovery: false });
      return;
    }
    try {
      const available = await invoke<boolean>("check_autosave_recovery_command");
      set({ hasAutosaveRecovery: Boolean(available) });
    } catch {
      // Ignore if unavailable
    }
  },

  recoverAutosave: async () => {
    if (!isTauriEnvironment()) {
      set({ hasAutosaveRecovery: false });
      return;
    }
    try {
      const snapshot = await invoke<ShowSnapshotDto>("recover_autosave_command");
      get().applyShowSnapshot(snapshot, { replaceBanks: true });
      set({ hasAutosaveRecovery: false });
      void get().checkShowAudioFiles();
    } catch (err) {
      set({
        patchToast: `Autosave recovery failed: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  },

  discardAutosave: async () => {
    set({ hasAutosaveRecovery: false });
    if (!isTauriEnvironment()) return;
    try {
      await invoke("discard_autosave_command");
    } catch {
      // Ignore if unavailable
    }
  },

  bindMidiToTarget: (targetId, midiLabel) =>
    set((state) => ({
      midiBindings: { ...state.midiBindings, [targetId]: midiLabel },
      selectedMappingTarget: null,
    })),

  applyCellSelectionPattern: (pattern, groupFilterId) => {
    const state = get();
    if (pattern === "none") {
      set({ selectedCellIndices: [] });
      return;
    }
    const total = state.compiledCells.length;
    if (total === 0) {
      set({ selectedCellIndices: [] });
      return;
    }
    const candidateIndices: number[] = [];
    const targetGrp =
      groupFilterId && groupFilterId !== "all"
        ? state.showState.groups.find((g) => g.id === groupFilterId) ?? null
        : null;
    if (targetGrp) {
      const allowedKeys = new Set<string>();
      for (const ref of targetGrp.targets) {
        const trimmed = ref.trim();
        const colonIdx = trimmed.indexOf(":");
        const fxId = colonIdx === -1 ? trimmed : trimmed.slice(0, colonIdx).trim();
        const fx = state.showState.patch.find((f) => f.id === fxId);
        if (!fx) continue;
        const detail = state.fixtureDetailsCache[fx.profile];
        const mode = detail?.expanded_modes.find((m) => m.name === fx.mode);
        const cellCount = mode?.cells.length ?? 1;
        for (const cIdx of expandTargetRange(trimmed, cellCount)) {
          allowedKeys.add(`${fxId}:${cIdx}`);
        }
      }
      state.compiledCells.forEach((c, idx) => {
        if (allowedKeys.has(`${c.fixture_id}:${c.cell_index}`)) {
          candidateIndices.push(idx);
        }
      });
    } else {
      for (let i = 0; i < total; i++) candidateIndices.push(i);
    }

    if (candidateIndices.length === 0) {
      set({ selectedCellIndices: [] });
      return;
    }

    let next: number[] = [];
    if (pattern === "all") {
      next = [...candidateIndices];
    } else if (pattern === "1/2") {
      next = candidateIndices.filter((_, pos) => pos % 2 === 0);
    } else if (pattern === "1/3") {
      next = candidateIndices.filter((_, pos) => pos % 3 === 0);
    } else if (pattern === "1/4") {
      next = candidateIndices.filter((_, pos) => pos % 4 === 0);
    } else if (pattern === "invert") {
      const curSet = new Set(state.selectedCellIndices);
      next = candidateIndices.filter((idx) => !curSet.has(idx));
    } else if (pattern === "shift_left" || pattern === "shift_right") {
      const curSet = new Set(
        state.selectedCellIndices.length > 0
          ? state.selectedCellIndices
          : [candidateIndices[0]],
      );
      const delta = pattern === "shift_right" ? 1 : -1;
      const len = candidateIndices.length;
      const shiftedPositions = new Set<number>();
      candidateIndices.forEach((cellIdx, pos) => {
        if (curSet.has(cellIdx)) {
          shiftedPositions.add(((pos + delta) % len + len) % len);
        }
      });
      next = candidateIndices.filter((_, pos) => shiftedPositions.has(pos));
    }

    set({ selectedCellIndices: next });
  },

  setSelectedCellIndices: (indices) => set({ selectedCellIndices: indices }),

  toggleCellSelection: (cellIndex, additive = false) =>
    set((state) => {
      const exists = state.selectedCellIndices.includes(cellIndex);
      if (!additive) {
        return {
          selectedCellIndices:
            exists && state.selectedCellIndices.length === 1 ? [] : [cellIndex],
        };
      }
      return {
        selectedCellIndices: exists
          ? state.selectedCellIndices.filter((i) => i !== cellIndex)
          : [...state.selectedCellIndices, cellIndex],
      };
    }),

  clearSelections: () =>
    set({
      selectedFixtureIds: [],
      selectedFixtureInstanceId: null,
      selectedCellIndices: [],
    }),

  setActiveGroupFilterId: (groupId) => set({ activeGroupFilterId: groupId }),

  setCanvasOrderRule: (rule) => set({ canvasOrderRule: rule }),

  setActiveShaderGizmoBlockId: (blockId) =>
    set({ activeShaderGizmoBlockId: blockId }),
  setDraggingSceneId: (sceneId) => set({ draggingSceneId: sceneId }),

  dismissToast: () => set({ patchToast: null }),

  resetForTest: () => {
    savedProjectFileHandle = null;
    try {
      if (typeof window !== "undefined" && typeof window.localStorage !== "undefined") {
        window.localStorage.removeItem(STUDIO_LAYOUT_STORAGE_KEY);
        window.localStorage.removeItem(RECENT_PROJECTS_STORAGE_KEY);
        window.localStorage.removeItem(AUDIO_SEARCH_DIRS_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
    set(createInitialState());
  },
}));

// Global Web Audio timeline playback sync (persists across workspace tab switches)
const _globalAudioSyncState = {
  playing: false,
  timelineId: null as string | null,
  anchorHeadSec: 0,
  anchorMs: 0,
};

useTaktStore.subscribe((state) => {
  const nowMs =
    typeof performance !== "undefined" ? performance.now() : Date.now();
  const activeTl = state.activeTimelineId
    ? state.showState.timelines.find((t) => t.id === state.activeTimelineId) ??
      null
    : null;
  const shouldPlay = Boolean(activeTl && state.timelinePlaying);

  if (!shouldPlay || !activeTl) {
    if (_globalAudioSyncState.playing) {
      timelineAudioPlayer.stop();
    }
    _globalAudioSyncState.playing = false;
    _globalAudioSyncState.timelineId = activeTl?.id ?? null;
    _globalAudioSyncState.anchorHeadSec = state.timelinePlayheadSec;
    _globalAudioSyncState.anchorMs = nowMs;
    return;
  }

  const expectedStoreHead =
    state.timelinePlayheadSec +
    Math.max(0, (nowMs - state.timelinePlayheadAnchorMs) / 1000);
  const predictedSec = _globalAudioSyncState.playing
    ? _globalAudioSyncState.anchorHeadSec +
      Math.max(0, (nowMs - _globalAudioSyncState.anchorMs) / 1000)
    : -1;
  const drift = Math.abs(predictedSec - expectedStoreHead);

  if (
    !_globalAudioSyncState.playing ||
    _globalAudioSyncState.timelineId !== activeTl.id ||
    drift > 0.15
  ) {
    timelineAudioPlayer.startFrom(expectedStoreHead, activeTl.tracks);
    _globalAudioSyncState.playing = true;
    _globalAudioSyncState.timelineId = activeTl.id;
    _globalAudioSyncState.anchorHeadSec = expectedStoreHead;
    _globalAudioSyncState.anchorMs = nowMs;
  }
});
