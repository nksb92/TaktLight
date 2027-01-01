import { ScrollArea } from "./ui";
import { invoke } from "@tauri-apps/api/core";
import {
  Activity,
  ArrowUpRight,
  AudioWaveform,
  BarChart3,
  Camera,
  ChevronDown,
  ChevronUp,
  Keyboard,
  Layers,
  Lightbulb,
  Link2,
  ListOrdered,
  Orbit,
  Palette,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Plus,
  Radio,
  Sliders,
  Sparkles,
  Square,
  Wind,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  clampPriority,
  DEFAULT_SCENE_PRIORITY,
  formatMidiBindingSummary,
  formatMidiTargetLabel,
  LIVE_FADE_OVERRIDE_PRESETS,
  type LiveFaderDef,
  OVERRIDE_PRIORITY_THRESHOLD,
  SPEED_MULTIPLIER_PRESETS,
} from "../lib/liveControlLogic";
import { useClampScroll } from "../lib/useClampScroll";
import { useLiveBeatPhase } from "../lib/useLiveBeatPhase";
import {
  type EngineSnapshotDto,
  isTauriEnvironment,
  useTaktStore,
} from "../store/useTaktStore";
import { AutoPilotPlayerDock } from "./AutoPilotPlayerDock";
import { HazerSafetyPanel } from "./HazerSafetyPanel";
import { HelpLink } from "./HelpLink";
import { CustomLiveTabView } from "./live/CustomLiveTabView";
import { LiveColorMixPanel } from "./live/LiveColorMixPanel";
import { LiveCueListPanel } from "./live/LiveCueListPanel";
import { LiveExternalSyncPanel } from "./live/LiveExternalSyncPanel";
import { LiveFaderBank } from "./live/LiveFaderBank";
import { LiveFaderModal } from "./live/LiveFaderModal";
import { LiveMidiPanel } from "./live/LiveMidiPanel";
import { LiveStagePreview2D } from "./LiveStagePreview2D";
import { MovingHeadControlPanel } from "./MovingHeadControlPanel";
import { SaveLookModal } from "./SaveLookModal";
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
    grid: "grid-cols-[repeat(auto-fill,minmax(115px,1fr))] gap-1.5",
    pad: "min-h-[44px] px-2 py-1.5",
    title: "text-[11px]",
  },
  m: {
    grid: "grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2",
    pad: "min-h-[56px] px-3 py-2",
    title: "text-xs",
  },
  l: {
    grid: "grid-cols-[repeat(auto-fill,minmax(195px,1fr))] gap-2.5",
    pad: "min-h-[76px] px-3.5 py-3",
    title: "text-sm",
  },
  xl: {
    grid: "grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3",
    pad: "min-h-[104px] px-4 py-3.5",
    title: "text-base",
  },
};

