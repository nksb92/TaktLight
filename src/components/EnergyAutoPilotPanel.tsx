import {
  ChevronDown,
  ChevronRight,
  HelpCircle,
  Lock,
  Palette,
  Play,
  Shuffle,
  Sliders,
  Sparkles,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  createDefaultEnergyProfile,
  DEFAULT_AUTOPILOT_BANK,
  ENERGY_TIERS,
  type EnergyProfileDef,
  type EnergyTier,
  type EnergyTierRuleDef,
  formatEnergyTierLabel,
  getRotateMode,
  PROCEDURAL_AUTOPILOT_SCENE_NAMES,
  resolveColorSceneIds,
  resolveTierSceneIds,
  type RotateMode,
  SPEED_MULTIPLIER_PRESETS,
  TEMPO_LOCK_CONFIDENCE,
} from "../lib/liveControlLogic";
import {
  FIXTURE_ROLES,
  formatFixtureRoleLabel,
} from "../lib/patchLogic";
import { useTaktStore } from "../store/useTaktStore";
import { HelpLink } from "./HelpLink";
import { HelpTooltip } from "./HelpTooltip";
import { NumericSlider } from "./NumericSlider";
import { Switch } from "./Switch";

const TIER_ACCENT: Record<
  EnergyTier,
  { badge: string; border: string; bar: string }
> = {
  silence: {
    badge: "bg-ink border-steel text-fog",
    border: "border-steel",
    bar: "bg-fog",
  },
  low: {
    badge: "bg-cobalt/25 border-cobalt text-frost",
    border: "border-cobalt",
    bar: "bg-cobalt",
  },
  medium: {
    badge: "bg-plum/25 border-plum text-frost",
    border: "border-plum",
    bar: "bg-plum",
  },
  high: {
    badge: "bg-ember/25 border-ember text-frost",
    border: "border-ember",
    bar: "bg-ember",
  },
};

interface DraftNumberInputProps {
  value: number | null | undefined;
  nullable?: boolean;
  fallbackValue?: number;
  min: number;
  max: number;
  step: number;
  placeholder?: string;
  unit?: string;
  displayScale?: number;
  roundDisplay?: boolean;
  resetKey: string;
  testId?: string;
  ariaLabel?: string;
  onCommit: (next: number | null) => void;
}

function DraftNumberInput({
  value,
  nullable = false,
  fallbackValue = 0,
  min,
  max,
  step,
  placeholder,
  unit,
  displayScale = 1,
  roundDisplay = false,
  resetKey,
  testId,
  ariaLabel,
  onCommit,
}: DraftNumberInputProps) {
  const formatProp = (v: number | null | undefined): string => {
    if (v == null || Number.isNaN(v)) return nullable ? "" : String(fallbackValue);
    const scaled = v * displayScale;
    return roundDisplay
      ? String(Math.round(scaled))
      : String(Math.round(scaled * 1000) / 1000);
  };

  const [draft, setDraft] = useState<string>(() => formatProp(value));
  const focusedRef = useRef(false);

  useEffect(() => {
    if (!focusedRef.current) {
      setDraft(formatProp(value));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, resetKey]);

  const clampScaled = (rawNum: number): number => {
    const clamped = Math.max(min, Math.min(max, rawNum));
    return clamped / displayScale;
  };

  const handleChange = (raw: string) => {
    setDraft(raw);
    const trimmed = raw.trim();
    if (trimmed === "") {
      if (nullable) onCommit(null);
      return;
    }
    if (trimmed.endsWith(".") || trimmed === "-") {
      return;
    }
    const parsed = Number.parseFloat(trimmed);
    // Avoid prematurely committing out-of-range intermediates (e.g. typing "0" before "0.5" or "16")
    if (Number.isFinite(parsed) && parsed >= min && parsed <= max) {
      onCommit(clampScaled(parsed));
    }
  };

  const finalize = () => {
    focusedRef.current = false;
    const trimmed = draft.trim();
    if (trimmed === "") {
      if (nullable) {
        onCommit(null);
        setDraft("");
      } else {
        const val = clampScaled(fallbackValue);
        onCommit(val);
        setDraft(formatProp(val));
      }
      return;
    }
    const parsed = Number.parseFloat(trimmed);
    if (Number.isFinite(parsed)) {
      const val = clampScaled(parsed);
      onCommit(val);
      setDraft(formatProp(val));
    } else {
      setDraft(formatProp(value));
    }
  };

  return (
    <div className="relative flex items-center">
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        placeholder={placeholder}
        aria-label={ariaLabel}
        data-testid={testId}
        value={draft}
        onFocus={() => {
          focusedRef.current = true;
        }}
        onChange={(e) => handleChange(e.target.value)}
        onBlur={finalize}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            finalize();
            (e.target as HTMLInputElement).blur();
          } else if (e.key === "Escape") {
            focusedRef.current = false;
            setDraft(formatProp(value));
            (e.target as HTMLInputElement).blur();
          }
        }}
        className={`h-7 w-full min-w-0 bg-ink border border-steel rounded px-2 text-mist ${unit ? "pr-11" : ""}`}
      />
      {unit && (
        <span className="pointer-events-none absolute right-2 text-[10px] text-fog">
          {unit}
        </span>
      )}
    </div>
  );
}

