use serde::{Deserialize, Serialize};

use crate::midi::MIDI_CHANNEL_OMNI;

use super::schema_fx::{FxElementXml, ScenesXml, TimelinesXml};
use super::types::*;

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct TaktLightShowXml {
    #[serde(rename = "@version")]
    pub(super) version: String,
    #[serde(rename = "@name")]
    pub(super) name: String,
    #[serde(rename = "@bpm")]
    pub(super) bpm: f32,
    #[serde(rename = "NetworkOutputs")]
    pub(super) network_outputs: NetworkOutputsXml,
    #[serde(rename = "Palettes", default)]
    pub(super) palettes: PalettesXml,
    #[serde(rename = "Patch", default)]
    pub(super) patch: PatchXml,
    #[serde(rename = "Groups", default)]
    pub(super) groups: GroupsXml,
    #[serde(rename = "FxLibrary", default)]
    pub(super) fx_library: FxLibraryXml,
    #[serde(rename = "Scenes", default)]
    pub(super) scenes: ScenesXml,
    #[serde(rename = "Timelines", default)]
    pub(super) timelines: TimelinesXml,
    #[serde(
        rename = "BankColors",
        default,
        skip_serializing_if = "BankColorsXml::is_empty"
    )]
    pub(super) bank_colors: BankColorsXml,
    #[serde(
        rename = "BankEnergyTiers",
        default,
        skip_serializing_if = "BankEnergyTiersXml::is_empty"
    )]
    pub(super) bank_energy_tiers: BankEnergyTiersXml,
    #[serde(
        rename = "AutoPilotColorBanks",
        default,
        skip_serializing_if = "AutoPilotColorBanksXml::is_empty"
    )]
    pub(super) autopilot_color_banks: AutoPilotColorBanksXml,
    #[serde(
        rename = "KeyBindings",
        default,
        skip_serializing_if = "KeyBindingsXml::is_empty"
    )]
    pub(super) key_bindings: KeyBindingsXml,
    #[serde(
        rename = "GroupMixerStrips",
        default,
        skip_serializing_if = "GroupMixerStripsXml::is_empty"
    )]
    pub(super) group_mixer_strips: GroupMixerStripsXml,
    #[serde(
        rename = "EmbeddedFixtures",
        default,
        skip_serializing_if = "EmbeddedFixturesXml::is_empty"
    )]
    pub(super) embedded_fixtures: EmbeddedFixturesXml,
    #[serde(
        rename = "MidiMappings",
        default,
        skip_serializing_if = "MidiMappingsXml::is_empty"
    )]
    pub(super) midi_mappings: MidiMappingsXml,
    #[serde(
        rename = "EnergyProfiles",
        default,
        skip_serializing_if = "EnergyProfilesXml::is_empty"
    )]
    pub(super) energy_profiles: EnergyProfilesXml,
    #[serde(
        rename = "HazerLanes",
        default,
        skip_serializing_if = "HazerLanesXml::is_empty"
    )]
    pub(super) hazer_lanes: HazerLanesXml,
    #[serde(
        rename = "LiveFaders",
        default,
        skip_serializing_if = "LiveFadersXml::is_empty"
    )]
    pub(super) live_faders: LiveFadersXml,
    #[serde(
        rename = "LiveColorMix",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) live_color_mix: Option<LiveColorMixXml>,
    #[serde(
        rename = "LiveTabs",
        default,
        skip_serializing_if = "LiveTabsXml::is_empty"
    )]
    pub(super) live_tabs: LiveTabsXml,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub(super) struct BankEnergyTiersXml {
    #[serde(rename = "BankEnergyTier", default)]
    pub(super) entries: Vec<BankEnergyTierXml>,
}

