use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::File;
use std::io::Read;
use std::net::Ipv4Addr;
use std::path::{Path, PathBuf};
use std::str::FromStr;

use quick_xml::de::from_str as xml_from_str;
use quick_xml::se::Serializer;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::audio::autopilot::{EnergyProfileDef, EnergyTierRuleDef};
use crate::audio::energy::EnergyTier;
use crate::midi::{MidiBindingDef, MidiMessageKind, MidiTarget, MAX_MIDI_BANKS, MIDI_CHANNEL_OMNI};
use crate::protocol::usb_dmx::UsbDmxProfile;
use crate::state::plan::{ArtNetOutputMode, ProtocolKind, SacnOutputMode, UniverseConfig};

use super::auto_timeline_def::{
    AutoScope, AutoTimelineSettingsDef, AutoTrackMode, AutoZoneDef, SectionKind, SectionVocabulary,
};
use super::patch::{
    validate_patch_no_collisions, FixtureCalibration, FixtureInstance, FixtureRole, StageBounds,
    WhiteMode,
};
use super::spatial::{GridPos, OrderRule};
use super::ShowError;

pub const CURRENT_SHOW_SCHEMA_VERSION: &str = "1.6";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ColorPaletteDef {
    pub id: String,
    pub name: String,
    pub hex_start: String,
    pub hex_end: String,
    #[serde(default)]
    pub colors: Vec<String>,
}

