import {
type EnergyProfileDef
} from "../lib/liveControlLogic";
import {
type AutoTimelineSettingsDef,
DEFAULT_AUTO_TIMELINE_SETTINGS,
type FxElementDef
} from "../lib/mixerLogic";
import {
isDefaultStageBounds
} from "../lib/movingHeadLogic";
import {
ShowStateDto
} from "../lib/patchLogic";

export function serializeShowXmlLocally(show: ShowStateDto): string {
  const esc = (s: string | null | undefined) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const uniLines = show.network_outputs.universes
    .map((u) => {
      if (u.protocol.protocol === "art_net") {
        const mode = u.protocol.mode.mode;
        const target =
          u.protocol.mode.mode === "unicast"
            ? ` target_ip="${esc(u.protocol.mode.target_ip)}"`
            : "";
        return `    <Universe id="${u.id}" protocol="artnet" mode="${mode}"${target} net="${u.protocol.net}" subnet="${u.protocol.subnet}" uni="${u.protocol.uni}" />`;
      }
      if (u.protocol.protocol === "sacn") {
        const mode = u.protocol.mode.mode;
        const target =
          u.protocol.mode.mode === "unicast"
            ? ` target_ip="${esc(u.protocol.mode.target_ip)}"`
            : "";
        return `    <Universe id="${u.id}" protocol="sacn" mode="${mode}"${target} sacn_universe="${u.protocol.sacn_universe}" priority="${u.protocol.priority}" />`;
      }
      const serialAttr = u.protocol.device_serial
        ? ` usb_serial="${esc(u.protocol.device_serial)}"`
        : "";
      const portAttr = u.protocol.port_name
        ? ` usb_port="${esc(u.protocol.port_name)}"`
        : "";
      const outputAttr =
        (u.protocol.port_index ?? 1) === 2 ? ` usb_output="2"` : "";
      return `    <Universe id="${u.id}" protocol="usb_dmx" mode="${u.protocol.profile}"${serialAttr}${portAttr}${outputAttr} />`;
    })
    .join("\n");

  const paletteLines = [
    ...show.color_palettes.map((p) => {
      const cols =
        p.colors && p.colors.length >= 2
          ? ` colors="${esc(p.colors.join(","))}"`
          : "";
      return `    <ColorPalette id="${esc(p.id)}" name="${esc(p.name)}" hex_start="${esc(p.hex_start)}" hex_end="${esc(p.hex_end)}"${cols} />`;
    }),
    ...show.dimmer_palettes.map(
      (d) =>
        `    <DimmerPalette id="${esc(d.id)}" name="${esc(d.name)}" value_start="${d.value_start}" value_end="${d.value_end}" />`,
    ),
    ...(show.position_palettes ?? []).map((p) => {
      const fanAttrs = [
        p.pan_fan && Math.abs(p.pan_fan) > 1e-6 ? ` pan_fan="${p.pan_fan}"` : "",
        p.tilt_fan && Math.abs(p.tilt_fan) > 1e-6 ? ` tilt_fan="${p.tilt_fan}"` : "",
      ].join("");
      const ovEntries = Object.entries(p.fixture_overrides ?? {}).sort(([a], [b]) =>
        a.localeCompare(b),
      );
      if (ovEntries.length === 0) {
        return `    <PositionPalette id="${esc(p.id)}" name="${esc(p.name)}" pan="${p.pan}" tilt="${p.tilt}"${fanAttrs} />`;
      }
      const ovLines = ovEntries
        .map(
          ([fid, ov]) =>
            `      <FixtureOverride fixture_id="${esc(fid)}" pan="${ov.pan}" tilt="${ov.tilt}" />`,
        )
        .join("\n");
      return `    <PositionPalette id="${esc(p.id)}" name="${esc(p.name)}" pan="${p.pan}" tilt="${p.tilt}"${fanAttrs}>\n${ovLines}\n    </PositionPalette>`;
    }),
    ...(show.beam_palettes ?? []).map((b) => {
      const attrs = [
        `id="${esc(b.id)}"`,
        `name="${esc(b.name)}"`,
        b.zoom != null ? `zoom="${b.zoom}"` : "",
        b.focus != null ? `focus="${b.focus}"` : "",
        b.iris != null ? `iris="${b.iris}"` : "",
        b.gobo_slot != null ? `gobo_slot="${b.gobo_slot}"` : "",
        b.gobo_rotation != null ? `gobo_rotation="${b.gobo_rotation}"` : "",
        b.prism != null ? `prism="${b.prism}"` : "",
        b.prism_rotation != null ? `prism_rotation="${b.prism_rotation}"` : "",
        b.frost != null ? `frost="${b.frost}"` : "",
      ].filter(Boolean);
      return `    <BeamPalette ${attrs.join(" ")} />`;
    }),
  ].join("\n");

  const patchLines = show.patch
    .map((fx) => {
      const boundsLine =
        fx.stage_bounds && !isDefaultStageBounds(fx.stage_bounds)
          ? `\n      <StageBounds pan_invert="${fx.stage_bounds.pan_invert}" tilt_invert="${fx.stage_bounds.tilt_invert}" pan_tilt_swap="${fx.stage_bounds.pan_tilt_swap}" pan_min="${fx.stage_bounds.pan_min}" pan_max="${fx.stage_bounds.pan_max}" tilt_min="${fx.stage_bounds.tilt_min}" tilt_max="${fx.stage_bounds.tilt_max}" />`
          : "";
      return `    <FixtureInstance id="${esc(fx.id)}" profile="${esc(fx.profile)}" mode="${esc(fx.mode)}" name="${esc(fx.name)}" universe="${fx.universe}" address="${fx.address}" channel_count="${fx.channel_count}"${fx.role ? ` role="${esc(fx.role)}"` : ""}>
      <GridPos x="${fx.grid_pos.x}" y="${fx.grid_pos.y}" rotation="${fx.grid_pos.rotation}" scale_x="${fx.grid_pos.scale_x}" scale_y="${fx.grid_pos.scale_y}" />
      <Calibration gamma="${fx.calibration.gamma}" min_dimmer_dmx="${fx.calibration.min_dimmer_dmx}" max_dimmer_dmx="${fx.calibration.max_dimmer_dmx}" white_mode="${fx.calibration.white_mode}" white_gain="${fx.calibration.white_gain}" />${boundsLine}
    </FixtureInstance>`;
    })
    .join("\n");

  const groupLines = show.groups
    .map((g) => {
      const targetLines = g.targets
        .map((t) => `      <Target ref="${esc(t)}" />`)
        .join("\n");
      return `    <Group id="${esc(g.id)}" name="${esc(g.name)}" order="${esc(g.order)}">\n${targetLines}\n    </Group>`;
    })
    .join("\n");

  const serializeFxElementsXml = (
    elements: FxElementDef[],
    indent: string,
    escFn: (s: string) => string,
  ): string =>
    elements
      .map((el) => {
        if (el.kind === "static_trait") {
          const tg = el.target_group ? ` target_group="${escFn(el.target_group)}"` : "";
          const pr = el.palette_ref ? ` palette_ref="${escFn(el.palette_ref)}"` : "";
          const vs = el.value_start !== null ? ` value_start="${el.value_start}"` : "";
          const ve = el.value_end !== null ? ` value_end="${el.value_end}"` : "";
          const hs = el.hex_start ? ` hex_start="${escFn(el.hex_start)}"` : "";
          const he = el.hex_end ? ` hex_end="${escFn(el.hex_end)}"` : "";
          const sm = el.shutter_mode ? ` shutter_mode="${escFn(el.shutter_mode)}"` : "";
          const ord = el.order ? ` order="${escFn(el.order)}"` : "";
          return `${indent}<StaticTrait trait="${escFn(el.trait)}" op="${escFn(el.op)}"${tg}${pr}${vs}${ve}${hs}${he}${sm}${ord} />`;
        }
        if (el.kind === "curve_1d") {
          const rb = el.rate_beats !== null ? ` rate_beats="${el.rate_beats}"` : "";
          const sh = el.speed_hz !== null ? ` speed_hz="${el.speed_hz}"` : "";
          const rc = el.rate_cycles != null ? ` rate_cycles="${el.rate_cycles}"` : "";
          const pd = el.phase_deg ? ` phase_deg="${el.phase_deg}"` : "";
          const dy = el.duty !== null ? ` duty="${el.duty}"` : "";
          const gs = el.grayscale ? ` grayscale="true"` : "";
          const cw = el.color_width !== undefined && el.color_width !== 1 ? ` color_width="${el.color_width}"` : "";
          const gr = el.gradient !== undefined && el.gradient !== 1 ? ` gradient="${el.gradient}"` : "";
          const ang = el.angle_deg ? ` angle_deg="${el.angle_deg}"` : "";
          const tagAttr = el.fx_kind_tag ? ` fx_kind_tag="${escFn(el.fx_kind_tag)}"` : "";
          const ic = el.inline_colors && el.inline_colors.length > 0 ? ` inline_colors="${escFn(el.inline_colors.join(","))}"` : "";
          const vs = el.value_stops && el.value_stops.length > 0 ? ` value_stops="${el.value_stops.join(",")}"` : "";
          const pr = el.palette_ref ? ` palette_ref="${escFn(el.palette_ref)}"` : "";
          const ord = el.order ? ` order="${escFn(el.order)}"` : "";
          return `${indent}<Curve1D trait="${escFn(el.trait)}" op="${escFn(el.op)}" waveform="${escFn(el.waveform)}" amplitude="${el.amplitude}" offset="${el.offset}"${rb}${sh}${rc}${pd} phase_spread_deg="${el.phase_spread_deg}"${dy}${gs}${cw}${gr}${ang}${tagAttr}${ic}${vs}${pr}${ord} />`;
        }
        if (el.kind === "step_chase") {
          const sb = el.step_beats !== null ? ` step_beats="${el.step_beats}"` : "";
          const sh = el.speed_hz !== null ? ` speed_hz="${el.speed_hz}"` : "";
          const rc = el.rate_cycles != null ? ` rate_cycles="${el.rate_cycles}"` : "";
          const ow = el.one_way === false ? ` one_way="false"` : "";
          const px = el.pixels_on != null ? ` pixels_on="${el.pixels_on}"` : "";
          const ar = el.active_ratio !== null ? ` active_ratio="${el.active_ratio}"` : "";
          const pr = el.palette_ref ? ` palette_ref="${escFn(el.palette_ref)}"` : "";
          const cc = el.chase_color_hex ? ` chase_color="${escFn(el.chase_color_hex)}"` : "";
          const bc = el.bg_color_hex ? ` bg_color="${escFn(el.bg_color_hex)}"` : "";
          const ccs =
            el.chase_colors && el.chase_colors.length > 0
              ? ` chase_colors="${escFn(el.chase_colors.join(","))}"`
              : "";
          const cm = el.color_mode ? ` color_mode="${escFn(el.color_mode)}"` : "";
          const lf = el.lead_fade != null ? ` lead_fade="${el.lead_fade}"` : "";
          const tf = el.tail_fade != null ? ` tail_fade="${el.tail_fade}"` : "";
          const ord = el.order ? ` order="${escFn(el.order)}"` : "";
          return `${indent}<StepChase trait="${escFn(el.trait)}" op="${escFn(el.op)}"${sb}${sh}${rc}${ow}${px}${ar} fade="${el.fade}" amplitude="${el.amplitude}"${pr}${cc}${bc}${ccs}${cm}${lf}${tf}${ord} />`;
        }
        if (el.kind === "scene_sequence") {
          const pm = el.playback_mode ? ` playback_mode="${escFn(el.playback_mode)}"` : "";
          const rn = el.random_next_scene ? ` random_next_scene="true"` : "";
          const cm = el.clear_color_mix_on_go
            ? ` clear_color_mix_on_go="true"`
            : "";
          if (el.steps.length === 0) {
            return `${indent}<SceneSequence${pm}${rn}${cm} />`;
          }
          const stepLines = el.steps
            .map((st) => {
              const noteAttr = st.note?.trim()
                ? ` note="${escFn(st.note.trim())}"`
                : "";
              return `${indent}  <Step scene_id="${escFn(st.scene_id)}" duration_value="${st.duration_value}" duration_unit="${escFn(st.duration_unit)}" fade_sec="${st.fade_sec}"${noteAttr} />`;
            })
            .join("\n");
          return `${indent}<SceneSequence${pm}${rn}${cm}>\n${stepLines}\n${indent}</SceneSequence>`;
        }
        if (el.kind === "motion_2d") {
          const rb = el.rate_beats !== null ? ` rate_beats="${el.rate_beats}"` : "";
          const sh = el.speed_hz !== null ? ` speed_hz="${el.speed_hz}"` : "";
          const rc = el.rate_cycles != null ? ` rate_cycles="${el.rate_cycles}"` : "";
          const pd = el.phase_deg ? ` phase_deg="${el.phase_deg}"` : "";
          const pr = el.palette_ref ? ` palette_ref="${escFn(el.palette_ref)}"` : "";
          const ord = el.order ? ` order="${escFn(el.order)}"` : "";
          return `${indent}<Motion2D op="${escFn(el.op)}" shape="${escFn(el.shape)}" center_pan="${el.center_pan}" center_tilt="${el.center_tilt}" pan_amplitude="${el.pan_amplitude}" tilt_amplitude="${el.tilt_amplitude}"${rb}${sh}${rc}${pd} phase_spread_deg="${el.phase_spread_deg}" lissajous_ratio_x="${el.lissajous_ratio_x ?? 2}" lissajous_ratio_y="${el.lissajous_ratio_y ?? 3}" lissajous_phase_deg="${el.lissajous_phase_deg ?? 90}"${pr}${ord} />`;
        }
        if (el.kind === "strobe") {
          const md = el.mode ? ` mode="${escFn(el.mode)}"` : "";
          const hw = el.hardware_shutter ? ` hardware_shutter="true"` : "";
          const rh = el.rate_hz != null ? ` rate_hz="${el.rate_hz}"` : "";
          const rb = el.rate_beats != null ? ` rate_beats="${el.rate_beats}"` : "";
          const dy = el.duty != null ? ` duty="${el.duty}"` : "";
          const amp = el.amplitude != null ? ` amplitude="${el.amplitude}"` : "";
          const fc = el.flash_color_hex ? ` flash_color="${escFn(el.flash_color_hex)}"` : "";
          const ord = el.order ? ` order="${escFn(el.order)}"` : "";
          return `${indent}<Strobe op="${escFn(el.op)}"${md}${hw}${rh}${rb}${dy}${amp}${fc}${ord} />`;
        }
        if (el.kind === "audio_meter") {
          const src = el.source ? ` source="${escFn(el.source)}"` : "";
          const cm = el.color_mode ? ` color_mode="${escFn(el.color_mode)}"` : "";
          const ch = el.color_hex ? ` color_hex="${escFn(el.color_hex)}"` : "";
          const pr = el.palette_ref ? ` palette_ref="${escFn(el.palette_ref)}"` : "";
          const sn = el.sensitivity != null ? ` sensitivity="${el.sensitivity}"` : "";
          const ph = el.peak_hold === false ? ` peak_hold="false"` : "";
          const sp = el.studio_preview ? ` studio_preview="true"` : "";
          const ord = el.order ? ` order="${escFn(el.order)}"` : "";
          return `${indent}<AudioMeter op="${escFn(el.op)}"${src}${cm}${ch}${pr}${sn}${ph}${sp}${ord} />`;
        }
        if (el.kind === "step_phaser") {
          const rb = el.rate_beats != null ? ` rate_beats="${el.rate_beats}"` : "";
          const sh = el.speed_hz != null ? ` speed_hz="${el.speed_hz}"` : "";
          const rc = el.rate_cycles != null ? ` rate_cycles="${el.rate_cycles}"` : "";
          const pd = el.phase_deg ? ` phase_deg="${el.phase_deg}"` : "";
          const ps = el.phase_spread_deg ? ` phase_spread_deg="${el.phase_spread_deg}"` : "";
          const ord = el.order ? ` order="${escFn(el.order)}"` : "";
          const stepLines = el.steps
            .map((s) => {
              const dm = s.dimmer != null ? ` dimmer="${s.dimmer}"` : "";
              const co = s.color ? ` color="${escFn(s.color)}"` : "";
              const pn = s.pan != null ? ` pan="${s.pan}"` : "";
              const tl = s.tilt != null ? ` tilt="${s.tilt}"` : "";
              const pp = s.position_palette_ref ? ` position_palette_ref="${escFn(s.position_palette_ref)}"` : "";
              const zm = s.zoom != null ? ` zoom="${s.zoom}"` : "";
              const fc = s.focus != null ? ` focus="${s.focus}"` : "";
              const sm = s.shutter_mode ? ` shutter_mode="${escFn(s.shutter_mode)}"` : "";
              const shz = s.shutter_hz != null ? ` shutter_hz="${s.shutter_hz}"` : "";
              return `${indent}  <PhaserStep width="${s.width}" hold="${s.hold}" transition="${escFn(s.transition)}"${dm}${co}${pn}${tl}${pp}${zm}${fc}${sm}${shz} />`;
            })
            .join("\n");
          return `${indent}<StepPhaser op="${escFn(el.op)}"${rb}${sh}${rc}${pd}${ps}${ord}>\n${stepLines}\n${indent}</StepPhaser>`;
        }
        if (el.kind === "scene_stack") {
          const entryLines = (el.entries ?? [])
            .map((e) => {
              const m = e.muted ? ` muted="true"` : "";
              const w = e.weight != null && e.weight !== 1 ? ` weight="${e.weight}"` : "";
              return `${indent}  <Entry scene_id="${escFn(e.scene_id)}"${m}${w} />`;
            })
            .join("\n");
          const ovLines =
            el.inline_overrides && el.inline_overrides.length > 0
              ? `\n${indent}  <InlineOverrides>\n${serializeFxElementsXml(el.inline_overrides, `${indent}    `, escFn)}\n${indent}  </InlineOverrides>`
              : "";
          return `${indent}<SceneStack>\n${entryLines}${ovLines}\n${indent}</SceneStack>`;
        }
        const rb = el.rate_beats !== null ? ` rate_beats="${el.rate_beats}"` : "";
        const sh = el.speed_hz !== null ? ` speed_hz="${el.speed_hz}"` : "";
        const rc = el.rate_cycles != null ? ` rate_cycles="${el.rate_cycles}"` : "";
        const po = el.phase_offset ? ` phase_offset="${el.phase_offset}"` : "";
        const cw = el.color_width !== undefined && el.color_width !== 1 ? ` color_width="${el.color_width}"` : "";
        const gr = el.gradient !== undefined && el.gradient !== 1 ? ` gradient="${el.gradient}"` : "";
        const gs = el.grayscale ? ` grayscale="true"` : "";
        const tr = el.transform ? ` transform="${escFn(el.transform)}"` : "";
        const ic = el.inline_colors && el.inline_colors.length > 0 ? ` inline_colors="${escFn(el.inline_colors.join(","))}"` : "";
        const vs = el.value_stops && el.value_stops.length > 0 ? ` value_stops="${el.value_stops.join(",")}"` : "";
        const pr = el.palette_ref ? ` palette_ref="${escFn(el.palette_ref)}"` : "";
        const bhx = el.box_half_x != null ? ` box_half_x="${el.box_half_x}"` : "";
        const bhy = el.box_half_y != null ? ` box_half_y="${el.box_half_y}"` : "";
        return `${indent}<SpatialShader2D trait="${escFn(el.trait)}" op="${escFn(el.op)}" shader="${escFn(el.shader)}"${pr}${rb}${sh}${rc}${po} spatial_freq="${el.spatial_freq}"${cw}${gr}${gs}${tr}${ic}${vs} direction_deg="${el.direction_deg}" center_x="${el.center_x}" center_y="${el.center_y}"${bhx}${bhy} />`;
      })
      .join("\n");

  const fxLines = show.fx_library
    .map((b) => {
      const elemLines = serializeFxElementsXml(b.elements, "      ", esc);
      const tg = b.target_group ? ` target_group="${esc(b.target_group)}"` : "";
      const ds = b.duration_sec != null ? ` duration_sec="${b.duration_sec}"` : "";
      return `    <FxBlock id="${esc(b.id)}" name="${esc(b.name)}"${tg} duration_beats="${b.duration_beats}"${ds} loop="${b.loop_block}">\n${elemLines}\n    </FxBlock>`;
    })
    .join("\n");

  const sceneLines = show.scenes
    .map((sc) => {
      const bStr = sc.bank ? ` bank="${esc(sc.bank)}"` : "";
      const tg = sc.target_group ? ` target_group="${esc(sc.target_group)}"` : "";
      const dv = sc.duration_value ?? 4;
      const du = sc.duration_unit ?? "beats";
      const tr = sc.timeline_ref ? ` timeline_ref="${esc(sc.timeline_ref)}"` : "";
      const fm = sc.flash_mode ? ` flash_mode="true"` : "";
      const refs = sc.block_refs
        .map((r) => `      <BlockRef ref="${esc(r)}" />`)
        .join("\n");
      return `    <Scene id="${esc(sc.id)}" name="${esc(sc.name)}"${bStr}${tg} priority="${sc.priority}" fade_in_sec="${sc.fade_in_sec}" fade_out_sec="${sc.fade_out_sec}" duration_value="${dv}" duration_unit="${du}"${tr}${fm}>\n${refs}\n    </Scene>`;
    })
    .join("\n");

  const timelineLines = show.timelines
    .map((tl) => {
      const tempoLines = tl.tempo_map
        .map((pt) => `        <Tempo at_sec="${pt.at_sec}" bpm="${pt.bpm}" />`)
        .join("\n");
      const audioLine = tl.audio_track
        ? `      <AudioTrack file="${esc(tl.audio_track.file)}"${tl.audio_track.abs_fallback ? ` abs_fallback="${esc(tl.audio_track.abs_fallback)}"` : ""}${tl.audio_track.sha256 ? ` sha256="${esc(tl.audio_track.sha256)}"` : ""} offset_sec="${tl.audio_track.offset_sec}" transient_sensitivity="${tl.audio_track.transient_sensitivity}" />\n`
        : "";
      const markersBlock =
        tl.markers && tl.markers.length > 0
          ? `      <Markers>\n${tl.markers
              .map(
                (m) =>
                  `        <Marker id="${esc(m.id)}" time_sec="${Math.max(0, m.time_sec)}" label="${esc(m.label)}" color="${esc(m.color || "#38bdf8")}" />`,
              )
              .join("\n")}\n      </Markers>\n`
          : "";
      const trackLines = tl.tracks
        .map((trk) => {
          const tg = trk.target_group ? ` target_group="${esc(trk.target_group)}"` : "";
          const tt = trk.track_type ? ` track_type="${esc(trk.track_type)}"` : "";
          const hp =
            trk.height_px != null && Number.isFinite(trk.height_px)
              ? ` height_px="${Math.round(Math.max(56, Math.min(196, trk.height_px)))}"`
              : "";
          const clipLines = trk.clips
            .map((clip) => {
              const rs = clip.ref_scene ? ` ref_scene="${esc(clip.ref_scene)}"` : "";
              const rb = clip.ref_block ? ` ref_block="${esc(clip.ref_block)}"` : "";
              const po = clip.palette_override
                ? ` palette_override="${esc(clip.palette_override)}"`
                : "";
              const af = clip.audio_file ? ` audio_file="${esc(clip.audio_file)}"` : "";
              const ti =
                clip.transition_in_sec && clip.transition_in_sec > 1e-6
                  ? ` transition_in_sec="${clip.transition_in_sec}"`
                  : "";
              const ts = clip.time_stretch ? ` time_stretch="true"` : "";
              const sd =
                clip.source_duration_sec != null
                  ? ` source_duration_sec="${clip.source_duration_sec}"`
                  : "";
              const curvesXml = (clip.automation_curves ?? [])
                .filter((c) => c.keyframes.length > 0)
                .map((c) => {
                  const kfLines = c.keyframes
                    .map((kf) => {
                      const outAttrs = kf.out_handle
                        ? ` out_x="${kf.out_handle[0]}" out_y="${kf.out_handle[1]}"`
                        : "";
                      const inAttrs = kf.in_handle
                        ? ` in_x="${kf.in_handle[0]}" in_y="${kf.in_handle[1]}"`
                        : "";
                      return `            <Keyframe time_sec="${Math.max(0, kf.time_sec)}" value="${kf.value}" interpolation="${esc(kf.interpolation || "linear")}"${outAttrs}${inAttrs} />`;
                    })
                    .join("\n");
                  return `          <AutomationCurve target="${esc(c.target)}">\n${kfLines}\n          </AutomationCurve>`;
                })
                .join("\n");
              const inlineXml =
                clip.inline_fx.length > 0
                  ? serializeFxElementsXml(clip.inline_fx, "          ", esc)
                  : "";
              const childBlocks = [inlineXml, curvesXml].filter(Boolean).join("\n");
              if (!childBlocks) {
                return `        <Clip${rs}${rb}${po}${af} start_sec="${clip.start_sec}" duration_sec="${clip.duration_sec}" fade_in_sec="${clip.fade_in_sec}" fade_out_sec="${clip.fade_out_sec}"${ti}${ts}${sd} />`;
              }
              return `        <Clip${rs}${rb}${po}${af} start_sec="${clip.start_sec}" duration_sec="${clip.duration_sec}" fade_in_sec="${clip.fade_in_sec}" fade_out_sec="${clip.fade_out_sec}"${ti}${ts}${sd}>\n${childBlocks}\n        </Clip>`;
            })
            .join("\n");
          return `      <Track id="${esc(trk.id)}" name="${esc(trk.name)}"${tt}${tg}${hp}>\n${clipLines}\n      </Track>`;
        })
        .join("\n");
      const autoZones = tl.auto_zones ?? [];
      const hasAutoTimeline = tl.auto_settings != null || autoZones.length > 0;
      let autoTimelineBlock = "";
      if (hasAutoTimeline) {
        const s: AutoTimelineSettingsDef = {
          ...DEFAULT_AUTO_TIMELINE_SETTINGS,
          ...(tl.auto_settings ?? {}),
        };
        const atAttrs: string[] = [`seed="${s.seed}"`];
        if (s.profile_id) {
          atAttrs.push(`profile_id="${esc(s.profile_id)}"`);
        }
        if (s.excluded_tiers && s.excluded_tiers.length > 0) {
          atAttrs.push(`excluded_tiers="${esc(s.excluded_tiers.join(","))}"`);
        }
        atAttrs.push(`scope="${esc(s.scope)}"`);
        atAttrs.push(`track_mode="${esc(s.track_mode)}"`);
        atAttrs.push(`beats_per_bar="${s.beats_per_bar}"`);
        atAttrs.push(`phrase_bars="${s.phrase_bars}"`);
        atAttrs.push(`color_underlay="${s.color_underlay ? "true" : "false"}"`);
        atAttrs.push(`role_split="${s.role_split ? "true" : "false"}"`);
        atAttrs.push(`markers="${s.generate_markers ? "true" : "false"}"`);
        atAttrs.push(`curves="${s.automation_curves ? "true" : "false"}"`);
        atAttrs.push(`accents="${s.accents_enabled ? "true" : "false"}"`);
        atAttrs.push(`accent_density="${s.accent_density}"`);
        atAttrs.push(`snare_accents="${s.snare_accents ? "true" : "false"}"`);
        atAttrs.push(`drop_hits="${s.drop_hits ? "true" : "false"}"`);
        if (s.vocabulary === "song") {
          atAttrs.push(`vocabulary="song"`);
        }
        if (autoZones.length > 0) {
          const zLines = autoZones
            .map((z) => {
              const to = z.tier_override ? ` tier_override="${esc(z.tier_override)}"` : "";
              const ue = z.user_edited ? ` user_edited="true"` : "";
              return `        <Zone id="${esc(z.id)}" start_sec="${Math.max(0, z.start_sec)}" end_sec="${Math.max(Math.max(0, z.start_sec), z.end_sec)}" section="${esc(z.section)}" detected_tier="${esc(z.detected_tier)}"${to}${ue} />`;
            })
            .join("\n");
          autoTimelineBlock = `      <AutoTimeline ${atAttrs.join(" ")}>\n${zLines}\n      </AutoTimeline>\n`;
        } else {
          autoTimelineBlock = `      <AutoTimeline ${atAttrs.join(" ")} />\n`;
        }
      }
      const lp = tl.loop_timeline ? ` loop_timeline="true"` : "";
      const lre = tl.loop_region_enabled ? ` loop_region_enabled="true"` : "";
      const lin =
        tl.loop_in_sec != null && Number.isFinite(tl.loop_in_sec)
          ? ` loop_in_sec="${tl.loop_in_sec}"`
          : "";
      const lout =
        tl.loop_out_sec != null && Number.isFinite(tl.loop_out_sec)
          ? ` loop_out_sec="${tl.loop_out_sec}"`
          : "";
      return `    <Timeline id="${esc(tl.id)}" name="${esc(tl.name)}" duration_sec="${tl.duration_sec}" grid_offset_sec="${tl.grid_offset_sec}"${lp}${lre}${lin}${lout}>\n      <TempoMap>\n${tempoLines}\n      </TempoMap>\n${audioLine}${autoTimelineBlock}${markersBlock}${trackLines}\n    </Timeline>`;
    })
    .join("\n");

  const bankColorEntries = Object.entries(show.bank_colors ?? {})
    .filter(([bank, color]) => bank.trim().length > 0 && color.trim().length > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  const bankColorsBlock =
    bankColorEntries.length > 0
      ? `\n  <BankColors>\n${bankColorEntries
          .map(
            ([bank, color]) =>
              `    <BankColor bank="${esc(bank)}" color="${esc(color)}" />`,
          )
          .join("\n")}\n  </BankColors>`
      : "";

  const bankEnergyEntries = Object.entries(show.bank_energy_tiers ?? {})
    .filter(([bank, tier]) => bank.trim().length > 0 && tier.trim().length > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  const bankEnergyBlock =
    bankEnergyEntries.length > 0
      ? `\n  <BankEnergyTiers>\n${bankEnergyEntries
          .map(
            ([bank, tier]) =>
              `    <BankEnergyTier bank="${esc(bank)}" tier="${esc(tier)}" />`,
          )
          .join("\n")}\n  </BankEnergyTiers>`
      : "";

  const colorBankEntries = (show.autopilot_color_banks ?? [])
    .map((b) => b.trim())
    .filter((b) => b.length > 0);
  const colorBanksBlock =
    colorBankEntries.length > 0
      ? `\n  <AutoPilotColorBanks>\n${colorBankEntries
          .map((bank) => `    <Bank name="${esc(bank)}" />`)
          .join("\n")}\n  </AutoPilotColorBanks>`
      : "";

  const keyBindingEntries = Object.entries(show.key_bindings ?? {})
    .filter(([target, key]) => target.trim().length > 0 && key.trim().length > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  const keyBindingsBlock =
    keyBindingEntries.length > 0
      ? `\n  <KeyBindings>\n${keyBindingEntries
          .map(
            ([target, key]) =>
              `    <Binding target="${esc(target)}" key="${esc(key)}" />`,
          )
          .join("\n")}\n  </KeyBindings>`
      : "";

  const groupMixerEntries = Object.entries(show.group_mixer_strips ?? {})
    .filter(([group]) => group.trim().length > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  const groupMixerBlock =
    groupMixerEntries.length > 0
      ? `\n  <GroupMixerStrips>\n${groupMixerEntries
          .map(
            ([group, s]) =>
              `    <Strip group="${esc(group)}" dimmer="${s.dimmer}" hue_shift_deg="${s.hue_shift_deg}" saturation="${s.saturation}" strobe_enabled="${s.strobe_enabled}" strobe_hz="${s.strobe_hz}" mode="${esc(s.mode)}" />`,
          )
          .join("\n")}\n  </GroupMixerStrips>`
      : "";

  const energyProfiles = show.energy_profiles ?? [];
  const serializeTier = (tierName: string, r: EnergyProfileDef["low"]) => {
    const attrs: string[] = [`name="${esc(tierName)}"`];
    if (r.scene_ids.length > 0) {
      attrs.push(`scene_ids="${esc(r.scene_ids.join(","))}"`);
    }
    if (r.palette_ids.length > 0) {
      attrs.push(`palette_ids="${esc(r.palette_ids.join(","))}"`);
    }
    attrs.push(`keep_baked_scene_colors="${Boolean(r.keep_baked_scene_colors)}"`);
    attrs.push(`effect_rotate_beats="${r.effect_rotate_beats}"`);
    attrs.push(`color_rotate_beats="${r.color_rotate_beats}"`);
    if (r.effect_rotate_auto) {
      attrs.push(`effect_rotate_auto="true"`);
    }
    if (r.color_rotate_auto) {
      attrs.push(`color_rotate_auto="true"`);
    }
    if (r.speed_multiplier != null) {
      attrs.push(`speed_multiplier="${r.speed_multiplier}"`);
    }
    if (r.transition_fade_sec != null) {
      attrs.push(`transition_fade_sec="${r.transition_fade_sec}"`);
    }
    if (r.kick_flash_enabled != null) {
      attrs.push(`kick_flash_enabled="${r.kick_flash_enabled}"`);
    }
    if (r.kick_flash_divider != null) {
      attrs.push(`kick_flash_divider="${r.kick_flash_divider}"`);
    }
    if (r.dimmer_ceiling != null) {
      attrs.push(`dimmer_ceiling="${r.dimmer_ceiling}"`);
    }
    return `      <Tier ${attrs.join(" ")} />`;
  };
  const energyProfilesBlock =
    energyProfiles.length > 0
      ? `\n  <EnergyProfiles>\n${energyProfiles
          .map((p) => {
            const pAttrs: string[] = [
              `id="${esc(p.id)}"`,
              `name="${esc(p.name)}"`,
              `target_bank="${esc(p.target_bank)}"`,
              `silence_threshold="${p.silence_threshold}"`,
              `low_to_med_threshold="${p.low_to_med_threshold}"`,
              `med_to_high_threshold="${p.med_to_high_threshold}"`,
              `hysteresis="${p.hysteresis}"`,
              `attack_sec="${p.attack_sec}"`,
              `release_sec="${p.release_sec}"`,
              `agc_window_sec="${p.agc_window_sec}"`,
              `palette_fade_sec="${p.palette_fade_sec}"`,
              `fallback_bpm="${p.fallback_bpm}"`,
            ];
            if (p.style_adaptation != null) {
              pAttrs.push(`style_adaptation="${p.style_adaptation}"`);
            }
            if (p.preserve_color_scene_ids.length > 0) {
              pAttrs.push(
                `preserve_color_scene_ids="${esc(p.preserve_color_scene_ids.join(","))}"`,
              );
            }
            const tiersXml = [
              serializeTier("silence", p.silence),
              serializeTier("low", p.low),
              serializeTier("medium", p.medium),
              serializeTier("high", p.high),
            ].join("\n");
            return `    <Profile ${pAttrs.join(" ")}>\n${tiersXml}\n    </Profile>`;
          })
          .join("\n")}\n  </EnergyProfiles>`
      : "";

  const midiMappings = show.midi_mappings ?? [];
  const midiMappingsBlock =
    midiMappings.length > 0
      ? `\n  <MidiMappings>\n${midiMappings
          .map((b) => {
            const attrs: string[] = [
              `id="${esc(b.id)}"`,
              `channel="${Math.max(0, Math.min(255, Math.round(b.channel)))}"`,
              `kind="${esc(b.kind === "control_change" ? "control_change" : "note")}"`,
              `number="${Math.max(0, Math.min(127, Math.round(b.number)))}"`,
              `target_type="${esc(b.target.type)}"`,
            ];
            if (b.target.type === "group_dimmer") {
              attrs.push(`target_ref="${esc(b.target.group_id)}"`);
            } else if (b.target.type === "scene_trigger") {
              attrs.push(`target_ref="${esc(b.target.scene_id)}"`);
            } else if (b.target.type === "speed_multiplier") {
              attrs.push(`multiplier="${b.target.multiplier}"`);
            } else if (b.target.type === "midi_bank_select") {
              attrs.push(`target_ref="${Math.max(0, Math.min(7, Math.round(b.target.bank)))}"`);
            } else if (
              b.target.type === "hazer_arm" ||
              b.target.type === "hazer_burst" ||
              b.target.type === "hazer_level"
            ) {
              attrs.push(`target_ref="${esc(b.target.lane_id)}"`);
            } else if (b.target.type === "live_fader") {
              attrs.push(`target_ref="${esc(b.target.fader_id)}"`);
            }
            if (b.bank !== undefined && b.bank !== null) {
              attrs.push(`bank="${Math.max(0, Math.min(7, Math.round(b.bank)))}"`);
            }
            attrs.push(`feedback="${b.feedback_enabled ? "true" : "false"}"`);
            attrs.push(
              `feedback_on="${Math.max(0, Math.min(127, Math.round(b.feedback_on_value)))}"`,
            );
            attrs.push(
              `feedback_off="${Math.max(0, Math.min(127, Math.round(b.feedback_off_value)))}"`,
            );
            if (b.feedback_idle_value !== undefined && b.feedback_idle_value !== null) {
              attrs.push(
                `feedback_idle="${Math.max(0, Math.min(127, Math.round(b.feedback_idle_value)))}"`,
              );
            }
            if (b.feedback_channel !== undefined && b.feedback_channel !== null) {
              attrs.push(
                `feedback_channel="${Math.max(0, Math.min(15, Math.round(b.feedback_channel)))}"`,
              );
            }
            return `    <Binding ${attrs.join(" ")} />`;
          })
          .join("\n")}\n  </MidiMappings>`
      : "";

  const hazerLanes = show.hazer_lanes ?? [];
  const hazerLanesBlock =
    hazerLanes.length > 0
      ? `\n  <HazerLanes>\n${hazerLanes
          .map((h) => {
            const attrs: string[] = [
              `id="${esc(h.id)}"`,
              `name="${esc(h.name)}"`,
              `universe="${Math.max(1, Math.round(h.universe))}"`,
              `output_channel="${Math.max(1, Math.min(512, Math.round(h.output_channel)))}"`,
            ];
            if (h.fan_channel != null) {
              attrs.push(
                `fan_channel="${Math.max(1, Math.min(512, Math.round(h.fan_channel)))}"`,
              );
            }
            attrs.push(
              `max_output_dmx="${Math.max(1, Math.min(255, Math.round(h.max_output_dmx ?? 255)))}"`,
            );
            attrs.push(
              `max_burst_sec="${Math.max(1, Math.min(60, h.max_burst_sec ?? 10))}"`,
            );
            attrs.push(
              `cooldown_sec="${Math.max(0, Math.min(120, h.cooldown_sec ?? 0))}"`,
            );
            if (h.fixture_id) {
              attrs.push(`fixture_id="${esc(h.fixture_id)}"`);
            }
            return `    <HazerLane ${attrs.join(" ")} />`;
          })
          .join("\n")}\n  </HazerLanes>`
      : "";

  const liveFaders = show.live_faders ?? [];
  const liveFadersBlock =
    liveFaders.length > 0
      ? `\n  <LiveFaders>\n${liveFaders
          .map((f) => {
            const attrs: string[] = [
              `id="${esc(f.id)}"`,
              `name="${esc(f.name)}"`,
              `kind="${esc(f.source.kind)}"`,
            ];
            if (f.source.kind === "raw_dmx") {
              attrs.push(
                `channels="${esc(f.source.channels.map((c) => `${c.universe}:${c.channel}`).join(","))}"`,
              );
              attrs.push(`merge_mode="${esc(f.source.merge_mode || "htp")}"`);
            } else if (f.source.kind === "scene_intensity") {
              attrs.push(`scene_id="${esc(f.source.scene_id)}"`);
            } else if (f.source.kind === "group_dimmer") {
              attrs.push(`group_id="${esc(f.source.group_id)}"`);
            }
            attrs.push(
              `priority="${Math.max(0, Math.min(10, Math.round(f.priority ?? 5)))}"`,
            );
            if (f.color) {
              attrs.push(`color="${esc(f.color)}"`);
            }
            return `    <LiveFader ${attrs.join(" ")} />`;
          })
          .join("\n")}\n  </LiveFaders>`
      : "";

  const colorLists = show.color_lists ?? [];
  const hasCustomColorMix =
    colorLists.length > 0 ||
    Boolean(show.active_color_list_id) ||
    (show.live_main_color && show.live_main_color.toUpperCase() !== "#FF5500") ||
    (show.live_accent_color &&
      show.live_accent_color.toUpperCase() !== "#00CCFF");
  const liveColorMixBlock = hasCustomColorMix
    ? (() => {
        const attrs = [
          `main_color="${esc(show.live_main_color ?? "#FF5500")}"`,
          `accent_color="${esc(show.live_accent_color ?? "#00CCFF")}"`,
        ];
        if (show.active_color_list_id) {
          attrs.push(`active_list_id="${esc(show.active_color_list_id)}"`);
        }
        if (colorLists.length === 0) {
          return `\n  <LiveColorMix ${attrs.join(" ")} />`;
        }
        const listLines = colorLists
          .map((list) => {
            const swLines = list.swatches
              .map(
                (sw) =>
                  `      <Swatch name="${esc(sw.name)}" hex="${esc(sw.hex)}" />`,
              )
              .join("\n");
            return swLines
              ? `    <ColorList id="${esc(list.id)}" name="${esc(list.name)}">\n${swLines}\n    </ColorList>`
              : `    <ColorList id="${esc(list.id)}" name="${esc(list.name)}" />`;
          })
          .join("\n");
        return `\n  <LiveColorMix ${attrs.join(" ")}>\n${listLines}\n  </LiveColorMix>`;
      })()
    : "";

  const liveTabs = show.live_tabs ?? [];
  const liveTabsBlock =
    liveTabs.length > 0
      ? `\n  <LiveTabs>\n${liveTabs
          .map((t) => {
            const tColor = t.color ? ` color="${esc(t.color)}"` : "";
            const tAuto = t.auto_append_scenes
              ? ` auto_append_scenes="true"`
              : "";
            const children: string[] = [];
            for (const sec of t.sections ?? []) {
              const sColor = sec.color ? ` color="${esc(sec.color)}"` : "";
              children.push(
                `      <Section id="${esc(sec.id)}" name="${esc(sec.name)}"${sColor} />`,
              );
            }
            for (const it of t.items ?? []) {
              const attrs = [`id="${esc(it.id)}"`];
              if (it.kind && it.kind !== "scene") {
                attrs.push(`kind="${esc(it.kind)}"`);
              }
              if (it.scene_id) attrs.push(`scene_id="${esc(it.scene_id)}"`);
              if (it.fader_id) attrs.push(`fader_id="${esc(it.fader_id)}"`);
              if (it.label) attrs.push(`label="${esc(it.label)}"`);
              if (it.color) attrs.push(`color="${esc(it.color)}"`);
              if (it.bg_color) attrs.push(`bg_color="${esc(it.bg_color)}"`);
              if (it.font_size) attrs.push(`font_size="${esc(it.font_size)}"`);
              if (it.align) attrs.push(`align="${esc(it.align)}"`);
              if (it.trigger_mode && it.trigger_mode !== "inherit") {
                attrs.push(`trigger_mode="${esc(it.trigger_mode)}"`);
              }
              if (it.hotkey) attrs.push(`hotkey="${esc(it.hotkey)}"`);
              if (it.section_id) {
                attrs.push(`section_id="${esc(it.section_id)}"`);
              }
              if (it.col !== undefined && it.col !== null) {
                attrs.push(`col="${it.col}"`);
              }
              if (it.row !== undefined && it.row !== null) {
                attrs.push(`row="${it.row}"`);
              }
              if (it.col_span !== undefined && it.col_span !== null) {
                attrs.push(`col_span="${it.col_span}"`);
              }
              if (it.row_span !== undefined && it.row_span !== null) {
                attrs.push(`row_span="${it.row_span}"`);
              }
              children.push(`      <Item ${attrs.join(" ")} />`);
            }
            return children.length > 0
              ? `    <LiveTab id="${esc(t.id)}" name="${esc(t.name)}"${tColor}${tAuto}>\n${children.join("\n")}\n    </LiveTab>`
              : `    <LiveTab id="${esc(t.id)}" name="${esc(t.name)}"${tColor}${tAuto} />`;
          })
          .join("\n")}\n  </LiveTabs>`
      : "";

  const hasV17Features =
    liveFaders.length > 0 ||
    hasCustomColorMix ||
    liveTabs.length > 0 ||
    show.fx_library.some((b) =>
      b.elements.some(
        (el) =>
          el.kind === "scene_sequence" &&
          (el.playback_mode === "manual_go" ||
            Boolean(el.clear_color_mix_on_go) ||
            el.steps.some((st) => Boolean(st.note?.trim()))),
      ),
    );
  const hasV15Features =
    (show.position_palettes?.length ?? 0) > 0 ||
    (show.beam_palettes?.length ?? 0) > 0 ||
    show.patch.some(
      (fx) => fx.stage_bounds != null && !isDefaultStageBounds(fx.stage_bounds),
    ) ||
    show.fx_library.some((b) =>
      b.elements.some((el) => el.kind === "motion_2d"),
    );
  const hasV14Features = show.network_outputs.universes.some(
    (u) => u.protocol.protocol === "usb_dmx",
  );
  const hasV13Features = show.timelines.some(
    (tl) =>
      (tl.auto_zones && tl.auto_zones.length > 0) ||
      tl.auto_settings != null ||
      tl.tracks.some(
        (trk) =>
          trk.track_type === "color" ||
          trk.clips.some((c) => Boolean(c.ref_scene) || Boolean(c.palette_override)),
      ),
  );
  const outVersion = hasV17Features
    ? "1.7"
    : hasV15Features
      ? "1.5"
      : hasV14Features
        ? "1.4"
        : hasV13Features
          ? "1.3"
          : energyProfiles.length > 0 ||
              bankEnergyEntries.length > 0 ||
              colorBankEntries.length > 0 ||
              midiMappings.length > 0
            ? "1.2"
            : "1.1";

  return `<?xml version="1.0" encoding="UTF-8"?>
<TaktLightShow version="${outVersion}" name="${esc(show.name)}" bpm="${show.bpm}">
  <NetworkOutputs frame_rate_hz="${show.network_outputs.frame_rate_hz}" adapter="${esc(show.network_outputs.adapter)}" offline_fallback="${show.network_outputs.offline_fallback}" artsync="${show.network_outputs.artsync}">
${uniLines}
  </NetworkOutputs>
  <Palettes>
${paletteLines}
  </Palettes>
  <Patch>
${patchLines}
  </Patch>
  <Groups>
${groupLines}
  </Groups>
  <FxLibrary>
${fxLines}
  </FxLibrary>
  <Scenes>
${sceneLines}
  </Scenes>
  <Timelines>
${timelineLines}
  </Timelines>${bankColorsBlock}${bankEnergyBlock}${colorBanksBlock}${keyBindingsBlock}${groupMixerBlock}${midiMappingsBlock}${energyProfilesBlock}${hazerLanesBlock}${liveFadersBlock}${liveColorMixBlock}${liveTabsBlock}
</TaktLightShow>
`;
}

