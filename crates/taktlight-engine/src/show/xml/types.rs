use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::audio::autopilot::EnergyProfileDef;
use crate::audio::energy::EnergyTier;
use crate::midi::MidiBindingDef;
use crate::state::plan::{ArtNetOutputMode, ProtocolKind, UniverseConfig};

use super::super::auto_timeline_def::{AutoTimelineSettingsDef, AutoZoneDef};
use super::super::patch::FixtureInstance;
use super::super::spatial::OrderRule;

pub const CURRENT_SHOW_SCHEMA_VERSION: &str = "1.7";

pub const MIN_PRIORITY: i32 = 0;
pub const MAX_PRIORITY: i32 = 10;
pub const DEFAULT_SCENE_PRIORITY: i32 = 5;
pub const OVERRIDE_PRIORITY_THRESHOLD: i32 = 8;

pub fn default_scene_priority() -> i32 {
    DEFAULT_SCENE_PRIORITY
}

pub fn clamp_priority(priority: i32) -> i32 {
    priority.clamp(MIN_PRIORITY, MAX_PRIORITY)
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ts_rs::TS)]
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

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default, ts_rs::TS)]
#[serde(rename_all = "snake_case")]
pub enum DurationUnit {
    #[default]
    Beats,
    Seconds,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default, ts_rs::TS)]
#[serde(rename_all = "snake_case")]
pub enum SequencePlaybackMode {
    #[default]
    Loop,
    OneShot,
    Bounce,
    Random,
    ManualGo,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ts_rs::TS)]
pub struct SceneSequenceStepDef {
    pub scene_id: String,
    #[serde(default = "default_beats")]
    pub duration_value: f32,
    #[serde(default)]
    pub duration_unit: DurationUnit,
    #[serde(default)]
    pub fade_sec: f32,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub note: String,
}

pub fn default_live_main_color() -> String {
    "#FF5500".to_string()
}

pub fn default_live_accent_color() -> String {
    "#00CCFF".to_string()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
pub struct LiveColorSwatchDef {
    pub name: String,
    pub hex: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
pub struct LiveColorListDef {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub swatches: Vec<LiveColorSwatchDef>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "snake_case")]
pub enum LiveTabTriggerMode {
    #[default]
    Inherit,
    Latch,
    Flash,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "snake_case")]
pub enum LiveTabItemKind {
    #[default]
    Scene,
    Label,
    Fader,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "snake_case")]
pub enum LiveLabelFontSize {
    Sm,
    #[default]
    Md,
    Lg,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "snake_case")]
pub enum LiveLabelAlign {
    #[default]
    Left,
    Center,
    Right,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
pub struct LiveTabSectionDef {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
pub struct LiveTabItemDef {
    pub id: String,
    #[serde(default)]
    pub kind: LiveTabItemKind,
    #[serde(default)]
    pub scene_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub fader_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub bg_color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub font_size: Option<LiveLabelFontSize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub align: Option<LiveLabelAlign>,
    #[serde(default)]
    pub trigger_mode: LiveTabTriggerMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hotkey: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub section_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub col: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub row: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub col_span: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub row_span: Option<u16>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
pub struct LiveTabDef {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub auto_append_scenes: bool,
    #[serde(default)]
    pub sections: Vec<LiveTabSectionDef>,
    #[serde(default)]
    pub items: Vec<LiveTabItemDef>,
}

pub fn default_club_color_list() -> LiveColorListDef {
    LiveColorListDef {
        id: "club_standard".to_string(),
        name: "Club Standard".to_string(),
        swatches: vec![
            LiveColorSwatchDef {
                name: "White".into(),
                hex: "#FFFFFF".into(),
            },
            LiveColorSwatchDef {
                name: "Warm White".into(),
                hex: "#FFE4B5".into(),
            },
            LiveColorSwatchDef {
                name: "Red".into(),
                hex: "#FF0000".into(),
            },
            LiveColorSwatchDef {
                name: "Orange".into(),
                hex: "#FF5500".into(),
            },
            LiveColorSwatchDef {
                name: "Amber".into(),
                hex: "#FFB000".into(),
            },
            LiveColorSwatchDef {
                name: "Yellow".into(),
                hex: "#FFD000".into(),
            },
            LiveColorSwatchDef {
                name: "Green".into(),
                hex: "#00FF00".into(),
            },
            LiveColorSwatchDef {
                name: "Cyan".into(),
                hex: "#00CCFF".into(),
            },
            LiveColorSwatchDef {
                name: "Blue".into(),
                hex: "#0044FF".into(),
            },
            LiveColorSwatchDef {
                name: "Magenta".into(),
                hex: "#FF00FF".into(),
            },
        ],
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ts_rs::TS)]
pub struct DimmerPaletteDef {
    pub id: String,
    pub name: String,
    pub value_start: f32,
    pub value_end: f32,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Default, ts_rs::TS)]
pub struct PositionFixtureOverride {
    pub pan: f32,
    pub tilt: f32,
}

fn is_zero_fan(v: &f32) -> bool {
    v.abs() <= 1e-6
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ts_rs::TS)]
pub struct PositionPaletteDef {
    pub id: String,
    pub name: String,
    #[serde(default = "default_half")]
    pub pan: f32,
    #[serde(default = "default_half")]
    pub tilt: f32,
    #[serde(default, skip_serializing_if = "is_zero_fan")]
    pub pan_fan: f32,
    #[serde(default, skip_serializing_if = "is_zero_fan")]
    pub tilt_fan: f32,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub fixture_overrides: BTreeMap<String, PositionFixtureOverride>,
}

impl Default for PositionPaletteDef {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            pan: 0.5,
            tilt: 0.5,
            pan_fan: 0.0,
            tilt_fan: 0.0,
            fixture_overrides: BTreeMap::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default, ts_rs::TS)]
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

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ts_rs::TS)]
pub struct SceneStackEntryDef {
    pub scene_id: String,
    #[serde(default, skip_serializing_if = "is_false")]
    pub muted: bool,
    #[serde(default = "default_one")]
    pub weight: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ts_rs::TS)]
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