export function EnergyAutoPilotPanel({
  hideTransport = false,
}: {
  hideTransport?: boolean;
} = {}) {
  const showState = useTaktStore((s) => s.showState);
  const bankEnergyTiers = useTaktStore((s) => s.bankEnergyTiers);
  const autopilotColorBanks = useTaktStore((s) => s.autopilotColorBanks);
  const liveAudioConfig = useTaktStore((s) => s.liveAudioConfig);
  const liveAudioMetrics = useTaktStore((s) => s.liveAudioMetrics);
  const externalSync = useTaktStore((s) => s.externalSync);
  const autopilotStatus = useTaktStore((s) => s.autopilotStatus);

  const upsertEnergyProfile = useTaktStore((s) => s.upsertEnergyProfile);
  const configureLiveAudio = useTaktStore((s) => s.configureLiveAudio);
  const configureEnergyAutoPilot = useTaktStore(
    (s) => s.configureEnergyAutoPilot,
  );
  const triggerAutoPilotNext = useTaktStore((s) => s.triggerAutoPilotNext);

  const profiles = showState.energy_profiles ?? [];
  const [editingTier, setEditingTier] = useState<EnergyTier>("medium");
  const [showTierRules, setShowTierRules] = useState(false);
  const [showTuning, setShowTuning] = useState(false);

  const activeProfile = useMemo<EnergyProfileDef>(
    () =>
      profiles[0] ?? createDefaultEnergyProfile("ep_default", "Auto-Pilot"),
    [profiles],
  );

  const sceneNameMap = useMemo(() => {
    const map: Record<string, string> = {
      ...PROCEDURAL_AUTOPILOT_SCENE_NAMES,
    };
    for (const sc of showState.scenes) map[sc.id] = sc.name;
    return map;
  }, [showState.scenes]);

  const paletteNameMap = useMemo(() => {
    const map: Record<string, string> = {
      __auto_pal_warm: "Warm Ember Glow",
      __auto_pal_ocean: "Deep Ocean Drift",
      __auto_pal_sunset: "Sunset Amber",
      __auto_pal_cyber: "Cyberpunk Ember",
      __auto_pal_synthwave: "Neon Synthwave",
      __auto_pal_fire: "High Energy Fire",
    };
    for (const pal of showState.color_palettes) map[pal.id] = pal.name;
    return map;
  }, [showState.color_palettes]);

  const existingBanks = useMemo(() => {
    const set = new Set<string>();
    for (const sc of showState.scenes) {
      const b = sc.bank?.trim();
      if (b) set.add(b);
    }
    return Array.from(set);
  }, [showState.scenes]);

  const effectiveBankTiers = useMemo(
    () =>
      Object.keys(bankEnergyTiers).length > 0
        ? bankEnergyTiers
        : (showState.bank_energy_tiers ?? {}),
    [bankEnergyTiers, showState.bank_energy_tiers],
  );

  const effectiveColorBanks = useMemo(
    () =>
      autopilotColorBanks.length > 0
        ? autopilotColorBanks
        : (showState.autopilot_color_banks ?? []),
    [autopilotColorBanks, showState.autopilot_color_banks],
  );

  const colorSceneCount = useMemo(
    () => resolveColorSceneIds(showState.scenes, effectiveColorBanks).length,
    [showState.scenes, effectiveColorBanks],
  );

  const assignedBankNamesByTier = useMemo(() => {
    const map: Record<EnergyTier, string[]> = {
      silence: [],
      low: [],
      medium: [],
      high: [],
    };
    for (const [bank, tier] of Object.entries(effectiveBankTiers)) {
      const trimmed = bank.trim();
      if (trimmed && !map[tier].includes(trimmed)) {
        map[tier].push(trimmed);
      }
    }
    return map;
  }, [effectiveBankTiers]);

  const getLatestProfile = (): EnergyProfileDef =>
    useTaktStore.getState().showState.energy_profiles?.[0] ?? activeProfile;

  const updateProfile = (patch: Partial<EnergyProfileDef>) => {
    const latest = getLatestProfile();
    void upsertEnergyProfile({ ...latest, ...patch });
  };

  const updateTierRule = (
    tier: EnergyTier,
    patch: Partial<EnergyTierRuleDef>,
  ) => {
    const latest = getLatestProfile();
    void upsertEnergyProfile({
      ...latest,
      [tier]: { ...latest[tier], ...patch },
    });
  };

  const liveEnergy =
    autopilotStatus.enabled || autopilotStatus.normalized_energy > 0
      ? autopilotStatus.normalized_energy
      : (liveAudioMetrics.normalized_energy ?? 0);
  const liveOnset =
    autopilotStatus.enabled || autopilotStatus.onset_density > 0
      ? autopilotStatus.onset_density
      : (liveAudioMetrics.onset_density ?? 0);
  const livePulseReg = autopilotStatus.enabled
    ? (autopilotStatus.pulse_regularity ?? 0)
    : (liveAudioMetrics.pulse_regularity ?? 0);
  const liveBrightness = autopilotStatus.enabled
    ? (autopilotStatus.spectral_brightness ?? 0.5)
    : (liveAudioMetrics.spectral_brightness ?? 0.5);
  const liveSubSustain = autopilotStatus.enabled
    ? (autopilotStatus.sub_sustain ?? 0)
    : (liveAudioMetrics.sub_sustain ?? 0);
  const displayTier: EnergyTier = autopilotStatus.enabled
    ? autopilotStatus.effective_tier
    : (liveAudioMetrics.energy_tier ?? autopilotStatus.detected_tier);
  const tempoConf = liveAudioMetrics.tempo_confidence ?? 0;
  const tempoLocked =
    liveAudioMetrics.estimated_bpm !== null &&
    tempoConf >= TEMPO_LOCK_CONFIDENCE;
  const tempoConfPct = Math.round(tempoConf * 100);

  const lowMedPct = Math.round(activeProfile.low_to_med_threshold * 100);
  const medHighPct = Math.round(activeProfile.med_to_high_threshold * 100);
  const currentRule = activeProfile[editingTier];
  const currentTierBankNames = assignedBankNamesByTier[editingTier];

  return (
    <div
      className="p-3 flex flex-col gap-3"
      data-testid="live-autopilot-panel"
    >
      {/* Top Transport & Unified Tier Mode */}
      <div className="flex flex-col gap-2 bg-pitch border border-steel/70 rounded p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {!hideTransport && (
              <>
                <button
                  type="button"
                  data-testid="autopilot-enable-toggle"
                  aria-pressed={autopilotStatus.enabled}
                  onClick={() => {
                    void configureEnergyAutoPilot({
                      enabled: !autopilotStatus.enabled,
                      profile_id: activeProfile.id,
                      resume_if_paused: true,
                    });
                  }}
                  className={`h-7 px-3 rounded border font-mono text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-40 ${
                    autopilotStatus.enabled
                      ? autopilotStatus.paused_by_manual
                        ? "bg-plum/30 border-plum text-frost"
                        : "bg-ember border-frost text-frost"
                      : "bg-ink border-steel text-mist hover:border-ember"
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>
                    {autopilotStatus.enabled
                      ? autopilotStatus.paused_by_manual
                        ? "PAUSED"
                        : "AUTO-PILOT ON"
                      : "AUTO-PILOT"}
                  </span>
                </button>

                {autopilotStatus.enabled &&
                  autopilotStatus.paused_by_manual && (
                    <button
                      type="button"
                      data-testid="autopilot-resume-btn"
                      onClick={() =>
                        void configureEnergyAutoPilot({
                          enabled: true,
                          resume_if_paused: true,
                        })
                      }
                      className="h-7 px-2.5 rounded border border-pine bg-pine/25 text-frost font-mono text-xs font-semibold inline-flex items-center justify-center gap-1 hover:bg-pine/40"
                    >
                      <Play className="w-3 h-3" />
                      <span>Resume</span>
                    </button>
                  )}
              </>
            )}
            <HelpLink topic="energyAutoPilot" />

            {!hideTransport && (
              <>
                <button
                  type="button"
                  data-testid="autopilot-next-scene-btn"
                  onClick={() => void triggerAutoPilotNext("scene")}
                  className="h-7 px-2.5 rounded border border-steel bg-ink text-mist hover:border-ember font-mono text-xs inline-flex items-center justify-center gap-1"
                >
                  <Shuffle className="w-3 h-3 text-ember" />
                  <span>Next Scene</span>
                </button>

                <button
                  type="button"
                  data-testid="autopilot-next-color-btn"
                  onClick={() => void triggerAutoPilotNext("color")}
                  className="h-7 px-2.5 rounded border border-steel bg-ink text-mist hover:border-plum font-mono text-xs inline-flex items-center justify-center gap-1"
                >
                  <Palette className="w-3 h-3 text-plum" />
                  <span>Next Color</span>
                </button>
              </>
            )}
          </div>

          {/* Unified Tier Mode Selector (Auto | Lock | Idle | Low | Med | High) */}
          <div className="flex flex-wrap items-center gap-1 font-mono text-[11px]">
            <button
              type="button"
              data-testid="autopilot-mode-auto"
              onClick={() =>
                void configureEnergyAutoPilot({
                  forced_tier: null,
                  tier_locked: false,
                })
              }
              className={`h-6 inline-flex items-center justify-center px-2 rounded border transition-colors ${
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
              data-testid="autopilot-lock-tier-btn"
              aria-pressed={autopilotStatus.tier_locked}
              title="Freeze automatic energy tier changes at the current tier while still rotating scenes & colors"
              onClick={() =>
                void configureEnergyAutoPilot({
                  forced_tier: null,
                  tier_locked: !autopilotStatus.tier_locked,
                  resume_if_paused: false,
                })
              }
              className={`h-6 inline-flex items-center justify-center gap-1 px-2 rounded border transition-colors ${
                autopilotStatus.tier_locked &&
                autopilotStatus.forced_tier === null
                  ? "bg-cobalt/30 border-cobalt text-frost font-semibold"
                  : "bg-ink border-steel text-fog hover:text-mist"
              }`}
            >
              <Lock className="w-2.5 h-2.5" />
              <span>Lock</span>
            </button>
            {ENERGY_TIERS.map((tier) => (
              <button
                key={tier}
                type="button"
                data-testid={`autopilot-force-${tier}`}
                onClick={() =>
                  void configureEnergyAutoPilot({
                    forced_tier:
                      autopilotStatus.forced_tier === tier ? null : tier,
                    tier_locked: false,
                  })
                }
                className={`h-6 inline-flex items-center justify-center px-2 rounded border transition-colors ${
                  autopilotStatus.forced_tier === tier
                    ? TIER_ACCENT[tier].badge
                    : "bg-ink border-steel text-fog hover:text-mist"
                }`}
              >
                {tier === "silence"
                  ? "Idle"
                  : tier === "medium"
                    ? "Med"
                    : tier === "low"
                      ? "Low"
                      : "High"}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Live Energy Meter & Active Look Readout */}
      <div className="bg-pitch border border-steel/70 rounded p-2.5 flex flex-col gap-2 font-mono text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span
              data-testid="autopilot-active-tier-badge"
              className={`px-2 py-0.5 rounded border text-[11px] font-bold uppercase ${TIER_ACCENT[displayTier].badge}`}
            >
              {formatEnergyTierLabel(displayTier)}
            </span>
            {!liveAudioConfig.enabled && (
              <span className="px-1.5 py-0.5 rounded bg-ink border border-steel/70 text-[10px] text-fog uppercase">
                Audio OFF
              </span>
            )}
            {liveAudioConfig.enabled && (
              <span
                data-testid="autopilot-bpm-sync-badge"
                title={
                  tempoLocked
                    ? `Audio tempo locked at ${liveAudioMetrics.estimated_bpm?.toFixed(1)} BPM (${tempoConfPct}% confidence)`
                    : `Analyzing audio tempo (${tempoConfPct}% confidence, lock at ${Math.round(TEMPO_LOCK_CONFIDENCE * 100)}%)`
                }
                className={`px-2 py-0.5 rounded border text-[10px] font-semibold uppercase ${
                  tempoLocked &&
                  liveAudioConfig.beat_sync_enabled &&
                  externalSync.source === "internal"
                    ? "bg-pine/25 border-pine text-frost"
                    : tempoLocked
                      ? "bg-cobalt/25 border-cobalt text-frost"
                      : "bg-ink border-steel text-fog"
                }`}
              >
                {liveAudioMetrics.estimated_bpm
                  ? `${liveAudioMetrics.estimated_bpm.toFixed(1)} BPM`
                  : "-- BPM"}{" "}
                {tempoLocked
                  ? liveAudioConfig.beat_sync_enabled &&
                    externalSync.source === "internal"
                    ? `SYNC ${tempoConfPct}%`
                    : `LOCK ${tempoConfPct}%`
                  : "SEARCH"}
              </span>
            )}
            {liveAudioConfig.enabled &&
              !liveAudioConfig.beat_sync_enabled &&
              externalSync.source === "internal" && (
                <button
                  type="button"
                  data-testid="autopilot-enable-beat-sync-btn"
                  onClick={() =>
                    void configureLiveAudio({ beat_sync_enabled: true })
                  }
                  title="Audio Beat Sync is OFF — click to sync global Live BPM to incoming music"
                  className="h-6 inline-flex items-center justify-center px-2 rounded border border-ember/70 bg-ember/15 text-frost hover:bg-ember/30 text-[10px] font-semibold uppercase"
                >
                  Beat Sync OFF
                </button>
              )}
          </div>
          <span className="text-[11px] text-fog">
            Energy{" "}
            <strong className="text-mist">
              {Math.round(liveEnergy * 100)}%
            </strong>
          </span>
        </div>

        {/* Energy Bar with Threshold Markers */}
        <div className="relative h-3 rounded bg-ink overflow-hidden border border-steel/50">
          <div
            className={`h-full transition-all duration-75 ${TIER_ACCENT[displayTier].bar}`}
            style={{ width: `${Math.round(liveEnergy * 100)}%` }}
          />
          <div
            className="absolute top-0 bottom-0 w-0.5 bg-frost/70"
            style={{ left: `${lowMedPct}%` }}
            title={`Low -> Medium (${lowMedPct}%)`}
          />
          <div
            className="absolute top-0 bottom-0 w-0.5 bg-ember"
            style={{ left: `${medHighPct}%` }}
            title={`Medium -> High (${medHighPct}%)`}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-3">
            {(() => {
              const roleScenes = autopilotStatus.active_role_scenes ?? {};
              const activeRoleEntries = FIXTURE_ROLES.filter(
                (r) => Boolean(roleScenes[r]),
              ).map((r) => ({
                role: r,
                sceneId: roleScenes[r] as string,
              }));
              if (activeRoleEntries.length > 0) {
                return (
                  <div
                    data-testid="autopilot-active-role-scenes"
                    className="flex flex-wrap items-center gap-1.5"
                  >
                    <span className="text-fog">Active Roles:</span>
                    {activeRoleEntries.map(({ role, sceneId }) => (
                      <span
                        key={role}
                        data-testid={`autopilot-role-chip-${role}`}
                        className="px-1.5 py-0.5 rounded bg-ink border border-steel/80 text-[10px] text-frost"
                      >
                        <strong className="text-ember">
                          {formatFixtureRoleLabel(role)}:
                        </strong>{" "}
                        {sceneNameMap[sceneId] ?? sceneId}
                      </span>
                    ))}
                    {autopilotStatus.current_scene_id && (
                      <span className="px-1.5 py-0.5 rounded bg-ink border border-steel/80 text-[10px] text-frost">
                        <strong className="text-mist">Global:</strong>{" "}
                        {sceneNameMap[autopilotStatus.current_scene_id] ??
                          autopilotStatus.current_scene_id}
                      </span>
                    )}
                  </div>
                );
              }
              return (
                <span className="text-fog">
                  Active Scene:{" "}
                  <span
                    data-testid="autopilot-current-scene"
                    className="text-frost font-semibold"
                  >
                    {autopilotStatus.current_scene_id
                      ? (sceneNameMap[autopilotStatus.current_scene_id] ??
                        autopilotStatus.current_scene_id)
                      : "--"}
                  </span>
                </span>
              );
            })()}
            {(() => {
              const roleColors = autopilotStatus.active_role_color_scenes ?? {};
              const activeRoleColorEntries = FIXTURE_ROLES.filter((r) =>
                Boolean(roleColors[r]),
              ).map((r) => ({
                role: r,
                sceneId: roleColors[r] as string,
              }));
              if (activeRoleColorEntries.length > 0) {
                return (
                  <div
                    data-testid="autopilot-active-role-colors"
                    className="flex flex-wrap items-center gap-1.5"
                  >
                    <span className="text-fog">Active Color:</span>
                    {activeRoleColorEntries.map(({ role, sceneId }) => (
                      <span
                        key={role}
                        data-testid={`autopilot-role-color-chip-${role}`}
                        className="px-1.5 py-0.5 rounded bg-ink border border-steel/80 text-[10px] text-frost"
                      >
                        <strong className="text-plum">
                          {formatFixtureRoleLabel(role)}:
                        </strong>{" "}
                        {sceneNameMap[sceneId] ?? sceneId}
                      </span>
                    ))}
                    {autopilotStatus.current_color_scene_id && (
                      <span className="px-1.5 py-0.5 rounded bg-ink border border-steel/80 text-[10px] text-frost">
                        <strong className="text-mist">Global:</strong>{" "}
                        {sceneNameMap[autopilotStatus.current_color_scene_id] ??
                          autopilotStatus.current_color_scene_id}
                      </span>
                    )}
                    {autopilotStatus.color_paused_by_manual && (
                      <span className="text-[10px] text-fog">(Manual)</span>
                    )}
                  </div>
                );
              }
              return (
                <span className="text-fog">
                  Active Color:{" "}
                  <span
                    data-testid="autopilot-current-palette"
                    className="text-frost font-semibold"
                  >
                    {autopilotStatus.current_color_scene_id
                      ? `${sceneNameMap[autopilotStatus.current_color_scene_id] ?? autopilotStatus.current_color_scene_id}${autopilotStatus.color_paused_by_manual ? " (Manual)" : ""}`
                      : autopilotStatus.current_palette_id
                        ? (paletteNameMap[autopilotStatus.current_palette_id] ??
                          autopilotStatus.current_palette_id)
                        : "Baked Scene Colors"}
                  </span>
                </span>
              );
            })()}
          </div>
          <div className="flex items-center gap-3 text-fog">
            {autopilotStatus.beats_until_next_effect !== null && (
              <span>
                Next FX:{" "}
                <span className="text-mist">
                  {Math.ceil(autopilotStatus.beats_until_next_effect)}b
                </span>
              </span>
            )}
            {autopilotStatus.beats_until_next_color !== null && (
              <span>
                Next Color:{" "}
                <span className="text-mist">
                  {Math.ceil(autopilotStatus.beats_until_next_color)}b
                </span>
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Collapsed-by-default Configuration Drawers */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="autopilot-tier-rules-toggle"
          aria-expanded={showTierRules}
          onClick={() => setShowTierRules((v) => !v)}
          className={`h-7 inline-flex items-center justify-center gap-1.5 px-2.5 rounded border font-mono text-xs transition-colors ${
            showTierRules
              ? "bg-plum/25 border-plum text-frost"
              : "bg-ink border-steel text-fog hover:text-mist"
          }`}
        >
          {showTierRules ? (
            <ChevronDown className="w-3 h-3" />
          ) : (
            <ChevronRight className="w-3 h-3" />
          )}
          <span>Tier Rules</span>
        </button>

        <button
          type="button"
          data-testid="autopilot-tuning-toggle"
          aria-expanded={showTuning}
          onClick={() => setShowTuning((v) => !v)}
          className={`h-7 inline-flex items-center justify-center gap-1.5 px-2.5 rounded border font-mono text-xs transition-colors ${
            showTuning
              ? "bg-cobalt/25 border-cobalt text-frost"
              : "bg-ink border-steel text-fog hover:text-mist"
          }`}
        >
          <Sliders className="w-3 h-3" />
          <span>Detector Tuning</span>
        </button>
      </div>

      {/* Collapsible Per-Tier Rotation & Modifiers */}
      {showTierRules && (
        <div
          className="bg-pitch border border-steel/70 rounded p-2.5 flex flex-col gap-2.5 font-mono text-xs"
          data-testid="autopilot-tier-rules-panel"
        >
          <div className="flex flex-wrap items-center gap-1.5 border-b border-steel/50 pb-2">
            {ENERGY_TIERS.map((tier) => {
              const sceneCount = resolveTierSceneIds(
                showState.scenes,
                effectiveBankTiers,
                activeProfile,
                tier,
              ).length;
              const selected = editingTier === tier;
              return (
                <button
                  key={tier}
                  type="button"
                  data-testid={`autopilot-tier-tab-${tier}`}
                  onClick={() => setEditingTier(tier)}
                  className={`h-7 inline-flex items-center justify-center gap-1.5 px-2.5 rounded border font-mono text-xs transition-colors ${
                    selected
                      ? `${TIER_ACCENT[tier].badge} font-semibold`
                      : "bg-ink border-steel/70 text-fog hover:text-mist"
                  }`}
                >
                  <span>
                    {tier === "silence"
                      ? "Idle"
                      : tier === "medium"
                        ? "Med"
                        : tier === "low"
                          ? "Low"
                          : "High"}
                  </span>
                  <span className="text-[10px] opacity-80">({sceneCount})</span>
                </button>
              );
            })}

            <div className="ml-auto inline-flex items-center gap-1.5 text-[11px] text-fog">
              <span>Keep baked colors</span>
              <Switch
                ariaLabel="Keep baked colors"
                checked={currentRule.keep_baked_scene_colors}
                onChange={(checked) =>
                  updateTierRule(editingTier, {
                    keep_baked_scene_colors: checked,
                  })
                }
                accent="ember"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-[11px] text-fog">
            <span data-testid={`autopilot-tier-banks-${editingTier}`}>
              FX:{" "}
              <strong className="text-mist">
                {currentTierBankNames.length > 0
                  ? currentTierBankNames.join(", ")
                  : "Auto"}
              </strong>
            </span>
            <span
              data-testid="autopilot-color-banks-summary"
              title="Tag a Studio bank as 'Color' (right-click bank header in Studio) to drive the Color layer independently from FX"
            >
              Colors:{" "}
              <strong className="text-mist">
                {effectiveColorBanks.length > 0
                  ? `${effectiveColorBanks.join(", ")} (${colorSceneCount})`
                  : "None"}
              </strong>
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {(() => {
              const effMode = getRotateMode(
                currentRule.effect_rotate_auto,
                currentRule.effect_rotate_beats,
              );
              return (
                <div className="flex flex-col gap-1">
                  <span className="text-[10px] text-fog">FX Rotate</span>
                  <div className="flex items-center gap-1">
                    <select
                      aria-label="FX Rotate Mode"
                      data-testid="autopilot-effect-rotate-mode"
                      value={effMode}
                      onChange={(e) => {
                        const mode = e.target.value as RotateMode;
                        if (mode === "auto") {
                          updateTierRule(editingTier, {
                            effect_rotate_auto: true,
                          });
                        } else if (mode === "hold") {
                          updateTierRule(editingTier, {
                            effect_rotate_auto: false,
                            effect_rotate_beats: 0,
                          });
                        } else {
                          updateTierRule(editingTier, {
                            effect_rotate_auto: false,
                            effect_rotate_beats:
                              currentRule.effect_rotate_beats > 0
                                ? currentRule.effect_rotate_beats
                                : 16,
                          });
                        }
                      }}
                      className={`h-7 ${effMode === "custom" ? "w-20 shrink-0" : "w-full"} min-w-0 bg-ink border border-steel rounded px-1.5 text-mist`}
                    >
                      <option value="auto">Auto</option>
                      <option value="hold">Hold</option>
                      <option value="custom">Fixed</option>
                    </select>
                    {effMode === "custom" && (
                      <div className="flex-1 min-w-0">
                        <DraftNumberInput
                          value={currentRule.effect_rotate_beats}
                          fallbackValue={16}
                          min={0}
                          max={256}
                          step={4}
                          unit="beats"
                          resetKey={editingTier}
                          ariaLabel="FX Rotate (beats)"
                          testId="autopilot-effect-rotate-input"
                          onCommit={(v) =>
                            updateTierRule(editingTier, {
                              effect_rotate_auto: false,
                              effect_rotate_beats: v ?? 0,
                            })
                          }
                        />
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}

            {(() => {
              const colMode = getRotateMode(
                currentRule.color_rotate_auto,
                currentRule.color_rotate_beats,
              );
              return (
                <div className="flex flex-col gap-1">
                  <span className="text-[10px] text-fog">Color Rotate</span>
                  <div className="flex items-center gap-1">
                    <select
                      aria-label="Color Rotate Mode"
                      data-testid="autopilot-color-rotate-mode"
                      value={colMode}
                      onChange={(e) => {
                        const mode = e.target.value as RotateMode;
                        if (mode === "auto") {
                          updateTierRule(editingTier, {
                            color_rotate_auto: true,
                          });
                        } else if (mode === "hold") {
                          updateTierRule(editingTier, {
                            color_rotate_auto: false,
                            color_rotate_beats: 0,
                          });
                        } else {
                          updateTierRule(editingTier, {
                            color_rotate_auto: false,
                            color_rotate_beats:
                              currentRule.color_rotate_beats > 0
                                ? currentRule.color_rotate_beats
                                : 32,
                          });
                        }
                      }}
                      className={`h-7 ${colMode === "custom" ? "w-20 shrink-0" : "w-full"} min-w-0 bg-ink border border-steel rounded px-1.5 text-mist`}
                    >
                      <option value="auto">Auto</option>
                      <option value="hold">Hold</option>
                      <option value="custom">Fixed</option>
                    </select>
                    {colMode === "custom" && (
                      <div className="flex-1 min-w-0">
                        <DraftNumberInput
                          value={currentRule.color_rotate_beats}
                          fallbackValue={32}
                          min={0}
                          max={256}
                          step={4}
                          unit="beats"
                          resetKey={editingTier}
                          ariaLabel="Color Rotate (beats)"
                          testId="autopilot-color-rotate-input"
                          onCommit={(v) =>
                            updateTierRule(editingTier, {
                              color_rotate_auto: false,
                              color_rotate_beats: v ?? 0,
                            })
                          }
                        />
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}

            <label className="flex flex-col gap-1">
              <span className="text-[10px] text-fog">Speed</span>
              <select
                data-testid="autopilot-speed-multiplier-select"
                value={
                  currentRule.speed_multiplier == null
                    ? ""
                    : String(currentRule.speed_multiplier)
                }
                onChange={(e) =>
                  updateTierRule(editingTier, {
                    speed_multiplier: e.target.value
                      ? Number.parseFloat(e.target.value)
                      : null,
                  })
                }
                className="h-7 w-full min-w-0 bg-ink border border-steel rounded px-2 text-mist"
              >
                <option value="">Inherit</option>
                {SPEED_MULTIPLIER_PRESETS.map((m) => (
                  <option key={m} value={m}>
                    {m}x
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[10px] text-fog">Kick Flash</span>
              <select
                data-testid="autopilot-kick-flash-select"
                value={
                  currentRule.kick_flash_enabled == null
                    ? ""
                    : !currentRule.kick_flash_enabled
                      ? "off"
                      : (currentRule.kick_flash_divider ?? 4) >= 8
                        ? "on_8"
                        : (currentRule.kick_flash_divider ?? 4) >= 4
                          ? "on_4"
                          : "on_1"
                }
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === "") {
                    updateTierRule(editingTier, {
                      kick_flash_enabled: null,
                    });
                  } else if (val === "off") {
                    updateTierRule(editingTier, {
                      kick_flash_enabled: false,
                    });
                  } else if (val === "on_8") {
                    updateTierRule(editingTier, {
                      kick_flash_enabled: true,
                      kick_flash_divider: 8,
                    });
                  } else if (val === "on_4") {
                    updateTierRule(editingTier, {
                      kick_flash_enabled: true,
                      kick_flash_divider: 4,
                    });
                  } else {
                    updateTierRule(editingTier, {
                      kick_flash_enabled: true,
                      kick_flash_divider: 1,
                    });
                  }
                }}
                className="h-7 w-full min-w-0 bg-ink border border-steel rounded px-2 text-mist"
              >
                <option value="">Inherit</option>
                <option value="off">Off</option>
                <option value="on_8">1 / 8 kicks</option>
                <option value="on_4">1 / 4 kicks</option>
                <option value="on_1">Every kick</option>
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[10px] text-fog">Fade</span>
              <DraftNumberInput
                value={currentRule.transition_fade_sec}
                nullable
                min={0}
                max={10}
                step={0.1}
                unit="s"
                placeholder="Scene"
                resetKey={editingTier}
                ariaLabel="Fade Override (seconds)"
                testId="autopilot-fade-override-input"
                onCommit={(v) =>
                  updateTierRule(editingTier, {
                    transition_fade_sec: v,
                  })
                }
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[10px] text-fog">Dimmer Cap</span>
              <DraftNumberInput
                value={currentRule.dimmer_ceiling}
                nullable
                min={0}
                max={100}
                step={5}
                unit="%"
                displayScale={100}
                roundDisplay
                placeholder="100"
                resetKey={editingTier}
                ariaLabel="Dimmer Cap (%)"
                testId="autopilot-dimmer-ceiling-input"
                onCommit={(v) =>
                  updateTierRule(editingTier, {
                    dimmer_ceiling: v,
                  })
                }
              />
            </label>
          </div>
        </div>
      )}

      {/* Collapsible Detector & AGC Tuning */}
      {showTuning && (
        <div
          className="bg-pitch border border-steel/70 rounded p-3 flex flex-col gap-3 font-mono text-xs"
          data-testid="autopilot-tuning-panel"
        >
          {/* Live DSP Feature Telemetry (moved out of main bar) */}
          <div className="flex flex-wrap items-center gap-3 pb-2 border-b border-steel/50 text-[11px] text-fog">
            <span>
              Onset{" "}
              <strong className="text-mist">
                {Math.round(liveOnset * 100)}%
              </strong>
            </span>
            <span title="Rolling 16s kick-grid regularity (high = steady 4/4, low = syncopated/beatless)">
              Pulse{" "}
              <strong className="text-mist">
                {Math.round(livePulseReg * 100)}%
              </strong>
            </span>
            <span title="Rolling 16s high-to-total spectral balance">
              Bright{" "}
              <strong className="text-mist">
                {Math.round(liveBrightness * 100)}%
              </strong>
            </span>
            <span title="Rolling 16s sustained sub-bass body vs. transient kick peaks">
              Sub{" "}
              <strong className="text-mist">
                {Math.round(liveSubSustain * 100)}%
              </strong>
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="flex flex-col gap-2 min-w-0">
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <HelpTooltip text="Managed bank for Auto-Pilot scenes. Keeping the isolated '__autopilot__' bank lets manual overlay scenes and flash buttons stack freely; selecting an existing bank yields cleanly when you click a scene in that bank.">
                    <span className="text-fog w-28 shrink-0 inline-flex items-center gap-1 cursor-help">
                      <span>Managed Bank</span>
                      <HelpCircle className="w-3 h-3" />
                    </span>
                  </HelpTooltip>
                  <select
                    value={activeProfile.target_bank}
                    onChange={(e) =>
                      updateProfile({ target_bank: e.target.value })
                    }
                    className="h-7 flex-1 min-w-0 bg-ink border border-steel rounded px-2 text-mist truncate"
                  >
                    <option value={DEFAULT_AUTOPILOT_BANK}>
                      Isolated Auto-Pilot Bank
                    </option>
                    {activeProfile.target_bank !== DEFAULT_AUTOPILOT_BANK &&
                      !existingBanks.includes(activeProfile.target_bank) && (
                        <option value={activeProfile.target_bank}>
                          Bank: {activeProfile.target_bank} (empty)
                        </option>
                      )}
                    {existingBanks.map((b) => (
                      <option key={b} value={b}>
                        Bank: {b}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-fog w-32 shrink-0">Silence Gate</span>
                  <NumericSlider
                    ariaLabel="Silence Gate Threshold"
                    value={activeProfile.silence_threshold}
                    defaultValue={0.06}
                    min={0.01}
                    max={0.35}
                    step={0.01}
                    displayMultiplier={100}
                    unit="%"
                    precision={0}
                    onChange={(v) => updateProfile({ silence_threshold: v })}
                    className="flex-1 min-w-0"
                  />
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-fog w-32 shrink-0">Low to Med</span>
                  <NumericSlider
                    ariaLabel="Low to Medium Threshold"
                    value={activeProfile.low_to_med_threshold}
                    defaultValue={0.26}
                    min={0.1}
                    max={0.75}
                    step={0.01}
                    displayMultiplier={100}
                    unit="%"
                    precision={0}
                    onChange={(v) => {
                      const nextLow = Math.min(v, 0.75);
                      const nextHigh = Math.max(
                        activeProfile.med_to_high_threshold,
                        Math.min(0.95, Number((nextLow + 0.05).toFixed(2))),
                      );
                      updateProfile({
                        low_to_med_threshold: nextLow,
                        med_to_high_threshold: nextHigh,
                      });
                    }}
                    className="flex-1 min-w-0"
                  />
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-fog w-32 shrink-0">Med to High</span>
                  <NumericSlider
                    ariaLabel="Medium to High Threshold"
                    value={activeProfile.med_to_high_threshold}
                    defaultValue={0.7}
                    min={0.3}
                    max={0.95}
                    step={0.01}
                    displayMultiplier={100}
                    unit="%"
                    precision={0}
                    onChange={(v) => {
                      const nextHigh = Math.max(v, 0.3);
                      const nextLow = Math.min(
                        activeProfile.low_to_med_threshold,
                        Math.max(0.1, Number((nextHigh - 0.05).toFixed(2))),
                      );
                      updateProfile({
                        low_to_med_threshold: nextLow,
                        med_to_high_threshold: nextHigh,
                      });
                    }}
                    className="flex-1 min-w-0"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-fog w-32 shrink-0">Drop Attack</span>
                  <NumericSlider
                    ariaLabel="Drop Attack Hold Seconds"
                    value={activeProfile.attack_sec}
                    defaultValue={0.55}
                    min={0.1}
                    max={4.0}
                    step={0.05}
                    unit="s"
                    precision={2}
                    onChange={(v) => updateProfile({ attack_sec: v })}
                    className="flex-1 min-w-0"
                  />
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-fog w-32 shrink-0">
                    Breakdown Hold
                  </span>
                  <NumericSlider
                    ariaLabel="Breakdown Release Hold Seconds"
                    value={activeProfile.release_sec}
                    defaultValue={2.8}
                    min={0.5}
                    max={10.0}
                    step={0.1}
                    unit="s"
                    precision={1}
                    onChange={(v) => updateProfile({ release_sec: v })}
                    className="flex-1 min-w-0"
                  />
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-fog w-32 shrink-0">AGC Window</span>
                  <NumericSlider
                    ariaLabel="Auto-Leveling Window Seconds"
                    value={activeProfile.agc_window_sec}
                    defaultValue={18}
                    min={6}
                    max={60}
                    step={1}
                    unit="s"
                    precision={0}
                    onChange={(v) => updateProfile({ agc_window_sec: v })}
                    className="flex-1 min-w-0"
                  />
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-fog w-32 shrink-0">Palette Fade</span>
                  <NumericSlider
                    ariaLabel="Palette Crossfade Seconds"
                    value={activeProfile.palette_fade_sec}
                    defaultValue={0.8}
                    min={0}
                    max={5}
                    step={0.1}
                    unit="s"
                    precision={1}
                    onChange={(v) => updateProfile({ palette_fade_sec: v })}
                    className="flex-1 min-w-0"
                  />
                </div>

                <div className="flex items-center justify-between gap-2">
                  <HelpTooltip text="Continuously adapts energy weights, fade sharpness, rotation pacing, and kick vs. snare accent routing from the rolling 16s musical texture (Pulse Regularity, Brightness, Sub Sustain) without switching profiles. Set to 0% for pure fixed behavior.">
                    <span className="text-fog w-32 shrink-0 inline-flex items-center gap-1 cursor-help">
                      <span>Style Adapt</span>
                      <HelpCircle className="w-3 h-3" />
                    </span>
                  </HelpTooltip>
                  <NumericSlider
                    ariaLabel="Rolling Style Adaptation Depth"
                    value={activeProfile.style_adaptation ?? 0.45}
                    defaultValue={0.45}
                    min={0}
                    max={1}
                    step={0.05}
                    displayMultiplier={100}
                    unit="%"
                    precision={0}
                    onChange={(v) => updateProfile({ style_adaptation: v })}
                    className="flex-1 min-w-0"
                  />
                </div>
              </div>
          </div>
        </div>
      )}
    </div>
  );
}
