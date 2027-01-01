import {
createDefaultEnergyProfile,
type EnergyProfileDef,
type EnergyTier,
type HazerLaneDef,
type MidiBindingDef,
type MidiTarget
} from "../lib/liveControlLogic";
import {
type AudioTrackDef,
type AutomationCurveDef,
type AutomationKeyframeDef,
type AutomationTarget,
type AutoScope,
type AutoTimelineSettingsDef,
type AutoTrackMode,
type AutoZoneDef,
type ClipDef,
ColorPaletteDef,
DEFAULT_AUTO_TIMELINE_SETTINGS,
DimmerPaletteDef,
type DurationUnit,
type FxBlockDef,
type FxElementDef,
type FxKindTag,
type KeyframeInterpolation,
type MergeOp,
type SceneDef,
type SectionKind,
type SectionVocabulary,
type Shader2DKind,
type TempoPointDef,
type TimelineDef,
type TimelineMarkerDef,
type TrackDef,
type TrackType,
type Waveform1D
} from "../lib/mixerLogic";
import {
type BeamPaletteDef,
type MotionShape2D,
type PositionPaletteDef,
sanitizeStageBounds
} from "../lib/movingHeadLogic";
import {
FixtureDetail
} from "../lib/oflBuilder";
import {
FixtureGroupDef,
FixtureInstance,
OrderRuleStr,
parseFixtureRole,
ShowStateDto
} from "../lib/patchLogic";
import { DEFAULT_UNIVERSES } from "./storage";
import type { UniverseConfig,UsbDmxProfile } from "./types";

