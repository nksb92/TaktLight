import { invoke } from "@tauri-apps/api/core";
import {
  Activity,
  AudioLines,
  AudioWaveform,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Crosshair,
  HelpCircle,
  Keyboard,
  Layers,
  Lightbulb,
  Link2,
  ListOrdered,
  Mic,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Radio,
  RefreshCw,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  Wind,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  type ExternalSyncSource,
  formatEnergyTierLabel,
  formatExternalSyncLabel,
  formatMidiBindingSummary,
  formatMidiTargetLabel,
  LIVE_FADE_OVERRIDE_PRESETS,
  LIVE_QUICK_COLORS,
  MAX_MIDI_BANKS,
  MIDI_CONTROLLER_PRESETS,
  type MidiControllerPresetId,
  type MidiTarget,
  SPEED_MULTIPLIER_PRESETS,
  TEMPO_LOCK_CONFIDENCE,
} from "../lib/liveControlLogic";
import { useLiveBeatPhase } from "../lib/useLiveBeatPhase";
import {
  type EngineSnapshotDto,
  isTauriEnvironment,
  useTaktStore,
} from "../store/useTaktStore";
import { AutoPilotPlayerDock } from "./AutoPilotPlayerDock";
import { ConfirmModal } from "./ConfirmModal";
import { EnergyAutoPilotPanel } from "./EnergyAutoPilotPanel";
import { HazerSafetyPanel } from "./HazerSafetyPanel";
import { HelpLink } from "./HelpLink";
import { HelpTooltip } from "./HelpTooltip";
import { LiveSpectrumDisplay } from "./LiveSpectrumDisplay";
import { LiveStagePreview2D } from "./LiveStagePreview2D";
import { MovingHeadControlPanel } from "./MovingHeadControlPanel";
import { NumericSlider } from "./NumericSlider";
import { SplitHandle } from "./SplitHandle";

type LivePadSize = "s" | "m" | "l" | "xl";

interface LiveLayoutPrefs {
  rightSidebarCollapsed: boolean;
  stagePreviewCollapsed: boolean;
  rightSidebarPx: number;
  stagePreviewPx: number;
  padSize: LivePadSize;
}

const LIVE_LAYOUT_KEY = "taktlight.liveLayout.v1";
const DEFAULT_LIVE_LAYOUT: LiveLayoutPrefs = {
  rightSidebarCollapsed: false,
  stagePreviewCollapsed: false,
  rightSidebarPx: 460,
  stagePreviewPx: 230,
  padSize: "m",
};

function loadLiveLayoutPrefs(): LiveLayoutPrefs {
  try {
    if (typeof window !== "undefined") {
      const raw = window.localStorage.getItem(LIVE_LAYOUT_KEY);
      if (raw) {
        const p = JSON.parse(raw) as Partial<LiveLayoutPrefs>;
        return {
          rightSidebarCollapsed: Boolean(p.rightSidebarCollapsed),
          stagePreviewCollapsed: Boolean(p.stagePreviewCollapsed),
          rightSidebarPx:
            typeof p.rightSidebarPx === "number"
              ? Math.max(320, Math.min(720, p.rightSidebarPx))
              : DEFAULT_LIVE_LAYOUT.rightSidebarPx,
          stagePreviewPx:
            typeof p.stagePreviewPx === "number"
              ? Math.max(120, Math.min(460, p.stagePreviewPx))
              : DEFAULT_LIVE_LAYOUT.stagePreviewPx,
          padSize:
            p.padSize === "s" ||
            p.padSize === "m" ||
            p.padSize === "l" ||
            p.padSize === "xl"
              ? p.padSize
              : "m",
        };
      }
    }
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULT_LIVE_LAYOUT };
}

function saveLiveLayoutPrefs(prefs: LiveLayoutPrefs) {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(LIVE_LAYOUT_KEY, JSON.stringify(prefs));
    }
  } catch {
    // ignore storage errors
  }
}

const PAD_SIZE_GRID: Record<LivePadSize, { grid: string; pad: string; title: string }> = {
  s: {
    grid: "grid-cols-3 sm:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-1.5",
    pad: "min-h-[44px] px-2 py-1.5",
    title: "text-[11px]",
  },
  m: {
    grid: "grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-2",
    pad: "min-h-[56px] px-3 py-2",
    title: "text-xs",
  },
  l: {
    grid: "grid-cols-2 sm:grid-cols-3 xl:grid-cols-3 2xl:grid-cols-4 gap-2.5",
    pad: "min-h-[76px] px-3.5 py-3",
    title: "text-sm",
  },
  xl: {
    grid: "grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3",
    pad: "min-h-[104px] px-4 py-3.5",
    title: "text-base",
  },
};

