import type { FixtureRole } from "./patchLogic";

export type TapSyncMode = "tempo_tap" | "sync_tap";

export const SPEED_MULTIPLIER_PRESETS = [0.25, 0.5, 1, 2, 4] as const;

export type MidiMessageKind = "note" | "control_change";

export type MidiTarget =
  | { type: "grand_master" }
  | { type: "blackout" }
  | { type: "tap_tempo" }
  | { type: "flash_strobe" }
  | { type: "speed_multiplier"; multiplier: number }
  | { type: "speed_freeze" }
  | { type: "group_dimmer"; group_id: string }
  | { type: "scene_trigger"; scene_id: string }
  | { type: "autopilot_toggle" }
  | { type: "autopilot_lock_tier" }
  | { type: "autopilot_next_scene" }
  | { type: "autopilot_next_color" };

export type EnergyTier = "silence" | "low" | "medium" | "high";
export type BankAutoPilotRole = EnergyTier | "color";

export const ENERGY_TIERS: readonly EnergyTier[] = [
  "silence",
  "low",
  "medium",
  "high",
] as const;

export const DEFAULT_AUTOPILOT_BANK = "__autopilot__";
export const DEFAULT_AUTOPILOT_COLOR_BANK = "__autopilot_color__";

export interface EnergyTierRuleDef {
  scene_ids: string[];
  palette_ids: string[];
  keep_baked_scene_colors: boolean;
  effect_rotate_beats: number;
  color_rotate_beats: number;
  speed_multiplier: number | null;
  transition_fade_sec: number | null;
  kick_flash_enabled: boolean | null;
  kick_flash_divider?: number;
  dimmer_ceiling: number | null;
}

export interface EnergyProfileDef {
  id: string;
  name: string;
  target_bank: string;
  silence_threshold: number;
  low_to_med_threshold: number;
  med_to_high_threshold: number;
  hysteresis: number;
  attack_sec: number;
  release_sec: number;
  agc_window_sec: number;
  palette_fade_sec: number;
  fallback_bpm: number;
  style_adaptation?: number;
  preserve_color_scene_ids: string[];
  silence: EnergyTierRuleDef;
  low: EnergyTierRuleDef;
  medium: EnergyTierRuleDef;
  high: EnergyTierRuleDef;
}

export type AutoPilotNextKind = "scene" | "color" | "both";

export interface EnergyAutoPilotConfig {
  enabled: boolean;
  profile_id: string | null;
  tier_locked: boolean;
  forced_tier: EnergyTier | null;
  resume_if_paused: boolean;
}

export interface EnergyAutoPilotStatus {
  enabled: boolean;
  paused_by_manual: boolean;
  active_profile_id: string | null;
  detected_tier: EnergyTier;
  effective_tier: EnergyTier;
  tier_locked: boolean;
  forced_tier: EnergyTier | null;
  current_scene_id: string | null;
  current_color_scene_id?: string | null;
  current_palette_id: string | null;
  color_paused_by_manual?: boolean;
  raw_energy: number;
  normalized_energy: number;
  onset_density: number;
  agc_floor: number;
  agc_ceiling: number;
  pulse_regularity?: number;
  spectral_brightness?: number;
  sub_sustain?: number;
  beats_until_next_effect: number | null;
  beats_until_next_color: number | null;
  active_role_scenes?: Partial<Record<FixtureRole, string>>;
  active_role_color_scenes?: Partial<Record<FixtureRole, string>>;
}

export const PROCEDURAL_AUTOPILOT_SCENE_NAMES: Record<string, string> = {
  __auto_idle_warm: "Auto Idle Glow",
  __auto_low_drift: "Auto Low Drift",
  __auto_low_breathe: "Auto Low Breathe",
  __auto_med_wave: "Auto Medium Wave",
  __auto_med_chase: "Auto Medium Chase",
  __auto_med_sweep: "Auto Medium Sweep",
  __auto_high_chase: "Auto High Chase",
  __auto_high_radial: "Auto High Radial",
  __auto_high_pulse: "Auto High Pulse",
  __auto_wash_idle_glow: "Wash Idle Glow",
  __auto_wash_low_breathe: "Wash Smooth Breathe",
  __auto_wash_low_drift: "Wash Slow Drift",
  __auto_wash_med_swell: "Wash Warm Swell",
  __auto_wash_med_glide: "Wash Color Glide",
  __auto_wash_high_pulse: "Wash Beat Swell",
  __auto_wash_high_drive: "Wash High Drive",
  __auto_pixel_idle_drift: "Pixel Idle Drift",
  __auto_pixel_low_drift: "Pixel Low Drift",
  __auto_pixel_low_wave: "Pixel Low Wave",
  __auto_pixel_med_chase: "Pixel Step Chase",
  __auto_pixel_med_sweep: "Pixel Pinwheel Sweep",
  __auto_pixel_med_wave: "Pixel Medium Wave",
  __auto_pixel_high_chase: "Pixel Fast Bounce",
  __auto_pixel_high_radial: "Pixel Radial Burst",
  __auto_pixel_high_pulse: "Pixel High Pulse",
  __auto_blinder_high_hit: "Blinder Bar Punch",
  __auto_blinder_high_swell: "Blinder Drop Swell",
  __auto_strobe_high_burst: "Strobe Beat Burst",
  __auto_strobe_high_shutter: "Strobe Shutter Hit",
};

