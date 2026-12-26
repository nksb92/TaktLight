import {
  AudioLines,
  Camera,
  CheckCircle2,
  HelpCircle,
  History,
  Keyboard,
  LayoutGrid,
  Lock,
  Mic,
  Monitor,
  Plug,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldCheck,
  Sliders,
  Sparkles,
  X,
} from "lucide-react";
import { useModalA11y } from "../lib/useModalA11y";
import { type SettingsTabId, useTaktStore } from "../store/useTaktStore";
import { AutomationSettingsContent } from "./AutomationSettingsModal";
import { EnergyAutoPilotPanel } from "./EnergyAutoPilotPanel";
import { HelpLink } from "./HelpLink";
import { NumericSlider } from "./NumericSlider";
import { ReleaseCheckContent } from "./ReleaseCheckModal";

const UI_SCALE_PRESETS = [90, 100, 110, 120, 130] as const;

const SETTINGS_TABS: ReadonlyArray<{
  id: SettingsTabId;
  label: string;
  icon: typeof Monitor;
}> = [
  { id: "appearance", label: "Appearance & Help", icon: Monitor },
  { id: "workspace", label: "Workspace & View", icon: LayoutGrid },
  { id: "project", label: "Project & Safety", icon: History },
  { id: "io", label: "Audio / MIDI / Net", icon: AudioLines },
  { id: "autopilot", label: "Auto-Pilot", icon: Sparkles },
  { id: "automation", label: "Automation & API", icon: Plug },
  { id: "updates", label: "Updates", icon: ShieldCheck },
];

function SettingsSwitch({
  checked,
  onToggle,
  testId,
  ariaLabel,
}: {
  checked: boolean;
  onToggle: () => void;
  testId: string;
  ariaLabel: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      data-testid={testId}
      onClick={onToggle}
      className={`min-h-[30px] px-3 py-1 rounded border font-mono text-xs font-semibold transition-colors ${
        checked
          ? "bg-pine/25 border-pine text-frost"
          : "bg-ink border-steel text-fog hover:text-mist hover:border-fog"
      }`}
    >
      {checked ? "ON" : "OFF"}
    </button>
  );
}