export function parseShowXmlLocally(
  xmlStr: string,
  cache: Record<string, FixtureDetail>,
): ShowStateDto {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlStr, "application/xml");
  if (doc.querySelector("parsererror")) {
    throw new Error("Invalid XML syntax in .takt.xml file");
  }
  const root = doc.querySelector("TaktLightShow");
  if (!root) {
    throw new Error("Missing <TaktLightShow> root element");
  }
  const version = root.getAttribute("version") ?? "1.0";
  void version;
  const name = root.getAttribute("name") ?? "Imported Show";
  const bpm = Number(root.getAttribute("bpm") ?? "120");

  const universes: UniverseConfig[] = [];
  root.querySelectorAll("NetworkOutputs > Universe").forEach((el) => {
    const id = Number(el.getAttribute("id") ?? "1");
    const proto = el.getAttribute("protocol") ?? "artnet";
    const mode = el.getAttribute("mode") ?? "broadcast";
    const targetIp = el.getAttribute("target_ip") ?? "127.0.0.1";
    if (proto === "sacn") {
      universes.push({
        id,
        review_output: false,
        protocol: {
          protocol: "sacn",
          mode:
            mode === "unicast"
              ? { mode: "unicast", target_ip: targetIp }
              : { mode: "multicast" },
          sacn_universe: Number(el.getAttribute("sacn_universe") ?? id),
          priority: Number(el.getAttribute("priority") ?? 100),
        },
      });
    } else if (proto === "usb_dmx") {
      const modeAttr = el.getAttribute("mode") ?? "enttec_pro";
      if (modeAttr !== "enttec_pro" && modeAttr !== "open_dmx" && modeAttr !== "") {
        throw new Error(`Unsupported usb_dmx mode '${modeAttr}' on universe ${id}`);
      }
      const profile: UsbDmxProfile =
        modeAttr === "open_dmx" ? "open_dmx" : "enttec_pro";
      const rawSerial = (el.getAttribute("usb_serial") ?? "").trim();
      const rawPort = (el.getAttribute("usb_port") ?? "").trim();
      const rawOut = (el.getAttribute("usb_output") ?? "").trim();
      let portIndex = 1;
      if (rawOut !== "" && rawOut !== "1") {
        if (rawOut === "2" && profile === "enttec_pro") {
          portIndex = 2;
        } else if (rawOut === "2") {
          throw new Error(
            `Open DMX universe ${id} only supports single output port 1`,
          );
        } else {
          throw new Error(
            `Invalid usb_output '${rawOut}' on universe ${id} (expected 1 or 2)`,
          );
        }
      }
      universes.push({
        id,
        review_output: false,
        protocol: {
          protocol: "usb_dmx",
          profile,
          device_serial: rawSerial.length > 0 ? rawSerial : null,
          port_name: rawPort.length > 0 ? rawPort : null,
          port_index: portIndex,
        },
      });
    } else {
      universes.push({
        id,
        review_output: false,
        protocol: {
          protocol: "art_net",
          mode:
            mode === "unicast"
              ? { mode: "unicast", target_ip: targetIp }
              : { mode: "broadcast" },
          net: Number(el.getAttribute("net") ?? 0),
          subnet: Number(el.getAttribute("subnet") ?? 0),
          uni: Number(el.getAttribute("uni") ?? 0),
        },
      });
    }
  });

  const patch: FixtureInstance[] = [];
  root.querySelectorAll("Patch > FixtureInstance").forEach((el) => {
    const profile = el.getAttribute("profile") ?? "";
    const mode = el.getAttribute("mode") ?? "";
    const detail = cache[profile];
    const modeInfo = detail?.expanded_modes.find((m) => m.name === mode);
    const channelCount =
      Number(el.getAttribute("channel_count")) || modeInfo?.channel_count || 1;
    const gpEl = el.querySelector("GridPos");
    const calEl = el.querySelector("Calibration");
    const sbEl = el.querySelector("StageBounds");
    const parsedRole = parseFixtureRole(el.getAttribute("role"));
    const stage_bounds = sbEl
      ? sanitizeStageBounds({
          pan_invert: sbEl.getAttribute("pan_invert") === "true",
          tilt_invert: sbEl.getAttribute("tilt_invert") === "true",
          pan_tilt_swap: sbEl.getAttribute("pan_tilt_swap") === "true",
          pan_min: Number(sbEl.getAttribute("pan_min") ?? 0),
          pan_max: Number(sbEl.getAttribute("pan_max") ?? 1),
          tilt_min: Number(sbEl.getAttribute("tilt_min") ?? 0),
          tilt_max: Number(sbEl.getAttribute("tilt_max") ?? 1),
        })
      : undefined;
    patch.push({
      id: el.getAttribute("id") ?? `fx_${patch.length + 1}`,
      profile,
      mode,
      name: el.getAttribute("name") ?? "Fixture",
      universe: Number(el.getAttribute("universe") ?? 1),
      address: Number(el.getAttribute("address") ?? 1),
      channel_count: channelCount,
      ...(parsedRole ? { role: parsedRole } : {}),
      grid_pos: {
        x: Number(gpEl?.getAttribute("x") ?? 0.5),
        y: Number(gpEl?.getAttribute("y") ?? 0.5),
        rotation: Number(gpEl?.getAttribute("rotation") ?? 0),
        scale_x: Number(gpEl?.getAttribute("scale_x") ?? 0.3),
        scale_y: Number(gpEl?.getAttribute("scale_y") ?? 0.05),
      },
      calibration: {
        gamma: Number(calEl?.getAttribute("gamma") ?? 2.2),
        min_dimmer_dmx: Number(calEl?.getAttribute("min_dimmer_dmx") ?? 0),
        max_dimmer_dmx: Number(calEl?.getAttribute("max_dimmer_dmx") ?? 255),
        white_mode:
          (calEl?.getAttribute("white_mode") as "replace" | "add" | "off") ??
          "replace",
        white_gain: Number(calEl?.getAttribute("white_gain") ?? 1.0),
      },
      ...(stage_bounds ? { stage_bounds } : {}),
    });
  });

  const color_palettes: ColorPaletteDef[] = [];
  root.querySelectorAll("Palettes > ColorPalette").forEach((el) => {
    const rawColors = el.getAttribute("colors");
    const parsedColors = rawColors
      ? rawColors
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;
    color_palettes.push({
      id: el.getAttribute("id") ?? `pal_${color_palettes.length + 1}`,
      name: el.getAttribute("name") ?? "Color Palette",
      hex_start: el.getAttribute("hex_start") ?? "#FF5500",
      hex_end: el.getAttribute("hex_end") ?? "#2255AA",
      ...(parsedColors && parsedColors.length > 0 ? { colors: parsedColors } : {}),
    });
  });

  const dimmer_palettes: DimmerPaletteDef[] = [];
  root.querySelectorAll("Palettes > DimmerPalette").forEach((el) => {
    dimmer_palettes.push({
      id: el.getAttribute("id") ?? `dim_${dimmer_palettes.length + 1}`,
      name: el.getAttribute("name") ?? "Dimmer Palette",
      value_start: Number(el.getAttribute("value_start") ?? 1),
      value_end: Number(el.getAttribute("value_end") ?? 1),
    });
  });

  const position_palettes: PositionPaletteDef[] = [];
  root.querySelectorAll("Palettes > PositionPalette").forEach((el) => {
    position_palettes.push({
      id: el.getAttribute("id") ?? `pos_${position_palettes.length + 1}`,
      name: el.getAttribute("name") ?? "Position Palette",
      pan: Number(el.getAttribute("pan") ?? 0.5),
      tilt: Number(el.getAttribute("tilt") ?? 0.5),
    });
  });

  const beam_palettes: BeamPaletteDef[] = [];
  root.querySelectorAll("Palettes > BeamPalette").forEach((el) => {
    const numOpt = (attr: string): number | null => {
      const raw = el.getAttribute(attr);
      if (raw === null || raw === "") return null;
      const v = Number(raw);
      return Number.isFinite(v) ? v : null;
    };
    beam_palettes.push({
      id: el.getAttribute("id") ?? `beam_${beam_palettes.length + 1}`,
      name: el.getAttribute("name") ?? "Beam Palette",
      zoom: numOpt("zoom"),
      focus: numOpt("focus"),
      iris: numOpt("iris"),
      gobo_slot: numOpt("gobo_slot"),
      gobo_rotation: numOpt("gobo_rotation"),
      prism: numOpt("prism"),
      prism_rotation: numOpt("prism_rotation"),
      frost: numOpt("frost"),
    });
  });

  const groups: FixtureGroupDef[] = [];
  root.querySelectorAll("Groups > Group").forEach((el) => {
    const targets: string[] = [];
    el.querySelectorAll("Target").forEach((tEl) => {
      const ref = tEl.getAttribute("ref");
      if (ref) targets.push(ref);
    });
    groups.push({
      id: el.getAttribute("id") ?? `grp_${groups.length + 1}`,
      name: el.getAttribute("name") ?? "Group",
      order: (el.getAttribute("order") as OrderRuleStr) ?? "linear",
      targets,
    });
  });

  const parseFxElementsXml = (parentEl: Element): FxElementDef[] => {
    const elements: FxElementDef[] = [];
    Array.from(parentEl.children).forEach((child) => {
      const tag = child.tagName;
      const trait = child.getAttribute("trait") ?? "dimmer";
      const op = (child.getAttribute("op") as MergeOp) ?? "htp";
      const palette_ref = child.getAttribute("palette_ref");
      if (tag === "StaticTrait") {
        const target_group = child.getAttribute("target_group") || undefined;
        const hex_start = child.getAttribute("hex_start") || undefined;
        const hex_end = child.getAttribute("hex_end") || undefined;
        const shutter_mode =
          (child.getAttribute("shutter_mode") as
            | "open"
            | "closed"
            | "strobe_hz"
            | "random_strobe"
            | null) || undefined;
        elements.push({
          kind: "static_trait",
          trait,
          op,
          ...(target_group ? { target_group } : {}),
          palette_ref,
          value_start: child.getAttribute("value_start")
            ? Number(child.getAttribute("value_start"))
            : null,
          value_end: child.getAttribute("value_end")
            ? Number(child.getAttribute("value_end"))
            : null,
          ...(hex_start ? { hex_start } : {}),
          ...(hex_end ? { hex_end } : {}),
          ...(shutter_mode ? { shutter_mode } : {}),
          order: (child.getAttribute("order") as OrderRuleStr) ?? null,
        });
      } else if (tag === "Curve1D") {
        const icAttr = child.getAttribute("inline_colors");
        const vsAttr = child.getAttribute("value_stops");
        elements.push({
          kind: "curve_1d",
          trait,
          op,
          waveform: (child.getAttribute("waveform") as Waveform1D) ?? "sine",
          amplitude: Number(child.getAttribute("amplitude") ?? 1),
          offset: Number(child.getAttribute("offset") ?? 0),
          rate_beats: child.getAttribute("rate_beats")
            ? Number(child.getAttribute("rate_beats"))
            : null,
          speed_hz: child.getAttribute("speed_hz")
            ? Number(child.getAttribute("speed_hz"))
            : null,
          rate_cycles: child.getAttribute("rate_cycles")
            ? Number(child.getAttribute("rate_cycles"))
            : null,
          phase_deg: Number(child.getAttribute("phase_deg") ?? 0),
          phase_spread_deg: Number(child.getAttribute("phase_spread_deg") ?? 0),
          duty: child.getAttribute("duty")
            ? Number(child.getAttribute("duty"))
            : null,
          grayscale: child.getAttribute("grayscale") === "true",
          color_width: child.getAttribute("color_width")
            ? Number(child.getAttribute("color_width"))
            : 1,
          gradient: child.getAttribute("gradient")
            ? Number(child.getAttribute("gradient"))
            : 1,
          angle_deg: Number(child.getAttribute("angle_deg") ?? 0),
          fx_kind_tag: (child.getAttribute("fx_kind_tag") as FxKindTag | null) ?? null,
          inline_colors: icAttr
            ? icAttr.split(",").map((s) => s.trim()).filter(Boolean)
            : [],
          value_stops: vsAttr
            ? vsAttr.split(",").map(Number).filter((n) => !Number.isNaN(n))
            : [],
          palette_ref,
          order: (child.getAttribute("order") as OrderRuleStr) ?? null,
        });
      } else if (tag === "StepChase") {
        elements.push({
          kind: "step_chase",
          trait,
          op,
          step_beats: child.getAttribute("step_beats")
            ? Number(child.getAttribute("step_beats"))
            : null,
          speed_hz: child.getAttribute("speed_hz")
            ? Number(child.getAttribute("speed_hz"))
            : null,
          rate_cycles: child.getAttribute("rate_cycles")
            ? Number(child.getAttribute("rate_cycles"))
            : null,
          one_way: child.getAttribute("one_way") !== "false",
          pixels_on: child.getAttribute("pixels_on")
            ? Number(child.getAttribute("pixels_on"))
            : null,
          active_ratio: child.getAttribute("active_ratio")
            ? Number(child.getAttribute("active_ratio"))
            : null,
          fade: Number(child.getAttribute("fade") ?? 0),
          amplitude: Number(child.getAttribute("amplitude") ?? 1),
          palette_ref,
          chase_color_hex: child.getAttribute("chase_color") || null,
          bg_color_hex: child.getAttribute("bg_color") || null,
          chase_colors: (child.getAttribute("chase_colors") ?? "")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          color_mode: child.getAttribute("color_mode") || null,
          lead_fade: child.getAttribute("lead_fade")
            ? Number(child.getAttribute("lead_fade"))
            : null,
          tail_fade: child.getAttribute("tail_fade")
            ? Number(child.getAttribute("tail_fade"))
            : null,
          order: (child.getAttribute("order") as OrderRuleStr) ?? null,
        });
      } else if (tag === "SpatialShader2D") {
        const icAttr = child.getAttribute("inline_colors");
        const vsAttr = child.getAttribute("value_stops");
        elements.push({
          kind: "spatial_shader_2d",
          trait,
          op,
          shader:
            (child.getAttribute("shader") as Shader2DKind) ?? "linear_sweep",
          palette_ref,
          rate_beats: child.getAttribute("rate_beats")
            ? Number(child.getAttribute("rate_beats"))
            : null,
          speed_hz: child.getAttribute("speed_hz")
            ? Number(child.getAttribute("speed_hz"))
            : null,
          rate_cycles:
            child.getAttribute("rate_cycles") !== null
              ? Number(child.getAttribute("rate_cycles"))
              : null,
          phase_offset:
            child.getAttribute("phase_offset") !== null
              ? Number(child.getAttribute("phase_offset"))
              : null,
          spatial_freq: Number(child.getAttribute("spatial_freq") ?? 1),
          color_width: child.getAttribute("color_width")
            ? Number(child.getAttribute("color_width"))
            : 1,
          gradient: child.getAttribute("gradient")
            ? Number(child.getAttribute("gradient"))
            : 1,
          grayscale: child.getAttribute("grayscale") === "true",
          transform: child.getAttribute("transform") ?? null,
          inline_colors: icAttr
            ? icAttr.split(",").map((s) => s.trim()).filter(Boolean)
            : [],
          value_stops: vsAttr
            ? vsAttr.split(",").map(Number).filter((n) => !Number.isNaN(n))
            : [],
          direction_deg: Number(child.getAttribute("direction_deg") ?? 0),
          center_x: Number(child.getAttribute("center_x") ?? 0.5),
          center_y: Number(child.getAttribute("center_y") ?? 0.5),
          box_half_x:
            child.getAttribute("box_half_x") !== null
              ? Number(child.getAttribute("box_half_x"))
              : null,
          box_half_y:
            child.getAttribute("box_half_y") !== null
              ? Number(child.getAttribute("box_half_y"))
              : null,
        });
      } else if (tag === "SceneSequence") {
        const pmRaw = (child.getAttribute("playback_mode") ?? "loop")
          .trim()
          .toLowerCase();
        const playback_mode =
          pmRaw === "one_shot" || pmRaw === "oneshot"
            ? "one_shot"
            : pmRaw === "bounce"
              ? "bounce"
              : pmRaw === "random"
                ? "random"
                : "loop";
        const random_next_scene =
          child.getAttribute("random_next_scene") === "true";
        const steps: Array<{
          scene_id: string;
          duration_value: number;
          duration_unit: "beats" | "seconds";
          fade_sec: number;
        }> = [];
        Array.from(child.children).forEach((stepEl) => {
          if (stepEl.tagName !== "Step") return;
          const scene_id = stepEl.getAttribute("scene_id") ?? "";
          if (!scene_id) return;
          const unitRaw = (stepEl.getAttribute("duration_unit") ?? "beats")
            .trim()
            .toLowerCase();
          const duration_unit =
            unitRaw === "seconds" || unitRaw === "sec" || unitRaw === "s"
              ? "seconds"
              : "beats";
          steps.push({
            scene_id,
            duration_value: Math.max(
              0.05,
              Number(stepEl.getAttribute("duration_value") ?? 4),
            ),
            duration_unit,
            fade_sec: Math.max(0, Number(stepEl.getAttribute("fade_sec") ?? 0)),
          });
        });
        elements.push({
          kind: "scene_sequence",
          playback_mode,
          steps,
          ...(random_next_scene ? { random_next_scene: true } : {}),
        });
      } else if (tag === "Motion2D") {
        const shapeRaw = (child.getAttribute("shape") ?? "circle")
          .trim()
          .toLowerCase();
        const shape: MotionShape2D =
          shapeRaw === "figure8" || shapeRaw === "figure_8"
            ? "figure8"
            : shapeRaw === "lissajous"
              ? "lissajous"
              : "circle";
        elements.push({
          kind: "motion_2d",
          op,
          shape,
          center_pan: Number(child.getAttribute("center_pan") ?? 0.5),
          center_tilt: Number(child.getAttribute("center_tilt") ?? 0.5),
          pan_amplitude: Number(child.getAttribute("pan_amplitude") ?? 0.25),
          tilt_amplitude: Number(child.getAttribute("tilt_amplitude") ?? 0.2),
          rate_beats: child.getAttribute("rate_beats")
            ? Number(child.getAttribute("rate_beats"))
            : null,
          speed_hz: child.getAttribute("speed_hz")
            ? Number(child.getAttribute("speed_hz"))
            : null,
          rate_cycles: child.getAttribute("rate_cycles")
            ? Number(child.getAttribute("rate_cycles"))
            : null,
          phase_deg: Number(child.getAttribute("phase_deg") ?? 0),
          phase_spread_deg: Number(child.getAttribute("phase_spread_deg") ?? 0),
          lissajous_ratio_x: Number(
            child.getAttribute("lissajous_ratio_x") ?? 2,
          ),
          lissajous_ratio_y: Number(
            child.getAttribute("lissajous_ratio_y") ?? 3,
          ),
          lissajous_phase_deg: Number(
            child.getAttribute("lissajous_phase_deg") ?? 90,
          ),
          palette_ref: child.getAttribute("palette_ref") ?? null,
          order: (child.getAttribute("order") as OrderRuleStr) ?? null,
        });
      } else if (tag === "Strobe") {
        elements.push({
          kind: "strobe",
          op,
          mode: child.getAttribute("mode") ?? "sync",
          hardware_shutter: child.getAttribute("hardware_shutter") === "true",
          rate_hz: child.getAttribute("rate_hz")
            ? Number(child.getAttribute("rate_hz"))
            : 8,
          rate_beats: child.getAttribute("rate_beats")
            ? Number(child.getAttribute("rate_beats"))
            : null,
          duty: child.getAttribute("duty")
            ? Number(child.getAttribute("duty"))
            : 0.25,
          amplitude: child.getAttribute("amplitude")
            ? Number(child.getAttribute("amplitude"))
            : 1,
          flash_color_hex: child.getAttribute("flash_color") || null,
          order: (child.getAttribute("order") as OrderRuleStr) ?? null,
        });
      } else if (tag === "AudioMeter") {
        elements.push({
          kind: "audio_meter",
          op,
          source: child.getAttribute("source") ?? "bass",
          color_mode: child.getAttribute("color_mode") ?? "classic_vu",
          color_hex: child.getAttribute("color_hex") || null,
          palette_ref: child.getAttribute("palette_ref") || null,
          sensitivity: child.getAttribute("sensitivity")
            ? Number(child.getAttribute("sensitivity"))
            : 1,
          peak_hold: child.getAttribute("peak_hold") !== "false",
          studio_preview: child.getAttribute("studio_preview") === "true",
          order: (child.getAttribute("order") as OrderRuleStr) ?? null,
        });
      } else if (tag === "StepPhaser") {
        const steps = Array.from(child.children)
          .filter((c) => c.tagName === "PhaserStep")
          .map((c) => ({
            width: c.getAttribute("width") ? Number(c.getAttribute("width")) : 1,
            hold: c.getAttribute("hold") ? Number(c.getAttribute("hold")) : 0,
            transition: c.getAttribute("transition") ?? "smooth",
            dimmer: c.getAttribute("dimmer") != null ? Number(c.getAttribute("dimmer")) : null,
            color: c.getAttribute("color") || null,
            pan: c.getAttribute("pan") != null ? Number(c.getAttribute("pan")) : null,
            tilt: c.getAttribute("tilt") != null ? Number(c.getAttribute("tilt")) : null,
            position_palette_ref: c.getAttribute("position_palette_ref") || null,
            zoom: c.getAttribute("zoom") != null ? Number(c.getAttribute("zoom")) : null,
            focus: c.getAttribute("focus") != null ? Number(c.getAttribute("focus")) : null,
            shutter_mode: c.getAttribute("shutter_mode") || null,
            shutter_hz: c.getAttribute("shutter_hz") != null ? Number(c.getAttribute("shutter_hz")) : null,
          }));
        elements.push({
          kind: "step_phaser",
          op,
          rate_beats: child.getAttribute("rate_beats")
            ? Number(child.getAttribute("rate_beats"))
            : 4,
          speed_hz: child.getAttribute("speed_hz")
            ? Number(child.getAttribute("speed_hz"))
            : null,
          rate_cycles: child.getAttribute("rate_cycles")
            ? Number(child.getAttribute("rate_cycles"))
            : null,
          phase_deg: Number(child.getAttribute("phase_deg") ?? 0),
          phase_spread_deg: Number(child.getAttribute("phase_spread_deg") ?? 0),
          order: (child.getAttribute("order") as OrderRuleStr) ?? null,
          steps,
        });
      } else if (tag === "SceneStack") {
        const entries = Array.from(child.children)
          .filter((c) => c.tagName === "Entry")
          .map((c) => ({
            scene_id: c.getAttribute("scene_id") ?? "",
            muted: c.getAttribute("muted") === "true",
            weight: c.getAttribute("weight") != null ? Number(c.getAttribute("weight")) : 1,
          }))
          .filter((e) => e.scene_id.length > 0);
        const ovEl = Array.from(child.children).find(
          (c) => c.tagName === "InlineOverrides",
        );
        const inline_overrides = ovEl ? parseFxElementsXml(ovEl) : [];
        elements.push({
          kind: "scene_stack",
          entries,
          ...(inline_overrides.length > 0 ? { inline_overrides } : {}),
        });
      }
    });
    return elements;
  };

  const fx_library: FxBlockDef[] = [];
  root.querySelectorAll("FxLibrary > FxBlock").forEach((el) => {
    fx_library.push({
      id: el.getAttribute("id") ?? `blk_${fx_library.length + 1}`,
      name: el.getAttribute("name") ?? "FX Block",
      target_group: el.getAttribute("target_group"),
      duration_beats: Number(el.getAttribute("duration_beats") ?? 4),
      duration_sec: el.getAttribute("duration_sec")
        ? Number(el.getAttribute("duration_sec"))
        : null,
      loop_block: el.getAttribute("loop") !== "false",
      elements: parseFxElementsXml(el),
    });
  });

  const scenes: SceneDef[] = [];
  root.querySelectorAll("Scenes > Scene").forEach((el) => {
    const block_refs: string[] = [];
    el.querySelectorAll("BlockRef").forEach((bEl) => {
      const ref = bEl.getAttribute("ref");
      if (ref) block_refs.push(ref);
    });
    const rawUnit = el.getAttribute("duration_unit")?.trim().toLowerCase();
    const duration_unit: DurationUnit =
      rawUnit === "seconds" || rawUnit === "sec" || rawUnit === "s"
        ? "seconds"
        : "beats";
    scenes.push({
      id: el.getAttribute("id") ?? `sc_${scenes.length + 1}`,
      name: el.getAttribute("name") ?? "Scene",
      bank: el.getAttribute("bank"),
      target_group: el.getAttribute("target_group"),
      priority: Number(el.getAttribute("priority") ?? 10),
      fade_in_sec: Number(el.getAttribute("fade_in_sec") ?? 0),
      fade_out_sec: Number(el.getAttribute("fade_out_sec") ?? 0),
      duration_value: Number(el.getAttribute("duration_value") ?? 4),
      duration_unit,
      block_refs,
      timeline_ref: el.getAttribute("timeline_ref") || null,
      flash_mode: el.getAttribute("flash_mode") === "true",
    });
  });

  const timelines: TimelineDef[] = [];
  root.querySelectorAll("Timelines > Timeline").forEach((el) => {
    const tempo_map: TempoPointDef[] = [];
    el.querySelectorAll("TempoMap > Tempo").forEach((tEl) => {
      tempo_map.push({
        at_sec: Number(tEl.getAttribute("at_sec") ?? 0),
        bpm: Number(tEl.getAttribute("bpm") ?? bpm),
      });
    });
    const audioEl = el.querySelector(":scope > AudioTrack");
    const audio_track: AudioTrackDef | null = audioEl
      ? {
          file: audioEl.getAttribute("file") ?? "",
          abs_fallback: audioEl.getAttribute("abs_fallback"),
          sha256: audioEl.getAttribute("sha256"),
          offset_sec: Number(audioEl.getAttribute("offset_sec") ?? 0),
          transient_sensitivity: Number(
            audioEl.getAttribute("transient_sensitivity") ?? 0.65,
          ),
        }
      : null;

    const markers: TimelineMarkerDef[] = [];
    el.querySelectorAll(":scope > Markers > Marker").forEach((mEl) => {
      markers.push({
        id: mEl.getAttribute("id") ?? `m_${markers.length + 1}`,
        time_sec: Math.max(0, Number(mEl.getAttribute("time_sec") ?? 0)),
        label: mEl.getAttribute("label") ?? "Marker",
        color: mEl.getAttribute("color") ?? "#38bdf8",
      });
    });
    markers.sort((a, b) => a.time_sec - b.time_sec);

    const tracks: TrackDef[] = [];
    el.querySelectorAll(":scope > Track").forEach((trkEl) => {
      const clips: ClipDef[] = [];
      trkEl.querySelectorAll(":scope > Clip").forEach((cEl) => {
        const srcDurAttr = cEl.getAttribute("source_duration_sec");
        const srcDurNum = srcDurAttr !== null ? Number(srcDurAttr) : NaN;
        const automation_curves: AutomationCurveDef[] = [];
        cEl.querySelectorAll(":scope > AutomationCurve").forEach((acEl) => {
          const rawTarget = (acEl.getAttribute("target") ?? "speed")
            .trim()
            .toLowerCase();
          const target: AutomationTarget =
            rawTarget === "dimmer" || rawTarget === "opacity" ? "dimmer" : "speed";
          const keyframes: AutomationKeyframeDef[] = [];
          acEl.querySelectorAll(":scope > Keyframe").forEach((kfEl) => {
            const rawInterp = (kfEl.getAttribute("interpolation") ?? "linear")
              .trim()
              .toLowerCase();
            const interpolation: KeyframeInterpolation =
              rawInterp === "ease_in" ||
              rawInterp === "ease_out" ||
              rawInterp === "ease_in_out" ||
              rawInterp === "bezier"
                ? rawInterp
                : "linear";
            const outX = kfEl.getAttribute("out_x");
            const outY = kfEl.getAttribute("out_y");
            const inX = kfEl.getAttribute("in_x");
            const inY = kfEl.getAttribute("in_y");
            keyframes.push({
              time_sec: Math.max(0, Number(kfEl.getAttribute("time_sec") ?? 0)),
              value: Number(kfEl.getAttribute("value") ?? 1),
              interpolation,
              ...(outX !== null && outY !== null
                ? { out_handle: [Number(outX), Number(outY)] as [number, number] }
                : {}),
              ...(inX !== null && inY !== null
                ? { in_handle: [Number(inX), Number(inY)] as [number, number] }
                : {}),
            });
          });
          keyframes.sort((a, b) => a.time_sec - b.time_sec);
          if (keyframes.length > 0) {
            automation_curves.push({ target, keyframes });
          }
        });
        const refSceneAttr = cEl.getAttribute("ref_scene");
        const palOverrideAttr = cEl.getAttribute("palette_override");
        const transitionInNum = Number(cEl.getAttribute("transition_in_sec") ?? 0);
        clips.push({
          ...(refSceneAttr ? { ref_scene: refSceneAttr } : {}),
          ref_block: cEl.getAttribute("ref_block"),
          ...(palOverrideAttr ? { palette_override: palOverrideAttr } : {}),
          start_sec: Number(cEl.getAttribute("start_sec") ?? 0),
          duration_sec: Number(cEl.getAttribute("duration_sec") ?? 1),
          fade_in_sec: Number(cEl.getAttribute("fade_in_sec") ?? 0),
          fade_out_sec: Number(cEl.getAttribute("fade_out_sec") ?? 0),
          ...(Number.isFinite(transitionInNum) && transitionInNum > 1e-6
            ? { transition_in_sec: transitionInNum }
            : {}),
          inline_fx: parseFxElementsXml(cEl),
          audio_file: cEl.getAttribute("audio_file") || null,
          time_stretch: cEl.getAttribute("time_stretch") === "true" ? true : undefined,
          source_duration_sec: Number.isFinite(srcDurNum) ? srcDurNum : undefined,
          ...(automation_curves.length > 0 ? { automation_curves } : {}),
        });
      });
      const rawTrackType = trkEl.getAttribute("track_type");
      const parsedTrackType: TrackType | undefined =
        rawTrackType === "music" ||
        rawTrackType === "effect" ||
        rawTrackType === "color" ||
        rawTrackType === "untyped"
          ? rawTrackType
          : undefined;
      const rawHeightAttr = trkEl.getAttribute("height_px");
      const rawHeightNum = rawHeightAttr !== null ? Number(rawHeightAttr) : NaN;
      const parsedHeightPx = Number.isFinite(rawHeightNum)
        ? Math.round(Math.max(56, Math.min(196, rawHeightNum)))
        : undefined;
      tracks.push({
        id: trkEl.getAttribute("id") ?? `trk_${tracks.length + 1}`,
        name: trkEl.getAttribute("name") ?? "Track",
        track_type: parsedTrackType,
        target_group: trkEl.getAttribute("target_group"),
        ...(parsedHeightPx !== undefined ? { height_px: parsedHeightPx } : {}),
        clips,
      });
    });

    const parseTierLossy = (raw: string | null): EnergyTier => {
      switch ((raw ?? "").trim().toLowerCase()) {
        case "low":
          return "low";
        case "medium":
        case "med":
          return "medium";
        case "high":
          return "high";
        default:
          return "silence";
      }
    };
    const parseSectionLossy = (raw: string | null): SectionKind => {
      switch ((raw ?? "").trim().toLowerCase()) {
        case "verse":
          return "verse";
        case "pre_chorus":
        case "pre-chorus":
        case "prechorus":
          return "pre_chorus";
        case "chorus":
          return "chorus";
        case "build":
          return "build";
        case "fill":
        case "riser":
        case "fill_riser":
        case "fill/riser":
        case "fill / riser":
          return "fill";
        case "drop":
          return "drop";
        case "breakdown":
          return "breakdown";
        case "bridge":
          return "bridge";
        case "solo":
        case "instrumental":
          return "solo";
        case "outro":
          return "outro";
        default:
          return "intro";
      }
    };
    const parseVocabularyLossy = (raw: string | null): SectionVocabulary => {
      switch ((raw ?? "").trim().toLowerCase()) {
        case "song":
        case "band":
        case "pop":
        case "rock":
          return "song";
        default:
          return "electronic";
      }
    };
    const parseBoolAttr = (e: Element, attr: string, fallback: boolean): boolean => {
      const raw = e.getAttribute(attr);
      if (raw === null) return fallback;
      return raw === "true";
    };
    const atEl = el.querySelector(":scope > AutoTimeline");
    let auto_zones: AutoZoneDef[] | undefined;
    let auto_settings: AutoTimelineSettingsDef | null | undefined;
    if (atEl) {
      const zones: AutoZoneDef[] = [];
      atEl.querySelectorAll(":scope > Zone").forEach((zEl, idx) => {
        const startSec = Math.max(0, Number(zEl.getAttribute("start_sec") ?? 0) || 0);
        const endSec = Math.max(startSec, Number(zEl.getAttribute("end_sec") ?? startSec) || startSec);
        const tierOvRaw = zEl.getAttribute("tier_override");
        zones.push({
          id: zEl.getAttribute("id") ?? `z_${idx + 1}`,
          start_sec: startSec,
          end_sec: endSec,
          section: parseSectionLossy(zEl.getAttribute("section")),
          detected_tier: parseTierLossy(zEl.getAttribute("detected_tier")),
          ...(tierOvRaw && tierOvRaw.trim() ? { tier_override: parseTierLossy(tierOvRaw) } : {}),
          user_edited: zEl.getAttribute("user_edited") === "true",
        });
      });
      auto_zones = zones;
      const exclRaw = atEl.getAttribute("excluded_tiers") ?? "";
      const excluded_tiers: EnergyTier[] = exclRaw
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
        .map((s) => parseTierLossy(s));
      const scopeRaw = (atEl.getAttribute("scope") ?? "").trim().toLowerCase();
      const scope: AutoScope = scopeRaw === "loop_region" || scopeRaw === "loop" ? "loop_region" : "full";
      const tmRaw = (atEl.getAttribute("track_mode") ?? "").trim().toLowerCase();
      const track_mode: AutoTrackMode =
        tmRaw === "new_tracks" || tmRaw === "new" ? "new_tracks" : "replace_generated";
      const seedRaw = Number(atEl.getAttribute("seed"));
      const bpbRaw = Number(atEl.getAttribute("beats_per_bar"));
      const pbRaw = Number(atEl.getAttribute("phrase_bars"));
      const densRaw = Number(atEl.getAttribute("accent_density"));
      auto_settings = {
        profile_id: atEl.getAttribute("profile_id") || null,
        seed: Number.isFinite(seedRaw) && seedRaw >= 0 ? Math.floor(seedRaw) : DEFAULT_AUTO_TIMELINE_SETTINGS.seed,
        excluded_tiers,
        scope,
        track_mode,
        beats_per_bar: Number.isFinite(bpbRaw) ? Math.max(2, Math.min(8, Math.round(bpbRaw))) : DEFAULT_AUTO_TIMELINE_SETTINGS.beats_per_bar,
        phrase_bars: pbRaw === 4 || pbRaw === 8 || pbRaw === 16 ? pbRaw : DEFAULT_AUTO_TIMELINE_SETTINGS.phrase_bars,
        color_underlay: parseBoolAttr(atEl, "color_underlay", DEFAULT_AUTO_TIMELINE_SETTINGS.color_underlay),
        role_split: parseBoolAttr(atEl, "role_split", DEFAULT_AUTO_TIMELINE_SETTINGS.role_split),
        generate_markers: parseBoolAttr(atEl, "markers", DEFAULT_AUTO_TIMELINE_SETTINGS.generate_markers),
        automation_curves: parseBoolAttr(atEl, "curves", DEFAULT_AUTO_TIMELINE_SETTINGS.automation_curves),
        accents_enabled: parseBoolAttr(atEl, "accents", DEFAULT_AUTO_TIMELINE_SETTINGS.accents_enabled),
        accent_density: Number.isFinite(densRaw) ? Math.max(0, Math.min(1, densRaw)) : DEFAULT_AUTO_TIMELINE_SETTINGS.accent_density,
        snare_accents: parseBoolAttr(atEl, "snare_accents", DEFAULT_AUTO_TIMELINE_SETTINGS.snare_accents),
        drop_hits: parseBoolAttr(atEl, "drop_hits", DEFAULT_AUTO_TIMELINE_SETTINGS.drop_hits),
        vocabulary: parseVocabularyLossy(atEl.getAttribute("vocabulary")),
      };
    }

    const loopInAttr = el.getAttribute("loop_in_sec");
    const loopOutAttr = el.getAttribute("loop_out_sec");
    const loopInNum = loopInAttr !== null ? Number(loopInAttr) : NaN;
    const loopOutNum = loopOutAttr !== null ? Number(loopOutAttr) : NaN;

    timelines.push({
      id: el.getAttribute("id") ?? `tl_${timelines.length + 1}`,
      name: el.getAttribute("name") ?? "Timeline",
      duration_sec: Number(el.getAttribute("duration_sec") ?? 30),
      grid_offset_sec: Number(el.getAttribute("grid_offset_sec") ?? 0),
      tempo_map,
      audio_track,
      loop_timeline: el.getAttribute("loop_timeline") === "true",
      loop_region_enabled: el.getAttribute("loop_region_enabled") === "true",
      loop_in_sec: Number.isFinite(loopInNum) ? loopInNum : null,
      loop_out_sec: Number.isFinite(loopOutNum) ? loopOutNum : null,
      markers,
      ...(auto_zones ? { auto_zones } : {}),
      ...(auto_settings ? { auto_settings } : {}),
      tracks,
    });
  });

  const bank_colors: Record<string, string> = {};
  root.querySelectorAll("BankColors > BankColor").forEach((el) => {
    const bank = el.getAttribute("bank")?.trim();
    const color = el.getAttribute("color")?.trim();
    if (bank && color) {
      bank_colors[bank] = color;
    }
  });

  const bank_energy_tiers: Record<string, EnergyTier> = {};
  root.querySelectorAll("BankEnergyTiers > BankEnergyTier").forEach((el) => {
    const bank = el.getAttribute("bank")?.trim();
    const tierRaw = el.getAttribute("tier")?.trim().toLowerCase();
    if (
      bank &&
      (tierRaw === "silence" ||
        tierRaw === "low" ||
        tierRaw === "medium" ||
        tierRaw === "high")
    ) {
      bank_energy_tiers[bank] = tierRaw;
    }
  });

  const autopilot_color_banks: string[] = [];
  root.querySelectorAll("AutoPilotColorBanks > Bank").forEach((el) => {
    const name = el.getAttribute("name")?.trim();
    if (name && !autopilot_color_banks.includes(name)) {
      autopilot_color_banks.push(name);
    }
  });

  const key_bindings: Record<string, string> = {};
  root.querySelectorAll("KeyBindings > Binding").forEach((el) => {
    const target = el.getAttribute("target")?.trim();
    const key = el.getAttribute("key")?.trim();
    if (target && key) {
      key_bindings[target] = key;
    }
  });

  const group_mixer_strips: NonNullable<ShowStateDto["group_mixer_strips"]> = {};
  root.querySelectorAll("GroupMixerStrips > Strip").forEach((el) => {
    const group = el.getAttribute("group")?.trim();
    if (!group) return;
    group_mixer_strips[group] = {
      dimmer: Number(el.getAttribute("dimmer") ?? "1") || 0,
      hue_shift_deg: Number(el.getAttribute("hue_shift_deg") ?? "0") || 0,
      saturation: Number(el.getAttribute("saturation") ?? "1") || 1,
      strobe_enabled: el.getAttribute("strobe_enabled") === "true",
      strobe_hz: Number(el.getAttribute("strobe_hz") ?? "6") || 6,
      mode: el.getAttribute("mode")?.trim() || "normal",
    };
  });

  const splitCsvAttr = (raw: string | null): string[] =>
    (raw ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
  const optNumAttr = (el: Element, attr: string): number | null => {
    const raw = el.getAttribute(attr);
    if (raw === null || raw.trim() === "") return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  };
  const energy_profiles: EnergyProfileDef[] = [];
  root.querySelectorAll("EnergyProfiles > Profile").forEach((el) => {
    const id = el.getAttribute("id")?.trim() || `ep_${energy_profiles.length + 1}`;
    const name = el.getAttribute("name")?.trim() || `Profile ${energy_profiles.length + 1}`;
    const prof = createDefaultEnergyProfile(id, name);
    const targetBank = el.getAttribute("target_bank")?.trim();
    if (targetBank) prof.target_bank = targetBank;
    const silThresh = optNumAttr(el, "silence_threshold");
    if (silThresh != null) prof.silence_threshold = silThresh;
    const lowMed = optNumAttr(el, "low_to_med_threshold");
    if (lowMed != null) prof.low_to_med_threshold = lowMed;
    const medHigh = optNumAttr(el, "med_to_high_threshold");
    if (medHigh != null) prof.med_to_high_threshold = medHigh;
    const hyst = optNumAttr(el, "hysteresis");
    if (hyst != null) prof.hysteresis = hyst;
    const att = optNumAttr(el, "attack_sec");
    if (att != null) prof.attack_sec = att;
    const rel = optNumAttr(el, "release_sec");
    if (rel != null) prof.release_sec = rel;
    const agcWin = optNumAttr(el, "agc_window_sec");
    if (agcWin != null) prof.agc_window_sec = agcWin;
    const palFade = optNumAttr(el, "palette_fade_sec");
    if (palFade != null) prof.palette_fade_sec = palFade;
    const fbBpm = optNumAttr(el, "fallback_bpm");
    if (fbBpm != null) prof.fallback_bpm = fbBpm;
    const styleAdapt = optNumAttr(el, "style_adaptation");
    if (styleAdapt != null) prof.style_adaptation = Math.max(0, Math.min(1, styleAdapt));
    prof.preserve_color_scene_ids = splitCsvAttr(el.getAttribute("preserve_color_scene_ids"));
    el.querySelectorAll(":scope > Tier").forEach((tEl) => {
      const tName = (tEl.getAttribute("name") ?? "").trim().toLowerCase();
      const tier: EnergyTier =
        tName === "low" || tName === "medium" || tName === "high" || tName === "silence"
          ? tName
          : tName === "med"
            ? "medium"
            : "silence";
      const kickRaw = tEl.getAttribute("kick_flash_enabled");
      const kickFlash: boolean | null =
        kickRaw === "true" ? true : kickRaw === "false" ? false : null;
      const divNum = optNumAttr(tEl, "kick_flash_divider");
      const rule = {
        scene_ids: splitCsvAttr(tEl.getAttribute("scene_ids")),
        palette_ids: splitCsvAttr(tEl.getAttribute("palette_ids")),
        keep_baked_scene_colors: tEl.getAttribute("keep_baked_scene_colors") === "true",
        effect_rotate_beats: Math.max(0, optNumAttr(tEl, "effect_rotate_beats") ?? 0),
        color_rotate_beats: Math.max(0, optNumAttr(tEl, "color_rotate_beats") ?? 0),
        effect_rotate_auto: tEl.getAttribute("effect_rotate_auto") === "true",
        color_rotate_auto: tEl.getAttribute("color_rotate_auto") === "true",
        speed_multiplier: optNumAttr(tEl, "speed_multiplier"),
        transition_fade_sec: optNumAttr(tEl, "transition_fade_sec"),
        kick_flash_enabled: kickFlash,
        kick_flash_divider: divNum != null ? Math.max(1, Math.min(32, Math.round(divNum))) : 4,
        dimmer_ceiling: optNumAttr(tEl, "dimmer_ceiling"),
      };
      prof[tier] = rule;
    });
    energy_profiles.push(prof);
  });

  const midi_mappings: MidiBindingDef[] = [];
  doc
    .querySelectorAll("MidiMappings > Binding, MidiMappings > MidiBinding")
    .forEach((el) => {
      const kindRaw = (el.getAttribute("kind") || "note").trim().toLowerCase();
      const kind: MidiBindingDef["kind"] =
        kindRaw === "control_change" || kindRaw === "cc"
          ? "control_change"
          : "note";
      const targetType = (el.getAttribute("target_type") || "")
        .trim()
        .toLowerCase();
      const targetRef = (el.getAttribute("target_ref") || "").trim();
      const multRaw = Number.parseFloat(el.getAttribute("multiplier") || "");
      let target: MidiTarget | null = null;
      switch (targetType) {
        case "grand_master":
          target = { type: "grand_master" };
          break;
        case "blackout":
          target = { type: "blackout" };
          break;
        case "tap_tempo":
          target = { type: "tap_tempo" };
          break;
        case "flash_strobe":
          target = { type: "flash_strobe" };
          break;
        case "speed_multiplier":
          target = {
            type: "speed_multiplier",
            multiplier: Number.isFinite(multRaw)
              ? Math.max(0, Math.min(8, multRaw))
              : 1.0,
          };
          break;
        case "speed_freeze":
          target = { type: "speed_freeze" };
          break;
        case "group_dimmer":
          if (targetRef) {
            target = { type: "group_dimmer", group_id: targetRef };
          }
          break;
        case "scene_trigger":
          if (targetRef) {
            target = { type: "scene_trigger", scene_id: targetRef };
          }
          break;
        case "autopilot_toggle":
          target = { type: "autopilot_toggle" };
          break;
        case "autopilot_lock_tier":
          target = { type: "autopilot_lock_tier" };
          break;
        case "autopilot_next_scene":
          target = { type: "autopilot_next_scene" };
          break;
        case "autopilot_next_color":
          target = { type: "autopilot_next_color" };
          break;
        case "midi_bank_prev":
          target = { type: "midi_bank_prev" };
          break;
        case "midi_bank_next":
          target = { type: "midi_bank_next" };
          break;
        case "midi_bank_select": {
          const bk = Number.parseInt(targetRef, 10);
          if (Number.isFinite(bk)) {
            target = { type: "midi_bank_select", bank: Math.max(0, Math.min(7, bk)) };
          }
          break;
        }
        case "hazer_arm":
          if (targetRef) target = { type: "hazer_arm", lane_id: targetRef };
          break;
        case "hazer_burst":
          if (targetRef) target = { type: "hazer_burst", lane_id: targetRef };
          break;
        case "hazer_level":
          if (targetRef) target = { type: "hazer_level", lane_id: targetRef };
          break;
      }
      if (!target) return;
      const chRaw = Number.parseInt(el.getAttribute("channel") || "", 10);
      const channel = Number.isFinite(chRaw)
        ? Math.max(0, Math.min(255, chRaw))
        : 255;
      const numRaw = Number.parseInt(el.getAttribute("number") || "", 10);
      const number = Number.isFinite(numRaw) ? numRaw & 0x7f : 0;
      const bankRaw = el.getAttribute("bank");
      const parsedBank =
        bankRaw !== null && bankRaw !== ""
          ? Number.parseInt(bankRaw, 10)
          : Number.NaN;
      const bank = Number.isFinite(parsedBank)
        ? Math.max(0, Math.min(7, parsedBank))
        : undefined;
      const fbAttr = el.getAttribute("feedback");
      const feedback_enabled = fbAttr === null ? true : fbAttr !== "false";
      const fbOnRaw = Number.parseInt(el.getAttribute("feedback_on") || "", 10);
      const feedback_on_value = Number.isFinite(fbOnRaw) ? fbOnRaw & 0x7f : 127;
      const fbOffRaw = Number.parseInt(el.getAttribute("feedback_off") || "", 10);
      const feedback_off_value = Number.isFinite(fbOffRaw) ? fbOffRaw & 0x7f : 0;
      const fbIdleAttr = el.getAttribute("feedback_idle");
      const fbIdleRaw = fbIdleAttr !== null ? Number.parseInt(fbIdleAttr, 10) : Number.NaN;
      const feedback_idle_value = Number.isFinite(fbIdleRaw) ? fbIdleRaw & 0x7f : undefined;
      const fbChAttr = el.getAttribute("feedback_channel");
      const fbChRaw = fbChAttr !== null ? Number.parseInt(fbChAttr, 10) : Number.NaN;
      const feedback_channel = Number.isFinite(fbChRaw) ? fbChRaw & 0x0f : undefined;
      const rawId = (el.getAttribute("id") || "").trim();
      midi_mappings.push({
        id: rawId || `midi_${midi_mappings.length + 1}`,
        channel,
        kind,
        number,
        target,
        ...(bank !== undefined ? { bank } : {}),
        feedback_enabled,
        feedback_on_value,
        feedback_off_value,
        ...(feedback_idle_value !== undefined ? { feedback_idle_value } : {}),
        ...(feedback_channel !== undefined ? { feedback_channel } : {}),
      });
    });

  const hazer_lanes: HazerLaneDef[] = [];
  doc.querySelectorAll("HazerLanes > HazerLane").forEach((el) => {
    const id = (el.getAttribute("id") || "").trim();
    const name = (el.getAttribute("name") || id || "Hazer").trim();
    const universe = Number.parseInt(el.getAttribute("universe") || "1", 10);
    const output_channel = Number.parseInt(
      el.getAttribute("output_channel") || "0",
      10,
    );
    if (!id || !Number.isFinite(universe) || universe < 1) return;
    if (!Number.isFinite(output_channel) || output_channel < 1 || output_channel > 512) return;
    const fanRaw = Number.parseInt(el.getAttribute("fan_channel") || "", 10);
    const maxDmxRaw = Number.parseInt(el.getAttribute("max_output_dmx") || "255", 10);
    const maxBurstRaw = Number.parseFloat(el.getAttribute("max_burst_sec") || "10");
    const cooldownRaw = Number.parseFloat(el.getAttribute("cooldown_sec") || "0");
    const fixture_id = el.getAttribute("fixture_id")?.trim() || null;
    hazer_lanes.push({
      id,
      name,
      universe,
      output_channel,
      fan_channel:
        Number.isFinite(fanRaw) && fanRaw >= 1 && fanRaw <= 512 ? fanRaw : null,
      max_output_dmx: Number.isFinite(maxDmxRaw)
        ? Math.max(1, Math.min(255, maxDmxRaw))
        : 255,
      max_burst_sec: Number.isFinite(maxBurstRaw)
        ? Math.max(1, Math.min(60, maxBurstRaw))
        : 10,
      cooldown_sec: Number.isFinite(cooldownRaw)
        ? Math.max(0, Math.min(120, cooldownRaw))
        : 0,
      fixture_id,
    });
  });

  return {
    version,
    name,
    bpm,
    read_only_newer_version: false,
    network_outputs: {
      frame_rate_hz: 44,
      adapter: "auto",
      subnet: null,
      offline_fallback: true,
      artsync: true,
      universes: universes.length > 0 ? universes : DEFAULT_UNIVERSES,
    },
    color_palettes,
    dimmer_palettes,
    position_palettes,
    beam_palettes,
    patch,
    groups,
    fx_library,
    scenes,
    timelines,
    bank_colors,
    bank_energy_tiers,
    autopilot_color_banks,
    key_bindings,
    group_mixer_strips,
    midi_mappings,
    energy_profiles,
    hazer_lanes,
  };
}
