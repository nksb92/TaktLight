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
  | { type: "scene_trigger"; scene_id: string };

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
  sensitivity: number;
  reaction_speed: number;
  beat_sync_enabled: boolean;
  kick_flash_enabled: boolean;
  dimmer_mod_depth: number;
  fx_speed_mod_depth: number;
}

export interface LiveAudioMetrics {
  rms_level: number;
  peak_level: number;
  bass_energy: number;
  high_energy: number;
  kick_triggered: boolean;
  snare_triggered: boolean;
  kick_pulse: number;
  snare_pulse: number;
  estimated_bpm: number | null;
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
  sensitivity: 0.55,
  reaction_speed: 0.35,
  beat_sync_enabled: false,
  kick_flash_enabled: false,
  dimmer_mod_depth: 0,
  fx_speed_mod_depth: 0,
};

export const DEFAULT_LIVE_AUDIO_METRICS: LiveAudioMetrics = {
  rms_level: 0,
  peak_level: 0,
  bass_energy: 0,
  high_energy: 0,
  kick_triggered: false,
  snare_triggered: false,
  kick_pulse: 0,
  snare_pulse: 0,
  estimated_bpm: null,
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
