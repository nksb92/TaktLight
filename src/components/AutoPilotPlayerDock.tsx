import {
  Layers,
  ListMusic,
  Palette,
  Pause,
  Play,
  Rows3,
  SkipBack,
  SkipForward,
  Sparkles,
  Sun,
  Zap,
} from "lucide-react";
import {
  type EnergyTier,
  formatEnergyTierLabel,
  PROCEDURAL_AUTOPILOT_SCENE_NAMES,
} from "../lib/liveControlLogic";
import type { FixtureRole } from "../lib/patchLogic";
import { useTaktStore } from "../store/useTaktStore";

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
  const configureEnergyAutoPilot = useTaktStore(
    (s) => s.configureEnergyAutoPilot,
  );
  const triggerAutoPilotNext = useTaktStore((s) => s.triggerAutoPilotNext);
  const promoteAutoPilotScene = useTaktStore((s) => s.promoteAutoPilotScene);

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

  const phraseTotal = autopilotStatus.phrase_duration_beats ?? null;
  const beatsLeft = autopilotStatus.beats_until_next_effect;
  const phraseProgressPct =
    isRunning && phraseTotal && phraseTotal > 0 && beatsLeft !== null
      ? Math.max(
          0,
          Math.min(100, Math.round(((phraseTotal - beatsLeft) / phraseTotal) * 100)),
        )
      : 0;

  const upcomingQueue = (autopilotStatus.upcoming_scene_ids ?? []).slice(0, 5);

  return (
    <section
      data-testid="autopilot-player-dock"
      aria-label="Auto-Pilot Player"
      className="shrink-0 bg-slate-dark border border-steel rounded-panel px-3 py-2 flex flex-wrap lg:flex-nowrap items-center justify-between gap-3"
    >
      {/* Left: Now Playing Effect(s) + Palette Swatch + Tier Badge */}
      <div className="flex items-center gap-2.5 min-w-0 flex-1 basis-56">
        <div className="w-8 h-8 rounded-md bg-ink border border-steel flex items-center justify-center shrink-0">
          {activeRoleEntries.length > 0
            ? roleIcon(activeRoleEntries[0][0])
            : roleIcon("generic")}
        </div>
        <div className="min-w-0 flex flex-col gap-0.5">
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-[9px] uppercase tracking-wider text-fog">
              Auto-Pilot
            </span>
            <span
              data-testid="autopilot-dock-tier-badge"
              className={`px-1.5 py-[1px] rounded border font-mono text-[9px] font-semibold uppercase ${tierBadgeClass(
                autopilotStatus.effective_tier,
              )}`}
            >
              {formatEnergyTierLabel(autopilotStatus.effective_tier)}
            </span>
            {isPausedByManual && (
              <span className="px-1.5 py-[1px] rounded border border-steel bg-ink font-mono text-[9px] text-fog uppercase">
                Paused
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

      {/* Center: Music-Player Transport + Beat-Phrase Progress Bar */}
      <div className="flex flex-col items-center gap-1 shrink-0 min-w-[240px]">
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="autopilot-prev-scene-btn"
            onClick={() => void triggerAutoPilotNext("prev_scene")}
            title="Previous Auto-Pilot Effect"
            className="w-7 h-7 rounded-full border border-steel bg-ink text-mist hover:border-fog hover:text-frost flex items-center justify-center transition-colors"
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
                ? "Stop Energy Auto-Pilot"
                : isPausedByManual
                  ? "Resume Energy Auto-Pilot"
                  : "Start Energy Auto-Pilot"
            }
            className={`w-9 h-9 rounded-full border flex items-center justify-center transition-all ${
              isRunning
                ? "bg-ember border-frost text-void shadow-[0_0_10px_rgba(255,85,0,0.4)] hover:bg-burnt"
                : "bg-ink border-steel text-frost hover:border-ember"
            }`}
          >
            {isRunning ? (
              <Pause className="w-4 h-4 fill-current" />
            ) : (
              <Play className="w-4 h-4 fill-current ml-0.5" />
            )}
          </button>

          <button
            type="button"
            data-testid="autopilot-next-scene-btn"
            onClick={() => void triggerAutoPilotNext("scene")}
            title="Next Auto-Pilot Effect"
            className="w-7 h-7 rounded-full border border-steel bg-ink text-mist hover:border-fog hover:text-frost flex items-center justify-center transition-colors"
          >
            <SkipForward className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            data-testid="autopilot-next-color-btn"
            onClick={() => void triggerAutoPilotNext("color")}
            title="Next OKLAB Color Palette / Scene"
            className="px-2 h-7 rounded-full border border-steel bg-ink text-mist hover:border-plum hover:text-frost font-mono text-[10px] flex items-center gap-1 transition-colors"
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
      </div>

      {/* Right: Effects Waiting Queue (3-5 items, clickable to promote) */}
      <div className="flex items-center gap-1.5 min-w-0 flex-1 basis-56 justify-end overflow-hidden">
        <ListMusic className="w-3.5 h-3.5 text-fog shrink-0" />
        <div
          data-testid="autopilot-queue-list"
          className="flex items-center gap-1 overflow-x-auto max-w-full"
        >
          {upcomingQueue.length === 0 ? (
            <span className="font-mono text-[10px] text-fog whitespace-nowrap">
              {autopilotStatus.enabled ? "Single look active" : "Queue idle"}
            </span>
          ) : (
            upcomingQueue.map((sid, idx) => (
              <button
                key={`${sid}-${idx}`}
                type="button"
                data-testid={`autopilot-queue-item-${sid}`}
                onClick={() => void promoteAutoPilotScene(sid)}
                title={`Play '${resolveSceneName(sid)}' next`}
                className="px-2 py-1 rounded border border-steel bg-ink hover:border-ember text-mist hover:text-frost font-mono text-[10px] whitespace-nowrap transition-colors shrink-0"
              >
                <span className="text-fog mr-1">{idx + 1}.</span>
                {resolveSceneName(sid)}
              </button>
            ))
          )}
        </div>
      </div>
    </section>
  );
}