export function SettingsModal() {
  const open = useTaktStore((s) => s.settingsModalOpen);
  const tab = useTaktStore((s) => s.settingsModalTab);
  const closeSettingsModal = useTaktStore((s) => s.closeSettingsModal);
  const setSettingsModalTab = useTaktStore((s) => s.setSettingsModalTab);

  const uiScalePct = useTaktStore((s) => s.uiScalePct);
  const setUiScalePct = useTaktStore((s) => s.setUiScalePct);
  const showHelpTooltips = useTaktStore((s) => s.showHelpTooltips);
  const setShowHelpTooltips = useTaktStore((s) => s.setShowHelpTooltips);
  const studioLayout = useTaktStore((s) => s.studioLayout);
  const setStudioLayout = useTaktStore((s) => s.setStudioLayout);
  const resetStudioLayout = useTaktStore((s) => s.resetStudioLayout);
  const mappingOverlayMode = useTaktStore((s) => s.mappingOverlayMode);
  const setMappingOverlayMode = useTaktStore((s) => s.setMappingOverlayMode);
  const captureLiveSnapshotToScene = useTaktStore(
    (s) => s.captureLiveSnapshotToScene,
  );

  const autosaveEnabled = useTaktStore((s) => s.autosaveEnabled);
  const setAutosaveEnabled = useTaktStore((s) => s.setAutosaveEnabled);
  const rolloverEnabled = useTaktStore((s) => s.rolloverEnabled);
  const setRolloverEnabled = useTaktStore((s) => s.setRolloverEnabled);
  const setShortcutsModalOpen = useTaktStore((s) => s.setShortcutsModalOpen);

  const interfaces = useTaktStore((s) => s.interfaces);
  const adapterSelection = useTaktStore((s) => s.adapterSelection);
  const setNetworkAdapter = useTaktStore((s) => s.setNetworkAdapter);
  const usbDmxDevices = useTaktStore((s) => s.usbDmxDevices);
  const refreshUsbDmxDevices = useTaktStore((s) => s.refreshUsbDmxDevices);
  const midiStatus = useTaktStore((s) => s.midiStatus);
  const setMidiSoftTakeover = useTaktStore((s) => s.setMidiSoftTakeover);
  const liveAudioConfig = useTaktStore((s) => s.liveAudioConfig);
  const liveAudioLastError = useTaktStore((s) => s.liveAudioLastError);
  const audioInputDevices = useTaktStore((s) => s.audioInputDevices);
  const refreshAudioInputDevices = useTaktStore(
    (s) => s.refreshAudioInputDevices,
  );
  const configureLiveAudio = useTaktStore((s) => s.configureLiveAudio);
  const localApiStatus = useTaktStore((s) => s.localApiStatus);
  const releaseCheckStatus = useTaktStore((s) => s.releaseCheckStatus);

  const dialogRef = useModalA11y(open, () => closeSettingsModal());

  if (!open) return null;

  const adapterKey =
    adapterSelection.mode === "named"
      ? `named:${adapterSelection.name}`
      : adapterSelection.mode;

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label="TaktLight Settings"
      data-testid="settings-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
    >
      <div className="w-full max-w-4xl h-[680px] max-h-[88vh] rounded-panel border border-steel bg-slate-dark shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3 border-b border-steel flex items-center justify-between gap-3 bg-pitch">
          <div className="flex items-center gap-2.5">
            <Settings className="w-4 h-4 text-ember shrink-0" />
            <h2 className="font-sans text-sm font-semibold text-frost">
              Settings
            </h2>
            <span className="px-2 py-0.5 rounded border border-steel bg-ink font-mono text-[10px] text-fog">
              Ctrl+,
            </span>
          </div>
          <button
            type="button"
            aria-label="Close Settings"
            data-testid="settings-modal-close"
            onClick={() => closeSettingsModal()}
            className="p-1.5 rounded border border-steel bg-ink text-fog hover:text-frost hover:border-fog"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Body: Left Tab Rail + Content */}
        <div className="flex-1 min-h-0 flex flex-col sm:flex-row overflow-hidden">
          <nav
            aria-label="Settings Categories"
            className="sm:w-48 shrink-0 border-b sm:border-b-0 sm:border-r border-steel bg-pitch p-2 flex sm:flex-col gap-1 overflow-x-auto"
          >
            {SETTINGS_TABS.map(({ id, label, icon: Icon }) => {
              const active = tab === id;
              const badge =
                id === "automation" && localApiStatus.running
                  ? `:${localApiStatus.port}`
                  : id === "updates" && releaseCheckStatus.availableRelease
                    ? "NEW"
                    : null;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`settings-tab-${id}`}
                  onClick={() => setSettingsModalTab(id)}
                  className={`min-h-[32px] px-2.5 py-1.5 rounded border font-mono text-xs flex items-center justify-between gap-2 whitespace-nowrap transition-colors ${
                    active
                      ? "bg-slate border-ember text-frost font-semibold"
                      : "bg-ink border-steel/60 text-mist hover:border-fog"
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Icon
                      className={`w-3.5 h-3.5 shrink-0 ${
                        active ? "text-ember" : "text-fog"
                      }`}
                    />
                    <span className="truncate">{label}</span>
                  </span>
                  {badge && (
                    <span className="px-1 py-0.2 rounded bg-ember/20 border border-ember text-[9px] text-frost">
                      {badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-y-auto bg-pitch">
            {tab === "appearance" && (
              <div
                data-testid="settings-panel-appearance"
                className="p-4 flex flex-col gap-3"
              >
                {/* UI Scale Card */}
                <div className="rounded-md border border-steel bg-slate-dark p-3.5 flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-col">
                      <span className="font-sans text-xs font-semibold text-frost">
                        UI Scale ({uiScalePct}%)
                      </span>
                      <span className="font-mono text-[10px] text-fog">
                        Scales typography &amp; controls cleanly · Ctrl++ / Ctrl+- / Ctrl+0
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      {UI_SCALE_PRESETS.map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          data-testid={`settings-scale-preset-${pct}`}
                          aria-pressed={uiScalePct === pct}
                          onClick={() => setUiScalePct(pct)}
                          className={`min-h-[28px] px-2 py-0.5 rounded border font-mono text-[11px] transition-colors ${
                            uiScalePct === pct
                              ? "bg-ember/20 border-ember text-frost font-semibold"
                              : "bg-ink border-steel text-mist hover:border-fog"
                          }`}
                        >
                          {pct}%
                        </button>
                      ))}
                    </div>
                  </div>

                  <NumericSlider
                    ariaLabel="UI Scale Percentage"
                    value={uiScalePct}
                    min={90}
                    max={130}
                    step={5}
                    defaultValue={100}
                    unit="%"
                    onChange={(v) => setUiScalePct(v)}
                  />

                  {/* Visual Scale Preview */}
                  <div className="rounded border border-steel/70 bg-void px-3 py-2 flex items-center justify-between gap-2">
                    <span className="font-sans text-xs text-mist">
                      Live Console Preview
                    </span>
                    <span className="px-2 py-0.5 rounded border border-steel bg-ink font-mono text-xs text-frost">
                      128.0 BPM · 44.0 Hz
                    </span>
                  </div>
                </div>

                {/* Help Tooltips Card with Visual Toggle Preview */}
                <div className="rounded-md border border-steel bg-slate-dark p-3.5 flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex flex-col">
                      <span className="font-sans text-xs font-semibold text-frost flex items-center gap-1.5">
                        <HelpCircle className="w-3.5 h-3.5 text-fog" />
                        <span>Show Help Tooltips</span>
                      </span>
                      <span className="font-mono text-[10px] text-fog">
                        Display contextual hover &amp; focus explanations across controls
                      </span>
                    </div>
                    <SettingsSwitch
                      checked={showHelpTooltips}
                      onToggle={() => setShowHelpTooltips(!showHelpTooltips)}
                      testId="settings-help-tooltips-toggle"
                      ariaLabel="Show Help Tooltips"
                    />
                  </div>
                  <div className="rounded border border-steel/70 bg-void px-3 py-2 flex items-center justify-between gap-2 font-mono text-[11px]">
                    <span className="text-fog">Hover preview:</span>
                    {showHelpTooltips ? (
                      <span className="rounded border border-steel bg-slate-dark px-2 py-0.5 text-frost">
                        Grand Master scales all active output
                      </span>
                    ) : (
                      <span className="text-fog italic">
                        Tooltips hidden for uncluttered live view
                      </span>
                    )}
                  </div>
                </div>
              </div>
            )}

            {tab === "workspace" && (
              <div
                data-testid="settings-panel-workspace"
                className="p-4 flex flex-col gap-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-col">
                    <span className="font-sans text-sm font-semibold text-frost">
                      Workspace Customizer
                    </span>
                    <span className="font-mono text-[10px] text-fog">
                      Toggle Studio panels &amp; overlays — click switches or preview regions directly
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      data-testid="snapshot-live-scene-btn"
                      onClick={() => {
                        void captureLiveSnapshotToScene();
                        closeSettingsModal();
                      }}
                      className="min-h-[30px] px-2.5 py-1 rounded border border-cobalt/70 bg-cobalt/15 text-frost hover:bg-cobalt/25 font-mono text-[11px] font-semibold flex items-center gap-1.5 transition-colors"
                    >
                      <Camera className="w-3.5 h-3.5 text-cobalt" />
                      <span>Snapshot Live</span>
                    </button>
                    <button
                      type="button"
                      data-testid="settings-reset-layout-btn"
                      onClick={() => resetStudioLayout()}
                      className="min-h-[30px] px-2.5 py-1 rounded border border-steel bg-ink text-mist hover:border-fog hover:text-frost font-mono text-[11px] flex items-center gap-1.5 transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5 text-fog" />
                      <span>Reset Layout</span>
                    </button>
                  </div>
                </div>

                {/* Split: Left Panel Toggles | Right Interactive Abstract Mini-Map */}
                <div className="grid grid-cols-1 lg:grid-cols-[245px_1fr] gap-3">
                  {/* Left: Panels & Overlays Switches */}
                  <div className="rounded-md border border-steel bg-slate-dark p-3 flex flex-col gap-2">
                    <span className="font-mono text-[10px] uppercase tracking-wider text-fog font-semibold">
                      Panels &amp; Overlays
                    </span>

                    <div className="flex items-center justify-between gap-2 rounded border border-steel/60 bg-pitch px-2.5 py-1.5">
                      <span className="font-sans text-xs text-mist flex items-center gap-1.5 truncate">
                        <Lock className="w-3 h-3 text-fog shrink-0" />
                        <span className="truncate">Top Status Bar</span>
                      </span>
                      <span className="px-1.5 py-0.5 rounded border border-steel/60 bg-ink font-mono text-[9px] text-fog shrink-0">
                        Core
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 rounded border border-steel/60 bg-pitch px-2.5 py-1.5">
                      <span className="font-sans text-xs text-mist flex items-center gap-1.5 truncate">
                        <Lock className="w-3 h-3 text-fog shrink-0" />
                        <span className="truncate">Scene &amp; FX Browser</span>
                      </span>
                      <span className="px-1.5 py-0.5 rounded border border-steel/60 bg-ink font-mono text-[9px] text-fog shrink-0">
                        Core
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 rounded border border-steel bg-pitch px-2.5 py-1.5">
                      <span className="font-sans text-xs text-frost flex items-center gap-1.5 truncate">
                        <LayoutGrid className="w-3.5 h-3.5 text-cobalt shrink-0" />
                        <span className="truncate">FX Inspector</span>
                      </span>
                      <SettingsSwitch
                        checked={studioLayout.showInspector}
                        onToggle={() =>
                          setStudioLayout({
                            showInspector: !studioLayout.showInspector,
                          })
                        }
                        testId="settings-view-toggle-inspector"
                        ariaLabel="Toggle FX Inspector"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2 rounded border border-steel bg-pitch px-2.5 py-1.5">
                      <span className="font-sans text-xs text-frost flex items-center gap-1.5 truncate">
                        <LayoutGrid className="w-3.5 h-3.5 text-plum shrink-0" />
                        <span className="truncate">2D Grid &amp; Dock</span>
                      </span>
                      <SettingsSwitch
                        checked={studioLayout.showBottomDock}
                        onToggle={() =>
                          setStudioLayout({
                            showBottomDock: !studioLayout.showBottomDock,
                          })
                        }
                        testId="settings-view-toggle-bottom-dock"
                        ariaLabel="Toggle 2D Grid & Dock"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2 rounded border border-steel bg-pitch px-2.5 py-1.5">
                      <span className="font-sans text-xs text-frost flex items-center gap-1.5 truncate">
                        <Keyboard className="w-3.5 h-3.5 text-ember shrink-0" />
                        <span className="truncate">Key Map Overlay</span>
                      </span>
                      <SettingsSwitch
                        checked={mappingOverlayMode === "key"}
                        onToggle={() =>
                          setMappingOverlayMode(
                            mappingOverlayMode === "key" ? "off" : "key",
                          )
                        }
                        testId="toggle-key-map-overlay"
                        ariaLabel="Toggle Key Mapping Overlay"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2 rounded border border-steel/60 bg-pitch px-2.5 py-1.5">
                      <span className="font-sans text-xs text-mist flex items-center gap-1.5 truncate">
                        <Lock className="w-3 h-3 text-fog shrink-0" />
                        <span className="truncate">Bottom Nav Dock</span>
                      </span>
                      <span className="px-1.5 py-0.5 rounded border border-steel/60 bg-ink font-mono text-[9px] text-fog shrink-0">
                        Core
                      </span>
                    </div>
                  </div>

                  {/* Right: Interactive Abstract Workspace Mini-Map */}
                  <div
                    data-testid="workspace-layout-minimap"
                    className="rounded-md border border-steel bg-slate-dark p-3 flex flex-col gap-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] uppercase tracking-wider text-fog font-semibold">
                        Layout Preview
                      </span>
                      <span className="font-mono text-[10px] text-fog">
                        Abstract mini-map of workspace geometry
                      </span>
                    </div>

                    {/* Abstract Window Frame */}
                    <div
                      className="flex-1 rounded-md border border-steel/80 bg-void p-2.5 flex flex-col gap-2 min-h-[290px]"
                      style={{
                        backgroundImage:
                          "radial-gradient(rgba(136,152,168,0.14) 1px, transparent 1px)",
                        backgroundSize: "12px 12px",
                      }}
                    >
                      {/* Window Chrome Dots */}
                      <div className="flex items-center gap-1 px-0.5">
                        <span className="w-2 h-2 rounded-full bg-steel/70" />
                        <span className="w-2 h-2 rounded-full bg-steel/70" />
                        <span className="w-2 h-2 rounded-full bg-steel/70" />
                        <span className="ml-auto font-mono text-[9px] text-fog">
                          TAKTLIGHT STUDIO
                        </span>
                      </div>

                      {/* Top Status Bar (Core) */}
                      <div className="rounded border border-cobalt/60 bg-cobalt/15 px-2.5 py-1.5 flex items-center justify-between font-mono text-[10px]">
                        <span className="text-frost font-semibold">
                          Top Status Bar
                        </span>
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-cobalt/25 border border-cobalt/60 text-frost text-[9px]">
                          <CheckCircle2 className="w-2.5 h-2.5" />
                          ON
                        </span>
                      </div>

                      {/* Middle Row: Scene & FX Browser (Core) + Toggleable FX Inspector */}
                      <div className="flex-1 grid grid-cols-[1.15fr_1fr] gap-2 min-h-[110px]">
                        <div className="rounded border border-steel/80 bg-slate-dark/90 p-2 flex flex-col items-center justify-center gap-1 text-center">
                          <Lock className="w-3.5 h-3.5 text-fog" />
                          <span className="font-sans text-[11px] font-semibold text-frost">
                            Scene &amp; FX Browser
                          </span>
                          <span className="font-mono text-[9px] text-fog">
                            Core Area (Always Visible)
                          </span>
                        </div>

                        <button
                          type="button"
                          data-testid="minimap-region-inspector"
                          onClick={() =>
                            setStudioLayout({
                              showInspector: !studioLayout.showInspector,
                            })
                          }
                          className={`rounded p-2 flex flex-col items-center justify-center gap-1 text-center transition-all cursor-pointer ${
                            studioLayout.showInspector
                              ? "border border-cobalt bg-cobalt/15 hover:bg-cobalt/25 text-frost"
                              : "border border-dashed border-steel/80 bg-pitch/60 hover:border-fog text-fog"
                          }`}
                        >
                          <span className="font-sans text-[11px] font-semibold">
                            FX Inspector
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-[9px] border ${
                              studioLayout.showInspector
                                ? "bg-cobalt/25 border-cobalt text-frost"
                                : "bg-ink border-steel/70 text-fog"
                            }`}
                          >
                            {studioLayout.showInspector ? (
                              <>
                                <CheckCircle2 className="w-2.5 h-2.5" />
                                ON
                              </>
                            ) : (
                              "OFF / Hidden"
                            )}
                          </span>
                        </button>
                      </div>

                      {/* Lower Dock: Toggleable 2D Grid & Dock */}
                      <button
                        type="button"
                        data-testid="minimap-region-bottom-dock"
                        onClick={() =>
                          setStudioLayout({
                            showBottomDock: !studioLayout.showBottomDock,
                          })
                        }
                        className={`rounded px-3 py-3 flex items-center justify-between transition-all cursor-pointer ${
                          studioLayout.showBottomDock
                            ? "border border-plum bg-plum/15 hover:bg-plum/25 text-frost"
                            : "border border-dashed border-steel/80 bg-pitch/60 hover:border-fog text-fog"
                        }`}
                      >
                        <div className="flex flex-col text-left">
                          <span className="font-sans text-[11px] font-semibold">
                            2D Stage Grid &amp; Timeline Dock
                          </span>
                          <span className="font-mono text-[9px] opacity-80">
                            Fixture positioning, spatial gizmos &amp; timeline
                          </span>
                        </div>
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-[9px] border shrink-0 ${
                            studioLayout.showBottomDock
                              ? "bg-plum/25 border-plum text-frost"
                              : "bg-ink border-steel/70 text-fog"
                          }`}
                        >
                          {studioLayout.showBottomDock ? (
                            <>
                              <CheckCircle2 className="w-2.5 h-2.5" />
                              ON
                            </>
                          ) : (
                            "OFF / Hidden"
                          )}
                        </span>
                      </button>

                      {/* Overlay Strip: Key Mapping Overlay */}
                      <button
                        type="button"
                        data-testid="minimap-region-key-map"
                        onClick={() =>
                          setMappingOverlayMode(
                            mappingOverlayMode === "key" ? "off" : "key",
                          )
                        }
                        className={`rounded px-2.5 py-1.5 flex items-center justify-between font-mono text-[10px] transition-all cursor-pointer ${
                          mappingOverlayMode === "key"
                            ? "border border-ember bg-ember/15 hover:bg-ember/25 text-frost"
                            : "border border-dashed border-steel/70 bg-pitch/50 hover:border-fog text-fog"
                        }`}
                      >
                        <span className="flex items-center gap-1.5">
                          <Keyboard className="w-3 h-3" />
                          <span>Key Mapping Overlay</span>
                        </span>
                        <span
                          className={`px-1.5 py-0.2 rounded border text-[9px] ${
                            mappingOverlayMode === "key"
                              ? "bg-ember/25 border-ember text-frost"
                              : "bg-ink border-steel/70 text-fog"
                          }`}
                        >
                          {mappingOverlayMode === "key" ? "ON" : "OFF / Hidden"}
                        </span>
                      </button>

                      {/* Bottom Navigation Dock (Core) */}
                      <div className="rounded border border-steel/80 bg-ink px-2.5 py-1 flex items-center justify-between font-mono text-[9px] text-mist">
                        <span>Bottom Navigation Dock (Patch · Studio · Live · Fixtures · Monitor)</span>
                        <span className="text-pine font-semibold">ON</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {tab === "project" && (
              <div
                data-testid="settings-panel-project"
                className="p-4 flex flex-col gap-3"
              >
                <div className="rounded-md border border-steel bg-slate-dark p-3.5 flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex flex-col">
                      <span className="font-sans text-xs font-semibold text-frost">
                        Automatic Show Autosave
                      </span>
                      <span className="font-mono text-[10px] text-fog">
                        Writes .takt.xml.autosave every 60 s or 20 edits for crash recovery
                      </span>
                    </div>
                    <SettingsSwitch
                      checked={autosaveEnabled}
                      onToggle={() => void setAutosaveEnabled(!autosaveEnabled)}
                      testId="settings-autosave-toggle"
                      ariaLabel="Automatic Show Autosave"
                    />
                  </div>
                  <div className="rounded border border-steel/70 bg-void px-3 py-1.5 flex items-center justify-between font-mono text-[10px]">
                    <span className="text-fog">Recovery sidecar</span>
                    <span
                      className={autosaveEnabled ? "text-pine" : "text-fog"}
                    >
                      {autosaveEnabled ? "ACTIVE (.autosave)" : "DISABLED"}
                    </span>
                  </div>
                </div>

                <div className="rounded-md border border-steel bg-slate-dark p-3.5 flex items-center justify-between gap-3">
                  <div className="flex flex-col">
                    <span className="font-sans text-xs font-semibold text-frost">
                      DMX Universe Rollover Split
                    </span>
                    <span className="font-mono text-[10px] text-fog">
                      Allow multi-channel fixtures to span universe boundaries automatically
                    </span>
                  </div>
                  <SettingsSwitch
                    checked={rolloverEnabled}
                    onToggle={() => void setRolloverEnabled(!rolloverEnabled)}
                    testId="settings-rollover-toggle"
                    ariaLabel="DMX Universe Rollover Split"
                  />
                </div>

                <div className="rounded-md border border-steel bg-slate-dark p-3.5 flex items-center justify-between gap-3">
                  <div className="flex flex-col">
                    <span className="font-sans text-xs font-semibold text-frost">
                      Keyboard Shortcuts Reference
                    </span>
                    <span className="font-mono text-[10px] text-fog">
                      Inspect global, Studio, Live, and Timeline hotkeys
                    </span>
                  </div>
                  <button
                    type="button"
                    data-testid="settings-open-shortcuts-btn"
                    onClick={() => {
                      closeSettingsModal();
                      setShortcutsModalOpen(true);
                    }}
                    className="min-h-[30px] px-3 py-1 rounded border border-steel bg-ink text-mist hover:border-fog font-mono text-xs flex items-center gap-1.5"
                  >
                    <Keyboard className="w-3.5 h-3.5 text-fog" />
                    <span>View Shortcuts (?)</span>
                  </button>
                </div>
              </div>
            )}

            {tab === "io" && (
              <div
                data-testid="settings-panel-io"
                className="p-4 flex flex-col gap-3"
              >
                <div className="rounded-md border border-steel bg-slate-dark p-3.5 flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-sans text-xs font-semibold text-frost">
                      Network DMX Output Interface
                    </span>
                    <HelpLink topic="hardwareNetwork" label="Network Docs" />
                  </div>
                  <select
                    aria-label="Settings Network Output Adapter"
                    data-testid="settings-network-adapter-select"
                    value={adapterKey}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === "auto") void setNetworkAdapter({ mode: "auto" });
                      else if (val === "offline")
                        void setNetworkAdapter({ mode: "offline" });
                      else if (val.startsWith("named:")) {
                        const name = val.slice(6);
                        const iface = interfaces.find((i) => i.name === name);
                        void setNetworkAdapter({
                          mode: "named",
                          name,
                          subnet_cidr: iface?.subnet_cidr ?? "0.0.0.0/0",
                        });
                      }
                    }}
                    className="min-h-[32px] bg-ink border border-steel rounded px-2.5 py-1 font-mono text-xs text-frost"
                  >
                    <option value="auto">Auto Interface</option>
                    {interfaces.map((iface) => (
                      <option key={iface.name} value={`named:${iface.name}`}>
                        {iface.name} ({iface.ipv4})
                      </option>
                    ))}
                    <option value="offline">Offline / Preview Only</option>
                  </select>
                </div>

                <div className="rounded-md border border-steel bg-slate-dark p-3.5 flex items-center justify-between gap-3">
                  <div className="flex flex-col">
                    <span className="font-sans text-xs font-semibold text-frost">
                      USB-DMX Interfaces
                    </span>
                    <span className="font-mono text-[10px] text-fog">
                      {usbDmxDevices.length > 0
                        ? `${usbDmxDevices.length} adapter(s) detected`
                        : "No USB-DMX adapters detected"}
                    </span>
                  </div>
                  <button
                    type="button"
                    data-testid="settings-rescan-usb-btn"
                    onClick={() => void refreshUsbDmxDevices()}
                    className="min-h-[30px] px-3 py-1 rounded border border-steel bg-ink text-mist hover:border-fog font-mono text-xs flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-fog" />
                    <span>Rescan USB</span>
                  </button>
                </div>

                <div className="rounded-md border border-steel bg-slate-dark p-3.5 flex items-center justify-between gap-3">
                  <div className="flex flex-col">
                    <span className="font-sans text-xs font-semibold text-frost flex items-center gap-1.5">
                      <Sliders className="w-3.5 h-3.5 text-fog" />
                      <span>MIDI Soft-Takeover (Fader Pickup)</span>
                    </span>
                    <span className="font-mono text-[10px] text-fog">
                      Prevent sudden brightness jumps when hardware faders mismatch live values
                    </span>
                  </div>
                  <SettingsSwitch
                    checked={Boolean(midiStatus.soft_takeover_enabled)}
                    onToggle={() =>
                      void setMidiSoftTakeover(!midiStatus.soft_takeover_enabled)
                    }
                    testId="settings-midi-takeover-toggle"
                    ariaLabel="MIDI Soft-Takeover"
                  />
                </div>

                <div className="rounded-md border border-steel bg-slate-dark p-3.5 flex flex-col gap-3 font-mono text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Mic className="w-4 h-4 text-pine shrink-0" />
                      <span className="font-sans text-xs font-semibold text-frost">
                        Live Audio Input &amp; Reactive Settings
                      </span>
                    </div>
                    <button
                      type="button"
                      data-testid="settings-audio-enable-btn"
                      aria-pressed={liveAudioConfig.enabled}
                      onClick={() =>
                        void configureLiveAudio({
                          enabled: !liveAudioConfig.enabled,
                        })
                      }
                      className={`min-h-[28px] px-2.5 py-1 rounded border text-[11px] font-semibold transition-colors ${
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
                      data-testid="settings-audio-error"
                      className="rounded border border-signal/70 bg-signal/15 px-2.5 py-1.5 text-[11px] text-frost"
                    >
                      Audio Capture Error: {liveAudioLastError}
                    </div>
                  )}

                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label="Audio Input Device"
                      data-testid="settings-audio-device-select"
                      value={`${liveAudioConfig.loopback ? "loopback" : "input"}::${liveAudioConfig.device_name ?? ""}`}
                      onChange={(e) => {
                        const [mode, ...rest] = e.target.value.split("::");
                        const name = rest.join("::");
                        void configureLiveAudio({
                          device_name: name ? name : null,
                          loopback: mode === "loopback",
                        });
                      }}
                      className="flex-1 min-w-0 min-h-[30px] bg-pitch border border-steel rounded px-2 py-1 text-xs text-mist"
                    >
                      <option value="input::">System Default Input</option>
                      <option value="loopback::">
                        System Default Output [Loopback]
                      </option>
                      {audioInputDevices.map((dev) => (
                        <option
                          key={`${dev.is_loopback ? "lb" : "in"}:${dev.name}`}
                          value={`${dev.is_loopback ? "loopback" : "input"}::${dev.name}`}
                        >
                          {dev.name}
                          {dev.is_loopback ? " [Loopback]" : ""}
                          {dev.is_default ? " (Default)" : ""}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      data-testid="settings-audio-refresh-btn"
                      onClick={() => void refreshAudioInputDevices()}
                      title="Refresh audio input devices"
                      className="min-h-[30px] px-2 rounded border border-steel bg-ink text-mist hover:border-fog"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div className="flex items-center justify-between gap-2 bg-pitch border border-steel/70 rounded px-2.5 py-1.5">
                      <span className="text-[11px] text-mist">Auto-Gain (AGC)</span>
                      <SettingsSwitch
                        checked={liveAudioConfig.auto_gain ?? true}
                        onToggle={() =>
                          void configureLiveAudio({
                            auto_gain: !(liveAudioConfig.auto_gain ?? true),
                          })
                        }
                        testId="settings-audio-agc-toggle"
                        ariaLabel="Audio Auto-Gain"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 bg-pitch border border-steel/70 rounded px-2.5 py-1.5">
                      <span className="text-[11px] text-mist">Beat Sync</span>
                      <SettingsSwitch
                        checked={liveAudioConfig.beat_sync_enabled}
                        onToggle={() =>
                          void configureLiveAudio({
                            beat_sync_enabled: !liveAudioConfig.beat_sync_enabled,
                          })
                        }
                        testId="settings-audio-beat-sync-toggle"
                        ariaLabel="Audio Beat Sync"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 bg-pitch border border-steel/70 rounded px-2.5 py-1.5">
                      <span className="text-[11px] text-mist">Kick Flash</span>
                      <SettingsSwitch
                        checked={liveAudioConfig.kick_flash_enabled}
                        onToggle={() =>
                          void configureLiveAudio({
                            kick_flash_enabled: !liveAudioConfig.kick_flash_enabled,
                          })
                        }
                        testId="settings-audio-kick-flash-toggle"
                        ariaLabel="Audio Kick Flash"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div className="flex flex-col gap-1">
                      <span className="text-[10px] text-fog">Input Gain</span>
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
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <span className="text-[10px] text-fog">Sensitivity</span>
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
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <span className="text-[10px] text-fog">Reaction Speed</span>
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
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <span className="text-[10px] text-fog">Phase Lead</span>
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
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <span className="text-[10px] text-fog">RMS Dimmer Mod</span>
                      <NumericSlider
                        ariaLabel="Audio Dimmer Mod Depth"
                        value={liveAudioConfig.dimmer_mod_depth}
                        defaultValue={0}
                        min={0}
                        max={1}
                        step={0.05}
                        displayMultiplier={100}
                        unit="%"
                        precision={0}
                        onChange={(v) =>
                          void configureLiveAudio({ dimmer_mod_depth: v })
                        }
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <span className="text-[10px] text-fog">FX Speed Mod</span>
                      <NumericSlider
                        ariaLabel="Audio FX Speed Mod Depth"
                        value={liveAudioConfig.fx_speed_mod_depth}
                        defaultValue={0}
                        min={0}
                        max={1}
                        step={0.05}
                        displayMultiplier={100}
                        unit="%"
                        precision={0}
                        onChange={(v) =>
                          void configureLiveAudio({ fx_speed_mod_depth: v })
                        }
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {tab === "autopilot" && (
              <div
                data-testid="settings-panel-autopilot"
                className="flex flex-col flex-1 min-h-0"
              >
                <EnergyAutoPilotPanel />
              </div>
            )}

            {tab === "automation" && (
              <div
                data-testid="settings-panel-automation"
                className="flex flex-col flex-1 min-h-0"
              >
                <AutomationSettingsContent active={open && tab === "automation"} />
              </div>
            )}

            {tab === "updates" && (
              <div
                data-testid="settings-panel-updates"
                className="flex flex-col flex-1 min-h-0"
              >
                <ReleaseCheckContent />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
