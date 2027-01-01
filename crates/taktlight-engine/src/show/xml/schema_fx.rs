use serde::{Deserialize, Serialize};

use super::types::*;

#[derive(Debug, Serialize, Deserialize)]
pub(super) enum FxElementXml {
    StaticTrait {
        #[serde(rename = "@trait")]
        trait_name: String,
        #[serde(rename = "@op")]
        op: String,
        #[serde(
            rename = "@target_group",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        target_group: Option<String>,
        #[serde(
            rename = "@palette_ref",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        palette_ref: Option<String>,
        #[serde(
            rename = "@value_start",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        value_start: Option<f32>,
        #[serde(
            rename = "@value_end",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        value_end: Option<f32>,
        #[serde(
            rename = "@hex_start",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        hex_start: Option<String>,
        #[serde(rename = "@hex_end", default, skip_serializing_if = "Option::is_none")]
        hex_end: Option<String>,
        #[serde(
            rename = "@shutter_mode",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        shutter_mode: Option<String>,
        #[serde(rename = "@order", default, skip_serializing_if = "Option::is_none")]
        order: Option<String>,
    },
    Curve1D {
        #[serde(rename = "@trait")]
        trait_name: String,
        #[serde(rename = "@op")]
        op: String,
        #[serde(rename = "@waveform")]
        waveform: String,
        #[serde(rename = "@amplitude")]
        amplitude: f32,
        #[serde(rename = "@offset", default)]
        offset: f32,
        #[serde(
            rename = "@rate_beats",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        rate_beats: Option<f32>,
        #[serde(rename = "@speed_hz", default, skip_serializing_if = "Option::is_none")]
        speed_hz: Option<f32>,
        #[serde(
            rename = "@rate_cycles",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        rate_cycles: Option<f32>,
        #[serde(rename = "@phase_deg", default)]
        phase_deg: f32,
        #[serde(rename = "@phase_spread_deg", default)]
        phase_spread_deg: f32,
        #[serde(rename = "@duty", default, skip_serializing_if = "Option::is_none")]
        duty: Option<f32>,
        #[serde(rename = "@grayscale", default, skip_serializing_if = "is_false")]
        grayscale: bool,
        #[serde(rename = "@color_width", default = "default_one")]
        color_width: f32,
        #[serde(rename = "@gradient", default = "default_one")]
        gradient: f32,
        #[serde(rename = "@angle_deg", default)]
        angle_deg: f32,
        #[serde(
            rename = "@fx_kind_tag",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        fx_kind_tag: Option<String>,
        #[serde(
            rename = "@inline_colors",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        inline_colors: Option<String>,
        #[serde(
            rename = "@value_stops",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        value_stops: Option<String>,
        #[serde(
            rename = "@palette_ref",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        palette_ref: Option<String>,
        #[serde(rename = "@order", default, skip_serializing_if = "Option::is_none")]
        order: Option<String>,
    },
    StepChase {
        #[serde(rename = "@trait")]
        trait_name: String,
        #[serde(rename = "@op")]
        op: String,
        #[serde(
            rename = "@step_beats",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        step_beats: Option<f32>,
        #[serde(rename = "@speed_hz", default, skip_serializing_if = "Option::is_none")]
        speed_hz: Option<f32>,
        #[serde(
            rename = "@rate_cycles",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        rate_cycles: Option<f32>,
        #[serde(rename = "@one_way", default = "default_true")]
        one_way: bool,
        #[serde(
            rename = "@pixels_on",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        pixels_on: Option<u16>,
        #[serde(
            rename = "@active_ratio",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        active_ratio: Option<f32>,
        #[serde(rename = "@fade", default)]
        fade: f32,
        #[serde(rename = "@amplitude", default = "default_one")]
        amplitude: f32,
        #[serde(
            rename = "@palette_ref",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        palette_ref: Option<String>,
        #[serde(
            rename = "@chase_color",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        chase_color_hex: Option<String>,
        #[serde(rename = "@bg_color", default, skip_serializing_if = "Option::is_none")]
        bg_color_hex: Option<String>,
        #[serde(
            rename = "@chase_colors",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        chase_colors: Option<String>,
        #[serde(
            rename = "@color_mode",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        color_mode: Option<String>,
        #[serde(
            rename = "@lead_fade",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        lead_fade: Option<f32>,
        #[serde(
            rename = "@tail_fade",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        tail_fade: Option<f32>,
        #[serde(rename = "@order", default, skip_serializing_if = "Option::is_none")]
        order: Option<String>,
    },
    SpatialShader2D {
        #[serde(rename = "@trait")]
        trait_name: String,
        #[serde(rename = "@op")]
        op: String,
        #[serde(rename = "@shader")]
        shader: String,
        #[serde(
            rename = "@palette_ref",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        palette_ref: Option<String>,
        #[serde(
            rename = "@rate_beats",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        rate_beats: Option<f32>,
        #[serde(rename = "@speed_hz", default, skip_serializing_if = "Option::is_none")]
        speed_hz: Option<f32>,
        #[serde(
            rename = "@rate_cycles",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        rate_cycles: Option<f32>,
        #[serde(
            rename = "@phase_offset",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        phase_offset: Option<f32>,
        #[serde(rename = "@spatial_freq", default = "default_one")]
        spatial_freq: f32,
        #[serde(rename = "@color_width", default = "default_one")]
        color_width: f32,
        #[serde(rename = "@gradient", default = "default_one")]
        gradient: f32,
        #[serde(rename = "@grayscale", default, skip_serializing_if = "is_false")]
        grayscale: bool,
        #[serde(
            rename = "@transform",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        transform: Option<String>,
        #[serde(
            rename = "@inline_colors",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        inline_colors: Option<String>,
        #[serde(
            rename = "@value_stops",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        value_stops: Option<String>,
        #[serde(rename = "@direction_deg", default)]
        direction_deg: f32,
        #[serde(rename = "@center_x", default = "default_half")]
        center_x: f32,
        #[serde(rename = "@center_y", default = "default_half")]
        center_y: f32,
        #[serde(
            rename = "@box_half_x",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        box_half_x: Option<f32>,
        #[serde(
            rename = "@box_half_y",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        box_half_y: Option<f32>,
    },
    SceneSequence {
        #[serde(
            rename = "@playback_mode",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        playback_mode: Option<String>,
        #[serde(
            rename = "@random_next_scene",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        random_next_scene: Option<bool>,
        #[serde(
            rename = "@clear_color_mix_on_go",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        clear_color_mix_on_go: Option<bool>,
        #[serde(rename = "Step", default)]
        steps: Vec<SceneSequenceStepXml>,
    },
    Motion2D {
        #[serde(rename = "@op", default = "default_ltp")]
        op: String,
        #[serde(rename = "@shape", default = "default_circle")]
        shape: String,
        #[serde(rename = "@center_pan", default = "default_half")]
        center_pan: f32,
        #[serde(rename = "@center_tilt", default = "default_half")]
        center_tilt: f32,
        #[serde(rename = "@pan_amplitude", default = "default_motion_amp")]
        pan_amplitude: f32,
        #[serde(rename = "@tilt_amplitude", default = "default_motion_amp")]
        tilt_amplitude: f32,
        #[serde(
            rename = "@rate_beats",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        rate_beats: Option<f32>,
        #[serde(rename = "@speed_hz", default, skip_serializing_if = "Option::is_none")]
        speed_hz: Option<f32>,
        #[serde(
            rename = "@rate_cycles",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        rate_cycles: Option<f32>,
        #[serde(rename = "@phase_deg", default)]
        phase_deg: f32,
        #[serde(rename = "@phase_spread_deg", default)]
        phase_spread_deg: f32,
        #[serde(rename = "@lissajous_ratio_x", default = "default_one")]
        lissajous_ratio_x: f32,
        #[serde(rename = "@lissajous_ratio_y", default = "default_two")]
        lissajous_ratio_y: f32,
        #[serde(rename = "@lissajous_phase_deg", default = "default_ninety")]
        lissajous_phase_deg: f32,
        #[serde(
            rename = "@palette_ref",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        palette_ref: Option<String>,
        #[serde(rename = "@order", default, skip_serializing_if = "Option::is_none")]
        order: Option<String>,
    },
    Strobe {
        #[serde(rename = "@op", default = "default_ltp")]
        op: String,
        #[serde(rename = "@mode", default = "default_strobe_mode")]
        mode: String,
        #[serde(
            rename = "@hardware_shutter",
            default,
            skip_serializing_if = "is_false"
        )]
        hardware_shutter: bool,
        #[serde(rename = "@rate_hz", default, skip_serializing_if = "Option::is_none")]
        rate_hz: Option<f32>,
        #[serde(
            rename = "@rate_beats",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        rate_beats: Option<f32>,
        #[serde(rename = "@duty", default = "default_strobe_duty")]
        duty: f32,
        #[serde(rename = "@amplitude", default = "default_one")]
        amplitude: f32,
        #[serde(
            rename = "@flash_color",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        flash_color_hex: Option<String>,
        #[serde(rename = "@order", default, skip_serializing_if = "Option::is_none")]
        order: Option<String>,
    },
    AudioMeter {
        #[serde(rename = "@op", default = "default_ltp")]
        op: String,
        #[serde(rename = "@source", default = "default_audio_source")]
        source: String,
        #[serde(rename = "@color_mode", default = "default_audio_color_mode")]
        color_mode: String,
        #[serde(
            rename = "@color_hex",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        color_hex: Option<String>,
        #[serde(
            rename = "@palette_ref",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        palette_ref: Option<String>,
        #[serde(rename = "@sensitivity", default = "default_one")]
        sensitivity: f32,
        #[serde(rename = "@peak_hold", default = "default_true")]
        peak_hold: bool,
        #[serde(rename = "@studio_preview", default, skip_serializing_if = "is_false")]
        studio_preview: bool,
        #[serde(rename = "@order", default, skip_serializing_if = "Option::is_none")]
        order: Option<String>,
    },
    StepPhaser {
        #[serde(rename = "@op", default = "default_ltp")]
        op: String,
        #[serde(
            rename = "@rate_beats",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        rate_beats: Option<f32>,
        #[serde(rename = "@speed_hz", default, skip_serializing_if = "Option::is_none")]
        speed_hz: Option<f32>,
        #[serde(
            rename = "@rate_cycles",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        rate_cycles: Option<f32>,
        #[serde(rename = "@phase_deg", default)]
        phase_deg: f32,
        #[serde(rename = "@phase_spread_deg", default)]
        phase_spread_deg: f32,
        #[serde(rename = "@order", default, skip_serializing_if = "Option::is_none")]
        order: Option<String>,
        #[serde(rename = "PhaserStep", default)]
        steps: Vec<StepPhaserStepXml>,
    },
    SceneStack {
        #[serde(rename = "Entry", default)]
        entries: Vec<SceneStackEntryXml>,
        #[serde(
            rename = "InlineOverrides",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        inline_overrides: Option<InlineOverridesXml>,
    },
    AutomationCurve {
        #[serde(rename = "@target")]
        target: String,
        #[serde(rename = "Keyframe", default)]
        keyframes: Vec<AutomationKeyframeXml>,
    },
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct SceneStackEntryXml {
    #[serde(rename = "@scene_id")]
    pub(super) scene_id: String,
    #[serde(rename = "@muted", default, skip_serializing_if = "is_false")]
    pub(super) muted: bool,
    #[serde(rename = "@weight", default = "default_one")]
    pub(super) weight: f32,
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct InlineOverridesXml {
    #[serde(rename = "$value", default)]
    pub(super) elements: Vec<FxElementXml>,
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct StepPhaserStepXml {
    #[serde(rename = "@width", default = "default_one")]
    pub(super) width: f32,
    #[serde(rename = "@hold", default)]
    pub(super) hold: f32,
    #[serde(rename = "@transition", default = "default_smooth")]
    pub(super) transition: String,
    #[serde(rename = "@dimmer", default, skip_serializing_if = "Option::is_none")]
    pub(super) dimmer: Option<f32>,
    #[serde(rename = "@color", default, skip_serializing_if = "Option::is_none")]
    pub(super) color: Option<String>,
    #[serde(rename = "@pan", default, skip_serializing_if = "Option::is_none")]
    pub(super) pan: Option<f32>,
    #[serde(rename = "@tilt", default, skip_serializing_if = "Option::is_none")]
    pub(super) tilt: Option<f32>,
    #[serde(
        rename = "@position_palette_ref",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) position_palette_ref: Option<String>,
    #[serde(rename = "@zoom", default, skip_serializing_if = "Option::is_none")]
    pub(super) zoom: Option<f32>,
    #[serde(rename = "@focus", default, skip_serializing_if = "Option::is_none")]
    pub(super) focus: Option<f32>,
    #[serde(
        rename = "@shutter_mode",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) shutter_mode: Option<String>,
    #[serde(
        rename = "@shutter_hz",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) shutter_hz: Option<f32>,
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct AutomationKeyframeXml {
    #[serde(rename = "@time_sec")]
    pub(super) time_sec: f64,
    #[serde(rename = "@value")]
    pub(super) value: f32,
    #[serde(
        rename = "@interpolation",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) interpolation: Option<String>,
    #[serde(rename = "@out_x", default, skip_serializing_if = "Option::is_none")]
    pub(super) out_x: Option<f32>,
    #[serde(rename = "@out_y", default, skip_serializing_if = "Option::is_none")]
    pub(super) out_y: Option<f32>,
    #[serde(rename = "@in_x", default, skip_serializing_if = "Option::is_none")]
    pub(super) in_x: Option<f32>,
    #[serde(rename = "@in_y", default, skip_serializing_if = "Option::is_none")]
    pub(super) in_y: Option<f32>,
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct SceneSequenceStepXml {
    #[serde(rename = "@scene_id")]
    pub(super) scene_id: String,
    #[serde(rename = "@duration_value", default = "default_beats")]
    pub(super) duration_value: f32,
    #[serde(
        rename = "@duration_unit",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) duration_unit: Option<String>,
    #[serde(rename = "@fade_sec", default)]
    pub(super) fade_sec: f32,
    #[serde(rename = "@note", default, skip_serializing_if = "Option::is_none")]
    pub(super) note: Option<String>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub(super) struct ScenesXml {
    #[serde(rename = "Scene", default)]
    pub(super) scenes: Vec<SceneXml>,
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct SceneXml {
    #[serde(rename = "@id")]
    pub(super) id: String,
    #[serde(rename = "@name")]
    pub(super) name: String,
    #[serde(rename = "@bank", default, skip_serializing_if = "Option::is_none")]
    pub(super) bank: Option<String>,
    #[serde(
        rename = "@target_group",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) target_group: Option<String>,
    #[serde(rename = "@priority", default = "default_scene_priority")]
    pub(super) priority: i32,
    #[serde(rename = "@fade_in_sec", default)]
    pub(super) fade_in_sec: f32,
    #[serde(rename = "@fade_out_sec", default)]
    pub(super) fade_out_sec: f32,
    #[serde(rename = "@duration_value", default = "default_beats")]
    pub(super) duration_value: f32,
    #[serde(
        rename = "@duration_unit",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) duration_unit: Option<String>,
    #[serde(
        rename = "@timeline_ref",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) timeline_ref: Option<String>,
    #[serde(rename = "@flash_mode", default, skip_serializing_if = "is_false")]
    pub(super) flash_mode: bool,
    #[serde(rename = "BlockRef", default)]
    pub(super) block_refs: Vec<BlockRefXml>,
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct BlockRefXml {
    #[serde(rename = "@ref")]
    pub(super) ref_id: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub(super) struct TimelinesXml {
    #[serde(rename = "Timeline", default)]
    pub(super) timelines: Vec<TimelineXml>,
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct TimelineXml {
    #[serde(rename = "@id")]
    pub(super) id: String,
    #[serde(rename = "@name")]
    pub(super) name: String,
    #[serde(rename = "@duration_sec")]
    pub(super) duration_sec: f64,
    #[serde(rename = "@grid_offset_sec", default)]
    pub(super) grid_offset_sec: f64,
    #[serde(rename = "@loop_timeline", default, skip_serializing_if = "is_false")]
    pub(super) loop_timeline: bool,
    #[serde(
        rename = "@loop_region_enabled",
        default,
        skip_serializing_if = "is_false"
    )]
    pub(super) loop_region_enabled: bool,
    #[serde(
        rename = "@loop_in_sec",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) loop_in_sec: Option<f64>,
    #[serde(
        rename = "@loop_out_sec",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) loop_out_sec: Option<f64>,
    #[serde(rename = "TempoMap", default)]
    pub(super) tempo_map: TempoMapXml,
    #[serde(
        rename = "AudioTrack",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) audio_track: Option<AudioTrackXml>,
    #[serde(
        rename = "AutoTimeline",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) auto_timeline: Option<AutoTimelineXml>,
    #[serde(
        rename = "Markers",
        default,
        skip_serializing_if = "MarkersXml::is_empty"
    )]
    pub(super) markers: MarkersXml,
    #[serde(rename = "Track", default)]
    pub(super) tracks: Vec<TrackXml>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub(super) struct AutoTimelineXml {
    #[serde(rename = "@seed", default)]
    pub(super) seed: Option<u64>,
    #[serde(
        rename = "@profile_id",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) profile_id: Option<String>,
    #[serde(
        rename = "@excluded_tiers",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) excluded_tiers: Option<String>,
    #[serde(rename = "@scope", default, skip_serializing_if = "Option::is_none")]
    pub(super) scope: Option<String>,
    #[serde(
        rename = "@track_mode",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) track_mode: Option<String>,
    #[serde(
        rename = "@beats_per_bar",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) beats_per_bar: Option<u8>,
    #[serde(
        rename = "@phrase_bars",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) phrase_bars: Option<u8>,
    #[serde(
        rename = "@color_underlay",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) color_underlay: Option<bool>,
    #[serde(
        rename = "@role_split",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) role_split: Option<bool>,
    #[serde(rename = "@markers", default, skip_serializing_if = "Option::is_none")]
    pub(super) markers: Option<bool>,
    #[serde(rename = "@curves", default, skip_serializing_if = "Option::is_none")]
    pub(super) curves: Option<bool>,
    #[serde(rename = "@accents", default, skip_serializing_if = "Option::is_none")]
    pub(super) accents: Option<bool>,
    #[serde(
        rename = "@accent_density",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) accent_density: Option<f32>,
    #[serde(
        rename = "@snare_accents",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) snare_accents: Option<bool>,
    #[serde(
        rename = "@drop_hits",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) drop_hits: Option<bool>,
    #[serde(
        rename = "@vocabulary",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) vocabulary: Option<String>,
    #[serde(rename = "Zone", default)]
    pub(super) zones: Vec<ZoneXml>,
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct ZoneXml {
    #[serde(rename = "@id")]
    pub(super) id: String,
    #[serde(rename = "@start_sec")]
    pub(super) start_sec: f64,
    #[serde(rename = "@end_sec")]
    pub(super) end_sec: f64,
    #[serde(rename = "@section")]
    pub(super) section: String,
    #[serde(rename = "@detected_tier")]
    pub(super) detected_tier: String,
    #[serde(
        rename = "@tier_override",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) tier_override: Option<String>,
    #[serde(rename = "@user_edited", default, skip_serializing_if = "is_false")]
    pub(super) user_edited: bool,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub(super) struct MarkersXml {
    #[serde(rename = "Marker", default)]
    pub(super) markers: Vec<MarkerXml>,
}

