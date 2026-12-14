import {
  Archive,
  BookOpen,
  Camera,
  ChevronDown,
  ChevronRight,
  Cpu,
  ExternalLink,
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
  Sparkles,
  Undo2,
  XCircle,
} from "lucide-react";
import { type ChangeEvent, memo, useEffect, useRef, useState } from "react";
import pkg from "../../package.json";
import { openHelpTopic } from "../lib/helpLinks";
import {
  type EnergyTier,
  formatEnergyTierShortLabel,
} from "../lib/liveControlLogic";
import {
  AdapterSelection,
  isTauriEnvironment,
  useTaktStore,
} from "../store/useTaktStore";
import { HelpTooltip } from "./HelpTooltip";
import { NumericSlider } from "./NumericSlider";
import { TaktLightLogo } from "./TaktLightLogo";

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
  const mappingOverlayMode = useTaktStore((s) => s.mappingOverlayMode);
  const canUndo = useTaktStore((s) => s.canUndo);
  const canRedo = useTaktStore((s) => s.canRedo);
  const autopilotStatus = useTaktStore((s) => s.autopilotStatus);
  const localApiStatus = useTaktStore((s) => s.localApiStatus);
  const releaseCheckStatus = useTaktStore((s) => s.releaseCheckStatus);

  const setActiveTab = useTaktStore((s) => s.setActiveTab);
  const setAutomationModalOpen = useTaktStore((s) => s.setAutomationModalOpen);
  const setReleaseCheckModalOpen = useTaktStore(
    (s) => s.setReleaseCheckModalOpen,
  );
  const setShortcutsModalOpen = useTaktStore((s) => s.setShortcutsModalOpen);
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
  const [openMenu, setOpenMenu] = useState<"file" | "view" | "help" | null>(
    null,
  );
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

  return (
    <header className="shrink-0 bg-slate-dark border-b border-steel px-3 py-1.5 flex flex-wrap items-center justify-between gap-2">
      {/* Brand + App Menus + Frame Timing Telemetry */}
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2">
          <TaktLightLogo className="w-6 h-6 shrink-0" />
          <span className="font-sans font-semibold text-base tracking-wide text-mist">
            TAKTLIGHT
          </span>
          <span
            data-testid="app-version-badge"
            className="font-mono text-[10px] text-fog/80 tracking-tight self-end pb-0.5"
          >
            v{pkg.version}
          </span>
          {releaseCheckStatus.availableRelease && (
            <button
              type="button"
              data-testid="topbar-release-available-pill"
              onClick={() => setReleaseCheckModalOpen(true)}
              className="px-1.5 py-0.5 rounded border border-ember bg-ember/20 text-frost hover:bg-ember/35 font-mono text-[10px] font-semibold flex items-center gap-1 transition-colors"
            >
              <ExternalLink className="w-2.5 h-2.5 text-ember" />
              <span>v{releaseCheckStatus.availableRelease.version}</span>
            </button>
          )}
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

                <div className="my-1 border-t border-steel/70" />

                <button
                  type="button"
                  role="menuitem"
                  data-testid="toggle-key-map-overlay"
                  aria-pressed={mappingOverlayMode === "key"}
                  onClick={() => {
                    setMappingOverlayMode(
                      mappingOverlayMode === "key" ? "off" : "key",
                    );
                    setOpenMenu(null);
                  }}
                  className="px-3 py-1.5 text-left text-mist hover:bg-ink hover:text-frost flex items-center justify-between gap-2"
                >
                  <span className="flex items-center gap-2">
                    <Keyboard className="w-3.5 h-3.5 text-signal" />
                    <span>Key Mapping Overlay</span>
                  </span>
                  <span className="text-[10px] text-ember">
                    {mappingOverlayMode === "key" ? "ON" : "OFF"}
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  data-testid="snapshot-live-scene-btn"
                  onClick={() => {
                    setOpenMenu(null);
                    void captureLiveSnapshotToScene();
                  }}
                  className="px-3 py-1.5 text-left text-mist hover:bg-ink hover:text-frost flex items-center gap-2"
                >
                  <Camera className="w-3.5 h-3.5 text-cobalt" />
                  <span>Snapshot Live Output</span>
                </button>

                <div className="my-1 border-t border-steel/70" />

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

          <div className="relative">
            <button
              type="button"
              data-testid="menu-help-btn"
              aria-expanded={openMenu === "help"}
              onClick={() =>
                setOpenMenu((cur) => (cur === "help" ? null : "help"))
              }
              className={`flex items-center gap-1 px-2 py-1 rounded-md border font-mono text-xs transition-colors ${
                openMenu === "help"
                  ? "bg-slate border-ember text-frost"
                  : "bg-ink border-steel text-mist hover:border-fog"
              }`}
            >
              <span>Help</span>
              <ChevronDown className="w-3 h-3 text-fog" />
            </button>

            {openMenu === "help" && (
              <div
                role="menu"
                data-testid="menu-help-dropdown"
                className="absolute left-0 top-full mt-1 z-50 min-w-[235px] rounded-md border border-steel bg-slate-dark py-1 shadow-2xl font-mono text-xs flex flex-col"
              >
                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-help-quickstart"
                  onClick={() => {
                    setOpenMenu(null);
                    void openHelpTopic("quickstart");
                  }}
                  className="px-3 py-1.5 text-left text-mist hover:bg-ink hover:text-frost flex items-center gap-2"
                >
                  <BookOpen className="w-3.5 h-3.5 text-ember" />
                  <span>Quickstart Guide</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-help-workspaces"
                  onClick={() => {
                    setOpenMenu(null);
                    void openHelpTopic("workspaces");
                  }}
                  className="px-3 py-1.5 text-left text-mist hover:bg-ink hover:text-frost flex items-center gap-2"
                >
                  <LayoutGrid className="w-3.5 h-3.5 text-cobalt" />
                  <span>Workspace Reference</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-help-hardware"
                  onClick={() => {
                    setOpenMenu(null);
                    void openHelpTopic("hardwareNetwork");
                  }}
                  className="px-3 py-1.5 text-left text-mist hover:bg-ink hover:text-frost flex items-center gap-2"
                >
                  <Network className="w-3.5 h-3.5 text-pine" />
                  <span>Hardware &amp; Network</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-help-programming"
                  onClick={() => {
                    setOpenMenu(null);
                    void openHelpTopic("showProgramming");
                  }}
                  className="px-3 py-1.5 text-left text-mist hover:bg-ink hover:text-frost flex items-center gap-2"
                >
                  <Sparkles className="w-3.5 h-3.5 text-plum" />
                  <span>Show Programming</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-help-api"
                  onClick={() => {
                    setOpenMenu(null);
                    void openHelpTopic("apiMcp");
                  }}
                  className="px-3 py-1.5 text-left text-mist hover:bg-ink hover:text-frost flex items-center gap-2"
                >
                  <Plug className="w-3.5 h-3.5 text-ember" />
                  <span>API, MCP &amp; Automation</span>
                </button>
                <div className="my-1 border-t border-steel/70" />
                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-help-starter-shows"
                  onClick={() => {
                    setOpenMenu(null);
                    void openHelpTopic("starterShows");
                  }}
                  className="px-3 py-1.5 text-left text-mist hover:bg-ink hover:text-frost flex items-center gap-2"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-fog" />
                  <span>Starter Shows (examples/)</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-help-troubleshooting"
                  onClick={() => {
                    setOpenMenu(null);
                    void openHelpTopic("troubleshooting");
                  }}
                  className="px-3 py-1.5 text-left text-mist hover:bg-ink hover:text-frost flex items-center gap-2"
                >
                  <Cpu className="w-3.5 h-3.5 text-signal" />
                  <span>Troubleshooting &amp; FAQ</span>
                </button>
                <div className="my-1 border-t border-steel/70" />
                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-help-shortcuts"
                  onClick={() => {
                    setOpenMenu(null);
                    setShortcutsModalOpen(true);
                  }}
                  className="px-3 py-1.5 text-left text-mist hover:bg-ink hover:text-frost flex items-center justify-between gap-2"
                >
                  <span className="flex items-center gap-2">
                    <Keyboard className="w-3.5 h-3.5 text-cobalt" />
                    <span>Keyboard Shortcuts</span>
                  </span>
                  <span className="text-[10px] text-fog">?</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-help-check-releases"
                  onClick={() => {
                    setOpenMenu(null);
                    setReleaseCheckModalOpen(true);
                  }}
                  className="px-3 py-1.5 text-left text-mist hover:bg-ink hover:text-frost flex items-center justify-between gap-2"
                >
                  <span className="flex items-center gap-2">
                    <ExternalLink className="w-3.5 h-3.5 text-ember" />
                    <span>Check for New Releases...</span>
                  </span>
                  {releaseCheckStatus.availableRelease && (
                    <span className="text-[10px] text-ember font-semibold">
                      NEW
                    </span>
                  )}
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
            <HelpTooltip text="Toggle Energy Auto-Pilot (automated live scenes and colors).">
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
            <span>PARK: {parkedCount} CH</span>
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
                  : "TX ON"}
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
