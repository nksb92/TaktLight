import { describe, expect, it } from "vitest";
import { useTaktStore } from "../useTaktStore";

const CANONICAL_RUST_XML = `<?xml version="1.0" encoding="UTF-8"?>
<TaktLightShow version="1.0" name="Rust Exported Show" bpm="126">
  <NetworkOutputs frame_rate_hz="44" adapter="auto" offline_fallback="true" artsync="true">
    <Universe id="1" protocol="artnet" mode="broadcast" net="0" subnet="0" uni="0" />
    <Universe id="2" protocol="sacn" mode="unicast" target_ip="10.0.0.5" sacn_universe="2" priority="120" />
  </NetworkOutputs>
  <Palettes>
    <ColorPalette id="pal_sunset" name="Sunset" hex_start="#FF2200" hex_end="#2200FF" colors="#FF2200,#FFAA00,#2200FF" />
    <DimmerPalette id="dim_half" name="Half" value_start="0.5" value_end="0.5" />
  </Palettes>
  <Patch>
    <FixtureInstance id="fx_001" profile="age/rlcv3_8_segment_tube.json" mode="34ch Pixel Mode" name="Tube 1" universe="1" address="1" channel_count="34">
      <GridPos x="0.25" y="0.5" rotation="90" scale_x="0.3" scale_y="0.05" />
      <Calibration gamma="2.4" min_dimmer_dmx="2" max_dimmer_dmx="250" white_mode="add" white_gain="1.1" />
    </FixtureInstance>
  </Patch>
  <Groups>
    <Group id="grp_1" name="Front" order="center_out">
      <Target ref="fx_001:0..7" />
    </Group>
  </Groups>
  <FxLibrary>
    <FxBlock id="blk_seq" name="Seq Block" target_group="grp_1" duration_beats="6" loop_block="true">
      <SceneSequence playback_mode="bounce">
        <Step scene_id="sc_1" duration_value="2" duration_unit="beats" fade_sec="0.25" />
        <Step scene_id="sc_2" duration_value="1.5" duration_unit="seconds" fade_sec="0" />
      </SceneSequence>
    </FxBlock>
  </FxLibrary>
  <Scenes>
    <Scene id="sc_1" name="Intro" bank="Bank 1" priority="10" fade_in_sec="0.5" fade_out_sec="0.5" duration_value="4" duration_unit="beats">
      <BlockRef ref="blk_seq" />
    </Scene>
  </Scenes>
  <Timelines>
    <Timeline id="tl_1" name="Main Song" duration_sec="12" grid_offset_sec="0.1" loop_timeline="true">
      <TempoMap>
        <Point at_sec="0" bpm="126" />
      </TempoMap>
      <Track id="trk_1" name="FX 1" track_type="effect" target_group="grp_1">
        <Clip ref_block="blk_seq" start_sec="0" duration_sec="4" fade_in_sec="0.2" fade_out_sec="0.2" time_stretch="true" source_duration_sec="3" />
      </Track>
      <Track id="trk_2" name="Music" track_type="music">
        <Clip audio_file="song.wav" start_sec="0" duration_sec="12" fade_in_sec="0" fade_out_sec="0" />
      </Track>
    </Timeline>
  </Timelines>
</TaktLightShow>`;