impl MarkersXml {
    fn is_empty(&self) -> bool {
        self.markers.is_empty()
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct MarkerXml {
    #[serde(rename = "@id")]
    pub(super) id: String,
    #[serde(rename = "@time_sec")]
    pub(super) time_sec: f64,
    #[serde(rename = "@label")]
    pub(super) label: String,
    #[serde(rename = "@color", default = "default_marker_color")]
    pub(super) color: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub(super) struct TempoMapXml {
    #[serde(rename = "Tempo", default)]
    pub(super) tempos: Vec<TempoXml>,
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct TempoXml {
    #[serde(rename = "@at_sec")]
    pub(super) at_sec: f64,
    #[serde(rename = "@bpm")]
    pub(super) bpm: f32,
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct AudioTrackXml {
    #[serde(rename = "@file")]
    pub(super) file: String,
    #[serde(
        rename = "@abs_fallback",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) abs_fallback: Option<String>,
    #[serde(rename = "@sha256", default, skip_serializing_if = "Option::is_none")]
    pub(super) sha256: Option<String>,
    #[serde(rename = "@offset_sec", default)]
    pub(super) offset_sec: f64,
    #[serde(rename = "@transient_sensitivity", default = "default_sensitivity")]
    pub(super) transient_sensitivity: f32,
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct TrackXml {
    #[serde(rename = "@id")]
    pub(super) id: String,
    #[serde(rename = "@name")]
    pub(super) name: String,
    #[serde(
        rename = "@track_type",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) track_type: Option<String>,
    #[serde(
        rename = "@target_group",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) target_group: Option<String>,
    #[serde(
        rename = "@height_px",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) height_px: Option<u16>,
    #[serde(rename = "Clip", default)]
    pub(super) clips: Vec<ClipXml>,
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct ClipXml {
    #[serde(
        rename = "@ref_scene",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) ref_scene: Option<String>,
    #[serde(
        rename = "@ref_block",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) ref_block: Option<String>,
    #[serde(
        rename = "@palette_override",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) palette_override: Option<String>,
    #[serde(rename = "@start_sec")]
    pub(super) start_sec: f64,
    #[serde(rename = "@duration_sec")]
    pub(super) duration_sec: f64,
    #[serde(rename = "@fade_in_sec", default)]
    pub(super) fade_in_sec: f32,
    #[serde(rename = "@fade_out_sec", default)]
    pub(super) fade_out_sec: f32,
    #[serde(
        rename = "@transition_in_sec",
        default,
        skip_serializing_if = "is_zero_f32"
    )]
    pub(super) transition_in_sec: f32,
    #[serde(
        rename = "@audio_file",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) audio_file: Option<String>,
    #[serde(rename = "@time_stretch", default)]
    pub(super) time_stretch: bool,
    #[serde(
        rename = "@source_duration_sec",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) source_duration_sec: Option<f64>,
    #[serde(rename = "$value", default)]
    pub(super) elements: Vec<FxElementXml>,
}