export function createDefaultEnergyTierRule(
  tier: EnergyTier,
): EnergyTierRuleDef {
  switch (tier) {
    case "silence":
      return {
        scene_ids: [],
        palette_ids: [],
        keep_baked_scene_colors: false,
        effect_rotate_beats: 0,
        color_rotate_beats: 0,
        speed_multiplier: null,
        transition_fade_sec: 2.0,
        kick_flash_enabled: false,
        kick_flash_divider: 4,
        dimmer_ceiling: 0.35,
      };
    case "low":
      return {
        scene_ids: [],
        palette_ids: [],
        keep_baked_scene_colors: false,
        effect_rotate_beats: 32,
        color_rotate_beats: 64,
        speed_multiplier: null,
        transition_fade_sec: 1.6,
        kick_flash_enabled: false,
        kick_flash_divider: 4,
        dimmer_ceiling: null,
      };
    case "medium":
      return {
        scene_ids: [],
        palette_ids: [],
        keep_baked_scene_colors: false,
        effect_rotate_beats: 16,
        color_rotate_beats: 32,
        speed_multiplier: null,
        transition_fade_sec: 0.8,
        kick_flash_enabled: null,
        kick_flash_divider: 4,
        dimmer_ceiling: null,
      };
    case "high":
      return {
        scene_ids: [],
        palette_ids: [],
        keep_baked_scene_colors: false,
        effect_rotate_beats: 16,
        color_rotate_beats: 32,
        speed_multiplier: null,
        transition_fade_sec: 0.25,
        kick_flash_enabled: null,
        kick_flash_divider: 8,
        dimmer_ceiling: null,
      };
  }
}

export function createDefaultEnergyProfile(
  id: string,
  name: string,
): EnergyProfileDef {
  return {
    id,
    name,
    target_bank: DEFAULT_AUTOPILOT_BANK,
    silence_threshold: 0.06,
    low_to_med_threshold: 0.26,
    med_to_high_threshold: 0.7,
    hysteresis: 0.05,
    attack_sec: 0.55,
    release_sec: 2.8,
    agc_window_sec: 18.0,
    palette_fade_sec: 0.8,
    fallback_bpm: 120.0,
    style_adaptation: 0.45,
    preserve_color_scene_ids: [],
    silence: createDefaultEnergyTierRule("silence"),
    low: createDefaultEnergyTierRule("low"),
    medium: createDefaultEnergyTierRule("medium"),
    high: createDefaultEnergyTierRule("high"),
  };
}

export function formatEnergyTierLabel(tier: EnergyTier): string {
  switch (tier) {
    case "silence":
      return "Silence / Idle";
    case "low":
      return "Low";
    case "medium":
      return "Medium";
    case "high":
      return "High";
  }
}

export function formatEnergyTierShortLabel(tier: EnergyTier): string {
  switch (tier) {
    case "silence":
      return "Idle";
    case "low":
      return "Low";
    case "medium":
      return "Med";
    case "high":
      return "High";
  }
}

/**
 * Resolves the effective scene IDs for an energy tier from Studio bank tags
 * (`bank_energy_tiers`), falling back to legacy per-tier `scene_ids` only when
 * no Studio banks are tagged yet.
 */
export function resolveTierSceneIds(
  scenes: ReadonlyArray<{ id: string; bank?: string | null }>,
  bankEnergyTiers: Record<string, EnergyTier> | undefined,
  profile: EnergyProfileDef | null,
  tier: EnergyTier,
): string[] {
  const entries = Object.entries(bankEnergyTiers ?? {});
  if (entries.length > 0) {
    return scenes
      .filter((sc) => {
        const b = sc.bank?.trim();
        return Boolean(b && bankEnergyTiers?.[b] === tier);
      })
      .map((sc) => sc.id);
  }
  return profile ? profile[tier].scene_ids : [];
}

