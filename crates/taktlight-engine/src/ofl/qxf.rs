//! On-the-fly QLC+ (`.qxf`, Apache-2.0 format) XML -> Open Fixture Library (OFL) `.json` converter.
//!
//! Converts QLC+ fixture definitions into schema-valid OFL JSON in milliseconds with full support
//! for 8-bit/16-bit channels (`Byte="0"` / `Byte="1"`), presets, color wheels, shutter/strobe
//! capabilities, optical/moving-head traits, and multi-head pixel bars.

use std::collections::{BTreeMap, HashMap};

use quick_xml::events::Event;
use quick_xml::Reader;
use serde_json::{json, Map, Value};

use super::library::validate_and_parse_ofl;
use super::model::{OflFixtureDefinition, OflShutterEffect};
use super::validator::OFL_SCHEMA_BASE_URL;

#[derive(Debug, Clone, Default)]
struct QxfCapability {
    min: u8,
    max: u8,
    preset: Option<String>,
    res1: Option<String>,
    label: String,
}

#[derive(Debug, Clone, Default)]
struct QxfChannel {
    name: String,
    preset: Option<String>,
    default_value: Option<u8>,
    group: String,
    group_byte: u8,
    colour: Option<String>,
    capabilities: Vec<QxfCapability>,
}

#[derive(Debug, Clone, Default)]
struct QxfMode {
    name: String,
    channels: Vec<(usize, String)>,
    heads: Vec<Vec<usize>>,
}

#[derive(Debug, Clone, Default)]
struct QxfParsed {
    author: String,
    manufacturer: String,
    model: String,
    fixture_type: String,
    channels: Vec<QxfChannel>,
    modes: Vec<QxfMode>,
}

#[derive(Debug, Clone)]
pub struct ConvertedQxfFixture {
    pub manufacturer: String,
    pub model: String,
    pub raw_json: String,
    pub definition: OflFixtureDefinition,
}

fn map_qxf_type_to_categories(raw_type: &str) -> Vec<String> {
    let lower = raw_type.trim().to_ascii_lowercase();
    let cat = match lower.as_str() {
        "moving head" => "Moving Head",
        "color changer" | "colour changer" => "Color Changer",
        "dimmer" => "Dimmer",
        "strobe" => "Strobe",
        "smoke" | "hazer" => "Smoke",
        "scanner" => "Scanner",
        "laser" => "Laser",
        "flower" => "Flower",
        "led bar (beams)" | "led bar (pixels)" | "pixel bar" => "Pixel Bar",
        "blinder" => "Blinder",
        "fan" => "Fan",
        "effect" => "Effect",
        _ => "Other",
    };
    vec![cat.to_string()]
}

fn normalize_hex_color(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.len() == 7
        && trimmed.starts_with('#')
        && trimmed[1..].chars().all(|c| c.is_ascii_hexdigit())
    {
        Some(trimmed.to_ascii_uppercase())
    } else if trimmed.len() == 6 && trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
        Some(format!("#{}", trimmed.to_ascii_uppercase()))
    } else {
        None
    }
}

fn map_qxf_colour_to_ofl(raw: &str) -> Option<&'static str> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "red" => Some("Red"),
        "green" => Some("Green"),
        "blue" => Some("Blue"),
        "cyan" => Some("Cyan"),
        "magenta" => Some("Magenta"),
        "yellow" => Some("Yellow"),
        "amber" => Some("Amber"),
        "white" => Some("White"),
        "warm white" | "warmwhite" => Some("Warm White"),
        "cold white" | "cool white" | "coldwhite" => Some("Cold White"),
        "uv" | "ultraviolet" => Some("UV"),
        "lime" => Some("Lime"),
        "indigo" => Some("Indigo"),
        _ => None,
    }
}

