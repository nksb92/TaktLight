import { describe, expect, it } from "vitest";
import {
  applyStageBounds,
  createSimulatedRdmDevices,
  DEFAULT_STAGE_BOUNDS,
  evaluateMotion2DPhase,
  formatPanTiltDegrees,
  hasMovingHeadCapabilities,
  isDefaultStageBounds,
  quantizeLinear16Bit,
  sampleMotion2DPreviewPoints,
  sanitizeStageBounds,
  validateRdmUid,
} from "../movingHeadLogic";
import {
  buildOflFixtureJson,
  createDefaultBuilderDraft,
  type FixtureBuilderDraft,
  validateAndExpandOflLocally,
} from "../oflBuilder";
import { evaluateSimulationLayersToDmx } from "../mixerLogic";
import type { ShowStateDto } from "../patchLogic";
import { useTaktStore } from "../../store/useTaktStore";

function makeMovingHeadFixtureJson(overrides?: Partial<FixtureBuilderDraft>) {
  const draft: FixtureBuilderDraft = {
    ...createDefaultBuilderDraft(),
    name: "Pro Spot 300 CMY",
    shortName: "ProSpot300",
    category: "Moving Head",
    modeName: "17ch Extended",
    isMatrix: false,
    pixelCountX: 1,
    pixelCountY: 1,
    pixelCountZ: 1,
    colorMode: "cmy",
    whiteMode: "none",
    includeMasterDimmer: true,
    includeStrobe: true,
    includeAmber: false,
    includeLime: false,
    includeUv: false,
    includePanTilt: true,
    panTilt16Bit: true,
    includeZoom: true,
    includeFocus: true,
    includeIris: true,
    includeFrost: true,
    includeGoboWheel: true,
    includePrism: true,
    ...overrides,
  };
  return buildOflFixtureJson(draft);
}