export function resolveColorSceneIds(
  scenes: ReadonlyArray<{ id: string; bank?: string | null }>,
  autopilotColorBanks: ReadonlyArray<string> | undefined,
): string[] {
  const banks = (autopilotColorBanks ?? [])
    .map((b) => b.trim())
    .filter((b) => b.length > 0);
  if (banks.length === 0) return [];
  const bankSet = new Set(banks);
  return scenes
    .filter((sc) => {
      const b = sc.bank?.trim();
      return Boolean(b && bankSet.has(b));
    })
    .map((sc) => sc.id);
}

export const DEFAULT_AUTOPILOT_STATUS: EnergyAutoPilotStatus = {
  enabled: false,
  paused_by_manual: false,
  active_profile_id: null,
  detected_tier: "silence",
  effective_tier: "silence",
  tier_locked: false,
  forced_tier: null,
  current_scene_id: null,
  current_color_scene_id: null,
  current_palette_id: null,
  color_paused_by_manual: false,
  raw_energy: 0,
  normalized_energy: 0,
  onset_density: 0,
  agc_floor: 0.04,
  agc_ceiling: 0.45,
  pulse_regularity: 0,
  spectral_brightness: 0.5,
  sub_sustain: 0,
  beats_until_next_effect: null,
  beats_until_next_color: null,
};

export interface MidiBindingDef {
  id: string;
  channel: number; // 0..15 or 255 = Omni
  kind: MidiMessageKind;
  number: number; // 0..127
  target: MidiTarget;
  feedback_enabled: boolean;
  feedback_on_value: number;
  feedback_off_value: number;
}

export type MidiEvent =
  | { kind: "note_on"; channel: number; note: number; velocity: number }
  | { kind: "note_off"; channel: number; note: number; velocity: number }
  | { kind: "control_change"; channel: number; controller: number; value: number }
  | { kind: "clock_tick" }
  | { kind: "clock_start" }
  | { kind: "clock_continue" }
  | { kind: "clock_stop" };

export interface MidiPortInfo {
  index: number;
  name: string;
}

export interface MidiDeviceStatus {
  input_ports: MidiPortInfo[];
  output_ports: MidiPortInfo[];
  connected_input: string | null;
  connected_output: string | null;
  learn_active: boolean;
  learn_target: string | null;
  last_message: string | null;
  last_error: string | null;
}

export interface AudioInputDeviceInfo {
  name: string;
  is_loopback: boolean;
  is_default: boolean;
}

export interface LiveAudioConfig {
  enabled: boolean;
  device_name: string | null;
  loopback: boolean;
  gain: number;
  auto_gain?: boolean;
  sensitivity: number;
  reaction_speed: number;
  beat_sync_enabled: boolean;
  kick_flash_enabled: boolean;
  dimmer_mod_depth: number;
  fx_speed_mod_depth: number;
  phase_offset_ms?: number;
}

export const TEMPO_LOCK_CONFIDENCE = 0.3;

export interface LiveAudioMetrics {
  rms_level: number;
  peak_level: number;
  bass_energy: number;
  mid_energy?: number;
  high_energy: number;
  kick_triggered: boolean;
  snare_triggered: boolean;
  kick_pulse: number;
  snare_pulse: number;
  estimated_bpm: number | null;
  tempo_confidence?: number;
  beat_phase?: number;
  bar_beat_index?: number;
  downbeat_confidence?: number;
  raw_energy?: number;
  normalized_energy?: number;
  onset_density?: number;
  energy_tier?: EnergyTier;
  pulse_regularity?: number;
  spectral_brightness?: number;
  sub_sustain?: number;
}

export type ExternalSyncSource =
  | "internal"
  | "midi_clock"
  | "art_time_code"
  | "ableton_link";

export interface ExternalSyncStatus {
  source: ExternalSyncSource;
  locked: boolean;
  external_bpm: number | null;
  link_peers: number;
  link_quantum: number;
  midi_clock_running: boolean;
  timecode_smpte: string | null;
  timecode_sec: number | null;
  last_error: string | null;
}

export const DEFAULT_MIDI_STATUS: MidiDeviceStatus = {
  input_ports: [],
  output_ports: [],
  connected_input: null,
  connected_output: null,
  learn_active: false,
  learn_target: null,
  last_message: null,
  last_error: null,
};