impl BankEnergyTiersXml {
    fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct BankEnergyTierXml {
    #[serde(rename = "@bank")]
    pub(super) bank: String,
    #[serde(rename = "@tier")]
    pub(super) tier: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub(super) struct AutoPilotColorBanksXml {
    #[serde(rename = "Bank", default)]
    pub(super) entries: Vec<AutoPilotColorBankXml>,
}

impl AutoPilotColorBanksXml {
    fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct AutoPilotColorBankXml {
    #[serde(rename = "@name")]
    pub(super) name: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub(super) struct EnergyProfilesXml {
    #[serde(rename = "Profile", default)]
    pub(super) entries: Vec<EnergyProfileXml>,
}

impl EnergyProfilesXml {
    fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct EnergyProfileXml {
    #[serde(rename = "@id")]
    pub(super) id: String,
    #[serde(rename = "@name")]
    pub(super) name: String,
    #[serde(
        rename = "@target_bank",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) target_bank: Option<String>,
    #[serde(
        rename = "@silence_threshold",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) silence_threshold: Option<f32>,
    #[serde(
        rename = "@low_to_med_threshold",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) low_to_med_threshold: Option<f32>,
    #[serde(
        rename = "@med_to_high_threshold",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) med_to_high_threshold: Option<f32>,
    #[serde(
        rename = "@hysteresis",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) hysteresis: Option<f32>,
    #[serde(
        rename = "@attack_sec",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) attack_sec: Option<f32>,
    #[serde(
        rename = "@release_sec",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) release_sec: Option<f32>,
    #[serde(
        rename = "@agc_window_sec",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) agc_window_sec: Option<f32>,
    #[serde(
        rename = "@palette_fade_sec",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) palette_fade_sec: Option<f32>,
    #[serde(
        rename = "@fallback_bpm",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) fallback_bpm: Option<f32>,
    #[serde(
        rename = "@style_adaptation",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) style_adaptation: Option<f32>,
    #[serde(
        rename = "@preserve_color_scene_ids",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) preserve_color_scene_ids: Option<String>,
    #[serde(rename = "Tier", default)]
    pub(super) tiers: Vec<EnergyTierRuleXml>,
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct EnergyTierRuleXml {
    #[serde(rename = "@name")]
    pub(super) name: String,
    #[serde(
        rename = "@scene_ids",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) scene_ids: Option<String>,
    #[serde(
        rename = "@palette_ids",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) palette_ids: Option<String>,
    #[serde(rename = "@keep_baked_scene_colors", default)]
    pub(super) keep_baked_scene_colors: bool,
    #[serde(rename = "@effect_rotate_beats", default)]
    pub(super) effect_rotate_beats: f32,
    #[serde(rename = "@color_rotate_beats", default)]
    pub(super) color_rotate_beats: f32,
    #[serde(
        rename = "@effect_rotate_auto",
        default,
        skip_serializing_if = "std::ops::Not::not"
    )]
    pub(super) effect_rotate_auto: bool,
    #[serde(
        rename = "@color_rotate_auto",
        default,
        skip_serializing_if = "std::ops::Not::not"
    )]
    pub(super) color_rotate_auto: bool,
    #[serde(
        rename = "@speed_multiplier",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) speed_multiplier: Option<f32>,
    #[serde(
        rename = "@transition_fade_sec",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) transition_fade_sec: Option<f32>,
    #[serde(
        rename = "@kick_flash_enabled",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) kick_flash_enabled: Option<bool>,
    #[serde(
        rename = "@kick_flash_divider",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) kick_flash_divider: Option<u8>,
    #[serde(
        rename = "@dimmer_ceiling",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) dimmer_ceiling: Option<f32>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub(super) struct MidiMappingsXml {
    #[serde(rename = "Binding", default)]
    pub(super) entries: Vec<MidiBindingXml>,
}

