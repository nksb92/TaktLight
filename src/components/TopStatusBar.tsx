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
  RefreshCw,
  RotateCcw,
  Save,
  Settings,
  Sparkles,
  Sun,
  Undo2,
  Unlock,
  Usb,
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
  const identifiedFixtureId = useTaktStore((s) => s.identifiedFixtureId);
  const setIdentifiedFixture = useTaktStore((s) => s.setIdentifiedFixture);
  const showState = useTaktStore((s) => s.showState);
  const blackout = useTaktStore((s) => s.blackout);
  const grandMaster = useTaktStore((s) => s.grandMaster);
  const interfaces = useTaktStore((s) => s.interfaces);
  const adapterSelection = useTaktStore((s) => s.adapterSelection);
  const isOffline = useTaktStore((s) => s.isOffline);
  const lastNetworkError = useTaktStore((s) => s.lastNetworkError);
  const outputEnabled = useTaktStore((s) => s.outputEnabled);
  const universes = useTaktStore((s) => s.universes);
  const usbDmxDevices = useTaktStore((s) => s.usbDmxDevices);
  const usbDmxBindings = useTaktStore((s) => s.usbDmxBindings);
  const lastUsbDmxError = useTaktStore((s) => s.lastUsbDmxError);
  const preferredUsbDmxSerial = useTaktStore((s) => s.preferredUsbDmxSerial);
  const preferredUsbDmxPort = useTaktStore((s) => s.preferredUsbDmxPort);
  const refreshUsbDmxDevices = useTaktStore((s) => s.refreshUsbDmxDevices);
  const setPreferredUsbDmxDevice = useTaktStore(
    (s) => s.setPreferredUsbDmxDevice,
  );
  const [usbMenuOpen, setUsbMenuOpen] = useState(false);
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
  const openSettingsModal = useTaktStore((s) => s.openSettingsModal);
  const stepUiScalePct = useTaktStore((s) => s.stepUiScalePct);
  const setUiScalePct = useTaktStore((s) => s.setUiScalePct);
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
  const fohShowLock = useTaktStore((s) => s.fohShowLock);
  const setFohShowLock = useTaktStore((s) => s.setFohShowLock);

  const openFileInputRef = useRef<HTMLInputElement | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const usbContainerRef = useRef<HTMLDivElement | null>(null);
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
    if (!usbMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        usbContainerRef.current &&
        !usbContainerRef.current.contains(e.target as Node)
      ) {
        setUsbMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setUsbMenuOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [usbMenuOpen]);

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
      // Alt+1..5 workspace navigation shortcuts (Patch, Studio, Live, Fixtures, Monitor)
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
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
        const tabMap: Record<string, "patch" | "studio" | "live" | "fixtures" | "monitor"> = {
          "1": "patch",
          "2": "studio",
          "3": "live",
          "4": "fixtures",
          "5": "monitor",
        };
        const nextTab = tabMap[e.key];
        if (nextTab) {
          if (useTaktStore.getState().fohShowLock && nextTab !== "live") return;
          e.preventDefault();
          e.stopPropagation();
          setActiveTab(nextTab);
          return;
        }
      }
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
        if (useTaktStore.getState().fohShowLock) return;
        e.preventDefault();
        e.stopPropagation();
        setOpenMenu(null);
        void requestProjectAction({ type: "open_project" });
      } else if (key === "n") {
        if (useTaktStore.getState().fohShowLock) return;
        e.preventDefault();
        e.stopPropagation();
        setOpenMenu(null);
        void requestProjectAction({ type: "new_project" });
      } else if (key === ",") {
        if (useTaktStore.getState().fohShowLock) return;
        e.preventDefault();
        e.stopPropagation();
        setOpenMenu(null);
        openSettingsModal();
      } else if (key === "=" || key === "+") {
        e.preventDefault();
        e.stopPropagation();
        stepUiScalePct(5);
      } else if (key === "-") {
        e.preventDefault();
        e.stopPropagation();
        stepUiScalePct(-5);
      } else if (key === "0") {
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
        e.preventDefault();
        e.stopPropagation();
        setUiScalePct(100);
      } else if (key === "z" || key === "y") {
        if (useTaktStore.getState().fohShowLock) return;
        const target = e.target as HTMLElement | null;
        const tag = target?.tagName ?? "";
        const isEditingText =
          tag === "INPUT" ||
          tag === "TEXTAREA" ||
          tag === "SELECT" ||
          target?.isContentEditable;
        if (isEditingText) return;
        e.preventDefault();
        e.stopPropagation();
        if (key === "y" || e.shiftKey) {
          void redoShow();
        } else {
          void undoShow();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [
    openSettingsModal,
    redoShow,
    requestProjectAction,
    saveProjectAsFile,
    saveProjectToFile,
    setUiScalePct,
    stepUiScalePct,
    undoShow,
  ]);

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
              disabled={fohShowLock}
              aria-expanded={openMenu === "file"}
              onClick={() =>
                setOpenMenu((cur) => (cur === "file" ? null : "file"))
              }
              className={`flex items-center gap-1 px-2 py-1 rounded-md border font-mono text-xs transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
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
                    <Plug className="w-3.5 h-3.5 text-fog" />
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

                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-view-settings"
                  onClick={() => {
                    setOpenMenu(null);
                    openSettingsModal("appearance");
                  }}
                  className="px-3 py-1.5 text-left text-mist hover:bg-ink hover:text-frost flex items-center justify-between gap-2"
                >
                  <span className="flex items-center gap-2">
                    <Settings className="w-3.5 h-3.5 text-fog" />
                    <span>Settings...</span>
                  </span>
                  <span className="text-[10px] text-fog">Ctrl+,</span>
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
                  <RotateCcw className="w-3.5 h-3.5 text-fog" />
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
                  <BookOpen className="w-3.5 h-3.5 text-fog" />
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
                  <LayoutGrid className="w-3.5 h-3.5 text-fog" />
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
                  <Network className="w-3.5 h-3.5 text-fog" />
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
                  <Sparkles className="w-3.5 h-3.5 text-fog" />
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
          <HelpTooltip text="Open Settings (Appearance, UI Scale, Tooltips, Autosave, API & Updates) [Ctrl+,]">
            <button
              type="button"
              data-testid="topbar-settings-btn"
              aria-label="Open Settings"
              disabled={fohShowLock}
              onClick={() => openSettingsModal()}
              className="p-1.5 rounded-md bg-ink border border-steel text-mist hover:border-fog hover:text-frost transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Settings className="w-3.5 h-3.5" />
            </button>
          </HelpTooltip>
          <HelpTooltip
            text={
              fohShowLock
                ? "FOH Show Lock is ON (Live-only mode). Click to unlock editing & menus."
                : "Enable FOH Show Lock: restrict interface to Live Console only during gigs."
            }
          >
            <button
              type="button"
              data-testid="topbar-foh-lock-btn"
              aria-pressed={fohShowLock}
              onClick={() => setFohShowLock(!fohShowLock)}
              className={`flex items-center gap-1 px-2 py-1 rounded-md border font-mono text-[11px] font-semibold transition-colors ${
                fohShowLock
                  ? "bg-ember/25 border-ember text-frost"
                  : "bg-ink border-steel text-mist hover:border-fog hover:text-frost"
              }`}
            >
              {fohShowLock ? (
                <Lock className="w-3 h-3 text-ember" />
              ) : (
                <Unlock className="w-3 h-3 text-fog" />
              )}
              <span>{fohShowLock ? "FOH LOCKED" : "FOH Lock"}</span>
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
              onClick={() => openSettingsModal("automation")}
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
                    autopilotStatus.enabled ? "text-frost" : "text-fog"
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
            disabled={!canUndo || fohShowLock}
            onClick={() => void undoShow()}
            aria-label="Undo"
            title="Undo (Ctrl+Z)"
            className="p-1.5 rounded-md border border-steel bg-ink text-mist hover:border-ember disabled:opacity-40"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!canRedo || fohShowLock}
            onClick={() => void redoShow()}
            aria-label="Redo"
            title="Redo (Ctrl+Y)"
            className="p-1.5 rounded-md border border-steel bg-ink text-mist hover:border-ember disabled:opacity-40"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Active Warning Badges */}
        {identifiedFixtureId && (
          <button
            type="button"
            data-testid="topbar-locate-badge"
            onClick={() => void setIdentifiedFixture(null)}
            title="Click to cancel latched Locate / Identify override"
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-ember/25 border border-ember text-frost font-mono text-xs font-semibold hover:bg-ember/40 transition-colors"
          >
            <Sun className="w-3.5 h-3.5 text-ember" />
            <span>
              LOCATE:{" "}
              {showState.patch.find((f) => f.id === identifiedFixtureId)?.name ??
                identifiedFixtureId}
            </span>
          </button>
        )}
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

          {(() => {
            const hasUsbUniverse = universes.some(
              (u) => u.protocol.protocol === "usb_dmx",
            );
            const usbConnectedCount = usbDmxBindings.filter(
              (b) => b.state === "connected",
            ).length;
            const usbHasError =
              Boolean(lastUsbDmxError) ||
              usbDmxBindings.some((b) => b.state === "error");
            const usbWaiting =
              hasUsbUniverse &&
              usbConnectedCount === 0 &&
              usbDmxBindings.some(
                (b) => b.state === "reconnecting" || b.state === "disconnected",
              );
            const showUsbCluster = hasUsbUniverse || usbDmxDevices.length > 0;
            const anyTxActive =
              outputEnabled && (!isOffline || usbConnectedCount > 0);
            const usbTooltip = lastUsbDmxError
              ? `USB-DMX error: ${lastUsbDmxError}`
              : !hasUsbUniverse
                ? `${usbDmxDevices.length} USB-DMX adapter(s) detected. Assign a universe to USB-DMX in Patch to transmit.`
                : !outputEnabled
                  ? "USB-DMX output paused (TX OFF)."
                  : usbConnectedCount > 0
                    ? `USB-DMX transmitting on ${usbDmxBindings
                        .filter((b) => b.state === "connected")
                        .map((b) => `U${b.universe_id} (${b.resolved_port ?? "USB"})`)
                        .join(", ")}`
                    : "Waiting for configured USB-DMX adapter to connect.";

            return (
              <>
                <HelpTooltip
                  text={
                    lastNetworkError && !anyTxActive
                      ? `Network error: ${lastNetworkError}`
                      : !outputEnabled
                        ? "Art-Net / sACN / USB-DMX transmission is currently paused."
                        : anyTxActive
                          ? isOffline
                            ? `Transmitting via USB-DMX (${usbConnectedCount} universe${usbConnectedCount === 1 ? "" : "s"}); Ethernet in Offline Loopback.`
                            : `Transmitting DMX via ${activeInterface ? `${activeInterface.name} (${activeInterface.ipv4})` : "selected adapter"}${usbConnectedCount > 0 ? ` + ${usbConnectedCount} USB-DMX` : ""}.`
                          : "Running in offline loopback mode (no packets transmitted)."
                  }
                >
                  <span
                    data-testid="network-status-badge"
                    className={`font-mono text-[10px] uppercase px-1.5 py-0.5 rounded ${
                      lastNetworkError && isOffline && !anyTxActive
                        ? "bg-signal/20 text-signal border border-signal"
                        : !anyTxActive
                          ? "bg-slate text-fog border border-steel"
                          : "bg-pine/25 text-mist border border-pine"
                    }`}
                  >
                    {!outputEnabled
                      ? "TX OFF"
                      : anyTxActive
                        ? "TX ON"
                        : lastNetworkError
                          ? "NET ERR"
                          : "OFFLINE"}
                  </span>
                </HelpTooltip>

                {showUsbCluster && (
                  <div ref={usbContainerRef} className="relative">
                    <HelpTooltip text={usbTooltip}>
                      <button
                        type="button"
                        data-testid="usb-dmx-status-badge"
                        onClick={() => setUsbMenuOpen((open) => !open)}
                        className={`flex items-center gap-1 font-mono text-[10px] uppercase px-1.5 py-0.5 rounded border transition-colors ${
                          usbHasError
                            ? "bg-signal/20 text-signal border-signal"
                            : !outputEnabled && hasUsbUniverse
                              ? "bg-slate text-fog border-steel"
                              : usbConnectedCount > 0
                                ? "bg-pine/25 text-mist border-pine"
                                : usbWaiting
                                  ? "bg-signal/20 text-frost border-signal"
                                  : "bg-plum/20 text-frost border-plum"
                        }`}
                      >
                        <Usb className="w-3 h-3" />
                        <span>
                          {usbHasError
                            ? "USB ERR"
                            : !outputEnabled && hasUsbUniverse
                              ? "USB OFF"
                              : usbConnectedCount > 0
                                ? "USB ON"
                                : usbWaiting
                                  ? "USB WAIT"
                                  : `USB ${usbDmxDevices.length}`}
                        </span>
                      </button>
                    </HelpTooltip>

                    {usbMenuOpen && (
                      <div
                        data-testid="usb-dmx-status-popover"
                        className="absolute right-0 top-full mt-2 w-72 bg-slate-dark border border-steel rounded-panel p-3 shadow-2xl z-50 flex flex-col gap-2 font-mono text-[11px]"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-sans text-xs font-semibold text-frost">
                            USB-DMX Output
                          </span>
                          <button
                            type="button"
                            aria-label="Rescan USB-DMX adapters"
                            onClick={() => void refreshUsbDmxDevices()}
                            className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-ink border border-steel text-fog hover:text-mist hover:border-plum text-[10px]"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>Rescan</span>
                          </button>
                        </div>

                        <label className="flex flex-col gap-1 text-fog">
                          <span className="text-[10px] uppercase">
                            Preferred Auto Device
                          </span>
                          <select
                            aria-label="Preferred USB-DMX Device"
                            value={
                              preferredUsbDmxSerial
                                ? `serial::${preferredUsbDmxSerial}`
                                : preferredUsbDmxPort
                                  ? `port::${preferredUsbDmxPort}`
                                  : "auto"
                            }
                            onChange={(e) => {
                              const val = e.target.value;
                              if (val === "auto") {
                                void setPreferredUsbDmxDevice(null, null);
                              } else if (val.startsWith("serial::")) {
                                const serial = val.slice("serial::".length);
                                const dev = usbDmxDevices.find(
                                  (d) => d.serial_number === serial,
                                );
                                void setPreferredUsbDmxDevice(
                                  serial,
                                  dev?.port_name ?? null,
                                );
                              } else if (val.startsWith("port::")) {
                                void setPreferredUsbDmxDevice(
                                  null,
                                  val.slice("port::".length),
                                );
                              }
                            }}
                            className="bg-ink border border-steel rounded px-1.5 py-1 text-frost"
                          >
                            <option value="auto">First Available Adapter</option>
                            {usbDmxDevices.map((dev) => {
                              const optVal = dev.serial_number
                                ? `serial::${dev.serial_number}`
                                : `port::${dev.port_name}`;
                              return (
                                <option key={optVal} value={optVal}>
                                  {dev.product || dev.port_name} ({dev.port_name}
                                  {dev.serial_number
                                    ? ` · ${dev.serial_number}`
                                    : ""}
                                  )
                                </option>
                              );
                            })}
                            {preferredUsbDmxSerial &&
                              !usbDmxDevices.some(
                                (d) => d.serial_number === preferredUsbDmxSerial,
                              ) && (
                                <option value={`serial::${preferredUsbDmxSerial}`}>
                                  {preferredUsbDmxSerial} (Disconnected)
                                </option>
                              )}
                            {!preferredUsbDmxSerial &&
                              preferredUsbDmxPort &&
                              !usbDmxDevices.some(
                                (d) => d.port_name === preferredUsbDmxPort,
                              ) && (
                                <option value={`port::${preferredUsbDmxPort}`}>
                                  {preferredUsbDmxPort} (Disconnected)
                                </option>
                              )}
                          </select>
                        </label>

                        {usbDmxBindings.length > 0 && (
                          <div className="flex flex-col gap-1 border-t border-steel/60 pt-2">
                            {usbDmxBindings.map((b) => (
                              <div
                                key={b.universe_id}
                                className="flex items-center justify-between text-[10px]"
                              >
                                <span className="text-mist">
                                  U{b.universe_id} ·{" "}
                                  {b.resolved_port ??
                                    b.configured_serial ??
                                    b.configured_port ??
                                    "Unbound"}
                                </span>
                                <span
                                  className={
                                    b.state === "connected"
                                      ? "text-pine uppercase"
                                      : b.state === "error" ||
                                          b.state === "reconnecting"
                                        ? "text-signal uppercase"
                                        : "text-fog uppercase"
                                  }
                                >
                                  {b.state}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}

                        {lastUsbDmxError && (
                          <p className="text-[10px] text-signal leading-snug border-t border-steel/60 pt-1.5">
                            {lastUsbDmxError}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </>
            );
          })()}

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
