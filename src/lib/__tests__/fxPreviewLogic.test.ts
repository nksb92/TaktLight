import { describe, expect, it } from "vitest";
import {
  evaluateAudioMeterPreviewBars,
  evaluateCurve1DPlayhead,
  evaluateMotion2DPreviewCursor,
  evaluateStepChasePreviewFrame,
  evaluateStepPhaserPreview,
  evaluateStrobePreviewCells,
  hashU32,
  resolveElementBasePhase,
  sampleLiveSceneClock,
  synthesize24BandsFrom3Band,
} from "../fxPreviewLogic";
import {
  DEFAULT_LIVE_AUDIO_CONFIG,
  DEFAULT_LIVE_AUDIO_METRICS,
} from "../liveControlLogic";
import { DEFAULT_COLOR_PALETTES } from "../mixerLogic";

describe("fxPreviewLogic (#97)", () => {
  it("hashU32 produces deterministic unsigned 32-bit integers", () => {
    const a = hashU32(42);
    const b = hashU32(42);
    const c = hashU32(43);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThanOrEqual(0xffffffff);
  });

  it("sampleLiveSceneClock handles idle, active scene, blind mode, seconds duration, and frozen speed", () => {
    const base = {
      selectedSceneId: "sc_1",
      selectedScene: {
        id: "sc_1",
        name: "Test",
        bank: "Bank 1",
        target_group: null,
        priority: 10,
        fade_in_sec: 0,
        fade_out_sec: 0,
        duration_value: 4,
        duration_unit: "beats" as const,
        block_refs: ["blk_1"],
      },
      selectedBlock: {
        id: "blk_1",
        name: "Block 1",
        target_group: "all",
        duration_beats: 4,
        duration_sec: null,
        loop_block: true,
        elements: [],
      },
      activeScenes: [],
      studioBlindMode: false,
      liveBpm: 120,
      speedMultiplier: 1,
      speedFrozen: false,
      beatAnchorValue: 0,
      beatAnchorPerfMs: 1000,
      telemetryTSec: 1,
      nowPerfMs: 2000,
    };

    // Idle when neither active nor blind
    expect(sampleLiveSceneClock(base).playing).toBe(false);

    // Blind mode plays locally
    const blindSample = sampleLiveSceneClock({ ...base, studioBlindMode: true });
    expect(blindSample.playing).toBe(true);
    expect(blindSample.isBlind).toBe(true);
    expect(blindSample.bBlock).toBeCloseTo(2, 3);

    // Active scene uses trigger anchor
    const liveSample = sampleLiveSceneClock({
      ...base,
      activeScenes: [
        {
          scene_id: "sc_1",
          bank: "Bank 1",
          trigger_t_sec: 1,
          trigger_beat: 0.5,
          trigger_order: 1,
          fade_in_sec: 0,
          fade_out_sec: 0,
          release_t_sec: null,
          release_start_alpha: 1,
        },
      ],
    });
    expect(liveSample.playing).toBe(true);
    expect(liveSample.isBlind).toBe(false);
    expect(liveSample.bLocal).toBeCloseTo(1.5, 3);
    expect(liveSample.tLocal).toBeCloseTo(1, 3);

    // Seconds duration & non-looping clamp
    const secSample = sampleLiveSceneClock({
      ...base,
      studioBlindMode: true,
      selectedScene: {
        ...base.selectedScene,
        duration_unit: "seconds",
        duration_value: 2,
      },
      selectedBlock: { ...base.selectedBlock, loop_block: false },
      nowPerfMs: 10_000,
    });
    expect(secSample.cycleCycles).toBe(1);

    // Block duration_sec fallback & frozen speed
    const frozenSample = sampleLiveSceneClock({
      ...base,
      studioBlindMode: true,
      speedFrozen: true,
      selectedScene: null,
      selectedBlock: { ...base.selectedBlock, duration_sec: 2, loop_block: true },
    });
    expect(frozenSample.bLocal).toBe(0);
    expect(frozenSample.cycleCycles).toBeGreaterThan(0);
  });

  it("resolveElementBasePhase handles hz, beats, cycles, and zero rate", () => {
    expect(
      resolveElementBasePhase({
        bBlock: 2,
        tLocal: 1.5,
        cycleCycles: 0.5,
        timingMode: "hz",
        rateCycles: 1,
        rateBeats: 2,
        speedHz: 4,
      }),
    ).toBeCloseTo(6, 5);
    expect(
      resolveElementBasePhase({
        bBlock: 2,
        tLocal: 1.5,
        cycleCycles: 0.5,
        timingMode: "beats",
        rateCycles: 1,
        rateBeats: 4,
        speedHz: 1,
      }),
    ).toBeCloseTo(0.5, 5);
    expect(
      resolveElementBasePhase({
        bBlock: 2,
        tLocal: 1.5,
        cycleCycles: 0.5,
        timingMode: "cycles",
        rateCycles: 2,
        rateBeats: 4,
        speedHz: 1,
      }),
    ).toBeCloseTo(1, 5);
    expect(
      resolveElementBasePhase({
        bBlock: 2,
        tLocal: 1.5,
        cycleCycles: 0.5,
        timingMode: "cycles",
        rateCycles: 0,
        rateBeats: 4,
        speedHz: 1,
      }),
    ).toBe(0);
  });

  it("evaluateStepChasePreviewFrame animates linear, bounce, comet tail, random order, and multi-color modes", () => {
    const linear0 = evaluateStepChasePreviewFrame({
      basePhaseCycles: 0,
      cellCount: 8,
      pixelsOn: 1,
      oneWay: true,
      fade: 0,
      leadFade: null,
      tailFade: null,
      order: "linear",
      trait: "dimmer",
      chaseColorHex: "",
      bgColorHex: "",
      chaseColors: [],
      chaseColorMode: "cycle",
    });
    const linearHalf = evaluateStepChasePreviewFrame({
      basePhaseCycles: 0.5,
      cellCount: 8,
      pixelsOn: 1,
      oneWay: true,
      fade: 0.5,
      leadFade: 0,
      tailFade: 0.7,
      order: "linear",
      trait: "color",
      chaseColorHex: "#FF5500",
      bgColorHex: "#000000",
      chaseColors: ["#FF0000", "#00FF00", "#0000FF"],
      chaseColorMode: "cycle",
    });
    expect(linear0).toHaveLength(8);
    expect(linear0[0].active).toBe(true);
    expect(linearHalf.some((c) => c.active)).toBe(true);
    expect(linearHalf[0].colorCss).toContain("rgb(");

    // Bounce (oneWay=false) both forward & backward
    const bounceFwd = evaluateStepChasePreviewFrame({
      basePhaseCycles: 0.25,
      cellCount: 8,
      pixelsOn: 2,
      oneWay: false,
      fade: 0.4,
      leadFade: 0.2,
      tailFade: 0.6,
      order: "mirror",
      trait: "color",
      chaseColorHex: "#FF5500",
      bgColorHex: "",
      chaseColors: ["#FF0000", "#0000FF"],
      chaseColorMode: "random_step",
    });
    const bounceRev = evaluateStepChasePreviewFrame({
      basePhaseCycles: 0.75,
      cellCount: 8,
      pixelsOn: 2,
      oneWay: false,
      fade: 0.4,
      leadFade: null,
      tailFade: null,
      order: "center_out",
      trait: "color",
      chaseColorHex: "#FF5500",
      bgColorHex: "",
      chaseColors: ["#FF0000", "#0000FF"],
      chaseColorMode: "random_fixture",
    });
    expect(bounceFwd.some((c) => c.active)).toBe(true);
    expect(bounceRev.some((c) => c.active)).toBe(true);

    // Random order with pixelsOn=1 and pixelsOn=3
    const rand1 = evaluateStepChasePreviewFrame({
      basePhaseCycles: 0.12,
      cellCount: 8,
      pixelsOn: 1,
      oneWay: true,
      fade: 0.5,
      leadFade: 0.3,
      tailFade: 0.6,
      order: "random",
      trait: "dimmer",
      chaseColorHex: "",
      bgColorHex: "",
      chaseColors: [],
      chaseColorMode: "cycle",
    });
    const rand3 = evaluateStepChasePreviewFrame({
      basePhaseCycles: 0.37,
      cellCount: 8,
      pixelsOn: 3,
      oneWay: true,
      fade: 0,
      leadFade: null,
      tailFade: null,
      order: "random",
      trait: "dimmer",
      chaseColorHex: "",
      bgColorHex: "",
      chaseColors: [],
      chaseColorMode: "cycle",
    });
    expect(rand1.filter((c) => c.active).length).toBeGreaterThanOrEqual(1);
    expect(rand3.filter((c) => c.active).length).toBe(3);
  });

  it("evaluateStepPhaserPreview tracks active step across snap, linear, and smooth transitions", () => {
    expect(
      evaluateStepPhaserPreview({ basePhaseCycles: 0, phaseDeg: 0, steps: [] }),
    ).toBeNull();
    expect(
      evaluateStepPhaserPreview({
        basePhaseCycles: 0.5,
        phaseDeg: 0,
        steps: [{ width: 1, hold: 0, transition: "smooth" }],
      })?.activeIdx,
    ).toBe(0);

    const steps = [
      { width: 1, hold: 0.2, transition: "smooth" },
      { width: 1, hold: 0, transition: "linear" },
      { width: 1, hold: 0, transition: "snap" },
    ];
    const s0 = evaluateStepPhaserPreview({
      basePhaseCycles: 0.02,
      phaseDeg: 0,
      steps,
    })!;
    expect(s0.activeIdx).toBe(0);
    expect(s0.blend).toBe(0); // within hold

    const s0Mid = evaluateStepPhaserPreview({
      basePhaseCycles: 0.2,
      phaseDeg: 0,
      steps,
    })!;
    expect(s0Mid.activeIdx).toBe(0);
    expect(s0Mid.blend).toBeGreaterThan(0);

    const s1 = evaluateStepPhaserPreview({
      basePhaseCycles: 0.5,
      phaseDeg: 0,
      steps,
    })!;
    expect(s1.activeIdx).toBe(1);
    expect(s1.blend).toBeGreaterThan(0);

    const s2 = evaluateStepPhaserPreview({
      basePhaseCycles: 0.85,
      phaseDeg: 0,
      steps,
    })!;
    expect(s2.activeIdx).toBe(2);
    expect(s2.blend).toBe(0); // snap
  });

  it("evaluateAudioMeterPreviewBars supports live audio, spectrum, beat sim, and color modes", () => {
    const bands = synthesize24BandsFrom3Band(0.9, 0.5, 0.2);
    expect(bands).toHaveLength(24);
    expect(bands[3]).toBeGreaterThan(bands[20]);

    // Live audio spectrum mode with palette
    const liveSpec = evaluateAudioMeterPreviewBars({
      barCount: 16,
      playing: true,
      bBlock: 0.2,
      source: "spectrum",
      colorMode: "palette",
      colorHex: "#00FF88",
      palette: DEFAULT_COLOR_PALETTES[0],
      sensitivity: 1.2,
      studioPreview: false,
      order: "linear",
      liveAudioConfig: { ...DEFAULT_LIVE_AUDIO_CONFIG, enabled: true },
      liveAudioMetrics: {
        ...DEFAULT_LIVE_AUDIO_METRICS,
        rms_level: 0.7,
        bass_energy: 0.9,
        mid_energy: 0.5,
        high_energy: 0.3,
        spectrum_bands: bands,
      },
    });
    expect(liveSpec.activeSourceLabel).toBe("LIVE AUDIO");
    expect(liveSpec.bars).toHaveLength(16);
    expect(liveSpec.bars.some((b) => b.lit)).toBe(true);

    // Beat sim VU mode across classic_vu & single_color
    const beatSim = evaluateAudioMeterPreviewBars({
      barCount: 12,
      playing: true,
      bBlock: 1.05,
      source: "bass",
      colorMode: "classic_vu",
      colorHex: "#00FF88",
      palette: null,
      sensitivity: 1.0,
      studioPreview: true,
      order: "center_out",
      liveAudioConfig: DEFAULT_LIVE_AUDIO_CONFIG,
      liveAudioMetrics: DEFAULT_LIVE_AUDIO_METRICS,
    });
    expect(beatSim.activeSourceLabel).toBe("BEAT SIM");
    expect(beatSim.bars.some((b) => b.lit)).toBe(true);

    // Silent when stopped
    const silent = evaluateAudioMeterPreviewBars({
      barCount: 12,
      playing: false,
      bBlock: 0,
      source: "rms",
      colorMode: "single_color",
      colorHex: "#00FF88",
      palette: null,
      sensitivity: 1.0,
      studioPreview: true,
      order: "linear",
      liveAudioConfig: DEFAULT_LIVE_AUDIO_CONFIG,
      liveAudioMetrics: DEFAULT_LIVE_AUDIO_METRICS,
    });
    expect(silent.activeSourceLabel).toBe("SILENT");
    expect(silent.bars.every((b) => !b.lit)).toBe(true);
  });

  it("evaluateStrobePreviewCells handles idle, sync, async_random, 44Hz divisors, and hardware mode", () => {
    expect(
      evaluateStrobePreviewCells({
        cellCount: 8,
        playing: false,
        tLocal: 0,
        bBlock: 0,
        rateHz: 8,
        duty: 0.5,
        mode: "sync",
        hardwareShutter: false,
      }).every((v) => !v),
    ).toBe(true);

    const syncOn = evaluateStrobePreviewCells({
      cellCount: 8,
      playing: true,
      tLocal: 0.01,
      bBlock: 0,
      rateHz: 8,
      duty: 0.5,
      mode: "sync",
      hardwareShutter: false,
    });
    expect(syncOn.every(Boolean)).toBe(true);

    const fastSync = evaluateStrobePreviewCells({
      cellCount: 8,
      playing: true,
      tLocal: 0.0,
      bBlock: 0,
      rateHz: 22,
      duty: 0.5,
      mode: "sync",
      hardwareShutter: false,
    });
    expect(fastSync.every(Boolean)).toBe(true);

    const fastAsync = evaluateStrobePreviewCells({
      cellCount: 8,
      playing: true,
      tLocal: 0.05,
      bBlock: 0,
      rateHz: 15,
      duty: 0.5,
      mode: "async_random",
      hardwareShutter: false,
    });
    expect(fastAsync).toHaveLength(8);

    const hwAsync = evaluateStrobePreviewCells({
      cellCount: 8,
      playing: true,
      tLocal: 0.12,
      bBlock: 0,
      rateHz: 20,
      duty: 0.6,
      mode: "async_random",
      hardwareShutter: true,
    });
    expect(hwAsync).toHaveLength(8);
  });

  it("evaluateCurve1DPlayhead and evaluateMotion2DPreviewCursor track phase across shapes", () => {
    for (const wf of [
      "sine",
      "triangle",
      "saw",
      "reverse_saw",
      "exp_decay",
      "square",
      "pulse",
    ] as const) {
      const ph = evaluateCurve1DPlayhead({
        waveform: wf,
        basePhaseCycles: 0.25,
        phaseDeg: 30,
        phaseSpreadDeg: 180,
        duty: 0.3,
        amplitude: 1,
        offset: 0,
        isBipolarAdd: wf === "sine",
        fixtureCount: 4,
      });
      expect(ph.playheadX).toBeGreaterThan(8);
      expect(ph.playheadY).toBeGreaterThanOrEqual(8);
      expect(ph.dots).toHaveLength(4);
    }

    for (const shape of ["circle", "figure8", "lissajous"] as const) {
      const cur = evaluateMotion2DPreviewCursor({
        shape,
        basePhaseCycles: 0.25,
        phaseDeg: 0,
        phaseSpreadDeg: 90,
        centerPan: 0.5,
        centerTilt: 0.5,
        panAmp: 0.25,
        tiltAmp: 0.2,
        lissajousX: 2,
        lissajousY: 3,
        lissajousPhaseDeg: 90,
        fixtureCount: 4,
      });
      expect(cur.headX).toBeGreaterThan(10);
      expect(cur.headY).toBeGreaterThan(10);
      expect(cur.spreadDots).toHaveLength(3);
    }
  });
});
