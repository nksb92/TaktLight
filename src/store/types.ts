import {
type DecodedAudioAsset
} from "../lib/audioEngine";
import type {
  DmxInputConfig,
  OscConfig,
  StreamDeckConfig,
} from "../types/generated";
import type {
  ExternalControlConfigsDto,
  ExternalControlStatusDto,
} from "./slices/externalControlSlice";
import {
type BundleExportResponseDto,
type BundleImportResponseDto,
type LastBundleActivity,
type LocalApiConfigDto,
type LocalApiStatusDto,
type McpClientConfigsBundleDto
} from "../lib/automationEcosystemLogic";
import {
type CatalogSearchQuery,
type CatalogSearchResult,
type CompiledCreatorFixture,
type CreatorTemplateInfo,
type FixtureCreatorSpec,
type ImportedFixtureDto,
type PatchHandoffPreset
} from "../lib/fixtureCatalogLogic";
import {
type AudioInputDeviceInfo,
type AutoPilotNextKind,
type BankAutoPilotRole,
type ColorMixOverride,
type CueListRuntime,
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
type LiveColorListDef,
type LiveTabDef,
type MidiBindingDef,
type MidiControllerPresetId,
type MidiDeviceStatus,
type MidiEvent,
type MidiTarget,
type TapSyncMode
} from "../lib/liveControlLogic";
import {
type ActiveSceneInstance,
type AudioAnalysisResult,
type AutomationTarget,
type AutoTimelineReport,
type AutoTimelineSettingsDef,
type AutoZoneDef,
type BeatClockAnchor,
ColorPaletteDef,
DimmerPaletteDef,
type FxBlockDef,
type SceneDef,
SmartControlLayer,
type TimelineDef,
type TrackEnergyAnalysis
} from "../lib/mixerLogic";
import {
type AimHighlightRuntime,
type BeamPaletteDef,
type CalibrationPreviewRuntime,
type LiveBeamOverride,
type LivePositionOverride,
type PositionFixtureOverride,
type PositionPaletteDef,
type RdmDeviceInfo,
type StageBounds
} from "../lib/movingHeadLogic";
import {
FixtureDetail,
FixtureSummary,
FixtureValidationResult,
SchemaValidationIssue
} from "../lib/oflBuilder";
import {
CompiledCell,
FixtureCalibration,
FixtureGroupDef,
type FixtureRole,
GridPos,
type ModeSwitchStrategy,
OrderRuleStr,
ShowStateDto
} from "../lib/patchLogic";
import {
type ReleaseCheckState
} from "../lib/releaseCheckLogic";
import {
type WaveformRenderMode
} from "../lib/timelineLogic";
export type StoreSet = (
  partial:
    | TaktStoreState
    | Partial<TaktStoreState>
    | ((state: TaktStoreState) => TaktStoreState | Partial<TaktStoreState>),
  replace?: false,
) => void;
export type StoreGet = () => TaktStoreState;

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


export type SettingsTabId =
  | "appearance"
  | "workspace"
  | "project"
  | "io"
  | "autopilot"
  | "automation"
  | "external"
  | "updates";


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
  live_fader_values?: Record<string, number>;
  live_main_color?: string;
  live_accent_color?: string;
  color_mix_overrides?: ColorMixOverride[];
  cue_list?: CueListRuntime;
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
  external_control?: ExternalControlStatusDto;
  hazer_runtime?: Record<string, HazerLaneRuntimeDto>;
  live_position_overrides?: Record<string, LivePositionOverride>;
  live_beam_overrides?: Record<string, LiveBeamOverride>;
  calibration_preview?: CalibrationPreviewRuntime | null;
  aim_highlight?: AimHighlightRuntime | null;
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

export interface SimUndoEntry {
  show: ShowStateDto;
  coalesceKey: string | null;
}

export interface MissingAudioFileEntry {
  originalKey: string;
  baseName: string;
  timelineIds: string[];
  resolved: boolean;
  resolvedPath?: string;
}

