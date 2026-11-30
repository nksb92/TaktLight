import { describe, expect, it } from "vitest";
import {
  computeSimBeatAt,
  computeSimBeatPhase,
  formatExternalSyncLabel,
  formatMidiBindingSummary,
  formatMidiTargetLabel,
  formatSpeedMultiplierLabel,
  type MidiBindingDef,
  syncSimBeatPhase,
} from "../liveControlLogic";

describe("liveControlLogic", () => {
  it("computes beat phase and syncs phase without altering BPM", () => {
    const clock = {
      bpm: 128,
      t_anchor_sec: 0,
      beat_anchor: 0,
      speed_multiplier: 1,
      frozen: false,
    };
    const before = computeSimBeatPhase(clock, 0.6);
    expect(before.beatPhase).toBeCloseTo(0.28, 2);

    const synced = syncSimBeatPhase(clock, 0.6);
    expect(synced.bpm).toBe(128);
    const after = computeSimBeatPhase(synced, 0.6);
    expect(after.beatPhase).toBeCloseTo(0, 5);
    expect(((after.beatIndex % 4) + 4) % 4).toBe(0); // Beat 1 downbeat
  });

  it("applies speed multipliers and freeze cleanly", () => {
    const base = {
      bpm: 120,
      t_anchor_sec: 0,
      beat_anchor: 0,
      speed_multiplier: 2,
      frozen: false,
    };
    expect(computeSimBeatAt(base, 1.0)).toBeCloseTo(4.0, 5);

    const frozen = { ...base, frozen: true, beat_anchor: 4.0, t_anchor_sec: 1.0 };
    expect(computeSimBeatAt(frozen, 10.0)).toBeCloseTo(4.0, 5);
  });

  it("formats MIDI targets, bindings, speed labels, and sync labels", () => {
    const binding: MidiBindingDef = {
      id: "b1",
      channel: 0,
      kind: "control_change",
      number: 7,
      target: { type: "group_dimmer", group_id: "g1" },
      feedback_enabled: true,
      feedback_on_value: 127,
      feedback_off_value: 0,
    };
    expect(formatMidiBindingSummary(binding)).toBe("Ch 1 CC 7");
    expect(
      formatMidiTargetLabel(binding.target, undefined, { g1: "Front Wash" }),
    ).toBe("Group Dimmer: Front Wash");
    expect(formatSpeedMultiplierLabel(2, false)).toBe("2x");
    expect(formatSpeedMultiplierLabel(2, true)).toBe("FREEZE");
    expect(formatExternalSyncLabel("ableton_link")).toBe("Ableton Link");
    expect(formatExternalSyncLabel("art_time_code")).toBe("Art-Net TC");
  });
});
