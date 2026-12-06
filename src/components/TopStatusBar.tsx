import {
  Archive,
  Camera,
  ChevronDown,
  ChevronRight,
  Cpu,
  FilePlus,
  FolderOpen,
  History,
  Keyboard,
  LayoutGrid,
  Lock,
  Network,
  PackageOpen,
  Plug,
  Power,
  Redo2,
  RotateCcw,
  Save,
  ShieldAlert,
  Sparkles,
  Square,
  Undo2,
  Wrench,
  XCircle,
} from "lucide-react";
import { type ChangeEvent, memo, useEffect, useRef, useState } from "react";
import pkg from "../../package.json";
import {
  type EnergyTier,
  formatEnergyTierShortLabel,
  SPEED_MULTIPLIER_PRESETS,
} from "../lib/liveControlLogic";
import { useLiveBeatPhase } from "../lib/useLiveBeatPhase";
import {
  AdapterSelection,
  isTauriEnvironment,
  useTaktStore,
} from "../store/useTaktStore";
import { HelpTooltip } from "./HelpTooltip";
import { NumericSlider } from "./NumericSlider";

function selectionToKey(sel: AdapterSelection): string {
  if (sel.mode === "auto") return "auto";
  if (sel.mode === "offline") return "offline";
  return `named::${sel.name}::${sel.subnet_cidr}`;
}

function keyToSelection(key: string): AdapterSelection {
  if (key === "auto") return { mode: "auto" };
  if (key === "offline") return { mode: "offline" };
  const [, name = "", subnet_cidr = ""] = key.split("::");
  return { mode: "named", name, subnet_cidr };
}

const EngineTelemetryPill = memo(function EngineTelemetryPill({
  onlineNodeCount,
  discoveryAvailable,
  isOffline,
  onOpenMonitor,
}: {
  onlineNodeCount: number;
  discoveryAvailable: boolean;
  isOffline: boolean;
  onOpenMonitor: () => void;
}) {
  const telemetry = useTaktStore((s) => s.telemetry);
  const jitterSamplesUs = useTaktStore((s) => s.jitterSamplesUs);

  const meanMs = (telemetry.meanUs / 1000).toFixed(2);
  const p99Ms = (telemetry.p99JitterUs / 1000).toFixed(2);
  const hz =
    telemetry.meanUs > 0
      ? (1_000_000 / telemetry.meanUs).toFixed(1)
      : "44.0";
  const recentDrops = jitterSamplesUs.filter((dt) => dt > 34_090.5).length;
  const timingHealthy =
    jitterSamplesUs.length > 0 ? recentDrops === 0 : telemetry.droppedFrames === 0;

  return (
    <HelpTooltip
      text={`${hz} Hz | ${meanMs} ms ± ${p99Ms} ms · ${
        discoveryAvailable && !isOffline
          ? `ArtPoll nodes: ${onlineNodeCount}`
          : "ArtPoll discovery offline"
      }. Click to open DMX Monitor.`}
    >
      <button
        type="button"
        data-testid="topbar-telemetry-pill"
        onClick={onOpenMonitor}
        className={`flex items-center gap-1.5 px-2 py-1 rounded-md border font-mono text-[11px] transition-colors ${
          timingHealthy
            ? "bg-pitch border-pine/70 text-mist hover:border-pine"
            : "bg-pitch border-signal text-frost"
        }`}
      >
        <span
          className={`w-1.5 h-1.5 rounded-full ${
            timingHealthy ? "bg-pine" : "bg-signal animate-pulse"
          }`}
        />
        <span>{hz} Hz</span>
        <span className="text-fog">·</span>
        <span className="text-fog">NODES: {onlineNodeCount}</span>
      </button>
    </HelpTooltip>
  );
});