export const DEFAULT_LIVE_AUDIO_CONFIG: LiveAudioConfig = {
  enabled: false,
  device_name: null,
  loopback: false,
  gain: 1.0,
  auto_gain: true,
  sensitivity: 0.55,
  reaction_speed: 0.35,
  beat_sync_enabled: false,
  kick_flash_enabled: false,
  dimmer_mod_depth: 0,
  fx_speed_mod_depth: 0,
  phase_offset_ms: 0,
};

export const DEFAULT_LIVE_AUDIO_METRICS: LiveAudioMetrics = {
  rms_level: 0,
  peak_level: 0,
  bass_energy: 0,
  mid_energy: 0,
  high_energy: 0,
  kick_triggered: false,
  snare_triggered: false,
  kick_pulse: 0,
  snare_pulse: 0,
  estimated_bpm: null,
  tempo_confidence: 0,
  beat_phase: 0,
  bar_beat_index: 0,
  downbeat_confidence: 0,
  raw_energy: 0,
  normalized_energy: 0,
  onset_density: 0,
  energy_tier: "silence",
  pulse_regularity: 0,
  spectral_brightness: 0.5,
  sub_sustain: 0,
};

export const DEFAULT_EXTERNAL_SYNC_STATUS: ExternalSyncStatus = {
  source: "internal",
  locked: false,
  external_bpm: null,
  link_peers: 0,
  link_quantum: 4,
  midi_clock_running: false,
  timecode_smpte: null,
  timecode_sec: null,
  last_error: null,
};

export function formatMidiTargetLabel(
  target: MidiTarget,
  sceneNames?: Record<string, string>,
  groupNames?: Record<string, string>,
): string {
  switch (target.type) {
    case "grand_master":
      return "Grand Master";
    case "blackout":
      return "Blackout";
    case "tap_tempo":
      return "Tap / Sync";
    case "flash_strobe":
      return "Flash / Strobe";
    case "speed_multiplier":
      return `Speed ${target.multiplier}x`;
    case "speed_freeze":
      return "Speed Freeze";
    case "group_dimmer":
      return `Group Dimmer: ${groupNames?.[target.group_id] ?? target.group_id}`;
    case "scene_trigger":
      return `Scene: ${sceneNames?.[target.scene_id] ?? target.scene_id}`;
    case "autopilot_toggle":
      return "Auto-Pilot Toggle";
    case "autopilot_lock_tier":
      return "Auto-Pilot Lock Tier";
    case "autopilot_next_scene":
      return "Auto-Pilot Next Scene";
    case "autopilot_next_color":
      return "Auto-Pilot Next Color";
  }
}

export function formatMidiBindingChannel(channel: number): string {
  return channel === 255 ? "Omni" : `Ch ${channel + 1}`;
}

export function formatMidiBindingSummary(binding: MidiBindingDef): string {
  const ch = formatMidiBindingChannel(binding.channel);
  const kind = binding.kind === "control_change" ? "CC" : "Note";
  return `${ch} ${kind} ${binding.number}`;
}

export function formatSpeedMultiplierLabel(mult: number, frozen: boolean): string {
  if (frozen) return "FREEZE";
  return `${mult}x`;
}

export function formatExternalSyncLabel(source: ExternalSyncSource): string {
  switch (source) {
    case "internal":
      return "Internal";
    case "midi_clock":
      return "MIDI Clock";
    case "art_time_code":
      return "Art-Net TC";
    case "ableton_link":
      return "Ableton Link";
  }
}

export interface SimBeatClock {
  bpm: number;
  t_anchor_sec: number;
  beat_anchor: number;
  speed_multiplier?: number;
  frozen?: boolean;
}

export function computeSimBeatAt(clock: SimBeatClock, tSec: number): number {
  const effBpm = clock.frozen
    ? 0
    : clock.bpm * Math.max(0, Math.min(8, clock.speed_multiplier ?? 1));
  return clock.beat_anchor + (tSec - clock.t_anchor_sec) * (effBpm / 60);
}

export function computeSimBeatPhase(clock: SimBeatClock, tSec: number): {
  beatPhase: number;
  beatIndex: number;
} {
  const beat = computeSimBeatAt(clock, tSec);
  const beatIndex = Math.floor(beat);
  const beatPhase = ((beat % 1) + 1) % 1;
  return { beatPhase, beatIndex };
}

export function syncSimBeatPhase(clock: SimBeatClock, tNow: number): SimBeatClock {
  const cur = computeSimBeatAt(clock, tNow);
  const nextDownbeat = (Math.floor(cur / 4) + 1) * 4;
  return {
    ...clock,
    beat_anchor: Math.max(0, nextDownbeat),
    t_anchor_sec: tNow,
  };
}
