import { RefreshCw, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import {
  formatMidiBindingSummary,
  formatMidiTargetLabel,
  MAX_MIDI_BANKS,
  MIDI_CONTROLLER_PRESETS,
  type MidiControllerPresetId,
  type MidiTarget,
} from "../../lib/liveControlLogic";
import { useTaktStore } from "../../store/useTaktStore";
import { ConfirmModal } from "../ConfirmModal";
import { HelpLink } from "../HelpLink";
import { Switch } from "../Switch";
import { ScrollArea } from "../ui";

export function LiveMidiPanel({
  sceneNames,
  groupNames,
  hazerNames,
  faderNames,
}: {
  sceneNames: Record<string, string>;
  groupNames: Record<string, string>;
  hazerNames: Record<string, string>;
  faderNames?: Record<string, string>;
}) {
  const showState = useTaktStore((s) => s.showState);
  const midiStatus = useTaktStore((s) => s.midiStatus);
  const midiLearnTarget = useTaktStore((s) => s.midiLearnTarget);
  const refreshMidiPorts = useTaktStore((s) => s.refreshMidiPorts);
  const connectMidiInput = useTaktStore((s) => s.connectMidiInput);
  const connectMidiOutput = useTaktStore((s) => s.connectMidiOutput);
  const setMidiLearnTarget = useTaktStore((s) => s.setMidiLearnTarget);
  const upsertMidiBinding = useTaktStore((s) => s.upsertMidiBinding);
  const deleteMidiBinding = useTaktStore((s) => s.deleteMidiBinding);
  const applyMidiPreset = useTaktStore((s) => s.applyMidiPreset);
  const setMidiBank = useTaktStore((s) => s.setMidiBank);
  const setMidiSoftTakeover = useTaktStore((s) => s.setMidiSoftTakeover);

  const [selectedLearnType, setSelectedLearnType] =
    useState<MidiTarget["type"]>("grand_master");
  const [selectedLearnRef, setSelectedLearnRef] = useState<string>("");
  const [selectedPresetId, setSelectedPresetId] =
    useState<MidiControllerPresetId>("akai_apc_mini_mk2");
  const [pendingMidiPresetOverwrite, setPendingMidiPresetOverwrite] =
    useState<MidiControllerPresetId | null>(null);

  const midiMappings = showState.midi_mappings ?? [];
  const activeMidiBank = midiStatus.active_bank ?? 0;
  const softTakeoverEnabled = midiStatus.soft_takeover_enabled ?? true;
  const pendingPickups = midiStatus.pending_pickups ?? [];

  const visibleMidiMappings = useMemo(
    () =>
      midiMappings.filter(
        (b) =>
          b.bank === undefined || b.bank === null || b.bank === activeMidiBank,
      ),
    [midiMappings, activeMidiBank],
  );

  const buildSelectedLearnTarget = (): MidiTarget | null => {
    switch (selectedLearnType) {
      case "grand_master":
        return { type: "grand_master" };
      case "blackout":
        return { type: "blackout" };
      case "tap_tempo":
        return { type: "tap_tempo" };
      case "flash_strobe":
        return { type: "flash_strobe" };
      case "speed_freeze":
        return { type: "speed_freeze" };
      case "speed_multiplier":
        return { type: "speed_multiplier", multiplier: 2 };
      case "group_dimmer": {
        const gid = selectedLearnRef || showState.groups[0]?.id;
        return gid ? { type: "group_dimmer", group_id: gid } : null;
      }
      case "scene_trigger": {
        const sid = selectedLearnRef || showState.scenes[0]?.id;
        return sid ? { type: "scene_trigger", scene_id: sid } : null;
      }
      case "autopilot_toggle":
        return { type: "autopilot_toggle" };
      case "autopilot_lock_tier":
        return { type: "autopilot_lock_tier" };
      case "autopilot_next_scene":
        return { type: "autopilot_next_scene" };
      case "autopilot_next_color":
        return { type: "autopilot_next_color" };
      case "midi_bank_prev":
        return { type: "midi_bank_prev" };
      case "midi_bank_next":
        return { type: "midi_bank_next" };
      case "midi_bank_select":
        return { type: "midi_bank_select", bank: activeMidiBank };
      case "hazer_arm": {
        const hid = selectedLearnRef || (showState.hazer_lanes ?? [])[0]?.id;
        return hid ? { type: "hazer_arm", lane_id: hid } : null;
      }
      case "hazer_burst": {
        const hid = selectedLearnRef || (showState.hazer_lanes ?? [])[0]?.id;
        return hid ? { type: "hazer_burst", lane_id: hid } : null;
      }
      case "hazer_level": {
        const hid = selectedLearnRef || (showState.hazer_lanes ?? [])[0]?.id;
        return hid ? { type: "hazer_level", lane_id: hid } : null;
      }
      case "live_fader": {
        const fid = selectedLearnRef || (showState.live_faders ?? [])[0]?.id;
        return fid ? { type: "live_fader", fader_id: fid } : null;
      }
      case "cue_go":
        return { type: "cue_go" };
      case "cue_back":
        return { type: "cue_back" };
    }
  };

  return (
    <>
      <div className="p-3 flex flex-col gap-2.5" data-testid="live-midi-panel">
        {midiStatus.last_error && (
          <div
            data-testid="live-midi-error"
            className="rounded border border-signal/70 bg-signal/15 px-2.5 py-1.5 font-mono text-[11px] text-frost"
          >
            MIDI Error: {midiStatus.last_error}
          </div>
        )}
        {/* Hardware Controller Preset + Bank Switcher + Soft-Takeover Strip */}
        <div className="bg-pitch border border-steel/70 rounded p-2 flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <select
                aria-label="MIDI Controller Preset"
                data-testid="midi-preset-select"
                value={selectedPresetId}
                onChange={(e) =>
                  setSelectedPresetId(e.target.value as MidiControllerPresetId)
                }
                className="h-7 flex-1 min-w-[140px] bg-ink border border-steel rounded px-2 font-mono text-[11px] text-frost"
              >
                {MIDI_CONTROLLER_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              {selectedLearnType === "live_fader" &&
                (showState.live_faders ?? []).length > 0 && (
                  <select
                    aria-label="MIDI Learn Live Fader"
                    data-testid="midi-learn-fader-select"
                    value={
                      selectedLearnRef || (showState.live_faders ?? [])[0].id
                    }
                    onChange={(e) => setSelectedLearnRef(e.target.value)}
                    className="h-8 bg-pitch border border-steel rounded px-2 font-mono text-xs text-mist"
                  >
                    {(showState.live_faders ?? []).map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                )}

              <button
                type="button"
                data-testid="midi-preset-apply-btn"
                onClick={() => {
                  if (midiMappings.length > 0) {
                    setPendingMidiPresetOverwrite(selectedPresetId);
                  } else {
                    void applyMidiPreset(selectedPresetId, true);
                  }
                }}
                className="h-7 inline-flex items-center justify-center px-2.5 rounded border border-steel bg-ink hover:border-ember font-mono text-[11px] font-semibold text-frost whitespace-nowrap transition-colors"
              >
                Apply Preset
              </button>
              <HelpLink topic="midiPresets" />
            </div>

            <div
              title="Fader Pickup / Soft-Takeover prevents DMX level jumps after switching MIDI banks"
              className="inline-flex items-center gap-1.5 font-mono text-[10px] text-mist"
            >
              <span>Pickup</span>
              <Switch
                testId="midi-soft-takeover-toggle"
                ariaLabel="MIDI Fader Pickup"
                checked={softTakeoverEnabled}
                onChange={(checked) => void setMidiSoftTakeover(checked)}
                accent="ember"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex items-center gap-1">
              <span className="font-mono text-[10px] uppercase text-fog mr-0.5">
                Bank
              </span>
              {Array.from({ length: MAX_MIDI_BANKS }, (_, idx) => {
                const active = activeMidiBank === idx;
                return (
                  <button
                    key={idx}
                    type="button"
                    data-testid={`midi-bank-btn-${idx + 1}`}
                    aria-pressed={active}
                    onClick={() => void setMidiBank(idx)}
                    className={`w-6 h-6 inline-flex items-center justify-center rounded border font-mono text-[10px] font-semibold transition-colors ${
                      active
                        ? "bg-ember/20 border-ember text-frost"
                        : "bg-ink border-steel text-fog hover:text-mist hover:border-ember/70"
                    }`}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>

            {pendingPickups.length > 0 && (
              <span
                data-testid="midi-pickup-hint-badge"
                className="px-2 py-0.5 rounded border border-ember/70 bg-ember/15 font-mono text-[10px] text-frost"
              >
                Pickup {pendingPickups[0].direction > 0 ? "↑" : "↓"}{" "}
                {Math.round(pendingPickups[0].target_value * 100)}%
              </span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="flex flex-col gap-1 min-w-0">
            <label className="font-mono text-[10px] uppercase text-fog">
              MIDI Input Port
            </label>
            <div className="flex items-center gap-1.5 min-w-0">
              <select
                aria-label="MIDI Input Port"
                data-testid="midi-input-select"
                value={midiStatus.connected_input ?? ""}
                onChange={(e) => void connectMidiInput(e.target.value || null)}
                className="h-8 flex-1 min-w-0 bg-pitch border border-steel rounded px-2 font-mono text-xs text-mist"
              >
                <option value="">Disconnected</option>
                {midiStatus.input_ports.map((p) => (
                  <option key={`${p.index}-${p.name}`} value={p.name}>
                    {p.name}
                  </option>
                ))}
              </select>
              {selectedLearnType === "live_fader" &&
                (showState.live_faders ?? []).length > 0 && (
                  <select
                    aria-label="MIDI Learn Live Fader"
                    data-testid="midi-learn-fader-select"
                    value={
                      selectedLearnRef || (showState.live_faders ?? [])[0].id
                    }
                    onChange={(e) => setSelectedLearnRef(e.target.value)}
                    className="h-8 bg-pitch border border-steel rounded px-2 font-mono text-xs text-mist"
                  >
                    {(showState.live_faders ?? []).map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                )}

              <button
                type="button"
                aria-label="Refresh MIDI Ports"
                onClick={() => void refreshMidiPorts()}
                className="h-8 w-8 inline-flex items-center justify-center shrink-0 rounded border border-steel bg-ink text-mist hover:border-ember"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-1 min-w-0">
            <label className="font-mono text-[10px] uppercase text-fog">
              MIDI Output Port (LED Feedback)
            </label>
            <select
              aria-label="MIDI Output Port"
              data-testid="midi-output-select"
              value={midiStatus.connected_output ?? ""}
              onChange={(e) => void connectMidiOutput(e.target.value || null)}
              className="h-8 w-full min-w-0 bg-pitch border border-steel rounded px-2 font-mono text-xs text-mist"
            >
              <option value="">Disconnected</option>
              {midiStatus.output_ports.map((p) => (
                <option key={`${p.index}-${p.name}`} value={p.name}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          {/* MIDI Learn Quick Bar */}
          <div className="flex flex-col gap-1 sm:col-span-2 min-w-0">
            <label className="font-mono text-[10px] uppercase text-fog">
              MIDI Learn Target
            </label>
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <select
                aria-label="MIDI Learn Target"
                data-testid="midi-learn-target-select"
                value={selectedLearnType}
                onChange={(e) => {
                  setSelectedLearnType(e.target.value as MidiTarget["type"]);
                  setSelectedLearnRef("");
                }}
                className="h-8 flex-1 bg-pitch border border-steel rounded px-2 font-mono text-xs text-mist"
              >
                <option value="grand_master">Grand Master</option>
                <option value="blackout">Blackout</option>
                <option value="tap_tempo">Tap / Sync</option>
                <option value="flash_strobe">Flash / Strobe</option>
                <option value="speed_multiplier">Speed 2x</option>
                <option value="speed_freeze">Speed Freeze</option>
                <option value="group_dimmer">Group Dimmer</option>
                <option value="scene_trigger">Scene Trigger</option>
                <option value="live_fader">Live Fader</option>
                <option value="cue_go">Cue List GO</option>
                <option value="cue_back">Cue List BACK</option>
                <option value="autopilot_toggle">Auto-Pilot Toggle</option>
                <option value="autopilot_lock_tier">Auto-Pilot Lock Tier</option>
                <option value="autopilot_next_scene">Auto-Pilot Next Scene</option>
                <option value="autopilot_next_color">Auto-Pilot Next Color</option>
                <option value="midi_bank_prev">MIDI Bank Prev</option>
                <option value="midi_bank_next">MIDI Bank Next</option>
                <option value="hazer_arm">Hazer Arm</option>
                <option value="hazer_burst">Hazer Burst</option>
                <option value="hazer_level">Hazer Level</option>
              </select>

              {selectedLearnType === "group_dimmer" &&
                showState.groups.length > 0 && (
                  <select
                    aria-label="MIDI Learn Group"
                    value={selectedLearnRef || showState.groups[0].id}
                    onChange={(e) => setSelectedLearnRef(e.target.value)}
                    className="h-8 bg-pitch border border-steel rounded px-2 font-mono text-xs text-mist"
                  >
                    {showState.groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                )}

              {selectedLearnType === "scene_trigger" &&
                showState.scenes.length > 0 && (
                  <select
                    aria-label="MIDI Learn Scene"
                    value={selectedLearnRef || showState.scenes[0].id}
                    onChange={(e) => setSelectedLearnRef(e.target.value)}
                    className="h-8 bg-pitch border border-steel rounded px-2 font-mono text-xs text-mist"
                  >
                    {showState.scenes.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                )}

              {(selectedLearnType === "hazer_arm" ||
                selectedLearnType === "hazer_burst" ||
                selectedLearnType === "hazer_level") &&
                (showState.hazer_lanes ?? []).length > 0 && (
                  <select
                    aria-label="MIDI Learn Hazer Lane"
                    data-testid="midi-learn-hazer-select"
                    value={
                      selectedLearnRef || (showState.hazer_lanes ?? [])[0].id
                    }
                    onChange={(e) => setSelectedLearnRef(e.target.value)}
                    className="h-8 bg-pitch border border-steel rounded px-2 font-mono text-xs text-mist"
                  >
                    {(showState.hazer_lanes ?? []).map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.name}
                      </option>
                    ))}
                  </select>
                )}

              {selectedLearnType === "live_fader" &&
                (showState.live_faders ?? []).length > 0 && (
                  <select
                    aria-label="MIDI Learn Live Fader"
                    data-testid="midi-learn-fader-select"
                    value={
                      selectedLearnRef || (showState.live_faders ?? [])[0].id
                    }
                    onChange={(e) => setSelectedLearnRef(e.target.value)}
                    className="h-8 bg-pitch border border-steel rounded px-2 font-mono text-xs text-mist"
                  >
                    {(showState.live_faders ?? []).map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                )}

              <button
                type="button"
                data-testid="midi-learn-toggle-btn"
                aria-pressed={midiLearnTarget !== null}
                onClick={() => {
                  if (midiLearnTarget !== null) {
                    void setMidiLearnTarget(null);
                  } else {
                    const target = buildSelectedLearnTarget();
                    if (target) void setMidiLearnTarget(target);
                  }
                }}
                className={`h-8 inline-flex items-center justify-center px-3 rounded border font-mono text-xs font-semibold transition-colors ${
                  midiLearnTarget !== null
                    ? "bg-ember/25 border-ember text-frost animate-pulse"
                    : "bg-ink border-steel text-frost hover:border-ember"
                }`}
              >
                {midiLearnTarget !== null ? "Listening..." : "MIDI Learn"}
              </button>
            </div>
          </div>
        </div>

        {midiLearnTarget !== null && (
          <div
            data-testid="midi-learn-banner"
            className="flex items-center justify-between gap-2 bg-ember/15 border border-ember rounded px-3 py-2 font-mono text-xs text-frost"
          >
            <span>
              Listening for{" "}
              <strong>
                {formatMidiTargetLabel(
                  midiLearnTarget,
                  sceneNames,
                  groupNames,
                  hazerNames,
                  faderNames,
                )}
              </strong>
            </span>
            <button
              type="button"
              onClick={() => void setMidiLearnTarget(null)}
              className="h-7 inline-flex items-center justify-center px-2 rounded border border-frost/40 bg-pitch text-[11px] hover:border-frost shrink-0"
            >
              Cancel
            </button>
          </div>
        )}

        {/* Bindings Table */}
        <ScrollArea className="border border-steel rounded max-h-40 overflow-x-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead className="bg-ink text-fog text-[10px] uppercase border-b border-steel">
              <tr>
                <th className="px-3 py-1.5">Message</th>
                <th className="px-3 py-1.5">Target</th>
                <th className="px-3 py-1.5">LED Feedback</th>
                <th className="px-3 py-1.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-steel/50">
              {visibleMidiMappings.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-3 py-3 text-center text-fog">
                    No MIDI bindings in Bank {activeMidiBank + 1}.
                  </td>
                </tr>
              ) : (
                visibleMidiMappings.map((b) => (
                  <tr key={b.id} className="hover:bg-ink/60">
                    <td className="px-3 py-1.5 text-frost">
                      {formatMidiBindingSummary(b)}
                    </td>
                    <td className="px-3 py-1.5 text-mist">
                      {formatMidiTargetLabel(
                        b.target,
                        sceneNames,
                        groupNames,
                        hazerNames,
                        faderNames,
                      )}
                    </td>
                    <td className="px-3 py-1.5">
                      <Switch
                        ariaLabel={`Toggle LED feedback for ${formatMidiBindingSummary(b)}`}
                        checked={b.feedback_enabled}
                        onChange={(checked) =>
                          void upsertMidiBinding({
                            ...b,
                            feedback_enabled: checked,
                          })
                        }
                        accent="ember"
                      />
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      <button
                        type="button"
                        aria-label={`Delete MIDI binding ${b.id}`}
                        onClick={() => void deleteMidiBinding(b.id)}
                        className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel text-fog hover:border-signal hover:text-signal"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </ScrollArea>
      </div>

      <ConfirmModal
        open={pendingMidiPresetOverwrite !== null}
        title="Overwrite Existing MIDI Mappings?"
        message={`Applying this MIDI controller preset will replace ${midiMappings.length} existing MIDI binding(s). You can undo afterward with Ctrl+Z.`}
        confirmLabel="Replace Mappings"
        onCancel={() => setPendingMidiPresetOverwrite(null)}
        onConfirm={() => {
          const preset = pendingMidiPresetOverwrite;
          setPendingMidiPresetOverwrite(null);
          if (preset) void applyMidiPreset(preset, true);
        }}
      />
    </>
  );
}
