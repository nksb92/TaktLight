import { invoke } from "@tauri-apps/api/core";
import {
  ArrowUpRight,
  Camera,
  ChevronDown,
  ChevronUp,
  Keyboard,
  Link2,
  Minus,
  Orbit,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Pencil,
  Plus,
  Radio,
  RotateCcw,
  Sliders,
  Square,
  Wind,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  formatMidiTargetLabel,
  LIVE_FADE_OVERRIDE_PRESETS,
  type LiveFaderDef,
  type LiveTabDef,
  type LiveTabItemDef,
  SPEED_MULTIPLIER_PRESETS,
} from "../lib/liveControlLogic";
import {
  clampZoom,
  createFaderTile,
  createSceneTile,
  DEFAULT_LIVE_PAGE_ID,
  findNextFreeSlot,
  getDefaultTileSpan,
  getEffectiveLivePages,
  getEffectiveTileKind,
  LIVE_GRID_MAX_ZOOM,
  LIVE_GRID_MIN_ZOOM,
  resolveDropPlacement,
} from "../lib/liveGridLogic";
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
import { LiveStagePreview2D } from "./LiveStagePreview2D";
import { LiveColorMixPanel } from "./live/LiveColorMixPanel";
import { LiveCueListPanel } from "./live/LiveCueListPanel";
import { LiveExternalSyncPanel } from "./live/LiveExternalSyncPanel";
import { LiveFaderModal } from "./live/LiveFaderModal";
import { LiveGridPageView } from "./live/LiveGridPageView";
import { LiveMidiPanel } from "./live/LiveMidiPanel";
import {
  LiveWorkspaceMenus,
  resolveLivePopoutSpec,
} from "./live/LiveWorkspaceMenus";
import { MovingHeadControlPanel } from "./MovingHeadControlPanel";
import { NumericSlider } from "./NumericSlider";
import { SaveLookModal } from "./SaveLookModal";
import { SplitHandle } from "./SplitHandle";
import { ScrollArea } from "./ui";

interface LiveLayoutPrefs {
  rightSidebarCollapsed: boolean;
  stagePreviewCollapsed: boolean;
  rightSidebarPx: number;
  stagePreviewPx: number;
  gridZoom: number;
}

