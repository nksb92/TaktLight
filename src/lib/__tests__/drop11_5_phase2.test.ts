import { describe, expect, it } from "vitest";
import {
  evaluateSimulationLayersToDmx,
  evaluateStepPhaserPosition,
  sampleSpectrumBandMaxPool,
  synthesize24BandsFrom3Band,
} from "../mixerLogic";
import { useTaktStore } from "../../store/useTaktStore";

describe("Drop 11.5 Phase 2 — AudioMeter & Step Phaser (TS parity)", () => {
  it("synthesizes 24 bands smoothly from 3-band peaks and Max-Pools narrow spikes", () => {
    const bands = synthesize24BandsFrom3Band(1, 0.2, 0);
    expect(bands).toHaveLength(24);
    expect(bands[3]).toBeGreaterThan(0.85);
    expect(bands[20]).toBeLessThan(0.25);

    const spike = new Array<number>(24).fill(0);
    spike[2] = 0.95;
    expect(sampleSpectrumBandMaxPool(spike, 0, 4)).toBeCloseTo(0.95, 5);
    expect(sampleSpectrumBandMaxPool(spike, 2 / 23, 24)).toBeCloseTo(0.95, 5);
  });

  it("evaluates StepPhaser step widths, hold flat zones, and snap/linear/smooth transitions", () => {
    const steps = [
      { width: 1, hold: 0.5, transition: "linear" },
      { width: 1, hold: 0, transition: "snap" },
    ];
    const r0 = evaluateStepPhaserPosition({
      basePhaseCycles: 0.125,
      u: 0,
      phaseDeg: 0,
      phaseSpreadDeg: 0,
      steps,
    });
    expect(r0).toEqual({ idx: 0, nextIdx: 1, blend: 0 });

    const r1 = evaluateStepPhaserPosition({
      basePhaseCycles: 0.375,
      u: 0,
      phaseDeg: 0,
      phaseSpreadDeg: 0,
      steps,
    });
    expect(r1?.idx).toBe(0);
    expect(r1?.nextIdx).toBe(1);
    expect(r1?.blend).toBeCloseTo(0.5, 4);

    const r2 = evaluateStepPhaserPosition({
      basePhaseCycles: 0.9,
      u: 0,
      phaseDeg: 0,
      phaseSpreadDeg: 0,
      steps,
    });
    expect(r2).toEqual({ idx: 1, nextIdx: 0, blend: 0 });
  });

  it("evaluates AudioMeter, StepPhaser, Strobe, and SceneStack end-to-end in evaluateFrame", async () => {
    await useTaktStore.getState().newProject();
    await useTaktStore.getState().loadFixtures();
    const st = useTaktStore.getState();
    const [profileId, detail] = Object.entries(st.fixtureDetailsCache)[0];
    await st.patchFixtures(
      profileId,
      detail.expanded_modes[0].name,
      "Par",
      2,
      1,
      1,
    );
    const fresh = useTaktStore.getState();
    const show = structuredClone(fresh.showState);
    expect(show.patch.length).toBeGreaterThan(0);
    show.fx_library.push(
      {
        id: "blk_child_a",
        name: "Child A",
        target_group: "all",
        duration_beats: 4,
        duration_sec: null,
        loop_block: true,
        elements: [
          {
            kind: "audio_meter",
            op: "ltp",
            source: "bass",
            color_mode: "classic_vu",
            sensitivity: 1.2,
            peak_hold: true,
            studio_preview: true,
            order: "linear",
          },
          {
            kind: "audio_meter",
            op: "ltp",
            source: "spectrum",
            color_mode: "single_color",
            color_hex: "#00FF88",
            sensitivity: 1,
            peak_hold: false,
            studio_preview: true,
            order: "mirror",
          },
        ],
      },
      {
        id: "blk_child_b",
        name: "Child B",
        target_group: "all",
        duration_beats: 4,
        duration_sec: null,
        loop_block: true,
        elements: [
          {
            kind: "step_phaser",
            op: "ltp",
            rate_beats: 4,
            speed_hz: null,
            rate_cycles: null,
            phase_deg: 0,
            phase_spread_deg: 90,
            order: "linear",
            steps: [
              {
                width: 1,
                hold: 0,
                transition: "smooth",
                dimmer: 1,
                color: "var:main",
                pan: 0.2,
                tilt: 0.4,
                zoom: 0.5,
                focus: 0.5,
                shutter_mode: "open",
              },
              {
                width: 1,
                hold: 0,
                transition: "linear",
                dimmer: 0.4,
                color: "var:accent",
                pan: 0.8,
                tilt: 0.6,
                zoom: 0.8,
                focus: 0.8,
                shutter_mode: "strobe_hz",
                shutter_hz: 10,
              },
            ],
          },
          {
            kind: "strobe",
            op: "ltp",
            mode: "sync",
            hardware_shutter: false,
            rate_hz: 8,
            rate_beats: null,
            duty: 0.5,
            amplitude: 1,
            flash_color_hex: "#FFFFFF",
            order: "linear",
          },
        ],
      },
      {
        id: "blk_stack_eval",
        name: "Stack Eval",
        target_group: null,
        duration_beats: 4,
        duration_sec: null,
        loop_block: true,
        elements: [
          {
            kind: "scene_stack",
            entries: [
              { scene_id: "sc_child_a", muted: false, weight: 1 },
              { scene_id: "sc_child_b", muted: false, weight: 0.7 },
            ],
            inline_overrides: [
              {
                kind: "static_trait",
                trait: "color",
                op: "ltp",
                palette_ref: null,
                value_start: 0,
                value_end: 1,
                hex_start: "#FF5500",
                hex_end: "#FF5500",
                order: null,
              },
            ],
          },
        ],
      },
    );
    show.scenes.push(
      {
        id: "sc_child_a",
        name: "Child A",
        bank: "Bank 1",
        target_group: "all",
        priority: 1,
        duration_value: 4,
        duration_unit: "beats",
        fade_in_sec: 0,
        fade_out_sec: 0,
        block_refs: ["blk_child_a"],
      },
      {
        id: "sc_child_b",
        name: "Child B",
        bank: "Bank 1",
        target_group: "all",
        priority: 1,
        duration_value: 4,
        duration_unit: "beats",
        fade_in_sec: 0,
        fade_out_sec: 0,
        block_refs: ["blk_child_b"],
      },
      {
        id: "sc_stack_eval",
        name: "Stack Eval",
        bank: "Bank 1",
        target_group: null,
        priority: 1,
        duration_value: 4,
        duration_unit: "beats",
        fade_in_sec: 0,
        fade_out_sec: 0,
        block_refs: ["blk_stack_eval"],
      },
    );

    const frame = evaluateSimulationLayersToDmx({
      show,
      fixtureDetailsCache: fresh.fixtureDetailsCache,
      liveLayers: [],
      activeScenes: [
        {
          scene_id: "sc_stack_eval",
          bank: "Bank 1",
          trigger_t_sec: 0,
          trigger_beat: 0,
          release_t_sec: null,
          release_start_alpha: 1,
          trigger_order: 1,
          fade_in_sec: 0,
          fade_out_sec: 0,
        },
      ],
      universes: show.network_outputs.universes,
      grandMaster: 1,
      blackout: false,
      tSec: 0.02,
    });
    expect(frame.dmxByUniverse.length).toBeGreaterThan(0);
    expect(frame.dmxByUniverse[0].some((b) => b > 0)).toBe(true);
  });
});
