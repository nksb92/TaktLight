import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TimelineRightInspector } from "../../components/TimelineRightInspector";
import { useTaktStore } from "../../store/useTaktStore";
import { evaluateSimulationLayersToDmx } from "../mixerLogic";
import type { FixtureDetail } from "../oflBuilder";
import type { ShowStateDto } from "../patchLogic";

const SIMPLE_RGB_FIXTURE: FixtureDetail = {
  summary: {
    id: "user/rgb.json",
    name: "RGB Par",
    short_name: "RGB",
    origin: "user_local",
    categories: ["Color Changer"],
    pixel_count: 1,
    modes: [{ name: "4ch", short_name: "4ch", channel_count: 4, cell_count: 1 }],
  },
  raw_json: "{}",
  expanded_modes: [
    {
      name: "4ch",
      short_name: "4ch",
      channel_count: 4,
      cells: [{ cell_index: 0, pixel_key: "1", grid_xyz: [0, 0, 0], local_uv: [0, 0] }],
      channels: [
        {
          dmx_offset: 0,
          channel_number: 1,
          name: "Dimmer",
          default_value: 0,
          target: { scope: "fixture" },
          role: { kind: "intensity" },
          fine_channel_offset: null,
        },
        {
          dmx_offset: 1,
          channel_number: 2,
          name: "Red",
          default_value: 0,
          target: { scope: "cell", cell_index: 0, pixel_key: "1" },
          role: { kind: "color_intensity", color: "Red" },
          fine_channel_offset: null,
        },
        {
          dmx_offset: 2,
          channel_number: 3,
          name: "Green",
          default_value: 0,
          target: { scope: "cell", cell_index: 0, pixel_key: "1" },
          role: { kind: "color_intensity", color: "Green" },
          fine_channel_offset: null,
        },
        {
          dmx_offset: 3,
          channel_number: 4,
          name: "Blue",
          default_value: 0,
          target: { scope: "cell", cell_index: 0, pixel_key: "1" },
          role: { kind: "color_intensity", color: "Blue" },
          fine_channel_offset: null,
        },
      ],
    },
  ],
};

function makeBaseShow(): ShowStateDto {
  return {
    version: "1.3",
    name: "Primitives",
    bpm: 120,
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
          protocol: {
            protocol: "art_net",
            mode: { mode: "broadcast" },
            net: 0,
            subnet: 0,
            uni: 0,
          },
        },
      ],
    },
    color_palettes: [
      { id: "pal_red", name: "Red", hex_start: "#FF0000", hex_end: "#FF0000", colors: ["#FF0000", "#FF0000"] },
      { id: "pal_blue", name: "Blue", hex_start: "#0000FF", hex_end: "#0000FF", colors: ["#0000FF", "#0000FF"] },
    ],
    dimmer_palettes: [],
    patch: [
      {
        id: "fx_1",
        profile: "user/rgb.json",
        mode: "4ch",
        name: "Par 1",
        universe: 1,
        address: 1,
        channel_count: 4,
        grid_pos: { x: 0.25, y: 0.5, rotation: 0, scale_x: 0.1, scale_y: 0.1 },
        calibration: { gamma: 2.2, min_dimmer_dmx: 0, max_dimmer_dmx: 255, white_mode: "replace", white_gain: 1 },
      },
      {
        id: "fx_2",
        profile: "user/rgb.json",
        mode: "4ch",
        name: "Par 2",
        universe: 1,
        address: 5,
        channel_count: 4,
        grid_pos: { x: 0.75, y: 0.5, rotation: 0, scale_x: 0.1, scale_y: 0.1 },
        calibration: { gamma: 2.2, min_dimmer_dmx: 0, max_dimmer_dmx: 255, white_mode: "replace", white_gain: 1 },
      },
    ],
    groups: [
      { id: "grp_1", name: "Par 1", order: "linear", targets: ["fx_1"] },
      { id: "grp_2", name: "Par 2", order: "linear", targets: ["fx_2"] },
    ],
    fx_library: [],
    scenes: [],
    timelines: [],
    read_only_newer_version: false,
  };
}