impl MidiMappingsXml {
    fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub(super) struct HazerLanesXml {
    #[serde(rename = "HazerLane", default)]
    pub(super) entries: Vec<HazerLaneXml>,
}

impl HazerLanesXml {
    fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub(super) struct LiveFadersXml {
    #[serde(rename = "LiveFader", default)]
    pub(super) entries: Vec<LiveFaderXml>,
}

impl LiveFadersXml {
    fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct LiveFaderXml {
    #[serde(rename = "@id")]
    pub(super) id: String,
    #[serde(rename = "@name")]
    pub(super) name: String,
    #[serde(rename = "@kind")]
    pub(super) kind: String,
    #[serde(rename = "@channels", default, skip_serializing_if = "Option::is_none")]
    pub(super) channels: Option<String>,
    #[serde(
        rename = "@merge_mode",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) merge_mode: Option<String>,
    #[serde(rename = "@scene_id", default, skip_serializing_if = "Option::is_none")]
    pub(super) scene_id: Option<String>,
    #[serde(rename = "@group_id", default, skip_serializing_if = "Option::is_none")]
    pub(super) group_id: Option<String>,
    #[serde(rename = "@priority", default = "default_scene_priority")]
    pub(super) priority: i32,
    #[serde(rename = "@color", default, skip_serializing_if = "Option::is_none")]
    pub(super) color: Option<String>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub(super) struct LiveColorMixXml {
    #[serde(
        rename = "@main_color",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) main_color: Option<String>,
    #[serde(
        rename = "@accent_color",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) accent_color: Option<String>,
    #[serde(
        rename = "@active_list_id",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) active_list_id: Option<String>,
    #[serde(rename = "ColorList", default)]
    pub(super) color_lists: Vec<LiveColorListXml>,
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct LiveColorListXml {
    #[serde(rename = "@id")]
    pub(super) id: String,
    #[serde(rename = "@name")]
    pub(super) name: String,
    #[serde(rename = "Swatch", default)]
    pub(super) swatches: Vec<LiveColorSwatchXml>,
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct LiveColorSwatchXml {
    #[serde(rename = "@name")]
    pub(super) name: String,
    #[serde(rename = "@hex")]
    pub(super) hex: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub(super) struct LiveTabsXml {
    #[serde(rename = "LiveTab", default)]
    pub(super) entries: Vec<LiveTabXml>,
}

impl LiveTabsXml {
    fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct LiveTabXml {
    #[serde(rename = "@id")]
    pub(super) id: String,
    #[serde(rename = "@name")]
    pub(super) name: String,
    #[serde(rename = "@color", default, skip_serializing_if = "Option::is_none")]
    pub(super) color: Option<String>,
    #[serde(
        rename = "@auto_append_scenes",
        default,
        skip_serializing_if = "is_false"
    )]
    pub(super) auto_append_scenes: bool,
    #[serde(rename = "Section", default)]
    pub(super) sections: Vec<LiveTabSectionXml>,
    #[serde(rename = "Item", default)]
    pub(super) items: Vec<LiveTabItemXml>,
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct LiveTabSectionXml {
    #[serde(rename = "@id")]
    pub(super) id: String,
    #[serde(rename = "@name")]
    pub(super) name: String,
    #[serde(rename = "@color", default, skip_serializing_if = "Option::is_none")]
    pub(super) color: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct LiveTabItemXml {
    #[serde(rename = "@id")]
    pub(super) id: String,
    #[serde(rename = "@kind", default, skip_serializing_if = "Option::is_none")]
    pub(super) kind: Option<String>,
    #[serde(
        rename = "@scene_id",
        default,
        skip_serializing_if = "String::is_empty"
    )]
    pub(super) scene_id: String,
    #[serde(rename = "@fader_id", default, skip_serializing_if = "Option::is_none")]
    pub(super) fader_id: Option<String>,
    #[serde(rename = "@label", default, skip_serializing_if = "Option::is_none")]
    pub(super) label: Option<String>,
    #[serde(rename = "@color", default, skip_serializing_if = "Option::is_none")]
    pub(super) color: Option<String>,
    #[serde(rename = "@bg_color", default, skip_serializing_if = "Option::is_none")]
    pub(super) bg_color: Option<String>,
    #[serde(
        rename = "@font_size",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) font_size: Option<String>,
    #[serde(rename = "@align", default, skip_serializing_if = "Option::is_none")]
    pub(super) align: Option<String>,
    #[serde(
        rename = "@trigger_mode",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) trigger_mode: Option<String>,
    #[serde(rename = "@hotkey", default, skip_serializing_if = "Option::is_none")]
    pub(super) hotkey: Option<String>,
    #[serde(
        rename = "@section_id",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) section_id: Option<String>,
    #[serde(rename = "@col", default, skip_serializing_if = "Option::is_none")]
    pub(super) col: Option<u16>,
    #[serde(rename = "@row", default, skip_serializing_if = "Option::is_none")]
    pub(super) row: Option<u16>,
    #[serde(rename = "@col_span", default, skip_serializing_if = "Option::is_none")]
    pub(super) col_span: Option<u16>,
    #[serde(rename = "@row_span", default, skip_serializing_if = "Option::is_none")]
    pub(super) row_span: Option<u16>,
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct HazerLaneXml {
    #[serde(rename = "@id")]
    pub(super) id: String,
    #[serde(rename = "@name")]
    pub(super) name: String,
    #[serde(rename = "@universe")]
    pub(super) universe: u16,
    #[serde(rename = "@output_channel")]
    pub(super) output_channel: u16,
    #[serde(
        rename = "@fan_channel",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) fan_channel: Option<u16>,
    #[serde(rename = "@max_output_dmx", default = "default_hazer_max_dmx")]
    pub(super) max_output_dmx: u8,
    #[serde(rename = "@max_burst_sec", default = "default_hazer_max_burst_sec")]
    pub(super) max_burst_sec: f32,
    #[serde(rename = "@cooldown_sec", default)]
    pub(super) cooldown_sec: f32,
    #[serde(
        rename = "@fixture_id",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) fixture_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct MidiBindingXml {
    #[serde(rename = "@id")]
    pub(super) id: String,
    #[serde(rename = "@channel", default = "default_xml_midi_channel")]
    pub(super) channel: u8,
    #[serde(rename = "@kind")]
    pub(super) kind: String,
    #[serde(rename = "@number")]
    pub(super) number: u8,
    #[serde(rename = "@target_type")]
    pub(super) target_type: String,
    #[serde(
        rename = "@target_ref",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) target_ref: Option<String>,
    #[serde(
        rename = "@multiplier",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) multiplier: Option<f32>,
    #[serde(rename = "@bank", default, skip_serializing_if = "Option::is_none")]
    pub(super) bank: Option<u8>,
    #[serde(rename = "@feedback", default = "default_true")]
    pub(super) feedback_enabled: bool,
    #[serde(rename = "@feedback_on", default = "default_xml_feedback_on")]
    pub(super) feedback_on_value: u8,
    #[serde(rename = "@feedback_off", default)]
    pub(super) feedback_off_value: u8,
    #[serde(
        rename = "@feedback_idle",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) feedback_idle_value: Option<u8>,
    #[serde(
        rename = "@feedback_channel",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) feedback_channel: Option<u8>,
}

