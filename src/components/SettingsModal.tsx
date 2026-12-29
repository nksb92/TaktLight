import {
  AudioLines,
  Camera,
  HelpCircle,
  History,
  Keyboard,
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
import { useRef } from "react";
import { useClampScroll } from "../lib/useClampScroll";
import { useModalA11y } from "../lib/useModalA11y";
import { type SettingsTabId, useTaktStore } from "../store/useTaktStore";
import { AutomationSettingsContent } from "./AutomationSettingsModal";
import { EnergyAutoPilotPanel } from "./EnergyAutoPilotPanel";
import { HelpLink } from "./HelpLink";
import { HelpTooltip } from "./HelpTooltip";
import { NumericSlider } from "./NumericSlider";
import { ReleaseCheckContent } from "./ReleaseCheckModal";
import { Switch } from "./Switch";

const UI_SCALE_PRESETS = [90, 100, 110, 120, 130] as const;

const SETTINGS_TABS: ReadonlyArray<{
  id: SettingsTabId;
  label: string;
  icon: typeof Monitor;
}> = [
  { id: "appearance", label: "Appearance & Layout", icon: Monitor },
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
    <Switch
      checked={checked}
      onChange={() => onToggle()}
      testId={testId}
      ariaLabel={ariaLabel}
      size="md"
      accent="ember"
    />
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
  const contentScrollRef = useRef<HTMLDivElement | null>(null);
  const effectiveTab: SettingsTabId = tab === "workspace" ? "appearance" : tab;
  useClampScroll(contentScrollRef, [effectiveTab, open], { resetToTop: true });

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
            className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-ink text-fog hover:text-frost hover:border-fog"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Body: Left Tab Rail + Content */}
        <div className="flex-1 min-h-0 flex flex-col sm:flex-row overflow-hidden">
          <nav
            aria-label="Settings Categories"
            className="sm:w-52 shrink-0 border-b sm:border-b-0 sm:border-r border-steel bg-pitch p-2 flex sm:flex-col gap-1 overflow-x-auto"
          >
            {SETTINGS_TABS.map(({ id, label, icon: Icon }) => {
              const active = effectiveTab === id;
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
                  className={`h-8 px-2.5 rounded border font-mono text-xs flex items-center justify-between gap-2 whitespace-nowrap transition-colors ${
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

          <div
            ref={contentScrollRef}
            data-testid="settings-content-scroll"
            className="flex-1 min-w-0 min-h-0 overflow-y-auto bg-pitch"
          >
            {effectiveTab === "appearance" && (
              <div
                data-testid="settings-panel-appearance"
                className="p-4 flex flex-col gap-3"
              >
                {/* UI Scale Card */}
                <div className="rounded-md border border-steel bg-slate-dark p-3.5 flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-sans text-xs font-semibold text-frost">
                        UI Scale ({uiScalePct}%)
                      </span>
                      <span className="px-1.5 py-0.5 rounded border border-steel bg-ink font-mono text-[10px] text-fog">
                        Ctrl + / - / 0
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
                          className={`h-7 inline-flex items-center justify-center px-2.5 rounded border font-mono text-[11px] transition-colors ${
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
                </div>

                {/* Help Tooltips Card */}
                <div className="rounded-md border border-steel bg-slate-dark p-3.5 flex items-center justify-between gap-3">
                  <span className="font-sans text-xs font-semibold text-frost flex items-center gap-1.5">
                    <HelpCircle className="w-3.5 h-3.5 text-fog" />
                    <span>Show Help Tooltips</span>
                  </span>
                  <SettingsSwitch
                    checked={showHelpTooltips}
                    onToggle={() => setShowHelpTooltips(!showHelpTooltips)}
                    testId="settings-help-tooltips-toggle"
                    ariaLabel="Show Help Tooltips"
                  />
                </div>

                {/* Workspace Layout Switches */}
                <div
                  data-testid="settings-panel-layout"
                  className="rounded-md border border-steel bg-slate-dark p-3.5 flex flex-col gap-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-sans text-xs font-semibold text-frost">
                      Workspace Layout
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="snapshot-live-scene-btn"
                        onClick={() => {
                          void captureLiveSnapshotToScene();
                          closeSettingsModal();
                        }}
                        className="h-8 px-3 rounded border border-steel bg-ink text-mist hover:border-ember hover:text-frost font-mono text-xs inline-flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <Camera className="w-3.5 h-3.5 text-fog" />
                        <span>Snapshot Live</span>
                      </button>
                      <button
                        type="button"
                        data-testid="settings-reset-layout-btn"
                        onClick={() => resetStudioLayout()}
                        className="h-8 px-3 rounded border border-steel bg-ink text-mist hover:border-fog hover:text-frost font-mono text-xs inline-flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <RotateCcw className="w-3.5 h-3.5 text-fog" />
                        <span>Reset Layout</span>
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-col gap-2">
                    <div className="rounded border border-steel/70 bg-pitch px-3 py-2 flex items-center justify-between gap-3">
                      <span className="font-sans text-xs font-medium text-frost">
                        Show FX Inspector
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

                    <div className="rounded border border-steel/70 bg-pitch px-3 py-2 flex items-center justify-between gap-3">
                      <span className="font-sans text-xs font-medium text-frost">
                        Show 2D Grid &amp; Bottom Dock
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

                    <div className="rounded border border-steel/70 bg-pitch px-3 py-2 flex items-center justify-between gap-3">
                      <span className="font-sans text-xs font-medium text-frost flex items-center gap-1.5">
                        <span>Key Mapping Overlay</span>
                        <HelpTooltip text="Click any scene in Studio or Live to bind a keyboard trigger key." />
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
                  </div>
                </div>
              </div>
            )}

            {effectiveTab === "project" && (
              <div
                data-testid="settings-panel-project"
                className="p-4 flex flex-col gap-3"
              >
                <div className="rounded-md border border-steel bg-slate-dark p-3.5 flex items-center justify-between gap-3">
                  <span className="font-sans text-xs font-semibold text-frost flex items-center gap-1.5">
                    <span>Automatic Show Autosave</span>
                    <HelpTooltip text="Writes a .takt.xml.autosave recovery snapshot every 60 s or 20 edits." />
                  </span>
                  <SettingsSwitch
                    checked={autosaveEnabled}
                    onToggle={() => void setAutosaveEnabled(!autosaveEnabled)}
                    testId="settings-autosave-toggle"
                    ariaLabel="Automatic Show Autosave"
                  />
                </div>

                <div className="rounded-md border border-steel bg-slate-dark p-3.5 flex items-center justify-between gap-3">
                  <span className="font-sans text-xs font-semibold text-frost flex items-center gap-1.5">
                    <span>DMX Universe Rollover Split</span>
                    <HelpTooltip text="Allows multi-channel fixtures to span universe boundaries automatically." />
                  </span>
                  <SettingsSwitch
                    checked={rolloverEnabled}
                    onToggle={() => void setRolloverEnabled(!rolloverEnabled)}
                    testId="settings-rollover-toggle"
                    ariaLabel="DMX Universe Rollover Split"
                  />
                </div>

                <div className="rounded-md border border-steel bg-slate-dark p-3.5 flex items-center justify-between gap-3">
                  <span className="font-sans text-xs font-semibold text-frost">
                    Keyboard Shortcuts
                  </span>
                  <button
                    type="button"
                    data-testid="settings-open-shortcuts-btn"
                    onClick={() => {
                      closeSettingsModal();
                      setShortcutsModalOpen(true);
                    }}
                    className="h-8 px-3 rounded border border-steel bg-ink text-mist hover:border-fog font-mono text-xs inline-flex items-center justify-center gap-1.5"
                  >
                    <Keyboard className="w-3.5 h-3.5 text-fog" />
                    <span>View Shortcuts (?)</span>
                  </button>
                </div>
              </div>
            )}

            {effectiveTab === "io" && (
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
                    className="h-8 bg-ink border border-steel rounded px-2.5 font-mono text-xs text-frost"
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
                  <div className="flex items-center gap-2">
                    <span className="font-sans text-xs font-semibold text-frost">
                      USB-DMX Interfaces
                    </span>
                    <span className="px-1.5 py-0.5 rounded border border-steel bg-ink font-mono text-[10px] text-fog">
                      {usbDmxDevices.length} detected
                    </span>
                  </div>
                  <button
                    type="button"
                    data-testid="settings-rescan-usb-btn"
                    onClick={() => void refreshUsbDmxDevices()}
                    className="h-8 px-3 rounded border border-steel bg-ink text-mist hover:border-fog font-mono text-xs inline-flex items-center justify-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-fog" />
                    <span>Rescan USB</span>
                  </button>
                </div>

                <div className="rounded-md border border-steel bg-slate-dark p-3.5 flex items-center justify-between gap-3">
                  <span className="font-sans text-xs font-semibold text-frost flex items-center gap-1.5">
                    <Sliders className="w-3.5 h-3.5 text-fog" />
                    <span>MIDI Soft-Takeover (Fader Pickup)</span>
                    <HelpTooltip text="Prevents sudden brightness jumps when hardware faders mismatch live values." />
                  </span>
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
                      className={`h-7 inline-flex items-center justify-center px-2.5 rounded border text-[11px] font-semibold transition-colors ${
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
                      className="flex-1 min-w-0 h-8 bg-pitch border border-steel rounded px-2 text-xs text-mist"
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
                      className="h-8 w-8 inline-flex items-center justify-center rounded border border-steel bg-ink text-mist hover:border-fog shrink-0"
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

            {effectiveTab === "autopilot" && (
              <div
                data-testid="settings-panel-autopilot"
                className="flex flex-col flex-1 min-h-0"
              >
                <EnergyAutoPilotPanel hideTransport />
              </div>
            )}

            {effectiveTab === "automation" && (
              <div
                data-testid="settings-panel-automation"
                className="flex flex-col flex-1 min-h-0"
              >
                <AutomationSettingsContent active={open && tab === "automation"} />
              </div>
            )}

            {effectiveTab === "updates" && (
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