fn infer_from_preset(preset: &str) -> Option<(&'static str, Option<&'static str>, bool)> {
    // Returns (ofl_cap_type, optional_color, is_fine)
    match preset.trim() {
        "IntensityMasterDimmer" | "IntensityDimmer" => Some(("Intensity", None, false)),
        "IntensityMasterDimmerFine" | "IntensityDimmerFine" => Some(("Intensity", None, true)),
        "IntensityRed" => Some(("ColorIntensity", Some("Red"), false)),
        "IntensityRedFine" => Some(("ColorIntensity", Some("Red"), true)),
        "IntensityGreen" => Some(("ColorIntensity", Some("Green"), false)),
        "IntensityGreenFine" => Some(("ColorIntensity", Some("Green"), true)),
        "IntensityBlue" => Some(("ColorIntensity", Some("Blue"), false)),
        "IntensityBlueFine" => Some(("ColorIntensity", Some("Blue"), true)),
        "IntensityWhite" => Some(("ColorIntensity", Some("White"), false)),
        "IntensityWhiteFine" => Some(("ColorIntensity", Some("White"), true)),
        "IntensityAmber" => Some(("ColorIntensity", Some("Amber"), false)),
        "IntensityAmberFine" => Some(("ColorIntensity", Some("Amber"), true)),
        "IntensityUV" => Some(("ColorIntensity", Some("UV"), false)),
        "IntensityUVFine" => Some(("ColorIntensity", Some("UV"), true)),
        "IntensityLime" => Some(("ColorIntensity", Some("Lime"), false)),
        "IntensityCyan" => Some(("ColorIntensity", Some("Cyan"), false)),
        "IntensityMagenta" => Some(("ColorIntensity", Some("Magenta"), false)),
        "IntensityYellow" => Some(("ColorIntensity", Some("Yellow"), false)),
        "PositionPan" => Some(("Pan", None, false)),
        "PositionPanFine" => Some(("Pan", None, true)),
        "PositionTilt" => Some(("Tilt", None, false)),
        "PositionTiltFine" => Some(("Tilt", None, true)),
        "ShutterStrobeSlowFast" | "ShutterStrobeFastSlow" | "ShutterOpen" | "ShutterClose" => {
            Some(("ShutterStrobe", None, false))
        }
        "BeamZoomSmallBig" | "BeamZoomBigSmall" => Some(("Zoom", None, false)),
        "BeamFocusNearFar" | "BeamFocusFarNear" => Some(("Focus", None, false)),
        "BeamIrisMinMax" | "BeamIrisMaxMin" => Some(("Iris", None, false)),
        "BeamFrost" => Some(("Frost", None, false)),
        "PrismRotationSlowFast" | "PrismRotationFastSlow" => Some(("PrismRotation", None, false)),
        "ColorWheel" | "ColorMacro" => Some(("WheelSlot", None, false)),
        "GoboWheel" | "GoboMacro" => Some(("WheelSlot", None, false)),
        "GoboRotationSlowFast" | "GoboRotationFastSlow" => Some(("WheelRotation", None, false)),
        "SpeedPanTiltSlowFast" | "SpeedPanTiltFastSlow" => Some(("Speed", None, false)),
        "NoFunction" => Some(("NoFunction", None, false)),
        _ => None,
    }
}

fn infer_shutter_effect(label: &str, preset: Option<&str>) -> OflShutterEffect {
    let p = preset.unwrap_or("").to_ascii_lowercase();
    let l = label.to_ascii_lowercase();
    if p.contains("close")
        || l.contains("blackout")
        || l.contains("closed")
        || l.contains("close")
        || l == "off"
    {
        OflShutterEffect::Closed
    } else if p.contains("open") || l.contains("open") || l == "on" || l.contains("no strobe") {
        OflShutterEffect::Open
    } else if l.contains("pulse") {
        OflShutterEffect::Pulse
    } else if l.contains("lightning") {
        OflShutterEffect::Lightning
    } else if l.contains("burst") {
        OflShutterEffect::Burst
    } else {
        OflShutterEffect::Strobe
    }
}