export function TopStatusBar() {
  const parkedChannels = useTaktStore((s) => s.parkedChannels);
  const blackout = useTaktStore((s) => s.blackout);
  const grandMaster = useTaktStore((s) => s.grandMaster);
  const interfaces = useTaktStore((s) => s.interfaces);
  const adapterSelection = useTaktStore((s) => s.adapterSelection);
  const isOffline = useTaktStore((s) => s.isOffline);
  const lastNetworkError = useTaktStore((s) => s.lastNetworkError);
  const outputEnabled = useTaktStore((s) => s.outputEnabled);
  const discoveryAvailable = useTaktStore((s) => s.discoveryAvailable);
  const activeInterface = useTaktStore((s) => s.activeInterface);
  const discoveredNodes = useTaktStore((s) => s.discoveredNodes);
  const isDirty = useTaktStore((s) => s.isDirty);
  const autosaveEnabled = useTaktStore((s) => s.autosaveEnabled);
  const recentProjects = useTaktStore((s) => s.recentProjects);
  const studioLayout = useTaktStore((s) => s.studioLayout);
  const liveBpm = useTaktStore((s) => s.liveBpm);
  const tapSyncMode = useTaktStore((s) => s.tapSyncMode);
  const speedMultiplier = useTaktStore((s) => s.speedMultiplier);
  const speedFrozen = useTaktStore((s) => s.speedFrozen);
  const { barBeat, beatPhase } = useLiveBeatPhase();
  const [bpmDraft, setBpmDraft] = useState<string>(String(Math.round(liveBpm * 10) / 10));
  const [bpmEditing, setBpmEditing] = useState(false);

  useEffect(() => {
    if (!bpmEditing) {
      setBpmDraft(String(Math.round(liveBpm * 10) / 10));
    }
  }, [liveBpm, bpmEditing]);

  const commitTopBpmDraft = () => {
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
  const mappingOverlayMode = useTaktStore((s) => s.mappingOverlayMode);
  const canUndo = useTaktStore((s) => s.canUndo);
  const canRedo = useTaktStore((s) => s.canRedo);
  const autopilotStatus = useTaktStore((s) => s.autopilotStatus);
  const localApiStatus = useTaktStore((s) => s.localApiStatus);

  const setActiveTab = useTaktStore((s) => s.setActiveTab);
  const setAutomationModalOpen = useTaktStore((s) => s.setAutomationModalOpen);
  const exportShowBundle = useTaktStore((s) => s.exportShowBundle);
  const importShowBundle = useTaktStore((s) => s.importShowBundle);
  const configureEnergyAutoPilot = useTaktStore(
    (s) => s.configureEnergyAutoPilot,
  );
  const setBlackout = useTaktStore((s) => s.setBlackout);
  const setGrandMaster = useTaktStore((s) => s.setGrandMaster);
  const setNetworkAdapter = useTaktStore((s) => s.setNetworkAdapter);
  const setOutputEnabled = useTaktStore((s) => s.setOutputEnabled);
  const setAutosaveEnabled = useTaktStore((s) => s.setAutosaveEnabled);
  const setLiveBpm = useTaktStore((s) => s.setLiveBpm);
  const tapTempo = useTaktStore((s) => s.tapTempo);
  const setTapSyncMode = useTaktStore((s) => s.setTapSyncMode);
  const setSpeedMultiplier = useTaktStore((s) => s.setSpeedMultiplier);
  const setSpeedFrozen = useTaktStore((s) => s.setSpeedFrozen);
  const releaseAllScenes = useTaktStore((s) => s.releaseAllScenes);
  const setMappingOverlayMode = useTaktStore((s) => s.setMappingOverlayMode);
  const captureLiveSnapshotToScene = useTaktStore(
    (s) => s.captureLiveSnapshotToScene,
  );
  const undoShow = useTaktStore((s) => s.undoShow);
  const redoShow = useTaktStore((s) => s.redoShow);
  const requestProjectAction = useTaktStore((s) => s.requestProjectAction);
  const saveProjectToFile = useTaktStore((s) => s.saveProjectToFile);
  const saveProjectAsFile = useTaktStore((s) => s.saveProjectAsFile);
  const importShowXml = useTaktStore((s) => s.importShowXml);
  const setStudioLayout = useTaktStore((s) => s.setStudioLayout);
  const resetStudioLayout = useTaktStore((s) => s.resetStudioLayout);

  const openFileInputRef = useRef<HTMLInputElement | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const [openMenu, setOpenMenu] = useState<"file" | "view" | null>(null);
  const [recentSubmenuOpen, setRecentSubmenuOpen] = useState(false);

  const handleOpenProject = async () => {
    setOpenMenu(null);
    await requestProjectAction({ type: "open_project" });
  };

  const handleSaveProject = async () => {
    setOpenMenu(null);
    await saveProjectToFile();
  };

  const handleOpenProjectFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const content = await file.text();
      await importShowXml(content);
    } catch (err) {
      const msg =
        typeof err === "string"
          ? err
          : err instanceof Error
            ? err.message
            : "Failed to import .takt.xml show";
      useTaktStore.setState({ patchToast: `Failed to open project: ${msg}` });
    } finally {
      e.target.value = "";
    }
  };

  useEffect(() => {
    const onFallbackOpen = () => {
      openFileInputRef.current?.click();
    };
    window.addEventListener("takt:open-file-fallback", onFallbackOpen);
    return () =>
      window.removeEventListener("takt:open-file-fallback", onFallbackOpen);
  }, []);

  useEffect(() => {
    if (!openMenu) {
      setRecentSubmenuOpen(false);
      return;
    }
    const onPointerDown = (e: MouseEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(e.target as Node)
      ) {
        setOpenMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenu(null);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [openMenu]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === "s" && e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        setOpenMenu(null);
        void saveProjectAsFile();
      } else if (key === "s") {
        e.preventDefault();
        e.stopPropagation();
        setOpenMenu(null);
        void saveProjectToFile();
      } else if (key === "o") {
        e.preventDefault();
        e.stopPropagation();
        setOpenMenu(null);
        void requestProjectAction({ type: "open_project" });
      } else if (key === "n") {
        e.preventDefault();
        e.stopPropagation();
        setOpenMenu(null);
        void requestProjectAction({ type: "new_project" });
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [requestProjectAction, saveProjectAsFile, saveProjectToFile]);

  const parkedCount = Object.keys(parkedChannels).length;
  const onlineNodeCount = discoveredNodes.filter((n) => n.online).length;
  const lastRecent = recentProjects[0] ?? null;

  return (
    <header className="shrink-0 bg-slate-dark border-b border-steel px-3 py-1.5 flex flex-wrap items-center justify-between gap-2">
      {/* Brand + App Menus + Frame Timing Telemetry */}
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-1.5 h-6 rounded-full bg-ember" />
          <span className="font-sans font-semibold text-base tracking-wide text-mist">
            TAKTLIGHT
          </span>
          <span
            data-testid="app-version-badge"
            className="font-mono text-[10px] text-fog/80 tracking-tight self-end pb-0.5"
          >
            v{pkg.version}
          </span>
        </div>

        {/* File / View Application Menus */}
        <div ref={menuContainerRef} className="relative flex items-center gap-1">
          <div className="relative">
            <button
              type="button"
              data-testid="menu-file-btn"
              aria-expanded={openMenu === "file"}
              onClick={() =>
                setOpenMenu((cur) => (cur === "file" ? null : "file"))
              }
              className={`flex items-center gap-1 px-2 py-1 rounded-md border font-mono text-xs transition-colors ${
                openMenu === "file"
                  ? "bg-slate border-ember text-frost"
                  : "bg-ink border-steel text-mist hover:border-fog"
              }`}
            >
              <span>File</span>
              <ChevronDown className="w-3 h-3 text-fog" />
            </button>

            {openMenu === "file" && (
              <div
                role="menu"
                data-testid="menu-file-dropdown"
                className="absolute left-0 top-full mt-1 z-50 min-w-[230px] rounded-md border border-steel bg-slate-dark py-1 shadow-2xl font-mono text-xs flex flex-col"
              >
                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-file-new"
                  onClick={() => {
                    setOpenMenu(null);
                    void requestProjectAction({ type: "new_project" });
                  }}
                  className="px-3 py-1.5 text-left text-mist hover:bg-ink hover:text-frost flex items-center justify-between gap-3"
                >
                  <span className="flex items-center gap-2">
                    <FilePlus className="w-3.5 h-3.5 text-ember" />
                    <span>New Project</span>
                  </span>
                  <span className="text-[10px] text-fog">Ctrl+N</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-file-open"
                  onClick={() => void handleOpenProject()}
                  className="px-3 py-1.5 text-left text-mist hover:bg-ink hover:text-frost flex items-center justify-between gap-3"
                >
                  <span className="flex items-center gap-2">
                    <FolderOpen className="w-3.5 h-3.5 text-cobalt" />
                    <span>Open Project...</span>
                  </span>
                  <span className="text-[10px] text-fog">Ctrl+O</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-file-open-last"
                  disabled={!lastRecent}
                  onClick={() => {
                    if (!lastRecent) return;
                    setOpenMenu(null);
                    void requestProjectAction({
                      type: "open_recent",
                      path: lastRecent.path,
                    });
                  }}
                  title={lastRecent ? lastRecent.path : "No recent projects"}
                  className="px-3 py-1.5 text-left text-mist hover:bg-ink hover:text-frost disabled:opacity-40 flex items-center justify-between gap-2"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <History className="w-3.5 h-3.5 text-plum shrink-0" />
                    <span className="truncate">
                      {lastRecent
                        ? `Open Last (${lastRecent.name})`
                        : "Open Last Used"}
                    </span>
                  </span>
                </button>

                <div
                  className="relative"
                  onMouseEnter={() => setRecentSubmenuOpen(true)}
                  onMouseLeave={() => setRecentSubmenuOpen(false)}
                >
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="menu-file-recent-trigger"
                    onClick={() => setRecentSubmenuOpen((v) => !v)}
                    className="w-full px-3 py-1.5 text-left text-mist hover:bg-ink hover:text-frost flex items-center justify-between gap-2"
                  >
                    <span className="flex items-center gap-2">
                      <History className="w-3.5 h-3.5 text-fog" />
                      <span>Open Recent</span>
                    </span>
                    <ChevronRight className="w-3 h-3 text-fog" />
                  </button>

                  {recentSubmenuOpen && (
                    <div
                      data-testid="menu-file-recent-list"
                      className="absolute left-full top-0 ml-0.5 min-w-[220px] max-w-[300px] rounded-md border border-steel bg-slate-dark py-1 shadow-2xl flex flex-col"
                    >
                      {recentProjects.length === 0 ? (
                        <div className="px-3 py-1.5 text-[11px] text-fog">
                          No recent projects
                        </div>
                      ) : (
                        recentProjects.map((entry) => (
                          <button
                            key={entry.path}
                            type="button"
                            title={entry.path}
                            onClick={() => {
                              setOpenMenu(null);
                              void requestProjectAction({
                                type: "open_recent",
                                path: entry.path,
                              });
                            }}
                            className="px-3 py-1.5 text-left text-mist hover:bg-ink hover:text-frost truncate"
                          >
                            {entry.name}
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>

                <div className="my-1 border-t border-steel/70" />

                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-file-save"
                  onClick={() => void handleSaveProject()}
                  className="px-3 py-1.5 text-left text-mist hover:bg-ink hover:text-frost flex items-center justify-between gap-3"
                >
                  <span className="flex items-center gap-2">
                    <Save className="w-3.5 h-3.5 text-ember" />
                    <span>Save{isDirty ? " *" : ""}</span>
                  </span>
                  <span className="text-[10px] text-fog">Ctrl+S</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-file-save-as"
                  onClick={() => {
                    setOpenMenu(null);
                    void saveProjectAsFile();
                  }}
                  className="px-3 py-1.5 text-left text-mist hover:bg-ink hover:text-frost flex items-center justify-between gap-3"
                >
                  <span className="flex items-center gap-2">
                    <Save className="w-3.5 h-3.5 text-fog" />
                    <span>Save As...</span>
                  </span>
                  <span className="text-[10px] text-fog">Ctrl+Shift+S</span>
                </button>

                <div className="my-1 border-t border-steel/70" />

                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-file-export-bundle"
                  onClick={() => {
                    setOpenMenu(null);
                    void exportShowBundle();
                  }}
                  className="px-3 py-1.5 text-left text-mist hover:bg-ink hover:text-frost flex items-center gap-2"
                >
                  <Archive className="w-3.5 h-3.5 text-ember" />
                  <span>Export Bundle (.takt.zip)...</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-file-import-bundle"
                  onClick={() => {
                    setOpenMenu(null);
                    void importShowBundle();
                  }}
                  className="px-3 py-1.5 text-left text-mist hover:bg-ink hover:text-frost flex items-center gap-2"
                >
                  <PackageOpen className="w-3.5 h-3.5 text-cobalt" />
                  <span>Import Bundle (.takt.zip)...</span>
                </button>

                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={autosaveEnabled}
                  data-testid="menu-file-autosave-toggle"
                  onClick={() => {
                    void setAutosaveEnabled(!autosaveEnabled);
                  }}
                  className="px-3 py-1.5 text-left text-mist hover:bg-ink hover:text-frost flex items-center justify-between gap-3"
                >
                  <span className="flex items-center gap-2">
                    <History className="w-3.5 h-3.5 text-fog" />
                    <span>Autosave</span>
                  </span>
                  <span
                    className={`text-[10px] font-semibold ${
                      autosaveEnabled ? "text-pine" : "text-fog"
                    }`}
                  >
                    {autosaveEnabled ? "ON" : "OFF"}
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-file-close"
                  onClick={() => {
                    setOpenMenu(null);
                    void requestProjectAction({ type: "close_project" });
                  }}
                  className="px-3 py-1.5 text-left text-mist hover:bg-ink hover:text-frost flex items-center gap-2"
                >
                  <XCircle className="w-3.5 h-3.5 text-fog" />
                  <span>Close Project</span>
                </button>

                {isTauriEnvironment() && (
                  <>
                    <div className="my-1 border-t border-steel/70" />
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="menu-file-exit"
                      onClick={() => {
                        setOpenMenu(null);
                        void requestProjectAction({ type: "close_window" });
                      }}
                      className="px-3 py-1.5 text-left text-signal hover:bg-ink flex items-center gap-2"
                    >
                      <Power className="w-3.5 h-3.5" />
                      <span>Exit</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="relative">
            <button
              type="button"
              data-testid="menu-view-btn"
              aria-expanded={openMenu === "view"}
              onClick={() =>
                setOpenMenu((cur) => (cur === "view" ? null : "view"))
              }
              className={`flex items-center gap-1 px-2 py-1 rounded-md border font-mono text-xs transition-colors ${
                openMenu === "view"
                  ? "bg-slate border-ember text-frost"
                  : "bg-ink border-steel text-mist hover:border-fog"
              }`}
            >
              <span>View</span>
              <ChevronDown className="w-3 h-3 text-fog" />
            </button>

            {openMenu === "view" && (
              <div
                role="menu"
                data-testid="menu-view-dropdown"
                className="absolute left-0 top-full mt-1 z-50 min-w-[220px] rounded-md border border-steel bg-slate-dark py-1 shadow-2xl font-mono text-xs flex flex-col"
              >
                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-view-toggle-inspector"
                  onClick={() => {
                    setStudioLayout({
                      showInspector: !studioLayout.showInspector,
                    });
                    setOpenMenu(null);
                  }}
                  className="px-3 py-1.5 text-left text-mist hover:bg-ink hover:text-frost flex items-center justify-between gap-2"
                >
                  <span className="flex items-center gap-2">
                    <LayoutGrid className="w-3.5 h-3.5 text-cobalt" />
                    <span>FX Inspector</span>
                  </span>
                  <span className="text-[10px] text-ember">
                    {studioLayout.showInspector ? "ON" : "OFF"}
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-view-toggle-bottom-dock"
                  onClick={() => {
                    setStudioLayout({
                      showBottomDock: !studioLayout.showBottomDock,
                    });
                    setOpenMenu(null);
                  }}
                  className="px-3 py-1.5 text-left text-mist hover:bg-ink hover:text-frost flex items-center justify-between gap-2"
                >
                  <span className="flex items-center gap-2">
                    <LayoutGrid className="w-3.5 h-3.5 text-plum" />
                    <span>2D Grid &amp; Dock</span>
                  </span>
                  <span className="text-[10px] text-ember">
                    {studioLayout.showBottomDock ? "ON" : "OFF"}
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-view-automation-api"
                  onClick={() => {
                    setOpenMenu(null);
                    setAutomationModalOpen(true);
                  }}
                  className="px-3 py-1.5 text-left text-mist hover:bg-ink hover:text-frost flex items-center justify-between gap-2"
                >
                  <span className="flex items-center gap-2">
                    <Plug className="w-3.5 h-3.5 text-ember" />
                    <span>Automation &amp; API...</span>
                  </span>
                  <span
                    className={`text-[10px] font-semibold ${
                      localApiStatus.running ? "text-pine" : "text-fog"
                    }`}
                  >
                    {localApiStatus.running ? `:${localApiStatus.port}` : "OFF"}
                  </span>
                </button>

                <div className="my-1 border-t border-steel/70" />

                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-reset-layout-btn"
                  onClick={() => {
                    resetStudioLayout();
                    setOpenMenu(null);
                  }}
                  className="px-3 py-1.5 text-left text-mist hover:bg-ink hover:text-frost flex items-center gap-2"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-ember" />
                  <span>Reset Layout</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Project Save Quick Icon Control + Hidden Fallback File Input */}
        <div className="flex items-center gap-1">
          <input
            ref={openFileInputRef}
            type="file"
            accept=".takt.xml,.xml"
            aria-label="Open Project File"
            onChange={(e) => void handleOpenProjectFile(e)}
            className="hidden"
          />
          <HelpTooltip
            text={
              isDirty
                ? "Save Project (.takt.xml) [Ctrl+S] (unsaved changes)"
                : "Save Project (.takt.xml) [Ctrl+S]"
            }
          >
            <button
              type="button"
              data-testid="topbar-save-project-btn"
              aria-label="Save Project"
              onClick={() => void handleSaveProject()}
              className={`relative p-1.5 rounded-md bg-ink border text-mist hover:border-ember hover:text-frost transition-colors ${
                isDirty ? "border-ember" : "border-steel"
              }`}
            >
              <Save className="w-3.5 h-3.5" />
              {isDirty && (
                <span
                  data-testid="topbar-unsaved-dot"
                  className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-ember"
                />
              )}
            </button>
          </HelpTooltip>
        </div>

        {/* Compact 44 Hz Telemetry & Nodes Pill (click opens DMX Monitor) */}
        {localApiStatus.running && (
          <HelpTooltip
            text={`Local API active on ${localApiStatus.base_url} (${localApiStatus.ws_clients} WS clients). Click to manage Automation, MCP & Bundles.`}
          >
            <button
              type="button"
              data-testid="topbar-local-api-pill"
              onClick={() => setAutomationModalOpen(true)}
              className="flex items-center gap-1.5 px-2 py-1 rounded-md border border-pine/70 bg-pitch text-frost font-mono text-[11px] hover:border-ember transition-colors"
            >
              <Plug className="w-3 h-3 text-pine" />
              <span>API :{localApiStatus.port}</span>
            </button>
          </HelpTooltip>
        )}
        <EngineTelemetryPill
          onlineNodeCount={onlineNodeCount}
          discoveryAvailable={discoveryAvailable}
          isOffline={isOffline}
          onOpenMonitor={() => setActiveTab("monitor")}
        />

        {/* Merged Live Tempo, Sync Tap, Speed Master, Stop All */}
        <div className="flex items-center gap-1 bg-ink border border-steel rounded-md px-1.5 py-0.5">
          <span
            data-testid="topbar-beat-led"
            title={`Beat ${barBeat + 1} / 4`}
            className={`w-2 h-2 rounded-full transition-colors ${
              beatPhase < 0.25
                ? barBeat === 0
                  ? "bg-ember shadow-[0_0_6px_#FF5500]"
                  : "bg-cobalt"
                : "bg-steel/70"
            }`}
          />
          <input
            aria-label="Live BPM"
            type="text"
            inputMode="decimal"
            value={bpmDraft}
            onFocus={(e) => {
              setBpmEditing(true);
              e.currentTarget.select();
            }}
            onChange={(e) => {
              const raw = e.target.value;
              setBpmDraft(raw);
              const parsed = Number.parseFloat(raw.trim());
              if (!Number.isNaN(parsed) && parsed >= 20 && parsed <= 300) {
                void setLiveBpm(parsed);
              }
            }}
            onBlur={commitTopBpmDraft}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                commitTopBpmDraft();
                e.currentTarget.blur();
              } else if (e.key === "Escape") {
                setBpmDraft(String(Math.round(liveBpm * 10) / 10));
                setBpmEditing(false);
                e.currentTarget.blur();
              }
            }}
            title="Live BPM (20–300, press Enter to apply)"
            className="w-12 bg-pitch border border-steel/70 rounded px-1 py-0.5 font-mono text-[11px] text-frost text-center"
          />
          <button
            type="button"
            data-testid="topbar-tap-mode-toggle"
            title="Switch between Tempo Tap (detect BPM) and Sync Tap (align phase only)"
            onClick={() =>
              void setTapSyncMode(
                tapSyncMode === "tempo_tap" ? "sync_tap" : "tempo_tap",
              )
            }
            className={`px-1 py-0.5 rounded border font-mono text-[9px] uppercase transition-colors ${
              tapSyncMode === "sync_tap"
                ? "border-ember/80 bg-ember/20 text-ember"
                : "border-steel bg-pitch text-fog hover:text-mist"
            }`}
          >
            {tapSyncMode === "sync_tap" ? "SYNC" : "BPM"}
          </button>
          <button
            type="button"
            data-testid="topbar-tap-btn"
            onClick={() => void tapTempo()}
            title={
              tapSyncMode === "sync_tap"
                ? "Sync Tap (align beat phase without changing BPM)"
                : "Tap Tempo"
            }
            className={`px-1.5 py-0.5 rounded border font-mono text-[10px] font-medium text-frost transition-colors ${
              tapSyncMode === "sync_tap"
                ? "border-ember/70 bg-ember/20 hover:bg-ember/35"
                : "border-cobalt/70 bg-cobalt/20 hover:bg-cobalt/35"
            }`}
          >
            {tapSyncMode === "sync_tap" ? "Sync Tap" : "Tap Tempo"}
          </button>
          <select
            aria-label="Busking Speed Multiplier"
            data-testid="topbar-speed-multiplier"
            value={speedFrozen ? "freeze" : String(speedMultiplier)}
            onChange={(e) => {
              if (e.target.value === "freeze") {
                void setSpeedFrozen(true);
              } else {
                const parsed = Number(e.target.value);
                if (!Number.isNaN(parsed)) {
                  void setSpeedMultiplier(parsed);
                }
              }
            }}
            title="Global FX Speed Master Multiplier"
            className="bg-pitch border border-steel/70 rounded px-1 py-0.5 font-mono text-[10px] text-frost cursor-pointer"
          >
            {SPEED_MULTIPLIER_PRESETS.map((m) => (
              <option key={m} value={String(m)} className="bg-slate-dark">
                {m}x
              </option>
            ))}
            <option value="freeze" className="bg-slate-dark">
              FRZ
            </option>
          </select>
          <button
            type="button"
            aria-label="Release All Scenes"
            title="Stop All Active Scenes"
            onClick={() => void releaseAllScenes()}
            className="p-1 rounded border border-signal/70 bg-signal/15 hover:bg-signal/30 text-frost transition-colors"
          >
            <Square className="w-3 h-3 text-signal" />
          </button>
        </div>

        {/* 1-Click Zero-Touch Energy Auto-Pilot Toggle */}
        {(() => {
          const tierBadgeClass: Record<EnergyTier, string> = {
            silence: "bg-pitch border-steel text-mist",
            low: "bg-cobalt/25 border-cobalt text-frost",
            medium: "bg-plum/25 border-plum text-frost",
            high: "bg-ember/25 border-ember text-frost",
          };
          const activeClass = autopilotStatus.paused_by_manual
            ? "bg-plum/30 border-plum text-frost"
            : tierBadgeClass[autopilotStatus.effective_tier];
          return (
            <HelpTooltip text="1-click zero-touch Energy Auto-Pilot: starts live audio capture, PLL beat sync, and automated scene & color lighting across all tiers.">
              <button
                type="button"
                data-testid="topbar-autopilot-toggle"
                aria-pressed={autopilotStatus.enabled}
                onClick={() =>
                  void configureEnergyAutoPilot({
                    enabled: !autopilotStatus.enabled,
                    resume_if_paused: true,
                  })
                }
                className={`flex items-center gap-1.5 px-2 py-1 rounded-md border font-mono text-[11px] font-semibold transition-colors ${
                  autopilotStatus.enabled
                    ? activeClass
                    : "bg-ink border-steel text-mist hover:border-ember"
                }`}
              >
                <Sparkles
                  className={`w-3 h-3 ${
                    autopilotStatus.enabled ? "text-frost" : "text-ember"
                  }`}
                />
                <span>
                  {autopilotStatus.enabled
                    ? autopilotStatus.paused_by_manual
                      ? "AUTO · PAUSED"
                      : `AUTO · ${formatEnergyTierShortLabel(autopilotStatus.effective_tier).toUpperCase()}`
                    : "AUTO"}
                </span>
              </button>
            </HelpTooltip>
          );
        })()}

        <details className="relative">
          <summary className="list-none cursor-pointer flex items-center gap-1 px-2 py-1 rounded-md border border-steel bg-ink hover:border-cobalt font-mono text-[11px] text-mist">
            <Wrench className="w-3 h-3 text-cobalt" />
            <span>Tools &amp; Map ▾</span>
          </summary>
          <div className="absolute left-0 mt-1 z-50 bg-slate-dark border border-steel rounded p-2 shadow-xl flex flex-col gap-1.5 min-w-[180px]">
            <button
              type="button"
              data-testid="toggle-key-map-overlay"
              aria-pressed={mappingOverlayMode === "key"}
              onClick={() =>
                setMappingOverlayMode(
                  mappingOverlayMode === "key" ? "off" : "key",
                )
              }
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded border font-mono text-[11px] transition-colors ${
                mappingOverlayMode === "key"
                  ? "bg-signal/30 border-signal text-frost font-semibold"
                  : "bg-ink border-steel text-fog hover:text-mist"
              }`}
            >
              <Keyboard className="w-3.5 h-3.5" />
              <span>KEY MAP</span>
            </button>
            <button
              type="button"
              data-testid="toggle-midi-map-overlay"
              aria-pressed={mappingOverlayMode === "midi"}
              onClick={() =>
                setMappingOverlayMode(
                  mappingOverlayMode === "midi" ? "off" : "midi",
                )
              }
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded border font-mono text-[11px] transition-colors ${
                mappingOverlayMode === "midi"
                  ? "bg-plum/30 border-plum text-frost font-semibold"
                  : "bg-ink border-steel text-fog hover:text-mist"
              }`}
            >
              <span>MIDI MAP</span>
            </button>
            <button
              type="button"
              data-testid="snapshot-live-scene-btn"
              onClick={() => void captureLiveSnapshotToScene()}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded border border-cobalt bg-cobalt/20 hover:bg-cobalt/35 font-mono text-[11px] text-frost transition-colors"
              title="Capture active live output into a new Scene"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>Snapshot Live Output</span>
            </button>
          </div>
        </details>

        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={!canUndo}
            onClick={() => void undoShow()}
            aria-label="Undo"
            title="Undo (Ctrl+Z)"
            className="p-1.5 rounded-md border border-steel bg-ink text-mist hover:border-ember disabled:opacity-40"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={() => void redoShow()}
            aria-label="Redo"
            title="Redo (Ctrl+Y)"
            className="p-1.5 rounded-md border border-steel bg-ink text-mist hover:border-ember disabled:opacity-40"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Active Warning Badges */}
        {parkedCount > 0 && (
          <div
            data-testid="topbar-park-override-badge"
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-signal/20 border border-signal text-frost font-mono text-xs font-medium"
          >
            <Lock className="w-3.5 h-3.5 text-signal" />
            <span>PARK OVERRIDE: {parkedCount} CH</span>
          </div>
        )}

        {blackout && (
          <div
            data-testid="topbar-blackout-badge"
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-signal text-frost font-mono text-xs font-semibold"
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>BLACKOUT ACTIVE</span>
          </div>
        )}
      </div>

      {/* Network Adapter, Histogram Toggle, Grand Master & Blackout */}
      <div className="flex flex-wrap items-center gap-3">
        {/* NIC / Offline Selector */}
        <div className="flex items-center gap-2 bg-ink border border-steel rounded-md px-2.5 py-1">
          <Network className="w-3.5 h-3.5 text-fog" />
          <select
            aria-label="Network Output Adapter"
            value={selectionToKey(adapterSelection)}
            onChange={(e) => {
              void setNetworkAdapter(keyToSelection(e.target.value));
            }}
            className="bg-transparent text-mist font-mono text-xs focus:outline-none cursor-pointer"
          >
            <option value="auto" className="bg-slate-dark text-mist">
              Auto Interface
            </option>
            <option value="offline" className="bg-slate-dark text-mist">
              Offline Loopback
            </option>
            {interfaces.map((iface) => (
              <option
                key={`${iface.name}:${iface.ipv4}`}
                value={`named::${iface.name}::${iface.subnet_cidr}`}
                className="bg-slate-dark text-mist"
              >
                {iface.name} ({iface.ipv4})
              </option>
            ))}
          </select>

          <HelpTooltip
            text={
              lastNetworkError
                ? `Network error: ${lastNetworkError}`
                : !outputEnabled
                  ? "Art-Net / sACN DMX transmission is currently paused."
                  : isOffline
                    ? "Running in offline loopback mode (no packets transmitted)."
                    : `Transmitting DMX via ${activeInterface ? `${activeInterface.name} (${activeInterface.ipv4})` : "selected adapter"}.`
            }
          >
            <span
              data-testid="network-status-badge"
              className={`font-mono text-[10px] uppercase px-1.5 py-0.5 rounded ${
                lastNetworkError && isOffline
                  ? "bg-signal/20 text-signal border border-signal"
                  : isOffline || !outputEnabled
                    ? "bg-slate text-fog border border-steel"
                    : "bg-pine/25 text-mist border border-pine"
              }`}
            >
              {!outputEnabled
                ? "TX OFF"
                : isOffline
                  ? lastNetworkError
                    ? "NET ERR"
                    : "OFFLINE"
                  : activeInterface
                    ? activeInterface.ipv4
                    : "LIVE"}
            </span>
          </HelpTooltip>

          <button
            type="button"
            data-testid="toggle-network-output-btn"
            aria-label={outputEnabled ? "Stop Network Output" : "Start Network Output"}
            aria-pressed={outputEnabled}
            title={
              outputEnabled
                ? "Stop Art-Net / sACN Network Output"
                : "Start Art-Net / sACN Network Output"
            }
            onClick={() => void setOutputEnabled(!outputEnabled)}
            className={`p-1 rounded border transition-colors ${
              outputEnabled
                ? "bg-pine/25 border-pine text-frost hover:bg-pine/40"
                : "bg-pitch border-steel text-fog hover:border-ember hover:text-mist"
            }`}
          >
            <Power className="w-3 h-3" />
          </button>
        </div>

        {/* Grand Master */}
        <HelpTooltip
          testId="topbar-gm-help"
          text="Grand Master (GM): scales overall DMX output intensity (0–100%) across all universes. Parked channels bypass GM."
        >
          <div className="flex items-center gap-1.5 bg-ink border border-steel rounded-md px-2 py-1">
            <Cpu className="w-3.5 h-3.5 text-fog" />
            <span className="font-mono text-[11px] text-fog uppercase">GM</span>
            <NumericSlider
              ariaLabel="Grand Master"
              value={grandMaster}
              defaultValue={1}
              min={0}
              max={1}
              step={0.01}
              displayMultiplier={100}
              unit="%"
              precision={0}
              onChange={(v) => void setGrandMaster(v)}
              className="w-32"
              sliderClassName="w-16 accent-ember cursor-pointer"
              inputClassName="w-11"
            />
          </div>
        </HelpTooltip>

        {/* Blackout Button */}
        <HelpTooltip text="Blackout: immediately forces all non-parked DMX channels to 0 without stopping running scenes.">
          <button
            type="button"
            onClick={() => {
              void setBlackout(!blackout);
            }}
            aria-pressed={blackout}
            className={`px-3.5 py-1 rounded-md font-mono text-xs font-semibold tracking-wider border transition-colors ${
              blackout
                ? "bg-signal border-frost text-frost"
                : "bg-ink border-steel text-mist hover:border-signal"
            }`}
          >
            BLACKOUT
          </button>
        </HelpTooltip>
      </div>
    </header>
  );
}
