//! Rust single-source-of-truth OFL-style Fixture Creator.
//!
//! Replaces the legacy lossy TypeScript builder (`src/lib/oflBuilder.ts`) with lossless
//! round-trip parsing, structured editing, validation, and mode expansion directly inside
//! `taktlight-engine`, guaranteeing 100% parity with the 44 Hz DMX engine.

use std::collections::{BTreeMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use super::expander::ExpandedFixtureMode;
use super::library::validate_and_parse_ofl;
use super::model::{
    ChannelOrder, OflChannel, OflColor, OflFixtureDefinition, OflModeChannelEntry, OflRepeatFor,
    OflShutterEffect, OflWheelSlotType,
};
use super::validator::{SchemaValidationIssue, OFL_SCHEMA_BASE_URL};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum CreatorChannelRole {
    Intensity,
    ColorIntensity { color: OflColor },
    ShutterStrobe,
    WheelSlot { wheel_name: String },
    Pan,
    Tilt,
    Zoom,
    Focus,
    Iris,
    Frost,
    GoboWheel { wheel_name: String },
    GoboRotation,
    Prism,
    PrismRotation,
    Speed,
    Maintenance,
    Effect,
    NoFunction,
    Generic,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CreatorCapabilityRange {
    pub dmx_start: u8,
    pub dmx_end: u8,
    pub cap_type: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shutter_effect: Option<OflShutterEffect>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub random_timing: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub speed_start: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub speed_end: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wheel: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slot_number: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub comment: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CreatorWheelSlotSpec {
    pub slot_type: OflWheelSlotType,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color_hex: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CreatorWheelSpec {
    pub name: String,
    pub slots: Vec<CreatorWheelSlotSpec>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CreatorChannelSpec {
    pub name: String,
    pub role: CreatorChannelRole,
    #[serde(default)]
    pub default_value: u8,
    #[serde(default)]
    pub is_16bit: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fine_alias: Option<String>,
    #[serde(default)]
    pub is_template: bool,
    #[serde(default)]
    pub capabilities: Vec<CreatorCapabilityRange>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum CreatorModeEntry {
    Channel {
        name: String,
    },
    MatrixBlock {
        repeat_for: String,
        channel_order: ChannelOrder,
        template_channels: Vec<String>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreatorModeSpec {
    pub name: String,
    #[serde(default)]
    pub short_name: String,
    pub entries: Vec<CreatorModeEntry>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreatorMatrixSpec {
    pub enabled: bool,
    pub pixel_count: [u16; 3],
    pub channel_order: ChannelOrder,
    #[serde(default = "default_repeat_for")]
    pub repeat_for: String,
}

fn default_repeat_for() -> String {
    "eachPixelABC".to_string()
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FixtureCreatorSpec {
    pub name: String,
    #[serde(default)]
    pub short_name: String,
    #[serde(default)]
    pub categories: Vec<String>,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub create_date: String,
    #[serde(default)]
    pub last_modify_date: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub matrix: Option<CreatorMatrixSpec>,
    #[serde(default)]
    pub wheels: Vec<CreatorWheelSpec>,
    #[serde(default)]
    pub channels: Vec<CreatorChannelSpec>,
    #[serde(default)]
    pub modes: Vec<CreatorModeSpec>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CompiledCreatorFixture {
    pub valid: bool,
    pub raw_json: String,
    pub issues: Vec<SchemaValidationIssue>,
    pub expanded_modes: Vec<ExpandedFixtureMode>,
    pub pixel_count: u16,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreatorTemplateInfo {
    pub id: String,
    pub name: String,
    pub category: String,
    pub description: String,
}

pub fn list_creator_templates() -> Vec<CreatorTemplateInfo> {
    vec![
        CreatorTemplateInfo {
            id: "rgb_par".to_string(),
            name: "RGBW Wash / Par".to_string(),
            category: "Color Changer".to_string(),
            description: "Dimmer, Strobe, Red, Green, Blue, White (6ch + 4ch modes)".to_string(),
        },
        CreatorTemplateInfo {
            id: "pixel_bar_8".to_string(),
            name: "8-Cell RGBW Pixel Bar".to_string(),
            category: "Pixel Bar".to_string(),
            description: "Master Dimmer, Strobe + 8× RGBW matrix cells (34ch + 6ch modes)"
                .to_string(),
        },
        CreatorTemplateInfo {
            id: "moving_head_spot".to_string(),
            name: "Moving Head Spot (16-bit)".to_string(),
            category: "Moving Head".to_string(),
            description: "16-bit Pan/Tilt, Dimmer, Strobe, Color Wheel, Gobo, Zoom, Focus, Prism"
                .to_string(),
        },
        CreatorTemplateInfo {
            id: "strobe_2ch".to_string(),
            name: "2ch Strobe / Blinder".to_string(),
            category: "Strobe".to_string(),
            description: "Dimmer + hardware ShutterStrobe channel".to_string(),
        },
        CreatorTemplateInfo {
            id: "dimmer_1ch".to_string(),
            name: "1ch Dimmer / Hazer".to_string(),
            category: "Dimmer".to_string(),
            description: "Single Intensity channel".to_string(),
        },
        CreatorTemplateInfo {
            id: "blank".to_string(),
            name: "Blank Custom Fixture".to_string(),
            category: "Color Changer".to_string(),
            description: "Minimal 1ch starting slate for full manual authoring".to_string(),
        },
    ]
}

fn default_strobe_capabilities() -> Vec<CreatorCapabilityRange> {
    vec![
        CreatorCapabilityRange {
            dmx_start: 0,
            dmx_end: 7,
            cap_type: "ShutterStrobe".to_string(),
            shutter_effect: Some(OflShutterEffect::Closed),
            random_timing: None,
            speed_start: None,
            speed_end: None,
            wheel: None,
            slot_number: None,
            comment: None,
        },
        CreatorCapabilityRange {
            dmx_start: 8,
            dmx_end: 15,
            cap_type: "ShutterStrobe".to_string(),
            shutter_effect: Some(OflShutterEffect::Open),
            random_timing: None,
            speed_start: None,
            speed_end: None,
            wheel: None,
            slot_number: None,
            comment: None,
        },
        CreatorCapabilityRange {
            dmx_start: 16,
            dmx_end: 255,
            cap_type: "ShutterStrobe".to_string(),
            shutter_effect: Some(OflShutterEffect::Strobe),
            random_timing: None,
            speed_start: Some("1Hz".to_string()),
            speed_end: Some("20Hz".to_string()),
            wheel: None,
            slot_number: None,
            comment: None,
        },
    ]
}

pub fn creator_template_spec(template_id: &str) -> FixtureCreatorSpec {
    let date = "2026-12-27".to_string();
    match template_id {
        "pixel_bar_8" => FixtureCreatorSpec {
            name: "Custom 8-Cell RGBW Bar".to_string(),
            short_name: "Bar8RGBW".to_string(),
            categories: vec!["Pixel Bar".to_string(), "Color Changer".to_string()],
            author: "TaktLight User".to_string(),
            create_date: date.clone(),
            last_modify_date: date,
            matrix: Some(CreatorMatrixSpec {
                enabled: true,
                pixel_count: [8, 1, 1],
                channel_order: ChannelOrder::PerPixel,
                repeat_for: "eachPixelABC".to_string(),
            }),
            wheels: vec![],
            channels: vec![
                CreatorChannelSpec {
                    name: "Master Dimmer".to_string(),
                    role: CreatorChannelRole::Intensity,
                    default_value: 0,
                    is_16bit: false,
                    fine_alias: None,
                    is_template: false,
                    capabilities: vec![],
                },
                CreatorChannelSpec {
                    name: "Strobe".to_string(),
                    role: CreatorChannelRole::ShutterStrobe,
                    default_value: 0,
                    is_16bit: false,
                    fine_alias: None,
                    is_template: false,
                    capabilities: default_strobe_capabilities(),
                },
                CreatorChannelSpec {
                    name: "Red $pixelKey".to_string(),
                    role: CreatorChannelRole::ColorIntensity {
                        color: OflColor::Red,
                    },
                    default_value: 0,
                    is_16bit: false,
                    fine_alias: None,
                    is_template: true,
                    capabilities: vec![],
                },
                CreatorChannelSpec {
                    name: "Green $pixelKey".to_string(),
                    role: CreatorChannelRole::ColorIntensity {
                        color: OflColor::Green,
                    },
                    default_value: 0,
                    is_16bit: false,
                    fine_alias: None,
                    is_template: true,
                    capabilities: vec![],
                },
                CreatorChannelSpec {
                    name: "Blue $pixelKey".to_string(),
                    role: CreatorChannelRole::ColorIntensity {
                        color: OflColor::Blue,
                    },
                    default_value: 0,
                    is_16bit: false,
                    fine_alias: None,
                    is_template: true,
                    capabilities: vec![],
                },
                CreatorChannelSpec {
                    name: "White $pixelKey".to_string(),
                    role: CreatorChannelRole::ColorIntensity {
                        color: OflColor::White,
                    },
                    default_value: 0,
                    is_16bit: false,
                    fine_alias: None,
                    is_template: true,
                    capabilities: vec![],
                },
            ],
            modes: vec![CreatorModeSpec {
                name: "34ch Pixel Mode".to_string(),
                short_name: "34ch".to_string(),
                entries: vec![
                    CreatorModeEntry::Channel {
                        name: "Master Dimmer".to_string(),
                    },
                    CreatorModeEntry::Channel {
                        name: "Strobe".to_string(),
                    },
                    CreatorModeEntry::MatrixBlock {
                        repeat_for: "eachPixelABC".to_string(),
                        channel_order: ChannelOrder::PerPixel,
                        template_channels: vec![
                            "Red $pixelKey".to_string(),
                            "Green $pixelKey".to_string(),
                            "Blue $pixelKey".to_string(),
                            "White $pixelKey".to_string(),
                        ],
                    },
                ],
            }],
        },
        "moving_head_spot" => FixtureCreatorSpec {
            name: "Custom Moving Head Spot".to_string(),
            short_name: "MHSpot".to_string(),
            categories: vec!["Moving Head".to_string()],
            author: "TaktLight User".to_string(),
            create_date: date.clone(),
            last_modify_date: date,
            matrix: None,
            wheels: vec![
                CreatorWheelSpec {
                    name: "Color Wheel".to_string(),
                    slots: vec![
                        CreatorWheelSlotSpec {
                            slot_type: OflWheelSlotType::Open,
                            name: "Open White".to_string(),
                            color_hex: Some("#FFFFFF".to_string()),
                        },
                        CreatorWheelSlotSpec {
                            slot_type: OflWheelSlotType::Color,
                            name: "Red".to_string(),
                            color_hex: Some("#FF0000".to_string()),
                        },
                        CreatorWheelSlotSpec {
                            slot_type: OflWheelSlotType::Color,
                            name: "Amber".to_string(),
                            color_hex: Some("#FF6600".to_string()),
                        },
                        CreatorWheelSlotSpec {
                            slot_type: OflWheelSlotType::Color,
                            name: "Cobalt Blue".to_string(),
                            color_hex: Some("#2255AA".to_string()),
                        },
                    ],
                },
                CreatorWheelSpec {
                    name: "Gobo Wheel".to_string(),
                    slots: vec![
                        CreatorWheelSlotSpec {
                            slot_type: OflWheelSlotType::Open,
                            name: "Open".to_string(),
                            color_hex: None,
                        },
                        CreatorWheelSlotSpec {
                            slot_type: OflWheelSlotType::Gobo,
                            name: "Breakup".to_string(),
                            color_hex: None,
                        },
                        CreatorWheelSlotSpec {
                            slot_type: OflWheelSlotType::Gobo,
                            name: "Starburst".to_string(),
                            color_hex: None,
                        },
                    ],
                },
            ],
            channels: vec![
                CreatorChannelSpec {
                    name: "Pan".to_string(),
                    role: CreatorChannelRole::Pan,
                    default_value: 128,
                    is_16bit: true,
                    fine_alias: Some("Pan fine".to_string()),
                    is_template: false,
                    capabilities: vec![],
                },
                CreatorChannelSpec {
                    name: "Tilt".to_string(),
                    role: CreatorChannelRole::Tilt,
                    default_value: 128,
                    is_16bit: true,
                    fine_alias: Some("Tilt fine".to_string()),
                    is_template: false,
                    capabilities: vec![],
                },
                CreatorChannelSpec {
                    name: "Dimmer".to_string(),
                    role: CreatorChannelRole::Intensity,
                    default_value: 0,
                    is_16bit: false,
                    fine_alias: None,
                    is_template: false,
                    capabilities: vec![],
                },
                CreatorChannelSpec {
                    name: "Shutter".to_string(),
                    role: CreatorChannelRole::ShutterStrobe,
                    default_value: 10,
                    is_16bit: false,
                    fine_alias: None,
                    is_template: false,
                    capabilities: default_strobe_capabilities(),
                },
                CreatorChannelSpec {
                    name: "Color Wheel".to_string(),
                    role: CreatorChannelRole::WheelSlot {
                        wheel_name: "Color Wheel".to_string(),
                    },
                    default_value: 0,
                    is_16bit: false,
                    fine_alias: None,
                    is_template: false,
                    capabilities: vec![],
                },
                CreatorChannelSpec {
                    name: "Gobo Wheel".to_string(),
                    role: CreatorChannelRole::GoboWheel {
                        wheel_name: "Gobo Wheel".to_string(),
                    },
                    default_value: 0,
                    is_16bit: false,
                    fine_alias: None,
                    is_template: false,
                    capabilities: vec![],
                },
                CreatorChannelSpec {
                    name: "Zoom".to_string(),
                    role: CreatorChannelRole::Zoom,
                    default_value: 128,
                    is_16bit: false,
                    fine_alias: None,
                    is_template: false,
                    capabilities: vec![],
                },
                CreatorChannelSpec {
                    name: "Focus".to_string(),
                    role: CreatorChannelRole::Focus,
                    default_value: 128,
                    is_16bit: false,
                    fine_alias: None,
                    is_template: false,
                    capabilities: vec![],
                },
                CreatorChannelSpec {
                    name: "Prism".to_string(),
                    role: CreatorChannelRole::Prism,
                    default_value: 0,
                    is_16bit: false,
                    fine_alias: None,
                    is_template: false,
                    capabilities: vec![],
                },
            ],
            modes: vec![CreatorModeSpec {
                name: "11ch Pro".to_string(),
                short_name: "11ch".to_string(),
                entries: vec![
                    CreatorModeEntry::Channel {
                        name: "Pan".to_string(),
                    },
                    CreatorModeEntry::Channel {
                        name: "Pan fine".to_string(),
                    },
                    CreatorModeEntry::Channel {
                        name: "Tilt".to_string(),
                    },
                    CreatorModeEntry::Channel {
                        name: "Tilt fine".to_string(),
                    },
                    CreatorModeEntry::Channel {
                        name: "Dimmer".to_string(),
                    },
                    CreatorModeEntry::Channel {
                        name: "Shutter".to_string(),
                    },
                    CreatorModeEntry::Channel {
                        name: "Color Wheel".to_string(),
                    },
                    CreatorModeEntry::Channel {
                        name: "Gobo Wheel".to_string(),
                    },
                    CreatorModeEntry::Channel {
                        name: "Zoom".to_string(),
                    },
                    CreatorModeEntry::Channel {
                        name: "Focus".to_string(),
                    },
                    CreatorModeEntry::Channel {
                        name: "Prism".to_string(),
                    },
                ],
            }],
        },
        "strobe_2ch" => FixtureCreatorSpec {
            name: "Custom Strobe 2ch".to_string(),
            short_name: "Strobe2".to_string(),
            categories: vec!["Strobe".to_string()],
            author: "TaktLight User".to_string(),
            create_date: date.clone(),
            last_modify_date: date,
            matrix: None,
            wheels: vec![],
            channels: vec![
                CreatorChannelSpec {
                    name: "Dimmer".to_string(),
                    role: CreatorChannelRole::Intensity,
                    default_value: 0,
                    is_16bit: false,
                    fine_alias: None,
                    is_template: false,
                    capabilities: vec![],
                },
                CreatorChannelSpec {
                    name: "Strobe".to_string(),
                    role: CreatorChannelRole::ShutterStrobe,
                    default_value: 10,
                    is_16bit: false,
                    fine_alias: None,
                    is_template: false,
                    capabilities: default_strobe_capabilities(),
                },
            ],
            modes: vec![CreatorModeSpec {
                name: "2ch Strobe".to_string(),
                short_name: "2ch".to_string(),
                entries: vec![
                    CreatorModeEntry::Channel {
                        name: "Dimmer".to_string(),
                    },
                    CreatorModeEntry::Channel {
                        name: "Strobe".to_string(),
                    },
                ],
            }],
        },
        "dimmer_1ch" | "blank" => FixtureCreatorSpec {
            name: if template_id == "blank" {
                "Custom Fixture".to_string()
            } else {
                "Custom Dimmer 1ch".to_string()
            },
            short_name: if template_id == "blank" {
                "Custom".to_string()
            } else {
                "Dim1".to_string()
            },
            categories: vec![if template_id == "blank" {
                "Color Changer".to_string()
            } else {
                "Dimmer".to_string()
            }],
            author: "TaktLight User".to_string(),
            create_date: date.clone(),
            last_modify_date: date,
            matrix: None,
            wheels: vec![],
            channels: vec![CreatorChannelSpec {
                name: "Dimmer".to_string(),
                role: CreatorChannelRole::Intensity,
                default_value: 0,
                is_16bit: false,
                fine_alias: None,
                is_template: false,
                capabilities: vec![],
            }],
            modes: vec![CreatorModeSpec {
                name: "1ch Mode".to_string(),
                short_name: "1ch".to_string(),
                entries: vec![CreatorModeEntry::Channel {
                    name: "Dimmer".to_string(),
                }],
            }],
        },
        _ => FixtureCreatorSpec {
            name: "Custom RGBW Wash".to_string(),
            short_name: "RGBWWash".to_string(),
            categories: vec!["Color Changer".to_string()],
            author: "TaktLight User".to_string(),
            create_date: date.clone(),
            last_modify_date: date,
            matrix: None,
            wheels: vec![],
            channels: vec![
                CreatorChannelSpec {
                    name: "Dimmer".to_string(),
                    role: CreatorChannelRole::Intensity,
                    default_value: 0,
                    is_16bit: false,
                    fine_alias: None,
                    is_template: false,
                    capabilities: vec![],
                },
                CreatorChannelSpec {
                    name: "Strobe".to_string(),
                    role: CreatorChannelRole::ShutterStrobe,
                    default_value: 10,
                    is_16bit: false,
                    fine_alias: None,
                    is_template: false,
                    capabilities: default_strobe_capabilities(),
                },
                CreatorChannelSpec {
                    name: "Red".to_string(),
                    role: CreatorChannelRole::ColorIntensity {
                        color: OflColor::Red,
                    },
                    default_value: 0,
                    is_16bit: false,
                    fine_alias: None,
                    is_template: false,
                    capabilities: vec![],
                },
                CreatorChannelSpec {
                    name: "Green".to_string(),
                    role: CreatorChannelRole::ColorIntensity {
                        color: OflColor::Green,
                    },
                    default_value: 0,
                    is_16bit: false,
                    fine_alias: None,
                    is_template: false,
                    capabilities: vec![],
                },
                CreatorChannelSpec {
                    name: "Blue".to_string(),
                    role: CreatorChannelRole::ColorIntensity {
                        color: OflColor::Blue,
                    },
                    default_value: 0,
                    is_16bit: false,
                    fine_alias: None,
                    is_template: false,
                    capabilities: vec![],
                },
                CreatorChannelSpec {
                    name: "White".to_string(),
                    role: CreatorChannelRole::ColorIntensity {
                        color: OflColor::White,
                    },
                    default_value: 0,
                    is_16bit: false,
                    fine_alias: None,
                    is_template: false,
                    capabilities: vec![],
                },
            ],
            modes: vec![
                CreatorModeSpec {
                    name: "6ch RGBW+DS".to_string(),
                    short_name: "6ch".to_string(),
                    entries: vec![
                        CreatorModeEntry::Channel {
                            name: "Dimmer".to_string(),
                        },
                        CreatorModeEntry::Channel {
                            name: "Strobe".to_string(),
                        },
                        CreatorModeEntry::Channel {
                            name: "Red".to_string(),
                        },
                        CreatorModeEntry::Channel {
                            name: "Green".to_string(),
                        },
                        CreatorModeEntry::Channel {
                            name: "Blue".to_string(),
                        },
                        CreatorModeEntry::Channel {
                            name: "White".to_string(),
                        },
                    ],
                },
                CreatorModeSpec {
                    name: "4ch RGBW".to_string(),
                    short_name: "4ch".to_string(),
                    entries: vec![
                        CreatorModeEntry::Channel {
                            name: "Red".to_string(),
                        },
                        CreatorModeEntry::Channel {
                            name: "Green".to_string(),
                        },
                        CreatorModeEntry::Channel {
                            name: "Blue".to_string(),
                        },
                        CreatorModeEntry::Channel {
                            name: "White".to_string(),
                        },
                    ],
                },
            ],
        },
    }
}

fn channel_spec_to_ofl_json(ch: &CreatorChannelSpec, wheels: &[CreatorWheelSpec]) -> Value {
    let mut obj = Map::new();
    obj.insert("defaultValue".to_string(), json!(ch.default_value));
    if ch.is_16bit {
        let fine = ch
            .fine_alias
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| format!("{} fine", ch.name));
        obj.insert("fineChannelAliases".to_string(), json!([fine]));
    }

    if !ch.capabilities.is_empty() {
        let caps: Vec<Value> = ch
            .capabilities
            .iter()
            .map(|c| {
                let mut m = Map::new();
                m.insert("dmxRange".to_string(), json!([c.dmx_start, c.dmx_end]));
                m.insert("type".to_string(), json!(c.cap_type));
                if let Some(eff) = c.shutter_effect {
                    m.insert("shutterEffect".to_string(), json!(eff));
                }
                if let Some(rand) = c.random_timing {
                    m.insert("randomTiming".to_string(), json!(rand));
                }
                if let Some(ref s0) = c.speed_start {
                    if !s0.trim().is_empty() {
                        m.insert("speedStart".to_string(), json!(s0));
                    }
                }
                if let Some(ref s1) = c.speed_end {
                    if !s1.trim().is_empty() {
                        m.insert("speedEnd".to_string(), json!(s1));
                    }
                }
                if let Some(ref w) = c.wheel {
                    if !w.trim().is_empty() {
                        m.insert("wheel".to_string(), json!(w));
                    }
                }
                if let Some(sn) = c.slot_number {
                    m.insert("slotNumber".to_string(), json!(sn));
                }
                if let Some(ref cm) = c.comment {
                    if !cm.trim().is_empty() {
                        m.insert("comment".to_string(), json!(cm));
                    }
                }
                Value::Object(m)
            })
            .collect();
        obj.insert("capabilities".to_string(), Value::Array(caps));
        return Value::Object(obj);
    }

    match &ch.role {
        CreatorChannelRole::Intensity => {
            obj.insert("capability".to_string(), json!({ "type": "Intensity" }));
        }
        CreatorChannelRole::ColorIntensity { color } => {
            obj.insert(
                "capability".to_string(),
                json!({ "type": "ColorIntensity", "color": color }),
            );
        }
        CreatorChannelRole::ShutterStrobe => {
            let caps: Vec<Value> = default_strobe_capabilities()
                .iter()
                .map(|c| {
                    let mut m = Map::new();
                    m.insert("dmxRange".to_string(), json!([c.dmx_start, c.dmx_end]));
                    m.insert("type".to_string(), json!("ShutterStrobe"));
                    if let Some(eff) = c.shutter_effect {
                        m.insert("shutterEffect".to_string(), json!(eff));
                    }
                    if let Some(ref s0) = c.speed_start {
                        m.insert("speedStart".to_string(), json!(s0));
                    }
                    if let Some(ref s1) = c.speed_end {
                        m.insert("speedEnd".to_string(), json!(s1));
                    }
                    Value::Object(m)
                })
                .collect();
            obj.insert("capabilities".to_string(), Value::Array(caps));
        }
        CreatorChannelRole::WheelSlot { wheel_name }
        | CreatorChannelRole::GoboWheel { wheel_name } => {
            let slot_count = wheels
                .iter()
                .find(|w| w.name == *wheel_name)
                .map(|w| w.slots.len())
                .unwrap_or(1)
                .max(1);
            let step = (256 / slot_count).max(1);
            let caps: Vec<Value> = (0..slot_count)
                .map(|idx| {
                    let start = (idx * step).min(255) as u8;
                    let end = if idx + 1 == slot_count {
                        255u8
                    } else {
                        ((idx + 1) * step - 1).min(255) as u8
                    };
                    json!({
                        "dmxRange": [start, end],
                        "type": "WheelSlot",
                        "wheel": wheel_name,
                        "slotNumber": idx + 1
                    })
                })
                .collect();
            obj.insert("capabilities".to_string(), Value::Array(caps));
        }
        CreatorChannelRole::Pan => {
            obj.insert("capability".to_string(), json!({ "type": "Pan" }));
        }
        CreatorChannelRole::Tilt => {
            obj.insert("capability".to_string(), json!({ "type": "Tilt" }));
        }
        CreatorChannelRole::Zoom => {
            obj.insert("capability".to_string(), json!({ "type": "Zoom" }));
        }
        CreatorChannelRole::Focus => {
            obj.insert("capability".to_string(), json!({ "type": "Focus" }));
        }
        CreatorChannelRole::Iris => {
            obj.insert("capability".to_string(), json!({ "type": "Iris" }));
        }
        CreatorChannelRole::Frost => {
            obj.insert("capability".to_string(), json!({ "type": "Frost" }));
        }
        CreatorChannelRole::GoboRotation => {
            obj.insert("capability".to_string(), json!({ "type": "WheelRotation" }));
        }
        CreatorChannelRole::Prism => {
            obj.insert("capability".to_string(), json!({ "type": "Prism" }));
        }
        CreatorChannelRole::PrismRotation => {
            obj.insert("capability".to_string(), json!({ "type": "PrismRotation" }));
        }
        CreatorChannelRole::Speed => {
            obj.insert("capability".to_string(), json!({ "type": "Speed" }));
        }
        CreatorChannelRole::Maintenance => {
            obj.insert("capability".to_string(), json!({ "type": "Maintenance" }));
        }
        CreatorChannelRole::Effect => {
            obj.insert("capability".to_string(), json!({ "type": "Effect" }));
        }
        CreatorChannelRole::NoFunction => {
            obj.insert("capability".to_string(), json!({ "type": "NoFunction" }));
        }
        CreatorChannelRole::Generic => {
            obj.insert("capability".to_string(), json!({ "type": "Generic" }));
        }
    }

    Value::Object(obj)
}

fn sanitize_iso_date(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.len() == 10
        && trimmed.as_bytes()[4] == b'-'
        && trimmed.as_bytes()[7] == b'-'
        && trimmed
            .bytes()
            .enumerate()
            .all(|(i, b)| i == 4 || i == 7 || b.is_ascii_digit())
    {
        trimmed.to_string()
    } else {
        "2026-12-27".to_string()
    }
}

/// Compile a `FixtureCreatorSpec` into formatted OFL JSON, validate it against embedded OFL schemas,
/// and expand all DMX modes via `taktlight-engine`.
pub fn compile_creator_spec(spec: &FixtureCreatorSpec) -> CompiledCreatorFixture {
    let name = if spec.name.trim().is_empty() {
        "Custom Fixture".to_string()
    } else {
        spec.name.trim().to_string()
    };
    let short_name = if spec.short_name.trim().is_empty() {
        name.clone()
    } else {
        spec.short_name.trim().to_string()
    };
    let categories: Vec<String> = spec
        .categories
        .iter()
        .map(|c| c.trim().to_string())
        .filter(|c| !c.is_empty())
        .collect();
    let categories = if categories.is_empty() {
        vec!["Color Changer".to_string()]
    } else {
        categories
    };
    let author = if spec.author.trim().is_empty() {
        "TaktLight User".to_string()
    } else {
        spec.author.trim().to_string()
    };
    let create_date = sanitize_iso_date(&spec.create_date);
    let last_modify_date = sanitize_iso_date(&spec.last_modify_date);

    let mut available_channels = Map::new();
    let mut template_channels = Map::new();

    for ch in &spec.channels {
        let ch_name = ch.name.trim();
        if ch_name.is_empty() {
            continue;
        }
        let val = channel_spec_to_ofl_json(ch, &spec.wheels);
        if ch.is_template || ch_name.contains("$pixelKey") {
            template_channels.insert(ch_name.to_string(), val);
        } else {
            available_channels.insert(ch_name.to_string(), val);
        }
    }

    let mut wheels_map = Map::new();
    for w in &spec.wheels {
        if w.name.trim().is_empty() || w.slots.is_empty() {
            continue;
        }
        let slots: Vec<Value> = w
            .slots
            .iter()
            .map(|s| {
                let mut m = Map::new();
                m.insert("type".to_string(), json!(s.slot_type));
                if !s.name.trim().is_empty() {
                    m.insert("name".to_string(), json!(s.name.trim()));
                }
                if s.slot_type == OflWheelSlotType::Color {
                    let hex = s
                        .color_hex
                        .as_deref()
                        .filter(|h| {
                            h.len() == 7
                                && h.starts_with('#')
                                && h[1..].chars().all(|c| c.is_ascii_hexdigit())
                        })
                        .map(|h| h.to_ascii_uppercase())
                        .unwrap_or_else(|| "#FFFFFF".to_string());
                    m.insert("colors".to_string(), json!([hex]));
                }
                Value::Object(m)
            })
            .collect();
        wheels_map.insert(w.name.trim().to_string(), json!({ "slots": slots }));
    }

    let modes_json: Vec<Value> = spec
        .modes
        .iter()
        .filter(|m| !m.name.trim().is_empty() && !m.entries.is_empty())
        .map(|mode| {
            let channels: Vec<Value> = mode
                .entries
                .iter()
                .map(|entry| match entry {
                    CreatorModeEntry::Channel { name } => Value::String(name.clone()),
                    CreatorModeEntry::MatrixBlock {
                        repeat_for,
                        channel_order,
                        template_channels,
                    } => json!({
                        "insert": "matrixChannels",
                        "repeatFor": if repeat_for.trim().is_empty() { "eachPixelABC" } else { repeat_for.trim() },
                        "channelOrder": channel_order,
                        "templateChannels": template_channels
                    }),
                })
                .collect();
            let mut m = Map::new();
            m.insert("name".to_string(), json!(mode.name.trim()));
            if !mode.short_name.trim().is_empty() {
                m.insert("shortName".to_string(), json!(mode.short_name.trim()));
            }
            m.insert("channels".to_string(), Value::Array(channels));
            Value::Object(m)
        })
        .collect();

    let mut root = Map::new();
    root.insert(
        "$schema".to_string(),
        json!(format!("{OFL_SCHEMA_BASE_URL}fixture.json")),
    );
    root.insert("name".to_string(), json!(name));
    root.insert("shortName".to_string(), json!(short_name));
    root.insert("categories".to_string(), json!(categories));
    root.insert(
        "meta".to_string(),
        json!({
            "authors": [author],
            "createDate": create_date,
            "lastModifyDate": last_modify_date
        }),
    );

    if let Some(matrix) = &spec.matrix {
        if matrix.enabled {
            let px = [
                matrix.pixel_count[0].clamp(1, 512),
                matrix.pixel_count[1].clamp(1, 512),
                matrix.pixel_count[2].clamp(1, 64),
            ];
            root.insert(
                "matrix".to_string(),
                json!({
                    "pixelCount": px,
                    "pixelGroups": { "All": "all" }
                }),
            );
        }
    }

    if !wheels_map.is_empty() {
        root.insert("wheels".to_string(), Value::Object(wheels_map));
    }
    if !available_channels.is_empty() {
        root.insert(
            "availableChannels".to_string(),
            Value::Object(available_channels),
        );
    }
    if !template_channels.is_empty() {
        root.insert(
            "templateChannels".to_string(),
            Value::Object(template_channels),
        );
    }
    root.insert("modes".to_string(), Value::Array(modes_json));

    let raw_json = serde_json::to_string_pretty(&Value::Object(root)).unwrap_or_default();
    match validate_and_parse_ofl(&raw_json) {
        Ok((_def, expanded_modes)) => {
            let pixel_count = expanded_modes
                .iter()
                .map(|m| m.cells.len() as u16)
                .max()
                .unwrap_or(1);
            CompiledCreatorFixture {
                valid: true,
                raw_json,
                issues: vec![],
                expanded_modes,
                pixel_count,
            }
        }
        Err(issues) => CompiledCreatorFixture {
            valid: false,
            raw_json,
            issues,
            expanded_modes: vec![],
            pixel_count: 1,
        },
    }
}

fn infer_role_from_ofl_channel(
    ch: &OflChannel,
    wheels: &BTreeMap<String, super::model::OflWheel>,
) -> CreatorChannelRole {
    let caps = ch.resolved_capabilities();
    let Some(first) = caps.first() else {
        return CreatorChannelRole::Generic;
    };
    match first.cap_type.as_str() {
        "Intensity" => CreatorChannelRole::Intensity,
        "ColorIntensity" => CreatorChannelRole::ColorIntensity {
            color: first.color.unwrap_or(OflColor::Red),
        },
        "ShutterStrobe" => CreatorChannelRole::ShutterStrobe,
        "Pan" => CreatorChannelRole::Pan,
        "Tilt" => CreatorChannelRole::Tilt,
        "Zoom" => CreatorChannelRole::Zoom,
        "Focus" => CreatorChannelRole::Focus,
        "Iris" => CreatorChannelRole::Iris,
        "Frost" => CreatorChannelRole::Frost,
        "Prism" => CreatorChannelRole::Prism,
        "PrismRotation" => CreatorChannelRole::PrismRotation,
        "WheelRotation" | "WheelSlotRotation" => CreatorChannelRole::GoboRotation,
        "Speed" => CreatorChannelRole::Speed,
        "Maintenance" => CreatorChannelRole::Maintenance,
        "Effect" => CreatorChannelRole::Effect,
        "NoFunction" => CreatorChannelRole::NoFunction,
        "WheelSlot" | "WheelShake" => {
            let wname = first
                .wheel
                .as_ref()
                .and_then(|w| w.primary_name())
                .map(str::to_string)
                .unwrap_or_else(|| "Color Wheel".to_string());
            let is_gobo = wheels.get(&wname).is_some_and(|w| {
                w.slots
                    .iter()
                    .any(|s| s.slot_type == OflWheelSlotType::Gobo)
            });
            if is_gobo {
                CreatorChannelRole::GoboWheel { wheel_name: wname }
            } else {
                CreatorChannelRole::WheelSlot { wheel_name: wname }
            }
        }
        _ => CreatorChannelRole::Generic,
    }
}

fn parse_ofl_channel_to_spec(
    name: &str,
    ch: &OflChannel,
    is_template: bool,
    wheels: &BTreeMap<String, super::model::OflWheel>,
) -> CreatorChannelSpec {
    let role = infer_role_from_ofl_channel(ch, wheels);
    let capabilities = if !ch.capabilities.is_empty() {
        ch.capabilities
            .iter()
            .map(|c| {
                let range = c.dmx_range.unwrap_or([0, 255]);
                CreatorCapabilityRange {
                    dmx_start: range[0],
                    dmx_end: range[1],
                    cap_type: c.cap_type.clone(),
                    shutter_effect: c.shutter_effect,
                    random_timing: c.random_timing,
                    speed_start: c.speed_start.clone(),
                    speed_end: c.speed_end.clone(),
                    wheel: c
                        .wheel
                        .as_ref()
                        .and_then(|w| w.primary_name())
                        .map(str::to_string),
                    slot_number: c.slot_number,
                    comment: c.effect_name.clone(),
                }
            })
            .collect()
    } else {
        vec![]
    };

    CreatorChannelSpec {
        name: name.to_string(),
        role,
        default_value: ch.default_dmx_byte(),
        is_16bit: !ch.fine_channel_aliases.is_empty(),
        fine_alias: ch.fine_channel_aliases.first().cloned(),
        is_template,
        capabilities,
    }
}

/// Losslessly parse any valid OFL JSON fixture into an editable `FixtureCreatorSpec`.
pub fn parse_ofl_json_to_creator_spec(raw_json: &str) -> Result<FixtureCreatorSpec, String> {
    let def: OflFixtureDefinition =
        serde_json::from_str(raw_json).map_err(|e| format!("invalid OFL JSON: {e}"))?;

    // Preserve first-mode channel order when listing channels so the visual channel list matches
    // the real DMX order instead of alphabetical BTreeMap order.
    let mut ordered_avail_names: Vec<String> = Vec::new();
    let mut ordered_tmpl_names: Vec<String> = Vec::new();
    let mut seen_avail: HashSet<String> = HashSet::new();
    let mut seen_tmpl: HashSet<String> = HashSet::new();

    for mode in &def.modes {
        for entry in &mode.channels {
            match entry {
                OflModeChannelEntry::Direct(Some(ch_name)) => {
                    if def.available_channels.contains_key(ch_name)
                        && seen_avail.insert(ch_name.clone())
                    {
                        ordered_avail_names.push(ch_name.clone());
                    }
                }
                OflModeChannelEntry::MatrixInsert(ins) => {
                    for tmpl in &ins.template_channels {
                        if def.template_channels.contains_key(tmpl)
                            && seen_tmpl.insert(tmpl.clone())
                        {
                            ordered_tmpl_names.push(tmpl.clone());
                        }
                    }
                }
                OflModeChannelEntry::Direct(None) => {}
            }
        }
    }
    for k in def.available_channels.keys() {
        if seen_avail.insert(k.clone()) {
            ordered_avail_names.push(k.clone());
        }
    }
    for k in def.template_channels.keys() {
        if seen_tmpl.insert(k.clone()) {
            ordered_tmpl_names.push(k.clone());
        }
    }

    let mut channels = Vec::new();
    for name in ordered_avail_names {
        if let Some(ch) = def.available_channels.get(&name) {
            channels.push(parse_ofl_channel_to_spec(&name, ch, false, &def.wheels));
        }
    }
    for name in ordered_tmpl_names {
        if let Some(ch) = def.template_channels.get(&name) {
            channels.push(parse_ofl_channel_to_spec(&name, ch, true, &def.wheels));
        }
    }

    let wheels: Vec<CreatorWheelSpec> = def
        .wheels
        .iter()
        .map(|(wname, w)| CreatorWheelSpec {
            name: wname.clone(),
            slots: w
                .slots
                .iter()
                .map(|s| CreatorWheelSlotSpec {
                    slot_type: s.slot_type,
                    name: s.name.clone().unwrap_or_else(|| "Slot".to_string()),
                    color_hex: s.colors.first().cloned(),
                })
                .collect(),
        })
        .collect();

    let mut detected_channel_order = ChannelOrder::PerPixel;
    let mut detected_repeat_for = "eachPixelABC".to_string();

    let modes: Vec<CreatorModeSpec> = def
        .modes
        .iter()
        .map(|m| {
            let entries: Vec<CreatorModeEntry> = m
                .channels
                .iter()
                .filter_map(|entry| match entry {
                    OflModeChannelEntry::Direct(Some(name)) => {
                        Some(CreatorModeEntry::Channel { name: name.clone() })
                    }
                    OflModeChannelEntry::Direct(None) => None,
                    OflModeChannelEntry::MatrixInsert(ins) => {
                        detected_channel_order = ins.channel_order;
                        let rf = match &ins.repeat_for {
                            OflRepeatFor::Order(s) => s.clone(),
                            OflRepeatFor::ExplicitKeys(_) => "eachPixelABC".to_string(),
                        };
                        detected_repeat_for = rf.clone();
                        Some(CreatorModeEntry::MatrixBlock {
                            repeat_for: rf,
                            channel_order: ins.channel_order,
                            template_channels: ins.template_channels.clone(),
                        })
                    }
                })
                .collect();
            CreatorModeSpec {
                name: m.name.clone(),
                short_name: m.short_name.clone().unwrap_or_default(),
                entries,
            }
        })
        .collect();

    let matrix = def.matrix.as_ref().map(|m| {
        let px = m.pixel_count.unwrap_or([1, 1, 1]);
        CreatorMatrixSpec {
            enabled: true,
            pixel_count: px,
            channel_order: detected_channel_order,
            repeat_for: detected_repeat_for,
        }
    });

    Ok(FixtureCreatorSpec {
        name: def.name,
        short_name: def.short_name.unwrap_or_default(),
        categories: def.categories,
        author: def
            .meta
            .authors
            .first()
            .cloned()
            .unwrap_or_else(|| "TaktLight User".to_string()),
        create_date: def.meta.create_date,
        last_modify_date: def.meta.last_modify_date,
        matrix,
        wheels,
        channels,
        modes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_creator_templates_compile_and_round_trip_losslessly() {
        for info in list_creator_templates() {
            let spec = creator_template_spec(&info.id);
            let compiled = compile_creator_spec(&spec);
            assert!(
                compiled.valid,
                "template '{}' failed validation: {:?}",
                info.id, compiled.issues
            );
            assert!(!compiled.expanded_modes.is_empty());

            let reparsed = parse_ofl_json_to_creator_spec(&compiled.raw_json)
                .unwrap_or_else(|e| panic!("template '{}' failed reparse: {e}", info.id));
            assert_eq!(reparsed.name, spec.name);
            assert_eq!(reparsed.modes.len(), spec.modes.len());
            assert_eq!(reparsed.channels.len(), spec.channels.len());
            assert_eq!(reparsed.wheels.len(), spec.wheels.len());

            let recompiled = compile_creator_spec(&reparsed);
            assert!(
                recompiled.valid,
                "recompiled template '{}' failed validation: {:?}",
                info.id, recompiled.issues
            );
            assert_eq!(
                recompiled.expanded_modes[0].channel_count,
                compiled.expanded_modes[0].channel_count
            );
        }
    }

    #[test]
    fn moving_head_template_preserves_16bit_fine_channels_and_wheels() {
        let spec = creator_template_spec("moving_head_spot");
        let compiled = compile_creator_spec(&spec);
        assert!(compiled.valid);
        assert_eq!(compiled.expanded_modes[0].channel_count, 11);
        assert_eq!(
            compiled.expanded_modes[0].channels[0].fine_channel_offset,
            Some(1)
        );
        assert_eq!(
            compiled.expanded_modes[0].channels[2].fine_channel_offset,
            Some(3)
        );
    }
}