impl ColorPaletteDef {
    pub fn effective_colors(&self) -> Vec<String> {
        if !self.colors.is_empty() {
            self.colors.clone()
        } else {
            vec![self.hex_start.clone(), self.hex_end.clone()]
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum DurationUnit {
    #[default]
    Beats,
    Seconds,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum SequencePlaybackMode {
    #[default]
    Loop,
    OneShot,
    Bounce,
    Random,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SceneSequenceStepDef {
    pub scene_id: String,
    #[serde(default = "default_beats")]
    pub duration_value: f32,
    #[serde(default)]
    pub duration_unit: DurationUnit,
    #[serde(default)]
    pub fade_sec: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DimmerPaletteDef {
    pub id: String,
    pub name: String,
    pub value_start: f32,
    pub value_end: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PositionPaletteDef {
    pub id: String,
    pub name: String,
    #[serde(default = "default_half")]
    pub pan: f32,
    #[serde(default = "default_half")]
    pub tilt: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct BeamPaletteDef {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub zoom: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub focus: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub iris: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gobo_slot: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gobo_rotation: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prism: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prism_rotation: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub frost: Option<f32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SceneStackEntryDef {
    pub scene_id: String,
    #[serde(default, skip_serializing_if = "is_false")]
    pub muted: bool,
    #[serde(default = "default_one")]
    pub weight: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StepPhaserStepDef {
    #[serde(default = "default_one")]
    pub width: f32,
    #[serde(default)]
    pub hold: f32,
    #[serde(default = "default_smooth")]
    pub transition: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dimmer: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pan: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tilt: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub position_palette_ref: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub zoom: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub focus: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shutter_mode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shutter_hz: Option<f32>,
}

fn default_smooth() -> String {
    "smooth".to_string()
}

fn default_audio_source() -> String {
    "bass".to_string()
}

fn default_audio_color_mode() -> String {
    "classic_vu".to_string()
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum FxElementDef {
    StaticTrait {
        #[serde(rename = "trait")]
        trait_name: String,
        op: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        target_group: Option<String>,
        #[serde(default)]
        palette_ref: Option<String>,
        #[serde(default)]
        value_start: Option<f32>,
        #[serde(default)]
        value_end: Option<f32>,
        #[serde(default)]
        hex_start: Option<String>,
        #[serde(default)]
        hex_end: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        shutter_mode: Option<String>,
        #[serde(default)]
        order: Option<OrderRule>,
    },
    #[serde(rename = "curve_1d")]
    Curve1D {
        #[serde(rename = "trait")]
        trait_name: String,
        op: String,
        waveform: String,
        amplitude: f32,
        #[serde(default)]
        offset: f32,
        #[serde(default)]
        rate_beats: Option<f32>,
        #[serde(default)]
        speed_hz: Option<f32>,
        #[serde(default)]
        rate_cycles: Option<f32>,
        #[serde(default)]
        phase_deg: f32,
        #[serde(default)]
        phase_spread_deg: f32,
        #[serde(default)]
        duty: Option<f32>,
        #[serde(default)]
        grayscale: bool,
        #[serde(default = "default_one")]
        color_width: f32,
        #[serde(default = "default_one")]
        gradient: f32,
        #[serde(default)]
        angle_deg: f32,
        #[serde(default)]
        fx_kind_tag: Option<String>,
        #[serde(default)]
        inline_colors: Vec<String>,
        #[serde(default)]
        value_stops: Vec<f32>,
        #[serde(default)]
        palette_ref: Option<String>,
        #[serde(default)]
        order: Option<OrderRule>,
    },
    StepChase {
        #[serde(rename = "trait")]
        trait_name: String,
        op: String,
        #[serde(default)]
        step_beats: Option<f32>,
        #[serde(default)]
        speed_hz: Option<f32>,
        #[serde(default)]
        rate_cycles: Option<f32>,
        #[serde(default = "default_true")]
        one_way: bool,
        #[serde(default)]
        pixels_on: Option<u16>,
        #[serde(default)]
        active_ratio: Option<f32>,
        #[serde(default)]
        fade: f32,
        #[serde(default = "default_one")]
        amplitude: f32,
        #[serde(default)]
        palette_ref: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        chase_color_hex: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        bg_color_hex: Option<String>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        chase_colors: Vec<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        color_mode: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        lead_fade: Option<f32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        tail_fade: Option<f32>,
        #[serde(default)]
        order: Option<OrderRule>,
    },
    #[serde(rename = "spatial_shader_2d")]
    SpatialShader2D {
        #[serde(rename = "trait")]
        trait_name: String,
        op: String,
        shader: String,
        #[serde(default)]
        palette_ref: Option<String>,
        #[serde(default)]
        rate_beats: Option<f32>,
        #[serde(default)]
        speed_hz: Option<f32>,
        #[serde(default)]
        rate_cycles: Option<f32>,
        #[serde(default)]
        phase_offset: Option<f32>,
        #[serde(default = "default_one")]
        spatial_freq: f32,
        #[serde(default = "default_one")]
        color_width: f32,
        #[serde(default = "default_one")]
        gradient: f32,
        #[serde(default)]
        grayscale: bool,
        #[serde(default)]
        transform: Option<String>,
        #[serde(default)]
        inline_colors: Vec<String>,
        #[serde(default)]
        value_stops: Vec<f32>,
        #[serde(default)]
        direction_deg: f32,
        #[serde(default = "default_half")]
        center_x: f32,
        #[serde(default = "default_half")]
        center_y: f32,
        #[serde(default)]
        box_half_x: Option<f32>,
        #[serde(default)]
        box_half_y: Option<f32>,
    },
    SceneSequence {
        #[serde(default)]
        playback_mode: SequencePlaybackMode,
        #[serde(default)]
        steps: Vec<SceneSequenceStepDef>,
        #[serde(default)]
        random_next_scene: bool,
    },
    #[serde(rename = "motion_2d")]
    Motion2D {
        #[serde(default = "default_ltp")]
        op: String,
        #[serde(default = "default_circle")]
        shape: String,
        #[serde(default = "default_half")]
        center_pan: f32,
        #[serde(default = "default_half")]
        center_tilt: f32,
        #[serde(default = "default_motion_amp")]
        pan_amplitude: f32,
        #[serde(default = "default_motion_amp")]
        tilt_amplitude: f32,
        #[serde(default)]
        rate_beats: Option<f32>,
        #[serde(default)]
        speed_hz: Option<f32>,
        #[serde(default)]
        rate_cycles: Option<f32>,
        #[serde(default)]
        phase_deg: f32,
        #[serde(default)]
        phase_spread_deg: f32,
        #[serde(default = "default_one")]
        lissajous_ratio_x: f32,
        #[serde(default = "default_two")]
        lissajous_ratio_y: f32,
        #[serde(default = "default_ninety")]
        lissajous_phase_deg: f32,
        #[serde(default)]
        palette_ref: Option<String>,
        #[serde(default)]
        order: Option<OrderRule>,
    },
    #[serde(rename = "strobe")]
    Strobe {
        #[serde(default = "default_ltp")]
        op: String,
        #[serde(default = "default_strobe_mode")]
        mode: String,
        #[serde(default, skip_serializing_if = "is_false")]
        hardware_shutter: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        rate_hz: Option<f32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        rate_beats: Option<f32>,
        #[serde(default = "default_strobe_duty")]
        duty: f32,
        #[serde(default = "default_one")]
        amplitude: f32,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        flash_color_hex: Option<String>,
        #[serde(default)]
        order: Option<OrderRule>,
    },
    #[serde(rename = "audio_meter")]
    AudioMeter {
        #[serde(default = "default_ltp")]
        op: String,
        #[serde(default = "default_audio_source")]
        source: String,
        #[serde(default = "default_audio_color_mode")]
        color_mode: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        color_hex: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        palette_ref: Option<String>,
        #[serde(default = "default_one")]
        sensitivity: f32,
        #[serde(default = "default_true")]
        peak_hold: bool,
        #[serde(default, skip_serializing_if = "is_false")]
        studio_preview: bool,
        #[serde(default)]
        order: Option<OrderRule>,
    },
    #[serde(rename = "step_phaser")]
    StepPhaser {
        #[serde(default = "default_ltp")]
        op: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        rate_beats: Option<f32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        speed_hz: Option<f32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        rate_cycles: Option<f32>,
        #[serde(default)]
        phase_deg: f32,
        #[serde(default)]
        phase_spread_deg: f32,
        #[serde(default)]
        order: Option<OrderRule>,
        #[serde(default)]
        steps: Vec<StepPhaserStepDef>,
    },
    #[serde(rename = "scene_stack")]
    SceneStack {
        #[serde(default)]
        entries: Vec<SceneStackEntryDef>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        inline_overrides: Vec<FxElementDef>,
    },
}

fn default_strobe_mode() -> String {
    "sync".to_string()
}

fn default_strobe_duty() -> f32 {
    0.25
}

fn default_ltp() -> String {
    "ltp".to_string()
}

fn default_circle() -> String {
    "circle".to_string()
}

fn default_motion_amp() -> f32 {
    0.25
}

fn default_two() -> f32 {
    2.0
}

fn default_ninety() -> f32 {
    90.0
}

fn default_one() -> f32 {
    1.0
}

fn default_half() -> f32 {
    0.5
}

fn is_false(b: &bool) -> bool {
    !*b
}

fn is_zero_f32(v: &f32) -> bool {
    *v <= 1e-6
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FixtureGroupDef {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub order: OrderRule,
    pub targets: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FxBlockDef {
    pub id: String,
    pub name: String,
    pub target_group: Option<String>,
    #[serde(default = "default_beats")]
    pub duration_beats: f32,
    #[serde(default)]
    pub duration_sec: Option<f32>,
    #[serde(default = "default_true")]
    pub loop_block: bool,
    #[serde(default)]
    pub elements: Vec<FxElementDef>,
}

fn default_beats() -> f32 {
    4.0
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SceneDef {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub bank: Option<String>,
    #[serde(default)]
    pub target_group: Option<String>,
    #[serde(default)]
    pub priority: i32,
    #[serde(default)]
    pub fade_in_sec: f32,
    #[serde(default)]
    pub fade_out_sec: f32,
    #[serde(default = "default_beats")]
    pub duration_value: f32,
    #[serde(default)]
    pub duration_unit: DurationUnit,
    #[serde(default)]
    pub block_refs: Vec<String>,
    #[serde(default)]
    pub timeline_ref: Option<String>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub flash_mode: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TempoPointDef {
    pub at_sec: f64,
    pub bpm: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AudioTrackDef {
    pub file: String,
    #[serde(default)]
    pub abs_fallback: Option<String>,
    #[serde(default)]
    pub sha256: Option<String>,
    #[serde(default)]
    pub offset_sec: f64,
    #[serde(default = "default_sensitivity")]
    pub transient_sensitivity: f32,
}

fn default_sensitivity() -> f32 {
    0.65
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TrackType {
    #[default]
    Untyped,
    Effect,
    Music,
    Color,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AutomationTarget {
    #[default]
    Speed,
    Dimmer,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum KeyframeInterpolation {
    #[default]
    Linear,
    EaseIn,
    EaseOut,
    EaseInOut,
    Bezier,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AutomationKeyframeDef {
    pub time_sec: f64,
    pub value: f32,
    #[serde(default)]
    pub interpolation: KeyframeInterpolation,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub out_handle: Option<[f32; 2]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub in_handle: Option<[f32; 2]>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AutomationCurveDef {
    pub target: AutomationTarget,
    #[serde(default)]
    pub keyframes: Vec<AutomationKeyframeDef>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TimelineMarkerDef {
    pub id: String,
    pub time_sec: f64,
    pub label: String,
    #[serde(default = "default_marker_color")]
    pub color: String,
}

fn default_marker_color() -> String {
    "#38bdf8".to_string()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ClipSourceKind<'a> {
    Scene(&'a str),
    Block(&'a str),
    Inline,
    Audio(&'a str),
    Empty,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
pub struct ClipDef {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ref_scene: Option<String>,
    #[serde(default)]
    pub ref_block: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub palette_override: Option<String>,
    pub start_sec: f64,
    pub duration_sec: f64,
    #[serde(default)]
    pub fade_in_sec: f32,
    #[serde(default)]
    pub fade_out_sec: f32,
    /// DaVinci Resolve-style centered crossfade duration (seconds) straddling the cut
    /// between the immediately preceding abutting clip on the same track and this clip.
    #[serde(default, skip_serializing_if = "is_zero_f32")]
    pub transition_in_sec: f32,
    #[serde(default)]
    pub inline_fx: Vec<FxElementDef>,
    #[serde(default)]
    pub audio_file: Option<String>,
    #[serde(default)]
    pub time_stretch: bool,
    #[serde(default)]
    pub source_duration_sec: Option<f64>,
    #[serde(default)]
    pub automation_curves: Vec<AutomationCurveDef>,
}

impl ClipDef {
    pub fn source_kind(&self) -> ClipSourceKind<'_> {
        if let Some(id) = self
            .ref_scene
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            ClipSourceKind::Scene(id)
        } else if let Some(id) = self
            .ref_block
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            ClipSourceKind::Block(id)
        } else if !self.inline_fx.is_empty() {
            ClipSourceKind::Inline
        } else if let Some(f) = self
            .audio_file
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            ClipSourceKind::Audio(f)
        } else {
            ClipSourceKind::Empty
        }
    }
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
pub struct TrackDef {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub track_type: TrackType,
    #[serde(default)]
    pub target_group: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height_px: Option<u16>,
    #[serde(default)]
    pub clips: Vec<ClipDef>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
pub struct TimelineDef {
    pub id: String,
    pub name: String,
    pub duration_sec: f64,
    #[serde(default)]
    pub grid_offset_sec: f64,
    #[serde(default)]
    pub tempo_map: Vec<TempoPointDef>,
    #[serde(default)]
    pub audio_track: Option<AudioTrackDef>,
    #[serde(default)]
    pub loop_timeline: bool,
    #[serde(default)]
    pub loop_region_enabled: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub loop_in_sec: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub loop_out_sec: Option<f64>,
    #[serde(default)]
    pub markers: Vec<TimelineMarkerDef>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub auto_zones: Vec<AutoZoneDef>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auto_settings: Option<AutoTimelineSettingsDef>,
    #[serde(default)]
    pub tracks: Vec<TrackDef>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NetworkOutputsConfig {
    pub frame_rate_hz: u16,
    pub adapter: String,
    #[serde(default)]
    pub subnet: Option<String>,
    pub offline_fallback: bool,
    pub artsync: bool,
    pub universes: Vec<UniverseConfig>,
}

impl Default for NetworkOutputsConfig {
    fn default() -> Self {
        Self {
            frame_rate_hz: 44,
            adapter: "auto".to_string(),
            subnet: None,
            offline_fallback: true,
            artsync: true,
            universes: vec![
                UniverseConfig::new(
                    1,
                    ProtocolKind::ArtNet {
                        mode: ArtNetOutputMode::Broadcast,
                        net: 0,
                        subnet: 0,
                        uni: 0,
                    },
                ),
                UniverseConfig::new(
                    2,
                    ProtocolKind::ArtNet {
                        mode: ArtNetOutputMode::Broadcast,
                        net: 0,
                        subnet: 0,
                        uni: 1,
                    },
                ),
            ],
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GroupMixerStripDef {
    #[serde(default = "default_one")]
    pub dimmer: f32,
    #[serde(default)]
    pub hue_shift_deg: f32,
    #[serde(default = "default_one")]
    pub saturation: f32,
    #[serde(default)]
    pub strobe_enabled: bool,
    #[serde(default = "default_strobe_hz")]
    pub strobe_hz: f32,
    #[serde(default = "default_strip_mode")]
    pub mode: String,
}

fn default_strobe_hz() -> f32 {
    6.0
}

fn default_strip_mode() -> String {
    "normal".to_string()
}

impl Default for GroupMixerStripDef {
    fn default() -> Self {
        Self {
            dimmer: 1.0,
            hue_shift_deg: 0.0,
            saturation: 1.0,
            strobe_enabled: false,
            strobe_hz: 6.0,
            mode: "normal".to_string(),
        }
    }
}

fn default_hazer_max_dmx() -> u8 {
    255
}

fn default_hazer_max_burst_sec() -> f32 {
    10.0
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HazerLaneDef {
    pub id: String,
    pub name: String,
    pub universe: u16,
    pub output_channel: u16,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fan_channel: Option<u16>,
    #[serde(default = "default_hazer_max_dmx")]
    pub max_output_dmx: u8,
    #[serde(default = "default_hazer_max_burst_sec")]
    pub max_burst_sec: f32,
    #[serde(default)]
    pub cooldown_sec: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fixture_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ShowState {
    pub version: String,
    pub name: String,
    pub bpm: f32,
    #[serde(default)]
    pub read_only_newer_version: bool,
    pub network_outputs: NetworkOutputsConfig,
    #[serde(default)]
    pub color_palettes: Vec<ColorPaletteDef>,
    #[serde(default)]
    pub dimmer_palettes: Vec<DimmerPaletteDef>,
    #[serde(default)]
    pub position_palettes: Vec<PositionPaletteDef>,
    #[serde(default)]
    pub beam_palettes: Vec<BeamPaletteDef>,
    #[serde(default)]
    pub patch: Vec<FixtureInstance>,
    #[serde(default)]
    pub groups: Vec<FixtureGroupDef>,
    #[serde(default)]
    pub fx_library: Vec<FxBlockDef>,
    #[serde(default)]
    pub scenes: Vec<SceneDef>,
    #[serde(default)]
    pub timelines: Vec<TimelineDef>,
    #[serde(default)]
    pub bank_colors: BTreeMap<String, String>,
    #[serde(default)]
    pub bank_energy_tiers: BTreeMap<String, EnergyTier>,
    #[serde(default)]
    pub autopilot_color_banks: Vec<String>,
    #[serde(default)]
    pub key_bindings: BTreeMap<String, String>,
    #[serde(default)]
    pub group_mixer_strips: BTreeMap<String, GroupMixerStripDef>,
    #[serde(default)]
    pub embedded_fixtures: BTreeMap<String, String>,
    #[serde(default)]
    pub midi_mappings: Vec<MidiBindingDef>,
    #[serde(default)]
    pub energy_profiles: Vec<EnergyProfileDef>,
    #[serde(default)]
    pub hazer_lanes: Vec<HazerLaneDef>,
}

impl Default for ShowState {
    fn default() -> Self {
        Self {
            version: CURRENT_SHOW_SCHEMA_VERSION.to_string(),
            name: "Untitled Show".to_string(),
            bpm: 120.0,
            read_only_newer_version: false,
            network_outputs: NetworkOutputsConfig::default(),
            color_palettes: Vec::new(),
            dimmer_palettes: Vec::new(),
            position_palettes: Vec::new(),
            beam_palettes: Vec::new(),
            patch: Vec::new(),
            groups: Vec::new(),
            fx_library: Vec::new(),
            scenes: Vec::new(),
            timelines: Vec::new(),
            bank_colors: BTreeMap::new(),
            bank_energy_tiers: BTreeMap::new(),
            autopilot_color_banks: Vec::new(),
            key_bindings: BTreeMap::new(),
            group_mixer_strips: BTreeMap::new(),
            embedded_fixtures: BTreeMap::new(),
            midi_mappings: Vec::new(),
            energy_profiles: Vec::new(),
            hazer_lanes: Vec::new(),
        }
    }
}

// =========================================================================
// XML Serde Representation (matches ARCHITECTURE.md Section 3.2)
// =========================================================================

#[derive(Debug, Serialize, Deserialize)]
struct TaktLightShowXml {
    #[serde(rename = "@version")]
    version: String,
    #[serde(rename = "@name")]
    name: String,
    #[serde(rename = "@bpm")]
    bpm: f32,
    #[serde(rename = "NetworkOutputs")]
    network_outputs: NetworkOutputsXml,
    #[serde(rename = "Palettes", default)]
    palettes: PalettesXml,
    #[serde(rename = "Patch", default)]
    patch: PatchXml,
    #[serde(rename = "Groups", default)]
    groups: GroupsXml,
    #[serde(rename = "FxLibrary", default)]
    fx_library: FxLibraryXml,
    #[serde(rename = "Scenes", default)]
    scenes: ScenesXml,
    #[serde(rename = "Timelines", default)]
    timelines: TimelinesXml,
    #[serde(rename = "BankColors", default, skip_serializing_if = "BankColorsXml::is_empty")]
    bank_colors: BankColorsXml,
    #[serde(rename = "BankEnergyTiers", default, skip_serializing_if = "BankEnergyTiersXml::is_empty")]
    bank_energy_tiers: BankEnergyTiersXml,
    #[serde(rename = "AutoPilotColorBanks", default, skip_serializing_if = "AutoPilotColorBanksXml::is_empty")]
    autopilot_color_banks: AutoPilotColorBanksXml,
    #[serde(rename = "KeyBindings", default, skip_serializing_if = "KeyBindingsXml::is_empty")]
    key_bindings: KeyBindingsXml,
    #[serde(rename = "GroupMixerStrips", default, skip_serializing_if = "GroupMixerStripsXml::is_empty")]
    group_mixer_strips: GroupMixerStripsXml,
    #[serde(rename = "EmbeddedFixtures", default, skip_serializing_if = "EmbeddedFixturesXml::is_empty")]
    embedded_fixtures: EmbeddedFixturesXml,
    #[serde(rename = "MidiMappings", default, skip_serializing_if = "MidiMappingsXml::is_empty")]
    midi_mappings: MidiMappingsXml,
    #[serde(rename = "EnergyProfiles", default, skip_serializing_if = "EnergyProfilesXml::is_empty")]
    energy_profiles: EnergyProfilesXml,
    #[serde(rename = "HazerLanes", default, skip_serializing_if = "HazerLanesXml::is_empty")]
    hazer_lanes: HazerLanesXml,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct BankEnergyTiersXml {
    #[serde(rename = "BankEnergyTier", default)]
    entries: Vec<BankEnergyTierXml>,
}

impl BankEnergyTiersXml {
    fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

#[derive(Debug, Serialize, Deserialize)]
struct BankEnergyTierXml {
    #[serde(rename = "@bank")]
    bank: String,
    #[serde(rename = "@tier")]
    tier: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct AutoPilotColorBanksXml {
    #[serde(rename = "Bank", default)]
    entries: Vec<AutoPilotColorBankXml>,
}

impl AutoPilotColorBanksXml {
    fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

#[derive(Debug, Serialize, Deserialize)]
struct AutoPilotColorBankXml {
    #[serde(rename = "@name")]
    name: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct EnergyProfilesXml {
    #[serde(rename = "Profile", default)]
    entries: Vec<EnergyProfileXml>,
}

impl EnergyProfilesXml {
    fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

#[derive(Debug, Serialize, Deserialize)]
struct EnergyProfileXml {
    #[serde(rename = "@id")]
    id: String,
    #[serde(rename = "@name")]
    name: String,
    #[serde(rename = "@target_bank", default, skip_serializing_if = "Option::is_none")]
    target_bank: Option<String>,
    #[serde(rename = "@silence_threshold", default, skip_serializing_if = "Option::is_none")]
    silence_threshold: Option<f32>,
    #[serde(rename = "@low_to_med_threshold", default, skip_serializing_if = "Option::is_none")]
    low_to_med_threshold: Option<f32>,
    #[serde(rename = "@med_to_high_threshold", default, skip_serializing_if = "Option::is_none")]
    med_to_high_threshold: Option<f32>,
    #[serde(rename = "@hysteresis", default, skip_serializing_if = "Option::is_none")]
    hysteresis: Option<f32>,
    #[serde(rename = "@attack_sec", default, skip_serializing_if = "Option::is_none")]
    attack_sec: Option<f32>,
    #[serde(rename = "@release_sec", default, skip_serializing_if = "Option::is_none")]
    release_sec: Option<f32>,
    #[serde(rename = "@agc_window_sec", default, skip_serializing_if = "Option::is_none")]
    agc_window_sec: Option<f32>,
    #[serde(rename = "@palette_fade_sec", default, skip_serializing_if = "Option::is_none")]
    palette_fade_sec: Option<f32>,
    #[serde(rename = "@fallback_bpm", default, skip_serializing_if = "Option::is_none")]
    fallback_bpm: Option<f32>,
    #[serde(rename = "@style_adaptation", default, skip_serializing_if = "Option::is_none")]
    style_adaptation: Option<f32>,
    #[serde(
        rename = "@preserve_color_scene_ids",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    preserve_color_scene_ids: Option<String>,
    #[serde(rename = "Tier", default)]
    tiers: Vec<EnergyTierRuleXml>,
}

#[derive(Debug, Serialize, Deserialize)]
struct EnergyTierRuleXml {
    #[serde(rename = "@name")]
    name: String,
    #[serde(rename = "@scene_ids", default, skip_serializing_if = "Option::is_none")]
    scene_ids: Option<String>,
    #[serde(rename = "@palette_ids", default, skip_serializing_if = "Option::is_none")]
    palette_ids: Option<String>,
    #[serde(rename = "@keep_baked_scene_colors", default)]
    keep_baked_scene_colors: bool,
    #[serde(rename = "@effect_rotate_beats", default)]
    effect_rotate_beats: f32,
    #[serde(rename = "@color_rotate_beats", default)]
    color_rotate_beats: f32,
    #[serde(
        rename = "@effect_rotate_auto",
        default,
        skip_serializing_if = "std::ops::Not::not"
    )]
    effect_rotate_auto: bool,
    #[serde(
        rename = "@color_rotate_auto",
        default,
        skip_serializing_if = "std::ops::Not::not"
    )]
    color_rotate_auto: bool,
    #[serde(rename = "@speed_multiplier", default, skip_serializing_if = "Option::is_none")]
    speed_multiplier: Option<f32>,
    #[serde(rename = "@transition_fade_sec", default, skip_serializing_if = "Option::is_none")]
    transition_fade_sec: Option<f32>,
    #[serde(rename = "@kick_flash_enabled", default, skip_serializing_if = "Option::is_none")]
    kick_flash_enabled: Option<bool>,
    #[serde(rename = "@kick_flash_divider", default, skip_serializing_if = "Option::is_none")]
    kick_flash_divider: Option<u8>,
    #[serde(rename = "@dimmer_ceiling", default, skip_serializing_if = "Option::is_none")]
    dimmer_ceiling: Option<f32>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct MidiMappingsXml {
    #[serde(rename = "Binding", default)]
    entries: Vec<MidiBindingXml>,
}

impl MidiMappingsXml {
    fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct HazerLanesXml {
    #[serde(rename = "HazerLane", default)]
    entries: Vec<HazerLaneXml>,
}

impl HazerLanesXml {
    fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

#[derive(Debug, Serialize, Deserialize)]
struct HazerLaneXml {
    #[serde(rename = "@id")]
    id: String,
    #[serde(rename = "@name")]
    name: String,
    #[serde(rename = "@universe")]
    universe: u16,
    #[serde(rename = "@output_channel")]
    output_channel: u16,
    #[serde(rename = "@fan_channel", default, skip_serializing_if = "Option::is_none")]
    fan_channel: Option<u16>,
    #[serde(rename = "@max_output_dmx", default = "default_hazer_max_dmx")]
    max_output_dmx: u8,
    #[serde(rename = "@max_burst_sec", default = "default_hazer_max_burst_sec")]
    max_burst_sec: f32,
    #[serde(rename = "@cooldown_sec", default)]
    cooldown_sec: f32,
    #[serde(rename = "@fixture_id", default, skip_serializing_if = "Option::is_none")]
    fixture_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
struct MidiBindingXml {
    #[serde(rename = "@id")]
    id: String,
    #[serde(rename = "@channel", default = "default_xml_midi_channel")]
    channel: u8,
    #[serde(rename = "@kind")]
    kind: String,
    #[serde(rename = "@number")]
    number: u8,
    #[serde(rename = "@target_type")]
    target_type: String,
    #[serde(rename = "@target_ref", default, skip_serializing_if = "Option::is_none")]
    target_ref: Option<String>,
    #[serde(rename = "@multiplier", default, skip_serializing_if = "Option::is_none")]
    multiplier: Option<f32>,
    #[serde(rename = "@bank", default, skip_serializing_if = "Option::is_none")]
    bank: Option<u8>,
    #[serde(rename = "@feedback", default = "default_true")]
    feedback_enabled: bool,
    #[serde(rename = "@feedback_on", default = "default_xml_feedback_on")]
    feedback_on_value: u8,
    #[serde(rename = "@feedback_off", default)]
    feedback_off_value: u8,
    #[serde(rename = "@feedback_idle", default, skip_serializing_if = "Option::is_none")]
    feedback_idle_value: Option<u8>,
    #[serde(rename = "@feedback_channel", default, skip_serializing_if = "Option::is_none")]
    feedback_channel: Option<u8>,
}

fn default_xml_midi_channel() -> u8 {
    MIDI_CHANNEL_OMNI
}

fn default_xml_feedback_on() -> u8 {
    127
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct EmbeddedFixturesXml {
    #[serde(rename = "Profile", default)]
    entries: Vec<EmbeddedFixtureXml>,
}

impl EmbeddedFixturesXml {
    fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

#[derive(Debug, Serialize, Deserialize)]
struct EmbeddedFixtureXml {
    #[serde(rename = "@id")]
    id: String,
    #[serde(rename = "$text", default)]
    raw_json: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct KeyBindingsXml {
    #[serde(rename = "Binding", default)]
    entries: Vec<KeyBindingXml>,
}

impl KeyBindingsXml {
    fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

#[derive(Debug, Serialize, Deserialize)]
struct KeyBindingXml {
    #[serde(rename = "@target")]
    target: String,
    #[serde(rename = "@key")]
    key: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct GroupMixerStripsXml {
    #[serde(rename = "Strip", default)]
    entries: Vec<GroupMixerStripXml>,
}

impl GroupMixerStripsXml {
    fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

#[derive(Debug, Serialize, Deserialize)]
struct GroupMixerStripXml {
    #[serde(rename = "@group")]
    group: String,
    #[serde(rename = "@dimmer", default = "default_one")]
    dimmer: f32,
    #[serde(rename = "@hue_shift_deg", default)]
    hue_shift_deg: f32,
    #[serde(rename = "@saturation", default = "default_one")]
    saturation: f32,
    #[serde(rename = "@strobe_enabled", default)]
    strobe_enabled: bool,
    #[serde(rename = "@strobe_hz", default = "default_strobe_hz")]
    strobe_hz: f32,
    #[serde(rename = "@mode", default = "default_strip_mode")]
    mode: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct BankColorsXml {
    #[serde(rename = "BankColor", default)]
    entries: Vec<BankColorXml>,
}

impl BankColorsXml {
    fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

#[derive(Debug, Serialize, Deserialize)]
struct BankColorXml {
    #[serde(rename = "@bank")]
    bank: String,
    #[serde(rename = "@color")]
    color: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct NetworkOutputsXml {
    #[serde(rename = "@frame_rate_hz", default = "default_hz")]
    frame_rate_hz: u16,
    #[serde(rename = "@adapter", default = "default_auto")]
    adapter: String,
    #[serde(rename = "@subnet", default, skip_serializing_if = "Option::is_none")]
    subnet: Option<String>,
    #[serde(rename = "@offline_fallback", default = "default_true")]
    offline_fallback: bool,
    #[serde(rename = "@artsync", default = "default_true")]
    artsync: bool,
    #[serde(rename = "Universe", default)]
    universes: Vec<UniverseXml>,
}

fn default_hz() -> u16 {
    44
}

fn default_auto() -> String {
    "auto".to_string()
}

#[derive(Debug, Serialize, Deserialize)]
struct UniverseXml {
    #[serde(rename = "@id")]
    id: u16,
    #[serde(rename = "@protocol")]
    protocol: String,
    #[serde(rename = "@mode")]
    mode: String,
    #[serde(
        rename = "@target_ip",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    target_ip: Option<String>,
    #[serde(rename = "@net", default, skip_serializing_if = "Option::is_none")]
    net: Option<u8>,
    #[serde(rename = "@subnet", default, skip_serializing_if = "Option::is_none")]
    subnet: Option<u8>,
    #[serde(rename = "@uni", default, skip_serializing_if = "Option::is_none")]
    uni: Option<u8>,
    #[serde(
        rename = "@sacn_universe",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    sacn_universe: Option<u16>,
    #[serde(rename = "@priority", default, skip_serializing_if = "Option::is_none")]
    priority: Option<u8>,
    #[serde(
        rename = "@usb_serial",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    usb_serial: Option<String>,
    #[serde(rename = "@usb_port", default, skip_serializing_if = "Option::is_none")]
    usb_port: Option<String>,
    #[serde(
        rename = "@usb_output",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    usb_output: Option<u8>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct PalettesXml {
    #[serde(rename = "$value", default)]
    items: Vec<PaletteItemXml>,
}

#[derive(Debug, Serialize, Deserialize)]
enum PaletteItemXml {
    ColorPalette {
        #[serde(rename = "@id")]
        id: String,
        #[serde(rename = "@name")]
        name: String,
        #[serde(rename = "@hex_start")]
        hex_start: String,
        #[serde(rename = "@hex_end")]
        hex_end: String,
        #[serde(rename = "@colors", default, skip_serializing_if = "Option::is_none")]
        colors: Option<String>,
    },
    DimmerPalette {
        #[serde(rename = "@id")]
        id: String,
        #[serde(rename = "@name")]
        name: String,
        #[serde(rename = "@value_start")]
        value_start: f32,
        #[serde(rename = "@value_end")]
        value_end: f32,
    },
    PositionPalette {
        #[serde(rename = "@id")]
        id: String,
        #[serde(rename = "@name")]
        name: String,
        #[serde(rename = "@pan", default = "default_half")]
        pan: f32,
        #[serde(rename = "@tilt", default = "default_half")]
        tilt: f32,
    },
    BeamPalette {
        #[serde(rename = "@id")]
        id: String,
        #[serde(rename = "@name")]
        name: String,
        #[serde(rename = "@zoom", default, skip_serializing_if = "Option::is_none")]
        zoom: Option<f32>,
        #[serde(rename = "@focus", default, skip_serializing_if = "Option::is_none")]
        focus: Option<f32>,
        #[serde(rename = "@iris", default, skip_serializing_if = "Option::is_none")]
        iris: Option<f32>,
        #[serde(rename = "@gobo_slot", default, skip_serializing_if = "Option::is_none")]
        gobo_slot: Option<u16>,
        #[serde(rename = "@gobo_rotation", default, skip_serializing_if = "Option::is_none")]
        gobo_rotation: Option<f32>,
        #[serde(rename = "@prism", default, skip_serializing_if = "Option::is_none")]
        prism: Option<f32>,
        #[serde(rename = "@prism_rotation", default, skip_serializing_if = "Option::is_none")]
        prism_rotation: Option<f32>,
        #[serde(rename = "@frost", default, skip_serializing_if = "Option::is_none")]
        frost: Option<f32>,
    },
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct PatchXml {
    #[serde(rename = "FixtureInstance", default)]
    fixtures: Vec<FixtureInstanceXml>,
}

#[derive(Debug, Serialize, Deserialize)]
struct FixtureInstanceXml {
    #[serde(rename = "@id")]
    id: String,
    #[serde(rename = "@profile")]
    profile: String,
    #[serde(rename = "@mode")]
    mode: String,
    #[serde(rename = "@name")]
    name: String,
    #[serde(rename = "@universe")]
    universe: u16,
    #[serde(rename = "@address")]
    address: u16,
    #[serde(
        rename = "@channel_count",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    channel_count: Option<u16>,
    #[serde(
        rename = "@role",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    role: Option<String>,
    #[serde(rename = "GridPos", default)]
    grid_pos: GridPosXml,
    #[serde(rename = "Calibration", default)]
    calibration: CalibrationXml,
    #[serde(
        rename = "StageBounds",
        default,
        skip_serializing_if = "StageBoundsXml::is_default"
    )]
    stage_bounds: StageBoundsXml,
}

#[derive(Debug, Serialize, Deserialize)]
struct StageBoundsXml {
    #[serde(rename = "@pan_invert", default, skip_serializing_if = "is_false")]
    pan_invert: bool,
    #[serde(rename = "@tilt_invert", default, skip_serializing_if = "is_false")]
    tilt_invert: bool,
    #[serde(rename = "@pan_tilt_swap", default, skip_serializing_if = "is_false")]
    pan_tilt_swap: bool,
    #[serde(rename = "@pan_min", default)]
    pan_min: f32,
    #[serde(rename = "@pan_max", default = "default_one")]
    pan_max: f32,
    #[serde(rename = "@tilt_min", default)]
    tilt_min: f32,
    #[serde(rename = "@tilt_max", default = "default_one")]
    tilt_max: f32,
}

impl Default for StageBoundsXml {
    fn default() -> Self {
        Self {
            pan_invert: false,
            tilt_invert: false,
            pan_tilt_swap: false,
            pan_min: 0.0,
            pan_max: 1.0,
            tilt_min: 0.0,
            tilt_max: 1.0,
        }
    }
}

impl StageBoundsXml {
    fn is_default(&self) -> bool {
        !self.pan_invert
            && !self.tilt_invert
            && !self.pan_tilt_swap
            && self.pan_min.abs() <= 1e-6
            && (self.pan_max - 1.0).abs() <= 1e-6
            && self.tilt_min.abs() <= 1e-6
            && (self.tilt_max - 1.0).abs() <= 1e-6
    }
}

#[derive(Debug, Serialize, Deserialize)]
struct GridPosXml {
    #[serde(rename = "@x", default = "default_half")]
    x: f32,
    #[serde(rename = "@y", default = "default_half")]
    y: f32,
    #[serde(rename = "@rotation", default)]
    rotation: f32,
    #[serde(rename = "@scale_x", default = "default_scale_x")]
    scale_x: f32,
    #[serde(rename = "@scale_y", default = "default_scale_y")]
    scale_y: f32,
}

fn default_scale_x() -> f32 {
    0.30
}

fn default_scale_y() -> f32 {
    0.05
}

impl Default for GridPosXml {
    fn default() -> Self {
        Self {
            x: 0.5,
            y: 0.5,
            rotation: 0.0,
            scale_x: 0.30,
            scale_y: 0.05,
        }
    }
}

#[derive(Debug, Serialize, Deserialize)]
struct CalibrationXml {
    #[serde(rename = "@gamma", default = "default_gamma")]
    gamma: f32,
    #[serde(rename = "@min_dimmer_dmx", default)]
    min_dimmer_dmx: u8,
    #[serde(rename = "@max_dimmer_dmx", default = "default_255")]
    max_dimmer_dmx: u8,
    #[serde(rename = "@white_mode", default = "default_replace")]
    white_mode: String,
    #[serde(rename = "@white_gain", default = "default_one")]
    white_gain: f32,
}

fn default_gamma() -> f32 {
    2.2
}

fn default_255() -> u8 {
    255
}

fn default_replace() -> String {
    "replace".to_string()
}

impl Default for CalibrationXml {
    fn default() -> Self {
        Self {
            gamma: 2.2,
            min_dimmer_dmx: 0,
            max_dimmer_dmx: 255,
            white_mode: "replace".to_string(),
            white_gain: 1.0,
        }
    }
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct GroupsXml {
    #[serde(rename = "Group", default)]
    groups: Vec<GroupXml>,
}

#[derive(Debug, Serialize, Deserialize)]
struct GroupXml {
    #[serde(rename = "@id")]
    id: String,
    #[serde(rename = "@name")]
    name: String,
    #[serde(rename = "@order", default = "default_linear")]
    order: String,
    #[serde(rename = "Target", default)]
    targets: Vec<TargetXml>,
}

fn default_linear() -> String {
    "linear".to_string()
}

#[derive(Debug, Serialize, Deserialize)]
struct TargetXml {
    #[serde(rename = "@ref")]
    target_ref: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct FxLibraryXml {
    #[serde(rename = "FxBlock", default)]
    blocks: Vec<FxBlockXml>,
}

#[derive(Debug, Serialize, Deserialize)]
struct FxBlockXml {
    #[serde(rename = "@id")]
    id: String,
    #[serde(rename = "@name")]
    name: String,
    #[serde(
        rename = "@target_group",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    target_group: Option<String>,
    #[serde(rename = "@duration_beats", default = "default_beats")]
    duration_beats: f32,
    #[serde(
        rename = "@duration_sec",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    duration_sec: Option<f32>,
    #[serde(rename = "@loop", default = "default_true")]
    loop_block: bool,
    #[serde(rename = "$value", default)]
    elements: Vec<FxElementXml>,
}

#[derive(Debug, Serialize, Deserialize)]
enum FxElementXml {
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
        #[serde(rename = "@value_end", default, skip_serializing_if = "Option::is_none")]
        value_end: Option<f32>,
        #[serde(rename = "@hex_start", default, skip_serializing_if = "Option::is_none")]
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
        #[serde(
            rename = "@bg_color",
            default,
            skip_serializing_if = "Option::is_none"
        )]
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
        #[serde(rename = "@color_hex", default, skip_serializing_if = "Option::is_none")]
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
struct SceneStackEntryXml {
    #[serde(rename = "@scene_id")]
    scene_id: String,
    #[serde(rename = "@muted", default, skip_serializing_if = "is_false")]
    muted: bool,
    #[serde(rename = "@weight", default = "default_one")]
    weight: f32,
}

#[derive(Debug, Serialize, Deserialize)]
struct InlineOverridesXml {
    #[serde(rename = "$value", default)]
    elements: Vec<FxElementXml>,
}

#[derive(Debug, Serialize, Deserialize)]
struct StepPhaserStepXml {
    #[serde(rename = "@width", default = "default_one")]
    width: f32,
    #[serde(rename = "@hold", default)]
    hold: f32,
    #[serde(rename = "@transition", default = "default_smooth")]
    transition: String,
    #[serde(rename = "@dimmer", default, skip_serializing_if = "Option::is_none")]
    dimmer: Option<f32>,
    #[serde(rename = "@color", default, skip_serializing_if = "Option::is_none")]
    color: Option<String>,
    #[serde(rename = "@pan", default, skip_serializing_if = "Option::is_none")]
    pan: Option<f32>,
    #[serde(rename = "@tilt", default, skip_serializing_if = "Option::is_none")]
    tilt: Option<f32>,
    #[serde(
        rename = "@position_palette_ref",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    position_palette_ref: Option<String>,
    #[serde(rename = "@zoom", default, skip_serializing_if = "Option::is_none")]
    zoom: Option<f32>,
    #[serde(rename = "@focus", default, skip_serializing_if = "Option::is_none")]
    focus: Option<f32>,
    #[serde(
        rename = "@shutter_mode",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    shutter_mode: Option<String>,
    #[serde(
        rename = "@shutter_hz",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    shutter_hz: Option<f32>,
}

#[derive(Debug, Serialize, Deserialize)]
struct AutomationKeyframeXml {
    #[serde(rename = "@time_sec")]
    time_sec: f64,
    #[serde(rename = "@value")]
    value: f32,
    #[serde(
        rename = "@interpolation",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    interpolation: Option<String>,
    #[serde(
        rename = "@out_x",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    out_x: Option<f32>,
    #[serde(
        rename = "@out_y",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    out_y: Option<f32>,
    #[serde(
        rename = "@in_x",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    in_x: Option<f32>,
    #[serde(
        rename = "@in_y",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    in_y: Option<f32>,
}

#[derive(Debug, Serialize, Deserialize)]
struct SceneSequenceStepXml {
    #[serde(rename = "@scene_id")]
    scene_id: String,
    #[serde(rename = "@duration_value", default = "default_beats")]
    duration_value: f32,
    #[serde(
        rename = "@duration_unit",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    duration_unit: Option<String>,
    #[serde(rename = "@fade_sec", default)]
    fade_sec: f32,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct ScenesXml {
    #[serde(rename = "Scene", default)]
    scenes: Vec<SceneXml>,
}

#[derive(Debug, Serialize, Deserialize)]
struct SceneXml {
    #[serde(rename = "@id")]
    id: String,
    #[serde(rename = "@name")]
    name: String,
    #[serde(rename = "@bank", default, skip_serializing_if = "Option::is_none")]
    bank: Option<String>,
    #[serde(
        rename = "@target_group",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    target_group: Option<String>,
    #[serde(rename = "@priority", default)]
    priority: i32,
    #[serde(rename = "@fade_in_sec", default)]
    fade_in_sec: f32,
    #[serde(rename = "@fade_out_sec", default)]
    fade_out_sec: f32,
    #[serde(rename = "@duration_value", default = "default_beats")]
    duration_value: f32,
    #[serde(
        rename = "@duration_unit",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    duration_unit: Option<String>,
    #[serde(
        rename = "@timeline_ref",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    timeline_ref: Option<String>,
    #[serde(rename = "@flash_mode", default, skip_serializing_if = "is_false")]
    flash_mode: bool,
    #[serde(rename = "BlockRef", default)]
    block_refs: Vec<BlockRefXml>,
}

#[derive(Debug, Serialize, Deserialize)]
struct BlockRefXml {
    #[serde(rename = "@ref")]
    ref_id: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct TimelinesXml {
    #[serde(rename = "Timeline", default)]
    timelines: Vec<TimelineXml>,
}

#[derive(Debug, Serialize, Deserialize)]
struct TimelineXml {
    #[serde(rename = "@id")]
    id: String,
    #[serde(rename = "@name")]
    name: String,
    #[serde(rename = "@duration_sec")]
    duration_sec: f64,
    #[serde(rename = "@grid_offset_sec", default)]
    grid_offset_sec: f64,
    #[serde(rename = "@loop_timeline", default, skip_serializing_if = "is_false")]
    loop_timeline: bool,
    #[serde(rename = "@loop_region_enabled", default, skip_serializing_if = "is_false")]
    loop_region_enabled: bool,
    #[serde(rename = "@loop_in_sec", default, skip_serializing_if = "Option::is_none")]
    loop_in_sec: Option<f64>,
    #[serde(rename = "@loop_out_sec", default, skip_serializing_if = "Option::is_none")]
    loop_out_sec: Option<f64>,
    #[serde(rename = "TempoMap", default)]
    tempo_map: TempoMapXml,
    #[serde(
        rename = "AudioTrack",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    audio_track: Option<AudioTrackXml>,
    #[serde(
        rename = "AutoTimeline",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    auto_timeline: Option<AutoTimelineXml>,
    #[serde(rename = "Markers", default, skip_serializing_if = "MarkersXml::is_empty")]
    markers: MarkersXml,
    #[serde(rename = "Track", default)]
    tracks: Vec<TrackXml>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct AutoTimelineXml {
    #[serde(rename = "@seed", default)]
    seed: Option<u64>,
    #[serde(rename = "@profile_id", default, skip_serializing_if = "Option::is_none")]
    profile_id: Option<String>,
    #[serde(rename = "@excluded_tiers", default, skip_serializing_if = "Option::is_none")]
    excluded_tiers: Option<String>,
    #[serde(rename = "@scope", default, skip_serializing_if = "Option::is_none")]
    scope: Option<String>,
    #[serde(rename = "@track_mode", default, skip_serializing_if = "Option::is_none")]
    track_mode: Option<String>,
    #[serde(rename = "@beats_per_bar", default, skip_serializing_if = "Option::is_none")]
    beats_per_bar: Option<u8>,
    #[serde(rename = "@phrase_bars", default, skip_serializing_if = "Option::is_none")]
    phrase_bars: Option<u8>,
    #[serde(rename = "@color_underlay", default, skip_serializing_if = "Option::is_none")]
    color_underlay: Option<bool>,
    #[serde(rename = "@role_split", default, skip_serializing_if = "Option::is_none")]
    role_split: Option<bool>,
    #[serde(rename = "@markers", default, skip_serializing_if = "Option::is_none")]
    markers: Option<bool>,
    #[serde(rename = "@curves", default, skip_serializing_if = "Option::is_none")]
    curves: Option<bool>,
    #[serde(rename = "@accents", default, skip_serializing_if = "Option::is_none")]
    accents: Option<bool>,
    #[serde(rename = "@accent_density", default, skip_serializing_if = "Option::is_none")]
    accent_density: Option<f32>,
    #[serde(rename = "@snare_accents", default, skip_serializing_if = "Option::is_none")]
    snare_accents: Option<bool>,
    #[serde(rename = "@drop_hits", default, skip_serializing_if = "Option::is_none")]
    drop_hits: Option<bool>,
    #[serde(rename = "@vocabulary", default, skip_serializing_if = "Option::is_none")]
    vocabulary: Option<String>,
    #[serde(rename = "Zone", default)]
    zones: Vec<ZoneXml>,
}

#[derive(Debug, Serialize, Deserialize)]
struct ZoneXml {
    #[serde(rename = "@id")]
    id: String,
    #[serde(rename = "@start_sec")]
    start_sec: f64,
    #[serde(rename = "@end_sec")]
    end_sec: f64,
    #[serde(rename = "@section")]
    section: String,
    #[serde(rename = "@detected_tier")]
    detected_tier: String,
    #[serde(rename = "@tier_override", default, skip_serializing_if = "Option::is_none")]
    tier_override: Option<String>,
    #[serde(rename = "@user_edited", default, skip_serializing_if = "is_false")]
    user_edited: bool,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct MarkersXml {
    #[serde(rename = "Marker", default)]
    markers: Vec<MarkerXml>,
}

impl MarkersXml {
    fn is_empty(&self) -> bool {
        self.markers.is_empty()
    }
}

#[derive(Debug, Serialize, Deserialize)]
struct MarkerXml {
    #[serde(rename = "@id")]
    id: String,
    #[serde(rename = "@time_sec")]
    time_sec: f64,
    #[serde(rename = "@label")]
    label: String,
    #[serde(rename = "@color", default = "default_marker_color")]
    color: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct TempoMapXml {
    #[serde(rename = "Tempo", default)]
    tempos: Vec<TempoXml>,
}

#[derive(Debug, Serialize, Deserialize)]
struct TempoXml {
    #[serde(rename = "@at_sec")]
    at_sec: f64,
    #[serde(rename = "@bpm")]
    bpm: f32,
}

#[derive(Debug, Serialize, Deserialize)]
struct AudioTrackXml {
    #[serde(rename = "@file")]
    file: String,
    #[serde(
        rename = "@abs_fallback",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    abs_fallback: Option<String>,
    #[serde(rename = "@sha256", default, skip_serializing_if = "Option::is_none")]
    sha256: Option<String>,
    #[serde(rename = "@offset_sec", default)]
    offset_sec: f64,
    #[serde(rename = "@transient_sensitivity", default = "default_sensitivity")]
    transient_sensitivity: f32,
}

#[derive(Debug, Serialize, Deserialize)]
struct TrackXml {
    #[serde(rename = "@id")]
    id: String,
    #[serde(rename = "@name")]
    name: String,
    #[serde(
        rename = "@track_type",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    track_type: Option<String>,
    #[serde(
        rename = "@target_group",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    target_group: Option<String>,
    #[serde(
        rename = "@height_px",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    height_px: Option<u16>,
    #[serde(rename = "Clip", default)]
    clips: Vec<ClipXml>,
}

#[derive(Debug, Serialize, Deserialize)]
struct ClipXml {
    #[serde(
        rename = "@ref_scene",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    ref_scene: Option<String>,
    #[serde(
        rename = "@ref_block",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    ref_block: Option<String>,
    #[serde(
        rename = "@palette_override",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    palette_override: Option<String>,
    #[serde(rename = "@start_sec")]
    start_sec: f64,
    #[serde(rename = "@duration_sec")]
    duration_sec: f64,
    #[serde(rename = "@fade_in_sec", default)]
    fade_in_sec: f32,
    #[serde(rename = "@fade_out_sec", default)]
    fade_out_sec: f32,
    #[serde(
        rename = "@transition_in_sec",
        default,
        skip_serializing_if = "is_zero_f32"
    )]
    transition_in_sec: f32,
    #[serde(
        rename = "@audio_file",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    audio_file: Option<String>,
    #[serde(rename = "@time_stretch", default)]
    time_stretch: bool,
    #[serde(
        rename = "@source_duration_sec",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    source_duration_sec: Option<f64>,
    #[serde(rename = "$value", default)]
    elements: Vec<FxElementXml>,
}

// =========================================================================
// Migration & Version Helpers
// =========================================================================

fn parse_version_tuple(v: &str) -> (u32, u32) {
    let mut parts = v.trim().split('.');
    let maj = parts
        .next()
        .and_then(|s| s.parse::<u32>().ok())
        .unwrap_or(1);
    let min = parts
        .next()
        .and_then(|s| s.parse::<u32>().ok())
        .unwrap_or(0);
    (maj, min)
}

fn extract_root_version(xml: &str) -> Option<String> {
    let idx = xml.find("<TaktLightShow")?;
    let end = xml[idx..].find('>')?;
    let tag = &xml[idx..idx + end];
    let v_idx = tag.find("version=")?;
    let rest = &tag[v_idx + "version=".len()..];
    let quote = rest.chars().next()?;
    if quote != '"' && quote != '\'' {
        return None;
    }
    let after_quote = &rest[1..];
    let close = after_quote.find(quote)?;
    Some(after_quote[..close].to_string())
}

pub fn migrate_v0_9_to_v1_0(raw_xml: &str) -> String {
    let mut migrated = raw_xml
        .replace("version=\"0.9\"", "version=\"1.0\"")
        .replace("version='0.9'", "version='1.0'");
    if !migrated.contains("offline_fallback=") {
        migrated = migrated.replace(
            "<NetworkOutputs ",
            "<NetworkOutputs offline_fallback=\"true\" ",
        );
    }
    migrated
}

// =========================================================================
// Conversions (XML <-> Domain)
// =========================================================================

fn parse_csv_strings(raw: Option<String>) -> Vec<String> {
    raw.map(|s| {
        s.split(',')
            .map(str::trim)
            .filter(|p| !p.is_empty())
            .map(str::to_string)
            .collect()
    })
    .unwrap_or_default()
}

fn serialize_csv_strings(items: &[String]) -> Option<String> {
    if items.is_empty() {
        None
    } else {
        Some(items.join(","))
    }
}

fn parse_csv_f32(raw: Option<String>) -> Vec<f32> {
    raw.map(|s| {
        s.split(',')
            .filter_map(|p| p.trim().parse::<f32>().ok())
            .collect()
    })
    .unwrap_or_default()
}

fn serialize_csv_f32(items: &[f32]) -> Option<String> {
    if items.is_empty() {
        None
    } else {
        let joined: Vec<String> = items.iter().map(|v| format!("{v}")).collect();
        Some(joined.join(","))
    }
}

fn fx_from_xml(el: FxElementXml) -> Result<FxElementDef, ShowError> {
    match el {
        FxElementXml::StaticTrait {
            trait_name,
            op,
            target_group,
            palette_ref,
            value_start,
            value_end,
            hex_start,
            hex_end,
            shutter_mode,
            order,
        } => Ok(FxElementDef::StaticTrait {
            trait_name,
            op,
            target_group,
            palette_ref,
            value_start,
            value_end,
            hex_start,
            hex_end,
            shutter_mode,
            order: order.as_deref().map(OrderRule::from_str).transpose()?,
        }),
        FxElementXml::Curve1D {
            trait_name,
            op,
            waveform,
            amplitude,
            offset,
            rate_beats,
            speed_hz,
            rate_cycles,
            phase_deg,
            phase_spread_deg,
            duty,
            grayscale,
            color_width,
            gradient,
            angle_deg,
            fx_kind_tag,
            inline_colors,
            value_stops,
            palette_ref,
            order,
        } => Ok(FxElementDef::Curve1D {
            trait_name,
            op,
            waveform,
            amplitude,
            offset,
            rate_beats,
            speed_hz,
            rate_cycles,
            phase_deg,
            phase_spread_deg,
            duty,
            grayscale,
            color_width,
            gradient,
            angle_deg,
            fx_kind_tag,
            inline_colors: parse_csv_strings(inline_colors),
            value_stops: parse_csv_f32(value_stops),
            palette_ref,
            order: order.as_deref().map(OrderRule::from_str).transpose()?,
        }),
        FxElementXml::StepChase {
            trait_name,
            op,
            step_beats,
            speed_hz,
            rate_cycles,
            one_way,
            pixels_on,
            active_ratio,
            fade,
            amplitude,
            palette_ref,
            chase_color_hex,
            bg_color_hex,
            chase_colors,
            color_mode,
            lead_fade,
            tail_fade,
            order,
        } => Ok(FxElementDef::StepChase {
            trait_name,
            op,
            step_beats,
            speed_hz,
            rate_cycles,
            one_way,
            pixels_on,
            active_ratio,
            fade,
            amplitude,
            palette_ref,
            chase_color_hex,
            bg_color_hex,
            chase_colors: parse_csv_strings(chase_colors),
            color_mode,
            lead_fade,
            tail_fade,
            order: order.as_deref().map(OrderRule::from_str).transpose()?,
        }),
        FxElementXml::SpatialShader2D {
            trait_name,
            op,
            shader,
            palette_ref,
            rate_beats,
            speed_hz,
            rate_cycles,
            phase_offset,
            spatial_freq,
            color_width,
            gradient,
            grayscale,
            transform,
            inline_colors,
            value_stops,
            direction_deg,
            center_x,
            center_y,
            box_half_x,
            box_half_y,
        } => Ok(FxElementDef::SpatialShader2D {
            trait_name,
            op,
            shader,
            palette_ref,
            rate_beats,
            speed_hz,
            rate_cycles,
            phase_offset,
            spatial_freq,
            color_width,
            gradient,
            grayscale,
            transform,
            inline_colors: parse_csv_strings(inline_colors),
            value_stops: parse_csv_f32(value_stops),
            direction_deg,
            center_x,
            center_y,
            box_half_x,
            box_half_y,
        }),
        FxElementXml::SceneSequence {
            playback_mode,
            random_next_scene,
            steps,
        } => {
            let mode = match playback_mode
                .as_deref()
                .map(str::trim)
                .map(|m| m.to_ascii_lowercase())
                .as_deref()
            {
                Some("one_shot") | Some("oneshot") => SequencePlaybackMode::OneShot,
                Some("bounce") => SequencePlaybackMode::Bounce,
                Some("random") => SequencePlaybackMode::Random,
                _ => SequencePlaybackMode::Loop,
            };
            let converted_steps = steps
                .into_iter()
                .map(|st| {
                    let unit = match st
                        .duration_unit
                        .as_deref()
                        .map(str::trim)
                        .map(|u| u.to_ascii_lowercase())
                        .as_deref()
                    {
                        Some("seconds") | Some("sec") | Some("s") => DurationUnit::Seconds,
                        _ => DurationUnit::Beats,
                    };
                    SceneSequenceStepDef {
                        scene_id: st.scene_id,
                        duration_value: st.duration_value.max(0.05),
                        duration_unit: unit,
                        fade_sec: st.fade_sec.max(0.0),
                    }
                })
                .collect();
            Ok(FxElementDef::SceneSequence {
                playback_mode: mode,
                steps: converted_steps,
                random_next_scene: random_next_scene.unwrap_or(false),
            })
        }
        FxElementXml::Motion2D {
            op,
            shape,
            center_pan,
            center_tilt,
            pan_amplitude,
            tilt_amplitude,
            rate_beats,
            speed_hz,
            rate_cycles,
            phase_deg,
            phase_spread_deg,
            lissajous_ratio_x,
            lissajous_ratio_y,
            lissajous_phase_deg,
            palette_ref,
            order,
        } => Ok(FxElementDef::Motion2D {
            op,
            shape,
            center_pan,
            center_tilt,
            pan_amplitude,
            tilt_amplitude,
            rate_beats,
            speed_hz,
            rate_cycles,
            phase_deg,
            phase_spread_deg,
            lissajous_ratio_x,
            lissajous_ratio_y,
            lissajous_phase_deg,
            palette_ref,
            order: order.as_deref().map(OrderRule::from_str).transpose()?,
        }),
        FxElementXml::Strobe {
            op,
            mode,
            hardware_shutter,
            rate_hz,
            rate_beats,
            duty,
            amplitude,
            flash_color_hex,
            order,
        } => Ok(FxElementDef::Strobe {
            op,
            mode,
            hardware_shutter,
            rate_hz,
            rate_beats,
            duty,
            amplitude,
            flash_color_hex,
            order: order.as_deref().map(OrderRule::from_str).transpose()?,
        }),
        FxElementXml::AudioMeter {
            op,
            source,
            color_mode,
            color_hex,
            palette_ref,
            sensitivity,
            peak_hold,
            studio_preview,
            order,
        } => Ok(FxElementDef::AudioMeter {
            op,
            source,
            color_mode,
            color_hex,
            palette_ref,
            sensitivity,
            peak_hold,
            studio_preview,
            order: order.as_deref().map(OrderRule::from_str).transpose()?,
        }),
        FxElementXml::StepPhaser {
            op,
            rate_beats,
            speed_hz,
            rate_cycles,
            phase_deg,
            phase_spread_deg,
            order,
            steps,
        } => Ok(FxElementDef::StepPhaser {
            op,
            rate_beats,
            speed_hz,
            rate_cycles,
            phase_deg,
            phase_spread_deg,
            order: order.as_deref().map(OrderRule::from_str).transpose()?,
            steps: steps
                .into_iter()
                .map(|s| StepPhaserStepDef {
                    width: s.width,
                    hold: s.hold,
                    transition: s.transition,
                    dimmer: s.dimmer,
                    color: s.color,
                    pan: s.pan,
                    tilt: s.tilt,
                    position_palette_ref: s.position_palette_ref,
                    zoom: s.zoom,
                    focus: s.focus,
                    shutter_mode: s.shutter_mode,
                    shutter_hz: s.shutter_hz,
                })
                .collect(),
        }),
        FxElementXml::SceneStack {
            entries,
            inline_overrides,
        } => {
            let mut overrides = Vec::new();
            if let Some(ov) = inline_overrides {
                for sub in ov.elements {
                    overrides.push(fx_from_xml(sub)?);
                }
            }
            Ok(FxElementDef::SceneStack {
                entries: entries
                    .into_iter()
                    .map(|e| SceneStackEntryDef {
                        scene_id: e.scene_id,
                        muted: e.muted,
                        weight: e.weight.clamp(0.0, 1.0),
                    })
                    .collect(),
                inline_overrides: overrides,
            })
        }
        FxElementXml::AutomationCurve { .. } => Err(ShowError::Xml(
            "AutomationCurve is only valid inside a Timeline Clip".to_string(),
        )),
    }
}

fn fx_to_xml(el: &FxElementDef) -> FxElementXml {
    match el {
        FxElementDef::StaticTrait {
            trait_name,
            op,
            target_group,
            palette_ref,
            value_start,
            value_end,
            hex_start,
            hex_end,
            shutter_mode,
            order,
        } => FxElementXml::StaticTrait {
            trait_name: trait_name.clone(),
            op: op.clone(),
            target_group: target_group.clone(),
            palette_ref: palette_ref.clone(),
            value_start: *value_start,
            value_end: *value_end,
            hex_start: hex_start.clone(),
            hex_end: hex_end.clone(),
            shutter_mode: shutter_mode.clone(),
            order: order.map(|o| o.to_string()),
        },
        FxElementDef::Curve1D {
            trait_name,
            op,
            waveform,
            amplitude,
            offset,
            rate_beats,
            speed_hz,
            rate_cycles,
            phase_deg,
            phase_spread_deg,
            duty,
            grayscale,
            color_width,
            gradient,
            angle_deg,
            fx_kind_tag,
            inline_colors,
            value_stops,
            palette_ref,
            order,
        } => FxElementXml::Curve1D {
            trait_name: trait_name.clone(),
            op: op.clone(),
            waveform: waveform.clone(),
            amplitude: *amplitude,
            offset: *offset,
            rate_beats: *rate_beats,
            speed_hz: *speed_hz,
            rate_cycles: *rate_cycles,
            phase_deg: *phase_deg,
            phase_spread_deg: *phase_spread_deg,
            duty: *duty,
            grayscale: *grayscale,
            color_width: *color_width,
            gradient: *gradient,
            angle_deg: *angle_deg,
            fx_kind_tag: fx_kind_tag.clone(),
            inline_colors: serialize_csv_strings(inline_colors),
            value_stops: serialize_csv_f32(value_stops),
            palette_ref: palette_ref.clone(),
            order: order.map(|o| o.to_string()),
        },
        FxElementDef::StepChase {
            trait_name,
            op,
            step_beats,
            speed_hz,
            rate_cycles,
            one_way,
            pixels_on,
            active_ratio,
            fade,
            amplitude,
            palette_ref,
            chase_color_hex,
            bg_color_hex,
            chase_colors,
            color_mode,
            lead_fade,
            tail_fade,
            order,
        } => FxElementXml::StepChase {
            trait_name: trait_name.clone(),
            op: op.clone(),
            step_beats: *step_beats,
            speed_hz: *speed_hz,
            rate_cycles: *rate_cycles,
            one_way: *one_way,
            pixels_on: *pixels_on,
            active_ratio: *active_ratio,
            fade: *fade,
            amplitude: *amplitude,
            palette_ref: palette_ref.clone(),
            chase_color_hex: chase_color_hex.clone(),
            bg_color_hex: bg_color_hex.clone(),
            chase_colors: serialize_csv_strings(chase_colors),
            color_mode: color_mode.clone(),
            lead_fade: *lead_fade,
            tail_fade: *tail_fade,
            order: order.map(|o| o.to_string()),
        },
        FxElementDef::SpatialShader2D {
            trait_name,
            op,
            shader,
            palette_ref,
            rate_beats,
            speed_hz,
            rate_cycles,
            phase_offset,
            spatial_freq,
            color_width,
            gradient,
            grayscale,
            transform,
            inline_colors,
            value_stops,
            direction_deg,
            center_x,
            center_y,
            box_half_x,
            box_half_y,
        } => FxElementXml::SpatialShader2D {
            trait_name: trait_name.clone(),
            op: op.clone(),
            shader: shader.clone(),
            palette_ref: palette_ref.clone(),
            rate_beats: *rate_beats,
            speed_hz: *speed_hz,
            rate_cycles: *rate_cycles,
            phase_offset: *phase_offset,
            spatial_freq: *spatial_freq,
            color_width: *color_width,
            gradient: *gradient,
            grayscale: *grayscale,
            transform: transform.clone(),
            inline_colors: serialize_csv_strings(inline_colors),
            value_stops: serialize_csv_f32(value_stops),
            direction_deg: *direction_deg,
            center_x: *center_x,
            center_y: *center_y,
            box_half_x: *box_half_x,
            box_half_y: *box_half_y,
        },
        FxElementDef::SceneSequence {
            playback_mode,
            steps,
            random_next_scene,
        } => FxElementXml::SceneSequence {
            playback_mode: Some(match playback_mode {
                SequencePlaybackMode::Loop => "loop".to_string(),
                SequencePlaybackMode::OneShot => "one_shot".to_string(),
                SequencePlaybackMode::Bounce => "bounce".to_string(),
                SequencePlaybackMode::Random => "random".to_string(),
            }),
            random_next_scene: if *random_next_scene { Some(true) } else { None },
            steps: steps
                .iter()
                .map(|st| SceneSequenceStepXml {
                    scene_id: st.scene_id.clone(),
                    duration_value: st.duration_value,
                    duration_unit: Some(match st.duration_unit {
                        DurationUnit::Beats => "beats".to_string(),
                        DurationUnit::Seconds => "seconds".to_string(),
                    }),
                    fade_sec: st.fade_sec,
                })
                .collect(),
        },
        FxElementDef::Motion2D {
            op,
            shape,
            center_pan,
            center_tilt,
            pan_amplitude,
            tilt_amplitude,
            rate_beats,
            speed_hz,
            rate_cycles,
            phase_deg,
            phase_spread_deg,
            lissajous_ratio_x,
            lissajous_ratio_y,
            lissajous_phase_deg,
            palette_ref,
            order,
        } => FxElementXml::Motion2D {
            op: op.clone(),
            shape: shape.clone(),
            center_pan: *center_pan,
            center_tilt: *center_tilt,
            pan_amplitude: *pan_amplitude,
            tilt_amplitude: *tilt_amplitude,
            rate_beats: *rate_beats,
            speed_hz: *speed_hz,
            rate_cycles: *rate_cycles,
            phase_deg: *phase_deg,
            phase_spread_deg: *phase_spread_deg,
            lissajous_ratio_x: *lissajous_ratio_x,
            lissajous_ratio_y: *lissajous_ratio_y,
            lissajous_phase_deg: *lissajous_phase_deg,
            palette_ref: palette_ref.clone(),
            order: order.map(|o| o.to_string()),
        },
        FxElementDef::Strobe {
            op,
            mode,
            hardware_shutter,
            rate_hz,
            rate_beats,
            duty,
            amplitude,
            flash_color_hex,
            order,
        } => FxElementXml::Strobe {
            op: op.clone(),
            mode: mode.clone(),
            hardware_shutter: *hardware_shutter,
            rate_hz: *rate_hz,
            rate_beats: *rate_beats,
            duty: *duty,
            amplitude: *amplitude,
            flash_color_hex: flash_color_hex.clone(),
            order: order.map(|o| o.to_string()),
        },
        FxElementDef::AudioMeter {
            op,
            source,
            color_mode,
            color_hex,
            palette_ref,
            sensitivity,
            peak_hold,
            studio_preview,
            order,
        } => FxElementXml::AudioMeter {
            op: op.clone(),
            source: source.clone(),
            color_mode: color_mode.clone(),
            color_hex: color_hex.clone(),
            palette_ref: palette_ref.clone(),
            sensitivity: *sensitivity,
            peak_hold: *peak_hold,
            studio_preview: *studio_preview,
            order: order.map(|o| o.to_string()),
        },
        FxElementDef::StepPhaser {
            op,
            rate_beats,
            speed_hz,
            rate_cycles,
            phase_deg,
            phase_spread_deg,
            order,
            steps,
        } => FxElementXml::StepPhaser {
            op: op.clone(),
            rate_beats: *rate_beats,
            speed_hz: *speed_hz,
            rate_cycles: *rate_cycles,
            phase_deg: *phase_deg,
            phase_spread_deg: *phase_spread_deg,
            order: order.map(|o| o.to_string()),
            steps: steps
                .iter()
                .map(|s| StepPhaserStepXml {
                    width: s.width,
                    hold: s.hold,
                    transition: s.transition.clone(),
                    dimmer: s.dimmer,
                    color: s.color.clone(),
                    pan: s.pan,
                    tilt: s.tilt,
                    position_palette_ref: s.position_palette_ref.clone(),
                    zoom: s.zoom,
                    focus: s.focus,
                    shutter_mode: s.shutter_mode.clone(),
                    shutter_hz: s.shutter_hz,
                })
                .collect(),
        },
        FxElementDef::SceneStack {
            entries,
            inline_overrides,
        } => FxElementXml::SceneStack {
            entries: entries
                .iter()
                .map(|e| SceneStackEntryXml {
                    scene_id: e.scene_id.clone(),
                    muted: e.muted,
                    weight: e.weight.clamp(0.0, 1.0),
                })
                .collect(),
            inline_overrides: if inline_overrides.is_empty() {
                None
            } else {
                Some(InlineOverridesXml {
                    elements: inline_overrides.iter().map(fx_to_xml).collect(),
                })
            },
        },
    }
}

pub fn serialize_show_xml(show: &ShowState) -> Result<String, ShowError> {
    if show.read_only_newer_version {
        return Err(ShowError::ReadOnlyNewerSchema(show.version.clone()));
    }

    let universes_xml: Vec<UniverseXml> = show
        .network_outputs
        .universes
        .iter()
        .map(|u| match &u.protocol {
            ProtocolKind::ArtNet {
                mode,
                net,
                subnet,
                uni,
            } => {
                let (mode_str, target_ip) = match mode {
                    ArtNetOutputMode::Broadcast => ("broadcast".to_string(), None),
                    ArtNetOutputMode::Unicast { target_ip } => {
                        ("unicast".to_string(), Some(target_ip.to_string()))
                    }
                };
                UniverseXml {
                    id: u.id,
                    protocol: "artnet".to_string(),
                    mode: mode_str,
                    target_ip,
                    net: Some(*net),
                    subnet: Some(*subnet),
                    uni: Some(*uni),
                    sacn_universe: None,
                    priority: None,
                    usb_serial: None,
                    usb_port: None,
                    usb_output: None,
                }
            }
            ProtocolKind::Sacn {
                mode,
                sacn_universe,
                priority,
            } => {
                let (mode_str, target_ip) = match mode {
                    SacnOutputMode::Multicast => ("multicast".to_string(), None),
                    SacnOutputMode::Unicast { target_ip } => {
                        ("unicast".to_string(), Some(target_ip.to_string()))
                    }
                };
                UniverseXml {
                    id: u.id,
                    protocol: "sacn".to_string(),
                    mode: mode_str,
                    target_ip,
                    net: None,
                    subnet: None,
                    uni: None,
                    sacn_universe: Some(*sacn_universe),
                    priority: Some(*priority),
                    usb_serial: None,
                    usb_port: None,
                    usb_output: None,
                }
            }
            ProtocolKind::UsbDmx {
                profile,
                device_serial,
                port_name,
                port_index,
            } => {
                let mode_str = match profile {
                    UsbDmxProfile::EnttecPro => "enttec_pro".to_string(),
                    UsbDmxProfile::OpenDmx => "open_dmx".to_string(),
                };
                UniverseXml {
                    id: u.id,
                    protocol: "usb_dmx".to_string(),
                    mode: mode_str,
                    target_ip: None,
                    net: None,
                    subnet: None,
                    uni: None,
                    sacn_universe: None,
                    priority: None,
                    usb_serial: device_serial.clone().filter(|s| !s.trim().is_empty()),
                    usb_port: port_name.clone().filter(|s| !s.trim().is_empty()),
                    usb_output: if *port_index == 2 { Some(2) } else { None },
                }
            }
        })
        .collect();

    let mut palette_items = Vec::new();
    for cp in &show.color_palettes {
        palette_items.push(PaletteItemXml::ColorPalette {
            id: cp.id.clone(),
            name: cp.name.clone(),
            hex_start: cp.hex_start.clone(),
            hex_end: cp.hex_end.clone(),
            colors: if cp.colors.len() >= 2 {
                Some(cp.colors.join(","))
            } else {
                None
            },
        });
    }
    for dp in &show.dimmer_palettes {
        palette_items.push(PaletteItemXml::DimmerPalette {
            id: dp.id.clone(),
            name: dp.name.clone(),
            value_start: dp.value_start,
            value_end: dp.value_end,
        });
    }
    for pp in &show.position_palettes {
        palette_items.push(PaletteItemXml::PositionPalette {
            id: pp.id.clone(),
            name: pp.name.clone(),
            pan: pp.pan.clamp(0.0, 1.0),
            tilt: pp.tilt.clamp(0.0, 1.0),
        });
    }
    for bp in &show.beam_palettes {
        palette_items.push(PaletteItemXml::BeamPalette {
            id: bp.id.clone(),
            name: bp.name.clone(),
            zoom: bp.zoom.map(|v| v.clamp(0.0, 1.0)),
            focus: bp.focus.map(|v| v.clamp(0.0, 1.0)),
            iris: bp.iris.map(|v| v.clamp(0.0, 1.0)),
            gobo_slot: bp.gobo_slot,
            gobo_rotation: bp.gobo_rotation.map(|v| v.clamp(-1.0, 1.0)),
            prism: bp.prism.map(|v| v.clamp(0.0, 1.0)),
            prism_rotation: bp.prism_rotation.map(|v| v.clamp(-1.0, 1.0)),
            frost: bp.frost.map(|v| v.clamp(0.0, 1.0)),
        });
    }

    let fixtures_xml: Vec<FixtureInstanceXml> = show
        .patch
        .iter()
        .map(|fx| {
            let sb = fx.stage_bounds.sanitized();
            FixtureInstanceXml {
                id: fx.id.clone(),
                profile: fx.profile.clone(),
                mode: fx.mode.clone(),
                name: fx.name.clone(),
                universe: fx.universe,
                address: fx.address,
                channel_count: Some(fx.channel_count),
                role: fx.role.map(|r| r.as_str().to_string()),
                grid_pos: GridPosXml {
                    x: fx.grid_pos.x,
                    y: fx.grid_pos.y,
                    rotation: fx.grid_pos.rotation,
                    scale_x: fx.grid_pos.scale_x,
                    scale_y: fx.grid_pos.scale_y,
                },
                calibration: CalibrationXml {
                    gamma: fx.calibration.gamma,
                    min_dimmer_dmx: fx.calibration.min_dimmer_dmx,
                    max_dimmer_dmx: fx.calibration.max_dimmer_dmx,
                    white_mode: match fx.calibration.white_mode {
                        WhiteMode::Replace => "replace".to_string(),
                        WhiteMode::Add => "add".to_string(),
                        WhiteMode::Off => "off".to_string(),
                    },
                    white_gain: fx.calibration.white_gain,
                },
                stage_bounds: StageBoundsXml {
                    pan_invert: sb.pan_invert,
                    tilt_invert: sb.tilt_invert,
                    pan_tilt_swap: sb.pan_tilt_swap,
                    pan_min: sb.pan_min,
                    pan_max: sb.pan_max,
                    tilt_min: sb.tilt_min,
                    tilt_max: sb.tilt_max,
                },
            }
        })
        .collect();

    let groups_xml: Vec<GroupXml> = show
        .groups
        .iter()
        .map(|g| GroupXml {
            id: g.id.clone(),
            name: g.name.clone(),
            order: g.order.to_string(),
            targets: g
                .targets
                .iter()
                .map(|t| TargetXml {
                    target_ref: t.clone(),
                })
                .collect(),
        })
        .collect();

    let fx_blocks_xml: Vec<FxBlockXml> = show
        .fx_library
        .iter()
        .map(|b| FxBlockXml {
            id: b.id.clone(),
            name: b.name.clone(),
            target_group: b.target_group.clone(),
            duration_beats: b.duration_beats,
            duration_sec: b.duration_sec,
            loop_block: b.loop_block,
            elements: b.elements.iter().map(fx_to_xml).collect(),
        })
        .collect();

    let scenes_xml: Vec<SceneXml> = show
        .scenes
        .iter()
        .map(|s| SceneXml {
            id: s.id.clone(),
            name: s.name.clone(),
            bank: s.bank.clone(),
            target_group: s.target_group.clone(),
            priority: s.priority,
            fade_in_sec: s.fade_in_sec,
            fade_out_sec: s.fade_out_sec,
            duration_value: s.duration_value,
            duration_unit: Some(match s.duration_unit {
                DurationUnit::Beats => "beats".to_string(),
                DurationUnit::Seconds => "seconds".to_string(),
            }),
            timeline_ref: s.timeline_ref.clone(),
            flash_mode: s.flash_mode,
            block_refs: s
                .block_refs
                .iter()
                .map(|r| BlockRefXml { ref_id: r.clone() })
                .collect(),
        })
        .collect();

    let timelines_xml: Vec<TimelineXml> = show
        .timelines
        .iter()
        .map(|tl| TimelineXml {
            id: tl.id.clone(),
            name: tl.name.clone(),
            duration_sec: tl.duration_sec,
            grid_offset_sec: tl.grid_offset_sec,
            loop_timeline: tl.loop_timeline,
            loop_region_enabled: tl.loop_region_enabled,
            loop_in_sec: tl.loop_in_sec,
            loop_out_sec: tl.loop_out_sec,
            tempo_map: TempoMapXml {
                tempos: tl
                    .tempo_map
                    .iter()
                    .map(|t| TempoXml {
                        at_sec: t.at_sec,
                        bpm: t.bpm,
                    })
                    .collect(),
            },
            audio_track: tl.audio_track.as_ref().map(|a| AudioTrackXml {
                file: a.file.clone(),
                abs_fallback: a.abs_fallback.clone(),
                sha256: a.sha256.clone(),
                offset_sec: a.offset_sec,
                transient_sensitivity: a.transient_sensitivity,
            }),
            auto_timeline: if tl.auto_settings.is_some() || !tl.auto_zones.is_empty() {
                let s = tl
                    .auto_settings
                    .as_ref()
                    .map(AutoTimelineSettingsDef::sanitized)
                    .unwrap_or_default();
                let excluded = if s.excluded_tiers.is_empty() {
                    None
                } else {
                    Some(
                        s.excluded_tiers
                            .iter()
                            .map(|t| t.as_str())
                            .collect::<Vec<_>>()
                            .join(","),
                    )
                };
                Some(AutoTimelineXml {
                    seed: Some(s.seed),
                    profile_id: s.profile_id,
                    excluded_tiers: excluded,
                    scope: Some(s.scope.as_str().to_string()),
                    track_mode: Some(s.track_mode.as_str().to_string()),
                    beats_per_bar: Some(s.beats_per_bar),
                    phrase_bars: Some(s.phrase_bars),
                    color_underlay: Some(s.color_underlay),
                    role_split: Some(s.role_split),
                    markers: Some(s.generate_markers),
                    curves: Some(s.automation_curves),
                    accents: Some(s.accents_enabled),
                    accent_density: Some(s.accent_density),
                    snare_accents: Some(s.snare_accents),
                    drop_hits: Some(s.drop_hits),
                    vocabulary: if s.vocabulary == SectionVocabulary::Electronic {
                        None
                    } else {
                        Some(s.vocabulary.as_str().to_string())
                    },
                    zones: tl
                        .auto_zones
                        .iter()
                        .map(|z| ZoneXml {
                            id: z.id.clone(),
                            start_sec: z.start_sec.max(0.0),
                            end_sec: z.end_sec.max(z.start_sec.max(0.0)),
                            section: z.section.as_str().to_string(),
                            detected_tier: z.detected_tier.as_str().to_string(),
                            tier_override: z.tier_override.map(|t| t.as_str().to_string()),
                            user_edited: z.user_edited,
                        })
                        .collect(),
                })
            } else {
                None
            },
            markers: MarkersXml {
                markers: tl
                    .markers
                    .iter()
                    .map(|m| MarkerXml {
                        id: m.id.clone(),
                        time_sec: m.time_sec.max(0.0),
                        label: m.label.clone(),
                        color: m.color.clone(),
                    })
                    .collect(),
            },
            tracks: tl
                .tracks
                .iter()
                .map(|tr| TrackXml {
                    id: tr.id.clone(),
                    name: tr.name.clone(),
                    track_type: Some(match tr.track_type {
                        TrackType::Untyped => "untyped".to_string(),
                        TrackType::Effect => "effect".to_string(),
                        TrackType::Music => "music".to_string(),
                        TrackType::Color => "color".to_string(),
                    }),
                    target_group: tr.target_group.clone(),
                    height_px: tr.height_px.map(|h| h.clamp(56, 196)),
                    clips: tr
                        .clips
                        .iter()
                        .map(|c| {
                            let mut elements: Vec<FxElementXml> =
                                c.inline_fx.iter().map(fx_to_xml).collect();
                            for curve in &c.automation_curves {
                                if curve.keyframes.is_empty() {
                                    continue;
                                }
                                let target_str = match curve.target {
                                    AutomationTarget::Speed => "speed",
                                    AutomationTarget::Dimmer => "dimmer",
                                };
                                let keyframes = curve
                                    .keyframes
                                    .iter()
                                    .map(|kf| {
                                        let interp_str = match kf.interpolation {
                                            KeyframeInterpolation::Linear => "linear",
                                            KeyframeInterpolation::EaseIn => "ease_in",
                                            KeyframeInterpolation::EaseOut => "ease_out",
                                            KeyframeInterpolation::EaseInOut => "ease_in_out",
                                            KeyframeInterpolation::Bezier => "bezier",
                                        };
                                        AutomationKeyframeXml {
                                            time_sec: kf.time_sec.max(0.0),
                                            value: kf.value,
                                            interpolation: Some(interp_str.to_string()),
                                            out_x: kf.out_handle.map(|h| h[0]),
                                            out_y: kf.out_handle.map(|h| h[1]),
                                            in_x: kf.in_handle.map(|h| h[0]),
                                            in_y: kf.in_handle.map(|h| h[1]),
                                        }
                                    })
                                    .collect();
                                elements.push(FxElementXml::AutomationCurve {
                                    target: target_str.to_string(),
                                    keyframes,
                                });
                            }
                            ClipXml {
                                ref_scene: c.ref_scene.clone(),
                                ref_block: c.ref_block.clone(),
                                palette_override: c.palette_override.clone(),
                                start_sec: c.start_sec,
                                duration_sec: c.duration_sec,
                                fade_in_sec: c.fade_in_sec,
                                fade_out_sec: c.fade_out_sec,
                                transition_in_sec: c.transition_in_sec.max(0.0),
                                audio_file: c.audio_file.clone(),
                                time_stretch: c.time_stretch,
                                source_duration_sec: c.source_duration_sec,
                                elements,
                            }
                        })
                        .collect(),
                })
                .collect(),
        })
        .collect();

    let xml_doc = TaktLightShowXml {
        version: CURRENT_SHOW_SCHEMA_VERSION.to_string(),
        name: show.name.clone(),
        bpm: show.bpm,
        network_outputs: NetworkOutputsXml {
            frame_rate_hz: show.network_outputs.frame_rate_hz,
            adapter: show.network_outputs.adapter.clone(),
            subnet: show.network_outputs.subnet.clone(),
            offline_fallback: show.network_outputs.offline_fallback,
            artsync: show.network_outputs.artsync,
            universes: universes_xml,
        },
        palettes: PalettesXml {
            items: palette_items,
        },
        patch: PatchXml {
            fixtures: fixtures_xml,
        },
        groups: GroupsXml { groups: groups_xml },
        fx_library: FxLibraryXml {
            blocks: fx_blocks_xml,
        },
        scenes: ScenesXml { scenes: scenes_xml },
        timelines: TimelinesXml {
            timelines: timelines_xml,
        },
        bank_colors: BankColorsXml {
            entries: show
                .bank_colors
                .iter()
                .filter(|(k, v)| !k.trim().is_empty() && !v.trim().is_empty())
                .map(|(bank, color)| BankColorXml {
                    bank: bank.clone(),
                    color: color.clone(),
                })
                .collect(),
        },
        bank_energy_tiers: BankEnergyTiersXml {
            entries: show
                .bank_energy_tiers
                .iter()
                .filter(|(k, _)| !k.trim().is_empty())
                .map(|(bank, tier)| BankEnergyTierXml {
                    bank: bank.clone(),
                    tier: tier.as_str().to_string(),
                })
                .collect(),
        },
        autopilot_color_banks: AutoPilotColorBanksXml {
            entries: show
                .autopilot_color_banks
                .iter()
                .map(|b| b.trim())
                .filter(|b| !b.is_empty())
                .map(|b| AutoPilotColorBankXml {
                    name: b.to_string(),
                })
                .collect(),
        },
        key_bindings: KeyBindingsXml {
            entries: show
                .key_bindings
                .iter()
                .filter(|(k, v)| !k.trim().is_empty() && !v.trim().is_empty())
                .map(|(target, key)| KeyBindingXml {
                    target: target.clone(),
                    key: key.clone(),
                })
                .collect(),
        },
        group_mixer_strips: GroupMixerStripsXml {
            entries: show
                .group_mixer_strips
                .iter()
                .filter(|(k, _)| !k.trim().is_empty())
                .map(|(group, strip)| GroupMixerStripXml {
                    group: group.clone(),
                    dimmer: strip.dimmer,
                    hue_shift_deg: strip.hue_shift_deg,
                    saturation: strip.saturation,
                    strobe_enabled: strip.strobe_enabled,
                    strobe_hz: strip.strobe_hz,
                    mode: strip.mode.clone(),
                })
                .collect(),
        },
        embedded_fixtures: EmbeddedFixturesXml {
            entries: show
                .embedded_fixtures
                .iter()
                .filter(|(k, v)| !k.trim().is_empty() && !v.trim().is_empty())
                .map(|(id, raw_json)| EmbeddedFixtureXml {
                    id: id.clone(),
                    raw_json: raw_json.clone(),
                })
                .collect(),
        },
        midi_mappings: MidiMappingsXml {
            entries: show
                .midi_mappings
                .iter()
                .map(|b| {
                    let kind = match b.kind {
                        MidiMessageKind::Note => "note",
                        MidiMessageKind::ControlChange => "control_change",
                    }
                    .to_string();
                    let (target_type, target_ref, multiplier) = match &b.target {
                        MidiTarget::GrandMaster => ("grand_master", None, None),
                        MidiTarget::Blackout => ("blackout", None, None),
                        MidiTarget::TapTempo => ("tap_tempo", None, None),
                        MidiTarget::FlashStrobe => ("flash_strobe", None, None),
                        MidiTarget::SpeedMultiplier { multiplier } => {
                            ("speed_multiplier", None, Some(*multiplier))
                        }
                        MidiTarget::SpeedFreeze => ("speed_freeze", None, None),
                        MidiTarget::GroupDimmer { group_id } => {
                            ("group_dimmer", Some(group_id.clone()), None)
                        }
                        MidiTarget::SceneTrigger { scene_id } => {
                            ("scene_trigger", Some(scene_id.clone()), None)
                        }
                        MidiTarget::AutoPilotToggle => ("autopilot_toggle", None, None),
                        MidiTarget::AutoPilotLockTier => ("autopilot_lock_tier", None, None),
                        MidiTarget::AutoPilotNextScene => ("autopilot_next_scene", None, None),
                        MidiTarget::AutoPilotNextColor => ("autopilot_next_color", None, None),
                        MidiTarget::MidiBankPrev => ("midi_bank_prev", None, None),
                        MidiTarget::MidiBankNext => ("midi_bank_next", None, None),
                        MidiTarget::MidiBankSelect { bank } => {
                            ("midi_bank_select", Some(bank.to_string()), None)
                        }
                        MidiTarget::HazerArm { lane_id } => {
                            ("hazer_arm", Some(lane_id.clone()), None)
                        }
                        MidiTarget::HazerBurst { lane_id } => {
                            ("hazer_burst", Some(lane_id.clone()), None)
                        }
                        MidiTarget::HazerLevel { lane_id } => {
                            ("hazer_level", Some(lane_id.clone()), None)
                        }
                    };
                    MidiBindingXml {
                        id: b.id.clone(),
                        channel: b.channel,
                        kind,
                        number: b.number & 0x7F,
                        target_type: target_type.to_string(),
                        target_ref,
                        multiplier,
                        bank: b.bank.map(|bk| bk.min(MAX_MIDI_BANKS - 1)),
                        feedback_enabled: b.feedback_enabled,
                        feedback_on_value: b.feedback_on_value & 0x7F,
                        feedback_off_value: b.feedback_off_value & 0x7F,
                        feedback_idle_value: b.feedback_idle_value.map(|v| v & 0x7F),
                        feedback_channel: b.feedback_channel.map(|ch| ch & 0x0F),
                    }
                })
                .collect(),
        },
        energy_profiles: EnergyProfilesXml {
            entries: show
                .energy_profiles
                .iter()
                .map(|p| {
                    let rule_to_xml = |tier: EnergyTier, r: &EnergyTierRuleDef| EnergyTierRuleXml {
                        name: tier.as_str().to_string(),
                        scene_ids: (!r.scene_ids.is_empty()).then(|| r.scene_ids.join(",")),
                        palette_ids: (!r.palette_ids.is_empty()).then(|| r.palette_ids.join(",")),
                        keep_baked_scene_colors: r.keep_baked_scene_colors,
                        effect_rotate_beats: r.effect_rotate_beats,
                        color_rotate_beats: r.color_rotate_beats,
                        effect_rotate_auto: r.effect_rotate_auto,
                        color_rotate_auto: r.color_rotate_auto,
                        speed_multiplier: r.speed_multiplier,
                        transition_fade_sec: r.transition_fade_sec,
                        kick_flash_enabled: r.kick_flash_enabled,
                        kick_flash_divider: Some(r.kick_flash_divider.clamp(1, 32)),
                        dimmer_ceiling: r.dimmer_ceiling,
                    };
                    EnergyProfileXml {
                        id: p.id.clone(),
                        name: p.name.clone(),
                        target_bank: Some(p.target_bank.clone()),
                        silence_threshold: Some(p.silence_threshold),
                        low_to_med_threshold: Some(p.low_to_med_threshold),
                        med_to_high_threshold: Some(p.med_to_high_threshold),
                        hysteresis: Some(p.hysteresis),
                        attack_sec: Some(p.attack_sec),
                        release_sec: Some(p.release_sec),
                        agc_window_sec: Some(p.agc_window_sec),
                        palette_fade_sec: Some(p.palette_fade_sec),
                        fallback_bpm: Some(p.fallback_bpm),
                        style_adaptation: Some(p.style_adaptation),
                        preserve_color_scene_ids: (!p.preserve_color_scene_ids.is_empty())
                            .then(|| p.preserve_color_scene_ids.join(",")),
                        tiers: vec![
                            rule_to_xml(EnergyTier::Silence, &p.silence),
                            rule_to_xml(EnergyTier::Low, &p.low),
                            rule_to_xml(EnergyTier::Medium, &p.medium),
                            rule_to_xml(EnergyTier::High, &p.high),
                        ],
                    }
                })
                .collect(),
        },
        hazer_lanes: HazerLanesXml {
            entries: show
                .hazer_lanes
                .iter()
                .map(|h| HazerLaneXml {
                    id: h.id.clone(),
                    name: h.name.clone(),
                    universe: h.universe,
                    output_channel: h.output_channel,
                    fan_channel: h.fan_channel,
                    max_output_dmx: h.max_output_dmx,
                    max_burst_sec: h.max_burst_sec.clamp(1.0, 60.0),
                    cooldown_sec: h.cooldown_sec.clamp(0.0, 120.0),
                    fixture_id: h.fixture_id.clone(),
                })
                .collect(),
        },
    };

    let mut buffer = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n");
    let mut ser = Serializer::with_root(&mut buffer, Some("TaktLightShow"))
        .map_err(|e| ShowError::Xml(e.to_string()))?;
    ser.indent(' ', 2);
    xml_doc
        .serialize(ser)
        .map_err(|e| ShowError::Xml(e.to_string()))?;
    buffer.push('\n');
    Ok(buffer)
}

pub fn deserialize_show_xml(raw_xml: &str) -> Result<ShowState, ShowError> {
    let raw_version = extract_root_version(raw_xml)
        .ok_or_else(|| ShowError::Xml("missing mandatory root version attribute".to_string()))?;
    let ver_tuple = parse_version_tuple(&raw_version);
    let current_tuple = parse_version_tuple(CURRENT_SHOW_SCHEMA_VERSION);

    let read_only_newer = ver_tuple > current_tuple;
    let migrated_xml = if ver_tuple < (1, 0) {
        migrate_v0_9_to_v1_0(raw_xml)
    } else {
        raw_xml.to_string()
    };

    let parsed: TaktLightShowXml =
        xml_from_str(&migrated_xml).map_err(|e| ShowError::Xml(e.to_string()))?;

    let mut universes = Vec::with_capacity(parsed.network_outputs.universes.len());
    for u in parsed.network_outputs.universes {
        let protocol = match u.protocol.as_str() {
            "artnet" => {
                let mode = match u.mode.as_str() {
                    "unicast" => {
                        let ip_str = u.target_ip.as_deref().ok_or_else(|| {
                            ShowError::Xml(format!("ArtNet unicast universe {} missing target_ip", u.id))
                        })?;
                        let target_ip: Ipv4Addr = ip_str
                            .parse()
                            .map_err(|_| ShowError::Xml(format!("invalid IPv4 '{ip_str}'")))?;
                        ArtNetOutputMode::Unicast { target_ip }
                    }
                    _ => ArtNetOutputMode::Broadcast,
                };
                ProtocolKind::ArtNet {
                    mode,
                    net: u.net.unwrap_or(0),
                    subnet: u.subnet.unwrap_or(0),
                    uni: u.uni.unwrap_or(0),
                }
            }
            "sacn" => {
                let mode = match u.mode.as_str() {
                    "unicast" => {
                        let ip_str = u.target_ip.as_deref().ok_or_else(|| {
                            ShowError::Xml(format!("sACN unicast universe {} missing target_ip", u.id))
                        })?;
                        let target_ip: Ipv4Addr = ip_str
                            .parse()
                            .map_err(|_| ShowError::Xml(format!("invalid IPv4 '{ip_str}'")))?;
                        SacnOutputMode::Unicast { target_ip }
                    }
                    _ => SacnOutputMode::Multicast,
                };
                ProtocolKind::Sacn {
                    mode,
                    sacn_universe: u.sacn_universe.unwrap_or(u.id),
                    priority: u.priority.unwrap_or(100),
                }
            }
            "usb_dmx" => {
                let profile = match u.mode.as_str() {
                    "enttec_pro" | "" => UsbDmxProfile::EnttecPro,
                    "open_dmx" => UsbDmxProfile::OpenDmx,
                    other => {
                        return Err(ShowError::Xml(format!(
                            "unsupported usb_dmx mode '{other}' on universe {}",
                            u.id
                        )))
                    }
                };
                let port_index = match u.usb_output {
                    None | Some(1) => 1,
                    Some(2) if profile == UsbDmxProfile::EnttecPro => 2,
                    Some(2) => {
                        return Err(ShowError::Xml(format!(
                            "Open DMX universe {} only supports single output port 1",
                            u.id
                        )))
                    }
                    Some(other) => {
                        return Err(ShowError::Xml(format!(
                            "invalid usb_output '{}' on universe {} (expected 1 or 2)",
                            other, u.id
                        )))
                    }
                };
                ProtocolKind::UsbDmx {
                    profile,
                    device_serial: u.usb_serial.filter(|s| !s.trim().is_empty()),
                    port_name: u.usb_port.filter(|s| !s.trim().is_empty()),
                    port_index,
                }
            }
            other => {
                return Err(ShowError::Xml(format!(
                    "unsupported universe protocol '{other}'"
                )))
            }
        };
        universes.push(UniverseConfig::new(u.id, protocol));
    }

    let mut color_palettes = Vec::new();
    let mut dimmer_palettes = Vec::new();
    let mut position_palettes = Vec::new();
    let mut beam_palettes = Vec::new();
    for item in parsed.palettes.items {
        match item {
            PaletteItemXml::ColorPalette {
                id,
                name,
                hex_start,
                hex_end,
                colors,
            } => color_palettes.push(ColorPaletteDef {
                id,
                name,
                hex_start,
                hex_end,
                colors: parse_csv_strings(colors),
            }),
            PaletteItemXml::DimmerPalette {
                id,
                name,
                value_start,
                value_end,
            } => dimmer_palettes.push(DimmerPaletteDef {
                id,
                name,
                value_start,
                value_end,
            }),
            PaletteItemXml::PositionPalette {
                id,
                name,
                pan,
                tilt,
            } => position_palettes.push(PositionPaletteDef {
                id,
                name,
                pan: pan.clamp(0.0, 1.0),
                tilt: tilt.clamp(0.0, 1.0),
            }),
            PaletteItemXml::BeamPalette {
                id,
                name,
                zoom,
                focus,
                iris,
                gobo_slot,
                gobo_rotation,
                prism,
                prism_rotation,
                frost,
            } => beam_palettes.push(BeamPaletteDef {
                id,
                name,
                zoom: zoom.map(|v| v.clamp(0.0, 1.0)),
                focus: focus.map(|v| v.clamp(0.0, 1.0)),
                iris: iris.map(|v| v.clamp(0.0, 1.0)),
                gobo_slot,
                gobo_rotation: gobo_rotation.map(|v| v.clamp(-1.0, 1.0)),
                prism: prism.map(|v| v.clamp(0.0, 1.0)),
                prism_rotation: prism_rotation.map(|v| v.clamp(-1.0, 1.0)),
                frost: frost.map(|v| v.clamp(0.0, 1.0)),
            }),
        }
    }

    let palette_ids: HashSet<String> = color_palettes
        .iter()
        .map(|p| p.id.clone())
        .chain(dimmer_palettes.iter().map(|p| p.id.clone()))
        .chain(position_palettes.iter().map(|p| p.id.clone()))
        .chain(beam_palettes.iter().map(|p| p.id.clone()))
        .collect();

    let mut patch = Vec::with_capacity(parsed.patch.fixtures.len());
    for fx in parsed.patch.fixtures {
        let white_mode = match fx.calibration.white_mode.as_str() {
            "add" => WhiteMode::Add,
            "off" => WhiteMode::Off,
            _ => WhiteMode::Replace,
        };
        patch.push(FixtureInstance {
            id: fx.id,
            profile: fx.profile,
            mode: fx.mode,
            name: fx.name,
            universe: fx.universe,
            address: fx.address,
            channel_count: fx.channel_count.unwrap_or(1),
            grid_pos: GridPos {
                x: fx.grid_pos.x,
                y: fx.grid_pos.y,
                rotation: fx.grid_pos.rotation,
                scale_x: fx.grid_pos.scale_x,
                scale_y: fx.grid_pos.scale_y,
            },
            calibration: FixtureCalibration {
                gamma: fx.calibration.gamma,
                min_dimmer_dmx: fx.calibration.min_dimmer_dmx,
                max_dimmer_dmx: fx.calibration.max_dimmer_dmx,
                white_mode,
                white_gain: fx.calibration.white_gain,
            },
            role: fx.role.as_deref().and_then(FixtureRole::from_str_opt),
            stage_bounds: StageBounds {
                pan_invert: fx.stage_bounds.pan_invert,
                tilt_invert: fx.stage_bounds.tilt_invert,
                pan_tilt_swap: fx.stage_bounds.pan_tilt_swap,
                pan_min: fx.stage_bounds.pan_min,
                pan_max: fx.stage_bounds.pan_max,
                tilt_min: fx.stage_bounds.tilt_min,
                tilt_max: fx.stage_bounds.tilt_max,
            }
            .sanitized(),
        });
    }
    validate_patch_no_collisions(&patch)?;

    let mut groups = Vec::with_capacity(parsed.groups.groups.len());
    for g in parsed.groups.groups {
        groups.push(FixtureGroupDef {
            id: g.id,
            name: g.name,
            order: OrderRule::from_str(&g.order)?,
            targets: g.targets.into_iter().map(|t| t.target_ref).collect(),
        });
    }

    let mut fx_library = Vec::with_capacity(parsed.fx_library.blocks.len());
    let mut block_map: HashMap<String, Option<String>> = HashMap::new();
    for b in parsed.fx_library.blocks {
        let mut elements = Vec::with_capacity(b.elements.len());
        for el in b.elements {
            let conv = fx_from_xml(el)?;
            validate_fx_palette_ref(&conv, &palette_ids)?;
            elements.push(conv);
        }
        block_map.insert(b.id.clone(), b.target_group.clone());
        fx_library.push(FxBlockDef {
            id: b.id,
            name: b.name,
            target_group: b.target_group,
            duration_beats: b.duration_beats,
            duration_sec: b.duration_sec,
            loop_block: b.loop_block,
            elements,
        });
    }

    let mut scenes = Vec::with_capacity(parsed.scenes.scenes.len());
    for s in parsed.scenes.scenes {
        let refs: Vec<String> = s.block_refs.into_iter().map(|r| r.ref_id).collect();
        for ref_id in &refs {
            let block_target = block_map.get(ref_id).ok_or_else(|| {
                ShowError::Xml(format!(
                    "scene '{}' references unknown FxBlock '{}'",
                    s.id, ref_id
                ))
            })?;
            if s.target_group.is_none() && block_target.is_none() {
                return Err(ShowError::MissingTargetGroup(ref_id.clone()));
            }
        }
        let duration_unit = match s
            .duration_unit
            .as_deref()
            .map(str::trim)
            .map(|u| u.to_ascii_lowercase())
            .as_deref()
        {
            Some("seconds") | Some("sec") | Some("s") => DurationUnit::Seconds,
            _ => DurationUnit::Beats,
        };
        scenes.push(SceneDef {
            id: s.id,
            name: s.name,
            bank: s.bank,
            target_group: s.target_group,
            priority: s.priority,
            fade_in_sec: s.fade_in_sec,
            fade_out_sec: s.fade_out_sec,
            duration_value: s.duration_value.max(0.05),
            duration_unit,
            block_refs: refs,
            timeline_ref: s.timeline_ref,
            flash_mode: s.flash_mode,
        });
    }

    let mut timelines = Vec::with_capacity(parsed.timelines.timelines.len());
    for tl in parsed.timelines.timelines {
        let mut tracks = Vec::with_capacity(tl.tracks.len());
        for tr in tl.tracks {
            let mut clips = Vec::with_capacity(tr.clips.len());
            for c in tr.clips {
                if let Some(ref_id) = &c.ref_block {
                    let block_target = block_map.get(ref_id).ok_or_else(|| {
                        ShowError::Xml(format!(
                            "clip in track '{}' references unknown FxBlock '{}'",
                            tr.id, ref_id
                        ))
                    })?;
                    if tr.target_group.is_none() && block_target.is_none() {
                        return Err(ShowError::MissingTargetGroup(ref_id.clone()));
                    }
                }
                let mut inline_fx = Vec::new();
                let mut automation_curves = Vec::new();
                for el in c.elements {
                    match el {
                        FxElementXml::AutomationCurve { target, keyframes } => {
                            let parsed_target = match target.trim().to_ascii_lowercase().as_str() {
                                "dimmer" | "opacity" => AutomationTarget::Dimmer,
                                _ => AutomationTarget::Speed,
                            };
                            let mut parsed_kfs: Vec<AutomationKeyframeDef> = keyframes
                                .into_iter()
                                .map(|kf| {
                                    let interp = match kf
                                        .interpolation
                                        .as_deref()
                                        .map(str::trim)
                                        .map(|s| s.to_ascii_lowercase())
                                        .as_deref()
                                    {
                                        Some("ease_in") => KeyframeInterpolation::EaseIn,
                                        Some("ease_out") => KeyframeInterpolation::EaseOut,
                                        Some("ease_in_out") => KeyframeInterpolation::EaseInOut,
                                        Some("bezier") => KeyframeInterpolation::Bezier,
                                        _ => KeyframeInterpolation::Linear,
                                    };
                                    let out_handle = match (kf.out_x, kf.out_y) {
                                        (Some(x), Some(y)) => Some([x, y]),
                                        _ => None,
                                    };
                                    let in_handle = match (kf.in_x, kf.in_y) {
                                        (Some(x), Some(y)) => Some([x, y]),
                                        _ => None,
                                    };
                                    AutomationKeyframeDef {
                                        time_sec: kf.time_sec.max(0.0),
                                        value: kf.value,
                                        interpolation: interp,
                                        out_handle,
                                        in_handle,
                                    }
                                })
                                .collect();
                            parsed_kfs.sort_by(|a, b| a.time_sec.total_cmp(&b.time_sec));
                            if !parsed_kfs.is_empty() {
                                automation_curves.push(AutomationCurveDef {
                                    target: parsed_target,
                                    keyframes: parsed_kfs,
                                });
                            }
                        }
                        other => {
                            let conv = fx_from_xml(other)?;
                            validate_fx_palette_ref(&conv, &palette_ids)?;
                            inline_fx.push(conv);
                        }
                    }
                }
                if c.ref_scene.is_none()
                    && c.ref_block.is_none()
                    && tr.target_group.is_none()
                    && !inline_fx.is_empty()
                {
                    return Err(ShowError::MissingTargetGroup(tr.id.clone()));
                }
                clips.push(ClipDef {
                    ref_scene: c.ref_scene,
                    ref_block: c.ref_block,
                    palette_override: c.palette_override,
                    start_sec: c.start_sec,
                    duration_sec: c.duration_sec,
                    fade_in_sec: c.fade_in_sec,
                    fade_out_sec: c.fade_out_sec,
                    transition_in_sec: c.transition_in_sec.max(0.0),
                    inline_fx,
                    audio_file: c.audio_file,
                    time_stretch: c.time_stretch,
                    source_duration_sec: c.source_duration_sec,
                    automation_curves,
                });
            }
            let inferred_type = match tr.track_type.as_deref() {
                Some("music") => TrackType::Music,
                Some("effect") => TrackType::Effect,
                Some("color") => TrackType::Color,
                Some("untyped") => TrackType::Untyped,
                _ => {
                    if clips.iter().any(|c| c.audio_file.is_some()) {
                        TrackType::Music
                    } else if !clips.is_empty() {
                        TrackType::Effect
                    } else {
                        TrackType::Untyped
                    }
                }
            };
            tracks.push(TrackDef {
                id: tr.id,
                name: tr.name,
                track_type: inferred_type,
                target_group: tr.target_group,
                height_px: tr.height_px.map(|h| h.clamp(56, 196)),
                clips,
            });
        }

        timelines.push(TimelineDef {
            id: tl.id,
            name: tl.name,
            duration_sec: tl.duration_sec,
            grid_offset_sec: tl.grid_offset_sec,
            tempo_map: tl
                .tempo_map
                .tempos
                .into_iter()
                .map(|t| TempoPointDef {
                    at_sec: t.at_sec,
                    bpm: t.bpm,
                })
                .collect(),
            audio_track: tl.audio_track.map(|a| AudioTrackDef {
                file: a.file,
                abs_fallback: a.abs_fallback,
                sha256: a.sha256,
                offset_sec: a.offset_sec,
                transient_sensitivity: a.transient_sensitivity,
            }),
            loop_timeline: tl.loop_timeline,
            loop_region_enabled: tl.loop_region_enabled,
            loop_in_sec: tl.loop_in_sec,
            loop_out_sec: tl.loop_out_sec,
            markers: {
                let mut ms: Vec<TimelineMarkerDef> = tl
                    .markers
                    .markers
                    .into_iter()
                    .map(|m| TimelineMarkerDef {
                        id: m.id,
                        time_sec: m.time_sec.max(0.0),
                        label: m.label,
                        color: m.color,
                    })
                    .collect();
                ms.sort_by(|a, b| a.time_sec.total_cmp(&b.time_sec));
                ms
            },
            auto_zones: tl
                .auto_timeline
                .as_ref()
                .map(|at| {
                    at.zones
                        .iter()
                        .map(|z| AutoZoneDef {
                            id: z.id.clone(),
                            start_sec: z.start_sec.max(0.0),
                            end_sec: z.end_sec.max(z.start_sec.max(0.0)),
                            section: SectionKind::parse_lossy(&z.section),
                            detected_tier: EnergyTier::parse_lossy(&z.detected_tier),
                            tier_override: z
                                .tier_override
                                .as_deref()
                                .map(str::trim)
                                .filter(|s| !s.is_empty())
                                .map(EnergyTier::parse_lossy),
                            user_edited: z.user_edited,
                        })
                        .collect()
                })
                .unwrap_or_default(),
            auto_settings: tl.auto_timeline.map(|at| {
                let defaults = AutoTimelineSettingsDef::default();
                let excluded_tiers: Vec<EnergyTier> = at
                    .excluded_tiers
                    .as_deref()
                    .map(|raw| {
                        raw.split(',')
                            .map(str::trim)
                            .filter(|s| !s.is_empty())
                            .map(EnergyTier::parse_lossy)
                            .collect()
                    })
                    .unwrap_or_default();
                AutoTimelineSettingsDef {
                    profile_id: at.profile_id,
                    seed: at.seed.unwrap_or(defaults.seed),
                    excluded_tiers,
                    scope: at
                        .scope
                        .as_deref()
                        .map(AutoScope::parse_lossy)
                        .unwrap_or(defaults.scope),
                    track_mode: at
                        .track_mode
                        .as_deref()
                        .map(AutoTrackMode::parse_lossy)
                        .unwrap_or(defaults.track_mode),
                    beats_per_bar: at.beats_per_bar.unwrap_or(defaults.beats_per_bar),
                    phrase_bars: at.phrase_bars.unwrap_or(defaults.phrase_bars),
                    color_underlay: at.color_underlay.unwrap_or(defaults.color_underlay),
                    role_split: at.role_split.unwrap_or(defaults.role_split),
                    generate_markers: at.markers.unwrap_or(defaults.generate_markers),
                    automation_curves: at.curves.unwrap_or(defaults.automation_curves),
                    accents_enabled: at.accents.unwrap_or(defaults.accents_enabled),
                    accent_density: at.accent_density.unwrap_or(defaults.accent_density),
                    snare_accents: at.snare_accents.unwrap_or(defaults.snare_accents),
                    drop_hits: at.drop_hits.unwrap_or(defaults.drop_hits),
                    vocabulary: at
                        .vocabulary
                        .as_deref()
                        .map(SectionVocabulary::parse_lossy)
                        .unwrap_or(defaults.vocabulary),
                }
                .sanitized()
            }),
            tracks,
        });
    }

    let mut bank_colors = BTreeMap::new();
    for entry in parsed.bank_colors.entries {
        let bank = entry.bank.trim();
        let color = entry.color.trim();
        if !bank.is_empty() && !color.is_empty() {
            bank_colors.insert(bank.to_string(), color.to_string());
        }
    }

    let mut bank_energy_tiers = BTreeMap::new();
    for entry in parsed.bank_energy_tiers.entries {
        let bank = entry.bank.trim();
        let tier_raw = entry.tier.trim();
        if !bank.is_empty() && !tier_raw.is_empty() {
            bank_energy_tiers.insert(bank.to_string(), EnergyTier::parse_lossy(tier_raw));
        }
    }

    let mut autopilot_color_banks = Vec::new();
    for entry in parsed.autopilot_color_banks.entries {
        let name = entry.name.trim();
        if !name.is_empty() && !autopilot_color_banks.iter().any(|b| b == name) {
            autopilot_color_banks.push(name.to_string());
        }
    }

    let mut key_bindings = BTreeMap::new();
    for entry in parsed.key_bindings.entries {
        let target = entry.target.trim();
        let key = entry.key.trim();
        if !target.is_empty() && !key.is_empty() {
            key_bindings.insert(target.to_string(), key.to_string());
        }
    }

    let mut group_mixer_strips = BTreeMap::new();
    for entry in parsed.group_mixer_strips.entries {
        let group = entry.group.trim();
        if !group.is_empty() {
            group_mixer_strips.insert(
                group.to_string(),
                GroupMixerStripDef {
                    dimmer: entry.dimmer.clamp(0.0, 1.0),
                    hue_shift_deg: entry.hue_shift_deg,
                    saturation: entry.saturation.clamp(0.0, 2.0),
                    strobe_enabled: entry.strobe_enabled,
                    strobe_hz: entry.strobe_hz.clamp(0.5, 25.0),
                    mode: entry.mode,
                },
            );
        }
    }

    let mut embedded_fixtures = BTreeMap::new();
    for entry in parsed.embedded_fixtures.entries {
        let id = entry.id.trim();
        let raw_json = entry.raw_json.trim();
        if !id.is_empty() && !raw_json.is_empty() {
            embedded_fixtures.insert(id.to_string(), raw_json.to_string());
        }
    }

    let mut midi_mappings = Vec::new();
    for entry in parsed.midi_mappings.entries {
        let kind = match entry.kind.trim().to_ascii_lowercase().as_str() {
            "control_change" | "cc" => MidiMessageKind::ControlChange,
            _ => MidiMessageKind::Note,
        };
        let target = match entry.target_type.trim().to_ascii_lowercase().as_str() {
            "grand_master" => Some(MidiTarget::GrandMaster),
            "blackout" => Some(MidiTarget::Blackout),
            "tap_tempo" => Some(MidiTarget::TapTempo),
            "flash_strobe" => Some(MidiTarget::FlashStrobe),
            "speed_multiplier" => Some(MidiTarget::SpeedMultiplier {
                multiplier: entry.multiplier.unwrap_or(1.0).clamp(0.0, 8.0),
            }),
            "speed_freeze" => Some(MidiTarget::SpeedFreeze),
            "group_dimmer" => entry
                .target_ref
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .map(|group_id| MidiTarget::GroupDimmer { group_id }),
            "scene_trigger" => entry
                .target_ref
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .map(|scene_id| MidiTarget::SceneTrigger { scene_id }),
            "autopilot_toggle" => Some(MidiTarget::AutoPilotToggle),
            "autopilot_lock_tier" => Some(MidiTarget::AutoPilotLockTier),
            "autopilot_next_scene" => Some(MidiTarget::AutoPilotNextScene),
            "autopilot_next_color" => Some(MidiTarget::AutoPilotNextColor),
            "midi_bank_prev" => Some(MidiTarget::MidiBankPrev),
            "midi_bank_next" => Some(MidiTarget::MidiBankNext),
            "midi_bank_select" => entry
                .target_ref
                .as_deref()
                .and_then(|s| s.trim().parse::<u8>().ok())
                .map(|bank| MidiTarget::MidiBankSelect {
                    bank: bank.min(MAX_MIDI_BANKS - 1),
                }),
            "hazer_arm" => entry
                .target_ref
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .map(|lane_id| MidiTarget::HazerArm { lane_id }),
            "hazer_burst" => entry
                .target_ref
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .map(|lane_id| MidiTarget::HazerBurst { lane_id }),
            "hazer_level" => entry
                .target_ref
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .map(|lane_id| MidiTarget::HazerLevel { lane_id }),
            _ => None,
        };
        if let Some(target) = target {
            midi_mappings.push(MidiBindingDef {
                id: if entry.id.trim().is_empty() {
                    format!("midi_{}", midi_mappings.len() + 1)
                } else {
                    entry.id.trim().to_string()
                },
                channel: entry.channel,
                kind,
                number: entry.number & 0x7F,
                target,
                bank: entry.bank.map(|bk| bk.min(MAX_MIDI_BANKS - 1)),
                feedback_enabled: entry.feedback_enabled,
                feedback_on_value: entry.feedback_on_value & 0x7F,
                feedback_off_value: entry.feedback_off_value & 0x7F,
                feedback_idle_value: entry.feedback_idle_value.map(|v| v & 0x7F),
                feedback_channel: entry.feedback_channel.map(|ch| ch & 0x0F),
            });
        }
    }

    let split_csv = |opt: Option<String>| -> Vec<String> {
        opt.unwrap_or_default()
            .split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .collect()
    };
    let mut energy_profiles = Vec::new();
    for entry in parsed.energy_profiles.entries {
        let id = if entry.id.trim().is_empty() {
            format!("ep_{}", energy_profiles.len() + 1)
        } else {
            entry.id.trim().to_string()
        };
        let name = if entry.name.trim().is_empty() {
            format!("Profile {}", energy_profiles.len() + 1)
        } else {
            entry.name.trim().to_string()
        };
        let mut prof = EnergyProfileDef::new_default(id, name);
        if let Some(tb) = entry.target_bank.filter(|s| !s.trim().is_empty()) {
            prof.target_bank = tb;
        }
        if let Some(v) = entry.silence_threshold {
            prof.silence_threshold = v;
        }
        if let Some(v) = entry.low_to_med_threshold {
            prof.low_to_med_threshold = v;
        }
        if let Some(v) = entry.med_to_high_threshold {
            prof.med_to_high_threshold = v;
        }
        if let Some(v) = entry.hysteresis {
            prof.hysteresis = v;
        }
        if let Some(v) = entry.attack_sec {
            prof.attack_sec = v;
        }
        if let Some(v) = entry.release_sec {
            prof.release_sec = v;
        }
        if let Some(v) = entry.agc_window_sec {
            prof.agc_window_sec = v;
        }
        if let Some(v) = entry.palette_fade_sec {
            prof.palette_fade_sec = v;
        }
        if let Some(v) = entry.fallback_bpm {
            prof.fallback_bpm = v;
        }
        if let Some(v) = entry.style_adaptation {
            prof.style_adaptation = v.clamp(0.0, 1.0);
        }
        prof.preserve_color_scene_ids = split_csv(entry.preserve_color_scene_ids);
        for t in entry.tiers {
            let tier = EnergyTier::parse_lossy(&t.name);
            let rule = EnergyTierRuleDef {
                scene_ids: split_csv(t.scene_ids),
                palette_ids: split_csv(t.palette_ids),
                keep_baked_scene_colors: t.keep_baked_scene_colors,
                effect_rotate_beats: t.effect_rotate_beats.max(0.0),
                color_rotate_beats: t.color_rotate_beats.max(0.0),
                effect_rotate_auto: t.effect_rotate_auto,
                color_rotate_auto: t.color_rotate_auto,
                speed_multiplier: t.speed_multiplier,
                transition_fade_sec: t.transition_fade_sec,
                kick_flash_enabled: t.kick_flash_enabled,
                kick_flash_divider: t.kick_flash_divider.unwrap_or(4).clamp(1, 32),
                dimmer_ceiling: t.dimmer_ceiling,
            };
            match tier {
                EnergyTier::Silence => prof.silence = rule,
                EnergyTier::Low => prof.low = rule,
                EnergyTier::Medium => prof.medium = rule,
                EnergyTier::High => prof.high = rule,
            }
        }
        energy_profiles.push(prof);
    }

    Ok(ShowState {
        version: if read_only_newer {
            raw_version
        } else {
            CURRENT_SHOW_SCHEMA_VERSION.to_string()
        },
        name: parsed.name,
        bpm: parsed.bpm,
        read_only_newer_version: read_only_newer,
        network_outputs: NetworkOutputsConfig {
            frame_rate_hz: parsed.network_outputs.frame_rate_hz,
            adapter: parsed.network_outputs.adapter,
            subnet: parsed.network_outputs.subnet,
            offline_fallback: parsed.network_outputs.offline_fallback,
            artsync: parsed.network_outputs.artsync,
            universes,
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
        embedded_fixtures,
        midi_mappings,
        energy_profiles,
        hazer_lanes: parsed
            .hazer_lanes
            .entries
            .into_iter()
            .filter(|h| h.universe >= 1 && (1..=512).contains(&h.output_channel))
            .map(|h| HazerLaneDef {
                id: h.id.trim().to_string(),
                name: h.name.trim().to_string(),
                universe: h.universe,
                output_channel: h.output_channel,
                fan_channel: h.fan_channel.filter(|c| (1..=512).contains(c)),
                max_output_dmx: h.max_output_dmx,
                max_burst_sec: h.max_burst_sec.clamp(1.0, 60.0),
                cooldown_sec: h.cooldown_sec.clamp(0.0, 120.0),
                fixture_id: h.fixture_id.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
            })
            .collect(),
    })
}

fn validate_fx_palette_ref(el: &FxElementDef, palette_ids: &HashSet<String>) -> Result<(), ShowError> {
    let pref = match el {
        FxElementDef::StaticTrait { palette_ref, .. }
        | FxElementDef::Curve1D { palette_ref, .. }
        | FxElementDef::StepChase { palette_ref, .. }
        | FxElementDef::SpatialShader2D { palette_ref, .. }
        | FxElementDef::Motion2D { palette_ref, .. }
        | FxElementDef::AudioMeter { palette_ref, .. } => palette_ref.as_deref(),
        FxElementDef::SceneSequence { .. }
        | FxElementDef::Strobe { .. }
        | FxElementDef::StepPhaser { .. } => None,
        FxElementDef::SceneStack {
            inline_overrides, ..
        } => {
            for sub in inline_overrides {
                validate_fx_palette_ref(sub, palette_ids)?;
            }
            None
        }
    };
    if let Some(id) = pref {
        if !palette_ids.contains(id) {
            return Err(ShowError::Xml(format!(
                "FX element references unknown palette '{id}'"
            )));
        }
    }
    Ok(())
}

// =========================================================================
// Audio Relinking & SHA-256 Verification
// =========================================================================

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AudioRelinkStatus {
    Matched(PathBuf),
    HashMismatch {
        path: PathBuf,
        expected: String,
        actual: String,
    },
    Missing,
}

pub fn compute_file_sha256_hex(path: &Path) -> Result<String, ShowError> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 8192];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    let digest = hasher.finalize();
    Ok(digest.iter().map(|b| format!("{b:02x}")).collect())
}

pub fn resolve_audio_track_path(show_dir: &Path, track: &AudioTrackDef) -> AudioRelinkStatus {
    let rel = show_dir.join(&track.file);
    let candidate = if rel.exists() {
        Some(rel)
    } else if let Some(abs) = &track.abs_fallback {
        let abs_path = PathBuf::from(abs);
        if abs_path.exists() {
            Some(abs_path)
        } else {
            None
        }
    } else {
        None
    };

    let Some(path) = candidate else {
        return AudioRelinkStatus::Missing;
    };

    if let Some(expected) = &track.sha256 {
        if let Ok(actual) = compute_file_sha256_hex(&path) {
            if &actual != expected {
                return AudioRelinkStatus::HashMismatch {
                    path,
                    expected: expected.clone(),
                    actual,
                };
            }
        }
    }

    AudioRelinkStatus::Matched(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    const ARCHITECTURE_REFERENCE_XML: &str = r##"<?xml version="1.0" encoding="UTF-8"?>
<TaktLightShow version="1.0" name="Studio Lightshow" bpm="128.0">
  <NetworkOutputs frame_rate_hz="44" adapter="auto" offline_fallback="true" artsync="true">
    <Universe id="1" protocol="artnet" mode="unicast" target_ip="192.168.1.50" net="0" subnet="0" uni="0" />
    <Universe id="2" protocol="sacn" mode="multicast" sacn_universe="2" priority="100" />
    <Universe id="3" protocol="sacn" mode="unicast" target_ip="192.168.1.60" sacn_universe="3" priority="100" />
  </NetworkOutputs>

  <Palettes>
    <ColorPalette id="pal_cyber" name="Cyberpunk Dual" hex_start="#FF5500" hex_end="#2255AA" />
    <ColorPalette id="pal_warm" name="Warm Tungsten" hex_start="#FFAA44" hex_end="#FF8822" />
    <DimmerPalette id="dim_half" name="Studio 60%" value_start="0.60" value_end="0.60" />
  </Palettes>

  <Patch>
    <FixtureInstance id="fx_201" profile="age/rlcv3_8_segment_tube.json" mode="34ch Pixel Mode" name="Tube Left" universe="1" address="1">
      <GridPos x="0.25" y="0.20" rotation="90.0" scale_x="0.30" scale_y="0.04" />
      <Calibration gamma="2.2" min_dimmer_dmx="4" max_dimmer_dmx="255" white_mode="replace" white_gain="0.85" />
    </FixtureInstance>
  </Patch>

  <Groups>
    <Group id="grp_tubes_cells" name="All Tube Pixels" order="center_out">
      <Target ref="fx_201:0..7" />
    </Group>
  </Groups>

  <FxLibrary>
    <FxBlock id="blk_cyber_wave" name="Cyberpunk Sine Wave" target_group="grp_tubes_cells" duration_beats="4.0" loop="true">
      <StaticTrait trait="dimmer" op="htp" palette_ref="dim_half" />
      <StaticTrait trait="color" op="ltp" palette_ref="pal_cyber" order="mirror" />
      <Curve1D trait="dimmer" op="add" waveform="sine" amplitude="0.40" offset="0.0" rate_beats="2.0" phase_spread_deg="360.0" duty="0.50" />
      <StepChase trait="dimmer" op="htp" step_beats="0.5" active_ratio="0.25" fade="0.20" amplitude="1.0" />
    </FxBlock>
  </FxLibrary>

  <Scenes>
    <Scene id="sc_cyber_wave" name="Cyberpunk Sine Wave" bank="main" priority="10" fade_in_sec="0.5" fade_out_sec="1.0">
      <BlockRef ref="blk_cyber_wave" />
    </Scene>
  </Scenes>

  <Timelines>
    <Timeline id="tl_intro" name="Intro Timecode Track" duration_sec="95.4" grid_offset_sec="0.120">
      <TempoMap>
        <Tempo at_sec="0.0" bpm="128.0" />
      </TempoMap>
      <AudioTrack file="audio/intro_mix.wav" abs_fallback="C:/Audio/Studio/intro_mix.wav" sha256="9f2c" offset_sec="0.0" transient_sensitivity="0.65" />
      <Track id="trk_1" name="Tube Base &amp; Pulse" target_group="grp_tubes_cells">
        <Clip ref_block="blk_cyber_wave" start_sec="4.500" duration_sec="15.000" fade_in_sec="1.200" fade_out_sec="0.500" />
      </Track>
      <Track id="trk_2" name="Matrix Sweep" target_group="grp_tubes_cells">
        <Clip start_sec="12.000" duration_sec="8.000" fade_in_sec="0.0" fade_out_sec="1.0">
          <SpatialShader2D trait="color" op="ltp" shader="radial_wave" palette_ref="pal_cyber" rate_beats="2.0" spatial_freq="1.5" direction_deg="45.0" center_x="0.5" center_y="0.5" />
        </Clip>
      </Track>
    </Timeline>
  </Timelines>
</TaktLightShow>"##;

    #[test]
    fn round_trips_reference_takt_xml_show_file() {
        let show = deserialize_show_xml(ARCHITECTURE_REFERENCE_XML).expect("valid XML");
        assert_eq!(show.name, "Studio Lightshow");
        assert_eq!(show.bpm, 128.0);
        assert_eq!(show.network_outputs.universes.len(), 3);
        assert_eq!(show.color_palettes.len(), 2);
        assert_eq!(show.dimmer_palettes.len(), 1);
        assert_eq!(show.patch.len(), 1);
        assert_eq!(show.groups[0].order, OrderRule::CenterOut);
        assert_eq!(show.fx_library[0].elements.len(), 4);
        assert_eq!(show.scenes[0].block_refs, vec!["blk_cyber_wave"]);
        assert_eq!(show.timelines[0].tracks.len(), 2);

        let xml_out = serialize_show_xml(&show).expect("serialize");
        let show2 = deserialize_show_xml(&xml_out).expect("re-deserialize");
        assert_eq!(show2.name, show.name);
        assert_eq!(show2.patch, show.patch);
        assert_eq!(show2.fx_library, show.fx_library);
        assert_eq!(show2.timelines, show.timelines);
    }

    #[test]
    fn migrates_legacy_v0_9_and_opens_newer_v2_0_read_only() {
        let legacy = ARCHITECTURE_REFERENCE_XML
            .replace("version=\"1.0\"", "version=\"0.9\"")
            .replace("offline_fallback=\"true\" ", "");
        let migrated = deserialize_show_xml(&legacy).unwrap();
        assert_eq!(migrated.version, CURRENT_SHOW_SCHEMA_VERSION);
        assert!(!migrated.read_only_newer_version);
        assert!(migrated.network_outputs.offline_fallback);

        let newer = ARCHITECTURE_REFERENCE_XML.replace("version=\"1.0\"", "version=\"2.0\"");
        let ro = deserialize_show_xml(&newer).unwrap();
        assert!(ro.read_only_newer_version);
        assert!(matches!(
            serialize_show_xml(&ro),
            Err(ShowError::ReadOnlyNewerSchema(_))
        ));
    }

    #[test]
    fn rejects_missing_target_group_and_bad_palette_refs() {
        let missing_target = ARCHITECTURE_REFERENCE_XML
            .replace("target_group=\"grp_tubes_cells\" duration_beats", "duration_beats")
            .replace("<Track id=\"trk_1\" name=\"Tube Base &amp; Pulse\" target_group=\"grp_tubes_cells\">", "<Track id=\"trk_1\" name=\"Tube Base &amp; Pulse\">");
        assert!(matches!(
            deserialize_show_xml(&missing_target),
            Err(ShowError::MissingTargetGroup(_))
        ));

        let bad_palette = ARCHITECTURE_REFERENCE_XML.replace("palette_ref=\"pal_cyber\"", "palette_ref=\"pal_missing\"");
        assert!(deserialize_show_xml(&bad_palette).is_err());
    }

    #[test]
    fn relinks_audio_by_relative_fallback_and_sha256_check() {
        let dir = std::env::temp_dir().join(format!("taktlight_audio_relink_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let audio_dir = dir.join("audio");
        fs::create_dir_all(&audio_dir).unwrap();

        let rel_file = audio_dir.join("mix.wav");
        fs::write(&rel_file, b"RIFF_MOCK_AUDIO_BYTES").unwrap();
        let valid_hash = compute_file_sha256_hex(&rel_file).unwrap();

        let track = AudioTrackDef {
            file: "audio/mix.wav".to_string(),
            abs_fallback: None,
            sha256: Some(valid_hash.clone()),
            offset_sec: 0.0,
            transient_sensitivity: 0.65,
        };
        assert_eq!(
            resolve_audio_track_path(&dir, &track),
            AudioRelinkStatus::Matched(rel_file.clone())
        );

        let wrong_hash = AudioTrackDef {
            sha256: Some("deadbeef".to_string()),
            ..track.clone()
        };
        assert!(matches!(
            resolve_audio_track_path(&dir, &wrong_hash),
            AudioRelinkStatus::HashMismatch { .. }
        ));

        fs::remove_file(&rel_file).unwrap();
        assert_eq!(resolve_audio_track_path(&dir, &track), AudioRelinkStatus::Missing);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn round_trips_multistop_palettes_duration_units_and_daslight_fx_attrs() {
        let mut show = ShowState::default();
        show.color_palettes.push(ColorPaletteDef {
            id: "pal_rainbow".into(),
            name: "Rainbow".into(),
            hex_start: "#FF0000".into(),
            hex_end: "#AA00FF".into(),
            colors: vec![
                "#FF0000".into(),
                "#00FF00".into(),
                "#0044FF".into(),
                "#AA00FF".into(),
            ],
        });
        show.fx_library.push(FxBlockDef {
            id: "blk_fx".into(),
            name: "Daslight FX".into(),
            target_group: Some("all".into()),
            duration_beats: 4.0,
            duration_sec: Some(2.5),
            loop_block: true,
            elements: vec![
                FxElementDef::Curve1D {
                    trait_name: "color".into(),
                    op: "ltp".into(),
                    waveform: "saw".into(),
                    amplitude: 1.0,
                    offset: 0.0,
                    rate_beats: None,
                    speed_hz: None,
                    rate_cycles: Some(2.0),
                    phase_deg: 45.0,
                    phase_spread_deg: 360.0,
                    duty: None,
                    grayscale: true,
                    color_width: 0.75,
                    gradient: 0.5,
                    angle_deg: 180.0,
                    fx_kind_tag: Some("color_fx".into()),
                    inline_colors: vec!["#FF0000".into(), "#00FF00".into(), "#0000FF".into()],
                    value_stops: Vec::new(),
                    palette_ref: Some("pal_rainbow".into()),
                    order: Some(OrderRule::Linear),
                },
                FxElementDef::StepChase {
                    trait_name: "dimmer".into(),
                    op: "ltp".into(),
                    step_beats: None,
                    speed_hz: None,
                    rate_cycles: Some(1.5),
                    one_way: false,
                    pixels_on: Some(2),
                    active_ratio: None,
                    fade: 0.0,
                    amplitude: 1.0,
                    palette_ref: None,
                    chase_color_hex: None,
                    bg_color_hex: None,
                    chase_colors: Vec::new(),
                    color_mode: None,
                    lead_fade: None,
                    tail_fade: None,
                    order: None,
                },
                FxElementDef::SpatialShader2D {
                    trait_name: "dimmer".into(),
                    op: "ltp".into(),
                    shader: "radial_wave".into(),
                    palette_ref: None,
                    rate_beats: None,
                    speed_hz: None,
                    rate_cycles: Some(1.0),
                    phase_offset: None,
                    spatial_freq: 1.0,
                    color_width: 1.25,
                    gradient: 0.25,
                    grayscale: false,
                    transform: Some("mirror_x".into()),
                    inline_colors: Vec::new(),
                    value_stops: vec![0.0, 1.0, 0.25],
                    direction_deg: 90.0,
                    center_x: 0.5,
                    center_y: 0.5,
                    box_half_x: None,
                    box_half_y: None,
                },
            ],
        });
        show.scenes.push(SceneDef {
            id: "sc_dur".into(),
            name: "Timed Scene".into(),
            bank: Some("Bank 1".into()),
            target_group: None,
            priority: 10,
            fade_in_sec: 0.0,
            fade_out_sec: 0.0,
            duration_value: 2.5,
            duration_unit: DurationUnit::Seconds,
            block_refs: vec!["blk_fx".into()],
            timeline_ref: None,
            flash_mode: true,
        });

        let xml_out = serialize_show_xml(&show).expect("serialize");
        let parsed = deserialize_show_xml(&xml_out).expect("deserialize");
        assert_eq!(parsed.color_palettes[0].colors.len(), 4);
        assert_eq!(parsed.scenes[0].duration_value, 2.5);
        assert_eq!(parsed.scenes[0].duration_unit, DurationUnit::Seconds);
        assert!(parsed.scenes[0].flash_mode);
        assert_eq!(parsed.fx_library[0].duration_sec, Some(2.5));
        assert_eq!(parsed.fx_library[0].elements, show.fx_library[0].elements);
    }

    #[test]
    fn round_trips_scene_sequence_xml_steps_and_playback_mode() {
        let mut show = ShowState::default();
        show.fx_library.push(FxBlockDef {
            id: "blk_a".into(),
            name: "Look A".into(),
            target_group: Some("all".into()),
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![FxElementDef::StaticTrait {
                trait_name: "dimmer".into(),
                op: "ltp".into(),
                target_group: None,
                palette_ref: None,
                value_start: Some(1.0),
                value_end: Some(1.0),
                hex_start: None,
                hex_end: None,
                shutter_mode: None,
                order: None,
            }],
        });
        show.fx_library.push(FxBlockDef {
            id: "blk_seq".into(),
            name: "Main Sequence".into(),
            target_group: Some("all".into()),
            duration_beats: 8.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![FxElementDef::SceneSequence {
                playback_mode: SequencePlaybackMode::Bounce,
                random_next_scene: false,
                steps: vec![
                    SceneSequenceStepDef {
                        scene_id: "sc_a".into(),
                        duration_value: 2.0,
                        duration_unit: DurationUnit::Beats,
                        fade_sec: 0.25,
                    },
                    SceneSequenceStepDef {
                        scene_id: "sc_b".into(),
                        duration_value: 1.5,
                        duration_unit: DurationUnit::Seconds,
                        fade_sec: 0.5,
                    },
                ],
            }],
        });
        show.scenes.push(SceneDef {
            id: "sc_a".into(),
            name: "Scene A".into(),
            bank: Some("Bank 1".into()),
            target_group: Some("all".into()),
            priority: 10,
            fade_in_sec: 0.0,
            fade_out_sec: 0.0,
            duration_value: 4.0,
            duration_unit: DurationUnit::Beats,
            block_refs: vec!["blk_a".into()],
            timeline_ref: None,
            flash_mode: false,
        });
        show.scenes.push(SceneDef {
            id: "sc_seq".into(),
            name: "Sequence Scene".into(),
            bank: Some("Bank 1".into()),
            target_group: Some("all".into()),
            priority: 10,
            fade_in_sec: 0.0,
            fade_out_sec: 0.0,
            duration_value: 8.0,
            duration_unit: DurationUnit::Beats,
            block_refs: vec!["blk_seq".into()],
            timeline_ref: None,
            flash_mode: false,
        });

        let xml_out = serialize_show_xml(&show).expect("serialize");
        assert!(xml_out.contains("<SceneSequence"));
        assert!(xml_out.contains("playback_mode=\"bounce\""));
        assert!(xml_out.contains("<Step "));

        let parsed = deserialize_show_xml(&xml_out).expect("deserialize");
        let seq_blk = parsed
            .fx_library
            .iter()
            .find(|b| b.id == "blk_seq")
            .expect("blk_seq present");
        assert_eq!(seq_blk.elements, show.fx_library[1].elements);
    }

    #[test]
    fn round_trips_v1_1_clip_automation_loop_regions_and_markers() {
        let mut show = deserialize_show_xml(ARCHITECTURE_REFERENCE_XML).expect("parse v1.0");
        assert_eq!(show.version, CURRENT_SHOW_SCHEMA_VERSION);
        assert!(!show.read_only_newer_version);

        let tl = &mut show.timelines[0];
        tl.loop_region_enabled = true;
        tl.loop_in_sec = Some(8.0);
        tl.loop_out_sec = Some(16.0);
        tl.markers = vec![
            TimelineMarkerDef {
                id: "m_1".into(),
                time_sec: 0.0,
                label: "Intro".into(),
                color: "#38bdf8".into(),
            },
            TimelineMarkerDef {
                id: "m_2".into(),
                time_sec: 8.0,
                label: "Drop".into(),
                color: "#ef4444".into(),
            },
        ];
        tl.tracks[0].clips[0].automation_curves = vec![
            AutomationCurveDef {
                target: AutomationTarget::Speed,
                keyframes: vec![
                    AutomationKeyframeDef {
                        time_sec: 0.0,
                        value: 1.0,
                        interpolation: KeyframeInterpolation::Bezier,
                        out_handle: Some([0.4, 0.0]),
                        in_handle: None,
                    },
                    AutomationKeyframeDef {
                        time_sec: 4.0,
                        value: 3.5,
                        interpolation: KeyframeInterpolation::Linear,
                        out_handle: None,
                        in_handle: Some([0.6, 1.0]),
                    },
                ],
            },
            AutomationCurveDef {
                target: AutomationTarget::Dimmer,
                keyframes: vec![
                    AutomationKeyframeDef {
                        time_sec: 0.0,
                        value: 0.25,
                        interpolation: KeyframeInterpolation::EaseInOut,
                        out_handle: None,
                        in_handle: None,
                    },
                    AutomationKeyframeDef {
                        time_sec: 4.0,
                        value: 1.0,
                        interpolation: KeyframeInterpolation::Linear,
                        out_handle: None,
                        in_handle: None,
                    },
                ],
            },
        ];

        let xml_out = serialize_show_xml(&show).expect("serialize v1.2");
        assert!(xml_out.contains(&format!("version=\"{}\"", CURRENT_SHOW_SCHEMA_VERSION)));
        assert!(xml_out.contains("loop_region_enabled=\"true\""));
        assert!(xml_out.contains("<Markers>"));
        assert!(xml_out.contains("<AutomationCurve"));
        assert!(xml_out.contains("<Keyframe"));

        let parsed = deserialize_show_xml(&xml_out).expect("deserialize v1.1");
        assert_eq!(parsed.timelines[0].loop_region_enabled, true);
        assert_eq!(parsed.timelines[0].loop_in_sec, Some(8.0));
        assert_eq!(parsed.timelines[0].loop_out_sec, Some(16.0));
        assert_eq!(parsed.timelines[0].markers, show.timelines[0].markers);
        assert_eq!(
            parsed.timelines[0].tracks[0].clips[0].automation_curves,
            show.timelines[0].tracks[0].clips[0].automation_curves
        );
    }

    #[test]
    fn round_trips_v1_2_midi_mappings() {
        let mut show = deserialize_show_xml(ARCHITECTURE_REFERENCE_XML).expect("parse v1.0");
        show.midi_mappings = vec![
            MidiBindingDef {
                id: "m_gm".into(),
                channel: 0,
                kind: MidiMessageKind::ControlChange,
                number: 7,
                target: MidiTarget::GrandMaster,
                bank: None,
                feedback_enabled: true,
                feedback_on_value: 127,
                feedback_off_value: 0,
                feedback_idle_value: None,
                feedback_channel: None,
            },
            MidiBindingDef {
                id: "m_scene".into(),
                channel: MIDI_CHANNEL_OMNI,
                kind: MidiMessageKind::Note,
                number: 36,
                target: MidiTarget::SceneTrigger {
                    scene_id: "sc_intro".into(),
                },
                bank: Some(1),
                feedback_enabled: false,
                feedback_on_value: 64,
                feedback_off_value: 2,
                feedback_idle_value: Some(1),
                feedback_channel: Some(6),
            },
            MidiBindingDef {
                id: "m_spd".into(),
                channel: 1,
                kind: MidiMessageKind::Note,
                number: 42,
                target: MidiTarget::SpeedMultiplier { multiplier: 2.0 },
                bank: None,
                feedback_enabled: true,
                feedback_on_value: 127,
                feedback_off_value: 0,
                feedback_idle_value: None,
                feedback_channel: None,
            },
            MidiBindingDef {
                id: "m_bank_next".into(),
                channel: 0,
                kind: MidiMessageKind::Note,
                number: 101,
                target: MidiTarget::MidiBankNext,
                bank: None,
                feedback_enabled: true,
                feedback_on_value: 127,
                feedback_off_value: 0,
                feedback_idle_value: None,
                feedback_channel: None,
            },
            MidiBindingDef {
                id: "m_hz_burst".into(),
                channel: 0,
                kind: MidiMessageKind::Note,
                number: 119,
                target: MidiTarget::HazerBurst {
                    lane_id: "hz_main".into(),
                },
                bank: None,
                feedback_enabled: true,
                feedback_on_value: 127,
                feedback_off_value: 0,
                feedback_idle_value: None,
                feedback_channel: None,
            },
        ];
        show.hazer_lanes = vec![HazerLaneDef {
            id: "hz_main".into(),
            name: "Main Stage Hazer".into(),
            universe: 1,
            output_channel: 500,
            fan_channel: Some(501),
            max_output_dmx: 220,
            max_burst_sec: 12.0,
            cooldown_sec: 5.0,
            fixture_id: None,
        }];

        let xml_out = serialize_show_xml(&show).expect("serialize v1.2");
        assert!(xml_out.contains("<MidiMappings>"));
        assert!(xml_out.contains("<HazerLanes>"));
        let parsed = deserialize_show_xml(&xml_out).expect("deserialize v1.2");
        assert_eq!(parsed.midi_mappings, show.midi_mappings);
        assert_eq!(parsed.hazer_lanes, show.hazer_lanes);
    }

    #[test]
    fn round_trips_energy_profiles_in_show_xml() {
        let mut show = deserialize_show_xml(ARCHITECTURE_REFERENCE_XML).expect("parse v1.0");
        let mut profile = EnergyProfileDef::new_default("ep_club", "Club Set");
        profile.low.scene_ids = vec!["sc_cyber_wave".into()];
        profile.low.palette_ids = vec!["pal_warm".into()];
        profile.high.scene_ids = vec!["sc_cyber_wave".into()];
        profile.high.palette_ids = vec!["pal_cyber".into()];
        profile.high.speed_multiplier = Some(2.0);
        profile.high.kick_flash_enabled = Some(true);
        profile.high.dimmer_ceiling = Some(0.95);
        profile.preserve_color_scene_ids = vec!["sc_cyber_wave".into()];
        show.energy_profiles = vec![profile.clone()];

        let xml_out = serialize_show_xml(&show).expect("serialize energy profiles");
        assert!(xml_out.contains("<EnergyProfiles>"));
        let parsed = deserialize_show_xml(&xml_out).expect("deserialize energy profiles");
        assert_eq!(parsed.energy_profiles, vec![profile]);
    }

    #[test]
    fn round_trips_fixture_roles_and_defaults_legacy_xml_to_none() {
        let mut show = deserialize_show_xml(ARCHITECTURE_REFERENCE_XML).expect("parse legacy xml");
        assert!(
            show.patch.iter().all(|f| f.role.is_none()),
            "legacy fixtures without @role must default to None"
        );
        if let Some(first) = show.patch.first_mut() {
            first.role = Some(FixtureRole::PixelBar);
        }
        let xml_out = serialize_show_xml(&show).expect("serialize fixture role");
        assert!(xml_out.contains("role=\"pixel_bar\""));
        let parsed = deserialize_show_xml(&xml_out).expect("deserialize fixture role");
        assert_eq!(parsed.patch[0].role, Some(FixtureRole::PixelBar));
    }

    #[test]
    fn round_trips_v1_3_auto_zones_settings_color_tracks_and_scene_clips() {
        let mut show = deserialize_show_xml(ARCHITECTURE_REFERENCE_XML).expect("parse base");
        show.timelines[0].auto_settings = Some(AutoTimelineSettingsDef {
            profile_id: Some("ep_default".into()),
            seed: 42,
            excluded_tiers: vec![EnergyTier::Silence],
            scope: AutoScope::LoopRegion,
            track_mode: AutoTrackMode::NewTracks,
            beats_per_bar: 4,
            phrase_bars: 8,
            color_underlay: true,
            role_split: false,
            generate_markers: true,
            automation_curves: true,
            accents_enabled: true,
            accent_density: 0.75,
            snare_accents: true,
            drop_hits: false,
            vocabulary: SectionVocabulary::Electronic,
        });
        show.timelines[0].auto_zones = vec![
            AutoZoneDef {
                id: "z_1".into(),
                start_sec: 0.0,
                end_sec: 15.12,
                section: SectionKind::Intro,
                detected_tier: EnergyTier::Low,
                tier_override: None,
                user_edited: false,
            },
            AutoZoneDef {
                id: "z_2".into(),
                start_sec: 15.12,
                end_sec: 30.12,
                section: SectionKind::Build,
                detected_tier: EnergyTier::Medium,
                tier_override: Some(EnergyTier::High),
                user_edited: true,
            },
        ];
        show.timelines[0].tracks.push(TrackDef {
            id: "auto_color".into(),
            name: "Auto Color".into(),
            track_type: TrackType::Color,
            target_group: None,
            height_px: None,
            clips: vec![ClipDef {
                ref_scene: Some("sc_cyber_wave".into()),
                ref_block: None,
                palette_override: Some("pal_cyber".into()),
                start_sec: 0.0,
                duration_sec: 7.5,
                fade_in_sec: 0.2,
                fade_out_sec: 0.2,
                transition_in_sec: 0.0,
                inline_fx: Vec::new(),
                audio_file: None,
                time_stretch: false,
                source_duration_sec: None,
                automation_curves: Vec::new(),
            }],
        });

        let xml_out = serialize_show_xml(&show).expect("serialize v1.3+");
        assert!(xml_out.contains(&format!("version=\"{}\"", CURRENT_SHOW_SCHEMA_VERSION)));
        assert!(xml_out.contains("<AutoTimeline"));
        assert!(xml_out.contains("track_type=\"color\""));
        assert!(xml_out.contains("ref_scene=\"sc_cyber_wave\""));
        assert!(xml_out.contains("palette_override=\"pal_cyber\""));

        let parsed = deserialize_show_xml(&xml_out).expect("deserialize v1.3");
        assert_eq!(parsed.timelines[0].auto_settings, show.timelines[0].auto_settings);
        assert_eq!(parsed.timelines[0].auto_zones, show.timelines[0].auto_zones);
        let color_trk = parsed.timelines[0]
            .tracks
            .iter()
            .find(|t| t.id == "auto_color")
            .expect("color track");
        assert_eq!(color_trk.track_type, TrackType::Color);
        assert_eq!(
            color_trk.clips[0].source_kind(),
            ClipSourceKind::Scene("sc_cyber_wave")
        );
        assert_eq!(
            color_trk.clips[0].palette_override.as_deref(),
            Some("pal_cyber")
        );
    }

    #[test]
    fn loads_v1_2_show_without_auto_timeline_fields() {
        let v12_xml = ARCHITECTURE_REFERENCE_XML.replace("version=\"1.0\"", "version=\"1.2\"");
        let parsed = deserialize_show_xml(&v12_xml).expect("deserialize v1.2");
        assert!(!parsed.read_only_newer_version);
        assert!(parsed.timelines[0].auto_zones.is_empty());
        assert!(parsed.timelines[0].auto_settings.is_none());
        assert!(parsed.timelines[0].tracks[0].clips[0].ref_scene.is_none());
        assert!(parsed.timelines[0].tracks[0].clips[0]
            .palette_override
            .is_none());
    }

    #[test]
    fn round_trips_energy_profile_auto_rotate_flags_and_preserves_legacy_false_default() {
        let mut show = deserialize_show_xml(ARCHITECTURE_REFERENCE_XML).expect("parse reference");
        let mut prof = EnergyProfileDef::new_default("ep_auto_xml", "Auto XML");
        prof.low.effect_rotate_auto = true;
        prof.low.color_rotate_auto = false;
        prof.low.color_rotate_beats = 48.0;
        prof.high.effect_rotate_auto = true;
        prof.high.color_rotate_auto = true;
        show.energy_profiles = vec![prof];

        let xml_out = serialize_show_xml(&show).expect("serialize auto rotate");
        assert!(xml_out.contains("effect_rotate_auto=\"true\""));
        assert!(xml_out.contains("color_rotate_auto=\"true\""));

        let parsed = deserialize_show_xml(&xml_out).expect("deserialize auto rotate");
        let rp = &parsed.energy_profiles[0];
        assert!(rp.low.effect_rotate_auto);
        assert!(!rp.low.color_rotate_auto);
        assert!((rp.low.color_rotate_beats - 48.0).abs() < 1e-4);
        assert!(rp.high.effect_rotate_auto);
        assert!(rp.high.color_rotate_auto);
        assert!(!rp.silence.effect_rotate_auto);
        assert!(!rp.silence.color_rotate_auto);

        // Legacy XML without *_rotate_auto attributes must deserialize them as false
        let legacy_xml = xml_out
            .replace(" effect_rotate_auto=\"true\"", "")
            .replace(" color_rotate_auto=\"true\"", "");
        let parsed_legacy = deserialize_show_xml(&legacy_xml).expect("deserialize legacy");
        let lp = &parsed_legacy.energy_profiles[0];
        assert!(!lp.low.effect_rotate_auto);
        assert!(!lp.high.effect_rotate_auto);
        assert!(!lp.high.color_rotate_auto);
    }

    #[test]
    fn round_trips_all_11_section_kinds_vocabulary_and_track_height_px() {
        let mut show = deserialize_show_xml(ARCHITECTURE_REFERENCE_XML).expect("parse base");
        show.timelines[0].auto_settings = Some(AutoTimelineSettingsDef {
            vocabulary: SectionVocabulary::Song,
            ..AutoTimelineSettingsDef::default()
        });
        show.timelines[0].auto_zones = SectionKind::ALL
            .iter()
            .enumerate()
            .map(|(idx, &section)| AutoZoneDef {
                id: format!("z_{}", idx + 1),
                start_sec: (idx * 2) as f64,
                end_sec: ((idx + 1) * 2) as f64,
                section,
                detected_tier: EnergyTier::Medium,
                tier_override: None,
                user_edited: true,
            })
            .collect();
        show.timelines[0].tracks[0].height_px = Some(120);

        let xml_out = serialize_show_xml(&show).expect("serialize");
        assert!(xml_out.contains("vocabulary=\"song\""));
        assert!(xml_out.contains("height_px=\"120\""));
        for &sec in &SectionKind::ALL {
            assert!(
                xml_out.contains(&format!("section=\"{}\"", sec.as_str())),
                "missing section {}",
                sec.as_str()
            );
        }

        let parsed = deserialize_show_xml(&xml_out).expect("deserialize");
        assert_eq!(
            parsed.timelines[0].auto_settings.as_ref().unwrap().vocabulary,
            SectionVocabulary::Song
        );
        let parsed_sections: Vec<SectionKind> = parsed.timelines[0]
            .auto_zones
            .iter()
            .map(|z| z.section)
            .collect();
        assert_eq!(parsed_sections, SectionKind::ALL.to_vec());
        assert_eq!(parsed.timelines[0].tracks[0].height_px, Some(120));

        // Electronic vocabulary omits @vocabulary attribute by default
        let mut show_elec = show.clone();
        show_elec.timelines[0].auto_settings.as_mut().unwrap().vocabulary =
            SectionVocabulary::Electronic;
        show_elec.timelines[0].tracks[0].height_px = Some(500); // clamped to 196
        let xml_elec = serialize_show_xml(&show_elec).expect("serialize elec");
        assert!(!xml_elec.contains("vocabulary="));
        assert!(xml_elec.contains("height_px=\"196\""));

        // Legacy XML without @height_px loads as None
        let legacy = xml_elec.replace(" height_px=\"196\"", "");
        let parsed_legacy = deserialize_show_xml(&legacy).expect("deserialize legacy");
        assert_eq!(parsed_legacy.timelines[0].tracks[0].height_px, None);
    }

    #[test]
    fn usb_dmx_v1_4_xml_roundtrip_and_v1_3_backward_compatibility() {
        let mut show = ShowState::default();
        show.network_outputs.universes = vec![
            UniverseConfig::new(
                1,
                ProtocolKind::UsbDmx {
                    profile: UsbDmxProfile::EnttecPro,
                    device_serial: Some("EN123456".to_string()),
                    port_name: Some("COM4".to_string()),
                    port_index: 1,
                },
            ),
            UniverseConfig::new(
                2,
                ProtocolKind::UsbDmx {
                    profile: UsbDmxProfile::EnttecPro,
                    device_serial: Some("EN123456".to_string()),
                    port_name: Some("COM4".to_string()),
                    port_index: 2,
                },
            ),
            UniverseConfig::new(
                3,
                ProtocolKind::UsbDmx {
                    profile: UsbDmxProfile::OpenDmx,
                    device_serial: None,
                    port_name: Some("/dev/ttyUSB0".to_string()),
                    port_index: 1,
                },
            ),
        ];

        let xml_out = serialize_show_xml(&show).expect("serialize usb_dmx");
        assert!(xml_out.contains(&format!("version=\"{CURRENT_SHOW_SCHEMA_VERSION}\"")));
        assert!(xml_out.contains("protocol=\"usb_dmx\""));
        assert!(xml_out.contains("mode=\"enttec_pro\""));
        assert!(xml_out.contains("mode=\"open_dmx\""));
        assert!(xml_out.contains("usb_serial=\"EN123456\""));
        assert!(xml_out.contains("usb_output=\"2\""));
        assert!(!xml_out.contains("usb_output=\"1\""));

        let parsed = deserialize_show_xml(&xml_out).expect("deserialize usb_dmx");
        assert_eq!(parsed.network_outputs.universes, show.network_outputs.universes);

        // Existing v1.3 XML without USB-DMX attributes loads cleanly
        let legacy_v13 = r#"<TaktLightShow version="1.3" name="Legacy Show" bpm="120">
  <NetworkOutputs artsync="true">
    <Universe id="1" protocol="artnet" mode="broadcast" net="0" subnet="0" uni="0"/>
  </NetworkOutputs>
  <Patch/>
  <Palettes/>
  <Groups/>
  <FxLibrary/>
  <Scenes/>
  <Timelines/>
</TaktLightShow>"#;
        let parsed_v13 = deserialize_show_xml(legacy_v13).expect("deserialize legacy v1.3");
        assert_eq!(parsed_v13.network_outputs.universes.len(), 1);
        assert!(matches!(
            parsed_v13.network_outputs.universes[0].protocol,
            ProtocolKind::ArtNet { .. }
        ));
    }

    #[test]
    fn moving_heads_v1_5_xml_roundtrip_and_v1_4_backward_compatibility() {
        let mut show = ShowState::default();
        show.position_palettes.push(PositionPaletteDef {
            id: "pos_dj".into(),
            name: "DJ Booth".into(),
            pan: 0.42,
            tilt: 0.68,
        });
        show.beam_palettes.push(BeamPaletteDef {
            id: "beam_narrow".into(),
            name: "Tight Star Prism".into(),
            zoom: Some(0.15),
            focus: Some(0.62),
            iris: Some(0.4),
            gobo_slot: Some(2),
            gobo_rotation: Some(0.35),
            prism: Some(1.0),
            prism_rotation: Some(-0.5),
            frost: Some(0.0),
        });
        show.patch.push(FixtureInstance {
            id: "mh_1".into(),
            profile: "user/pro_spot.json".into(),
            mode: "17ch Extended".into(),
            name: "Spot Left".into(),
            universe: 1,
            address: 1,
            channel_count: 17,
            grid_pos: GridPos::default(),
            calibration: FixtureCalibration::default(),
            role: None,
            stage_bounds: StageBounds {
                pan_invert: true,
                tilt_invert: false,
                pan_tilt_swap: true,
                pan_min: 0.15,
                pan_max: 0.85,
                tilt_min: 0.10,
                tilt_max: 0.70,
            },
        });
        show.fx_library.push(FxBlockDef {
            id: "fx_fig8".into(),
            name: "Crowd Figure-8".into(),
            target_group: Some("all".into()),
            duration_beats: 8.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![FxElementDef::Motion2D {
                op: "ltp".into(),
                shape: "figure8".into(),
                center_pan: 0.5,
                center_tilt: 0.45,
                pan_amplitude: 0.3,
                tilt_amplitude: 0.2,
                rate_beats: Some(8.0),
                speed_hz: None,
                rate_cycles: None,
                phase_deg: 0.0,
                phase_spread_deg: 90.0,
                lissajous_ratio_x: 1.0,
                lissajous_ratio_y: 2.0,
                lissajous_phase_deg: 90.0,
                palette_ref: Some("pos_dj".into()),
                order: Some(OrderRule::Linear),
            }],
        });

        let xml_out = serialize_show_xml(&show).expect("serialize v1.5 moving head show");
        assert!(xml_out.contains(&format!("version=\"{CURRENT_SHOW_SCHEMA_VERSION}\"")));
        assert!(xml_out.contains("<PositionPalette"));
        assert!(xml_out.contains("<BeamPalette"));
        assert!(xml_out.contains("<StageBounds"));
        assert!(xml_out.contains("<Motion2D"));

        let parsed = deserialize_show_xml(&xml_out).expect("deserialize v1.5 moving head show");
        assert_eq!(parsed.position_palettes, show.position_palettes);
        assert_eq!(parsed.beam_palettes, show.beam_palettes);
        assert_eq!(parsed.patch[0].stage_bounds, show.patch[0].stage_bounds);
        assert_eq!(parsed.fx_library, show.fx_library);

        // Existing v1.4 XML loads cleanly with empty palettes and default StageBounds
        let legacy_v14 = r#"<TaktLightShow version="1.4" name="V1.4 Rig" bpm="128">
  <NetworkOutputs artsync="true">
    <Universe id="1" protocol="artnet" mode="broadcast" net="0" subnet="0" uni="0"/>
  </NetworkOutputs>
  <Patch>
    <FixtureInstance id="fx_1" profile="standard/rlcv3.json" mode="6ch" name="Tube" universe="1" address="1" channel_count="6"/>
  </Patch>
  <Palettes/>
  <Groups/>
  <FxLibrary/>
  <Scenes/>
  <Timelines/>
</TaktLightShow>"#;
        let parsed_v14 = deserialize_show_xml(legacy_v14).expect("deserialize v1.4");
        assert!(parsed_v14.position_palettes.is_empty());
        assert!(parsed_v14.beam_palettes.is_empty());
        assert!(parsed_v14.patch[0].stage_bounds.is_default());
    }

    #[test]
    fn phase3_step_chase_colors_and_sequence_random_roundtrip_xml() {
        let mut show = ShowState::default();
        show.fx_library.push(FxBlockDef {
            id: "blk_p3".into(),
            name: "Phase 3 FX".into(),
            target_group: Some("all".into()),
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![
                FxElementDef::StepChase {
                    trait_name: "color".into(),
                    op: "replace".into(),
                    step_beats: Some(1.0),
                    speed_hz: None,
                    rate_cycles: Some(1.0),
                    one_way: true,
                    pixels_on: Some(2),
                    active_ratio: None,
                    fade: 0.2,
                    amplitude: 1.0,
                    palette_ref: None,
                    chase_color_hex: Some("#00FFAA".into()),
                    bg_color_hex: Some("#110033".into()),
                    chase_colors: Vec::new(),
                    color_mode: None,
                    lead_fade: None,
                    tail_fade: None,
                    order: Some(OrderRule::Linear),
                },
                FxElementDef::SceneSequence {
                    playback_mode: SequencePlaybackMode::Random,
                    random_next_scene: true,
                    steps: vec![SceneSequenceStepDef {
                        scene_id: "sc_a".into(),
                        duration_value: 2.0,
                        duration_unit: DurationUnit::Beats,
                        fade_sec: 0.5,
                    }],
                },
            ],
        });
        let xml = serialize_show_xml(&show).expect("serialize phase3");
        assert!(xml.contains("chase_color=\"#00FFAA\""));
        assert!(xml.contains("bg_color=\"#110033\""));
        assert!(xml.contains("playback_mode=\"random\""));
        assert!(xml.contains("random_next_scene=\"true\""));

        let parsed = deserialize_show_xml(&xml).expect("deserialize phase3");
        let blk = parsed
            .fx_library
            .iter()
            .find(|b| b.id == "blk_p3")
            .expect("blk_p3");
        assert_eq!(blk.elements.len(), 2);
        match &blk.elements[0] {
            FxElementDef::StepChase {
                chase_color_hex,
                bg_color_hex,
                ..
            } => {
                assert_eq!(chase_color_hex.as_deref(), Some("#00FFAA"));
                assert_eq!(bg_color_hex.as_deref(), Some("#110033"));
            }
            other => panic!("expected StepChase, got {other:?}"),
        }
        match &blk.elements[1] {
            FxElementDef::SceneSequence {
                playback_mode,
                random_next_scene,
                ..
            } => {
                assert_eq!(*playback_mode, SequencePlaybackMode::Random);
                assert!(*random_next_scene);
            }
            other => panic!("expected SceneSequence, got {other:?}"),
        }
    }

    #[test]
    fn drop11_5_phase1_xml_v1_6_roundtrip_and_v1_5_compat() {
        let mut show = ShowState::default();
        assert_eq!(show.version, "1.6");
        show.fx_library.push(FxBlockDef {
            id: "blk_d115_p1".into(),
            name: "Club FX".into(),
            target_group: Some("all".into()),
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![
                FxElementDef::StaticTrait {
                    trait_name: "shutter".into(),
                    op: "ltp".into(),
                    target_group: None,
                    palette_ref: None,
                    value_start: Some(10.0),
                    value_end: None,
                    hex_start: None,
                    hex_end: None,
                    shutter_mode: Some("strobe_hz".into()),
                    order: None,
                },
                FxElementDef::StepChase {
                    trait_name: "color".into(),
                    op: "ltp".into(),
                    step_beats: Some(1.0),
                    speed_hz: None,
                    rate_cycles: Some(1.0),
                    one_way: true,
                    pixels_on: Some(2),
                    active_ratio: None,
                    fade: 0.2,
                    amplitude: 1.0,
                    palette_ref: None,
                    chase_color_hex: None,
                    bg_color_hex: Some("#000022".into()),
                    chase_colors: vec!["#FF0000".into(), "#00FF00".into(), "#0088FF".into()],
                    color_mode: Some("random_fixture".into()),
                    lead_fade: Some(0.05),
                    tail_fade: Some(0.75),
                    order: Some(OrderRule::Random),
                },
                FxElementDef::Strobe {
                    op: "ltp".into(),
                    mode: "async_random".into(),
                    hardware_shutter: false,
                    rate_hz: Some(15.0),
                    rate_beats: None,
                    duty: 0.25,
                    amplitude: 0.9,
                    flash_color_hex: Some("#FFFFFF".into()),
                    order: Some(OrderRule::Linear),
                },
            ],
        });

        let xml = serialize_show_xml(&show).expect("serialize v1.6");
        assert!(xml.contains("version=\"1.6\""));
        assert!(xml.contains("shutter_mode=\"strobe_hz\""));
        assert!(xml.contains("chase_colors=\"#FF0000,#00FF00,#0088FF\""));
        assert!(xml.contains("color_mode=\"random_fixture\""));
        assert!(xml.contains("lead_fade=\"0.05\""));
        assert!(xml.contains("tail_fade=\"0.75\""));
        assert!(xml.contains("order=\"random\""));
        assert!(xml.contains("<Strobe "));

        let parsed = deserialize_show_xml(&xml).expect("deserialize v1.6");
        let blk = parsed
            .fx_library
            .iter()
            .find(|b| b.id == "blk_d115_p1")
            .expect("blk_d115_p1");
        assert_eq!(blk.elements.len(), 3);
        match &blk.elements[0] {
            FxElementDef::StaticTrait { shutter_mode, .. } => {
                assert_eq!(shutter_mode.as_deref(), Some("strobe_hz"));
            }
            other => panic!("expected StaticTrait, got {other:?}"),
        }
        match &blk.elements[1] {
            FxElementDef::StepChase {
                chase_colors,
                color_mode,
                lead_fade,
                tail_fade,
                order,
                ..
            } => {
                assert_eq!(chase_colors, &vec!["#FF0000", "#00FF00", "#0088FF"]);
                assert_eq!(color_mode.as_deref(), Some("random_fixture"));
                assert_eq!(*lead_fade, Some(0.05));
                assert_eq!(*tail_fade, Some(0.75));
                assert_eq!(*order, Some(OrderRule::Random));
            }
            other => panic!("expected StepChase, got {other:?}"),
        }
        match &blk.elements[2] {
            FxElementDef::Strobe {
                mode,
                hardware_shutter,
                rate_hz,
                flash_color_hex,
                ..
            } => {
                assert_eq!(mode, "async_random");
                assert!(!hardware_shutter);
                assert_eq!(*rate_hz, Some(15.0));
                assert_eq!(flash_color_hex.as_deref(), Some("#FFFFFF"));
            }
            other => panic!("expected Strobe, got {other:?}"),
        }
    }

    #[test]
    fn drop11_5_phase2_audio_meter_and_step_phaser_xml_roundtrip() {
        let mut show = ShowState::default();
        show.fx_library.push(FxBlockDef {
            id: "blk_d115_p2".into(),
            name: "Audio & Phaser".into(),
            target_group: Some("all".into()),
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![
                FxElementDef::AudioMeter {
                    op: "ltp".into(),
                    source: "spectrum".into(),
                    color_mode: "classic_vu".into(),
                    color_hex: None,
                    palette_ref: None,
                    sensitivity: 1.5,
                    peak_hold: true,
                    studio_preview: true,
                    order: Some(OrderRule::Mirror),
                },
                FxElementDef::StepPhaser {
                    op: "ltp".into(),
                    rate_beats: Some(4.0),
                    speed_hz: None,
                    rate_cycles: None,
                    phase_deg: 0.0,
                    phase_spread_deg: 180.0,
                    order: Some(OrderRule::CenterOut),
                    steps: vec![
                        StepPhaserStepDef {
                            width: 1.0,
                            hold: 0.25,
                            transition: "smooth".into(),
                            dimmer: Some(1.0),
                            color: Some("var:main".into()),
                            pan: Some(0.25),
                            tilt: Some(0.5),
                            position_palette_ref: None,
                            zoom: Some(0.2),
                            focus: None,
                            shutter_mode: None,
                            shutter_hz: None,
                        },
                        StepPhaserStepDef {
                            width: 2.0,
                            hold: 0.0,
                            transition: "snap".into(),
                            dimmer: Some(0.2),
                            color: Some("var:accent".into()),
                            pan: Some(0.75),
                            tilt: Some(0.5),
                            position_palette_ref: None,
                            zoom: Some(0.8),
                            focus: None,
                            shutter_mode: Some("strobe_hz".into()),
                            shutter_hz: Some(12.0),
                        },
                    ],
                },
            ],
        });

        let xml = serialize_show_xml(&show).expect("serialize p2");
        assert!(xml.contains("<AudioMeter "));
        assert!(xml.contains("source=\"spectrum\""));
        assert!(xml.contains("<StepPhaser "));
        assert!(xml.contains("color=\"var:main\""));
        assert!(xml.contains("color=\"var:accent\""));

        let parsed = deserialize_show_xml(&xml).expect("deserialize p2");
        let blk = parsed
            .fx_library
            .iter()
            .find(|b| b.id == "blk_d115_p2")
            .expect("blk_d115_p2");
        assert_eq!(blk.elements.len(), 2);
        match &blk.elements[0] {
            FxElementDef::AudioMeter {
                source,
                sensitivity,
                peak_hold,
                studio_preview,
                order,
                ..
            } => {
                assert_eq!(source, "spectrum");
                assert!((*sensitivity - 1.5).abs() < 1e-5);
                assert!(*peak_hold);
                assert!(*studio_preview);
                assert_eq!(*order, Some(OrderRule::Mirror));
            }
            other => panic!("expected AudioMeter, got {other:?}"),
        }
        match &blk.elements[1] {
            FxElementDef::StepPhaser {
                phase_spread_deg,
                steps,
                ..
            } => {
                assert!((*phase_spread_deg - 180.0).abs() < 1e-5);
                assert_eq!(steps.len(), 2);
                assert_eq!(steps[0].color.as_deref(), Some("var:main"));
                assert_eq!(steps[1].shutter_mode.as_deref(), Some("strobe_hz"));
            }
            other => panic!("expected StepPhaser, got {other:?}"),
        }
    }

    #[test]
    fn drop11_5_phase3_scene_stack_xml_roundtrip() {
        let mut show = ShowState::default();
        show.fx_library.push(FxBlockDef {
            id: "blk_stack".into(),
            name: "Chorus Stack".into(),
            target_group: None,
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![FxElementDef::SceneStack {
                entries: vec![
                    SceneStackEntryDef {
                        scene_id: "sc_wash".into(),
                        muted: false,
                        weight: 1.0,
                    },
                    SceneStackEntryDef {
                        scene_id: "sc_chase".into(),
                        muted: true,
                        weight: 0.6,
                    },
                ],
                inline_overrides: vec![
                    FxElementDef::StaticTrait {
                        trait_name: "color".into(),
                        op: "ltp".into(),
                        target_group: None,
                        palette_ref: None,
                        value_start: None,
                        value_end: None,
                        hex_start: Some("#00FFCC".into()),
                        hex_end: Some("#00FFCC".into()),
                        shutter_mode: None,
                        order: None,
                    },
                    FxElementDef::StaticTrait {
                        trait_name: "dimmer".into(),
                        op: "scale".into(),
                        target_group: Some("grp_wash".into()),
                        palette_ref: None,
                        value_start: Some(0.5),
                        value_end: Some(0.5),
                        hex_start: None,
                        hex_end: None,
                        shutter_mode: None,
                        order: None,
                    },
                ],
            }],
        });

        let xml = serialize_show_xml(&show).expect("serialize stack");
        assert!(xml.contains("<SceneStack>"));
        assert!(xml.contains("scene_id=\"sc_wash\""));
        assert!(xml.contains("muted=\"true\""));
        assert!(xml.contains("<InlineOverrides>"));
        assert!(xml.contains("target_group=\"grp_wash\""));

        let parsed = deserialize_show_xml(&xml).expect("deserialize stack");
        let blk = parsed
            .fx_library
            .iter()
            .find(|b| b.id == "blk_stack")
            .expect("blk_stack");
        match &blk.elements[0] {
            FxElementDef::SceneStack {
                entries,
                inline_overrides,
            } => {
                assert_eq!(entries.len(), 2);
                assert_eq!(entries[0].scene_id, "sc_wash");
                assert!(!entries[0].muted);
                assert!(entries[1].muted);
                assert!((entries[1].weight - 0.6).abs() < 1e-5);
                assert_eq!(inline_overrides.len(), 2);
                match &inline_overrides[1] {
                    FxElementDef::StaticTrait { target_group, .. } => {
                        assert_eq!(target_group.as_deref(), Some("grp_wash"));
                    }
                    other => panic!("expected StaticTrait, got {other:?}"),
                }
            }
            other => panic!("expected SceneStack, got {other:?}"),
        }
    }
}