export interface AudioFileBytesDto {
  resolved_path: string;
  file_name: string;
  bytes: number[];
}

export interface ResolvedAudioMatchDto {
  requested: string;
  resolved_path: string;
  file_name: string;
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
  liveFaderValues: Record<string, number>;
  liveMainColor: string;
  liveAccentColor: string;
  colorMixOverrides: ColorMixOverride[];
  cueList: CueListRuntime;
  openPopoutPanels: string[];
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
  calibrationPreview: CalibrationPreviewRuntime | null;
  aimHighlight: AimHighlightRuntime | null;
  hazerRuntime: Record<string, HazerLaneRuntimeDto>;
  waveformRenderMode: WaveformRenderMode;
  shortcutsModalOpen: boolean;
  gettingStartedOpen: boolean;
  gettingStartedDismissed: boolean;
  localApiStatus: LocalApiStatusDto;
  externalControlStatus: ExternalControlStatusDto;
  externalControlConfigs: ExternalControlConfigsDto;
  mcpClientConfigs: McpClientConfigsBundleDto | null;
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
  refreshExternalControl: () => Promise<void>;
  configureOsc: (config: OscConfig) => Promise<void>;
  configureDmxInput: (config: DmxInputConfig) => Promise<void>;
  configureStreamdeck: (config: StreamDeckConfig) => Promise<void>;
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
  setLivePositionOverride: (
    target: string,
    pan: number,
    tilt: number,
    extras?: {
      pan_fan?: number;
      tilt_fan?: number;
      fixture_overrides?: Record<string, PositionFixtureOverride>;
    },
  ) => Promise<void>;
  clearLivePositionOverride: (target?: string | null) => Promise<void>;
  setLiveBeamOverride: (target: string, beam: LiveBeamOverride) => Promise<void>;
  clearLiveBeamOverride: (target?: string | null) => Promise<void>;
  setCalibrationPreview: (
    preview: CalibrationPreviewRuntime | null,
  ) => Promise<void>;
  setAimHighlight: (highlight: AimHighlightRuntime | null) => Promise<void>;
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
  setLiveFader: (faderId: string, value: number, tSec?: number) => Promise<void>;
  upsertLiveFader: (
    fader: import("../lib/liveControlLogic").LiveFaderDef,
  ) => Promise<void>;
  deleteLiveFader: (faderId: string) => Promise<void>;
  reorderLiveFaders: (orderedIds: string[]) => Promise<void>;
  setLiveColorVar: (slot: "main" | "accent", hex: string) => Promise<void>;
  setColorMixOverride: (
    targetGroup: string,
    hex: string,
    fadeSec?: number | null,
  ) => Promise<void>;
  releaseColorMixOverride: (
    targetGroup: string,
    fadeSec?: number | null,
  ) => Promise<void>;
  clearColorMixOverrides: (fadeSec?: number | null) => Promise<void>;
  upsertColorList: (list: LiveColorListDef) => Promise<void>;
  deleteColorList: (listId: string) => Promise<void>;
  setActiveColorList: (listId: string | null) => Promise<void>;
  cueListLoad: (sceneId: string | null) => Promise<void>;
  cueListGo: (fadeSec?: number | null) => Promise<void>;
  cueListBack: (fadeSec?: number | null) => Promise<void>;
  cueListJump: (stepIndex: number, fadeSec?: number | null) => Promise<void>;
  cueListStop: (fadeSec?: number | null) => Promise<void>;
  upsertLiveTab: (tab: LiveTabDef) => Promise<void>;
  deleteLiveTab: (tabId: string) => Promise<void>;
  reorderLiveTabs: (orderedIds: string[]) => Promise<void>;
  openPopoutWindow: (
    panel: string,
    title?: string,
    width?: number,
    height?: number,
  ) => Promise<void>;
  closePopoutWindow: (panel: string) => Promise<void>;
  setOpenPopoutPanels: (labels: string[]) => void;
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
  openGettingStarted: () => void;
  closeGettingStarted: (dontShowAgain?: boolean) => void;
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