export function LiveControlView() {
  const showState = useTaktStore((s) => s.showState);
  const liveBpm = useTaktStore((s) => s.liveBpm);
  const tapSyncMode = useTaktStore((s) => s.tapSyncMode);
  const speedMultiplier = useTaktStore((s) => s.speedMultiplier);
  const speedFrozen = useTaktStore((s) => s.speedFrozen);
  const flashStrobeActive = useTaktStore((s) => s.flashStrobeActive);
  const liveFadeOverrideSec = useTaktStore((s) => s.liveFadeOverrideSec);
  const quickColorOverrideHex = useTaktStore((s) => s.quickColorOverrideHex);
  const keyBindings = useTaktStore((s) => s.keyBindings);
  const flashSceneIds = useTaktStore((s) => s.flashSceneIds);
  const activeScenes = useTaktStore((s) => s.activeScenes);
  const groupDimmerOverrides = useTaktStore((s) => s.groupDimmerOverrides);
  const midiStatus = useTaktStore((s) => s.midiStatus);
  const midiLearnTarget = useTaktStore((s) => s.midiLearnTarget);
  const liveAudioConfig = useTaktStore((s) => s.liveAudioConfig);
  const liveAudioMetrics = useTaktStore((s) => s.liveAudioMetrics);
  const liveAudioLastError = useTaktStore((s) => s.liveAudioLastError);
  const audioInputDevices = useTaktStore((s) => s.audioInputDevices);
  const externalSync = useTaktStore((s) => s.externalSync);
  const autopilotStatus = useTaktStore((s) => s.autopilotStatus);
  const hazerRuntime = useTaktStore((s) => s.hazerRuntime);
  const ioTab = useTaktStore((s) => s.liveIoSubTab);
  const setIoTab = useTaktStore((s) => s.setLiveIoSubTab);

  const setLiveBpm = useTaktStore((s) => s.setLiveBpm);
  const tapTempo = useTaktStore((s) => s.tapTempo);
  const setTapSyncMode = useTaktStore((s) => s.setTapSyncMode);
  const setSpeedMultiplier = useTaktStore((s) => s.setSpeedMultiplier);
  const setSpeedFrozen = useTaktStore((s) => s.setSpeedFrozen);
  const setFlashStrobe = useTaktStore((s) => s.setFlashStrobe);
  const setLiveFadeOverride = useTaktStore((s) => s.setLiveFadeOverride);
  const setQuickColorOverride = useTaktStore((s) => s.setQuickColorOverride);
  const triggerScene = useTaktStore((s) => s.triggerScene);
  const releaseScene = useTaktStore((s) => s.releaseScene);
  const releaseAllScenes = useTaktStore((s) => s.releaseAllScenes);
  const setGroupDimmerOverride = useTaktStore((s) => s.setGroupDimmerOverride);
  const refreshMidiPorts = useTaktStore((s) => s.refreshMidiPorts);
  const connectMidiInput = useTaktStore((s) => s.connectMidiInput);
  const connectMidiOutput = useTaktStore((s) => s.connectMidiOutput);
  const setMidiLearnTarget = useTaktStore((s) => s.setMidiLearnTarget);
  const upsertMidiBinding = useTaktStore((s) => s.upsertMidiBinding);
  const deleteMidiBinding = useTaktStore((s) => s.deleteMidiBinding);
  const applyMidiPreset = useTaktStore((s) => s.applyMidiPreset);
  const setMidiBank = useTaktStore((s) => s.setMidiBank);
  const setMidiSoftTakeover = useTaktStore((s) => s.setMidiSoftTakeover);
  const refreshAudioInputDevices = useTaktStore(
    (s) => s.refreshAudioInputDevices,
  );
  const configureLiveAudio = useTaktStore((s) => s.configureLiveAudio);
  const setExternalSyncSource = useTaktStore((s) => s.setExternalSyncSource);
  const applyEngineSnapshot = useTaktStore((s) => s.applyEngineSnapshot);

  const { barBeat, beatPhase, effectiveBpm } = useLiveBeatPhase();

  const [selectedLearnType, setSelectedLearnType] =
    useState<MidiTarget["type"]>("grand_master");
  const [selectedLearnRef, setSelectedLearnRef] = useState<string>("");
  const [selectedPresetId, setSelectedPresetId] =
    useState<MidiControllerPresetId>("akai_apc_mini_mk2");
  const [padBankFilter, setPadBankFilter] = useState<string>("__all__");
  const [advancedAudioOpen, setAdvancedAudioOpen] = useState(false);
  const [pendingMidiPresetOverwrite, setPendingMidiPresetOverwrite] =
    useState<MidiControllerPresetId | null>(null);
  const [liveLayout, setLiveLayout] = useState<LiveLayoutPrefs>(
    loadLiveLayoutPrefs,
  );

  const updateLiveLayout = (
    updater: (prev: LiveLayoutPrefs) => LiveLayoutPrefs,
  ) => {
    setLiveLayout((prev) => {
      const next = updater(prev);
      saveLiveLayoutPrefs(next);
      return next;
    });
  };

  const [bpmDraft, setBpmDraft] = useState<string>(
    String(Math.round(liveBpm * 10) / 10),
  );
  const [bpmEditing, setBpmEditing] = useState(false);

  useEffect(() => {
    if (!bpmEditing) {
      setBpmDraft(String(Math.round(liveBpm * 10) / 10));
    }
  }, [liveBpm, bpmEditing]);

  const commitBpmDraft = () => {
    const parsed = Number.parseFloat(bpmDraft.trim());
    if (!Number.isNaN(parsed) && parsed > 0) {
      const clamped = Math.max(20, Math.min(300, parsed));
      void setLiveBpm(clamped);
      setBpmDraft(String(Math.round(clamped * 10) / 10));
    } else {
      setBpmDraft(String(Math.round(liveBpm * 10) / 10));
    }
    setBpmEditing(false);
  };

  const flashHeldRef = useRef(false);

  useEffect(() => {
    return () => {
      if (flashHeldRef.current) {
        flashHeldRef.current = false;
        void setFlashStrobe(false);
      }
    };
  }, [setFlashStrobe]);

  useEffect(() => {
    void refreshMidiPorts();
    void refreshAudioInputDevices();
  }, [refreshMidiPorts, refreshAudioInputDevices]);

  // Live operator keyboard shortcuts: T = Tap/Sync Tempo, 1-8 = MIDI bank (on MIDI tab)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName ?? "";
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target?.isContentEditable
      ) {
        return;
      }
      if (e.key === "t" || e.key === "T") {
        e.preventDefault();
        void tapTempo();
      } else if (ioTab === "midi" && e.key >= "1" && e.key <= "8") {
        e.preventDefault();
        void setMidiBank(Number(e.key) - 1);
      } else {
        const st = useTaktStore.getState();
        if (st.mappingOverlayMode !== "off") return;
        const pressed = e.key.length === 1 ? e.key.toUpperCase() : e.key;
        const match = Object.entries(st.keyBindings).find(
          ([, k]) => k.toUpperCase() === pressed,
        );
        if (match) {
          e.preventDefault();
          const running = st.activeScenes.some(
            (s) => s.scene_id === match[0] && s.release_t_sec === null,
          );
          if (running) void st.releaseScene(match[0]);
          else void st.triggerScene(match[0]);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [ioTab, setMidiBank, tapTempo]);

  const anyHazerActive = useMemo(
    () => Object.values(hazerRuntime).some((h) => h.armed || h.burst_active),
    [hazerRuntime],
  );

  // Poll live audio meters, Energy Auto-Pilot status, MIDI learn/input, hazers & external sync status while active in Tauri
  useEffect(() => {
    if (!isTauriEnvironment()) return;
    if (
      !liveAudioConfig.enabled &&
      !autopilotStatus.enabled &&
      externalSync.source === "internal" &&
      midiStatus.connected_input === null &&
      midiLearnTarget === null &&
      !anyHazerActive
    )
      return;
    const timer = window.setInterval(() => {
      void invoke<EngineSnapshotDto>("get_engine_snapshot")
        .then((snap) => applyEngineSnapshot(snap))
        .catch(() => undefined);
    }, 66);
    return () => window.clearInterval(timer);
  }, [
    liveAudioConfig.enabled,
    autopilotStatus.enabled,
    externalSync.source,
    midiStatus.connected_input,
    midiLearnTarget,
    anyHazerActive,
    applyEngineSnapshot,
  ]);

  const sceneNames = useMemo(() => {
    const map: Record<string, string> = {};
    for (const sc of showState.scenes) map[sc.id] = sc.name;
    return map;
  }, [showState.scenes]);

  const groupNames = useMemo(() => {
    const map: Record<string, string> = {};
    for (const g of showState.groups) map[g.id] = g.name;
    return map;
  }, [showState.groups]);

  const hazerNames = useMemo(() => {
    const map: Record<string, string> = {};
    for (const h of showState.hazer_lanes ?? []) map[h.id] = h.name;
    return map;
  }, [showState.hazer_lanes]);

  const anyHazerArmed = useMemo(
    () =>
      (showState.hazer_lanes ?? []).some((h) => hazerRuntime[h.id]?.armed),
    [showState.hazer_lanes, hazerRuntime],
  );

  const activeSceneIdSet = useMemo(() => {
    const set = new Set<string>();
    for (const inst of activeScenes) {
      if (inst.release_t_sec === null) set.add(inst.scene_id);
    }
    return set;
  }, [activeScenes]);

  const scenesByBank = useMemo(() => {
    const order: string[] = [];
    const grouped = new Map<string, typeof showState.scenes>();
    for (const scene of showState.scenes) {
      const bank = scene.bank?.trim() || "Overlay";
      if (!grouped.has(bank)) {
        grouped.set(bank, []);
        order.push(bank);
      }
      grouped.get(bank)?.push(scene);
    }
    return order.map((bank) => ({
      bank,
      color: showState.bank_colors?.[bank] ?? "#3366CC",
      scenes: grouped.get(bank) ?? [],
    }));
  }, [showState.scenes, showState.bank_colors]);

  const midiMappings = showState.midi_mappings ?? [];
  const midiSummaryBySceneId = useMemo(() => {
    const map: Record<string, string> = {};
    for (const m of midiMappings) {
      if (m.target.type === "scene_trigger") {
        map[m.target.scene_id] = formatMidiBindingSummary(m);
      }
    }
    return map;
  }, [midiMappings]);
  const padSizeSpec = PAD_SIZE_GRID[liveLayout.padSize];
  const activeMidiBank = midiStatus.active_bank ?? 0;
  const softTakeoverEnabled = midiStatus.soft_takeover_enabled ?? true;
  const pendingPickups = midiStatus.pending_pickups ?? [];
  const visibleMidiMappings = useMemo(
    () =>
      midiMappings.filter(
        (b) => b.bank === undefined || b.bank === null || b.bank === activeMidiBank,
      ),
    [midiMappings, activeMidiBank],
  );
  const filteredScenesByBank = useMemo(
    () =>
      padBankFilter === "__all__" ||
      !scenesByBank.some((b) => b.bank === padBankFilter)
        ? scenesByBank
        : scenesByBank.filter((b) => b.bank === padBankFilter),
    [scenesByBank, padBankFilter],
  );
  const beatPulse = beatPhase < 0.3;

  const buildSelectedLearnTarget = (): MidiTarget | null => {
    switch (selectedLearnType) {
      case "grand_master":
        return { type: "grand_master" };
      case "blackout":
        return { type: "blackout" };
      case "tap_tempo":
        return { type: "tap_tempo" };
      case "flash_strobe":
        return { type: "flash_strobe" };
      case "speed_freeze":
        return { type: "speed_freeze" };
      case "speed_multiplier":
        return { type: "speed_multiplier", multiplier: 2 };
      case "group_dimmer": {
        const gid = selectedLearnRef || showState.groups[0]?.id;
        return gid ? { type: "group_dimmer", group_id: gid } : null;
      }
      case "scene_trigger": {
        const sid = selectedLearnRef || showState.scenes[0]?.id;
        return sid ? { type: "scene_trigger", scene_id: sid } : null;
      }
      case "autopilot_toggle":
        return { type: "autopilot_toggle" };
      case "autopilot_lock_tier":
        return { type: "autopilot_lock_tier" };
      case "autopilot_next_scene":
        return { type: "autopilot_next_scene" };
      case "autopilot_next_color":
        return { type: "autopilot_next_color" };
      case "midi_bank_prev":
        return { type: "midi_bank_prev" };
      case "midi_bank_next":
        return { type: "midi_bank_next" };
      case "midi_bank_select":
        return { type: "midi_bank_select", bank: activeMidiBank };
      case "hazer_arm": {
        const hid = selectedLearnRef || (showState.hazer_lanes ?? [])[0]?.id;
        return hid ? { type: "hazer_arm", lane_id: hid } : null;
      }
      case "hazer_burst": {
        const hid = selectedLearnRef || (showState.hazer_lanes ?? [])[0]?.id;
        return hid ? { type: "hazer_burst", lane_id: hid } : null;
      }
      case "hazer_level": {
        const hid = selectedLearnRef || (showState.hazer_lanes ?? [])[0]?.id;
        return hid ? { type: "hazer_level", lane_id: hid } : null;
      }
    }
  };

  return (
    <div
      data-testid="live-control-view"
      className="flex-1 min-h-0 overflow-hidden bg-void p-2 flex flex-col gap-2 w-full"
    >
      {/* Full-Viewport Resizable & Collapsible 2-Column Console */}
      <div className="flex flex-col lg:flex-row gap-2 flex-1 min-h-0 w-full overflow-hidden">
        {/* Left Column: Live Scene Pads + Collapsible 2D Stage Preview */}
        <div className="flex-1 flex flex-col gap-1.5 min-w-0 min-h-0 overflow-hidden">
          {/* Slim Persistent BPM / Tap / Speed Header Strip when Right Sidebar is collapsed */}
          {liveLayout.rightSidebarCollapsed && (
            <div
              data-testid="live-collapsed-tempo-strip"
              className="shrink-0 bg-slate-dark border border-steel rounded-panel px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 font-mono text-xs"
            >
              <div className="flex items-center gap-2">
                <Radio className="w-3.5 h-3.5 text-ember shrink-0" />
                <span className="font-bold text-frost">
                  {liveBpm.toFixed(1)} BPM
                </span>
                <button
                  type="button"
                  data-testid="live-collapsed-tap-btn"
                  onClick={() => void tapTempo()}
                  className="px-2.5 py-1 rounded border border-ember bg-ember/20 text-frost font-semibold hover:bg-ember/30 text-[11px]"
                >
                  {tapSyncMode === "sync_tap" ? "SYNC TAP" : "TAP"}
                </button>
              </div>
              <div className="flex items-center gap-1">
                {SPEED_MULTIPLIER_PRESETS.map((mult) => {
                  const active =
                    !speedFrozen && Math.abs(speedMultiplier - mult) < 0.01;
                  return (
                    <button
                      key={mult}
                      type="button"
                      onClick={() => void setSpeedMultiplier(mult)}
                      className={`px-2 py-0.5 rounded border text-[10px] ${
                        active
                          ? "bg-ember border-frost text-frost font-semibold"
                          : "bg-ink border-steel text-mist hover:border-fog"
                      }`}
                    >
                      {mult}x
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => void setSpeedFrozen(!speedFrozen)}
                  className={`px-2 py-0.5 rounded border text-[10px] flex items-center gap-1 ${
                    speedFrozen
                      ? "bg-cobalt border-frost text-frost font-semibold"
                      : "bg-ink border-steel text-mist hover:border-fog"
                  }`}
                >
                  <Pause className="w-2.5 h-2.5" />
                  <span>FRZ</span>
                </button>
              </div>
            </div>
          )}

          <section
            aria-label="Live Scene Pads"
            className="flex-1 bg-slate-dark border border-steel rounded-panel p-2.5 flex flex-col gap-2 min-h-0 overflow-hidden"
          >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-steel/60 pb-2">
            <div className="flex items-center gap-2">
              <h2 className="font-mono text-xs font-semibold uppercase tracking-wider text-frost">
                Live Scene Pads
              </h2>
              <HelpLink topic="liveControl" />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {/* Pad Size Selector (S / M / L / Touch XL) */}
              <div
                data-testid="live-pad-size-selector"
                className="inline-flex items-center rounded border border-steel bg-ink p-0.5 font-mono text-[10px]"
              >
                {(["s", "m", "l", "xl"] as const).map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    data-testid={`live-pad-size-${sz}`}
                    aria-pressed={liveLayout.padSize === sz}
                    onClick={() =>
                      updateLiveLayout((prev) => ({ ...prev, padSize: sz }))
                    }
                    className={`px-1.5 py-0.5 rounded uppercase transition-colors ${
                      liveLayout.padSize === sz
                        ? "bg-slate text-frost font-semibold border border-steel"
                        : "text-fog hover:text-mist"
                    }`}
                  >
                    {sz === "xl" ? "XL" : sz.toUpperCase()}
                  </button>
                ))}
              </div>

              <span className="font-mono text-[11px] text-fog">
                {activeSceneIdSet.size} / {showState.scenes.length} active
              </span>
              <button
                type="button"
                data-testid="live-stop-all-btn"
                disabled={activeSceneIdSet.size === 0}
                onClick={() => void releaseAllScenes()}
                title="Release all active live scenes"
                className="px-2 py-0.5 rounded border border-steel bg-ink font-mono text-[10px] font-semibold uppercase text-mist hover:border-ember hover:text-frost disabled:opacity-40 flex items-center gap-1 transition-colors"
              >
                <Square className="w-2.5 h-2.5 fill-current" />
                <span>Stop All</span>
              </button>

              <button
                type="button"
                data-testid="live-toggle-right-sidebar-btn"
                aria-pressed={liveLayout.rightSidebarCollapsed}
                onClick={() =>
                  updateLiveLayout((prev) => ({
                    ...prev,
                    rightSidebarCollapsed: !prev.rightSidebarCollapsed,
                  }))
                }
                title={
                  liveLayout.rightSidebarCollapsed
                    ? "Show Live Controls & I/O Sidebar"
                    : "Collapse Right Sidebar for Full-Screen Scene Pads"
                }
                className="px-1.5 py-0.5 rounded border border-steel bg-ink text-mist hover:border-fog hover:text-frost font-mono text-[10px] flex items-center gap-1 transition-colors"
              >
                {liveLayout.rightSidebarCollapsed ? (
                  <>
                    <PanelRightOpen className="w-3 h-3" />
                    <span>Controls</span>
                  </>
                ) : (
                  <PanelRightClose className="w-3 h-3" />
                )}
              </button>
            </div>
          </div>

          {/* Busking Performance Strip: Global Fade-Time Override + 8-Swatch Quick-Color Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-pitch border border-steel/60 rounded px-2 py-1.5 shrink-0 font-mono text-[10px]">
            <div
              data-testid="live-fade-override-bar"
              className="flex items-center gap-1 flex-wrap"
            >
              <span className="text-fog uppercase mr-1">Fade</span>
              {LIVE_FADE_OVERRIDE_PRESETS.map((preset) => {
                const isSelected =
                  (preset.value === null && liveFadeOverrideSec === null) ||
                  (preset.value !== null &&
                    liveFadeOverrideSec !== null &&
                    Math.abs(liveFadeOverrideSec - preset.value) < 0.01);
                const keySlug =
                  preset.value === null
                    ? "scene"
                    : String(preset.value).replace(".", "_");
                return (
                  <button
                    key={preset.label}
                    type="button"
                    data-testid={`live-fade-override-${keySlug}`}
                    aria-pressed={isSelected}
                    onClick={() => void setLiveFadeOverride(preset.value)}
                    className={`px-1.5 py-0.5 rounded border transition-colors ${
                      isSelected
                        ? "bg-ember/25 border-ember text-frost font-semibold"
                        : "bg-ink border-steel text-mist hover:border-fog"
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            <div
              data-testid="live-quick-color-bar"
              className="flex items-center gap-1 flex-wrap"
            >
              <span className="text-fog uppercase mr-1">Color</span>
              {LIVE_QUICK_COLORS.map((swatch) => {
                const active =
                  quickColorOverrideHex?.toUpperCase() ===
                  swatch.hex.toUpperCase();
                return (
                  <button
                    key={swatch.hex}
                    type="button"
                    data-testid={`live-quick-color-${swatch.label.toLowerCase()}`}
                    aria-label={`Quick Color ${swatch.label}`}
                    aria-pressed={active}
                    title={`Live Color Override: ${swatch.label}`}
                    onClick={() =>
                      void setQuickColorOverride(active ? null : swatch.hex)
                    }
                    className={`w-5 h-5 rounded-sm border transition-transform ${
                      active
                        ? "border-frost scale-110 ring-1 ring-ember"
                        : "border-steel/80 hover:scale-105"
                    }`}
                    style={{ backgroundColor: swatch.hex }}
                  />
                );
              })}
              {quickColorOverrideHex && (
                <button
                  type="button"
                  data-testid="live-quick-color-clear"
                  onClick={() => void setQuickColorOverride(null)}
                  title="Clear Live Quick-Color Override"
                  className="px-1.5 py-0.5 rounded border border-steel bg-ink text-mist hover:border-ember flex items-center gap-0.5 text-[9px]"
                >
                  <X className="w-2.5 h-2.5" />
                  <span>Clear</span>
                </button>
              )}
            </div>
          </div>

          {/* Quick Bank Filter Pills when 2+ banks exist */}
          {scenesByBank.length > 1 && (
            <div
              data-testid="live-pad-bank-filters"
              className="flex flex-wrap items-center gap-1 shrink-0"
            >
              <button
                type="button"
                aria-pressed={padBankFilter === "__all__"}
                onClick={() => setPadBankFilter("__all__")}
                className={`px-2 py-0.5 rounded border font-mono text-[10px] transition-colors ${
                  padBankFilter === "__all__"
                    ? "bg-frost text-void border-frost font-semibold"
                    : "bg-ink text-fog border-steel hover:text-mist"
                }`}
              >
                All Banks
              </button>
              {scenesByBank.map(({ bank, color }) => {
                const active = padBankFilter === bank;
                return (
                  <button
                    key={bank}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setPadBankFilter(bank)}
                    className={`px-2 py-0.5 rounded border font-mono text-[10px] flex items-center gap-1 transition-colors ${
                      active
                        ? "bg-ember/25 border-ember text-frost font-semibold"
                        : "bg-ink text-mist border-steel hover:border-fog"
                    }`}
                  >
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: color }}
                    />
                    <span>{bank}</span>
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex-1 overflow-y-auto flex flex-col gap-3 pr-1">
            {filteredScenesByBank.length === 0 ? (
              <p className="font-mono text-xs text-fog py-4">
                No scenes in show. Create scenes in Studio to trigger them live
                here.
              </p>
            ) : (
              filteredScenesByBank.map(({ bank, color, scenes }) => (
                <div key={bank} className="flex flex-col gap-1.5">
                  <div className="flex items-center gap-2">
                    <span
                      className="w-2.5 h-2.5 rounded-sm shrink-0"
                      style={{ backgroundColor: color }}
                    />
                    <span className="font-mono text-[11px] font-semibold uppercase tracking-wide text-mist">
                      {bank}
                    </span>
                    <span className="font-mono text-[10px] text-fog">
                      ({scenes.length})
                    </span>
                  </div>

                  <div className={`grid ${padSizeSpec.grid}`}>
                    {scenes.map((scene) => {
                      const isActive = activeSceneIdSet.has(scene.id);
                      const hotkey = keyBindings[scene.id];
                      const midiSummary = midiSummaryBySceneId[scene.id];
                      const isFlash = Boolean(flashSceneIds[scene.id]);
                      const sceneBlocks = scene.block_refs
                        .map((id) =>
                          showState.fx_library.find((b) => b.id === id),
                        )
                        .filter((b): b is NonNullable<typeof b> => Boolean(b));
                      const isTimeline = Boolean(scene.timeline_ref);
                      const isSequence = sceneBlocks.some((b) =>
                        b.elements.some((el) => el.kind === "scene_sequence"),
                      );
                      const fxElementCount = sceneBlocks.reduce(
                        (acc, b) =>
                          acc +
                          b.elements.filter((el) => el.kind !== "static_trait")
                            .length,
                        0,
                      );
                      const SceneTypeIcon = isTimeline
                        ? AudioWaveform
                        : isSequence
                          ? ListOrdered
                          : fxElementCount >= 2 || sceneBlocks.length >= 2
                            ? Layers
                            : fxElementCount === 1
                              ? Sparkles
                              : Lightbulb;
                      const sceneTypeTitle = isTimeline
                        ? "Timeline Super-Scene"
                        : isSequence
                          ? "Scene Sequence"
                          : fxElementCount >= 2 || sceneBlocks.length >= 2
                            ? `Multi-FX Stack (${Math.max(fxElementCount, sceneBlocks.length)})`
                            : fxElementCount === 1
                              ? "Single FX Scene"
                              : "Static Scene";
                      return (
                        <button
                          key={scene.id}
                          type="button"
                          data-testid={`live-scene-pad-${scene.id}`}
                          aria-pressed={isActive}
                          style={{
                            borderLeftWidth: "3px",
                            borderLeftColor: isActive ? "#FF5500" : color,
                          }}
                          onPointerDown={
                            isFlash
                              ? () => void triggerScene(scene.id)
                              : undefined
                          }
                          onPointerUp={
                            isFlash
                              ? () => void releaseScene(scene.id)
                              : undefined
                          }
                          onClick={
                            isFlash
                              ? undefined
                              : () => {
                                  if (isActive) void releaseScene(scene.id);
                                  else void triggerScene(scene.id);
                                }
                          }
                          className={`${padSizeSpec.pad} rounded-md border text-left font-sans transition-all flex flex-col justify-between gap-1 ${
                            isActive
                              ? "bg-ember/25 border-ember text-frost shadow-[0_0_14px_rgba(255,85,0,0.35)]"
                              : "bg-ink border-steel text-mist hover:border-fog hover:bg-slate"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-1.5">
                            <span className="flex items-start gap-1.5 min-w-0">
                              <span
                                data-testid={`live-pad-type-icon-${scene.id}`}
                                title={sceneTypeTitle}
                                className="mt-0.5 shrink-0 text-fog"
                              >
                                <SceneTypeIcon className="w-3 h-3" />
                              </span>
                              <span
                                className={`${padSizeSpec.title} font-semibold leading-snug line-clamp-2`}
                              >
                                {scene.name}
                              </span>
                            </span>
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 mt-1 ${
                                isActive
                                  ? "bg-ember shadow-[0_0_6px_#FF5500]"
                                  : "bg-steel/60"
                              }`}
                            />
                          </div>
                          <div className="flex items-center justify-between gap-1 font-mono text-[9px] text-fog">
                            <span className={isActive ? "text-frost font-semibold" : ""}>
                              {isActive ? "ACTIVE" : bank}
                            </span>
                            <div className="flex items-center gap-1 shrink-0">
                              {isFlash && (
                                <span
                                  data-testid={`live-pad-flash-badge-${scene.id}`}
                                  title="Momentary Flash Scene"
                                  className="px-1 py-[1px] rounded bg-slate-dark border border-steel text-ember inline-flex items-center"
                                >
                                  <Zap className="w-2.5 h-2.5" />
                                </span>
                              )}
                              {hotkey && (
                                <span
                                  data-testid={`live-pad-hotkey-badge-${scene.id}`}
                                  title={`Keyboard shortcut: ${hotkey}`}
                                  className="px-1 py-[1px] rounded bg-slate-dark border border-steel text-mist inline-flex items-center gap-0.5"
                                >
                                  <Keyboard className="w-2.5 h-2.5 text-fog" />
                                  <span>{hotkey}</span>
                                </span>
                              )}
                              {midiSummary && (
                                <span
                                  data-testid={`live-pad-midi-badge-${scene.id}`}
                                  title={`MIDI mapping: ${midiSummary}`}
                                  className="px-1 py-[1px] rounded bg-slate-dark border border-steel text-cobalt"
                                >
                                  {midiSummary}
                                </span>
                              )}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
          </section>

          {/* Resizable & Collapsible 2D Live Stage Output Visualizer */}
          {!liveLayout.stagePreviewCollapsed && (
            <SplitHandle
              orientation="horizontal"
              ariaLabel="Resize Live 2D Stage Preview"
              testId="live-stage-preview-splitter"
              onDragDelta={(deltaPx) =>
                updateLiveLayout((prev) => ({
                  ...prev,
                  stagePreviewPx: Math.max(
                    120,
                    Math.min(460, prev.stagePreviewPx - deltaPx),
                  ),
                }))
              }
              onDoubleClick={() =>
                updateLiveLayout((prev) => ({
                  ...prev,
                  stagePreviewPx: DEFAULT_LIVE_LAYOUT.stagePreviewPx,
                }))
              }
            />
          )}
          <section
            aria-label="Live 2D Stage Preview"
            style={
              liveLayout.stagePreviewCollapsed
                ? undefined
                : { height: `${liveLayout.stagePreviewPx}px` }
            }
            className="shrink-0 bg-slate-dark border border-steel rounded-panel p-2 flex flex-col gap-1.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-mist">
                  Live 2D Stage Preview
                </span>
                <span className="font-mono text-[10px] text-fog">
                  {showState.patch.length} fixtures
                </span>
              </div>
              <button
                type="button"
                data-testid="live-toggle-stage-preview-btn"
                aria-pressed={liveLayout.stagePreviewCollapsed}
                onClick={() =>
                  updateLiveLayout((prev) => ({
                    ...prev,
                    stagePreviewCollapsed: !prev.stagePreviewCollapsed,
                  }))
                }
                title={
                  liveLayout.stagePreviewCollapsed
                    ? "Expand Live 2D Stage Preview"
                    : "Collapse Live 2D Stage Preview"
                }
                className="px-1.5 py-0.5 rounded border border-steel bg-ink text-mist hover:border-fog font-mono text-[10px] flex items-center gap-1"
              >
                {liveLayout.stagePreviewCollapsed ? (
                  <>
                    <ChevronUp className="w-3 h-3" />
                    <span>Show</span>
                  </>
                ) : (
                  <>
                    <ChevronDown className="w-3 h-3" />
                    <span>Hide</span>
                  </>
                )}
              </button>
            </div>
            {!liveLayout.stagePreviewCollapsed && (
              <div className="flex-1 min-h-0">
                <LiveStagePreview2D />
              </div>
            )}
          </section>
        </div>

        {/* Draggable Vertical Splitter + Collapsible Right Busking & Hardware I/O Column */}
        {!liveLayout.rightSidebarCollapsed && (
          <>
            <SplitHandle
              orientation="vertical"
              ariaLabel="Resize Live Controls Sidebar"
              testId="live-right-sidebar-splitter"
              className="hidden lg:flex"
              onDragDelta={(deltaPx) =>
                updateLiveLayout((prev) => ({
                  ...prev,
                  rightSidebarPx: Math.max(
                    320,
                    Math.min(720, prev.rightSidebarPx - deltaPx),
                  ),
                }))
              }
              onDoubleClick={() =>
                updateLiveLayout((prev) => ({
                  ...prev,
                  rightSidebarPx: DEFAULT_LIVE_LAYOUT.rightSidebarPx,
                }))
              }
            />
            <div
              data-testid="live-right-sidebar"
              style={{ width: `${liveLayout.rightSidebarPx}px` }}
              className="w-full lg:shrink-0 flex flex-col gap-2.5 min-h-0 overflow-y-auto pr-0.5"
            >
          {/* Beat Sync & Speed Master Card */}
          <section
            aria-label="Beat Sync and Speed Master"
            className="bg-slate-dark border border-steel rounded-panel p-3 flex flex-col gap-2.5 shrink-0"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Radio className="w-4 h-4 text-ember" />
                <h2 className="font-mono text-xs font-semibold uppercase tracking-wider text-frost">
                  Beat Sync &amp; Speed Master
                </h2>
              </div>

              <div className="flex items-center rounded border border-steel bg-ink p-0.5 font-mono text-[11px]">
                <button
                  type="button"
                  data-testid="live-mode-tempo-tap"
                  aria-pressed={tapSyncMode === "tempo_tap"}
                  onClick={() => void setTapSyncMode("tempo_tap")}
                  className={`px-2 py-0.5 rounded transition-colors ${
                    tapSyncMode === "tempo_tap"
                      ? "bg-cobalt text-frost font-semibold"
                      : "text-fog hover:text-mist"
                  }`}
                >
                  Tempo Tap
                </button>
                <button
                  type="button"
                  data-testid="live-mode-sync-tap"
                  aria-pressed={tapSyncMode === "sync_tap"}
                  onClick={() => void setTapSyncMode("sync_tap")}
                  className={`px-2 py-0.5 rounded transition-colors ${
                    tapSyncMode === "sync_tap"
                      ? "bg-ember text-frost font-semibold"
                      : "text-fog hover:text-mist"
                  }`}
                >
                  Sync Tap
                </button>
              </div>
            </div>

            <div className="flex items-end gap-2.5">
              <div className="flex flex-col gap-1 shrink-0">
                <label className="font-mono text-[10px] uppercase text-fog leading-none">
                  BPM {tapSyncMode === "sync_tap" ? "(Locked)" : ""}
                </label>
                <input
                  aria-label="Live Console BPM"
                  data-testid="live-bpm-input"
                  type="text"
                  inputMode="decimal"
                  value={bpmDraft}
                  onFocus={(e) => {
                    setBpmEditing(true);
                    e.currentTarget.select();
                  }}
                  onChange={(e) => {
                    setBpmDraft(e.target.value);
                  }}
                  onBlur={commitBpmDraft}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      commitBpmDraft();
                      e.currentTarget.blur();
                    } else if (e.key === "Escape") {
                      setBpmDraft(String(Math.round(liveBpm * 10) / 10));
                      setBpmEditing(false);
                      e.currentTarget.blur();
                    }
                  }}
                  className="w-24 h-11 bg-pitch border border-steel rounded-md px-2.5 font-mono text-lg font-bold text-frost text-center"
                />
              </div>

              <button
                type="button"
                data-testid="live-tap-pad"
                onClick={() => void tapTempo()}
                className={`flex-1 h-11 px-4 rounded-md border-2 font-mono text-sm font-bold tracking-wider uppercase transition-all active:scale-[0.98] flex items-center justify-center ${
                  tapSyncMode === "sync_tap"
                    ? "bg-ember/20 border-ember text-frost hover:bg-ember/35"
                    : "bg-cobalt/20 border-cobalt text-frost hover:bg-cobalt/35"
                }`}
              >
                {tapSyncMode === "sync_tap" ? "SYNC TAP (BEAT 1)" : "TAP TEMPO"}
              </button>
            </div>

            {/* 4-Beat Sequential Downbeat Phase Bar */}
            <div
              data-testid="live-beat-bar"
              className="flex items-center justify-between gap-2 bg-pitch border border-steel/70 rounded px-3 py-1.5"
            >
              <span className="font-mono text-[10px] uppercase text-fog">
                Beat Phase
              </span>
              <div className="flex items-center gap-2">
                {[0, 1, 2, 3].map((idx) => {
                  const isCurrent = barBeat === idx;
                  const isDownbeat = idx === 0;
                  return (
                    <span
                      key={idx}
                      data-testid={`live-beat-dot-${idx + 1}`}
                      data-active={isCurrent ? "true" : "false"}
                      className={`w-5 h-5 rounded-full border font-mono text-[10px] font-bold flex items-center justify-center transition-colors duration-75 ${
                        isCurrent
                          ? isDownbeat
                            ? beatPulse
                              ? "bg-ember border-frost text-void shadow-[0_0_8px_#FF5500]"
                              : "bg-ember/75 border-ember text-frost"
                            : beatPulse
                              ? "bg-cobalt border-frost text-frost shadow-[0_0_6px_#3366CC]"
                              : "bg-cobalt/70 border-cobalt text-frost"
                          : "bg-ink border-steel text-fog"
                      }`}
                    >
                      {idx + 1}
                    </span>
                  );
                })}
              </div>
              <span className="font-mono text-[11px] text-mist">
                {speedFrozen ? "FROZEN" : `${effectiveBpm.toFixed(1)} eff`}
              </span>
            </div>

            {/* Global Speed Master Multipliers */}
            <div className="flex flex-col gap-1.5">
              <span className="font-mono text-[10px] uppercase text-fog">
                Busking Speed Master
              </span>
              <div className="grid grid-cols-6 gap-1.5">
                {SPEED_MULTIPLIER_PRESETS.map((mult) => {
                  const active =
                    !speedFrozen && Math.abs(speedMultiplier - mult) < 0.01;
                  return (
                    <button
                      key={mult}
                      type="button"
                      data-testid={`live-speed-${mult}x`}
                      aria-pressed={active}
                      onClick={() => void setSpeedMultiplier(mult)}
                      className={`py-1.5 rounded border font-mono text-xs font-semibold transition-colors ${
                        active
                          ? "bg-ember border-frost text-frost"
                          : "bg-ink border-steel text-mist hover:border-ember"
                      }`}
                    >
                      {mult}x
                    </button>
                  );
                })}
                <button
                  type="button"
                  data-testid="live-speed-freeze"
                  aria-pressed={speedFrozen}
                  onClick={() => void setSpeedFrozen(!speedFrozen)}
                  className={`py-1.5 rounded border font-mono text-xs font-semibold flex items-center justify-center gap-1 transition-colors ${
                    speedFrozen
                      ? "bg-cobalt border-frost text-frost"
                      : "bg-ink border-steel text-mist hover:border-cobalt"
                  }`}
                >
                  <Pause className="w-3 h-3" />
                  <span>FRZ</span>
                </button>
              </div>
            </div>
          </section>

          {/* Group Dimmers & Live Flash Pad (no duplicate Blackout/Stop All) */}
          <section
            aria-label="Busking Overrides and Group Dimmers"
            className="bg-slate-dark border border-steel rounded-panel p-3 flex flex-col gap-2 shrink-0"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sliders className="w-4 h-4 text-cobalt" />
                <h2 className="font-mono text-xs font-semibold uppercase tracking-wider text-frost">
                  Group Dimmers &amp; Flash
                </h2>
              </div>

              <button
                type="button"
                data-testid="live-flash-strobe-btn"
                aria-pressed={flashStrobeActive}
                onPointerDown={(e) => {
                  if (e.pointerType === "mouse" && e.button !== 0) return;
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    // jsdom / environments without pointer capture
                  }
                  flashHeldRef.current = true;
                  void setFlashStrobe(true);
                }}
                onPointerUp={(e) => {
                  try {
                    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
                      e.currentTarget.releasePointerCapture(e.pointerId);
                    }
                  } catch {
                    // ignore
                  }
                  if (flashHeldRef.current || flashStrobeActive) {
                    flashHeldRef.current = false;
                    void setFlashStrobe(false);
                  }
                }}
                onPointerCancel={() => {
                  if (flashHeldRef.current || flashStrobeActive) {
                    flashHeldRef.current = false;
                    void setFlashStrobe(false);
                  }
                }}
                onKeyDown={(e) => {
                  if ((e.key === " " || e.key === "Enter") && !e.repeat) {
                    e.preventDefault();
                    flashHeldRef.current = true;
                    void setFlashStrobe(true);
                  }
                }}
                onKeyUp={(e) => {
                  if (e.key === " " || e.key === "Enter") {
                    e.preventDefault();
                    flashHeldRef.current = false;
                    void setFlashStrobe(false);
                  }
                }}
                onBlur={() => {
                  if (flashHeldRef.current || flashStrobeActive) {
                    flashHeldRef.current = false;
                    void setFlashStrobe(false);
                  }
                }}
                title="Hold for momentary full-white 12 Hz strobe override across all fixtures"
                className={`py-1 px-3 rounded border font-mono text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                  flashStrobeActive
                    ? "bg-frost text-void border-ember"
                    : "bg-ink border-steel text-mist hover:border-ember"
                }`}
              >
                <Zap className="w-3.5 h-3.5" />
                <span>FLASH / STROBE</span>
              </button>
            </div>

            <div className="flex flex-col gap-1.5 max-h-40 overflow-y-auto pr-1">
              {showState.groups.length === 0 ? (
                <p className="font-mono text-xs text-fog py-2">
                  No fixture groups defined yet. Create groups in Studio to
                  control live group dimmers.
                </p>
              ) : (
                showState.groups.map((grp) => {
                  const level = groupDimmerOverrides[grp.id] ?? 1.0;
                  return (
                    <div
                      key={grp.id}
                      className="flex items-center justify-between gap-2 bg-pitch border border-steel/70 rounded px-2.5 py-1.5"
                    >
                      <span className="font-mono text-xs text-mist truncate max-w-[120px]">
                        {grp.name}
                      </span>
                      <NumericSlider
                        ariaLabel={`Group Dimmer ${grp.name}`}
                        value={level}
                        defaultValue={1}
                        min={0}
                        max={1}
                        step={0.01}
                        displayMultiplier={100}
                        unit="%"
                        precision={0}
                        onChange={(v) => void setGroupDimmerOverride(grp.id, v)}
                        className="flex-1"
                      />
                    </div>
                  );
                })
              )}
            </div>
          </section>

          {/* Hardware I/O & Sync Dock directly under Group Dimmers & Flash */}
          <section className="bg-slate-dark border border-steel rounded-panel flex flex-col shrink-0">
            <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-steel px-3 py-2 shrink-0">
          <div className="flex flex-wrap items-center gap-1" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={ioTab === "midi"}
              data-testid="live-subtab-midi"
              onClick={() => setIoTab("midi")}
              className={`min-h-[30px] flex items-center gap-1.5 px-2.5 py-1.5 rounded font-mono text-xs whitespace-nowrap transition-colors ${
                ioTab === "midi"
                  ? "bg-plum/25 border border-plum text-frost font-semibold"
                  : "bg-ink border border-steel/60 text-mist hover:border-fog"
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>MIDI</span>
              {midiMappings.length > 0 && (
                <span className="text-[10px] opacity-80">
                  {midiMappings.length}
                </span>
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={ioTab === "audio"}
              data-testid="live-subtab-audio"
              onClick={() => setIoTab("audio")}
              className={`min-h-[30px] flex items-center gap-1.5 px-2.5 py-1.5 rounded font-mono text-xs whitespace-nowrap transition-colors ${
                ioTab === "audio"
                  ? "bg-pine/25 border border-pine text-frost font-semibold"
                  : "bg-ink border border-steel/60 text-mist hover:border-fog"
              }`}
            >
              <AudioLines className="w-3.5 h-3.5" />
              <span>Audio</span>
              {liveAudioConfig.enabled && (
                <span className="w-1.5 h-1.5 rounded-full bg-pine" />
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={ioTab === "autopilot"}
              data-testid="live-subtab-autopilot"
              onClick={() => setIoTab("autopilot")}
              className={`min-h-[30px] flex items-center gap-1.5 px-2.5 py-1.5 rounded font-mono text-xs whitespace-nowrap transition-colors ${
                ioTab === "autopilot"
                  ? "bg-ember/25 border border-ember text-frost font-semibold"
                  : "bg-ink border border-steel/60 text-mist hover:border-fog"
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Auto-Pilot</span>
              {autopilotStatus.enabled && (
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    autopilotStatus.paused_by_manual ? "bg-plum" : "bg-ember"
                  }`}
                />
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={ioTab === "sync"}
              data-testid="live-subtab-sync"
              onClick={() => setIoTab("sync")}
              className={`min-h-[30px] flex items-center gap-1.5 px-2.5 py-1.5 rounded font-mono text-xs whitespace-nowrap transition-colors ${
                ioTab === "sync"
                  ? "bg-cobalt/25 border border-cobalt text-frost font-semibold"
                  : "bg-ink border border-steel/60 text-mist hover:border-fog"
              }`}
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>Sync</span>
              {externalSync.source !== "internal" && (
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    externalSync.locked ? "bg-pine" : "bg-cobalt"
                  }`}
                />
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={ioTab === "hazer"}
              data-testid="live-subtab-hazer"
              onClick={() => setIoTab("hazer")}
              className={`min-h-[30px] flex items-center gap-1.5 px-2.5 py-1.5 rounded font-mono text-xs whitespace-nowrap transition-colors ${
                ioTab === "hazer"
                  ? "bg-ember/25 border border-ember text-frost font-semibold"
                  : "bg-ink border border-steel/60 text-mist hover:border-fog"
              }`}
            >
              <Wind className="w-3.5 h-3.5" />
              <span>Atmo</span>
              {anyHazerArmed && (
                <span className="w-1.5 h-1.5 rounded-full bg-ember animate-pulse" />
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={ioTab === "moving_heads"}
              data-testid="live-subtab-moving-heads"
              onClick={() => setIoTab("moving_heads")}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded font-mono text-xs whitespace-nowrap transition-colors ${
                ioTab === "moving_heads"
                  ? "bg-ember/25 border border-ember text-frost font-semibold"
                  : "text-fog hover:text-mist border border-transparent"
              }`}
            >
              <Crosshair className="w-3.5 h-3.5" />
              <span>Moving Heads</span>
            </button>
          </div>

          <div className="font-mono text-[11px] text-fog">
            {midiStatus.last_message && ioTab === "midi"
              ? `Last MIDI: ${midiStatus.last_message}`
              : externalSync.locked
                ? "Sync Locked"
                : ""}
          </div>
        </div>

        {/* Sub-Tab 1: MIDI Controllers (Presets, Banking & Fader Soft-Takeover) */}
        {ioTab === "midi" && (
          <div
            className="p-3 flex flex-col gap-2.5"
            data-testid="live-midi-panel"
          >
            {midiStatus.last_error && (
              <div
                data-testid="live-midi-error"
                className="rounded border border-signal/70 bg-signal/15 px-2.5 py-1.5 font-mono text-[11px] text-frost"
              >
                MIDI Error: {midiStatus.last_error}
              </div>
            )}
            {/* Hardware Controller Preset + Bank Switcher + Soft-Takeover Strip */}
            <div className="bg-pitch border border-steel/70 rounded p-2 flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  <select
                    aria-label="MIDI Controller Preset"
                    data-testid="midi-preset-select"
                    value={selectedPresetId}
                    onChange={(e) =>
                      setSelectedPresetId(e.target.value as MidiControllerPresetId)
                    }
                    className="flex-1 min-w-[140px] bg-ink border border-steel rounded px-2 py-1 font-mono text-[11px] text-frost"
                  >
                    {MIDI_CONTROLLER_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    data-testid="midi-preset-apply-btn"
                    onClick={() => {
                      if (midiMappings.length > 0) {
                        setPendingMidiPresetOverwrite(selectedPresetId);
                      } else {
                        void applyMidiPreset(selectedPresetId, true);
                      }
                    }}
                    className="px-2.5 py-1 rounded border border-plum bg-plum/25 hover:bg-plum/40 font-mono text-[11px] font-semibold text-frost whitespace-nowrap transition-colors"
                  >
                    Apply Preset
                  </button>
                  <HelpLink topic="midiPresets" />
                </div>

                <button
                  type="button"
                  data-testid="midi-soft-takeover-toggle"
                  aria-pressed={softTakeoverEnabled}
                  onClick={() => void setMidiSoftTakeover(!softTakeoverEnabled)}
                  title="Fader Pickup / Soft-Takeover prevents DMX level jumps after switching MIDI banks"
                  className={`px-2 py-1 rounded border font-mono text-[10px] font-semibold transition-colors ${
                    softTakeoverEnabled
                      ? "bg-pine/25 border-pine text-frost"
                      : "bg-ink border-steel text-fog hover:text-mist"
                  }`}
                >
                  Pickup: {softTakeoverEnabled ? "ON" : "OFF"}
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex items-center gap-1">
                  <span className="font-mono text-[10px] uppercase text-fog mr-0.5">
                    Bank
                  </span>
                  {Array.from({ length: MAX_MIDI_BANKS }, (_, idx) => {
                    const active = activeMidiBank === idx;
                    return (
                      <button
                        key={idx}
                        type="button"
                        data-testid={`midi-bank-btn-${idx + 1}`}
                        aria-pressed={active}
                        onClick={() => void setMidiBank(idx)}
                        className={`w-6 h-5 rounded border font-mono text-[10px] font-semibold transition-colors ${
                          active
                            ? "bg-plum border-frost text-frost"
                            : "bg-ink border-steel text-fog hover:text-mist hover:border-plum/60"
                        }`}
                      >
                        {idx + 1}
                      </button>
                    );
                  })}
                </div>

                {pendingPickups.length > 0 && (
                  <span
                    data-testid="midi-pickup-hint-badge"
                    className="px-2 py-0.5 rounded border border-ember/70 bg-ember/15 font-mono text-[10px] text-frost"
                  >
                    Pickup {pendingPickups[0].direction > 0 ? "↑" : "↓"}{" "}
                    {Math.round(pendingPickups[0].target_value * 100)}%
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="flex flex-col gap-1 min-w-0">
                <label className="font-mono text-[10px] uppercase text-fog">
                  MIDI Input Port
                </label>
                <div className="flex items-center gap-1.5 min-w-0">
                  <select
                    aria-label="MIDI Input Port"
                    data-testid="midi-input-select"
                    value={midiStatus.connected_input ?? ""}
                    onChange={(e) =>
                      void connectMidiInput(e.target.value || null)
                    }
                    className="flex-1 min-w-0 bg-pitch border border-steel rounded px-2 py-1.5 font-mono text-xs text-mist"
                  >
                    <option value="">Disconnected</option>
                    {midiStatus.input_ports.map((p) => (
                      <option key={`${p.index}-${p.name}`} value={p.name}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    aria-label="Refresh MIDI Ports"
                    onClick={() => void refreshMidiPorts()}
                    className="p-1.5 shrink-0 rounded border border-steel bg-ink text-mist hover:border-cobalt"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex flex-col gap-1 min-w-0">
                <label className="font-mono text-[10px] uppercase text-fog">
                  MIDI Output Port (LED Feedback)
                </label>
                <select
                  aria-label="MIDI Output Port"
                  data-testid="midi-output-select"
                  value={midiStatus.connected_output ?? ""}
                  onChange={(e) =>
                    void connectMidiOutput(e.target.value || null)
                  }
                  className="w-full min-w-0 bg-pitch border border-steel rounded px-2 py-1.5 font-mono text-xs text-mist"
                >
                  <option value="">Disconnected</option>
                  {midiStatus.output_ports.map((p) => (
                    <option key={`${p.index}-${p.name}`} value={p.name}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* MIDI Learn Quick Bar */}
              <div className="flex flex-col gap-1 sm:col-span-2 min-w-0">
                <label className="font-mono text-[10px] uppercase text-fog">
                  MIDI Learn Target
                </label>
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <select
                    aria-label="MIDI Learn Target"
                    data-testid="midi-learn-target-select"
                    value={selectedLearnType}
                    onChange={(e) => {
                      setSelectedLearnType(e.target.value as MidiTarget["type"]);
                      setSelectedLearnRef("");
                    }}
                    className="flex-1 bg-pitch border border-steel rounded px-2 py-1.5 font-mono text-xs text-mist"
                  >
                    <option value="grand_master">Grand Master</option>
                    <option value="blackout">Blackout</option>
                    <option value="tap_tempo">Tap / Sync</option>
                    <option value="flash_strobe">Flash / Strobe</option>
                    <option value="speed_multiplier">Speed 2x</option>
                    <option value="speed_freeze">Speed Freeze</option>
                    <option value="group_dimmer">Group Dimmer</option>
                    <option value="scene_trigger">Scene Trigger</option>
                    <option value="autopilot_toggle">Auto-Pilot Toggle</option>
                    <option value="autopilot_lock_tier">Auto-Pilot Lock Tier</option>
                    <option value="autopilot_next_scene">Auto-Pilot Next Scene</option>
                    <option value="autopilot_next_color">Auto-Pilot Next Color</option>
                    <option value="midi_bank_prev">MIDI Bank Prev</option>
                    <option value="midi_bank_next">MIDI Bank Next</option>
                    <option value="hazer_arm">Hazer Arm</option>
                    <option value="hazer_burst">Hazer Burst</option>
                    <option value="hazer_level">Hazer Level</option>
                  </select>

                  {selectedLearnType === "group_dimmer" &&
                    showState.groups.length > 0 && (
                      <select
                        aria-label="MIDI Learn Group"
                        value={selectedLearnRef || showState.groups[0].id}
                        onChange={(e) => setSelectedLearnRef(e.target.value)}
                        className="bg-pitch border border-steel rounded px-2 py-1.5 font-mono text-xs text-mist"
                      >
                        {showState.groups.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.name}
                          </option>
                        ))}
                      </select>
                    )}

                  {selectedLearnType === "scene_trigger" &&
                    showState.scenes.length > 0 && (
                      <select
                        aria-label="MIDI Learn Scene"
                        value={selectedLearnRef || showState.scenes[0].id}
                        onChange={(e) => setSelectedLearnRef(e.target.value)}
                        className="bg-pitch border border-steel rounded px-2 py-1.5 font-mono text-xs text-mist"
                      >
                        {showState.scenes.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    )}

                  {(selectedLearnType === "hazer_arm" ||
                    selectedLearnType === "hazer_burst" ||
                    selectedLearnType === "hazer_level") &&
                    (showState.hazer_lanes ?? []).length > 0 && (
                      <select
                        aria-label="MIDI Learn Hazer Lane"
                        data-testid="midi-learn-hazer-select"
                        value={
                          selectedLearnRef || (showState.hazer_lanes ?? [])[0].id
                        }
                        onChange={(e) => setSelectedLearnRef(e.target.value)}
                        className="bg-pitch border border-steel rounded px-2 py-1.5 font-mono text-xs text-mist"
                      >
                        {(showState.hazer_lanes ?? []).map((h) => (
                          <option key={h.id} value={h.id}>
                            {h.name}
                          </option>
                        ))}
                      </select>
                    )}

                  <button
                    type="button"
                    data-testid="midi-learn-toggle-btn"
                    aria-pressed={midiLearnTarget !== null}
                    onClick={() => {
                      if (midiLearnTarget !== null) {
                        void setMidiLearnTarget(null);
                      } else {
                        const target = buildSelectedLearnTarget();
                        if (target) void setMidiLearnTarget(target);
                      }
                    }}
                    className={`px-3 py-1.5 rounded border font-mono text-xs font-semibold transition-colors ${
                      midiLearnTarget !== null
                        ? "bg-plum border-frost text-frost animate-pulse"
                        : "bg-ink border-plum/70 text-frost hover:bg-plum/25"
                    }`}
                  >
                    {midiLearnTarget !== null ? "Listening..." : "MIDI Learn"}
                  </button>
                </div>
              </div>
            </div>

            {midiLearnTarget !== null && (
              <div
                data-testid="midi-learn-banner"
                className="flex items-center justify-between gap-2 bg-plum/20 border border-plum rounded px-3 py-2 font-mono text-xs text-frost"
              >
                <span>
                  Listening for{" "}
                  <strong>
                    {formatMidiTargetLabel(
                      midiLearnTarget,
                      sceneNames,
                      groupNames,
                      hazerNames,
                    )}
                  </strong>
                  {" — move a fader or press a pad."}
                </span>
                <button
                  type="button"
                  onClick={() => void setMidiLearnTarget(null)}
                  className="px-2 py-0.5 rounded border border-frost/40 bg-pitch text-[11px] hover:border-frost shrink-0"
                >
                  Cancel
                </button>
              </div>
            )}

            {/* Bindings Table */}
            <div className="border border-steel rounded overflow-hidden max-h-40 overflow-y-auto">
              <table className="w-full text-left font-mono text-xs">
                <thead className="bg-ink text-fog text-[10px] uppercase border-b border-steel">
                  <tr>
                    <th className="px-3 py-1.5">Message</th>
                    <th className="px-3 py-1.5">Target</th>
                    <th className="px-3 py-1.5">LED Feedback</th>
                    <th className="px-3 py-1.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-steel/50">
                  {visibleMidiMappings.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-3 py-3 text-center text-fog">
                        No MIDI bindings in Bank {activeMidiBank + 1}. Apply a
                        controller preset or use MIDI Learn above.
                      </td>
                    </tr>
                  ) : (
                    visibleMidiMappings.map((b) => (
                      <tr key={b.id} className="hover:bg-ink/60">
                        <td className="px-3 py-1.5 text-frost">
                          {formatMidiBindingSummary(b)}
                        </td>
                        <td className="px-3 py-1.5 text-mist">
                          {formatMidiTargetLabel(
                            b.target,
                            sceneNames,
                            groupNames,
                            hazerNames,
                          )}
                        </td>
                        <td className="px-3 py-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              void upsertMidiBinding({
                                ...b,
                                feedback_enabled: !b.feedback_enabled,
                              })
                            }
                            className={`px-2 py-0.5 rounded border text-[10px] ${
                              b.feedback_enabled
                                ? "bg-pine/25 border-pine text-frost"
                                : "bg-pitch border-steel text-fog"
                            }`}
                          >
                            {b.feedback_enabled ? "ON" : "OFF"}
                          </button>
                        </td>
                        <td className="px-3 py-1.5 text-right">
                          <button
                            type="button"
                            aria-label={`Delete MIDI binding ${b.id}`}
                            onClick={() => void deleteMidiBinding(b.id)}
                            className="p-1 rounded border border-steel text-fog hover:border-signal hover:text-signal"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Sub-Tab 2: Live Audio-Reactive */}
        {ioTab === "audio" && (
          <div
            className="p-3 flex flex-col gap-3"
            data-testid="live-audio-panel"
          >
            <div className="flex flex-col gap-2.5 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Mic className="w-4 h-4 text-pine" />
                  <span className="font-mono text-xs font-semibold text-frost">
                    Audio Input Capture
                  </span>
                </div>
                <button
                  type="button"
                  data-testid="live-audio-enable-btn"
                  aria-pressed={liveAudioConfig.enabled}
                  onClick={() =>
                    void configureLiveAudio({
                      enabled: !liveAudioConfig.enabled,
                    })
                  }
                  className={`px-3 py-1 rounded border font-mono text-xs font-semibold transition-colors ${
                    liveAudioConfig.enabled
                      ? "bg-pine border-frost text-frost"
                      : "bg-ink border-steel text-mist hover:border-pine"
                  }`}
                >
                  {liveAudioConfig.enabled ? "CAPTURE ACTIVE" : "ENABLE CAPTURE"}
                </button>
              </div>

              {liveAudioLastError && (
                <div
                  data-testid="live-audio-error"
                  className="rounded border border-signal/70 bg-signal/15 px-2.5 py-1.5 font-mono text-[11px] text-frost"
                >
                  Audio Capture Error: {liveAudioLastError}
                </div>
              )}

              <div className="flex items-center gap-1.5 min-w-0">
                <select
                  aria-label="Audio Input Device"
                  data-testid="live-audio-device-select"
                  value={`${liveAudioConfig.loopback ? "loopback" : "input"}::${liveAudioConfig.device_name ?? ""}`}
                  onChange={(e) => {
                    const val = e.target.value;
                    const [mode, ...rest] = val.split("::");
                    const name = rest.join("::");
                    void configureLiveAudio({
                      device_name: name ? name : null,
                      loopback: mode === "loopback",
                    });
                  }}
                  className="flex-1 min-w-0 bg-pitch border border-steel rounded px-2 py-1.5 font-mono text-xs text-mist"
                >
                  <option value="input::">System Default Input</option>
                  <option value="loopback::">System Default Output [Loopback]</option>
                  {audioInputDevices.map((dev) => (
                    <option
                      key={`${dev.is_loopback ? "lb" : "in"}-${dev.name}`}
                      value={`${dev.is_loopback ? "loopback" : "input"}::${dev.name}`}
                    >
                      {dev.name}
                      {dev.is_loopback ? " [Loopback]" : ""}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  aria-label="Refresh Audio Devices"
                  onClick={() => void refreshAudioInputDevices()}
                  className="p-1.5 shrink-0 rounded border border-steel bg-ink text-mist hover:border-pine"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Real-Time Loopback 24-Band FFT Spectrum Display (immediately visible above fold) */}
              <LiveSpectrumDisplay
                metrics={liveAudioMetrics}
                tier={
                  liveAudioMetrics.energy_tier ?? autopilotStatus.detected_tier
                }
              />

              <div className="flex flex-col gap-2 bg-pitch border border-steel/70 rounded p-2.5 min-w-0">
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <HelpTooltip text="Automatic pre-FFT level normalization for quiet line-in or hot signals. When AUTO is ON, the slider acts as a 1.00x trim multiplier.">
                    <span className="font-mono text-xs text-fog w-24 shrink-0 inline-flex items-center gap-1 cursor-help">
                      <span>Input Gain</span>
                      <HelpCircle className="w-3 h-3 text-fog" />
                    </span>
                  </HelpTooltip>
                  <button
                    type="button"
                    data-testid="live-audio-auto-gain-toggle"
                    aria-pressed={liveAudioConfig.auto_gain ?? true}
                    onClick={() =>
                      void configureLiveAudio({
                        auto_gain: !(liveAudioConfig.auto_gain ?? true),
                      })
                    }
                    className={`px-1.5 py-0.5 rounded border font-mono text-[10px] font-semibold shrink-0 transition-colors ${
                      (liveAudioConfig.auto_gain ?? true)
                        ? "bg-pine/25 border-pine text-frost"
                        : "bg-ink border-steel text-fog hover:text-mist"
                    }`}
                  >
                    AUTO {(liveAudioConfig.auto_gain ?? true) ? "ON" : "OFF"}
                  </button>
                  <NumericSlider
                    ariaLabel="Live Audio Gain"
                    value={liveAudioConfig.gain}
                    defaultValue={1}
                    min={0.1}
                    max={4}
                    step={0.05}
                    unit="x"
                    precision={2}
                    onChange={(v) => void configureLiveAudio({ gain: v })}
                    className={`flex-1 min-w-0 ${
                      (liveAudioConfig.auto_gain ?? true) ? "opacity-75" : ""
                    }`}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <HelpTooltip
                    testId="live-audio-sensitivity-help"
                    text="Self-calibrated transient threshold trim around 50%. Automatically scales to each track's crest factor; lower values (20–40%) fire only on heavy impacts, while higher values (60–90%) catch subtle percussion."
                  >
                    <span className="font-mono text-xs text-fog w-24 shrink-0 inline-flex items-center gap-1 cursor-help">
                      <span>Sensitivity</span>
                      <HelpCircle className="w-3 h-3 text-fog" />
                    </span>
                  </HelpTooltip>
                  <NumericSlider
                    ariaLabel="Transient Sensitivity"
                    value={liveAudioConfig.sensitivity}
                    defaultValue={0.55}
                    min={0}
                    max={1}
                    step={0.01}
                    displayMultiplier={100}
                    unit="%"
                    precision={0}
                    onChange={(v) =>
                      void configureLiveAudio({ sensitivity: v })
                    }
                    className="flex-1 min-w-0"
                  />
                </div>
                <button
                  type="button"
                  data-testid="live-audio-advanced-toggle"
                  aria-expanded={advancedAudioOpen}
                  onClick={() => setAdvancedAudioOpen((v) => !v)}
                  className="self-start flex items-center gap-1 font-mono text-[10px] text-fog hover:text-mist pt-0.5"
                >
                  {advancedAudioOpen ? (
                    <ChevronDown className="w-3 h-3" />
                  ) : (
                    <ChevronRight className="w-3 h-3" />
                  )}
                  <span>Advanced Tuning (Reaction &amp; Phase Lead)</span>
                </button>
                {advancedAudioOpen && (
                  <>
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <HelpTooltip
                        testId="live-audio-reaction-speed-help"
                        text="Controls envelope smoothness, flash/accent decay speed, and tempo tracking responsiveness across hardware buffer sizes. Fast genres keep full onset resolution even at low Reaction values."
                      >
                        <span className="font-mono text-xs text-fog w-24 shrink-0 inline-flex items-center gap-1 cursor-help">
                          <span>Reaction</span>
                          <HelpCircle className="w-3 h-3 text-fog" />
                        </span>
                      </HelpTooltip>
                      <NumericSlider
                        ariaLabel="Audio Reaction Speed"
                        value={liveAudioConfig.reaction_speed}
                        defaultValue={0.35}
                        min={0.05}
                        max={1}
                        step={0.01}
                        displayMultiplier={100}
                        unit="%"
                        precision={0}
                        onChange={(v) =>
                          void configureLiveAudio({ reaction_speed: v })
                        }
                        className="flex-1 min-w-0"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <HelpTooltip
                        testId="live-audio-phase-offset-help"
                        text="Beat phase lead/lag offset in milliseconds on top of automatic FFT group-delay compensation. Positive values fire DMX earlier to offset capture buffer or wireless DMX latency; negative values delay lights for Bluetooth/DSP speakers."
                      >
                        <span className="font-mono text-xs text-fog w-24 shrink-0 inline-flex items-center gap-1 cursor-help">
                          <span>Phase Lead</span>
                          <HelpCircle className="w-3 h-3 text-fog" />
                        </span>
                      </HelpTooltip>
                      <NumericSlider
                        ariaLabel="Audio Phase Lead"
                        value={liveAudioConfig.phase_offset_ms ?? 0}
                        defaultValue={0}
                        min={-150}
                        max={150}
                        step={1}
                        unit=" ms"
                        precision={0}
                        onChange={(v) =>
                          void configureLiveAudio({ phase_offset_ms: v })
                        }
                        className="flex-1 min-w-0"
                      />
                    </div>
                  </>
                )}
              </div>

              {/* Real-time Audio Meters */}
              <div className="bg-pitch border border-steel/70 rounded p-2.5 flex flex-col gap-1.5 font-mono text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="text-fog">RMS Level</span>
                  <span className="text-mist">
                    {Math.round(liveAudioMetrics.rms_level * 100)}%
                  </span>
                </div>
                <div className="h-2 rounded bg-ink overflow-hidden">
                  <div
                    className="h-full bg-pine transition-all duration-75"
                    style={{
                      width: `${Math.round(liveAudioMetrics.rms_level * 100)}%`,
                    }}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span
                    className={`px-2 py-0.5 rounded border ${
                      liveAudioMetrics.kick_pulse > 0.3
                        ? "bg-ember border-frost text-frost"
                        : "bg-ink border-steel text-fog"
                    }`}
                  >
                    KICK
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded border ${
                      liveAudioMetrics.snare_pulse > 0.3
                        ? "bg-cobalt border-frost text-frost"
                        : "bg-ink border-steel text-fog"
                    }`}
                  >
                    SNARE
                  </span>
                  {(liveAudioMetrics.downbeat_confidence ?? 0) >= 0.55 && (
                    <span
                      data-testid="live-audio-downbeat-badge"
                      className="px-2 py-0.5 rounded border border-pine/70 bg-pine/20 text-frost"
                      title="Automatic 4-beat downbeat tracker locked (override anytime with Sync Tap)"
                    >
                      BAR {((liveAudioMetrics.bar_beat_index ?? 0) % 4) + 1}/4
                    </span>
                  )}
                  <span
                    className="text-mist ml-auto"
                    title={`Tempo lock confidence: ${Math.round((liveAudioMetrics.tempo_confidence ?? 0) * 100)}%`}
                  >
                    Detected BPM:{" "}
                    {liveAudioMetrics.estimated_bpm
                      ? liveAudioMetrics.estimated_bpm.toFixed(1)
                      : "--"}{" "}
                    <span
                      className={
                        (liveAudioMetrics.tempo_confidence ?? 0) >=
                        TEMPO_LOCK_CONFIDENCE
                          ? "text-pine"
                          : "text-fog"
                      }
                    >
                      {(liveAudioMetrics.tempo_confidence ?? 0) >=
                      TEMPO_LOCK_CONFIDENCE
                        ? `(${Math.round((liveAudioMetrics.tempo_confidence ?? 0) * 100)}%)`
                        : "(search)"}
                    </span>
                  </span>
                </div>
                <div className="flex items-center justify-between pt-1 border-t border-steel/50">
                  <span className="text-fog">Music Energy Tier</span>
                  <span className="text-frost font-semibold uppercase">
                    {formatEnergyTierLabel(
                      liveAudioMetrics.energy_tier ??
                        autopilotStatus.detected_tier,
                    )}{" "}
                    ({Math.round((liveAudioMetrics.normalized_energy ?? 0) * 100)}%)
                  </span>
                </div>
              </div>
            </div>

            {/* Reactive Routing Controls — Hover tooltips for target explanations */}
            <div className="flex flex-col gap-2 min-w-0">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-ember" />
                <span className="font-mono text-xs font-semibold text-frost">
                  Reactive Targets
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <HelpTooltip text="Locks global Live BPM & beat phase to detected kicks, driving all BPM-synced scenes and FX.">
                  <button
                    type="button"
                    data-testid="live-audio-beat-sync-toggle"
                    aria-pressed={liveAudioConfig.beat_sync_enabled}
                    onClick={() =>
                      void configureLiveAudio({
                        beat_sync_enabled: !liveAudioConfig.beat_sync_enabled,
                      })
                    }
                    className={`w-full px-2.5 py-2 rounded border font-mono text-xs font-semibold flex items-center justify-between gap-1.5 transition-colors ${
                      liveAudioConfig.beat_sync_enabled
                        ? "bg-cobalt/25 border-cobalt text-frost"
                        : "bg-ink border-steel text-fog hover:text-mist"
                    }`}
                  >
                    <span className="truncate">
                      Live Beat Sync:{" "}
                      {liveAudioConfig.beat_sync_enabled ? "ON" : "OFF"}
                    </span>
                    <HelpCircle className="w-3 h-3 shrink-0 opacity-70" />
                  </button>
                </HelpTooltip>

                <HelpTooltip text="Fires an HTP white brightness flash pulse across all patched fixtures on every detected kick hit.">
                  <button
                    type="button"
                    data-testid="live-audio-kick-flash-toggle"
                    aria-pressed={liveAudioConfig.kick_flash_enabled}
                    onClick={() =>
                      void configureLiveAudio({
                        kick_flash_enabled: !liveAudioConfig.kick_flash_enabled,
                      })
                    }
                    className={`w-full px-2.5 py-2 rounded border font-mono text-xs font-semibold flex items-center justify-between gap-1.5 transition-colors ${
                      liveAudioConfig.kick_flash_enabled
                        ? "bg-ember/25 border-ember text-frost"
                        : "bg-ink border-steel text-fog hover:text-mist"
                    }`}
                  >
                    <span className="truncate">
                      Kick Flash:{" "}
                      {liveAudioConfig.kick_flash_enabled ? "ON" : "OFF"}
                    </span>
                    <HelpCircle className="w-3 h-3 shrink-0 opacity-70" />
                  </button>
                </HelpTooltip>
              </div>

              <div className="bg-pitch border border-steel/70 rounded p-2.5 flex flex-col gap-2 min-w-0">
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <HelpTooltip text="Scales the master brightness of all running scenes & layers in real time with the audio RMS loudness.">
                    <span className="font-mono text-xs text-mist w-28 shrink-0 inline-flex items-center gap-1 cursor-help">
                      <span>Dimmer Mod</span>
                      <HelpCircle className="w-3 h-3 text-fog" />
                    </span>
                  </HelpTooltip>
                  <NumericSlider
                    ariaLabel="Audio Dimmer Modulation"
                    value={liveAudioConfig.dimmer_mod_depth}
                    defaultValue={0}
                    min={0}
                    max={1}
                    step={0.01}
                    displayMultiplier={100}
                    unit="%"
                    precision={0}
                    onChange={(v) =>
                      void configureLiveAudio({ dimmer_mod_depth: v })
                    }
                    className="flex-1 min-w-0"
                  />
                </div>

                <div className="flex items-center justify-between gap-2 min-w-0">
                  <HelpTooltip text="Accelerates BPM-synced scene FX playback dynamically during louder bass and drop passages.">
                    <span className="font-mono text-xs text-mist w-28 shrink-0 inline-flex items-center gap-1 cursor-help">
                      <span>FX Speed Mod</span>
                      <HelpCircle className="w-3 h-3 text-fog" />
                    </span>
                  </HelpTooltip>
                  <NumericSlider
                    ariaLabel="Audio FX Speed Modulation"
                    value={liveAudioConfig.fx_speed_mod_depth}
                    defaultValue={0}
                    min={0}
                    max={1}
                    step={0.01}
                    displayMultiplier={100}
                    unit="%"
                    precision={0}
                    onChange={(v) =>
                      void configureLiveAudio({ fx_speed_mod_depth: v })
                    }
                    className="flex-1 min-w-0"
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Sub-Tab 3: Energy Auto-Pilot (Config & Tier Tuning; Transport owned by Player Dock) */}
        {ioTab === "autopilot" && <EnergyAutoPilotPanel hideTransport />}

        {/* Sub-Tab 4: External Clock & Timecode Sync */}
        {ioTab === "sync" && (
          <div
            className="p-3 flex flex-col gap-3"
            data-testid="live-sync-panel"
          >
            {externalSync.last_error && (
              <div
                data-testid="live-sync-error"
                className="rounded border border-signal/70 bg-signal/15 px-2.5 py-1.5 font-mono text-[11px] text-frost"
              >
                Sync Error: {externalSync.last_error}
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  "internal",
                  "ableton_link",
                  "midi_clock",
                  "art_time_code",
                ] as ExternalSyncSource[]
              ).map((src) => {
                const active = externalSync.source === src;
                const helpText =
                  src === "internal"
                    ? "Local Tap Tempo, Sync Tap, or manual BPM entry."
                    : src === "ableton_link"
                      ? "Pure-Rust UDP multicast LAN peer discovery & tempo/beat-phase sync (224.76.78.75:20808)."
                      : src === "midi_clock"
                        ? "Locks live BPM & beat phase to incoming 24 PPQN MIDI Clock messages on the connected MIDI Input port."
                        : "Locks timeline playhead to incoming Art-Net Timecode (OpCode 0x9700) SMPTE packets on UDP 6454.";
                return (
                  <HelpTooltip key={src} text={helpText}>
                    <button
                      type="button"
                      data-testid={`sync-source-${src}`}
                      aria-pressed={active}
                      onClick={() => void setExternalSyncSource(src)}
                      className={`w-full px-2.5 py-2 rounded border font-mono text-xs font-semibold flex items-center justify-between gap-1.5 transition-colors ${
                        active
                          ? "bg-cobalt/25 border-cobalt text-frost"
                          : "bg-ink border-steel text-mist hover:border-cobalt/70"
                      }`}
                    >
                      <span className="truncate">
                        {formatExternalSyncLabel(src)}
                      </span>
                      <HelpCircle className="w-3 h-3 shrink-0 opacity-70" />
                    </button>
                  </HelpTooltip>
                );
              })}
            </div>

            <div
              className={`grid grid-cols-1 ${
                externalSync.source === "internal" ? "" : "sm:grid-cols-2"
              } gap-2.5 font-mono text-xs`}
            >
              <div className="bg-pitch border border-steel/70 rounded p-2.5 flex flex-col gap-1">
                <span className="text-[10px] uppercase text-fog">
                  Sync Status
                </span>
                <span
                  data-testid="external-sync-lock-badge"
                  className={`text-sm font-bold ${
                    externalSync.source === "internal"
                      ? "text-mist"
                      : externalSync.locked
                        ? "text-pine"
                        : "text-ember"
                  }`}
                >
                  {externalSync.source === "internal"
                    ? "INTERNAL CLOCK"
                    : externalSync.locked
                      ? "LOCKED"
                      : "WAITING FOR SIGNAL"}
                </span>
              </div>

              {(externalSync.source === "ableton_link" ||
                externalSync.source === "midi_clock") && (
                <div className="bg-pitch border border-steel/70 rounded p-2.5 flex flex-col gap-1">
                  <span className="text-[10px] uppercase text-fog">
                    {externalSync.source === "ableton_link"
                      ? "Ableton Link"
                      : "MIDI Clock"}
                  </span>
                  {externalSync.source === "ableton_link" && (
                    <span className="text-mist">
                      Peers: {externalSync.link_peers} · Quantum:{" "}
                      {externalSync.link_quantum}
                    </span>
                  )}
                  <span className="text-fog text-[11px]">
                    Ext BPM:{" "}
                    {externalSync.external_bpm
                      ? externalSync.external_bpm.toFixed(1)
                      : "--"}
                  </span>
                </div>
              )}

              {externalSync.source === "art_time_code" && (
                <div className="bg-pitch border border-steel/70 rounded p-2.5 flex flex-col gap-1">
                  <span className="text-[10px] uppercase text-fog">
                    Art-Net Timecode (SMPTE)
                  </span>
                  <span
                    data-testid="external-sync-smpte"
                    className="text-sm font-bold text-frost"
                  >
                    {externalSync.timecode_smpte ?? "00:00:00:00"}
                  </span>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Sub-Tab 5: Atmospheric Hazer / Fogger Safety Lanes */}
        {ioTab === "hazer" && <HazerSafetyPanel />}

        {/* Sub-Tab 6: Moving Heads (XY Pad, Position/Beam Palettes & Motion FX) */}
        {ioTab === "moving_heads" && <MovingHeadControlPanel />}
      </section>
            </div>
          </>
        )}
      </div>

      {/* Persistent Standalone Auto-Pilot Music-Player Dock */}
      <AutoPilotPlayerDock />

      <ConfirmModal
        open={pendingMidiPresetOverwrite !== null}
        title="Overwrite Existing MIDI Mappings?"
        message={`Applying this MIDI controller preset will replace ${midiMappings.length} existing MIDI binding(s). You can undo afterward with Ctrl+Z.`}
        confirmLabel="Replace Mappings"
        onCancel={() => setPendingMidiPresetOverwrite(null)}
        onConfirm={() => {
          const preset = pendingMidiPresetOverwrite;
          setPendingMidiPresetOverwrite(null);
          if (preset) void applyMidiPreset(preset, true);
        }}
      />
    </div>
  );
}