const LIVE_LAYOUT_KEY = "taktlight.liveLayout.v1";
const DEFAULT_LIVE_LAYOUT: LiveLayoutPrefs = {
  rightSidebarCollapsed: false,
  stagePreviewCollapsed: false,
  rightSidebarPx: 460,
  stagePreviewPx: 230,
  gridZoom: 1,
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
          gridZoom:
            typeof p.gridZoom === "number"
              ? clampZoom(p.gridZoom)
              : DEFAULT_LIVE_LAYOUT.gridZoom,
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
  const [editMode, setEditMode] = useState(false);
  const activeScenes = useTaktStore((s) => s.activeScenes);
  const midiStatus = useTaktStore((s) => s.midiStatus);
  const midiLearnTarget = useTaktStore((s) => s.midiLearnTarget);
  const liveAudioConfig = useTaktStore((s) => s.liveAudioConfig);
  const externalSync = useTaktStore((s) => s.externalSync);
  const autopilotStatus = useTaktStore((s) => s.autopilotStatus);
  const hazerRuntime = useTaktStore((s) => s.hazerRuntime);
  const fohShowLock = useTaktStore((s) => s.fohShowLock);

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
  const releaseAllScenes = useTaktStore((s) => s.releaseAllScenes);
  const upsertLiveTab = useTaktStore((s) => s.upsertLiveTab);
  const openPopoutWindow = useTaktStore((s) => s.openPopoutWindow);
  const openPopoutPanels = useTaktStore((s) => s.openPopoutPanels);
  const refreshMidiPorts = useTaktStore((s) => s.refreshMidiPorts);
  const setMidiLearnTarget = useTaktStore((s) => s.setMidiLearnTarget);
  const setMidiBank = useTaktStore((s) => s.setMidiBank);
  const applyEngineSnapshot = useTaktStore((s) => s.applyEngineSnapshot);

  const { barBeat, beatPhase, effectiveBpm } = useLiveBeatPhase();

  const { pages, isSeededVirtual } = useMemo(
    () =>
      getEffectiveLivePages({
        ...showState,
        key_bindings: { ...(showState.key_bindings ?? {}), ...keyBindings },
      }),
    [showState, keyBindings],
  );

  const [liveMainTab, setLiveMainTab] = useState<string>(
    () => `tab:${pages[0]?.id ?? DEFAULT_LIVE_PAGE_ID}`,
  );
  const [liveLayout, setLiveLayout] = useState<LiveLayoutPrefs>(
    loadLiveLayoutPrefs,
  );
  const [saveLookOpen, setSaveLookOpen] = useState(false);
  const [faderModalOpen, setFaderModalOpen] = useState(false);
  const [editingFader, setEditingFader] = useState<LiveFaderDef | null>(null);
  const [pendingFaderCell, setPendingFaderCell] = useState<{
    col: number;
    row: number;
  } | null>(null);
  const [tabContextMenu, setTabContextMenu] = useState<{
    tabKey: string;
    x: number;
    y: number;
  } | null>(null);

  // Keep active tab valid when pages change (e.g. show loaded or page deleted)
  const effectiveMainTab = useMemo(() => {
    if (liveMainTab === "color_mix" || liveMainTab === "cue_list") {
      return liveMainTab;
    }
    if (
      liveMainTab.startsWith("tab:") &&
      pages.some((p) => `tab:${p.id}` === liveMainTab)
    ) {
      return liveMainTab;
    }
    return `tab:${pages[0]?.id ?? DEFAULT_LIVE_PAGE_ID}`;
  }, [liveMainTab, pages]);

  const activePage = useMemo(() => {
    if (!effectiveMainTab.startsWith("tab:")) return null;
    const id = effectiveMainTab.slice("tab:".length);
    return pages.find((p) => p.id === id) ?? pages[0] ?? null;
  }, [effectiveMainTab, pages]);

  useEffect(() => {
    if (fohShowLock) {
      setEditMode(false);
    }
  }, [fohShowLock]);

  useEffect(() => {
    if (!activePage) {
      setEditMode(false);
    }
  }, [activePage]);

  const ensurePersistedPages = useCallback(async () => {
    if (!isSeededVirtual) return;
    for (const p of pages) {
      await upsertLiveTab(p);
    }
  }, [isSeededVirtual, pages, upsertLiveTab]);

  const commitPage = useCallback(
    async (nextPage: LiveTabDef) => {
      await upsertLiveTab(nextPage);
    },
    [upsertLiveTab],
  );

  const handleSendItemToPage = useCallback(
    async (targetPageId: string, item: LiveTabItemDef) => {
      if (isSeededVirtual) {
        await ensurePersistedPages();
      }
      const target = pages.find((p) => p.id === targetPageId);
      if (!target) return;
      const def = getDefaultTileSpan(getEffectiveTileKind(item));
      const w = item.col_span ?? def.colSpan;
      const h = item.row_span ?? def.rowSpan;
      const slot = findNextFreeSlot(target.items, w, h);
      await upsertLiveTab({
        ...target,
        items: [
          ...target.items,
          { ...item, col: slot.col, row: slot.row, col_span: w, row_span: h },
        ],
      });
    },
    [ensurePersistedPages, isSeededVirtual, pages, upsertLiveTab],
  );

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

  const sidebarScrollRef = useRef<HTMLDivElement | null>(null);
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

  // Global operator shortcuts (Tap Tempo, MIDI banks, Color Mix / Cue List key bindings)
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
        // Tile bindings are handled inside LiveGridPageView
        if (selectedMappingTarget?.startsWith("tile:")) return;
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

      const st = useTaktStore.getState();
      const pressed = e.key.length === 1 ? e.key.toUpperCase() : e.key;

      // On Grid Pages, per-page scene hotkeys are handled by LiveGridPageView;
      // still allow global non-scene shortcuts (Cue List, Color Mix, Blackout, Auto-Pilot, Tap Tempo).
      const match = Object.entries(st.keyBindings).find(
        ([targetId, k]) =>
          k.toUpperCase() === pressed &&
          (!effectiveMainTab.startsWith("tab:") ||
            targetId.startsWith("cue:") ||
            targetId.startsWith("sys:") ||
            targetId.startsWith("colormix:")),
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
          void st.setLiveColorVar(
            "main",
            targetId.slice("colormix:main:".length),
          );
        } else if (targetId.startsWith("colormix:accent:")) {
          void st.setLiveColorVar(
            "accent",
            targetId.slice("colormix:accent:".length),
          );
        } else if (targetId.startsWith("colormix:matrix:")) {
          const rest = targetId.slice("colormix:matrix:".length);
          const idx = rest.lastIndexOf(":");
          if (idx > 0) {
            void st.setColorMixOverride(rest.slice(0, idx), rest.slice(idx + 1));
          }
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
    effectiveMainTab,
    ioTab,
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

  const midiMappings = showState.midi_mappings ?? [];
  const beatPulse = beatPhase < 0.3;

  const selectedKeyTargetLabel = useMemo(() => {
    if (!selectedMappingTarget) return null;
    if (selectedMappingTarget.startsWith("tile:") && activePage) {
      const tileId = selectedMappingTarget.slice("tile:".length);
      const tile = activePage.items.find((it) => it.id === tileId);
      if (tile) {
        return tile.label?.trim() || sceneNames[tile.scene_id] || tile.scene_id;
      }
    }
    return sceneNames[selectedMappingTarget] ?? selectedMappingTarget;
  }, [activePage, sceneNames, selectedMappingTarget]);

  return (
    <div
      data-testid="live-control-view"
      className="flex-1 min-h-0 overflow-hidden bg-void p-2 flex flex-col gap-2 w-full"
    >
      {/* Full-Viewport Resizable & Collapsible 2-Column Console */}
      <div className="flex flex-col lg:flex-row gap-2 flex-1 min-h-0 w-full overflow-hidden">
        {/* Left Column: Unified Live Grid Pages + Collapsible 2D Stage Preview */}
        <div className="flex-1 flex flex-col gap-1.5 min-w-0 min-h-0 overflow-hidden">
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
            {/* Unified Header: [Page 1] [Page 2] [+] | [Color Mix] [Cue List]  ---  Zoom | Edit | Keys | MIDI | Save Look | Stop All | Sidebar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-steel/60 pb-2 shrink-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <div
                  role="tablist"
                  aria-label="Live Grid Pages"
                  className="h-7 inline-flex items-center gap-0.5 rounded border border-steel bg-ink px-0.5 font-mono text-[10px]"
                >
                  {pages.map((p) => {
                    const tabKey = `tab:${p.id}`;
                    const selected = effectiveMainTab === tabKey;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        role="tab"
                        data-testid={`live-view-tab-custom-${p.id}`}
                        aria-selected={selected}
                        title="Right-click to Pop Out, Rename, Duplicate, or Delete Page"
                        onClick={(e) => {
                          e.currentTarget.blur();
                          setLiveMainTab(tabKey);
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setTabContextMenu({
                            tabKey,
                            x: e.clientX,
                            y: e.clientY,
                          });
                        }}
                        className={`h-5 inline-flex items-center justify-center px-2.5 rounded font-semibold uppercase tracking-wider transition-colors ${
                          selected
                            ? "bg-ember text-void"
                            : "text-mist hover:text-frost"
                        }`}
                      >
                        {p.name}
                      </button>
                    );
                  })}
                </div>

                {!fohShowLock && (
                  <button
                    type="button"
                    data-testid="live-new-custom-tab-btn"
                    title="Add empty Live Page"
                    onClick={() => {
                      const run = async () => {
                        if (isSeededVirtual) await ensurePersistedPages();
                        const count = pages.length + 1;
                        const id = `page_${Date.now()}_${count}`;
                        await upsertLiveTab({
                          id,
                          name: `Page ${count}`,
                          color: null,
                          auto_append_scenes: false,
                          sections: [],
                          items: [],
                        });
                        setLiveMainTab(`tab:${id}`);
                        setEditMode(true);
                      };
                      void run();
                    }}
                    className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-ink text-mist hover:border-ember hover:text-frost"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                )}

                <span className="text-steel/80 select-none">|</span>

                <div
                  role="tablist"
                  aria-label="Live Console Tools"
                  className="h-7 inline-flex items-center gap-0.5 rounded border border-steel bg-ink px-0.5 font-mono text-[10px]"
                >
                  {(
                    [
                      { id: "color_mix", label: "Color Mix" },
                      { id: "cue_list", label: "Cue List" },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      role="tab"
                      data-testid={`live-view-tab-${t.id}`}
                      aria-selected={effectiveMainTab === t.id}
                      title="Right-click to Pop Out into a separate window"
                      onClick={(e) => {
                        e.currentTarget.blur();
                        setLiveMainTab(t.id);
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setTabContextMenu({
                          tabKey: t.id,
                          x: e.clientX,
                          y: e.clientY,
                        });
                      }}
                      className={`h-5 inline-flex items-center justify-center px-2.5 rounded font-semibold uppercase tracking-wider transition-colors ${
                        effectiveMainTab === t.id
                          ? "bg-ember text-void"
                          : "text-fog hover:text-frost"
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                <HelpLink topic="liveControl" />
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {/* Daslight-style Grid Zoom Control + Edit Mode Toggle on Grid Pages */}
                {activePage && (
                  <>
                    <div
                      data-testid="live-grid-zoom-control"
                      className="h-7 inline-flex items-center gap-1 rounded border border-steel bg-ink px-1.5 font-mono text-[10px]"
                    >
                      <button
                        type="button"
                        data-testid="live-grid-zoom-reset-btn"
                        title="Reset zoom to 100%"
                        onClick={() =>
                          updateLiveLayout((prev) => ({ ...prev, gridZoom: 1 }))
                        }
                        className="h-5 w-5 inline-flex items-center justify-center rounded text-fog hover:text-frost"
                      >
                        <RotateCcw className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        data-testid="live-grid-zoom-out-btn"
                        aria-label="Zoom Out Grid"
                        onClick={() =>
                          updateLiveLayout((prev) => ({
                            ...prev,
                            gridZoom: clampZoom(prev.gridZoom - 0.1),
                          }))
                        }
                        className="h-5 w-5 inline-flex items-center justify-center rounded text-mist hover:text-frost"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <div className="w-24">
                        <NumericSlider
                          value={liveLayout.gridZoom}
                          defaultValue={1}
                          min={LIVE_GRID_MIN_ZOOM}
                          max={LIVE_GRID_MAX_ZOOM}
                          step={0.05}
                          displayMultiplier={100}
                          precision={0}
                          unit="%"
                          ariaLabel="Live Grid Zoom"
                          sliderTestId="live-grid-zoom-slider"
                          sliderClassName="w-14"
                          inputClassName="w-9 h-5 text-[10px]"
                          onChange={(z) =>
                            updateLiveLayout((prev) => ({
                              ...prev,
                              gridZoom: clampZoom(z),
                            }))
                          }
                        />
                      </div>
                      <button
                        type="button"
                        data-testid="live-grid-zoom-in-btn"
                        aria-label="Zoom In Grid"
                        onClick={() =>
                          updateLiveLayout((prev) => ({
                            ...prev,
                            gridZoom: clampZoom(prev.gridZoom + 0.1),
                          }))
                        }
                        className="h-5 w-5 inline-flex items-center justify-center rounded text-mist hover:text-frost"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>

                    <button
                      type="button"
                      data-testid="live-grid-edit-toggle-btn"
                      disabled={fohShowLock}
                      aria-pressed={editMode}
                      onClick={() => {
                        const next = !editMode;
                        setEditMode(next);
                        if (next) {
                          setMappingOverlayMode("off");
                          setSelectedMappingTarget(null);
                          setSurfaceMidiLearn(false);
                          void setMidiLearnTarget(null);
                        }
                      }}
                      className={`h-7 px-2.5 rounded border font-mono text-[10px] font-semibold uppercase inline-flex items-center gap-1 transition-colors disabled:opacity-40 ${
                        editMode
                          ? "bg-ember border-frost text-void"
                          : "bg-ink border-steel text-mist hover:border-ember hover:text-frost"
                      }`}
                    >
                      <Pencil className="w-3 h-3" />
                      <span>{editMode ? "Done" : "Edit"}</span>
                    </button>
                  </>
                )}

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
                      setEditMode(false);
                      setSurfaceMidiLearn(false);
                      void setMidiLearnTarget(null);
                    } else {
                      setSelectedMappingTarget(null);
                    }
                    setMappingOverlayMode(next);
                  }}
                  title="Click any Scene tile, then press a keyboard key to bind it on this page"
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
                      setEditMode(false);
                      setMappingOverlayMode("off");
                      setSelectedMappingTarget(null);
                      setIoTab("midi");
                    } else {
                      void setMidiLearnTarget(null);
                    }
                  }}
                  title="Click any Scene tile, Live Fader, Tap Tempo, or Speed control, then move a MIDI control"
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
                      : "Collapse Right Sidebar for Full-Screen Live Grid"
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
                    ? selectedKeyTargetLabel
                      ? `Press a keyboard key to bind "${selectedKeyTargetLabel}" (Esc to cancel)…`
                      : "KEY MAP ACTIVE: Click any Scene tile, then press a keyboard key."
                    : midiLearnTarget
                      ? `Listening for MIDI input → ${formatMidiTargetLabel(midiLearnTarget, sceneNames, groupNames, hazerNames, faderNames)}`
                      : "MIDI MAP ACTIVE: Click any Scene tile, Fader, Tap Tempo, or Speed control to bind."}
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

            {effectiveMainTab === "color_mix" ? (
              <LiveColorMixPanel
                keyMappingActive={mappingOverlayMode === "key"}
                selectedMappingTarget={selectedMappingTarget}
                onSelectKeyTarget={(target) => setSelectedMappingTarget(target)}
                keyBindings={keyBindings}
              />
            ) : effectiveMainTab === "cue_list" ? (
              <LiveCueListPanel
                keyMappingActive={mappingOverlayMode === "key"}
                midiMappingActive={surfaceMidiLearn}
                selectedMappingTarget={selectedMappingTarget}
                midiLearnTarget={midiLearnTarget}
                onSelectKeyTarget={(target) => setSelectedMappingTarget(target)}
                onSelectMidiTarget={(target) => void setMidiLearnTarget(target)}
                keyBindings={keyBindings}
                spaceGoActive={effectiveMainTab === "cue_list"}
              />
            ) : activePage ? (
              <LiveGridPageView
                page={activePage}
                allPages={pages}
                zoom={liveLayout.gridZoom}
                editMode={editMode}
                fohShowLock={fohShowLock}
                keyMappingActive={mappingOverlayMode === "key"}
                midiMappingActive={surfaceMidiLearn}
                onChangeZoom={(nextZoom) =>
                  updateLiveLayout((prev) => ({
                    ...prev,
                    gridZoom: clampZoom(nextZoom),
                  }))
                }
                onToggleEditMode={(next) => {
                  setEditMode(next);
                  if (next) {
                    setMappingOverlayMode("off");
                    setSelectedMappingTarget(null);
                    setSurfaceMidiLearn(false);
                    void setMidiLearnTarget(null);
                  }
                }}
                onCommitPage={(nextPage) => void commitPage(nextPage)}
                onSendItemToPage={(targetPageId, item) =>
                  void handleSendItemToPage(targetPageId, item)
                }
                onRequestNewFaderAt={(cell) => {
                  setEditingFader(null);
                  setPendingFaderCell(cell);
                  setFaderModalOpen(true);
                }}
                onEditFaderDef={(fader) => {
                  setEditingFader(fader);
                  setPendingFaderCell(null);
                  setFaderModalOpen(true);
                }}
                onPopOutPage={() => {
                  const { panelId, title } = resolveLivePopoutSpec(
                    `tab:${activePage.id}`,
                    pages,
                  );
                  void openPopoutWindow(panelId, title);
                }}
              />
            ) : null}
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
                  title="Detach Live 2D Stage Preview into a Pop-Out window"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    void openPopoutWindow(
                      "stage_2d",
                      "2D Stage Preview",
                      1040,
                      680,
                    );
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
                      {tapSyncMode === "sync_tap"
                        ? "SYNC TAP (BEAT 1)"
                        : "TAP TEMPO"}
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
                          !speedFrozen &&
                          Math.abs(speedMultiplier - mult) < 0.01;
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

                {/* Auto-Pilot Player */}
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

                  {ioTab === "midi" && (
                    <LiveMidiPanel
                      sceneNames={sceneNames}
                      groupNames={groupNames}
                      hazerNames={hazerNames}
                      faderNames={faderNames}
                    />
                  )}
                  {ioTab === "sync" && <LiveExternalSyncPanel />}
                  {ioTab === "hazer" && <HazerSafetyPanel />}
                  {ioTab === "moving_heads" && hasMovingHeadContext && (
                    <MovingHeadControlPanel mode="live" />
                  )}
                </section>
              </div>
            </ScrollArea>
          </>
        )}
      </div>

      <LiveWorkspaceMenus
        fohShowLock={fohShowLock}
        pages={pages}
        isSeededVirtual={isSeededVirtual}
        liveMainTab={effectiveMainTab}
        setLiveMainTab={setLiveMainTab}
        tabContextMenu={tabContextMenu}
        setTabContextMenu={setTabContextMenu}
        onEnsurePersistedPages={ensurePersistedPages}
      />

      <LiveFaderModal
        open={faderModalOpen}
        editingFader={editingFader}
        onClose={() => {
          setFaderModalOpen(false);
          setPendingFaderCell(null);
        }}
        onSaved={(savedFader) => {
          if (editingFader || !activePage) return;
          const alreadyOnPage = activePage.items.some(
            (it) =>
              getEffectiveTileKind(it) === "fader" &&
              it.fader_id === savedFader.id,
          );
          if (alreadyOnPage) return;
          const targetCell =
            pendingFaderCell ?? findNextFreeSlot(activePage.items, 1, 4);
          const check = resolveDropPlacement(
            activePage.items,
            null,
            targetCell.col,
            targetCell.row,
            1,
            4,
          );
          const slot = check.valid
            ? { col: check.col, row: check.row }
            : findNextFreeSlot(activePage.items, 1, 4);
          const tile = createFaderTile(savedFader.id, slot.col, slot.row);
          void commitPage({
            ...activePage,
            items: [...activePage.items, tile],
          });
        }}
      />

      <SaveLookModal
        open={saveLookOpen}
        onClose={() => setSaveLookOpen(false)}
        activePageName={activePage?.name}
        onPlaceOnPage={
          activePage
            ? (sceneId) => {
                // Re-read latest store state because upsertScene may have already auto-appended to Page 1
                const latest = useTaktStore.getState().showState;
                const { pages: latestPages } = getEffectiveLivePages(latest);
                const latestActive =
                  latestPages.find((p) => p.id === activePage.id) ?? activePage;
                const already = latestActive.items.some(
                  (it) =>
                    getEffectiveTileKind(it) === "scene" &&
                    it.scene_id === sceneId,
                );
                if (already) return;
                const slot = findNextFreeSlot(latestActive.items, 3, 2);
                void upsertLiveTab({
                  ...latestActive,
                  items: [
                    ...latestActive.items,
                    createSceneTile(sceneId, slot.col, slot.row),
                  ],
                });
              }
            : undefined
        }
      />
    </div>
  );
}