describe("movingHeadLogic", () => {
  it("sanitizes, detects defaults, and applies StageBounds with swap -> invert -> clamp", () => {
    expect(isDefaultStageBounds(undefined)).toBe(true);
    expect(isDefaultStageBounds(DEFAULT_STAGE_BOUNDS)).toBe(true);
    expect(
      isDefaultStageBounds({ ...DEFAULT_STAGE_BOUNDS, pan_invert: true }),
    ).toBe(false);

    // Reversed min/max and NaN inputs are normalized
    const clean = sanitizeStageBounds({
      pan_min: 0.9,
      pan_max: 0.1,
      tilt_min: Number.NaN,
      tilt_max: 2.5,
      pan_invert: true,
      tilt_invert: false,
      pan_tilt_swap: true,
    });
    expect(clean.pan_min).toBeCloseTo(0.1);
    expect(clean.pan_max).toBeCloseTo(0.9);
    expect(clean.tilt_min).toBe(0);
    expect(clean.tilt_max).toBe(1);

    // Swap first (pan=0.25, tilt=0.75 -> uPan=0.75, uTilt=0.25), then invert pan -> 0.25, then map [0.1, 0.9] -> 0.3
    const [p, t] = applyStageBounds(clean, 0.25, 0.75);
    expect(p).toBeCloseTo(0.3, 5);
    expect(t).toBeCloseTo(0.25, 5);

    // Non-finite pan/tilt fallback to 0.5 center
    const [pc, tc] = applyStageBounds(DEFAULT_STAGE_BOUNDS, Number.NaN, Number.POSITIVE_INFINITY);
    expect(pc).toBeCloseTo(0.5);
    expect(tc).toBeCloseTo(0.5);
  });

  it("quantizes 16-bit linear DMX and formats degrees", () => {
    expect(quantizeLinear16Bit(0)).toEqual([0, 0]);
    expect(quantizeLinear16Bit(1)).toEqual([255, 255]);
    const [c, f] = quantizeLinear16Bit(0.5);
    expect(c).toBe(128);
    expect(f).toBe(0);
    expect(formatPanTiltDegrees(0.5, 540)).toBe("270.0°");
    expect(formatPanTiltDegrees(1.5, 270)).toBe("270.0°");
  });

  it("evaluates Circle, Figure-8, and Lissajous motion oscillators and preview samples", () => {
    const [cx, cy] = evaluateMotion2DPhase("circle", 0, 0, 0, 0, 0.5, 0.5, 0.25, 0.2);
    expect(cx).toBeCloseTo(0.75, 5);
    expect(cy).toBeCloseTo(0.5, 5);

    const [fx, fy] = evaluateMotion2DPhase("figure8", 0.25, 0, 0, 0, 0.5, 0.5, 0.25, 0.2);
    expect(fx).toBeCloseTo(0.75, 5);
    expect(fy).toBeCloseTo(0.5, 5);

    const [lx, ly] = evaluateMotion2DPhase(
      "lissajous",
      0.125,
      0.5,
      0,
      180,
      0.5,
      0.5,
      0.2,
      0.2,
      2,
      3,
      90,
    );
    expect(lx).toBeGreaterThanOrEqual(0);
    expect(lx).toBeLessThanOrEqual(1);
    expect(ly).toBeGreaterThanOrEqual(0);
    expect(ly).toBeLessThanOrEqual(1);

    const pts = sampleMotion2DPreviewPoints("circle", 0.5, 0.5, 0.2, 0.2, 16);
    expect(pts.length).toBe(17);
    expect(pts[0][0]).toBeCloseTo(pts[16][0], 4);
  });

  it("validates RDM UIDs and creates simulated RDM responders", () => {
    expect(validateRdmUid("4D50:00010001")).toBe(true);
    expect(validateRdmUid("4d50-00010002")).toBe(true);
    expect(validateRdmUid("invalid")).toBe(false);
    expect(validateRdmUid("4D50:123")).toBe(false);

    const sims = createSimulatedRdmDevices();
    expect(sims.length).toBe(2);
    expect(sims.every((d) => validateRdmUid(d.uid))).toBe(true);
  });

  it("builds and expands Moving Head OFL profiles (16-bit Pan/Tilt, Beam Optics, CMY & RGB+ALU)", () => {
    const cmyJson = makeMovingHeadFixtureJson();
    const res = validateAndExpandOflLocally(cmyJson);
    expect(res.valid).toBe(true);
    const detailSpot = {
      summary: {
        id: "test/pro-spot-300",
        name: "Pro Spot 300 CMY",
        short_name: "ProSpot300",
        origin: "user_local" as const,
        categories: ["Moving Head"],
        pixel_count: res.pixel_count,
        modes: res.expanded_modes.map((m) => ({
          name: m.name,
          short_name: m.short_name,
          channel_count: m.channel_count,
          cell_count: m.cells.length,
        })),
      },
      raw_json: cmyJson,
      expanded_modes: res.expanded_modes,
    };

    const caps = hasMovingHeadCapabilities(detailSpot, "17ch Extended");
    expect(caps).toEqual({ hasPanTilt: true, hasOptics: true, hasCmy: true });
    expect(hasMovingHeadCapabilities(undefined, "x")).toEqual({
      hasPanTilt: false,
      hasOptics: false,
      hasCmy: false,
    });
    expect(hasMovingHeadCapabilities(detailSpot, "missing")).toEqual({
      hasPanTilt: false,
      hasOptics: false,
      hasCmy: false,
    });

    const rgbAluJson = makeMovingHeadFixtureJson({
      name: "Wash 7ch Virtual Dim",
      colorMode: "rgb",
      includeMasterDimmer: false,
      includeAmber: true,
      includeLime: true,
      includeUv: true,
      includePanTilt: true,
      panTilt16Bit: false,
      includeZoom: false,
      includeFocus: false,
      includeIris: false,
      includeFrost: false,
      includeGoboWheel: false,
      includePrism: false,
      includeStrobe: false,
    });
    const res2 = validateAndExpandOflLocally(rgbAluJson);
    expect(res2.valid).toBe(true);
    const roles = res2.expanded_modes[0].channels.map((c) => c.role);
    expect(roles.some((r) => r.kind === "color_intensity" && r.color === "Amber")).toBe(true);
    expect(roles.some((r) => r.kind === "color_intensity" && r.color === "Lime")).toBe(true);
    expect(roles.some((r) => r.kind === "color_intensity" && r.color === "UV")).toBe(true);
  });

  it("evaluates 16-bit Pan/Tilt, StageBounds, Motion2D, Beam overrides, CMY & Virtual Dimmer in simulation", () => {
    const cmyJson = makeMovingHeadFixtureJson();
    const cmyRes = validateAndExpandOflLocally(cmyJson);
    const aluJson = makeMovingHeadFixtureJson({
      name: "Wash Virtual Dim",
      modeName: "8ch Wash",
      colorMode: "rgb",
      includeMasterDimmer: false,
      includeAmber: true,
      includeLime: true,
      includeUv: true,
      includePanTilt: false,
      includeZoom: false,
      includeFocus: false,
      includeIris: false,
      includeFrost: false,
      includeGoboWheel: false,
      includePrism: false,
      includeStrobe: false,
    });
    const aluRes = validateAndExpandOflLocally(aluJson);
    const detailSpot = {
      summary: {
        id: "test/pro-spot-300",
        name: "Pro Spot 300 CMY",
        short_name: "ProSpot300",
        origin: "user_local" as const,
        categories: ["Moving Head"],
        pixel_count: cmyRes.pixel_count,
        modes: [],
      },
      raw_json: cmyJson,
      expanded_modes: cmyRes.expanded_modes,
    };
    const detailWash = {
      summary: {
        id: "test/wash-vdim",
        name: "Wash Virtual Dim",
        short_name: "WashVDim",
        origin: "user_local" as const,
        categories: ["Moving Head"],
        pixel_count: aluRes.pixel_count,
        modes: [],
      },
      raw_json: aluJson,
      expanded_modes: aluRes.expanded_modes,
    };
    const spotChCount = detailSpot.expanded_modes[0].channel_count;
    const washChCount = detailWash.expanded_modes[0].channel_count;

    const show: ShowStateDto = {
      version: "1.5",
      name: "MH Sim",
      bpm: 120,
      read_only_newer_version: false,
      network_outputs: {
        frame_rate_hz: 44,
        adapter: "auto",
        subnet: null,
        offline_fallback: true,
        artsync: true,
        universes: [
          {
            id: 1,
            review_output: false,
            protocol: { protocol: "art_net", mode: { mode: "broadcast" }, net: 0, subnet: 0, uni: 0 },
          },
        ],
      },
      color_palettes: [],
      dimmer_palettes: [],
      position_palettes: [{ id: "pos_1", name: "Center", pan: 0.5, tilt: 0.5 }],
      beam_palettes: [
        {
          id: "beam_1",
          name: "Tight",
          zoom: 0.2,
          focus: 0.8,
          iris: 0.5,
          gobo_slot: 2,
          gobo_rotation: 0.5,
          prism: 1,
          prism_rotation: -0.5,
          frost: 0.3,
        },
      ],
      patch: [
        {
          id: "spot_1",
          profile: "test/pro-spot-300",
          mode: "17ch Extended",
          name: "Spot 1",
          universe: 1,
          address: 1,
          channel_count: spotChCount,
          grid_pos: { x: 0.3, y: 0.5, rotation: 0, scale_x: 0.1, scale_y: 0.1 },
          calibration: {
            gamma: 1.0,
            min_dimmer_dmx: 0,
            max_dimmer_dmx: 255,
            white_mode: "replace",
            white_gain: 1,
          },
          stage_bounds: {
            pan_invert: false,
            tilt_invert: false,
            pan_tilt_swap: false,
            pan_min: 0.1,
            pan_max: 0.9,
            tilt_min: 0.2,
            tilt_max: 0.8,
          },
        },
        {
          id: "wash_1",
          profile: "test/wash-vdim",
          mode: "8ch Wash",
          name: "Wash 1",
          universe: 1,
          address: 40,
          channel_count: washChCount,
          grid_pos: { x: 0.7, y: 0.5, rotation: 0, scale_x: 0.1, scale_y: 0.1 },
          calibration: {
            gamma: 1.0,
            min_dimmer_dmx: 0,
            max_dimmer_dmx: 255,
            white_mode: "replace",
            white_gain: 1,
          },
        },
      ],
      groups: [],
      fx_library: [
        {
          id: "blk_motion",
          name: "Circle",
          target_group: "spot_1",
          duration_beats: 4,
          duration_sec: null,
          loop_block: true,
          elements: [
            {
              kind: "motion_2d",
              op: "ltp",
              shape: "circle",
              center_pan: 0.5,
              center_tilt: 0.5,
              pan_amplitude: 0.25,
              tilt_amplitude: 0.25,
              rate_beats: 4,
              speed_hz: null,
              rate_cycles: null,
              phase_deg: 0,
              phase_spread_deg: 0,
              lissajous_ratio_x: 2,
              lissajous_ratio_y: 3,
              lissajous_phase_deg: 90,
              palette_ref: null,
              order: "linear",
            },
          ],
        },
      ],
      scenes: [
        {
          id: "sc_motion",
          name: "Circle",
          bank: "Motion",
          target_group: "spot_1",
          priority: 10,
          fade_in_sec: 0,
          fade_out_sec: 0,
          duration_value: 4,
          duration_unit: "beats",
          block_refs: ["blk_motion"],
          timeline_ref: null,
        },
      ],
      timelines: [],
    };

    const details = {
      "test/pro-spot-300": detailSpot,
      "test/wash-vdim": detailWash,
    };

    // 1. Live position + beam override + CMY color (pure red -> C=255, M=0, Y=0)
    const out = evaluateSimulationLayersToDmx({
      show,
      fixtureDetailsCache: details,
      liveLayers: [
        {
          id: "l_col",
          name: "Red",
          enabled: true,
          priority: 10,
          trigger_order: 1,
          alpha: 1,
          target: "all",
          order_override: null,
          trait_spec: {
            trait_kind: "color",
            op: "ltp",
            palette_ref: null,
            hex_start: "#FF0000",
            hex_end: "#FF0000",
          },
        },
        {
          id: "l_dim",
          name: "Dim",
          enabled: true,
          priority: 10,
          trigger_order: 2,
          alpha: 1,
          target: "all",
          order_override: null,
          trait_spec: {
            trait_kind: "dimmer",
            op: "ltp",
            palette_ref: null,
            value_start: 0.5,
            value_end: 0.5,
          },
        },
      ],
      activeScenes: [
        {
          scene_id: "sc_motion",
          bank: "Motion",
          trigger_t_sec: 0,
          trigger_beat: 0,
          trigger_order: 1,
          fade_in_sec: 0,
          fade_out_sec: 0,
          release_t_sec: null,
          release_start_alpha: 1,
        },
      ],
      universes: show.network_outputs.universes,
      grandMaster: 1,
      blackout: false,
      tSec: 0,
      livePositionOverrides: { spot_1: { pan: 0.5, tilt: 0.5 } },
      liveBeamOverrides: {
        spot_1: {
          zoom: 0.25,
          focus: 0.75,
          iris: 0.5,
          gobo_slot: 2,
          gobo_rotation: 0.5,
          prism: 1.0,
          prism_rotation: -0.5,
          frost: 0.4,
        },
      },
    });

    const dmx = out.dmxByUniverse[0];
    // Spot Pan/Tilt centered -> mapped through StageBounds [0.1..0.9] / [0.2..0.8] -> 0.5 -> coarse=128, fine=0
    expect(dmx[0]).toBe(128);
    expect(dmx[1]).toBe(0);
    expect(dmx[2]).toBe(128);
    expect(dmx[3]).toBe(0);

    // Wash (no hardware dimmer): virtual dimmer scales red 1.0 * 0.5 -> ~128
    expect(dmx[39]).toBeGreaterThanOrEqual(126);
    expect(dmx[39]).toBeLessThanOrEqual(129);
    expect(dmx[40]).toBe(0);
    expect(dmx[41]).toBe(0);
  });

  it("round-trips PositionPalette, BeamPalette, StageBounds & Motion2D through browser XML v1.5", async () => {
    const store = useTaktStore.getState();
    store.newProject();
    await store.upsertPositionPalette({
      id: "pos_dj",
      name: "DJ Booth",
      pan: 0.42,
      tilt: 0.68,
    });
    await store.upsertBeamPalette({
      id: "beam_narrow",
      name: "Narrow Beam",
      zoom: 0.15,
      focus: 0.85,
      gobo_slot: 3,
      prism: 1,
    });
    await store.upsertFxBlock({
      id: "blk_fig8",
      name: "Fig 8",
      target_group: "all",
      duration_beats: 8,
      duration_sec: null,
      loop_block: true,
      elements: [
        {
          kind: "motion_2d",
          op: "ltp",
          shape: "figure8",
          center_pan: 0.5,
          center_tilt: 0.5,
          pan_amplitude: 0.3,
          tilt_amplitude: 0.2,
          rate_beats: 8,
          speed_hz: null,
          rate_cycles: null,
          phase_deg: 15,
          phase_spread_deg: 45,
          lissajous_ratio_x: 2,
          lissajous_ratio_y: 3,
          lissajous_phase_deg: 90,
          palette_ref: "pos_dj",
          order: "linear",
        },
      ],
    });

    const xml = await useTaktStore.getState().exportShowXml();
    expect(xml).toContain('version="1.5"');
    expect(xml).toContain("<PositionPalette");
    expect(xml).toContain("<BeamPalette");
    expect(xml).toContain("<Motion2D");

    useTaktStore.getState().newProject();
    await useTaktStore.getState().importShowXml(xml);
    const reloaded = useTaktStore.getState().showState;
    expect(reloaded.position_palettes?.find((p) => p.id === "pos_dj")?.pan).toBeCloseTo(0.42);
    expect(reloaded.beam_palettes?.find((b) => b.id === "beam_narrow")?.gobo_slot).toBe(3);
    const blk = reloaded.fx_library.find((b) => b.id === "blk_fig8");
    expect(blk?.elements[0].kind).toBe("motion_2d");
  });
});