fn parse_qxf_xml(xml: &str) -> Result<QxfParsed, String> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);

    let mut parsed = QxfParsed::default();
    let mut buf = Vec::new();
    let mut stack: Vec<String> = Vec::new();

    let mut cur_channel: Option<QxfChannel> = None;
    let mut cur_cap: Option<QxfCapability> = None;
    let mut cur_mode: Option<QxfMode> = None;
    let mut cur_mode_ch_num: Option<usize> = None;
    let mut cur_head: Option<Vec<usize>> = None;

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let tag = String::from_utf8_lossy(e.name().as_ref()).to_string();
                match tag.as_str() {
                    "Channel" if stack.last().map(String::as_str) == Some("FixtureDefinition") => {
                        let mut ch = QxfChannel::default();
                        for attr in e.attributes().flatten() {
                            let k = String::from_utf8_lossy(attr.key.as_ref());
                            let v = attr.unescape_value().unwrap_or_default().to_string();
                            match k.as_ref() {
                                "Name" => ch.name = v,
                                "Preset" => ch.preset = Some(v),
                                "Default" => ch.default_value = v.parse::<u8>().ok(),
                                _ => {}
                            }
                        }
                        cur_channel = Some(ch);
                    }
                    "Group" if cur_channel.is_some() => {
                        if let Some(ch) = cur_channel.as_mut() {
                            for attr in e.attributes().flatten() {
                                if attr.key.as_ref() == b"Byte" {
                                    let v = attr.unescape_value().unwrap_or_default();
                                    ch.group_byte = v.parse::<u8>().unwrap_or(0);
                                }
                            }
                        }
                    }
                    "Capability" if cur_channel.is_some() => {
                        let mut cap = QxfCapability::default();
                        for attr in e.attributes().flatten() {
                            let k = String::from_utf8_lossy(attr.key.as_ref());
                            let v = attr.unescape_value().unwrap_or_default().to_string();
                            match k.as_ref() {
                                "Min" => cap.min = v.parse::<u8>().unwrap_or(0),
                                "Max" => cap.max = v.parse::<u8>().unwrap_or(255),
                                "Preset" => cap.preset = Some(v),
                                "Res1" | "Color" => {
                                    if cap.res1.is_none() {
                                        cap.res1 = Some(v);
                                    }
                                }
                                _ => {}
                            }
                        }
                        cur_cap = Some(cap);
                    }
                    "Mode" => {
                        let mut mode = QxfMode::default();
                        for attr in e.attributes().flatten() {
                            if attr.key.as_ref() == b"Name" {
                                mode.name = attr.unescape_value().unwrap_or_default().to_string();
                            }
                        }
                        cur_mode = Some(mode);
                    }
                    "Channel" if stack.last().map(String::as_str) == Some("Mode") => {
                        let mut num = 0usize;
                        for attr in e.attributes().flatten() {
                            if attr.key.as_ref() == b"Number" {
                                num = attr
                                    .unescape_value()
                                    .unwrap_or_default()
                                    .parse::<usize>()
                                    .unwrap_or(0);
                            }
                        }
                        cur_mode_ch_num = Some(num);
                    }
                    "Head" if cur_mode.is_some() => {
                        cur_head = Some(Vec::new());
                    }
                    _ => {}
                }
                stack.push(tag);
            }
            Ok(Event::Empty(e)) => {
                let tag = String::from_utf8_lossy(e.name().as_ref()).to_string();
                if tag == "Channel" && stack.last().map(String::as_str) == Some("FixtureDefinition")
                {
                    let mut ch = QxfChannel::default();
                    for attr in e.attributes().flatten() {
                        let k = String::from_utf8_lossy(attr.key.as_ref());
                        let v = attr.unescape_value().unwrap_or_default().to_string();
                        match k.as_ref() {
                            "Name" => ch.name = v,
                            "Preset" => ch.preset = Some(v),
                            "Default" => ch.default_value = v.parse::<u8>().ok(),
                            _ => {}
                        }
                    }
                    if !ch.name.is_empty() {
                        parsed.channels.push(ch);
                    }
                } else if tag == "Capability" && cur_channel.is_some() {
                    let mut cap = QxfCapability::default();
                    for attr in e.attributes().flatten() {
                        let k = String::from_utf8_lossy(attr.key.as_ref());
                        let v = attr.unescape_value().unwrap_or_default().to_string();
                        match k.as_ref() {
                            "Min" => cap.min = v.parse::<u8>().unwrap_or(0),
                            "Max" => cap.max = v.parse::<u8>().unwrap_or(255),
                            "Preset" => cap.preset = Some(v),
                            "Res1" | "Color" => {
                                if cap.res1.is_none() {
                                    cap.res1 = Some(v);
                                }
                            }
                            _ => {}
                        }
                    }
                    if let Some(ch) = cur_channel.as_mut() {
                        ch.capabilities.push(cap);
                    }
                }
            }
            Ok(Event::Text(e)) => {
                let text = e.unescape().unwrap_or_default().trim().to_string();
                if text.is_empty() {
                    buf.clear();
                    continue;
                }
                let parent = stack.last().map(String::as_str).unwrap_or("");
                let grandparent = if stack.len() >= 2 {
                    stack[stack.len() - 2].as_str()
                } else {
                    ""
                };
                match (grandparent, parent) {
                    ("Creator", "Author") => parsed.author = text,
                    ("FixtureDefinition", "Manufacturer") => parsed.manufacturer = text,
                    ("FixtureDefinition", "Model") => parsed.model = text,
                    ("FixtureDefinition", "Type") => parsed.fixture_type = text,
                    ("Channel", "Group") => {
                        if let Some(ch) = cur_channel.as_mut() {
                            ch.group = text;
                        }
                    }
                    ("Channel", "Colour") => {
                        if let Some(ch) = cur_channel.as_mut() {
                            ch.colour = Some(text);
                        }
                    }
                    (_, "Capability") => {
                        if let Some(cap) = cur_cap.as_mut() {
                            cap.label = text;
                        }
                    }
                    ("Mode", "Channel") => {
                        if let (Some(mode), Some(num)) = (cur_mode.as_mut(), cur_mode_ch_num) {
                            mode.channels.push((num, text));
                        }
                    }
                    ("Head", "Channel") => {
                        if let Some(head) = cur_head.as_mut() {
                            if let Ok(idx) = text.parse::<usize>() {
                                head.push(idx);
                            }
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::End(e)) => {
                let tag = String::from_utf8_lossy(e.name().as_ref()).to_string();
                match tag.as_str() {
                    "Capability" => {
                        if let (Some(ch), Some(cap)) = (cur_channel.as_mut(), cur_cap.take()) {
                            ch.capabilities.push(cap);
                        }
                    }
                    "Channel" if cur_mode_ch_num.is_some() => {
                        cur_mode_ch_num = None;
                    }
                    "Channel" if cur_channel.is_some() && stack.len() <= 2 => {
                        if let Some(ch) = cur_channel.take() {
                            if !ch.name.is_empty() {
                                parsed.channels.push(ch);
                            }
                        }
                    }
                    "Head" => {
                        if let (Some(mode), Some(head)) = (cur_mode.as_mut(), cur_head.take()) {
                            if !head.is_empty() {
                                mode.heads.push(head);
                            }
                        }
                    }
                    "Mode" => {
                        if let Some(mut mode) = cur_mode.take() {
                            mode.channels.sort_by_key(|(idx, _)| *idx);
                            if !mode.name.is_empty() && !mode.channels.is_empty() {
                                parsed.modes.push(mode);
                            }
                        }
                    }
                    _ => {}
                }
                stack.pop();
            }
            Ok(Event::Eof) => break,
            Err(err) => {
                return Err(format!(
                    "QXF XML parse error at position {}: {err}",
                    reader.buffer_position()
                ))
            }
            _ => {}
        }
        buf.clear();
    }

    if parsed.model.trim().is_empty() {
        return Err("QXF fixture missing <Model> element".to_string());
    }
    if parsed.modes.is_empty() {
        return Err(format!(
            "QXF fixture '{}' has no usable <Mode> entries",
            parsed.model
        ));
    }
    Ok(parsed)
}

