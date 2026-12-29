import { describe, expect, it } from "vitest";
import {
  buildCurve1DSvgPreview,
  evaluateCurve1DPhase,
  evaluateStepChasePhase,
  evaluateStepChaseRandomPhase,
  evaluateStrobeSoftwareOn,
  evalUnipolarWaveform,
  isImpulseWaveform,
  snapSoftwareStrobeHz,
} from "../mixerLogic";
import { computeOrderU, hashU32, normalizeOrderRule } from "../patchLogic";

describe("Drop 11.5 Phase 1 — Core FX Engine Pack (TS parity)", () => {
  it("supports OrderRule::Random with deterministic 32-bit hash", () => {
    expect(normalizeOrderRule("random")).toBe("random");
    const u0 = computeOrderU("random", 0, 8);
    const u1 = computeOrderU("random", 1, 8);
    expect(u0).toBeGreaterThanOrEqual(0);
    expect(u0).toBeLessThanOrEqual(1);
    expect(u0).not.toBe(u1);
    expect(hashU32(1)).toBe(hashU32(1));
  });

  it("evaluates ReverseSaw and ExpDecay as unipolar impulses even on Add", () => {
    expect(isImpulseWaveform("reverse_saw")).toBe(true);
    expect(isImpulseWaveform("exp_decay")).toBe(true);
    expect(isImpulseWaveform("sine")).toBe(false);

    expect(evalUnipolarWaveform("reverse_saw", 0)).toBeCloseTo(1, 5);
    expect(evalUnipolarWaveform("reverse_saw", 0.5)).toBeCloseTo(0.5, 5);

    expect(evalUnipolarWaveform("exp_decay", 0, 0.25)).toBeCloseTo(1, 5);
    expect(evalUnipolarWaveform("exp_decay", 0.5, 0.25)).toBeLessThan(0.1);
    expect(evalUnipolarWaveform("exp_decay", 0.999999, 0.25)).toBeLessThan(1e-4);

    for (const wf of ["reverse_saw", "exp_decay"] as const) {
      for (let i = 0; i < 8; i++) {
        const val = evaluateCurve1DPhase({
          waveform: wf,
          basePhaseCycles: i / 8,
          u: 0,
          phaseSpreadDeg: 0,
          duty: 0.3,
          amplitude: 0.8,
          offset: 0,
          isBipolarAddDimmer: true,
        });
        expect(val).toBeGreaterThanOrEqual(0);
        expect(val).toBeLessThanOrEqual(0.8001);
      }
    }

    const svg = buildCurve1DSvgPreview({
      waveform: "exp_decay",
      amplitude: 1,
      offset: 0,
      phaseSpreadDeg: 360,
      duty: 0.3,
      fixtureCount: 4,
      isBipolarAdd: true,
    });
    expect(svg.pathD.startsWith("M")).toBe(true);
  });

  it("evaluates StepChase asymmetric comet trail and deterministic Random order", () => {
    const ahead = evaluateStepChasePhase({
      basePhaseCycles: 0.5,
      u: 0.65,
      cellCount: 10,
      pixelsOn: 1,
      oneWay: true,
      fade: 0,
      leadFade: 0,
      tailFade: 0.8,
      amplitude: 1,
    });
    const behind = evaluateStepChasePhase({
      basePhaseCycles: 0.5,
      u: 0.35,
      cellCount: 10,
      pixelsOn: 1,
      oneWay: true,
      fade: 0,
      leadFade: 0,
      tailFade: 0.8,
      amplitude: 1,
    });
    expect(ahead).toBe(0);
    expect(behind).toBeGreaterThan(0.2);

    let activeCount = 0;
    for (let i = 0; i < 8; i++) {
      const { value, stepIdx } = evaluateStepChaseRandomPhase({
        basePhaseCycles: 0.05 / 8,
        cellPos: i,
        cellCount: 8,
        pixelsOn: 2,
        fade: 0,
        leadFade: 0,
        tailFade: 0,
        amplitude: 1,
      });
      expect(stepIdx).toBe(0);
      if (value > 0.5) activeCount += 1;
    }
    expect(activeCount).toBe(2);
  });

  it("snaps software Strobe > 11 Hz to 44 Hz loop divisors and supports async_random", () => {
    expect(snapSoftwareStrobeHz(8)).toBe(8);
    expect(snapSoftwareStrobeHz(11)).toBe(11);
    expect(snapSoftwareStrobeHz(15)).toBeCloseTo(44 / 3, 4);
    expect(snapSoftwareStrobeHz(22)).toBeCloseTo(22, 4);

    const f0 = evaluateStrobeSoftwareOn({
      tLocal: 0,
      bBlock: 0,
      rateHz: 22,
      duty: 0.5,
      asyncRandom: false,
      fxPos: 0,
    });
    const f1 = evaluateStrobeSoftwareOn({
      tLocal: 1 / 44 + 1e-4,
      bBlock: 0,
      rateHz: 22,
      duty: 0.5,
      asyncRandom: false,
      fxPos: 0,
    });
    expect(f0).not.toBe(f1);

    let anyDiff = false;
    for (let s = 0; s < 20; s++) {
      const t = s * 0.07;
      const a = evaluateStrobeSoftwareOn({
        tLocal: t,
        bBlock: 0,
        rateHz: 6,
        duty: 0.35,
        asyncRandom: true,
        fxPos: 0,
      });
      const b = evaluateStrobeSoftwareOn({
        tLocal: t,
        bBlock: 0,
        rateHz: 6,
        duty: 0.35,
        asyncRandom: true,
        fxPos: 1,
      });
      if (a !== b) {
        anyDiff = true;
        break;
      }
    }
    expect(anyDiff).toBe(true);
  });
});
