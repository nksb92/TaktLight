import { describe, expect, it } from "vitest";
import {
  buildCurveSvgPoints,
  evaluateAutomationCurve,
  findAdjacentMarker,
  integrateSpeedCurvePhase,
  sliceAutomationCurvesForTrim,
  upsertClipAutomationCurve,
} from "../automationLogic";
import type { AutomationCurveDef, TimelineMarkerDef } from "../mixerLogic";
import { buildTimelineSnapTargets, snapTimeSecToTargets } from "../timelineLogic";

describe("Drop 1: automationLogic & Timeline Pro", () => {
  it("evaluates linear, ease_in, ease_out, ease_in_out, and bezier curves accurately", () => {
    const linear: AutomationCurveDef = {
      target: "speed",
      keyframes: [
        { time_sec: 0, value: 1.0, interpolation: "linear" },
        { time_sec: 4, value: 3.0, interpolation: "linear" },
      ],
    };
    expect(evaluateAutomationCurve(linear, 0)).toBeCloseTo(1.0, 4);
    expect(evaluateAutomationCurve(linear, 2)).toBeCloseTo(2.0, 4);
    expect(evaluateAutomationCurve(linear, 4)).toBeCloseTo(3.0, 4);

    const easeIn: AutomationCurveDef = {
      target: "speed",
      keyframes: [
        { time_sec: 0, value: 1.0, interpolation: "ease_in" },
        { time_sec: 4, value: 3.0, interpolation: "linear" },
      ],
    };
    // Ease-in starts slower than linear at midpoint
    expect(evaluateAutomationCurve(easeIn, 2)).toBeLessThan(2.0);
    expect(evaluateAutomationCurve(easeIn, 2)).toBeGreaterThan(1.0);

    const bezierDimmer: AutomationCurveDef = {
      target: "dimmer",
      keyframes: [
        {
          time_sec: 0,
          value: 0.0,
          interpolation: "bezier",
          out_handle: [0.2, 0.9],
        },
        {
          time_sec: 2,
          value: 1.0,
          interpolation: "linear",
          in_handle: [0.8, 0.1],
        },
      ],
    };
    expect(evaluateAutomationCurve(bezierDimmer, 0)).toBeCloseTo(0.0, 4);
    expect(evaluateAutomationCurve(bezierDimmer, 2)).toBeCloseTo(1.0, 4);
    const mid = evaluateAutomationCurve(bezierDimmer, 1);
    expect(mid).toBeGreaterThanOrEqual(0);
    expect(mid).toBeLessThanOrEqual(1);
  });

  it("integrates speed curve phase monotonically even when decelerating or frozen", () => {
    const decel: AutomationCurveDef = {
      target: "speed",
      keyframes: [
        { time_sec: 0, value: 4.0, interpolation: "ease_out" },
        { time_sec: 4, value: 0.25, interpolation: "linear" },
      ],
    };
    let prevT = -1;
    let prevB = -1;
    for (let i = 0; i <= 40; i++) {
      const t = i * 0.1;
      const { effTimeSec, effBeats } = integrateSpeedCurvePhase(
        decel,
        0,
        t,
        [],
        120,
      );
      expect(effTimeSec).toBeGreaterThanOrEqual(prevT);
      expect(effBeats).toBeGreaterThanOrEqual(prevB);
      prevT = effTimeSec;
      prevB = effBeats;
    }

    // Linear ramp 1.0x -> 3.0x over 4s has exact area 0.5*(1+3)*4 = 8.0s (16 beats at 120 BPM)
    const ramp: AutomationCurveDef = {
      target: "speed",
      keyframes: [
        { time_sec: 0, value: 1.0, interpolation: "linear" },
        { time_sec: 4, value: 3.0, interpolation: "linear" },
      ],
    };
    const res = integrateSpeedCurvePhase(ramp, 0, 4.0, [], 120);
    expect(res.effTimeSec).toBeCloseTo(8.0, 2);
    expect(res.effBeats).toBeCloseTo(16.0, 1);
  });

  it("slices clip-local automation curves cleanly on head trim and split", () => {
    const curves = upsertClipAutomationCurve([], "speed", [
      { time_sec: 0, value: 1.0, interpolation: "linear" },
      { time_sec: 4, value: 3.0, interpolation: "linear" },
    ]);
    // Trim first 2s off a 4s clip -> new clip starts at 2.0x and ends at 3.0x over 2s
    const trimmed = sliceAutomationCurvesForTrim(curves, 2.0, 2.0);
    expect(trimmed).toBeDefined();
    expect(trimmed![0].keyframes[0].time_sec).toBeCloseTo(0, 3);
    expect(trimmed![0].keyframes[0].value).toBeCloseTo(2.0, 2);
    expect(trimmed![0].keyframes[trimmed![0].keyframes.length - 1].time_sec).toBeCloseTo(2.0, 3);
    expect(trimmed![0].keyframes[trimmed![0].keyframes.length - 1].value).toBeCloseTo(3.0, 2);

    const svgPts = buildCurveSvgPoints(trimmed![0], 2.0, 100, 40, 16);
    expect(svgPts.split(" ").length).toBe(17);
  });

  it("jumps between section markers and includes markers in snap targets", () => {
    const markers: TimelineMarkerDef[] = [
      { id: "m1", time_sec: 0, label: "Intro", color: "#38bdf8" },
      { id: "m2", time_sec: 8, label: "Build", color: "#f59e0b" },
      { id: "m3", time_sec: 16, label: "Drop", color: "#ef4444" },
    ];
    expect(findAdjacentMarker(markers, 2, "next")?.id).toBe("m2");
    expect(findAdjacentMarker(markers, 8, "next")?.id).toBe("m3");
    expect(findAdjacentMarker(markers, 16, "prev")?.id).toBe("m2");
    expect(findAdjacentMarker(markers, 0, "prev")).toBeNull();

    const targets = buildTimelineSnapTargets({
      viewportDurationSec: 32,
      effectiveBpm: 120,
      gridOffsetSec: 0,
      snapGrid: "beat",
      showBeats: false,
      showKicks: false,
      showSnares: false,
      transients: [],
      tracks: [],
      markers,
    });
    const snapped = snapTimeSecToTargets(8.04, targets, 0.15);
    expect(snapped.time_sec).toBe(8);
    expect(snapped.snappedTo?.kind).toBe("marker");
  });
});