fn infer_channel_is_fine(ch: &QxfChannel) -> bool {
    if ch.group_byte == 1 {
        return true;
    }
    if let Some(preset) = ch.preset.as_deref() {
        if let Some((_, _, true)) = infer_from_preset(preset) {
            return true;
        }
    }
    let lower = ch.name.to_ascii_lowercase();
    lower.ends_with(" fine") || lower.ends_with(" 16bit") || lower.ends_with(" lsb")
}

fn find_coarse_parent_name(fine_ch: &QxfChannel, all_channels: &[QxfChannel]) -> Option<String> {
    let fine_lower = fine_ch.name.to_ascii_lowercase();
    for suffix in [" fine", " 16bit", " lsb", "_fine", "-fine"] {
        if let Some(base) = fine_lower.strip_suffix(suffix) {
            let trimmed = base.trim();
            if let Some(parent) = all_channels
                .iter()
                .find(|c| !infer_channel_is_fine(c) && c.name.to_ascii_lowercase() == trimmed)
            {
                return Some(parent.name.clone());
            }
        }
    }
    // Fallback: match by group (Pan / Tilt / Intensity) if unique coarse exists
    let group_lower = fine_ch.group.to_ascii_lowercase();
    if matches!(group_lower.as_str(), "pan" | "tilt") {
        let coarse_matches: Vec<&QxfChannel> = all_channels
            .iter()
            .filter(|c| !infer_channel_is_fine(c) && c.group.eq_ignore_ascii_case(&fine_ch.group))
            .collect();
        if coarse_matches.len() == 1 {
            return Some(coarse_matches[0].name.clone());
        }
    }
    None
}

fn normalize_contiguous_caps(mut caps: Vec<(u8, u8, Value)>) -> Vec<Value> {
    caps.sort_by_key(|(s, e, _)| (*s, *e));
    let mut out: Vec<Value> = Vec::new();
    let mut cursor: u16 = 0;

    for (start, end, mut val) in caps {
        let s = start.min(end) as u16;
        let e = start.max(end) as u16;
        let clamped_s = s.max(cursor);
        if clamped_s > e {
            continue;
        }
        if clamped_s > cursor {
            out.push(json!({
                "dmxRange": [cursor as u8, (clamped_s - 1) as u8],
                "type": "NoFunction"
            }));
        }
        if let Some(obj) = val.as_object_mut() {
            obj.insert("dmxRange".to_string(), json!([clamped_s as u8, e as u8]));
        }
        out.push(val);
        cursor = e + 1;
        if cursor > 255 {
            break;
        }
    }

    if cursor <= 255 {
        out.push(json!({
            "dmxRange": [cursor as u8, 255u8],
            "type": "NoFunction"
        }));
    }

    out
}