pub(super) fn default_xml_midi_channel() -> u8 {
    MIDI_CHANNEL_OMNI
}

pub(super) fn default_xml_feedback_on() -> u8 {
    127
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub(super) struct EmbeddedFixturesXml {
    #[serde(rename = "Profile", default)]
    pub(super) entries: Vec<EmbeddedFixtureXml>,
}

impl EmbeddedFixturesXml {
    fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct EmbeddedFixtureXml {
    #[serde(rename = "@id")]
    pub(super) id: String,
    #[serde(rename = "$text", default)]
    pub(super) raw_json: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub(super) struct KeyBindingsXml {
    #[serde(rename = "Binding", default)]
    pub(super) entries: Vec<KeyBindingXml>,
}

impl KeyBindingsXml {
    fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct KeyBindingXml {
    #[serde(rename = "@target")]
    pub(super) target: String,
    #[serde(rename = "@key")]
    pub(super) key: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub(super) struct GroupMixerStripsXml {
    #[serde(rename = "Strip", default)]
    pub(super) entries: Vec<GroupMixerStripXml>,
}

impl GroupMixerStripsXml {
    fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct GroupMixerStripXml {
    #[serde(rename = "@group")]
    pub(super) group: String,
    #[serde(rename = "@dimmer", default = "default_one")]
    pub(super) dimmer: f32,
    #[serde(rename = "@hue_shift_deg", default)]
    pub(super) hue_shift_deg: f32,
    #[serde(rename = "@saturation", default = "default_one")]
    pub(super) saturation: f32,
    #[serde(rename = "@strobe_enabled", default)]
    pub(super) strobe_enabled: bool,
    #[serde(rename = "@strobe_hz", default = "default_strobe_hz")]
    pub(super) strobe_hz: f32,
    #[serde(rename = "@mode", default = "default_strip_mode")]
    pub(super) mode: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub(super) struct BankColorsXml {
    #[serde(rename = "BankColor", default)]
    pub(super) entries: Vec<BankColorXml>,
}

impl BankColorsXml {
    fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct BankColorXml {
    #[serde(rename = "@bank")]
    pub(super) bank: String,
    #[serde(rename = "@color")]
    pub(super) color: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct NetworkOutputsXml {
    #[serde(rename = "@frame_rate_hz", default = "default_hz")]
    pub(super) frame_rate_hz: u16,
    #[serde(rename = "@adapter", default = "default_auto")]
    pub(super) adapter: String,
    #[serde(rename = "@subnet", default, skip_serializing_if = "Option::is_none")]
    pub(super) subnet: Option<String>,
    #[serde(rename = "@offline_fallback", default = "default_true")]
    pub(super) offline_fallback: bool,
    #[serde(rename = "@artsync", default = "default_true")]
    pub(super) artsync: bool,
    #[serde(rename = "Universe", default)]
    pub(super) universes: Vec<UniverseXml>,
}

pub(super) fn default_hz() -> u16 {
    44
}

pub(super) fn default_auto() -> String {
    "auto".to_string()
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct UniverseXml {
    #[serde(rename = "@id")]
    pub(super) id: u16,
    #[serde(rename = "@protocol")]
    pub(super) protocol: String,
    #[serde(rename = "@mode")]
    pub(super) mode: String,
    #[serde(
        rename = "@target_ip",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) target_ip: Option<String>,
    #[serde(rename = "@net", default, skip_serializing_if = "Option::is_none")]
    pub(super) net: Option<u8>,
    #[serde(rename = "@subnet", default, skip_serializing_if = "Option::is_none")]
    pub(super) subnet: Option<u8>,
    #[serde(rename = "@uni", default, skip_serializing_if = "Option::is_none")]
    pub(super) uni: Option<u8>,
    #[serde(
        rename = "@sacn_universe",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) sacn_universe: Option<u16>,
    #[serde(rename = "@priority", default, skip_serializing_if = "Option::is_none")]
    pub(super) priority: Option<u8>,
    #[serde(
        rename = "@usb_serial",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) usb_serial: Option<String>,
    #[serde(rename = "@usb_port", default, skip_serializing_if = "Option::is_none")]
    pub(super) usb_port: Option<String>,
    #[serde(
        rename = "@usb_output",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) usb_output: Option<u8>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub(super) struct PalettesXml {
    #[serde(rename = "$value", default)]
    pub(super) items: Vec<PaletteItemXml>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(super) struct PositionFixtureOverrideXml {
    #[serde(rename = "@fixture_id")]
    pub(super) fixture_id: String,
    #[serde(rename = "@pan")]
    pub(super) pan: f32,
    #[serde(rename = "@tilt")]
    pub(super) tilt: f32,
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) enum PaletteItemXml {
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
        #[serde(rename = "@pan_fan", default, skip_serializing_if = "Option::is_none")]
        pan_fan: Option<f32>,
        #[serde(rename = "@tilt_fan", default, skip_serializing_if = "Option::is_none")]
        tilt_fan: Option<f32>,
        #[serde(
            rename = "FixtureOverride",
            default,
            skip_serializing_if = "Vec::is_empty"
        )]
        fixture_overrides: Vec<PositionFixtureOverrideXml>,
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
        #[serde(
            rename = "@gobo_slot",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        gobo_slot: Option<u16>,
        #[serde(
            rename = "@gobo_rotation",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        gobo_rotation: Option<f32>,
        #[serde(rename = "@prism", default, skip_serializing_if = "Option::is_none")]
        prism: Option<f32>,
        #[serde(
            rename = "@prism_rotation",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        prism_rotation: Option<f32>,
        #[serde(rename = "@frost", default, skip_serializing_if = "Option::is_none")]
        frost: Option<f32>,
    },
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub(super) struct PatchXml {
    #[serde(rename = "FixtureInstance", default)]
    pub(super) fixtures: Vec<FixtureInstanceXml>,
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct FixtureInstanceXml {
    #[serde(rename = "@id")]
    pub(super) id: String,
    #[serde(rename = "@profile")]
    pub(super) profile: String,
    #[serde(rename = "@mode")]
    pub(super) mode: String,
    #[serde(rename = "@name")]
    pub(super) name: String,
    #[serde(rename = "@universe")]
    pub(super) universe: u16,
    #[serde(rename = "@address")]
    pub(super) address: u16,
    #[serde(
        rename = "@channel_count",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) channel_count: Option<u16>,
    #[serde(rename = "@role", default, skip_serializing_if = "Option::is_none")]
    pub(super) role: Option<String>,
    #[serde(rename = "GridPos", default)]
    pub(super) grid_pos: GridPosXml,
    #[serde(rename = "Calibration", default)]
    pub(super) calibration: CalibrationXml,
    #[serde(
        rename = "StageBounds",
        default,
        skip_serializing_if = "StageBoundsXml::is_default"
    )]
    pub(super) stage_bounds: StageBoundsXml,
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct StageBoundsXml {
    #[serde(rename = "@pan_invert", default, skip_serializing_if = "is_false")]
    pub(super) pan_invert: bool,
    #[serde(rename = "@tilt_invert", default, skip_serializing_if = "is_false")]
    pub(super) tilt_invert: bool,
    #[serde(rename = "@pan_tilt_swap", default, skip_serializing_if = "is_false")]
    pub(super) pan_tilt_swap: bool,
    #[serde(rename = "@pan_min", default)]
    pub(super) pan_min: f32,
    #[serde(rename = "@pan_max", default = "default_one")]
    pub(super) pan_max: f32,
    #[serde(rename = "@tilt_min", default)]
    pub(super) tilt_min: f32,
    #[serde(rename = "@tilt_max", default = "default_one")]
    pub(super) tilt_max: f32,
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
pub(super) struct GridPosXml {
    #[serde(rename = "@x", default = "default_half")]
    pub(super) x: f32,
    #[serde(rename = "@y", default = "default_half")]
    pub(super) y: f32,
    #[serde(rename = "@rotation", default)]
    pub(super) rotation: f32,
    #[serde(rename = "@scale_x", default = "default_scale_x")]
    pub(super) scale_x: f32,
    #[serde(rename = "@scale_y", default = "default_scale_y")]
    pub(super) scale_y: f32,
}

pub(super) fn default_scale_x() -> f32 {
    0.30
}

pub(super) fn default_scale_y() -> f32 {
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
pub(super) struct CalibrationXml {
    #[serde(rename = "@gamma", default = "default_gamma")]
    pub(super) gamma: f32,
    #[serde(rename = "@min_dimmer_dmx", default)]
    pub(super) min_dimmer_dmx: u8,
    #[serde(rename = "@max_dimmer_dmx", default = "default_255")]
    pub(super) max_dimmer_dmx: u8,
    #[serde(rename = "@white_mode", default = "default_replace")]
    pub(super) white_mode: String,
    #[serde(rename = "@white_gain", default = "default_one")]
    pub(super) white_gain: f32,
}

pub(super) fn default_gamma() -> f32 {
    2.2
}

pub(super) fn default_255() -> u8 {
    255
}

pub(super) fn default_replace() -> String {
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
pub(super) struct GroupsXml {
    #[serde(rename = "Group", default)]
    pub(super) groups: Vec<GroupXml>,
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct GroupXml {
    #[serde(rename = "@id")]
    pub(super) id: String,
    #[serde(rename = "@name")]
    pub(super) name: String,
    #[serde(rename = "@order", default = "default_linear")]
    pub(super) order: String,
    #[serde(rename = "Target", default)]
    pub(super) targets: Vec<TargetXml>,
}

pub(super) fn default_linear() -> String {
    "linear".to_string()
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct TargetXml {
    #[serde(rename = "@ref")]
    pub(super) target_ref: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub(super) struct FxLibraryXml {
    #[serde(rename = "FxBlock", default)]
    pub(super) blocks: Vec<FxBlockXml>,
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct FxBlockXml {
    #[serde(rename = "@id")]
    pub(super) id: String,
    #[serde(rename = "@name")]
    pub(super) name: String,
    #[serde(
        rename = "@target_group",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) target_group: Option<String>,
    #[serde(rename = "@duration_beats", default = "default_beats")]
    pub(super) duration_beats: f32,
    #[serde(
        rename = "@duration_sec",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) duration_sec: Option<f32>,
    #[serde(rename = "@loop", default = "default_true")]
    pub(super) loop_block: bool,
    #[serde(rename = "$value", default)]
    pub(super) elements: Vec<FxElementXml>,
}
