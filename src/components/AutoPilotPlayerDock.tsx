import {
  ChevronDown,
  Layers,
  ListMusic,
  Lock,
  Mic,
  MicOff,
  Palette,
  Pause,
  Play,
  RefreshCw,
  Rows3,
  Settings,
  SkipBack,
  SkipForward,
  Sparkles,
  Sun,
  Zap,
} from "lucide-react";
import { useState } from "react";
import {
  ENERGY_TIERS,
  type EnergyTier,
  formatEnergyTierLabel,
  PROCEDURAL_AUTOPILOT_SCENE_NAMES,
} from "../lib/liveControlLogic";
import type { FixtureRole } from "../lib/patchLogic";
import { useTaktStore } from "../store/useTaktStore";
import { LiveSpectrumDisplay } from "./LiveSpectrumDisplay";
import { Switch } from "./Switch";

function roleIcon(role: FixtureRole | "generic") {
  switch (role) {
    case "wash":
      return <Sun className="w-3.5 h-3.5 text-ember shrink-0" />;
    case "pixel_bar":
      return <Rows3 className="w-3.5 h-3.5 text-cobalt shrink-0" />;
    case "blinder":
      return <Zap className="w-3.5 h-3.5 text-frost shrink-0" />;
    case "strobe":
      return <Sparkles className="w-3.5 h-3.5 text-plum shrink-0" />;
    default:
      return <Layers className="w-3.5 h-3.5 text-ember shrink-0" />;
  }
}

function tierBadgeClass(tier: EnergyTier): string {
  switch (tier) {
    case "high":
      return "bg-ember/25 border-ember text-frost";
    case "medium":
      return "bg-plum/25 border-plum text-frost";
    case "low":
      return "bg-cobalt/25 border-cobalt text-frost";
    default:
      return "bg-ink border-steel text-fog";
  }
}