describe("JS ↔ Rust .takt.xml Parity & Validation", () => {
  it("parses canonical Rust-serialized .takt.xml and round-trips losslessly through JS exportShowXml", async () => {
    await useTaktStore.getState().loadFixtures();
    await useTaktStore.getState().importShowXml(CANONICAL_RUST_XML);

    const show = useTaktStore.getState().showState;
    expect(show.name).toBe("Rust Exported Show");
    expect(show.bpm).toBe(126);
    expect(show.network_outputs.universes).toHaveLength(2);
    expect(show.network_outputs.universes[1].protocol).toMatchObject({
      protocol: "sacn",
      sacn_universe: 2,
      priority: 120,
    });
    expect(show.color_palettes[0].colors).toEqual(["#FF2200", "#FFAA00", "#2200FF"]);
    expect(show.patch[0].calibration.gamma).toBeCloseTo(2.4);
    expect(show.patch[0].calibration.white_mode).toBe("add");
    expect(show.groups[0].order).toBe("center_out");

    const seqBlk = show.fx_library.find((b) => b.id === "blk_seq");
    expect(seqBlk?.elements[0]).toMatchObject({
      kind: "scene_sequence",
      playback_mode: "bounce",
      steps: [
        { scene_id: "sc_1", duration_value: 2, duration_unit: "beats", fade_sec: 0.25 },
        { scene_id: "sc_2", duration_value: 1.5, duration_unit: "seconds", fade_sec: 0 },
      ],
    });
    expect(show.timelines[0].loop_timeline).toBe(true);
    expect(show.timelines[0].tracks[0].clips[0].time_stretch).toBe(true);
    expect(show.timelines[0].tracks[1].clips[0].audio_file).toBe("song.wav");

    // Re-export and re-import to verify lossless JS round-trip
    const reExported = await useTaktStore.getState().exportShowXml();
    await useTaktStore.getState().importShowXml(reExported);
    const show2 = useTaktStore.getState().showState;
    expect(show2.name).toBe("Rust Exported Show");
    expect(show2.patch[0].calibration.gamma).toBeCloseTo(2.4);
    expect(show2.timelines[0].tracks[1].clips[0].audio_file).toBe("song.wav");
  });

  it("rejects malformed XML and missing root elements", async () => {
    await expect(
      useTaktStore.getState().importShowXml("<TaktLightShow><broken"),
    ).rejects.toThrow(/Invalid XML syntax|Missing <TaktLightShow>/i);

    await expect(
      useTaktStore.getState().importShowXml("<OtherRoot />"),
    ).rejects.toThrow(/Missing <TaktLightShow>/i);
  });

  it("round-trips v1.1 clip automation curves, loop regions, and section markers", async () => {
    await useTaktStore.getState().loadFixtures();
    await useTaktStore.getState().importShowXml(CANONICAL_RUST_XML);

    const tl = useTaktStore.getState().showState.timelines[0];
    await useTaktStore.getState().upsertTimeline({
      ...tl,
      loop_region_enabled: true,
      loop_in_sec: 2.0,
      loop_out_sec: 8.0,
      markers: [
        { id: "m1", time_sec: 0, label: "Intro", color: "#38bdf8" },
        { id: "m2", time_sec: 4, label: "Drop", color: "#ef4444" },
      ],
      tracks: tl.tracks.map((tr, idx) =>
        idx !== 0
          ? tr
          : {
              ...tr,
              clips: tr.clips.map((c, cIdx) =>
                cIdx !== 0
                  ? c
                  : {
                      ...c,
                      automation_curves: [
                        {
                          target: "speed",
                          keyframes: [
                            {
                              time_sec: 0,
                              value: 1.0,
                              interpolation: "bezier",
                              out_handle: [0.4, 0.0],
                            },
                            {
                              time_sec: 4,
                              value: 3.5,
                              interpolation: "linear",
                              in_handle: [0.6, 1.0],
                            },
                          ],
                        },
                        {
                          target: "dimmer",
                          keyframes: [
                            { time_sec: 0, value: 0.25, interpolation: "ease_in_out" },
                            { time_sec: 4, value: 1.0, interpolation: "linear" },
                          ],
                        },
                      ],
                    },
              ),
            },
      ),
    });

    const xml = await useTaktStore.getState().exportShowXml();
    expect(xml).toContain('version="1.1"');
    expect(xml).toContain('loop_region_enabled="true"');
    expect(xml).toContain("<Markers>");
    expect(xml).toContain('<AutomationCurve target="speed">');

    await useTaktStore.getState().importShowXml(xml);
    const parsedTl = useTaktStore.getState().showState.timelines[0];
    expect(parsedTl.loop_region_enabled).toBe(true);
    expect(parsedTl.loop_in_sec).toBe(2);
    expect(parsedTl.loop_out_sec).toBe(8);
    expect(parsedTl.markers).toHaveLength(2);
    expect(parsedTl.markers?.[1]).toMatchObject({ label: "Drop", time_sec: 4 });
    const curves = parsedTl.tracks[0].clips[0].automation_curves;
    expect(curves).toHaveLength(2);
    expect(curves?.[0].keyframes[0].out_handle).toEqual([0.4, 0.0]);
    expect(curves?.[0].keyframes[1].in_handle).toEqual([0.6, 1.0]);
  });

  it("round-trips <MidiMappings> in JS browser/simulation XML serializer and parser", async () => {
    await useTaktStore.getState().loadFixtures();
    await useTaktStore.getState().importShowXml(CANONICAL_RUST_XML);

    await useTaktStore.getState().upsertMidiBinding({
      id: "m_gm",
      channel: 0,
      kind: "control_change",
      number: 7,
      target: { type: "grand_master" },
      feedback_enabled: true,
      feedback_on_value: 127,
      feedback_off_value: 0,
    });
    await useTaktStore.getState().upsertMidiBinding({
      id: "m_scene",
      channel: 255,
      kind: "note",
      number: 36,
      target: { type: "scene_trigger", scene_id: "sc_1" },
      feedback_enabled: true,
      feedback_on_value: 120,
      feedback_off_value: 2,
    });
    await useTaktStore.getState().upsertMidiBinding({
      id: "m_spd",
      channel: 1,
      kind: "note",
      number: 42,
      target: { type: "speed_multiplier", multiplier: 2.0 },
      feedback_enabled: false,
      feedback_on_value: 127,
      feedback_off_value: 0,
    });

    const xml = await useTaktStore.getState().exportShowXml();
    expect(xml).toContain('version="1.2"');
    expect(xml).toContain("<MidiMappings>");
    expect(xml).toContain('target_type="scene_trigger"');
    expect(xml).toContain('target_ref="sc_1"');

    await useTaktStore.getState().importShowXml(xml);
    const parsedMappings = useTaktStore.getState().showState.midi_mappings ?? [];
    expect(parsedMappings).toHaveLength(3);
    expect(parsedMappings[0]).toMatchObject({
      id: "m_gm",
      channel: 0,
      kind: "control_change",
      number: 7,
      target: { type: "grand_master" },
    });
    expect(parsedMappings[1]).toMatchObject({
      id: "m_scene",
      channel: 255,
      kind: "note",
      number: 36,
      target: { type: "scene_trigger", scene_id: "sc_1" },
      feedback_on_value: 120,
      feedback_off_value: 2,
    });
    expect(parsedMappings[2]).toMatchObject({
      id: "m_spd",
      channel: 1,
      kind: "note",
      number: 42,
      target: { type: "speed_multiplier", multiplier: 2.0 },
      feedback_enabled: false,
    });
  });

  it("round-trips v1.3 Color tracks, ref_scene clips, palette_override, and AutoTimeline zones/settings", async () => {
    await useTaktStore.getState().loadFixtures();
    const v13Xml = `<?xml version="1.0" encoding="UTF-8"?>
<TaktLightShow version="1.3" name="V13 Parity" bpm="128">
  <NetworkOutputs frame_rate_hz="44" adapter="auto" offline_fallback="true" artsync="true">
    <Universe id="1" protocol="artnet" mode="broadcast" net="0" subnet="0" uni="0" />
  </NetworkOutputs>
  <Palettes>
    <ColorPalette id="pal_sunset" name="Sunset" hex_start="#FF2200" hex_end="#2200FF" colors="#FF2200,#2200FF" />
  </Palettes>
  <Patch>
    <FixtureInstance id="fx_001" profile="age/rlcv3_8_segment_tube.json" mode="34ch Pixel Mode" name="Tube 1" universe="1" address="1" channel_count="34">
      <GridPos x="0.25" y="0.5" rotation="0" scale_x="0.3" scale_y="0.05" />
      <Calibration gamma="2.2" min_dimmer_dmx="0" max_dimmer_dmx="255" white_mode="replace" white_gain="1" />
    </FixtureInstance>
  </Patch>
  <Groups>
    <Group id="grp_1" name="Front" order="linear">
      <Target ref="fx_001:0..7" />
    </Group>
  </Groups>
  <FxLibrary>
    <FxBlock id="blk_1" name="Wash" target_group="grp_1" duration_beats="4" loop_block="true">
      <StaticTrait trait="color" op="ltp" palette_ref="pal_sunset" />
    </FxBlock>
  </FxLibrary>
  <Scenes>
    <Scene id="sc_1" name="Red Bed" bank="Color" priority="10" fade_in_sec="0.2" fade_out_sec="0.2" duration_value="4" duration_unit="beats">
      <BlockRef ref="blk_1" />
    </Scene>
  </Scenes>
  <Timelines>
    <Timeline id="tl_1" name="Song" duration_sec="60" grid_offset_sec="0.12">
      <TempoMap>
        <Tempo at_sec="0" bpm="128" />
      </TempoMap>
      <AutoTimeline seed="42" profile_id="ep_default" excluded_tiers="silence" scope="full" track_mode="replace_generated" beats_per_bar="4" phrase_bars="8" color_underlay="true" role_split="true" markers="true" curves="true" accents="false" accent_density="0.5" snare_accents="false" drop_hits="true">
        <Zone id="z_1" start_sec="0" end_sec="15.12" section="intro" detected_tier="low" />
        <Zone id="z_2" start_sec="15.12" end_sec="30.12" section="build" detected_tier="medium" tier_override="high" user_edited="true" />
      </AutoTimeline>
      <Track id="auto_color" name="Auto Color" track_type="color">
        <Clip ref_scene="sc_1" palette_override="pal_sunset" start_sec="0" duration_sec="7.5" fade_in_sec="0.2" fade_out_sec="0.2" />
      </Track>
    </Timeline>
  </Timelines>
</TaktLightShow>`;

    await useTaktStore.getState().importShowXml(v13Xml);
    const tl = useTaktStore.getState().showState.timelines[0];
    expect(tl.auto_zones).toHaveLength(2);
    expect(tl.auto_zones?.[0]).toMatchObject({
      id: "z_1",
      section: "intro",
      detected_tier: "low",
      user_edited: false,
    });
    expect(tl.auto_zones?.[1]).toMatchObject({
      id: "z_2",
      section: "build",
      detected_tier: "medium",
      tier_override: "high",
      user_edited: true,
    });
    expect(tl.auto_settings).toMatchObject({
      seed: 42,
      profile_id: "ep_default",
      excluded_tiers: ["silence"],
      scope: "full",
      track_mode: "replace_generated",
    });
    expect(tl.tracks[0].track_type).toBe("color");
    expect(tl.tracks[0].clips[0].ref_scene).toBe("sc_1");
    expect(tl.tracks[0].clips[0].palette_override).toBe("pal_sunset");

    const exported = await useTaktStore.getState().exportShowXml();
    expect(exported).toContain('version="1.3"');
    expect(exported).toContain("<AutoTimeline");
    expect(exported).toContain('track_type="color"');
    expect(exported).toContain('ref_scene="sc_1"');
    expect(exported).toContain('palette_override="pal_sunset"');

    await useTaktStore.getState().importShowXml(exported);
    const tl2 = useTaktStore.getState().showState.timelines[0];
    expect(tl2.auto_zones).toEqual(tl.auto_zones);
    expect(tl2.auto_settings).toEqual(tl.auto_settings);
    expect(tl2.tracks[0].track_type).toBe("color");
    expect(tl2.tracks[0].clips[0].ref_scene).toBe("sc_1");
    expect(tl2.tracks[0].clips[0].palette_override).toBe("pal_sunset");
  });

  it("round-trips all 11 SectionKind values, Song vocabulary, and Track height_px clamping", async () => {
    await useTaktStore.getState().loadFixtures();
    await useTaktStore.getState().importShowXml(CANONICAL_RUST_XML);

    const tl = useTaktStore.getState().showState.timelines[0];
    const allSections = [
      "intro",
      "verse",
      "pre_chorus",
      "chorus",
      "build",
      "fill",
      "drop",
      "breakdown",
      "bridge",
      "solo",
      "outro",
    ] as const;

    await useTaktStore.getState().upsertTimeline({
      ...tl,
      auto_settings: {
        profile_id: null,
        seed: 7,
        excluded_tiers: [],
        scope: "full",
        track_mode: "replace_generated",
        beats_per_bar: 4,
        phrase_bars: 8,
        color_underlay: true,
        role_split: true,
        generate_markers: true,
        automation_curves: true,
        accents_enabled: false,
        accent_density: 0.5,
        snare_accents: false,
        drop_hits: true,
        vocabulary: "song",
      },
      auto_zones: allSections.map((section, idx) => ({
        id: `z_${idx + 1}`,
        start_sec: idx * 2,
        end_sec: (idx + 1) * 2,
        section,
        detected_tier: "medium" as const,
        tier_override: null,
        user_edited: true,
      })),
      tracks: tl.tracks.map((tr, idx) =>
        idx === 0 ? { ...tr, height_px: 128 } : tr,
      ),
    });

    const xml = await useTaktStore.getState().exportShowXml();
    expect(xml).toContain('vocabulary="song"');
    expect(xml).toContain('height_px="128"');
    for (const sec of allSections) {
      expect(xml).toContain(`section="${sec}"`);
    }

    await useTaktStore.getState().importShowXml(xml);
    const parsed = useTaktStore.getState().showState.timelines[0];
    expect(parsed.auto_settings?.vocabulary).toBe("song");
    expect(parsed.auto_zones?.map((z) => z.section)).toEqual([...allSections]);
    expect(parsed.tracks[0].height_px).toBe(128);
    expect(parsed.tracks[1].height_px).toBeUndefined();
  });

  it("round-trips v1.4 USB-DMX universes (enttec_pro Port 1/2 & open_dmx) and rejects invalid usb_dmx attributes", async () => {
    await useTaktStore.getState().loadFixtures();
    await useTaktStore.getState().importShowXml(CANONICAL_RUST_XML);

    await useTaktStore.getState().configureUniverse({
      id: 1,
      protocol: {
        protocol: "usb_dmx",
        profile: "enttec_pro",
        device_serial: "EN123456",
        port_name: "COM4",
        port_index: 1,
      },
    });
    await useTaktStore.getState().configureUniverse({
      id: 2,
      protocol: {
        protocol: "usb_dmx",
        profile: "enttec_pro",
        device_serial: "EN123456",
        port_name: "COM4",
        port_index: 2,
      },
    });
    await useTaktStore.getState().configureUniverse({
      id: 3,
      protocol: {
        protocol: "usb_dmx",
        profile: "open_dmx",
        device_serial: null,
        port_name: "/dev/ttyUSB0",
        port_index: 1,
      },
    });

    const xml = await useTaktStore.getState().exportShowXml();
    expect(xml).toContain('version="1.4"');
    expect(xml).toContain('protocol="usb_dmx"');
    expect(xml).toContain('usb_output="2"');
    expect(xml).not.toContain('usb_output="1"');

    await useTaktStore.getState().newProject();
    await useTaktStore.getState().importShowXml(xml);
    expect(useTaktStore.getState().universes).toHaveLength(3);
    expect(useTaktStore.getState().universes[0].protocol).toEqual({
      protocol: "usb_dmx",
      profile: "enttec_pro",
      device_serial: "EN123456",
      port_name: "COM4",
      port_index: 1,
    });
    expect(useTaktStore.getState().universes[1].protocol).toEqual({
      protocol: "usb_dmx",
      profile: "enttec_pro",
      device_serial: "EN123456",
      port_name: "COM4",
      port_index: 2,
    });
    expect(useTaktStore.getState().universes[2].protocol).toEqual({
      protocol: "usb_dmx",
      profile: "open_dmx",
      device_serial: null,
      port_name: "/dev/ttyUSB0",
      port_index: 1,
    });

    await expect(
      useTaktStore
        .getState()
        .importShowXml(
          `<TaktLightShow version="1.4" name="Bad" bpm="120"><NetworkOutputs><Universe id="1" protocol="usb_dmx" mode="open_dmx" usb_output="2"/></NetworkOutputs></TaktLightShow>`,
        ),
    ).rejects.toThrow(/Open DMX universe 1 only supports single output port 1/);
  });
});
