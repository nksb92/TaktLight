import { describe, expect, it } from "vitest";
import {
  evaluateStepPhaserPosition,
  sampleSpectrumBandMaxPool,
  synthesize24BandsFrom3Band,
} from "../mixerLogic";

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
});