export function LiveControlView() {
  const showState = useTaktStore((s) => s.showState);
  const fixtureDetailsCache = useTaktStore((s) => s.fixtureDetailsCache);
  const liveBpm = useTaktStore((s) => s.liveBpm);
  const tapSyncMode = useTaktStore((s) => s.tapSyncMode);
  const speedMultiplier = useTaktStore((s) => s.speedMultiplier);
  const speedFrozen = useTaktStore((s) => s.speedFrozen);
  const liveFadeOverrideSec = useTaktStore((s) => s.liveFadeOverrideSec);
  const keyBindings = useTaktStore((s) => s.keyBindings);
  const mappingOverlayMode = useTaktStore((s) => s.mappingOverlayMode);
  const selectedMappingTarget = useTaktStore((s) => s.selectedMappingTarget);
  const setMappingOverlayMode = useTaktStore((s) => s.setMappingOverlayMode);
  const setSelectedMappingTarget = useTaktStore(
    (s) => s.setSelectedMappingTarget,
  );
  const bindKeyToTarget = useTaktStore((s) => s.bindKeyToTarget);
  const [surfaceMidiLearn, setSurfaceMidiLearn] = useState(false);
  const flashSceneIds = useTaktStore((s) => s.flashSceneIds);
  const activeScenes = useTaktStore((s) => s.activeScenes);
  const midiStatus = useTaktStore((s) => s.midiStatus);
  const midiLearnTarget = useTaktStore((s) => s.midiLearnTarget);
  const liveAudioConfig = useTaktStore((s) => s.liveAudioConfig);
  const externalSync = useTaktStore((s) => s.externalSync);
  const autopilotStatus = useTaktStore((s) => s.autopilotStatus);
  const hazerRuntime = useTaktStore((s) => s.hazerRuntime);
  const hasMovingHeadContext = useMemo(() => {
    if ((showState.position_palettes?.length ?? 0) > 0) return true;
    if ((showState.beam_palettes?.length ?? 0) > 0) return true;
    return showState.patch.some((fx) => {
      if (fx.stage_bounds) return true;
      const detail = fixtureDetailsCache[fx.profile];
      const mode = detail?.expanded_modes.find((m) => m.name === fx.mode);
      return Boolean(
        mode?.channels.some(
          (ch) =>
            ch.role.kind === "pan" ||
            ch.role.kind === "tilt" ||
            ch.name.toLowerCase().includes("pan") ||
            ch.name.toLowerCase().includes("tilt"),
        ),
      );
    });
  }, [
    fixtureDetailsCache,
    showState.beam_palettes,
    showState.patch,
    showState.position_palettes,
  ]);
  const rawIoTab = useTaktStore((s) => s.liveIoSubTab);
  const ioTab =
    rawIoTab === "audio" ||
    rawIoTab === "autopilot" ||
    (rawIoTab === "moving_heads" && !hasMovingHeadContext)
      ? "midi"
      : rawIoTab;
  const setIoTab = useTaktStore((s) => s.setLiveIoSubTab);

  const setLiveBpm = useTaktStore((s) => s.setLiveBpm);
  const tapTempo = useTaktStore((s) => s.tapTempo);
  const setTapSyncMode = useTaktStore((s) => s.setTapSyncMode);
  const setSpeedMultiplier = useTaktStore((s) => s.setSpeedMultiplier);
  const setSpeedFrozen = useTaktStore((s) => s.setSpeedFrozen);
  const setLiveFadeOverride = useTaktStore((s) => s.setLiveFadeOverride);
  const triggerScene = useTaktStore((s) => s.triggerScene);
  const releaseScene = useTaktStore((s) => s.releaseScene);
  const releaseAllScenes = useTaktStore((s) => s.releaseAllScenes);
  const upsertLiveFader = useTaktStore((s) => s.upsertLiveFader);
  const deleteLiveFader = useTaktStore((s) => s.deleteLiveFader);
  const upsertLiveTab = useTaktStore((s) => s.upsertLiveTab);
  const openPopoutWindow = useTaktStore((s) => s.openPopoutWindow);
  const openPopoutPanels = useTaktStore((s) => s.openPopoutPanels);
  const refreshMidiPorts = useTaktStore((s) => s.refreshMidiPorts);
  const setMidiLearnTarget = useTaktStore((s) => s.setMidiLearnTarget);
  const setMidiBank = useTaktStore((s) => s.setMidiBank);
  const applyEngineSnapshot = useTaktStore((s) => s.applyEngineSnapshot);

  const { barBeat, beatPhase, effectiveBpm } = useLiveBeatPhase();

  const [liveMainTab, setLiveMainTab] = useState<string>("scenes");
  const [padBankFilter, setPadBankFilter] = useState<string>("__all__");
  const [liveLayout, setLiveLayout] = useState<LiveLayoutPrefs>(
    loadLiveLayoutPrefs,
  );
  const fohShowLock = useTaktStore((s) => s.fohShowLock);
  const [saveLookOpen, setSaveLookOpen] = useState(false);
  const [faderModalOpen, setFaderModalOpen] = useState(false);
  const [editingFader, setEditingFader] = useState<LiveFaderDef | null>(null);
  const [padContextMenu, setPadContextMenu] = useState<{
    sceneId: string;
    x: number;
    y: number;
  } | null>(null);

  useEffect(() => {
    if (!padContextMenu) return;
    const onClose = () => setPadContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPadContextMenu(null);
    };
    window.addEventListener("click", onClose);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", onClose);
      window.removeEventListener("keydown", onKey);
    };
  }, [padContextMenu]);

  const faderNames = useMemo(
    () =>
      Object.fromEntries(
        (showState.live_faders ?? []).map((f) => [f.id, f.name]),
      ),
    [showState.live_faders],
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

  useEffect(() => {
    const onResetLayout = () => {
      setLiveLayout({ ...DEFAULT_LIVE_LAYOUT });
    };
    window.addEventListener("taktlight:reset-layout", onResetLayout);
    return () => {
      window.removeEventListener("taktlight:reset-layout", onResetLayout);
    };
  }, []);

  const padScrollRef = useRef<HTMLDivElement | null>(null);
  const sidebarScrollRef = useRef<HTMLDivElement | null>(null);
  useClampScroll(padScrollRef, [liveLayout.padSize, padBankFilter], {
    resetToTop: true,
  });
  useClampScroll(sidebarScrollRef, [ioTab]);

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

  useEffect(() => {
    void refreshMidiPorts();
  }, [refreshMidiPorts]);

  // Live operator keyboard shortcuts & on-surface Key/MIDI Learn handling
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
      if (mappingOverlayMode === "key") {
        if (e.key === "Escape") {
          e.preventDefault();
          if (selectedMappingTarget) setSelectedMappingTarget(null);
          else setMappingOverlayMode("off");
          return;
        }
        if (selectedMappingTarget) {
          e.preventDefault();
          if (e.key === "Delete" || e.key === "Backspace") {
            bindKeyToTarget(selectedMappingTarget, "");
            return;
          }
          const keyLabel = e.key.length === 1 ? e.key.toUpperCase() : e.key;
          bindKeyToTarget(selectedMappingTarget, keyLabel);
        }
        return;
      }
      if (surfaceMidiLearn && e.key === "Escape") {
        e.preventDefault();
        setSurfaceMidiLearn(false);
        void setMidiLearnTarget(null);
        return;
      }
      if (document.querySelector('[role="dialog"]')) return;
      // Strict per-tab hotkey isolation (#43.2): Custom Live Tabs handle their own hotkeys exclusively
      if (liveMainTab.startsWith("tab:")) return;

      const st = useTaktStore.getState();
      const pressed = e.key.length === 1 ? e.key.toUpperCase() : e.key;
      const match = Object.entries(st.keyBindings).find(
        ([, k]) => k.toUpperCase() === pressed,
      );
      if (match) {
        e.preventDefault();
        const targetId = match[0];
        if (targetId === "cue:go") {
          void st.cueListGo();
        } else if (targetId === "cue:back") {
          void st.cueListBack();
        } else if (targetId === "sys:blackout") {
          void st.setBlackout(!st.blackout);
        } else if (targetId === "sys:autopilot") {
          void st.configureEnergyAutoPilot({
            enabled: !st.autopilotStatus.enabled,
          });
        } else if (targetId.startsWith("colormix:main:")) {
          void st.setLiveColorVar("main", targetId.slice("colormix:main:".length));
        } else if (targetId.startsWith("colormix:accent:")) {
          void st.setLiveColorVar("accent", targetId.slice("colormix:accent:".length));
        } else if (targetId.startsWith("colormix:matrix:")) {
          const rest = targetId.slice("colormix:matrix:".length);
          const idx = rest.lastIndexOf(":");
          if (idx > 0) {
            void st.setColorMixOverride(rest.slice(0, idx), rest.slice(idx + 1));
          }
        } else {
          const running = st.activeScenes.some(
            (s) => s.scene_id === targetId && s.release_t_sec === null,
          );
          if (running) void st.releaseScene(targetId);
          else void st.triggerScene(targetId);
        }
      } else if (e.key === "t" || e.key === "T") {
        e.preventDefault();
        void tapTempo();
      } else if (ioTab === "midi" && e.key >= "1" && e.key <= "8") {
        e.preventDefault();
        void setMidiBank(Number(e.key) - 1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    bindKeyToTarget,
    ioTab,
    liveMainTab,
    mappingOverlayMode,
    selectedMappingTarget,
    setMappingOverlayMode,
    setMidiBank,
    setMidiLearnTarget,
    setSelectedMappingTarget,
    surfaceMidiLearn,
    tapTempo,
  ]);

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
  const filteredScenesByBank = useMemo(
    () =>
      padBankFilter === "__all__" ||
      !scenesByBank.some((b) => b.bank === padBankFilter)
        ? scenesByBank
        : scenesByBank.filter((b) => b.bank === padBankFilter),
    [scenesByBank, padBankFilter],
  );
  const beatPulse = beatPhase < 0.3;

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
                  className="h-7 inline-flex items-center justify-center px-2.5 rounded border border-ember bg-ember/20 text-frost font-semibold hover:bg-ember/30 text-[11px]"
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
                      className={`h-7 inline-flex items-center justify-center px-2 rounded border text-[10px] ${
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
                  onClick={() => {
                    if (surfaceMidiLearn) {
                      void setMidiLearnTarget({ type: "speed_freeze" });
                      return;
                    }
                    void setSpeedFrozen(!speedFrozen);
                  }}
                  className={`h-7 inline-flex items-center justify-center gap-1 px-2 rounded border text-[10px] ${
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
            <div className="flex flex-wrap items-center gap-1.5">
              <div
                role="tablist"
                aria-label="Live Console Views"
                className="h-7 inline-flex items-center rounded border border-steel bg-ink p-0.5 font-mono text-[10px]"
              >
                {(
                  [
                    { id: "scenes", label: "Scenes" },
                    { id: "color_mix", label: "Color Mix" },
                    { id: "cue_list", label: "Cue List" },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    data-testid={`live-view-tab-${t.id}`}
                    aria-selected={liveMainTab === t.id}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      setLiveMainTab(t.id);
                    }}
                    className={`h-6 inline-flex items-center justify-center px-2.5 rounded font-semibold uppercase tracking-wider transition-colors ${
                      liveMainTab === t.id
                        ? "bg-ember text-void"
                        : "text-fog hover:text-frost"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
                {(showState.live_tabs ?? []).map((ct) => {
                  const tabKey = `tab:${ct.id}`;
                  const selected = liveMainTab === tabKey;
                  return (
                    <button
                      key={ct.id}
                      type="button"
                      role="tab"
                      data-testid={`live-view-tab-custom-${ct.id}`}
                      aria-selected={selected}
                      onClick={(e) => {
                        e.currentTarget.blur();
                        setLiveMainTab(tabKey);
                      }}
                      className={`h-6 inline-flex items-center justify-center px-2.5 rounded font-semibold uppercase tracking-wider transition-colors ${
                        selected
                          ? "bg-ember text-void"
                          : "text-mist hover:text-frost"
                      }`}
                    >
                      {ct.name}
                    </button>
                  );
                })}
              </div>
              {!fohShowLock && (
                <button
                  type="button"
                  data-testid="live-new-custom-tab-btn"
                  title="Create a Custom Live Tab"
                  onClick={() => {
                    const count = (showState.live_tabs ?? []).length + 1;
                    const id = `tab_${Date.now()}_${count}`;
                    void upsertLiveTab({
                      id,
                      name: `Tab ${count}`,
                      color: null,
                      sections: [],
                      items: [],
                    });
                    setLiveMainTab(`tab:${id}`);
                  }}
                  className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-ink text-mist hover:border-ember hover:text-frost"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                data-testid="live-popout-active-tab-btn"
                title="Detach current panel into a separate Pop-Out window (↗)"
                onClick={(e) => {
                  e.currentTarget.blur();
                  const panelId =
                    liveMainTab === "scenes" ? "pads" : liveMainTab;
                  const title =
                    liveMainTab === "color_mix"
                      ? "Color Mix"
                      : liveMainTab === "cue_list"
                        ? "Cue List (GO)"
                        : liveMainTab === "scenes"
                          ? "Live Faders"
                          : (showState.live_tabs ?? []).find(
                              (t) => `tab:${t.id}` === liveMainTab,
                            )?.name ?? "Custom Tab";
                  void openPopoutWindow(panelId, title);
                }}
                className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-ink text-mist hover:border-ember hover:text-frost"
              >
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
              <HelpLink topic="liveControl" />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {/* Pad Size Selector (S / M / L / Touch XL) */}
              <div
                data-testid="live-pad-size-selector"
                className="h-7 inline-flex items-center gap-0.5 rounded border border-steel bg-ink px-0.5 font-mono text-[10px]"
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
                    className={`h-5 inline-flex items-center justify-center px-1.5 rounded uppercase transition-colors ${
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
                data-testid="live-toggle-key-learn-btn"
                disabled={fohShowLock}
                aria-pressed={mappingOverlayMode === "key"}
                onClick={() => {
                  const next = mappingOverlayMode === "key" ? "off" : "key";
                  if (next === "key") {
                    setSurfaceMidiLearn(false);
                    void setMidiLearnTarget(null);
                  } else {
                    setSelectedMappingTarget(null);
                  }
                  setMappingOverlayMode(next);
                }}
                title="Click any Scene Pad, then press a keyboard key to bind it"
                className={`h-7 px-2 rounded border font-mono text-[10px] font-semibold uppercase inline-flex items-center gap-1 transition-colors disabled:opacity-40 ${
                  mappingOverlayMode === "key"
                    ? "bg-ember/25 border-ember text-frost"
                    : "bg-ink border-steel text-mist hover:border-ember hover:text-frost"
                }`}
              >
                <Keyboard className="w-3 h-3" />
                <span>Keys</span>
              </button>
              <button
                type="button"
                data-testid="live-toggle-midi-learn-btn"
                disabled={fohShowLock}
                aria-pressed={surfaceMidiLearn}
                onClick={() => {
                  const next = !surfaceMidiLearn;
                  setSurfaceMidiLearn(next);
                  if (next) {
                    setMappingOverlayMode("off");
                    setSelectedMappingTarget(null);
                    setIoTab("midi");
                  } else {
                    void setMidiLearnTarget(null);
                  }
                }}
                title="Click any on-screen pad, group dimmer, tap tempo, flash, or stop button, then move a MIDI control"
                className={`h-7 px-2 rounded border font-mono text-[10px] font-semibold uppercase inline-flex items-center gap-1 transition-colors disabled:opacity-40 ${
                  surfaceMidiLearn
                    ? "bg-ember/25 border-ember text-frost"
                    : "bg-ink border-steel text-mist hover:border-ember hover:text-frost"
                }`}
              >
                <Radio className="w-3 h-3" />
                <span>MIDI Map</span>
              </button>
              <button
                type="button"
                data-testid="live-add-fader-btn"
                disabled={fohShowLock}
                onClick={() => {
                  setEditingFader(null);
                  setFaderModalOpen(true);
                }}
                title="Add a Raw DMX, Scene Intensity, or Group Dimmer fader"
                className="h-7 px-2 rounded border border-steel bg-ink font-mono text-[10px] font-semibold uppercase text-mist hover:border-ember hover:text-frost disabled:opacity-40 inline-flex items-center gap-1 transition-colors"
              >
                <Plus className="w-3 h-3" />
                <span>Fader</span>
              </button>
              <button
                type="button"
                data-testid="live-save-look-btn"
                disabled={fohShowLock}
                onClick={() => setSaveLookOpen(true)}
                title="Capture active scenes & live overrides as a reusable Scene Stack"
                className="h-7 px-2.5 rounded border border-steel bg-ink font-mono text-[10px] font-semibold uppercase text-mist hover:border-ember hover:text-frost disabled:opacity-40 inline-flex items-center gap-1 transition-colors"
              >
                <Camera className="w-3 h-3" />
                <span>Save Look</span>
              </button>
              <button
                type="button"
                data-testid="live-stop-all-btn"
                disabled={activeSceneIdSet.size === 0}
                onClick={() => void releaseAllScenes()}
                title="Release all active live scenes"
                className="h-7 px-2.5 rounded border border-steel bg-ink font-mono text-[10px] font-semibold uppercase text-mist hover:border-ember hover:text-frost disabled:opacity-40 inline-flex items-center gap-1 transition-colors"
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
                className="h-7 px-2 rounded border border-steel bg-ink text-mist hover:border-fog hover:text-frost font-mono text-[10px] inline-flex items-center gap-1 transition-colors"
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

          {(mappingOverlayMode === "key" || surfaceMidiLearn) && (
            <div
              data-testid="live-learn-mode-banner"
              className="shrink-0 rounded border border-ember bg-ember/15 px-2.5 py-1.5 flex items-center justify-between gap-2 font-mono text-[11px] text-frost"
            >
              <span>
                {mappingOverlayMode === "key"
                  ? selectedMappingTarget
                    ? `Press a keyboard key to bind "${sceneNames[selectedMappingTarget] ?? selectedMappingTarget}" (Esc to cancel)…`
                    : "KEY MAP ACTIVE: Click any Scene Pad, then press a keyboard key."
                  : midiLearnTarget
                    ? `Listening for MIDI input → ${formatMidiTargetLabel(midiLearnTarget, sceneNames, groupNames, hazerNames, faderNames)}`
                    : "MIDI MAP ACTIVE: Click any Scene Pad, Live Fader, Tap Tempo, or Speed control to bind."}
              </span>
              <button
                type="button"
                onClick={() => {
                  setMappingOverlayMode("off");
                  setSelectedMappingTarget(null);
                  setSurfaceMidiLearn(false);
                  void setMidiLearnTarget(null);
                }}
                className="h-6 px-2 rounded border border-ember bg-ink hover:bg-ember/20 text-[10px] font-semibold shrink-0"
              >
                Done
              </button>
            </div>
          )}

          {/* Busking Performance Strip: Global Fade-Time Override */}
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
                    onClick={(e) => {
                      e.currentTarget.blur();
                      void setLiveFadeOverride(preset.value);
                    }}
                    className={`h-6 inline-flex items-center justify-center px-2 rounded border transition-colors ${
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
          </div>

          {liveMainTab === "color_mix" ? (
            <LiveColorMixPanel
              keyMappingActive={mappingOverlayMode === "key"}
              selectedMappingTarget={selectedMappingTarget}
              onSelectKeyTarget={(target) => setSelectedMappingTarget(target)}
              keyBindings={keyBindings}
            />
          ) : liveMainTab === "cue_list" ? (
            <LiveCueListPanel
              keyMappingActive={mappingOverlayMode === "key"}
              midiMappingActive={surfaceMidiLearn}
              selectedMappingTarget={selectedMappingTarget}
              midiLearnTarget={midiLearnTarget}
              onSelectKeyTarget={(target) => setSelectedMappingTarget(target)}
              onSelectMidiTarget={(target) => void setMidiLearnTarget(target)}
              keyBindings={keyBindings}
              spaceGoActive={liveMainTab === "cue_list"}
            />
          ) : liveMainTab.startsWith("tab:") ? (
            (() => {
              const ct = (showState.live_tabs ?? []).find(
                (t) => `tab:${t.id}` === liveMainTab,
              );
              return ct ? (
                <CustomLiveTabView
                  tab={ct}
                  fohShowLock={fohShowLock}
                  onDeletedTab={() => setLiveMainTab("scenes")}
                />
              ) : (
                <div className="flex-1 flex items-center justify-center font-mono text-xs text-fog">
                  Tab not found.
                </div>
              );
            })()
          ) : (
            <>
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
                className={`h-6 inline-flex items-center justify-center px-2 rounded border font-mono text-[10px] transition-colors ${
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
                    className={`h-6 inline-flex items-center justify-center gap-1 px-2 rounded border font-mono text-[10px] transition-colors ${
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

          <ScrollArea
            ref={padScrollRef}
            data-testid="live-scene-pads-scroll"
            className="flex-1 min-h-0 pr-1"
          >
            <div className="flex flex-col gap-3">
            {filteredScenesByBank.length === 0 ? (
              <p className="font-mono text-xs text-fog py-4">
                No scenes in show.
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
                      const allElements = sceneBlocks.flatMap((b) => b.elements);
                      const isSequence = allElements.some(
                        (el) => el.kind === "scene_sequence",
                      );
                      const dynamicElements = allElements.filter(
                        (el) => el.kind !== "static_trait",
                      );
                      const isMultiFx =
                        dynamicElements.length >= 2 || sceneBlocks.length >= 2;
                      const singleDyn =
                        dynamicElements.length === 1
                          ? dynamicElements[0]
                          : null;
                      const isStaticColor =
                        !isTimeline &&
                        !isSequence &&
                        dynamicElements.length === 0 &&
                        allElements.some(
                          (el) =>
                            el.kind === "static_trait" &&
                            el.trait === "color",
                        );

                      let SceneTypeIcon = Lightbulb;
                      let sceneTypeTitle = "Static Dimmer Scene";
                      let sceneTypeBadgeClass =
                        "bg-slate border-steel text-mist";

                      if (isTimeline) {
                        SceneTypeIcon = AudioWaveform;
                        sceneTypeTitle = "Timeline Super-Scene";
                        sceneTypeBadgeClass =
                          "bg-cobalt/25 border-cobalt text-frost";
                      } else if (isSequence) {
                        SceneTypeIcon = ListOrdered;
                        sceneTypeTitle = "Scene Sequence";
                        sceneTypeBadgeClass =
                          "bg-plum/25 border-plum text-frost";
                      } else if (isMultiFx) {
                        SceneTypeIcon = Layers;
                        sceneTypeTitle = `Multi-FX Stack (${Math.max(dynamicElements.length, sceneBlocks.length)})`;
                        sceneTypeBadgeClass =
                          "bg-ember/25 border-ember text-frost";
                      } else if (
                        singleDyn?.kind === "curve_1d" &&
                        (singleDyn.fx_kind_tag === "value_fx" ||
                          (singleDyn.value_stops &&
                            singleDyn.value_stops.length > 0))
                      ) {
                        SceneTypeIcon = BarChart3;
                        sceneTypeTitle = "Dimmer Step FX";
                        sceneTypeBadgeClass =
                          "bg-ember/20 border-ember/80 text-ember";
                      } else if (
                        singleDyn?.kind === "curve_1d" &&
                        singleDyn.trait === "color"
                      ) {
                        SceneTypeIcon = Palette;
                        sceneTypeTitle = "1D Color FX";
                        sceneTypeBadgeClass =
                          "bg-plum/20 border-plum/80 text-frost";
                      } else if (singleDyn?.kind === "curve_1d") {
                        SceneTypeIcon = Activity;
                        sceneTypeTitle = "Dimmer Wave FX";
                        sceneTypeBadgeClass =
                          "bg-ember/20 border-ember/80 text-ember";
                      } else if (singleDyn?.kind === "step_chase") {
                        SceneTypeIcon = Sparkles;
                        sceneTypeTitle = "Step Chase FX";
                        sceneTypeBadgeClass =
                          "bg-pine/25 border-pine text-frost";
                      } else if (singleDyn?.kind === "spatial_shader_2d") {
                        SceneTypeIcon =
                          singleDyn.trait === "color" ? Palette : Activity;
                        sceneTypeTitle = "2D Spatial Shader FX";
                        sceneTypeBadgeClass =
                          "bg-cobalt/25 border-cobalt text-frost";
                      } else if (singleDyn?.kind === "motion_2d") {
                        SceneTypeIcon = Orbit;
                        sceneTypeTitle = "Moving Head Motion FX";
                        sceneTypeBadgeClass =
                          "bg-plum/25 border-plum text-frost";
                      } else if (isStaticColor) {
                        SceneTypeIcon = Palette;
                        sceneTypeTitle = "Color Look";
                        sceneTypeBadgeClass =
                          "bg-plum/20 border-plum/80 text-frost";
                      }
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
                            isFlash &&
                            mappingOverlayMode !== "key" &&
                            !surfaceMidiLearn
                              ? () => void triggerScene(scene.id)
                              : undefined
                          }
                          onPointerUp={
                            isFlash &&
                            mappingOverlayMode !== "key" &&
                            !surfaceMidiLearn
                              ? () => void releaseScene(scene.id)
                              : undefined
                          }
                          onContextMenu={(e) => {
                            if (fohShowLock) return;
                            e.preventDefault();
                            e.stopPropagation();
                            setPadContextMenu({
                              sceneId: scene.id,
                              x: e.clientX,
                              y: e.clientY,
                            });
                          }}
                          onClick={() => {
                            if (mappingOverlayMode === "key") {
                              setSelectedMappingTarget(scene.id);
                              return;
                            }
                            if (surfaceMidiLearn) {
                              void setMidiLearnTarget({
                                type: "scene_trigger",
                                scene_id: scene.id,
                              });
                              return;
                            }
                            if (isFlash) return;
                            if (isActive) void releaseScene(scene.id);
                            else void triggerScene(scene.id);
                          }}
                          className={`${padSizeSpec.pad} rounded-md border text-left font-sans transition-all flex flex-col justify-between gap-1 ${
                            (mappingOverlayMode === "key" &&
                              selectedMappingTarget === scene.id) ||
                            (surfaceMidiLearn &&
                              midiLearnTarget?.type === "scene_trigger" &&
                              midiLearnTarget.scene_id === scene.id)
                              ? "bg-ember/30 border-frost ring-1 ring-ember text-frost"
                              : isActive
                                ? "bg-ember/25 border-ember text-frost shadow-[0_0_14px_rgba(255,85,0,0.35)]"
                                : "bg-ink border-steel text-mist hover:border-fog hover:bg-slate"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-1.5">
                            <span className="flex items-center gap-2 min-w-0">
                              <span
                                data-testid={`live-pad-type-icon-${scene.id}`}
                                title={sceneTypeTitle}
                                className={`w-6 h-6 rounded border flex items-center justify-center shrink-0 ${sceneTypeBadgeClass}`}
                              >
                                <SceneTypeIcon className="w-3.5 h-3.5" />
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
                              {clampPriority(scene.priority) !==
                                DEFAULT_SCENE_PRIORITY && (
                                <span
                                  data-testid={`live-pad-prio-badge-${scene.id}`}
                                  title={
                                    clampPriority(scene.priority) >=
                                    OVERRIDE_PRIORITY_THRESHOLD
                                      ? `Priority ${clampPriority(scene.priority)} (Pass 2 Override)`
                                      : `Priority ${clampPriority(scene.priority)}`
                                  }
                                  className={`px-1 py-[1px] rounded border font-semibold ${
                                    clampPriority(scene.priority) >=
                                    OVERRIDE_PRIORITY_THRESHOLD
                                      ? "bg-ember/20 border-ember text-ember"
                                      : "bg-slate-dark border-steel text-fog"
                                  }`}
                                >
                                  P{clampPriority(scene.priority)}
                                </span>
                              )}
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
          </ScrollArea>

          {/* Bottom Zone: Auto-Hidden Live Fader Bank (Raw DMX, Scene Intensity, Group Dimmer) */}
          <LiveFaderBank
            fohShowLock={fohShowLock}
            surfaceMidiLearn={surfaceMidiLearn}
            onEditFader={(fader) => {
              setEditingFader(fader);
              setFaderModalOpen(true);
            }}
          />
            </>
          )}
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
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="live-popout-stage-preview-btn"
                  title="Detach Live 2D Stage Preview into a Pop-Out window (↗)"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    void openPopoutWindow("stage_2d", "2D Stage Preview", 1040, 680);
                  }}
                  className={`h-6 w-6 inline-flex items-center justify-center rounded border transition-colors ${
                    openPopoutPanels.includes("popout-stage_2d")
                      ? "border-ember bg-ember/20 text-frost"
                      : "border-steel bg-ink text-mist hover:border-ember hover:text-frost"
                  }`}
                >
                  <ArrowUpRight className="w-3 h-3" />
                </button>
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
                className="h-6 inline-flex items-center justify-center gap-1 px-2 rounded border border-steel bg-ink text-mist hover:border-fog font-mono text-[10px]"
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
            <ScrollArea
              ref={sidebarScrollRef}
              data-testid="live-right-sidebar"
              style={{ width: `${liveLayout.rightSidebarPx}px` }}
              className="w-full lg:shrink-0 min-h-0 pr-0.5"
            >
            <div className="flex flex-col gap-2.5">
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

              <div className="h-7 inline-flex items-center gap-0.5 rounded border border-steel bg-ink px-0.5 font-mono text-[11px]">
                <button
                  type="button"
                  data-testid="live-mode-tempo-tap"
                  aria-pressed={tapSyncMode === "tempo_tap"}
                  onClick={() => void setTapSyncMode("tempo_tap")}
                  className={`h-5 inline-flex items-center justify-center px-2 rounded transition-colors ${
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
                  className={`h-5 inline-flex items-center justify-center px-2 rounded transition-colors ${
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
                onClick={() => {
                  if (surfaceMidiLearn) {
                    void setMidiLearnTarget({ type: "tap_tempo" });
                    return;
                  }
                  void tapTempo();
                }}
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
                      onClick={() => {
                        if (surfaceMidiLearn) {
                          void setMidiLearnTarget({
                            type: "speed_multiplier",
                            multiplier: mult,
                          });
                          return;
                        }
                        void setSpeedMultiplier(mult);
                      }}
                      className={`h-8 inline-flex items-center justify-center rounded border font-mono text-xs font-semibold transition-colors ${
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
                  onClick={() => {
                    if (surfaceMidiLearn) {
                      void setMidiLearnTarget({ type: "speed_freeze" });
                      return;
                    }
                    void setSpeedFrozen(!speedFrozen);
                  }}
                  className={`h-8 inline-flex items-center justify-center gap-1 rounded border font-mono text-xs font-semibold transition-colors ${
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

          {/* Auto-Pilot Player (with embedded Live FFT Spectrum) */}
          <AutoPilotPlayerDock />

          {/* Hardware I/O & Live Performance Tools */}
          <section className="bg-slate-dark border border-steel rounded-panel flex flex-col shrink-0">
            <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-steel px-3 py-2 shrink-0">
          <div className="flex flex-wrap items-center gap-1" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={ioTab === "midi"}
              data-testid="live-subtab-midi"
              onClick={() => setIoTab("midi")}
              className={`h-8 inline-flex items-center gap-1.5 px-2.5 rounded font-mono text-xs whitespace-nowrap transition-colors ${
                ioTab === "midi"
                  ? "bg-ember/20 border border-ember text-frost font-semibold"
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
              aria-selected={ioTab === "sync"}
              data-testid="live-subtab-sync"
              onClick={() => setIoTab("sync")}
              className={`h-8 inline-flex items-center gap-1.5 px-2.5 rounded font-mono text-xs whitespace-nowrap transition-colors ${
                ioTab === "sync"
                  ? "bg-ember/20 border border-ember text-frost font-semibold"
                  : "bg-ink border border-steel/60 text-mist hover:border-fog"
              }`}
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>Sync</span>
              {externalSync.source !== "internal" && (
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    externalSync.locked ? "bg-pine" : "bg-ember"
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
              className={`h-8 inline-flex items-center gap-1.5 px-2.5 rounded font-mono text-xs whitespace-nowrap transition-colors ${
                ioTab === "hazer"
                  ? "bg-ember/20 border border-ember text-frost font-semibold"
                  : "bg-ink border border-steel/60 text-mist hover:border-fog"
              }`}
            >
              <Wind className="w-3.5 h-3.5" />
              <span>Atmo</span>
              {anyHazerArmed && (
                <span className="w-1.5 h-1.5 rounded-full bg-ember animate-pulse" />
              )}
            </button>

            {hasMovingHeadContext && (
              <button
                type="button"
                role="tab"
                aria-selected={ioTab === "moving_heads"}
                data-testid="live-subtab-moving-heads"
                onClick={() => setIoTab("moving_heads")}
                className={`h-8 inline-flex items-center gap-1.5 px-2.5 rounded font-mono text-xs whitespace-nowrap transition-colors ${
                  ioTab === "moving_heads"
                    ? "bg-ember/20 border border-ember text-frost font-semibold"
                    : "bg-ink border border-steel/60 text-mist hover:border-fog"
                }`}
              >
                <Orbit className="w-3.5 h-3.5" />
                <span>Moving</span>
              </button>
            )}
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
          <LiveMidiPanel
            sceneNames={sceneNames}
            groupNames={groupNames}
            hazerNames={hazerNames}
            faderNames={faderNames}
          />
        )}

        {/* Sub-Tab 2: External Clock & Timecode Sync */}
        {ioTab === "sync" && <LiveExternalSyncPanel />}

        {/* Sub-Tab 3: Atmospheric Hazer / Fogger Safety Lanes */}
        {ioTab === "hazer" && <HazerSafetyPanel />}

        {/* Sub-Tab 4: Live Moving Head Busking Overrides & Palettes */}
        {ioTab === "moving_heads" && hasMovingHeadContext && (
          <MovingHeadControlPanel mode="live" />
        )}
      </section>
            </div>
            </ScrollArea>
          </>
        )}
      </div>

      {padContextMenu && (
        <div
          data-testid={`live-pad-context-menu-${padContextMenu.sceneId}`}
          onClick={(e) => e.stopPropagation()}
          style={{ left: padContextMenu.x, top: padContextMenu.y }}
          className="fixed z-50 bg-slate-dark border border-steel rounded shadow-2xl py-1 min-w-[180px] font-mono text-xs"
        >
          {(() => {
            const targetScene = showState.scenes.find(
              (s) => s.id === padContextMenu.sceneId,
            );
            const existingFader = (showState.live_faders ?? []).find(
              (f) =>
                f.source.kind === "scene_intensity" &&
                f.source.scene_id === padContextMenu.sceneId,
            );
            if (!targetScene) return null;
            const customTabs = showState.live_tabs ?? [];
            return (
              <>
                {existingFader ? (
                  <button
                    type="button"
                    data-testid={`live-pad-ctx-remove-fader-${targetScene.id}`}
                    onClick={() => {
                      void deleteLiveFader(existingFader.id);
                      setPadContextMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left text-mist hover:bg-ink"
                  >
                    Display as Pad (Remove Fader)
                  </button>
                ) : (
                  <button
                    type="button"
                    data-testid={`live-pad-ctx-display-fader-${targetScene.id}`}
                    onClick={() => {
                      void upsertLiveFader({
                        id: `fdr_sc_${targetScene.id}`,
                        name: targetScene.name,
                        source: {
                          kind: "scene_intensity",
                          scene_id: targetScene.id,
                        },
                        priority: clampPriority(targetScene.priority),
                        color: null,
                      });
                      setPadContextMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left text-mist hover:bg-ink"
                  >
                    Display as Fader
                  </button>
                )}
                {customTabs.length > 0 && (
                  <div className="mt-1 pt-1 border-t border-steel/60">
                    <div className="px-3 py-0.5 text-[9px] uppercase text-fog">
                      Send to Tab
                    </div>
                    {customTabs.map((ct) => (
                      <button
                        key={ct.id}
                        type="button"
                        data-testid={`live-pad-ctx-send-tab-${ct.id}`}
                        onClick={() => {
                          void upsertLiveTab({
                            ...ct,
                            items: [
                              ...ct.items,
                              {
                                id: `ti_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                                scene_id: targetScene.id,
                                label: null,
                                color: null,
                                trigger_mode: "inherit",
                                hotkey: null,
                                section_id: null,
                              },
                            ],
                          });
                          setPadContextMenu(null);
                        }}
                        className="w-full px-3 py-1.5 text-left text-mist hover:bg-ink"
                      >
                        → {ct.name}
                      </button>
                    ))}
                  </div>
                )}
              </>
            );
          })()}
        </div>
      )}

      <LiveFaderModal
        open={faderModalOpen}
        editingFader={editingFader}
        onClose={() => setFaderModalOpen(false)}
      />

      <SaveLookModal
        open={saveLookOpen}
        onClose={() => setSaveLookOpen(false)}
      />
    </div>
  );
}