fn build_ofl_channel_json(
    ch: &QxfChannel,
    fine_aliases: &[String],
    wheels: &mut BTreeMap<String, Value>,
) -> Value {
    let mut obj = Map::new();
    obj.insert(
        "defaultValue".to_string(),
        json!(ch.default_value.unwrap_or(0)),
    );
    if !fine_aliases.is_empty() {
        obj.insert("fineChannelAliases".to_string(), json!(fine_aliases));
    }

    // Check preset first
    let preset_hint = ch.preset.as_deref().and_then(infer_from_preset);
    let group_lower = ch.group.trim().to_ascii_lowercase();
    let name_lower = ch.name.to_ascii_lowercase();

    // Determine primary single-capability type if unambiguous
    if let Some((cap_type, color, _)) = preset_hint {
        if cap_type == "ColorIntensity" {
            if let Some(col) = color {
                obj.insert(
                    "capability".to_string(),
                    json!({ "type": "ColorIntensity", "color": col }),
                );
                return Value::Object(obj);
            }
        } else if matches!(
            cap_type,
            "Intensity"
                | "Pan"
                | "Tilt"
                | "Zoom"
                | "Focus"
                | "Iris"
                | "Frost"
                | "Speed"
                | "NoFunction"
        ) && ch.capabilities.len() <= 1
        {
            obj.insert("capability".to_string(), json!({ "type": cap_type }));
            return Value::Object(obj);
        }
    }

    // ColorIntensity via <Group>Intensity</Group> + <Colour>Red</Colour>
    if group_lower == "intensity" {
        if let Some(col_raw) = ch.colour.as_deref() {
            if let Some(ofl_col) = map_qxf_colour_to_ofl(col_raw) {
                obj.insert(
                    "capability".to_string(),
                    json!({ "type": "ColorIntensity", "color": ofl_col }),
                );
                return Value::Object(obj);
            }
        }
        if ch.capabilities.len() <= 1 {
            obj.insert("capability".to_string(), json!({ "type": "Intensity" }));
            return Value::Object(obj);
        }
    }

    if group_lower == "pan" && ch.capabilities.len() <= 1 {
        obj.insert("capability".to_string(), json!({ "type": "Pan" }));
        return Value::Object(obj);
    }
    if group_lower == "tilt" && ch.capabilities.len() <= 1 {
        obj.insert("capability".to_string(), json!({ "type": "Tilt" }));
        return Value::Object(obj);
    }

    // Color Wheel detection (Colour group with hex-colored capabilities)
    let is_color_wheel = group_lower == "colour"
        && ch
            .capabilities
            .iter()
            .any(|c| c.res1.as_deref().and_then(normalize_hex_color).is_some());
    if is_color_wheel {
        let wheel_name = ch.name.clone();
        let mut slots: Vec<Value> = Vec::new();
        let mut ranges: Vec<(u8, u8, Value)> = Vec::new();

        for cap in &ch.capabilities {
            let label = if cap.label.trim().is_empty() {
                format!("Slot {}", slots.len() + 1)
            } else {
                cap.label.trim().to_string()
            };
            let is_open = label.to_ascii_lowercase().contains("open")
                || label.to_ascii_lowercase() == "white";
            let hex = cap.res1.as_deref().and_then(normalize_hex_color);

            if is_open && hex.is_none() {
                slots.push(json!({ "type": "Open", "name": label }));
            } else if let Some(h) = hex {
                slots.push(json!({ "type": "Color", "name": label, "colors": [h] }));
            } else {
                slots.push(json!({ "type": "Color", "name": label, "colors": ["#FFFFFF"] }));
            }
            let slot_num = slots.len();
            ranges.push((
                cap.min,
                cap.max,
                json!({
                    "type": "WheelSlot",
                    "wheel": wheel_name,
                    "slotNumber": slot_num
                }),
            ));
        }

        if !slots.is_empty() {
            wheels.insert(wheel_name, json!({ "slots": slots }));
            obj.insert(
                "capabilities".to_string(),
                Value::Array(normalize_contiguous_caps(ranges)),
            );
            return Value::Object(obj);
        }
    }

    // Gobo Wheel detection
    if group_lower == "gobo" && !ch.capabilities.is_empty() {
        let is_rotation = name_lower.contains("rot") || name_lower.contains("index");
        if is_rotation {
            obj.insert("capability".to_string(), json!({ "type": "WheelRotation" }));
            return Value::Object(obj);
        }
        let wheel_name = ch.name.clone();
        let mut slots: Vec<Value> = Vec::new();
        let mut ranges: Vec<(u8, u8, Value)> = Vec::new();
        for cap in &ch.capabilities {
            let label = if cap.label.trim().is_empty() {
                format!("Gobo {}", slots.len() + 1)
            } else {
                cap.label.trim().to_string()
            };
            let is_open = label.to_ascii_lowercase().contains("open")
                || label.to_ascii_lowercase().contains("no gobo");
            slots.push(json!({
                "type": if is_open { "Open" } else { "Gobo" },
                "name": label
            }));
            let slot_num = slots.len();
            ranges.push((
                cap.min,
                cap.max,
                json!({
                    "type": "WheelSlot",
                    "wheel": wheel_name,
                    "slotNumber": slot_num
                }),
            ));
        }
        wheels.insert(wheel_name, json!({ "slots": slots }));
        obj.insert(
            "capabilities".to_string(),
            Value::Array(normalize_contiguous_caps(ranges)),
        );
        return Value::Object(obj);
    }

    // Shutter / Strobe channel
    if group_lower == "shutter" || preset_hint.map(|(t, _, _)| t) == Some("ShutterStrobe") {
        if ch.capabilities.is_empty() {
            obj.insert(
                "capabilities".to_string(),
                json!([
                    { "dmxRange": [0, 9], "type": "ShutterStrobe", "shutterEffect": "Open" },
                    { "dmxRange": [10, 255], "type": "ShutterStrobe", "shutterEffect": "Strobe", "speedStart": "1Hz", "speedEnd": "20Hz" }
                ]),
            );
            return Value::Object(obj);
        }
        let mut ranges: Vec<(u8, u8, Value)> = Vec::new();
        for cap in &ch.capabilities {
            let eff = infer_shutter_effect(&cap.label, cap.preset.as_deref());
            let mut c = json!({
                "type": "ShutterStrobe",
                "shutterEffect": eff
            });
            if eff == OflShutterEffect::Strobe {
                c["speedStart"] = json!("1Hz");
                c["speedEnd"] = json!("20Hz");
                if cap.label.to_ascii_lowercase().contains("random") {
                    c["randomTiming"] = json!(true);
                }
            }
            ranges.push((cap.min, cap.max, c));
        }
        obj.insert(
            "capabilities".to_string(),
            Value::Array(normalize_contiguous_caps(ranges)),
        );
        return Value::Object(obj);
    }

    // Beam / Prism / Speed / Maintenance / Effect heuristics
    if group_lower == "beam" {
        let cap_type = if name_lower.contains("zoom") {
            "Zoom"
        } else if name_lower.contains("focus") {
            "Focus"
        } else if name_lower.contains("iris") {
            "Iris"
        } else if name_lower.contains("frost") {
            "Frost"
        } else {
            "Generic"
        };
        obj.insert("capability".to_string(), json!({ "type": cap_type }));
        return Value::Object(obj);
    }
    if group_lower == "prism" {
        let cap_type = if name_lower.contains("rot") {
            "PrismRotation"
        } else {
            "Prism"
        };
        obj.insert("capability".to_string(), json!({ "type": cap_type }));
        return Value::Object(obj);
    }
    if group_lower == "speed" {
        obj.insert("capability".to_string(), json!({ "type": "Speed" }));
        return Value::Object(obj);
    }
    if group_lower == "maintenance" {
        obj.insert("capability".to_string(), json!({ "type": "Maintenance" }));
        return Value::Object(obj);
    }
    if group_lower == "effect" {
        obj.insert("capability".to_string(), json!({ "type": "Effect" }));
        return Value::Object(obj);
    }

    // Generic fallback preserving capability labels
    if ch.capabilities.len() > 1 {
        let ranges: Vec<(u8, u8, Value)> = ch
            .capabilities
            .iter()
            .map(|cap| {
                let mut v = json!({ "type": "Generic" });
                if !cap.label.trim().is_empty() {
                    v["comment"] = json!(cap.label.trim());
                }
                (cap.min, cap.max, v)
            })
            .collect();
        obj.insert(
            "capabilities".to_string(),
            Value::Array(normalize_contiguous_caps(ranges)),
        );
    } else {
        obj.insert("capability".to_string(), json!({ "type": "Generic" }));
    }

    Value::Object(obj)
}