pub(super) fn default_smooth() -> String {
    "smooth".to_string()
}

pub(super) fn default_audio_source() -> String {
    "bass".to_string()
}

pub(super) fn default_audio_color_mode() -> String {
    "classic_vu".to_string()
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ts_rs::TS)]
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
        #[serde(default)]
        clear_color_mix_on_go: bool,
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

pub(super) fn default_strobe_mode() -> String {
    "sync".to_string()
}

pub(super) fn default_strobe_duty() -> f32 {
    0.25
}

pub(super) fn default_ltp() -> String {
    "ltp".to_string()
}

pub(super) fn default_circle() -> String {
    "circle".to_string()
}

pub(super) fn default_motion_amp() -> f32 {
    0.25
}

pub(super) fn default_two() -> f32 {
    2.0
}

pub(super) fn default_ninety() -> f32 {
    90.0
}

pub(super) fn default_one() -> f32 {
    1.0
}

pub(super) fn default_half() -> f32 {
    0.5
}

pub(super) fn is_false(b: &bool) -> bool {
    !*b
}

pub(super) fn is_zero_f32(v: &f32) -> bool {
    *v <= 1e-6
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ts_rs::TS)]
pub struct FixtureGroupDef {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub order: OrderRule,
    pub targets: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ts_rs::TS)]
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

pub(super) fn default_beats() -> f32 {
    4.0
}

pub(super) fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ts_rs::TS)]
pub struct SceneDef {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub bank: Option<String>,
    #[serde(default)]
    pub target_group: Option<String>,
    #[serde(default = "default_scene_priority")]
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
pub struct DmxChannelRef {
    pub universe: u16,
    pub channel: u16,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "snake_case")]
pub enum RawDmxMergeMode {
    #[default]
    Htp,
    Ltp,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum LiveFaderSource {
    RawDmx {
        channels: Vec<DmxChannelRef>,
        #[serde(default)]
        merge_mode: RawDmxMergeMode,
    },
    SceneIntensity {
        scene_id: String,
    },
    GroupDimmer {
        group_id: String,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ts_rs::TS)]
pub struct LiveFaderDef {
    pub id: String,
    pub name: String,
    pub source: LiveFaderSource,
    #[serde(default = "default_scene_priority")]
    pub priority: i32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ts_rs::TS)]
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

pub(super) fn default_sensitivity() -> f32 {
    0.65
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "snake_case")]
pub enum TrackType {
    #[default]
    Untyped,
    Effect,
    Music,
    Color,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "snake_case")]
pub enum AutomationTarget {
    #[default]
    Speed,
    Dimmer,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "snake_case")]
pub enum KeyframeInterpolation {
    #[default]
    Linear,
    EaseIn,
    EaseOut,
    EaseInOut,
    Bezier,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ts_rs::TS)]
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

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ts_rs::TS)]
pub struct AutomationCurveDef {
    pub target: AutomationTarget,
    #[serde(default)]
    pub keyframes: Vec<AutomationKeyframeDef>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ts_rs::TS)]
pub struct TimelineMarkerDef {
    pub id: String,
    pub time_sec: f64,
    pub label: String,
    #[serde(default = "default_marker_color")]
    pub color: String,
}

pub(super) fn default_marker_color() -> String {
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

pub(super) fn default_strobe_hz() -> f32 {
    6.0
}

pub(super) fn default_strip_mode() -> String {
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

pub(super) fn default_hazer_max_dmx() -> u8 {
    255
}

pub(super) fn default_hazer_max_burst_sec() -> f32 {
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
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub live_faders: Vec<LiveFaderDef>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub color_lists: Vec<LiveColorListDef>,
    #[serde(default = "default_live_main_color")]
    pub live_main_color: String,
    #[serde(default = "default_live_accent_color")]
    pub live_accent_color: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_color_list_id: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub live_tabs: Vec<LiveTabDef>,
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
            live_faders: Vec::new(),
            color_lists: Vec::new(),
            live_main_color: default_live_main_color(),
            live_accent_color: default_live_accent_color(),
            active_color_list_id: None,
            live_tabs: Vec::new(),
        }
    }
}