export function AutoPilotPlayerDock() {
  const showState = useTaktStore((s) => s.showState);
  const autopilotStatus = useTaktStore((s) => s.autopilotStatus);
  const liveAudioConfig = useTaktStore((s) => s.liveAudioConfig);
  const liveAudioMetrics = useTaktStore((s) => s.liveAudioMetrics);
  const liveAudioLastError = useTaktStore((s) => s.liveAudioLastError);
  const audioInputDevices = useTaktStore((s) => s.audioInputDevices);
  const refreshAudioInputDevices = useTaktStore(
    (s) => s.refreshAudioInputDevices,
  );
  const fohShowLock = useTaktStore((s) => s.fohShowLock);
  const configureEnergyAutoPilot = useTaktStore(
    (s) => s.configureEnergyAutoPilot,
  );
  const configureLiveAudio = useTaktStore((s) => s.configureLiveAudio);
  const triggerAutoPilotNext = useTaktStore((s) => s.triggerAutoPilotNext);
  const promoteAutoPilotScene = useTaktStore((s) => s.promoteAutoPilotScene);
  const openSettingsModal = useTaktStore((s) => s.openSettingsModal);
  const [audioQuickOpen, setAudioQuickOpen] = useState(false);

  const resolveSceneName = (id: string | null | undefined): string => {
    if (!id) return "Idle";
    const authored = showState.scenes.find((s) => s.id === id);
    if (authored) return authored.name;
    return PROCEDURAL_AUTOPILOT_SCENE_NAMES[id] ?? id;
  };

  const activeRoleEntries = Object.entries(
    autopilotStatus.active_role_scenes ?? {},
  ).filter(([, sid]) => Boolean(sid)) as Array<[FixtureRole, string]>;

  const activePalette = autopilotStatus.current_palette_id
    ? showState.color_palettes.find(
        (p) => p.id === autopilotStatus.current_palette_id,
      )
    : null;
  const paletteColors =
    activePalette?.colors && activePalette.colors.length > 0
      ? activePalette.colors
      : activePalette
        ? [activePalette.hex_start, activePalette.hex_end]
        : [];

  const isRunning = autopilotStatus.enabled && !autopilotStatus.paused_by_manual;
  const isPausedByManual =
    autopilotStatus.enabled && autopilotStatus.paused_by_manual;
  const isColorPausedByManual =
    isRunning && Boolean(autopilotStatus.color_paused_by_manual);

  const phraseTotal = autopilotStatus.phrase_duration_beats ?? null;
  const beatsLeft = autopilotStatus.beats_until_next_effect;
  const phraseProgressPct =
    isRunning && phraseTotal && phraseTotal > 0 && beatsLeft !== null
      ? Math.max(
          0,
          Math.min(100, Math.round(((phraseTotal - beatsLeft) / phraseTotal) * 100)),
        )
      : 0;

  const displayTier = autopilotStatus.enabled
    ? autopilotStatus.effective_tier
    : (liveAudioMetrics.energy_tier ?? autopilotStatus.detected_tier);

  const upcomingQueue = (autopilotStatus.upcoming_scene_ids ?? []).slice(0, 3);

  return (
    <section
      data-testid="autopilot-player-dock"
      aria-label="Auto-Pilot Player"
      className="shrink-0 bg-slate-dark border border-steel rounded-panel p-3 flex flex-col gap-2.5"
    >
      {/* Top Row: Now Playing + Tier Badge + Audio Capture Toggle + Settings */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <div className="w-8 h-8 rounded-md bg-ink border border-steel flex items-center justify-center shrink-0">
            {activeRoleEntries.length > 0
              ? roleIcon(activeRoleEntries[0][0])
              : roleIcon("generic")}
          </div>
          <div className="min-w-0 flex flex-col gap-0.5">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="font-mono text-[10px] uppercase tracking-wider text-fog font-semibold">
                Auto-Pilot
              </span>
              <span
                data-testid="autopilot-dock-tier-badge"
                className={`px-1.5 py-[1px] rounded border font-mono text-[9px] font-semibold uppercase ${tierBadgeClass(
                  displayTier,
                )}`}
              >
                {formatEnergyTierLabel(displayTier)}
              </span>
              {isPausedByManual && (
                <span className="px-1.5 py-[1px] rounded border border-steel bg-ink font-mono text-[9px] text-fog uppercase">
                  Paused
                </span>
              )}
              {isColorPausedByManual && (
                <span
                  data-testid="autopilot-dock-color-manual-badge"
                  title="Color rotation paused by manual Colors bank override (FX Auto-Pilot continues). Click Next Color to resume."
                  className="px-1.5 py-[1px] rounded border border-ember/50 bg-ember/15 font-mono text-[9px] text-frost uppercase"
                >
                  Color Manual
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 min-w-0">
              <span
                data-testid="autopilot-dock-now-playing"
                className="font-sans text-xs font-semibold text-frost truncate"
              >
                {activeRoleEntries.length > 0
                  ? activeRoleEntries
                      .map(([, sid]) => resolveSceneName(sid))
                      .join(" · ")
                  : resolveSceneName(autopilotStatus.current_scene_id)}
              </span>
              {paletteColors.length > 0 && (
                <span
                  data-testid="autopilot-dock-palette-swatch"
                  title={activePalette?.name ?? "Active OKLAB Palette"}
                  className="w-8 h-2.5 rounded-sm border border-steel shrink-0"
                  style={{
                    background: `linear-gradient(90deg, ${paletteColors.join(", ")})`,
                  }}
                />
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <div className="inline-flex items-center rounded border border-steel bg-ink overflow-hidden">
            <button
              type="button"
              data-testid="autopilot-audio-capture-btn"
              aria-pressed={liveAudioConfig.enabled}
              onClick={() =>
                void configureLiveAudio({ enabled: !liveAudioConfig.enabled })
              }
              title={
                liveAudioConfig.enabled
                  ? "Audio Capture Active (click to stop)"
                  : "Enable Live Audio Capture"
              }
              className={`h-7 px-2 font-mono text-[10px] font-semibold inline-flex items-center justify-center gap-1 transition-colors ${
                liveAudioConfig.enabled
                  ? "bg-pine/25 text-frost"
                  : "text-fog hover:text-mist"
              }`}
            >
              {liveAudioConfig.enabled ? (
                <Mic className="w-3 h-3 text-pine" />
              ) : (
                <MicOff className="w-3 h-3" />
              )}
              <span>{liveAudioConfig.enabled ? "Audio ON" : "Audio"}</span>
            </button>
            <button
              type="button"
              data-testid="autopilot-audio-popover-toggle"
              aria-label="Quick Audio Device & Beat Sync Options"
              aria-expanded={audioQuickOpen}
              onClick={() => setAudioQuickOpen((v) => !v)}
              className="h-7 px-1 border-l border-steel/70 text-fog hover:text-frost inline-flex items-center justify-center"
            >
              <ChevronDown className="w-3 h-3" />
            </button>
          </div>

          <button
            type="button"
            data-testid="autopilot-open-settings-btn"
            disabled={fohShowLock}
            onClick={() => openSettingsModal("autopilot")}
            title="Auto-Pilot & Detector Settings"
            className="w-7 h-7 rounded border border-steel bg-ink text-fog hover:text-frost hover:border-fog disabled:opacity-40 inline-flex items-center justify-center transition-colors"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {audioQuickOpen && (
        <div
          data-testid="autopilot-audio-quick-drawer"
          className="rounded border border-steel/70 bg-pitch p-2 flex flex-col gap-2 font-mono text-[10px]"
        >
          <div className="flex items-center gap-1">
            <select
              aria-label="Live Dock Audio Input Device"
              value={`${liveAudioConfig.loopback ? "loopback" : "input"}::${liveAudioConfig.device_name ?? ""}`}
              onChange={(e) => {
                const [mode, ...rest] = e.target.value.split("::");
                const devName = rest.join("::");
                void configureLiveAudio({
                  device_name: devName ? devName : null,
                  loopback: mode === "loopback",
                });
              }}
              className="flex-1 min-w-0 h-7 bg-ink border border-steel rounded px-1.5 text-[10px] text-frost"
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
                </option>
              ))}
            </select>
            <button
              type="button"
              aria-label="Refresh Live Audio Devices"
              onClick={() => void refreshAudioInputDevices()}
              className="h-7 w-7 rounded border border-steel bg-ink text-fog hover:text-frost inline-flex items-center justify-center shrink-0"
            >
              <RefreshCw className="w-3 h-3" />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <div className="flex items-center justify-between gap-1.5 bg-ink border border-steel/60 rounded px-2 py-1">
              <span className="text-mist">Beat Sync</span>
              <Switch
                ariaLabel="Dock Audio Beat Sync"
                checked={liveAudioConfig.beat_sync_enabled}
                onChange={(on) =>
                  void configureLiveAudio({ beat_sync_enabled: on })
                }
              />
            </div>
            <div className="flex items-center justify-between gap-1.5 bg-ink border border-steel/60 rounded px-2 py-1">
              <span className="text-mist">Kick Flash</span>
              <Switch
                ariaLabel="Dock Audio Kick Flash"
                checked={liveAudioConfig.kick_flash_enabled}
                onChange={(on) =>
                  void configureLiveAudio({ kick_flash_enabled: on })
                }
              />
            </div>
          </div>
        </div>
      )}

      {liveAudioLastError && (
        <div
          data-testid="live-audio-error"
          className="rounded border border-signal/70 bg-signal/15 px-2 py-1 font-mono text-[10px] text-frost"
        >
          Audio Capture Error: {liveAudioLastError}
        </div>
      )}

      {/* Center Row: Hero Orange Start/Pause Transport + Beat-Phrase Progress Bar */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="autopilot-prev-scene-btn"
              onClick={() => void triggerAutoPilotNext("prev_scene")}
              title="Previous Auto-Pilot Effect"
              className="w-8 h-8 rounded-full border border-steel bg-ink text-mist hover:border-fog hover:text-frost inline-flex items-center justify-center transition-colors"
            >
              <SkipBack className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              data-testid="autopilot-player-play-btn"
              aria-pressed={isRunning}
              onClick={() => {
                if (isPausedByManual) {
                  void configureEnergyAutoPilot({
                    enabled: true,
                    resume_if_paused: true,
                  });
                } else {
                  void configureEnergyAutoPilot({
                    enabled: !autopilotStatus.enabled,
                    resume_if_paused: true,
                  });
                }
              }}
              title={
                isRunning
                  ? "Stop Energy Auto-Pilot (also stops audio capture)"
                  : isPausedByManual
                    ? "Resume Energy Auto-Pilot"
                    : "Start Energy Auto-Pilot"
              }
              className={`h-9 px-3.5 rounded-full border inline-flex items-center justify-center gap-1.5 font-mono text-xs font-bold transition-all ${
                isRunning
                  ? "bg-ember border-frost text-void shadow-[0_0_14px_rgba(255,85,0,0.5)] hover:bg-burnt"
                  : "bg-ember border-ember text-void shadow-[0_0_10px_rgba(255,85,0,0.3)] hover:bg-burnt"
              }`}
            >
              {isRunning ? (
                <>
                  <Pause className="w-3.5 h-3.5 fill-current" />
                  <span>STOP</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>{isPausedByManual ? "RESUME" : "START"}</span>
                </>
              )}
            </button>

            <button
              type="button"
              data-testid="autopilot-next-scene-btn"
              onClick={() => void triggerAutoPilotNext("scene")}
              title="Next Auto-Pilot Effect"
              className="w-8 h-8 rounded-full border border-steel bg-ink text-mist hover:border-fog hover:text-frost inline-flex items-center justify-center transition-colors"
            >
              <SkipForward className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            data-testid="autopilot-next-color-btn"
            onClick={() => void triggerAutoPilotNext("color")}
            title="Next OKLAB Color Palette / Scene"
            className="px-2.5 h-8 rounded-full border border-steel bg-ink text-mist hover:border-plum hover:text-frost font-mono text-[10px] inline-flex items-center justify-center gap-1 transition-colors"
          >
            <Palette className="w-3 h-3" />
            <span>Color</span>
          </button>
        </div>

        {/* Integrated Beat-Phrase Progress Bar */}
        <div className="w-full flex items-center gap-2 font-mono text-[9px] text-fog">
          <div
            data-testid="autopilot-phrase-progress"
            className="flex-1 h-1.5 rounded-full bg-ink border border-steel/60 overflow-hidden"
          >
            <div
              className="h-full bg-ember transition-all duration-150"
              style={{ width: `${phraseProgressPct}%` }}
            />
          </div>
          <span className="w-10 text-right shrink-0">
            {isRunning && beatsLeft !== null
              ? `${Math.ceil(beatsLeft)}b`
              : isRunning
                ? "HOLD"
                : "OFF"}
          </span>
        </div>

        {/* Live Energy Tier Mode Strip (Auto | Lock | Idle | Low | Med | High — works even under FOH Lock) */}
        <div
          data-testid="autopilot-dock-tier-strip"
          className="flex flex-wrap items-center gap-1 pt-0.5 font-mono text-[10px]"
        >
          <button
            type="button"
            data-testid="autopilot-dock-mode-auto"
            aria-pressed={
              autopilotStatus.forced_tier === null &&
              !autopilotStatus.tier_locked
            }
            onClick={() =>
              void configureEnergyAutoPilot({
                forced_tier: null,
                tier_locked: false,
              })
            }
            className={`h-6 px-1.5 rounded border inline-flex items-center justify-center transition-colors ${
              autopilotStatus.forced_tier === null &&
              !autopilotStatus.tier_locked
                ? "bg-pine/25 border-pine text-frost font-semibold"
                : "bg-ink border-steel text-fog hover:text-mist"
            }`}
          >
            Auto
          </button>
          <button
            type="button"
            data-testid="autopilot-dock-lock-tier"
            aria-pressed={autopilotStatus.tier_locked}
            onClick={() =>
              void configureEnergyAutoPilot({
                forced_tier: null,
                tier_locked: !autopilotStatus.tier_locked,
                resume_if_paused: false,
              })
            }
            className={`h-6 px-1.5 rounded border inline-flex items-center justify-center gap-0.5 transition-colors ${
              autopilotStatus.tier_locked &&
              autopilotStatus.forced_tier === null
                ? "bg-cobalt/30 border-cobalt text-frost font-semibold"
                : "bg-ink border-steel text-fog hover:text-mist"
            }`}
          >
            <Lock className="w-2.5 h-2.5" />
            <span>Lock</span>
          </button>
          {ENERGY_TIERS.map((tier) => {
            const forced = autopilotStatus.forced_tier === tier;
            return (
              <button
                key={tier}
                type="button"
                data-testid={`autopilot-dock-tier-${tier}`}
                aria-pressed={forced}
                onClick={() =>
                  void configureEnergyAutoPilot({
                    forced_tier: forced ? null : tier,
                    tier_locked: false,
                  })
                }
                className={`h-6 px-1.5 rounded border inline-flex items-center justify-center transition-colors ${
                  forced
                    ? "bg-ember/30 border-ember text-frost font-semibold"
                    : "bg-ink border-steel text-fog hover:text-mist"
                }`}
              >
                {tier === "silence"
                  ? "Idle"
                  : tier === "medium"
                    ? "Med"
                    : tier.charAt(0).toUpperCase() + tier.slice(1)}
              </button>
            );
          })}
        </div>
      </div>

      {/* Upcoming Queue: compact 3-item vertical stack (clickable to promote) */}
      <div className="flex flex-col gap-1 pt-1.5 border-t border-steel/50">
        <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-fog">
          <ListMusic className="w-3 h-3 shrink-0" />
          <span>Up Next</span>
        </div>
        <div
          data-testid="autopilot-queue-list"
          className="flex flex-col gap-1"
        >
          {upcomingQueue.length === 0 ? (
            <span className="font-mono text-[10px] text-fog">
              {autopilotStatus.enabled ? "Single look active" : "Queue idle"}
            </span>
          ) : (
            upcomingQueue.slice(0, 3).map((sid, idx) => (
              <button
                key={`${sid}-${idx}`}
                type="button"
                data-testid={`autopilot-queue-item-${sid}`}
                onClick={() => void promoteAutoPilotScene(sid)}
                title={`Play '${resolveSceneName(sid)}' next`}
                className="h-7 w-full flex items-center gap-1.5 px-2 rounded border border-steel/70 bg-ink hover:border-ember text-left text-mist hover:text-frost font-mono text-[10px] transition-colors truncate"
              >
                <span className="text-fog shrink-0">{idx + 1}.</span>
                <span className="truncate">{resolveSceneName(sid)}</span>
              </button>
            ))
          )}
        </div>
      </div>

      {/* Embedded Live 24-Band FFT Spectrum */}
      <div
        data-testid="live-fft-section"
        className="pt-2 border-t border-steel/50"
      >
        <LiveSpectrumDisplay
          metrics={liveAudioMetrics}
          tier={displayTier}
          compact
          embedded
        />
      </div>
    </section>
  );
}