describe("Drop 3 Phase 3: Engine Primitives (TS Simulation & Inspector)", () => {
  const cache: Record<string, FixtureDetail> = { "user/rgb.json": SIMPLE_RGB_FIXTURE };

  it("folds ref_scene clips with track -> scene -> block target precedence", () => {
    const show = makeBaseShow();
    show.fx_library = [
      {
        id: "blk_dim",
        name: "Dim",
        target_group: "grp_2",
        duration_beats: 4,
        loop_block: true,
        elements: [{ kind: "static_trait", trait: "dimmer", op: "ltp", palette_ref: null, value_start: 1, value_end: 1, order: null }],
      },
      {
        id: "blk_red",
        name: "Red",
        target_group: null,
        duration_beats: 4,
        loop_block: true,
        elements: [{ kind: "static_trait", trait: "color", op: "ltp", palette_ref: "pal_red", value_start: null, value_end: null, order: null }],
      },
    ];
    show.scenes = [
      {
        id: "sc_dual",
        name: "Dual",
        bank: "FX",
        target_group: "grp_1",
        priority: 10,
        fade_in_sec: 0,
        fade_out_sec: 0,
        duration_value: 4,
        duration_unit: "beats",
        block_refs: ["blk_dim", "blk_red"],
      },
    ];
    show.timelines = [
      {
        id: "tl_1",
        name: "TL",
        duration_sec: 10,
        grid_offset_sec: 0,
        tempo_map: [],
        audio_track: null,
        tracks: [
          {
            id: "tr_1",
            name: "FX",
            track_type: "effect",
            target_group: null,
            clips: [{ ref_scene: "sc_dual", ref_block: null, start_sec: 0, duration_sec: 4, fade_in_sec: 0, fade_out_sec: 0, inline_fx: [] }],
          },
        ],
      },
    ];

    const out = evaluateSimulationLayersToDmx({
      show,
      fixtureDetailsCache: cache,
      liveLayers: [],
      activeScenes: [],
      timelineState: {
        activeTimelineId: "tl_1",
        playing: false,
        playheadSec: 1.0,
        startAnchorTSec: 0,
        latencyOffsetMs: 0,
      },
      universes: show.network_outputs.universes,
      grandMaster: 1,
      blackout: false,
      tSec: 1.0,
    });
    expect(out.dmxByUniverse[0][1]).toBeGreaterThan(200);
    expect(out.dmxByUniverse[0][5]).toBe(0);
  });

  it("applies palette_override to palette_ref elements without touching inline hex", () => {
    const show = makeBaseShow();
    show.fx_library = [
      {
        id: "blk_pal",
        name: "Pal",
        target_group: "grp_1",
        duration_beats: 4,
        loop_block: true,
        elements: [
          { kind: "static_trait", trait: "dimmer", op: "ltp", palette_ref: null, value_start: 1, value_end: 1, order: null },
          { kind: "static_trait", trait: "color", op: "ltp", palette_ref: "pal_red", value_start: null, value_end: null, order: null },
        ],
      },
      {
        id: "blk_hex",
        name: "Hex",
        target_group: "grp_2",
        duration_beats: 4,
        loop_block: true,
        elements: [
          { kind: "static_trait", trait: "dimmer", op: "ltp", palette_ref: null, value_start: 1, value_end: 1, order: null },
          { kind: "static_trait", trait: "color", op: "ltp", palette_ref: null, value_start: null, value_end: null, hex_start: "#FF0000", hex_end: "#FF0000", order: null },
        ],
      },
    ];
    show.timelines = [
      {
        id: "tl_1",
        name: "TL",
        duration_sec: 10,
        grid_offset_sec: 0,
        tempo_map: [],
        audio_track: null,
        tracks: [
          {
            id: "tr_1",
            name: "Pal",
            track_type: "effect",
            target_group: null,
            clips: [{ ref_block: "blk_pal", palette_override: "pal_blue", start_sec: 0, duration_sec: 4, fade_in_sec: 0, fade_out_sec: 0, inline_fx: [] }],
          },
          {
            id: "tr_2",
            name: "Hex",
            track_type: "effect",
            target_group: null,
            clips: [{ ref_block: "blk_hex", palette_override: "pal_blue", start_sec: 0, duration_sec: 4, fade_in_sec: 0, fade_out_sec: 0, inline_fx: [] }],
          },
        ],
      },
    ];

    const out = evaluateSimulationLayersToDmx({
      show,
      fixtureDetailsCache: cache,
      liveLayers: [],
      activeScenes: [],
      timelineState: {
        activeTimelineId: "tl_1",
        playing: false,
        playheadSec: 1.0,
        startAnchorTSec: 0,
        latencyOffsetMs: 0,
      },
      universes: show.network_outputs.universes,
      grandMaster: 1,
      blackout: false,
      tSec: 1.0,
    });
    expect(out.dmxByUniverse[0][1]).toBe(0);
    expect(out.dmxByUniverse[0][3]).toBeGreaterThan(200);
    expect(out.dmxByUniverse[0][5]).toBeGreaterThan(200);
    expect(out.dmxByUniverse[0][7]).toBe(0);
  });

  it("evaluates Color track below FX even when listed last and strips dimmer only for FX-touched fixtures", () => {
    const show = makeBaseShow();
    show.fx_library = [
      {
        id: "blk_col",
        name: "Col Bed",
        target_group: "all",
        duration_beats: 4,
        loop_block: true,
        elements: [
          { kind: "static_trait", trait: "dimmer", op: "htp", palette_ref: null, value_start: 1, value_end: 1, order: null },
          { kind: "static_trait", trait: "color", op: "ltp", palette_ref: "pal_red", value_start: null, value_end: null, order: null },
        ],
      },
      {
        id: "blk_fx_dim",
        name: "FX Dim 20%",
        target_group: "grp_2",
        duration_beats: 4,
        loop_block: true,
        elements: [
          { kind: "static_trait", trait: "dimmer", op: "htp", palette_ref: null, value_start: 0.2, value_end: 0.2, order: null },
        ],
      },
    ];
    show.timelines = [
      {
        id: "tl_1",
        name: "TL",
        duration_sec: 10,
        grid_offset_sec: 0,
        tempo_map: [],
        audio_track: null,
        tracks: [
          {
            id: "tr_fx",
            name: "FX",
            track_type: "effect",
            target_group: null,
            clips: [{ ref_block: "blk_fx_dim", start_sec: 4, duration_sec: 4, fade_in_sec: 0, fade_out_sec: 0, inline_fx: [] }],
          },
          {
            id: "tr_col",
            name: "Color",
            track_type: "color",
            target_group: null,
            clips: [{ ref_block: "blk_col", start_sec: 0, duration_sec: 8, fade_in_sec: 0, fade_out_sec: 0, inline_fx: [] }],
          },
        ],
      },
    ];

    const out = evaluateSimulationLayersToDmx({
      show,
      fixtureDetailsCache: cache,
      liveLayers: [],
      activeScenes: [],
      timelineState: {
        activeTimelineId: "tl_1",
        playing: false,
        playheadSec: 5.0,
        startAnchorTSec: 0,
        latencyOffsetMs: 0,
      },
      universes: show.network_outputs.universes,
      grandMaster: 1,
      blackout: false,
      tSec: 5.0,
    });
    // Par 1 untouched by FX dimmer -> retains Color bed dimmer (MasterDimmer ch 1 = idx 0 > 230)
    expect(out.dmxByUniverse[0][0]).toBeGreaterThan(230);
    // Par 2 touched by FX dimmer 0.2 -> Color bed dimmer stripped (MasterDimmer ch 5 = idx 4 dimmed < 160)
    expect(out.dmxByUniverse[0][4]).toBeGreaterThan(0);
    expect(out.dmxByUniverse[0][4]).toBeLessThan(160);
  });

  it("TimelineRightInspector edits ref_scene and palette_override and clears stale dual refs", async () => {
    await useTaktStore.getState().loadFixtures();
    const base = makeBaseShow();
    base.fx_library = [
      { id: "blk_1", name: "Block 1", target_group: "all", duration_beats: 4, loop_block: true, elements: [] },
    ];
    base.scenes = [
      { id: "sc_1", name: "Scene 1", bank: "FX", target_group: "all", priority: 10, fade_in_sec: 0, fade_out_sec: 0, block_refs: ["blk_1"] },
    ];
    base.timelines = [
      {
        id: "tl_insp",
        name: "Insp TL",
        duration_sec: 32,
        grid_offset_sec: 0,
        tempo_map: [{ at_sec: 0, bpm: 120 }],
        audio_track: null,
        tracks: [
          {
            id: "tr_1",
            name: "FX",
            track_type: "effect",
            target_group: null,
            clips: [{ ref_block: "blk_1", start_sec: 0, duration_sec: 4, fade_in_sec: 0, fade_out_sec: 0, inline_fx: [] }],
          },
        ],
      },
    ];
    useTaktStore.setState({
      showState: base,
      selectedTimelineClip: { trackId: "tr_1", clipIndex: 0 },
    });

    render(<TimelineRightInspector timelineId="tl_insp" />);
    const sourceSelect = screen.getByLabelText("Selected Clip Source Mode");
    fireEvent.change(sourceSelect, { target: { value: "scene" } });

    let clip = useTaktStore.getState().showState.timelines[0].tracks[0].clips[0];
    expect(clip.ref_scene).toBe("sc_1");
    expect(clip.ref_block).toBeNull();

    const palSelect = screen.getByLabelText("Selected Clip Palette Override");
    fireEvent.change(palSelect, { target: { value: "pal_blue" } });
    clip = useTaktStore.getState().showState.timelines[0].tracks[0].clips[0];
    expect(clip.palette_override).toBe("pal_blue");
  });
});