/// Convert a QLC+ `.qxf` XML string into a schema-validated TaktLight OFL JSON fixture.
pub fn convert_qxf_to_ofl(xml: &str) -> Result<ConvertedQxfFixture, String> {
    let parsed = parse_qxf_xml(xml)?;

    // Identify fine channels and link them to their coarse parent channels.
    let mut fine_to_parent: HashMap<String, String> = HashMap::new();
    let mut parent_to_fines: HashMap<String, Vec<String>> = HashMap::new();

    for ch in &parsed.channels {
        if infer_channel_is_fine(ch) {
            if let Some(parent) = find_coarse_parent_name(ch, &parsed.channels) {
                fine_to_parent.insert(ch.name.clone(), parent.clone());
                parent_to_fines
                    .entry(parent)
                    .or_default()
                    .push(ch.name.clone());
            }
        }
    }

    let mut wheels: BTreeMap<String, Value> = BTreeMap::new();
    let mut available_channels = Map::new();

    for ch in &parsed.channels {
        if fine_to_parent.contains_key(&ch.name) {
            continue;
        }
        let fines = parent_to_fines.get(&ch.name).cloned().unwrap_or_default();
        available_channels.insert(
            ch.name.clone(),
            build_ofl_channel_json(ch, &fines, &mut wheels),
        );
    }

    // Ensure every channel referenced in every mode exists in availableChannels or fineChannelAliases
    let mut valid_channel_names: HashMap<String, ()> = HashMap::new();
    for k in available_channels.keys() {
        valid_channel_names.insert(k.clone(), ());
    }
    for fine_name in fine_to_parent.keys() {
        valid_channel_names.insert(fine_name.clone(), ());
    }

    let mut modes_json: Vec<Value> = Vec::new();
    for mode in &parsed.modes {
        let mut ch_list: Vec<Value> = Vec::new();
        for (_, ch_name) in &mode.channels {
            if !valid_channel_names.contains_key(ch_name) {
                available_channels.insert(
                    ch_name.clone(),
                    json!({ "defaultValue": 0, "capability": { "type": "Generic" } }),
                );
                valid_channel_names.insert(ch_name.clone(), ());
            }
            ch_list.push(Value::String(ch_name.clone()));
        }
        let short_name = format!("{}ch", ch_list.len());
        modes_json.push(json!({
            "name": mode.name,
            "shortName": short_name,
            "channels": ch_list,
        }));
    }

    let full_name = if parsed.manufacturer.trim().is_empty()
        || parsed
            .model
            .to_ascii_lowercase()
            .starts_with(&parsed.manufacturer.to_ascii_lowercase())
    {
        parsed.model.trim().to_string()
    } else {
        format!("{} {}", parsed.manufacturer.trim(), parsed.model.trim())
    };
    let short_name = parsed.model.trim().to_string();
    let author = if parsed.author.trim().is_empty() {
        "QLC+ Community".to_string()
    } else {
        parsed.author.trim().to_string()
    };

    let mut root = Map::new();
    root.insert(
        "$schema".to_string(),
        json!(format!("{OFL_SCHEMA_BASE_URL}fixture.json")),
    );
    root.insert("name".to_string(), json!(full_name));
    root.insert("shortName".to_string(), json!(short_name));
    root.insert(
        "categories".to_string(),
        json!(map_qxf_type_to_categories(&parsed.fixture_type)),
    );
    root.insert(
        "meta".to_string(),
        json!({
            "authors": [author],
            "createDate": "2026-01-01",
            "lastModifyDate": "2026-01-01"
        }),
    );
    if !wheels.is_empty() {
        root.insert("wheels".to_string(), json!(wheels));
    }
    root.insert(
        "availableChannels".to_string(),
        Value::Object(available_channels),
    );
    root.insert("modes".to_string(), Value::Array(modes_json));

    let raw_json = serde_json::to_string_pretty(&Value::Object(root))
        .map_err(|e| format!("failed to serialize converted QXF fixture: {e}"))?;

    let (definition, _modes) = validate_and_parse_ofl(&raw_json).map_err(|issues| {
        let msgs: Vec<String> = issues
            .iter()
            .map(|i| format!("{}: {}", i.instance_path, i.message))
            .collect();
        format!("converted QXF failed OFL validation: {}", msgs.join("; "))
    })?;

    Ok(ConvertedQxfFixture {
        manufacturer: parsed.manufacturer,
        model: parsed.model,
        raw_json,
        definition,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ofl::expander::{expand_all_modes, ChannelRole};

    const SAMPLE_QXF: &str = r##"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE FixtureDefinition>
<FixtureDefinition xmlns="http://www.qlcplus.org/FixtureDefinition">
 <Creator>
  <Name>Q Light Controller Plus</Name>
  <Version>4.12.7</Version>
  <Author>TaktLight QA</Author>
 </Creator>
 <Manufacturer>Stairville</Manufacturer>
 <Model>MH-x25 LED Spot</Model>
 <Type>Moving Head</Type>
 <Channel Name="Pan" Preset="PositionPan"/>
 <Channel Name="Pan Fine" Preset="PositionPanFine"/>
 <Channel Name="Tilt" Preset="PositionTilt"/>
 <Channel Name="Tilt Fine" Preset="PositionTiltFine"/>
 <Channel Name="Dimmer" Preset="IntensityMasterDimmer"/>
 <Channel Name="Shutter">
  <Group Byte="0">Shutter</Group>
  <Capability Min="0" Max="7">Closed</Capability>
  <Capability Min="8" Max="15">Open</Capability>
  <Capability Min="16" Max="255">Strobe slow to fast</Capability>
 </Channel>
 <Channel Name="Color Wheel">
  <Group Byte="0">Colour</Group>
  <Capability Min="0" Max="63" Preset="ColorMacro" Res1="#ffffff">Open</Capability>
  <Capability Min="64" Max="127" Preset="ColorMacro" Res1="#ff0000">Red</Capability>
  <Capability Min="128" Max="191" Preset="ColorMacro" Res1="#0000ff">Blue</Capability>
  <Capability Min="192" Max="255" Preset="ColorMacro" Res1="#00ff00">Green</Capability>
 </Channel>
 <Channel Name="Red" Preset="IntensityRed"/>
 <Channel Name="Green" Preset="IntensityGreen"/>
 <Channel Name="Blue" Preset="IntensityBlue"/>
 <Mode Name="10ch Pro">
  <Channel Number="0">Pan</Channel>
  <Channel Number="1">Pan Fine</Channel>
  <Channel Number="2">Tilt</Channel>
  <Channel Number="3">Tilt Fine</Channel>
  <Channel Number="4">Dimmer</Channel>
  <Channel Number="5">Shutter</Channel>
  <Channel Number="6">Color Wheel</Channel>
  <Channel Number="7">Red</Channel>
  <Channel Number="8">Green</Channel>
  <Channel Number="9">Blue</Channel>
 </Mode>
 <Mode Name="4ch RGBD">
  <Channel Number="0">Dimmer</Channel>
  <Channel Number="1">Red</Channel>
  <Channel Number="2">Green</Channel>
  <Channel Number="3">Blue</Channel>
 </Mode>
</FixtureDefinition>"##;

    #[test]
    fn converts_qxf_moving_head_with_16bit_pan_tilt_and_color_wheel() {
        let converted = convert_qxf_to_ofl(SAMPLE_QXF).expect("qxf converts cleanly");
        assert_eq!(converted.manufacturer, "Stairville");
        assert_eq!(converted.model, "MH-x25 LED Spot");
        assert_eq!(converted.definition.name, "Stairville MH-x25 LED Spot");
        assert_eq!(converted.definition.categories, vec!["Moving Head"]);

        let expanded = expand_all_modes(&converted.definition).expect("expands all modes");
        assert_eq!(expanded.len(), 2);
        assert_eq!(expanded[0].channel_count, 10);
        assert_eq!(expanded[1].channel_count, 4);

        // Verify 16-bit Pan coarse+fine linking
        assert!(matches!(expanded[0].channels[0].role, ChannelRole::Pan));
        assert_eq!(expanded[0].channels[0].fine_channel_offset, Some(1));
        assert!(matches!(
            expanded[0].channels[1].role,
            ChannelRole::FineAlias {
                parent_offset: 0,
                ..
            }
        ));
        // Verify Color Wheel slots
        match &expanded[0].channels[6].role {
            ChannelRole::WheelSlot { slots, .. } => {
                assert_eq!(slots.len(), 4);
                assert_eq!(slots[1].colors_hex, vec!["#FF0000"]);
            }
            other => panic!("expected WheelSlot, got {other:?}"),
        }
    }

    #[test]
    fn rejects_invalid_qxf_without_model() {
        let err = convert_qxf_to_ofl("<FixtureDefinition></FixtureDefinition>").unwrap_err();
        assert!(err.contains("Model"));
    }
}
